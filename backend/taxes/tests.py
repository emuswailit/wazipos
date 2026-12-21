# taxes/tests.py — the tax rules every sale on WaziPOS follows.
#
#   python manage.py test taxes
#
# Logic tests (SimpleTestCase): no database. Businesses are stand-ins carrying a tax profile.
#   who charges VAT      only sellers whose VAT registration WaziPOS verified, from its date
#   product classes      eTIMS codes: B 16%, E 8%, C zero-rated, A exempt; D for unregistered sellers
#   added vs inside      goods orders add VAT; restaurant / bar / hotel / salon prices include it
#   buyers' cost         VAT an unregistered buyer can't claim back is part of its cost
#   KRA PINs             A... for individuals (sole proprietors, informal), P... for the rest
#   invoice lines        codes and totals per code (what eTIMS will receive)
#   turnover notices     Turnover Tax and VAT registration thresholds

import datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from core import tax as T
from taxes import compliance, invoices, rules
from taxes import profiles as pf


def seller(status="VERIFIED", since=None, pin="P051234567X"):
    return SimpleNamespace(id="s1", title="DUKA", tax_profile=SimpleNamespace(
        vat_status=status, vat_registered_from=since, kra_pin=pin))


def product(code="", vatable="true"):
    return SimpleNamespace(tax_code=code, is_vatable=vatable, key="SKU1", etims_item_class_code="")


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class WhoChargesVatTests(SimpleTestCase):
    def test_only_verified_registration_charges_vat(self):
        self.assertTrue(T.charges_vat(seller("VERIFIED")))
        for status in ("NOT_REGISTERED", "DECLARED", "REJECTED"):
            self.assertFalse(T.charges_vat(seller(status)), status)
        self.assertFalse(T.charges_vat(None))
        self.assertFalse(T.charges_vat(SimpleNamespace()))  # no profile yet

    def test_from_the_registration_date(self):
        tomorrow = datetime.date.today() + datetime.timedelta(days=1)
        s = seller(since=tomorrow)
        self.assertFalse(T.charges_vat(s))
        self.assertTrue(T.charges_vat(s, on=tomorrow))

    def test_unregistered_seller_lines_are_code_d(self):
        self.assertEqual(T.line_code(product("B"), seller("DECLARED")), "D")
        self.assertEqual(T.line_code(product("B"), seller()), "B")


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class ProductClassTests(SimpleTestCase):
    def test_tax_code_wins_over_the_legacy_flag(self):
        self.assertEqual(T.product_tax_code(product("E", "false")), "E")
        self.assertEqual(T.product_tax_code(product("c")), "C")

    def test_unclassified_products_follow_is_vatable(self):
        self.assertEqual(T.product_tax_code(product("", "true")), "B")
        self.assertEqual(T.product_tax_code(product("", "false")), "A")
        self.assertEqual(T.product_tax_code(product("D")), "B")  # D is about sellers, never a product
        self.assertEqual(T.product_tax_code(None), "A")

    def test_rates(self):
        s = seller()
        self.assertEqual(T.unit_vat(100, product("B"), s), Decimal("16.00"))
        self.assertEqual(T.unit_vat(100, product("E"), s), Decimal("8.00"))
        self.assertEqual(T.unit_vat(100, product("C"), s), Decimal("0.00"))
        self.assertEqual(T.unit_vat(100, product("A"), s), Decimal("0.00"))
        self.assertEqual(T.rate_pct("B"), Decimal("16.00"))


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class InclusiveTests(SimpleTestCase):
    def test_vat_inside_a_menu_price(self):
        self.assertEqual(T.inclusive_vat(Decimal("1160"), seller()), Decimal("160.00"))
        self.assertEqual(T.inclusive_vat(Decimal("500"), seller()), Decimal("68.97"))

    def test_none_inside_an_unregistered_sellers_price(self):
        self.assertEqual(T.inclusive_vat(Decimal("1160"), seller("NOT_REGISTERED")), Decimal("0.00"))

    def test_bill_block(self):
        b = invoices.bill_tax(seller(), Decimal("1160"))
        self.assertEqual((b["tax_code"], b["net_total"], b["tax_total"], b["gross_total"], b["seller_kra_pin"]),
                         ("B", "1000.00", "160.00", "1160.00", "P051234567X"))
        b = invoices.bill_tax(seller("DECLARED", pin=""), Decimal("1160"))
        self.assertEqual((b["tax_code"], b["tax_total"], b["vat_registered"]), ("D", "0.00", False))
        self.assertIn("Not VAT-registered", b["status_line"])


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class BuyerCostTests(SimpleTestCase):
    def test_unregistered_buyer_carries_the_vat(self):
        self.assertEqual(T.unclaimable_vat(100, product("B"), seller(), seller("NOT_REGISTERED")), Decimal("16.00"))

    def test_registered_buyer_claims_it_back(self):
        self.assertEqual(T.unclaimable_vat(100, product("B"), seller(), seller()), Decimal("0.00"))

    def test_nothing_to_carry_from_an_unregistered_seller(self):
        self.assertEqual(T.unclaimable_vat(100, product("B"), seller("DECLARED"), seller("NOT_REGISTERED")), Decimal("0.00"))


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class PinTests(SimpleTestCase):
    def test_format(self):
        self.assertEqual(rules.pin_errors("A012345678Z"), [])
        self.assertEqual(rules.pin_errors(""), [])
        self.assertTrue(rules.pin_errors("A01234567Z"))
        self.assertTrue(rules.pin_errors("B012345678Z"))
        self.assertEqual(rules.clean_pin(" a012 345 678z "), "A012345678Z")

    def test_individuals_use_their_own_pin(self):
        self.assertEqual(rules.pin_errors("A012345678Z", "SOLE_PROPRIETOR"), [])
        self.assertTrue(rules.pin_errors("P051234567X", "SOLE_PROPRIETOR"))
        self.assertTrue(rules.pin_errors("P051234567X", "INFORMAL"))

    def test_companies_have_their_own_pin(self):
        self.assertEqual(rules.pin_errors("P051234567X", "LIMITED_COMPANY"), [])
        self.assertTrue(rules.pin_errors("A012345678Z", "LIMITED_COMPANY"))

    def test_registration_numbers(self):
        self.assertEqual(rules.registration_errors("SOLE_PROPRIETOR", "BN-ABC1234"), [])
        self.assertEqual(rules.registration_errors("LIMITED_COMPANY", "CPR/2015/123456"), [])
        self.assertTrue(rules.registration_errors("INFORMAL", "BN-1"))
        self.assertTrue(rules.registration_errors("LIMITED_COMPANY", "<script>"))

    def test_whats_missing(self):
        empty = SimpleNamespace(legal_form="", registration_number="", kra_pin="", kra_pin_certificate=None)
        self.assertEqual(len(rules.missing(empty)), 2)  # legal form, PIN
        company = SimpleNamespace(legal_form="LIMITED_COMPANY", registration_number="", kra_pin="P051234567X", kra_pin_certificate=None)
        self.assertEqual(len(rules.missing(company)), 2)  # registration number, PIN certificate
        informal = SimpleNamespace(legal_form="INFORMAL", registration_number="", kra_pin="A012345678Z", kra_pin_certificate="x.pdf")
        self.assertEqual(rules.missing(informal), [])


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class CreationDetailsTests(SimpleTestCase):
    def test_nested_or_flat(self):
        self.assertEqual(pf._tax_details({"tax": {"legal_form": "sole_proprietor", "kra_pin": "a012345678z"}})["kra_pin"], "A012345678Z")
        self.assertEqual(pf._tax_details({"legal_form": "LIMITED_COMPANY"})["legal_form"], "LIMITED_COMPANY")

    def test_all_optional_but_checked(self):
        self.assertEqual(pf.details_errors({}), [])
        self.assertTrue(pf.details_errors({"tax": {"legal_form": "TRUST"}}))
        self.assertTrue(pf.details_errors({"tax": {"legal_form": "LIMITED_COMPANY", "kra_pin": "A012345678Z"}}))


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class InvoiceLineTests(SimpleTestCase):
    def test_goods_line_with_stored_code(self):
        ln = invoices._goods_line("Sugar", product("B"), seller(), 2, "Bag", 100, 0, Decimal("200"), Decimal("32"), "B")
        self.assertEqual((ln["tax_code"], ln["net"], ln["tax"], ln["gross"]), ("B", "200.00", "32.00", "232.00"))

    def test_vat_worked_out_from_the_code_when_not_stored(self):
        ln = invoices._goods_line("Fuel", product("E"), seller(), 1, "L", 100, 0, Decimal("100"), None, "E")
        self.assertEqual(ln["tax"], "8.00")

    def test_old_lines_without_a_code(self):
        # VAT was charged: the product's rate; none was charged by a seller now registered: D, not B.
        self.assertEqual(invoices._legacy_code(product("", "true"), seller(), charged=True), "B")
        self.assertEqual(invoices._legacy_code(product("", "true"), seller(), charged=False), "D")
        self.assertEqual(invoices._legacy_code(product("A"), seller(), charged=False), "A")
        self.assertEqual(invoices._legacy_code(product("A"), seller("NOT_REGISTERED"), charged=False), "D")

    def test_service_line_vat_inside(self):
        ln = invoices._service_line("Room, 2 nights", seller(), 2, 2900, Decimal("5800"))
        self.assertEqual((ln["tax_code"], ln["net"], ln["tax"], ln["gross"]), ("B", "5000.00", "800.00", "5800.00"))

    def test_totals_per_code(self):
        lines = [invoices._goods_line("A", product("B"), seller(), 1, "", 100, 0, 100, None, "B"),
                 invoices._goods_line("B", product("A"), seller(), 1, "", 50, 0, 50, None, "A"),
                 invoices._goods_line("C", product("B"), seller(), 1, "", 10, 0, 10, None, "B")]
        net, tax, gross, by = invoices._totals(lines)
        self.assertEqual((net, tax, gross), (Decimal("160.00"), Decimal("17.60"), Decimal("177.60")))
        self.assertEqual(by["B"], {"net": "110.00", "tax": "17.60", "gross": "127.60"})
        self.assertEqual(by["A"]["tax"], "0.00")


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class TurnoverTests(SimpleTestCase):
    def test_levels(self):
        tot, vat = Decimal("1000000"), Decimal("5000000")
        self.assertEqual(compliance.notice_level(Decimal("999999"), "NOT_REGISTERED", tot, vat), "")
        self.assertEqual(compliance.notice_level(Decimal("1000000"), "NOT_REGISTERED", tot, vat), "TOT")
        self.assertEqual(compliance.notice_level(Decimal("5000000"), "DECLARED", tot, vat), "VAT")
        self.assertEqual(compliance.notice_level(Decimal("9000000"), "VERIFIED", tot, vat), "")

    def test_previous_month(self):
        self.assertEqual(compliance.previous_month(datetime.date(2026, 1, 15)), (2025, 12))
        self.assertEqual(compliance.previous_month(datetime.date(2026, 12, 12)), (2026, 11))


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class PrefixTests(SimpleTestCase):
    def test_invoice_number_prefix(self):
        self.assertEqual(invoices._prefix(SimpleNamespace(entity_code="DUKA01", pk="x")), "DUKA01")
        self.assertEqual(invoices._prefix(SimpleNamespace(entity_code="", pk="ab12cd34-0000")), "AB12CD")


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class RatesFromSettingsTests(SimpleTestCase):
    def test_rate_change_applies(self):
        T._cache["rates"] = None
        with mock.patch("authentication.system_settings.get", side_effect=lambda k: {"tax.vat_standard_pct": 14, "tax.vat_reduced_pct": 8}[k]):
            self.assertEqual(T.unit_vat(100, product("B"), seller()), Decimal("14.00"))
        T._cache["rates"] = None


