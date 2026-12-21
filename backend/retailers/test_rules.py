# retailers/test_rules.py — what shops charge, and what their customers and patients are told.
#
#   python manage.py test retailers.test_rules
#
# (retailers/tests.py holds older pytest tests for live delivery tracking; they need a database.)
#
# Logic tests (SimpleTestCase): no database. Model methods run on stand-ins (SimpleNamespace)
# carrying only the fields they read. What they cover:
#   VAT (core/tax.py)                 16% on the price paid after discounts, VAT-able products, VAT-registered shops only
#   customer orders                   order total = goods + VAT + delivery - discounts
#   customer order lines              placement (consignment) stock: what the wholesaler is owed
#   indent items (restock plans)      supplier price, offers, buy-X-get-Y bonuses, RRP vs markup, margin
#   prescriptions                     dose times, how many doses a purchase covers

from datetime import datetime, time
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from core import tax
from retailers.models import CustomerOrderItems, CustomerOrders, RetailerIndentItem
from retailers.utils import prescription_schedule as ps


def _seller(status="VERIFIED", since=None):
    """A seller stand-in with its tax profile (taxes.EntityTaxProfile)."""
    return SimpleNamespace(tax_profile=SimpleNamespace(vat_status=status, vat_registered_from=since))


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class VatTests(SimpleTestCase):
    """Detailed VAT rules are in taxes/tests.py; these are the ones shops rely on."""

    def test_vatable_flag_is_a_string(self):
        self.assertTrue(tax.is_vatable(SimpleNamespace(is_vatable="true")))
        self.assertTrue(tax.is_vatable(SimpleNamespace(is_vatable=" TRUE ")))
        self.assertFalse(tax.is_vatable(SimpleNamespace(is_vatable="false")))
        self.assertFalse(tax.is_vatable(None))

    def test_sixteen_percent_rounded_to_cents_for_a_vat_registered_shop(self):
        vatable = SimpleNamespace(is_vatable="true")
        self.assertEqual(tax.unit_vat(Decimal("99.99"), vatable, _seller()), Decimal("16.00"))
        self.assertEqual(tax.line_vat(Decimal("1234.56"), vatable, _seller()), Decimal("197.53"))

    def test_no_vat_from_a_shop_that_is_not_vat_registered(self):
        vatable = SimpleNamespace(is_vatable="true")
        self.assertEqual(tax.unit_vat(100, vatable, _seller("NOT_REGISTERED")), Decimal("0.00"))
        self.assertEqual(tax.unit_vat(100, vatable, _seller("DECLARED")), Decimal("0.00"))
        self.assertEqual(tax.unit_vat(100, vatable, None), Decimal("0.00"))

    def test_no_vat_on_exempt_products(self):
        exempt = SimpleNamespace(is_vatable="false")
        self.assertEqual(tax.unit_vat(100, exempt, _seller()), Decimal("0.00"))
        self.assertEqual(tax.line_vat(None, exempt, _seller()), Decimal("0.00"))


class CustomerOrderTotalTests(SimpleTestCase):
    def _order(self, agg, shipping):
        lines = mock.Mock()
        lines.aggregate.return_value = agg
        return SimpleNamespace(parent_order=lines, shipping_cost=shipping)

    def test_goods_plus_vat_plus_delivery_less_discounts(self):
        o = self._order({"gross": Decimal("1000"), "tax": Decimal("160"), "discount": Decimal("50"), "counter_discount": Decimal("20")}, Decimal("200"))
        CustomerOrders.recalculate(o, save=False)
        self.assertEqual(o.order_price_total, Decimal("1000.00"))
        self.assertEqual(o.order_tax_total, Decimal("160.00"))
        self.assertEqual(o.order_net_price_total, Decimal("1290.00"))

    def test_empty_order_is_just_delivery(self):
        o = self._order({"gross": None, "tax": None, "discount": None, "counter_discount": None}, None)
        CustomerOrders.recalculate(o, save=False)
        self.assertEqual(o.order_net_price_total, Decimal("0.00"))


