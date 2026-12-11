# products/tests.py — stock arithmetic that every shop, wholesaler, bar and kitchen relies on.
#
#   python manage.py test products
#
# Logic tests (SimpleTestCase): no database. Products are stand-ins (SimpleNamespace) carrying only
# the fields the code reads; ladders are given through _ladder_cache, as products/ladder.py allows.
#
#   units.py   whole units and parts: selling, opening a sealed unit, returns re-sealing, labels
#   ladder.py  rungs (tot -> bottle -> carton): conversions to stock terms, prices per rung, descriptions
#   skus.py    readable SKU codes, and allocation across stock lines (expiring first)

from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from products import ladder as L
from products import skus
from products import units as U


def whisky(**kw):
    """A 750 ml bottle sold whole or in 25 ml tots (30 per bottle)."""
    base = dict(title="Whisky", sold_in_parts=True, content_per_unit=750, part_size=25, part_label="tot",
                packaging="bottle", measure="VOLUME", parts_in_unit=None)
    base.update(kw)
    return SimpleNamespace(**base)


def soap(**kw):
    """A product only ever sold whole."""
    base = dict(title="Soap", sold_in_parts=False, content_per_unit=0, part_size=0, part_label="", packaging="bar", measure="")
    base.update(kw)
    return SimpleNamespace(**base)


class SoldInPartsTests(SimpleTestCase):
    def test_needs_flag_content_and_part_size(self):
        self.assertTrue(U.sells_in_parts(whisky()))
        self.assertFalse(U.sells_in_parts(whisky(sold_in_parts=False)))
        self.assertFalse(U.sells_in_parts(whisky(part_size=0)))
        self.assertFalse(U.sells_in_parts(whisky(content_per_unit=None)))
        self.assertFalse(U.sells_in_parts(None))

    def test_parts_per_unit_from_content_or_own_count(self):
        self.assertEqual(U.parts_per_unit(whisky()), Decimal("30"))
        self.assertEqual(U.parts_per_unit(whisky(parts_in_unit=28)), Decimal("28"))
        self.assertEqual(U.parts_per_unit(soap()), Decimal("1"))

    def test_whole_only_products_count_in_ones(self):
        self.assertEqual(U.content_per_unit(soap()), Decimal("1"))
        self.assertEqual(U.part_size(soap()), Decimal("1"))

    def test_parts_refused_for_whole_only_products(self):
        with self.assertRaises(U.InsufficientStock):
            U.content_needed(soap(), U.PART, 1)


class TakeAndGiveBackTests(SimpleTestCase):
    def test_whole_unit_sale_takes_sealed_stock(self):
        self.assertEqual(U.take(10, 0, whisky(), U.FULL, 3), (7, Decimal("0")))

    def test_whole_unit_sale_refused_beyond_stock(self):
        with self.assertRaises(U.InsufficientStock):
            U.take(2, 500, whisky(), U.FULL, 3)

    def test_tots_pour_from_the_open_bottle_first(self):
        self.assertEqual(U.take(5, 100, whisky(), U.PART, 2), (5, Decimal("50")))

    def test_tots_open_a_sealed_bottle_when_short(self):
        # 2 tots = 50 ml; 25 ml open -> open a bottle (775 ml) -> 725 left
        self.assertEqual(U.take(5, 25, whisky(), U.PART, 2), (4, Decimal("725")))

    def test_tots_refused_when_everything_is_used(self):
        with self.assertRaises(U.InsufficientStock):
            U.take(0, 25, whisky(), U.PART, 2)

    def test_can_take_counts_open_and_sealed(self):
        self.assertTrue(U.can_take(1, 0, whisky(), U.PART, 30))
        self.assertFalse(U.can_take(1, 0, whisky(), U.PART, 31))
        self.assertTrue(U.can_take(1, 0, whisky(), U.FULL, 1))
        self.assertFalse(U.can_take(0, 700, whisky(), U.FULL, 1))

    def test_returned_tots_reseal_a_full_bottle(self):
        # 725 ml open + 2 tots back = 775 ml -> one bottle re-sealed, 25 ml open
        self.assertEqual(U.give_back(4, 725, whisky(), U.PART, 2), (5, Decimal("25")))

    def test_take_then_give_back_is_the_same_stock(self):
        p = whisky()
        for full, open_, unit, qty in ((5, 25, U.PART, 7), (3, 0, U.FULL, 2), (2, 740, U.PART, 31)):
            after = U.take(full, open_, p, unit, qty)
            back = U.give_back(*after, p, unit, qty)
            self.assertEqual(U.available_content(*back, p), U.available_content(full, open_, p), (full, open_, unit, qty))

    def test_whole_unit_returns_add_sealed_stock(self):
        self.assertEqual(U.give_back(3, 100, whisky(), U.FULL, 2), (5, Decimal("100")))


