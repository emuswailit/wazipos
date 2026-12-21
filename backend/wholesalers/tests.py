# wholesalers/tests.py — what retailers are charged when they buy from wholesalers.
#
#   python manage.py test wholesalers
#
# Logic tests (SimpleTestCase): no database. Model methods run on stand-ins (SimpleNamespace)
# carrying only the fields they read. What they cover:
#   retailer order lines    list price, discount, net, VAT on the net price (VAT-registered wholesalers only), totals
#   retailer orders         order total = net of discounts + VAT (delivery added once at payment)
#   delivery split          shipping shared across received lines by value, to the cent
#   paying an order         what is still due after successful payments
#   finding wholesalers     who a retailer may buy from, search inputs, the price shown
#   campaigns               parsing what wholesalers type in

from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.core.exceptions import ValidationError
from django.test import SimpleTestCase

from core.constants import EntityType
from wholesalers import discovery
from wholesalers.models import RetailerOrderItems, RetailerOrders
from wholesalers.services import campaigns
from wholesalers.services import retailer_order_payments as pay


def order_line(**kw):
    base = dict(purchased_quantity=10, item_final_price=Decimal("90"), item_price=Decimal("100"), item_tax=Decimal("0"),
                total_quantity=None)
    base.update(kw)
    return SimpleNamespace(**base)


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class OrderLineTests(SimpleTestCase):
    def test_list_discount_net_and_totals(self):
        line = order_line()
        RetailerOrderItems.recalculate(line, save=False)
        self.assertEqual(line.item_price_total, Decimal("1000.00"))
        self.assertEqual(line.item_price_discount, Decimal("10.00"))
        self.assertEqual(line.item_price_discount_total, Decimal("100.00"))
        self.assertEqual(line.item_net_price_total, Decimal("900.00"))
        self.assertEqual(line.item_final_price_total, Decimal("900.00"))

    def test_vat_and_bonus_quantity_in_the_final_total(self):
        line = order_line(item_tax=Decimal("14.40"), total_quantity=12)
        RetailerOrderItems.recalculate(line, save=False)
        self.assertEqual(line.item_tax_total, Decimal("144.00"))
        self.assertEqual(line.item_final_price_total, Decimal("1252.80"))  # (90 + 14.40) x 12

    def test_no_list_price_means_no_discount(self):
        line = order_line(item_price=None)
        RetailerOrderItems.recalculate(line, save=False)
        self.assertEqual(line.item_price_discount_total, Decimal("0.00"))

    def _vat_line(self, vatable="true", wholesaler_status="VERIFIED", tax_code=""):
        wholesaler = SimpleNamespace(tax_profile=SimpleNamespace(vat_status=wholesaler_status, vat_registered_from=None))
        receipt = SimpleNamespace(product_id=1, product=SimpleNamespace(is_vatable=vatable, tax_code=""), entity_id=2, entity=wholesaler)
        line = order_line(wholesaler_receipt_id=1, wholesaler_receipt=receipt, item_net_price=Decimal("90"), tax_code=tax_code)
        RetailerOrderItems._apply_vat(line)
        return line

    def test_vat_charged_on_the_net_price_of_vatable_products(self):
        line = self._vat_line()
        self.assertEqual((line.item_tax, line.item_tax_total, line.tax_code), (Decimal("14.40"), Decimal("144.00"), "B"))

    def test_no_vat_on_exempt_products(self):
        line = self._vat_line(vatable="false")
        self.assertEqual((line.item_tax_total, line.tax_code), (Decimal("0.00"), "A"))

    def test_no_vat_from_a_wholesaler_not_vat_registered(self):
        line = self._vat_line(wholesaler_status="DECLARED")
        self.assertEqual((line.item_tax_total, line.tax_code), (Decimal("0.00"), "D"))

    def test_a_saved_lines_code_never_changes(self):
        # Sold before the wholesaler's VAT was verified: saving it again later keeps it VAT-free.
        line = self._vat_line(tax_code="D")
        self.assertEqual((line.item_tax_total, line.tax_code), (Decimal("0.00"), "D"))


class OrderTotalTests(SimpleTestCase):
    def _order(self, agg):
        lines = mock.Mock()
        lines.aggregate.return_value = agg
        return SimpleNamespace(retailer_order=lines)

    def test_net_plus_vat(self):
        o = self._order({"gross": Decimal("1000"), "discount": Decimal("100"), "tax": Decimal("144"), "net": Decimal("900")})
        RetailerOrders.recalculate(o, save=False)
        self.assertEqual(o.final_price_total, Decimal("1044.00"))

    def test_lines_without_a_net_total_fall_back_to_gross_less_discount(self):
        o = self._order({"gross": Decimal("1000"), "discount": Decimal("100"), "tax": Decimal("0"), "net": Decimal("0")})
        RetailerOrders.recalculate(o, save=False)
        self.assertEqual(o.final_price_total, Decimal("900.00"))

    def test_empty_order(self):
        o = self._order({"gross": None, "discount": None, "tax": None, "net": None})
        RetailerOrders.recalculate(o, save=False)
        self.assertEqual(o.final_price_total, Decimal("0.00"))