class PlacementLineTests(SimpleTestCase):
    def _line(self, receipt, **kw):
        base = dict(total_quantity=Decimal("3"), item_net_price=Decimal("150"), item_price=Decimal("160"), purchased_quantity=3,
                    retailer_receipt=receipt)
        base.update(kw)
        return SimpleNamespace(**base)

    def test_placement_stock_owes_the_wholesaler_its_base_price(self):
        line = self._line(SimpleNamespace(in_placement=True, unit_buying_price=Decimal("100")))
        CustomerOrderItems.recalculate(line)
        self.assertTrue(line.is_placement)
        self.assertEqual(line.wholesaler_total, Decimal("300.00"))
        self.assertEqual(line.retailer_margin_total, Decimal("150.00"))
        self.assertEqual(line.item_price_total, Decimal("480.00"))

    def test_own_stock_owes_nobody(self):
        line = self._line(SimpleNamespace(in_placement=False, unit_buying_price=Decimal("100")))
        CustomerOrderItems.recalculate(line)
        self.assertFalse(line.is_placement)
        self.assertIsNone(line.wholesaler_total)

    def test_no_receipt(self):
        line = self._line(None)
        CustomerOrderItems.recalculate(line)
        self.assertFalse(line.is_placement)


class _Indent:
    """RetailerIndentItem's pricing methods on a plain object (no database, no foreign-key checks)."""

    recalculate = RetailerIndentItem.recalculate
    _resolve_list_price = RetailerIndentItem._resolve_list_price
    _resolve_final_price = RetailerIndentItem._resolve_final_price
    _resolve_recommended_rrp = RetailerIndentItem._resolve_recommended_rrp
    _compute_bonus = RetailerIndentItem._compute_bonus
    _retailer_markup_percentage = RetailerIndentItem._retailer_markup_percentage
    _unclaimable_vat = RetailerIndentItem._unclaimable_vat

    def __init__(self, qty, list_price="100", offer=None, bonus=None, rrp=None, indent_markup=None, supplier_price=None):
        self.required_quantity = qty
        self.supplier_unit_selling_price = supplier_price
        self.wholesale_receipt = SimpleNamespace(unit_selling_price=Decimal(list_price), recommended_retail_price=None,
                                                 lead_time_days=3, lead_time_variance_days=1, lead_time_source="receipt",
                                                 manufacture_date=None, expiry_date=None)
        self.wholesaler_price_discount = SimpleNamespace(offer_price=Decimal(offer)) if offer else None
        self.wholesaler_quantity_discount = SimpleNamespace(limit_quantity=bonus[0], awarded_quantity=bonus[1]) if bonus else None
        self.recommended_retail_price = Decimal(rrp) if rrp else None
        self.retailer_indent = SimpleNamespace(pricing_percentage=Decimal(indent_markup)) if indent_markup else None


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class IndentPricingTests(SimpleTestCase):
    def test_default_markup_is_thirty_percent(self):
        it = _Indent(10)
        it.recalculate()
        e = it.profit_estimate
        self.assertEqual((e["sell_per_unit"], e["total_cost"], e["total_profit"], e["pricing_source"]), ("130.00", "1000.00", "300.00", "markup"))

    def test_indent_markup_and_override(self):
        it = _Indent(1, indent_markup="50")
        it.recalculate()
        self.assertEqual(it.profit_estimate["sell_per_unit"], "150.00")
        it.recalculate(markup_override=Decimal("10"))
        self.assertEqual(it.profit_estimate["sell_per_unit"], "110.00")

    def test_offer_price_replaces_list_price(self):
        it = _Indent(4, offer="80")
        it.recalculate()
        self.assertEqual(it.profit_estimate["list_unit_price"], "100.00")
        self.assertEqual(it.profit_estimate["cost_per_unit"], "80.00")
        self.assertEqual(it.final_supplier_unit_selling_price, Decimal("80"))

    def test_buy_ten_get_one_free_in_whole_blocks(self):
        it = _Indent(25, bonus=(10, 1))
        it.recalculate()
        self.assertEqual((it.bonus_quantity_earned, it.bonus_blocks_earned, it.total_quantity), (2, 2, 27))
        # paid for 25, sells 27
        self.assertEqual(it.profit_estimate["total_cost"], "2500.00")
        self.assertEqual(it.profit_estimate["total_revenue"], "3510.00")
        self.assertEqual(it.profit_estimate["effective_cost_per_unit"], "92.59")

    def test_recommended_retail_price_wins_over_markup(self):
        it = _Indent(2, rrp="125")
        it.recalculate()
        self.assertEqual((it.profit_estimate["sell_per_unit"], it.profit_estimate["pricing_source"]), ("125.00", "rrp"))
        self.assertEqual(it.profit_estimate["margin_percent"], "20.00")

    def test_typed_supplier_price_wins_over_the_receipt(self):
        it = _Indent(1, supplier_price=Decimal("90"))
        it.recalculate()
        self.assertEqual(it.profit_estimate["list_unit_price"], "90.00")

    def _vat_indent(self, retailer_status):
        it = _Indent(10)
        it.wholesale_receipt.product = SimpleNamespace(is_vatable="true", tax_code="")
        it.wholesale_receipt.entity = _seller()  # a VAT-registered wholesaler
        it.entity = _seller(retailer_status)
        it.recalculate()
        return it.profit_estimate

    def test_unregistered_retailer_marks_up_on_the_price_with_vat(self):
        e = self._vat_indent("NOT_REGISTERED")  # 100 + 16 VAT it can't claim back
        self.assertEqual((e["unclaimable_vat_per_unit"], e["landed_cost_per_unit"], e["sell_per_unit"], e["total_cost"]),
                         ("16.00", "116.00", "150.80", "1160.00"))
        self.assertEqual(e["cost_per_unit"], "100.00")  # what the wholesaler is paid before VAT

    def test_vat_registered_retailer_marks_up_on_the_net_price(self):
        e = self._vat_indent("VERIFIED")  # claims the 16 back as input VAT
        self.assertEqual((e["unclaimable_vat_per_unit"], e["landed_cost_per_unit"], e["sell_per_unit"]), ("0.00", "100.00", "130.00"))

    def test_zero_quantity_does_not_divide_by_zero(self):
        it = _Indent(0)
        it.recalculate()
        self.assertEqual(it.profit_estimate["margin_percent"], "0.00")
        self.assertEqual(it.lead_time_days, 3)