class LabelTests(SimpleTestCase):
    def test_describe_open_and_sealed(self):
        self.assertEqual(U.describe(11, 350, whisky()), "11 bottles + 14 tots")
        self.assertEqual(U.describe(1, 0, whisky()), "1 bottle")
        self.assertEqual(U.describe(40, 0, soap()), "40 bars")

    def test_fmt_never_scientific(self):
        self.assertEqual(U.fmt(Decimal("3E+1")), "30")
        self.assertEqual(U.fmt("2.500"), "2.5")
        self.assertEqual(U.fmt(None), "0")

    def test_D_tolerates_rubbish(self):
        self.assertEqual(U.D("abc"), Decimal("0"))
        self.assertEqual(U.D("", "5"), Decimal("5"))


# ---------------------------------------------------------------- unit ladder

def laddered(title, rungs):
    return SimpleNamespace(title=title, _ladder_cache=rungs)


def whisky_ladder():
    return laddered("Whisky", [L.Rung("TOT", "tot", 1, can_buy=False), L.Rung("BOTTLE", "bottle", 30, is_stock_unit=True),
                               L.Rung("CARTON", "carton", 360)])


def tablets_ladder():
    return laddered("Tablets", [L.Rung("TABLET", "tablet", 1), L.Rung("STRIP", "strip", 10), L.Rung("BOX", "box", 100, is_stock_unit=True)])


class LadderTests(SimpleTestCase):
    def test_code_is_safe_and_short(self):
        self.assertEqual(L._code("Big carton (12)"), "BIG_CARTON_12")
        self.assertEqual(L._code(""), "UNIT")
        self.assertEqual(len(L._code("x" * 50)), 20)

    def test_full_and_part_mean_stock_and_base(self):
        p = whisky_ladder()
        self.assertEqual(L.rung(p, "FULL").code, "BOTTLE")
        self.assertEqual(L.rung(p, "PART").code, "TOT")
        with self.assertRaises(L.LadderError):
            L.rung(p, "CRATE")

    def test_bigger_rungs_convert_to_whole_stock_units(self):
        self.assertEqual(L.to_stock_terms(whisky_ladder(), "CARTON", 2), ("FULL", Decimal("24"), 12))

    def test_smaller_rungs_convert_to_base_units(self):
        self.assertEqual(L.to_stock_terms(tablets_ladder(), "STRIP", 3), ("PART", Decimal("30"), 10))

    def test_rung_not_a_whole_number_of_stock_units_is_refused(self):
        p = laddered("Odd", [L.Rung("ONE", "one", 1), L.Rung("PACK", "pack", 4, is_stock_unit=True), L.Rung("CASE", "case", 10)])
        with self.assertRaises(L.LadderError):
            L.to_stock_terms(p, "CASE", 1)

    def test_describe_biggest_rungs_first(self):
        self.assertEqual(L.describe(tablets_ladder(), 235), "2 boxs 3 strips 5 tablets")
        self.assertEqual(L.describe(whisky_ladder(), 0), "0 bottles")

    def test_rung_price_multiplies_the_stock_price(self):
        self.assertEqual(L.rung_price(whisky_ladder(), "CARTON", selling_price="2500"), Decimal("30000.00"))

    def test_rung_price_own_price_wins_for_bigger_rungs(self):
        self.assertEqual(L.rung_price(whisky_ladder(), "CARTON", selling_price="2500", unit_prices={"CARTON": "28000"}), Decimal("28000"))

    def test_smaller_rungs_priced_from_the_part_price(self):
        self.assertEqual(L.rung_price(tablets_ladder(), "STRIP", selling_price="900", part_price="10"), Decimal("100.00"))
        self.assertIsNone(L.rung_price(tablets_ladder(), "STRIP", selling_price="900"))

    def test_legacy_ladder_from_sold_in_parts_fields(self):
        rungs = L._legacy(whisky())
        self.assertEqual([(r.name, r.base_qty, r.is_stock_unit) for r in rungs], [("tot", 1, False), ("bottle", 30, True)])
        self.assertEqual([(r.name, r.base_qty) for r in L._legacy(soap())], [("bar", 1)])


