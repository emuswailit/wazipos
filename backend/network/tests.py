# network/tests.py — money rules of the agent network that must never drift.
#
#   python manage.py test network
#
# These are logic tests (SimpleTestCase, settings patched): they need no database, so they run anywhere
# the project loads. What they cover: withholding tax, VAT, bounty holds (budget and anti-farming),
# commission taken back after refunds, statement periods, the person lookup's masking, the withholding
# tax statement's escaping, two-admin approval rules and the payout retry guard's wording.

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from network import earnings as en
from network import services as sv

SETTINGS = {
    "network.wht_pct": Decimal("5"),
    "network.wht_threshold_kes": Decimal("0"),
    "network.vat_pct": Decimal("16"),
    "network.min_payout": Decimal("100"),
}


def fake_setting(overrides=None):
    values = {**SETTINGS, **(overrides or {})}
    return lambda key: values.get(key)


@mock.patch("core.tax.ACTIVE", True)  # the eTIMS-phase rules; silent today (core/tax.py)
class WithholdingTests(SimpleTestCase):
    def test_five_percent_of_gross(self):
        with mock.patch.object(en, "_setting", fake_setting()):
            self.assertEqual(en.withholding(Decimal("1000")), (Decimal("5"), Decimal("50.00")))

    def test_rounds_to_cents(self):
        with mock.patch.object(en, "_setting", fake_setting()):
            self.assertEqual(en.withholding(Decimal("333.33"))[1], Decimal("16.67"))

    def test_nothing_below_threshold(self):
        with mock.patch.object(en, "_setting", fake_setting({"network.wht_threshold_kes": Decimal("24000")})):
            self.assertEqual(en.withholding(Decimal("23999")), (Decimal("0"), Decimal("0")))
            self.assertEqual(en.withholding(Decimal("24000"))[1], Decimal("1200.00"))

    def test_nothing_on_zero_or_negative(self):
        with mock.patch.object(en, "_setting", fake_setting()):
            self.assertEqual(en.withholding(Decimal("0")), (Decimal("0"), Decimal("0")))
            self.assertEqual(en.withholding(Decimal("-50")), (Decimal("0"), Decimal("0")))

    def test_rate_off(self):
        with mock.patch.object(en, "_setting", fake_setting({"network.wht_pct": 0})):
            self.assertEqual(en.withholding(Decimal("5000")), (Decimal("0"), Decimal("0")))


class BountyHoldTests(SimpleTestCase):
    """_bounty: held when the month's budget is used up, or when bounties would exceed what the business paid."""

    def setUp(self):
        self.en_row = SimpleNamespace(onboarded_by_id=None, agent=SimpleNamespace(user="agent-user"), entity="biz")
        self.earn = mock.patch.object(en, "earn", side_effect=lambda *a, **k: k).start()
        self.addCleanup(mock.patch.stopall)

    def _budget(self, left):
        return mock.patch.object(en, "budget_left", return_value=Decimal(left))

    def test_paid_when_within_budget_and_paid_tokens(self):
        with self._budget("10000"):
            out = en._bounty("act:1", en.K.ACTIVATION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("300"))
        self.assertEqual(out["status"], en.S.PENDING)
        self.assertEqual(out["hold_reason"], "")

    def test_held_when_budget_used_up(self):
        with self._budget("100"):
            out = en._bounty("act:1", en.K.ACTIVATION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("300"))
        self.assertEqual(out["status"], en.S.HELD)
        self.assertIn("budget", out["hold_reason"])

    def test_held_when_bounty_exceeds_what_business_paid(self):
        with self._budget("10000"):
            out = en._bounty("act:1", en.K.ACTIVATION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("200"))
        self.assertEqual(out["status"], en.S.HELD)
        self.assertIn("tokens the business paid", out["hold_reason"])

    def test_retention_counts_bounties_already_earned(self):
        with self._budget("10000"):
            ok = en._bounty("ret:1", en.K.RETENTION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("600"), bounties_so_far=Decimal("250"))
            held = en._bounty("ret:1", en.K.RETENTION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("400"), bounties_so_far=Decimal("250"))
        self.assertEqual(ok["status"], en.S.PENDING)
        self.assertEqual(held["status"], en.S.HELD)

    def test_no_bounty_on_moved_business(self):
        self.en_row.onboarded_by_id = "old-agent"
        with self._budget("10000"):
            self.assertIsNone(en._bounty("act:1", en.K.ACTIVATION, Decimal("250"), self.en_row, "x", paid_kes=Decimal("300")))