class DoseTimeTests(SimpleTestCase):
    def test_usual_dosing_times(self):
        self.assertEqual(ps._times_of_day(1), [time(8, 0)])
        self.assertEqual(ps._times_of_day(3), [time(6, 0), time(14, 0), time(22, 0)])

    def test_other_counts_spread_from_six_am(self):
        self.assertEqual(ps._times_of_day(6), [time(2, 0), time(6, 0), time(10, 0), time(14, 0), time(18, 0), time(22, 0)])

    def test_slots_start_at_the_next_dose_and_roll_over_days(self):
        slots = ps._slots(datetime(2026, 12, 12, 15, 0), 2, 3)
        self.assertEqual(slots, [datetime(2026, 12, 12, 20, 0), datetime(2026, 12, 13, 8, 0), datetime(2026, 12, 13, 20, 0)])


class DosingPlanTests(SimpleTestCase):
    def _item(self, per_day, days, required=0, dose=""):
        return SimpleNamespace(frequency=SimpleNamespace(numerical=per_day), days=days, required_unit_quantity=required, dose=dose)

    def test_course_size(self):
        self.assertEqual(ps.dosing_plan(self._item(3, 5)), {"doses_per_day": 3, "total_doses": 15})

    def test_unusable_dosing(self):
        self.assertIsNone(ps.dosing_plan(self._item(0, 5)))
        self.assertIsNone(ps.dosing_plan(self._item(3, 0)))
        self.assertIsNone(ps.dosing_plan(self._item(30, 5)))

    def test_doses_covered_by_prescribed_quantity(self):
        item = self._item(3, 5, required=30)  # 2 tablets a dose
        plan = ps.dosing_plan(item)
        self.assertEqual(ps.supplied_doses(item, plan, 10), 5)
        self.assertEqual(ps.supplied_doses(item, plan, 100), 15)  # never more than the course
        self.assertEqual(ps.supplied_doses(item, plan, 0), 0)

    def test_doses_covered_by_the_written_dose(self):
        item = self._item(2, 7, dose="2 tabs")
        self.assertEqual(ps.supplied_doses(item, ps.dosing_plan(item), 9), 4)
        item = self._item(2, 7, dose="as needed")
        self.assertEqual(ps.supplied_doses(item, ps.dosing_plan(item), 9), 9)