class SilentUntilEtimsTests(SimpleTestCase):
    """User rule (2026-12-12): prices include all taxes; WaziPOS adds, deducts and shows none until eTIMS."""

    def setUp(self):
        self.seller = SimpleNamespace(tax_profile=SimpleNamespace(vat_status="VERIFIED", vat_registered_from=None))
        self.product = SimpleNamespace(tax_code="B", is_vatable="true")

    def test_the_switch_is_off(self):
        self.assertFalse(T.active())

    def test_no_vat_is_added_or_shown(self):
        self.assertFalse(T.charges_vat(self.seller))  # even a verified VAT-registered seller
        self.assertEqual(T.line_code(self.product, self.seller), "")
        self.assertEqual(T.unit_vat(Decimal("100"), self.product, self.seller), Decimal("0"))
        self.assertEqual(T.line_vat(Decimal("1000"), self.product, self.seller), Decimal("0"))
        self.assertEqual(T.inclusive_vat(Decimal("1160"), self.seller), Decimal("0"))
        self.assertEqual(T.unclaimable_vat(Decimal("100"), self.product, self.seller, SimpleNamespace(tax_profile=None)), Decimal("0"))

    def test_bills_and_invoices_carry_no_tax(self):
        from taxes import invoices

        self.assertIsNone(invoices.bill_tax(self.seller, Decimal("1160")))
        self.assertIsNone(invoices.issue("customer", SimpleNamespace(pk=1)))
        self.assertEqual(invoices.sweep(days=1), {})

    def test_no_reminders_or_notices(self):
        from taxes import compliance

        self.assertEqual(compliance.daily(), {})

    def test_no_withholding_on_network_payouts(self):
        from network.earnings import withholding

        self.assertEqual(withholding(Decimal("50000")), (Decimal("0"), Decimal("0")))