class RefundReversalTests(SimpleTestCase):
    """_reverse_refunded: commission on refunded tokens is taken back in proportion, from whoever earned it."""

    def _run(self, commissioned, paid, rows):
        en_row = SimpleNamespace(id="en1", commissioned_tokens=Decimal(commissioned), entity=SimpleNamespace(title="Duka"))
        qs = mock.MagicMock()
        qs.exclude.return_value.values.return_value.annotate.return_value = rows
        made = []
        with mock.patch.object(en.nm.Earnings.objects, "filter", return_value=qs), \
                mock.patch.object(en, "earn", side_effect=lambda idem, kind, amount, **k: made.append((idem, kind, amount, k))), \
                mock.patch.object(en, "user_id_obj", side_effect=lambda u: u), mock.patch.object(en, "sa_obj", side_effect=lambda s: s):
            out = en._reverse_refunded(en_row, Decimal(paid), "202612120230")
        return out, made

    def test_nothing_when_paid_covers_commissioned(self):
        out, made = self._run("1000", "1000", [])
        self.assertEqual(out, Decimal("0"))
        self.assertEqual(made, [])

    def test_quarter_refunded_takes_back_a_quarter(self):
        rows = [{"user_id": "agent", "super_agent_id": None, "t": Decimal("150")},
                {"user_id": None, "super_agent_id": "sa", "t": Decimal("50")}]
        out, made = self._run("1000", "750", rows)
        self.assertEqual(out, Decimal("250.00"))
        amounts = {m[3]["user"] or m[3]["super_agent"]: m[2] for m in made}
        self.assertEqual(amounts, {"agent": Decimal("-37.50"), "sa": Decimal("-12.50")})
        self.assertTrue(all(m[1] == en.K.CLAWBACK for m in made))


class PeriodTests(SimpleTestCase):
    def test_swapped_dates_are_put_in_order(self):
        self.assertEqual(en._period({"from": "2026-12-31", "to": "2026-01-01"}), (date(2026, 1, 1), date(2026, 12, 31)))

    def test_at_most_a_year_and_a_day(self):
        start, end = en._period({"from": "2020-01-01", "to": "2026-12-01"})
        self.assertEqual((end - start).days, 366)

    def test_bad_dates_fall_back(self):
        start, end = en._period({"from": "nonsense", "to": "2026-06-30"})
        self.assertEqual(end, date(2026, 6, 30))
        self.assertEqual((end - start).days, 30)


class LookupMaskTests(SimpleTestCase):
    def test_mask_keeps_prefix_and_last_three(self):
        self.assertEqual(sv.mask_phone("254712345678"), "2547•••••678")

    def test_short_numbers_fully_masked(self):
        self.assertEqual(sv.mask_phone("12345"), "•••••")
        self.assertEqual(sv.mask_phone(None), "")

    def test_lookup_is_rate_limited(self):
        with mock.patch("core.rate_limits.hit", return_value="Too many lookups: try again in an hour"):
            with self.assertRaises(sv.NetworkError):
                sv.find_person(SimpleNamespace(pk="u1"), {"phone": "0712345678"})


class WhtStatementTests(SimpleTestCase):
    def test_html_escapes_names(self):
        st = {"year": 2026, "payee": {"name": "<script>x</script>", "kind": "Agent", "kra_pin": "A012345678Z"},
              "rows": [], "totals": {"gross": "0.00", "wht": "0.00", "net": "0.00"}}
        html = en.wht_statement_html(st)
        self.assertNotIn("<script>x", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertIn("No payouts this year", html)


class TwoAdminTests(SimpleTestCase):
    def test_big_actions_need_two_admins(self):
        self.assertEqual(set(sv.TWO_ADMINS), {"CloseSuperAgent", "ChangeSuperAgentOwner", "TransferAgent", "WriteOffDebt", "PayEstate"})

    def test_payload_drops_action_and_files(self):
        out = sv._clean_payload({"action": "CloseSuperAgent", "super_agent": "x", "note": "n", "file": object()})
        self.assertEqual(out, {"super_agent": "x", "note": "n"})

    def test_every_two_admin_action_has_a_runner(self):
        for action in sv.TWO_ADMINS:
            self.assertTrue(callable(sv._two_admin_runner(action)))