class ShippingSplitTests(SimpleTestCase):
    def _split(self, shipping, lines):
        receipts = [SimpleNamespace(received_unit_quantity=q, unit_buying_price=Decimal(p)) for q, p in lines]
        order = SimpleNamespace(shipping_amount=Decimal(shipping))
        with mock.patch("retailers.models.RetailerReceipts.objects") as objects:
            objects.filter.return_value = receipts
            RetailerOrders.allocate_shipping_to_receipts(order, save=False)
        return receipts

    def test_shared_by_value_and_adds_up_to_the_cent(self):
        rs = self._split("100", [(1, "10"), (1, "10"), (1, "10")])
        self.assertEqual(sum(r.allocated_shipping_total for r in rs), Decimal("100.00"))
        self.assertEqual(sorted(r.allocated_shipping_total for r in rs), [Decimal("33.33"), Decimal("33.33"), Decimal("33.34")])

    def test_bigger_lines_carry_more(self):
        rs = self._split("300", [(10, "20"), (5, "8")])  # values 200 and 40
        self.assertEqual([r.allocated_shipping_total for r in rs], [Decimal("250.00"), Decimal("50.00")])
        self.assertEqual(rs[0].allocated_shipping_per_unit, Decimal("25.00"))

    def test_no_shipping_clears_the_split(self):
        rs = self._split("0", [(2, "10")])
        self.assertEqual(rs[0].allocated_shipping_total, Decimal("0.00"))


class AmountDueTests(SimpleTestCase):
    def _due(self, total, shipping, paid):
        order = SimpleNamespace(final_price_total=total, shipping_amount=shipping)
        with mock.patch.object(pay.RetailerOrderPayments, "objects") as objects:
            objects.filter.return_value.aggregate.return_value = {"total": paid}
            return pay.amount_due(order)

    def test_goods_and_delivery_less_payments(self):
        self.assertEqual(self._due(Decimal("1044"), Decimal("200"), Decimal("500")), Decimal("744"))

    def test_never_below_zero(self):
        self.assertEqual(self._due(Decimal("100"), None, Decimal("150")), Decimal("0"))

    def test_nothing_paid_yet(self):
        self.assertEqual(self._due(Decimal("100"), Decimal("50"), None), Decimal("150"))

    def test_payment_group_names(self):
        self.assertEqual(pay.payment_group("TES0001"), "retailer-order-payment-TES0001")
        self.assertEqual(pay.payment_payload(None)["status"], "NOT_FOUND")


class DiscoveryTests(SimpleTestCase):
    def test_who_each_retailer_buys_from(self):
        m = discovery.WHOLESALERS_FOR_RETAILER
        self.assertEqual(m[EntityType.GENERAL_RETAILER.value], [EntityType.GENERAL_WHOLESALER.value])
        self.assertIn(EntityType.PHARMACEUTICAL_WHOLESALER.value, m[EntityType.PHARMACEUTICAL_RETAILER.value])
        self.assertIn(EntityType.PHARMACEUTICAL_WHOLESALER.value, m[EntityType.AGROVET_RETAILER.value])
        self.assertNotIn(EntityType.PHARMACEUTICAL_WHOLESALER.value, m[EntityType.GENERAL_RETAILER.value])

    def test_numbers_clamped_to_limits(self):
        self.assertEqual(discovery._int({"radius_km": "1000"}, "radius_km", 30, 1, discovery.MAX_RADIUS_KM), 300)
        self.assertEqual(discovery._int({"radius_km": "-5"}, "radius_km", 30, 1, 300), 1)
        self.assertEqual(discovery._int({}, "radius_km", 30, 1, 300), 30)

    def test_coordinates_checked(self):
        p = discovery._coords({"coords": {"latitude": "-1.29", "longitude": "36.82"}})
        self.assertEqual((round(p.y, 2), round(p.x, 2)), (-1.29, 36.82))
        self.assertIsNone(discovery._coords({"latitude": 100, "longitude": 36}))
        self.assertIsNone(discovery._coords({"latitude": "x", "longitude": 36}))

    def test_price_shown_is_the_final_price_when_set(self):
        self.assertEqual(discovery._unit_price({"final_unit_selling_price": "95", "unit_selling_price": "100"}), Decimal("95"))
        self.assertEqual(discovery._unit_price({"final_unit_selling_price": "0", "unit_selling_price": "100"}), Decimal("100"))
        self.assertEqual(discovery._unit_price({}), Decimal("0"))

    def test_present(self):
        self.assertTrue(discovery._present({"q": "sugar"}, "q"))
        self.assertFalse(discovery._present({"q": "  "}, "q"))


class CampaignInputTests(SimpleTestCase):
    def test_decimal(self):
        self.assertEqual(campaigns._parse_decimal("12.5"), Decimal("12.5"))
        self.assertIsNone(campaigns._parse_decimal(""))
        with self.assertRaises(ValidationError):
            campaigns._parse_decimal("twelve")

    def test_int(self):
        self.assertEqual(campaigns._parse_int("7", field="qty"), 7)
        self.assertEqual(campaigns._parse_int("", field="qty", default=3), 3)
        self.assertIsNone(campaigns._parse_int(None, field="qty", allow_none=True))
        with self.assertRaises(ValidationError):
            campaigns._parse_int("x", field="qty")

    def test_dates(self):
        self.assertEqual(str(campaigns._parse_date_field({"starts": "2026-12-31"}, "starts")), "2026-12-31")
        with self.assertRaises(ValidationError):
            campaigns._parse_date_field({}, "starts")
        with self.assertRaises(ValidationError):
            campaigns._parse_date_field({"starts": "31/12/2026"}, "starts")

    def test_errors_normalised(self):
        self.assertEqual(campaigns._errors_from(ValueError("boom")), {"detail": "boom"})
        self.assertEqual(campaigns._errors_from(ValidationError({"x": ["bad"]})), {"x": ["bad"]})