# ---------------------------------------------------------------- SKUs

class SkuCodeTests(SimpleTestCase):
    def test_initials_of_several_words(self):
        self.assertEqual(skus._initials("Men's Slim Fit Chinos"), "MSFC")

    def test_one_word_keeps_its_start(self):
        self.assertEqual(skus._initials("Paracetamol"), "PARACE")
        self.assertEqual(skus._initials(""), "ITEM")

    def test_code_is_stable_and_carries_size_colour_pack(self):
        product = SimpleNamespace(pk="5b1f2c7e-0000-4000-8000-000000000001", title="Men's Slim Fit Chinos")
        variant = SimpleNamespace(size="32", color="Navy blue")
        a = skus.make_code(product, variant, "box x 12")
        self.assertEqual(a, skus.make_code(product, variant, "box x 12"))
        parts = a.split("-")
        self.assertEqual(parts[0], "MSFC")
        self.assertEqual(parts[2:], ["32", "NAV", "BOXX12"])
        self.assertLessEqual(len(a), 36)

    def test_pack_only_for_manufacturer_batches(self):
        self.assertEqual(skus.pack_of(SimpleNamespace(packs_per_unit=12, unit_of_issue="carton")), "CARTONX12")
        self.assertEqual(skus.pack_of(SimpleNamespace()), "")


class AllocateTests(SimpleTestCase):
    """allocate(): stock leaves the SKU's lines in the order selling_lines gives (expiring first), net of reservations."""

    def _sku(self):
        return SimpleNamespace(tier="RETAILER", label="Panadol 10s")

    def _line(self, qty, reserved=0):
        return SimpleNamespace(current_unit_quantity=qty, reserved_unit_quantity=reserved)

    def test_takes_from_first_lines_first(self):
        a, b = self._line(3), self._line(10)
        with mock.patch.object(skus, "selling_lines", return_value=[a, b]):
            self.assertEqual(skus.allocate(self._sku(), 5), [(a, 3), (b, 2)])

    def test_reserved_stock_is_not_sold(self):
        a, b = self._line(3, reserved=3), self._line(10, reserved=4)
        with mock.patch.object(skus, "selling_lines", return_value=[a, b]):
            self.assertEqual(skus.allocate(self._sku(), 6), [(b, 6)])

    def test_not_enough_says_how_many(self):
        with mock.patch.object(skus, "selling_lines", return_value=[self._line(2), self._line(1)]):
            with self.assertRaisesMessage(ValueError, "Only 3 of Panadol 10s in stock"):
                skus.allocate(self._sku(), 5)

    def test_zero_or_negative_refused(self):
        with self.assertRaises(ValueError):
            skus.allocate(self._sku(), 0)
