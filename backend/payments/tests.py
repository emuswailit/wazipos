# payments/tests.py — money-moving rules that must never drift.
#
#   python manage.py test payments
#
# Logic tests (SimpleTestCase): no database, no JamboPay. What they cover:
#   phone numbers -> mobile-money network (core/phone_number_utils, used for every payout)
#   payout_core   amounts in JamboPay's formats, OTP-only release, JamboPay error messages
#   JamboPay's API document: status by ref, 2xx, error bodies, serviceType, bank codes, IPRS replies
#   what JamboPay really receives: PIN only for automatic releases from the WaziPOS account
#   JamboPay tariff bands (user wallet payouts)
#   business wallets: who may have one, payout amounts, and the consent order (maker -> every
#                     checker -> business administrator -> owner's OTP)
#   order payouts: how JamboPay's transaction words map to PAID / FAILED

import json
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase

from core.phone_number_utils import get_telco_by_phone_number
from payments.utils import entity_wallets as ew
from payments.utils import order_payouts as op
from payments.utils import payout_core as pc
from payments.utils.jambopay_tariff import get_tariff
from payments.utils.user_wallets import WalletError, _amount as wallet_amount


class TelcoTests(SimpleTestCase):
    def test_safaricom_07_numbers(self):
        self.assertEqual(get_telco_by_phone_number("0712345678"), ("MPESA", "254712345678"))
        self.assertEqual(get_telco_by_phone_number("254722000111"), ("MPESA", "254722000111"))

    def test_airtel_07_numbers(self):
        self.assertEqual(get_telco_by_phone_number("0733123456")[0], "AIRTELMONEY")
        self.assertEqual(get_telco_by_phone_number("0750123456")[0], "AIRTELMONEY")

    def test_airtel_010_numbers(self):
        self.assertEqual(get_telco_by_phone_number("0100123456")[0], "AIRTELMONEY")

    def test_safaricom_011_numbers(self):
        # Safaricom owns 0110-0115; paying them as Airtel Money would send money to the wrong network.
        self.assertEqual(get_telco_by_phone_number("0110123456")[0], "MPESA")
        self.assertEqual(get_telco_by_phone_number("254115123456")[0], "MPESA")

    def test_unknown_network_still_normalised(self):
        self.assertEqual(get_telco_by_phone_number("0771234567"), (None, "254771234567"))

    def test_empty_or_foreign_numbers(self):
        self.assertEqual(get_telco_by_phone_number(""), (None, ""))
        self.assertEqual(get_telco_by_phone_number("+447700900123"), (None, ""))


class PayoutCoreTests(SimpleTestCase):
    def test_amount_formats_jambopay_expects(self):
        with mock.patch.object(pc, "_network", return_value="MPESA"):
            self.assertEqual(pc._payout_amount("MOBILE", Decimal("20.70"), "0712345678"), 20)
        with mock.patch.object(pc, "_network", return_value="AIRTELMONEY"):
            self.assertEqual(pc._payout_amount("MOBILE", Decimal("10"), "0733123456"), "10")
        self.assertEqual(pc._payout_amount("PAYBILL", Decimal("10.9")), 10.0)
        self.assertEqual(pc._payout_amount("BANK", 250), "250")
        self.assertEqual(pc._payout_amount("TILL", 99), "99")

    def test_payouts_are_released_with_otp_only(self):
        self.assertEqual(pc._verification(None), "OTP")
        self.assertEqual(pc._verification("otp"), "OTP")
        with self.assertRaises(pc.PayoutError):
            pc._verification("PIN")
        with self.assertRaises(pc.PayoutError):
            pc._verification("FINGERPRINT")

    def test_reasons_from_jambopay_bodies(self):
        self.assertEqual(pc.reasons({"message": ["Insufficient funds", ""]}, "x"), ["Insufficient funds"])
        self.assertEqual(pc.reasons({"error": "Bad account"}, "x"), ["Bad account"])
        self.assertEqual(pc.reasons({}, "Payout failed"), ["Payout failed"])
        self.assertEqual(pc.reasons(None, "Payout failed"), ["Payout failed"])

    def test_authorize_path_by_kind(self):
        self.assertEqual(pc.authorize_path("WALLET"), pc.TRANSFER_AUTHORIZE_PATH)
        self.assertEqual(pc.authorize_path("MOBILE"), pc.PAYOUT_AUTHORIZE_PATH)


class TariffTests(SimpleTestCase):
    def test_band_edges(self):
        self.assertEqual(get_tariff(100, "JambopayWalletUser"), 0.00)
        self.assertEqual(get_tariff(101, "JambopayWalletUser"), 7.00)
        self.assertEqual(get_tariff(499, "UnregisteredUser"), 49.00)
        self.assertEqual(get_tariff(500, "TillBusinessPayments"), 22.00)

    def test_bank_transfers_free_in_low_bands(self):
        for amount in (1, 150, 750):
            self.assertEqual(get_tariff(amount, "TransferToBank"), 0.00)

    def test_every_band_has_a_price_for_every_channel(self):
        channels = ("JambopayWalletUser", "UnregisteredUser", "WithdrawAtAgent", "TransferToBank", "TillBusinessPayments")
        for amount in (1, 100, 101, 499, 500, 999, 1000, 1499, 1500, 2499, 2500, 3499, 3500, 4999, 5000, 7499, 7500,
                       9999, 10000, 14999, 15000, 19999, 20000, 34999, 35000, 49999, 50000, 69999, 70000, 150000):
            for ch in channels:
                self.assertIsNotNone(get_tariff(amount, ch), (amount, ch))

    def test_outside_the_table_has_no_price(self):
        self.assertIsNone(get_tariff(0, "JambopayWalletUser"))
        self.assertIsNone(get_tariff(150001, "JambopayWalletUser"))


class WalletAmountTests(SimpleTestCase):
    def test_user_wallet_amounts_are_whole_shillings_within_limits(self):
        self.assertEqual(wallet_amount("100.4", Decimal("10")), Decimal("100"))
        with self.assertRaises(WalletError):
            wallet_amount("5", Decimal("10"))
        with self.assertRaises(WalletError):
            wallet_amount("200000", Decimal("10"), Decimal("150000"))
        with self.assertRaises(WalletError):
            wallet_amount("abc", Decimal("10"))

    def test_business_wallet_payout_minimum(self):
        self.assertEqual(ew._amount("250"), Decimal("250"))
        with self.assertRaises(ew.EntityWalletError):
            ew._amount("9")
        with self.assertRaises(ew.EntityWalletError):
            ew._amount(None)


class WalletRuleTests(SimpleTestCase):
    def test_manufacturers_and_platform_have_none(self):
        for t in ("GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer", "Default", "Bank", "Charity", "", None):
            self.assertIsNone(ew.wallet_rule(t), t)

    def test_super_agents_must_have_one(self):
        self.assertEqual(ew.wallet_rule("SuperAgent"), "REQUIRED")

    def test_everyone_else_may(self):
        for t in ("GeneralRetailer", "PharmaceuticalWholesaler", "Restaurant", "Hotel", "TransportCompany"):
            self.assertEqual(ew.wallet_rule(t), "OPTIONAL", t)

    def test_wallet_name(self):
        self.assertEqual(ew.wallet_name(SimpleNamespace(title="Mama Duka")), "Mama Duka - collection account")


class PayoutConsentOrderTests(SimpleTestCase):
    """waiting_for(): maker first (any one), then every checker, then the business administrator, then the owner's OTP."""

    def setUp(self):
        self.users = mock.patch("authentication.models.Users.objects.filter", side_effect=lambda pk__in: sorted(pk__in)).start()
        self.addCleanup(mock.patch.stopall)
        self.owner = SimpleNamespace(pk="owner")
        mock.patch.object(ew, "administrator_of", return_value=self.owner).start()

    def _wait(self, makers=(), checkers=(), biz_admin=None, consents=None, extra=None):
        mock.patch.object(ew, "maker_ids", return_value=set(makers)).start()
        mock.patch.object(ew, "checker_ids", return_value=set(checkers)).start()
        mock.patch.object(ew, "business_admin", return_value=SimpleNamespace(pk=biz_admin) if biz_admin else None).start()
        c = {"MAKER": set(), "CHECKER": set(), "BUSINESS_ADMIN": set()}
        for role, ids in (consents or {}).items():
            c[role] = set(ids)
        mock.patch.object(ew, "_consents", return_value=c).start()
        return ew.waiting_for(SimpleNamespace(wallet=SimpleNamespace(), entity=SimpleNamespace()), extra)

    def test_no_gates_goes_straight_to_the_owner(self):
        step, people = self._wait()
        self.assertEqual(step, "PENDING_ADMIN")
        self.assertEqual(people, [self.owner])

    def test_a_maker_must_agree_first(self):
        self.assertEqual(self._wait(makers={"m1", "m2"})[0], "PENDING_MAKER")

    def test_any_one_maker_is_enough(self):
        self.assertEqual(self._wait(makers={"m1", "m2"}, consents={"MAKER": {"m2"}})[0], "PENDING_ADMIN")

    def test_every_checker_must_agree(self):
        step, people = self._wait(checkers={"c1", "c2"}, consents={"CHECKER": {"c1"}})
        self.assertEqual(step, "PENDING_CHECKER")
        self.assertEqual(people, ["c2"])

    def test_business_administrator_after_checkers(self):
        step, people = self._wait(checkers={"c1"}, biz_admin="ba", consents={"CHECKER": {"c1"}})
        self.assertEqual(step, "PENDING_BIZ_ADMIN")
        self.assertEqual(people[0].pk, "ba")

    def test_consents_about_to_be_recorded_count(self):
        self.assertEqual(self._wait(makers={"m1"}, extra={"MAKER": {"m1"}})[0], "PENDING_ADMIN")


class PayoutStateWordsTests(SimpleTestCase):
    def test_paid_and_failed_words_never_overlap(self):
        self.assertFalse(op.PAYOUT_PAID & op.PAYOUT_FAILED)

    def test_reversed_and_cancelled_count_as_failed(self):
        for word in ("REVERSED", "CANCELLED", "CANCELED", "DECLINED", "EXPIRED"):
            self.assertIn(word, op.PAYOUT_FAILED)

    def test_lookup_maps_jambopay_states(self):
        row = SimpleNamespace(psp_reference="JP1", reference_number="WZ1")
        for raw, state in (("successful", "PAID"), ("Reversed", "FAILED"), ("PENDING", "PENDING")):
            with mock.patch("payments.utils.system_till.fetch_transaction", return_value={"status": raw}):
                self.assertEqual(op.payout_lookup(row, "token")[0], state, raw)

    def test_lookup_falls_back_to_our_order_id(self):
        row = SimpleNamespace(psp_reference="", reference_number="WZ1")
        with mock.patch("payments.utils.system_till.fetch_transaction", return_value={"status": "PAID"}) as fetch:
            state, _tx, by = op.payout_lookup(row, "token")
        self.assertEqual((state, by), ("PAID", "orderId WZ1"))
        fetch.assert_called_once_with("WZ1", "token")

    def test_lookup_unknown_when_jambopay_says_nothing(self):
        row = SimpleNamespace(psp_reference="JP1", reference_number="WZ1")
        with mock.patch("payments.utils.system_till.fetch_transaction", return_value=None):
            self.assertEqual(op.payout_lookup(row, "token"), ("UNKNOWN", None, None))


class PayoutVerificationSentTests(SimpleTestCase):
    """The body that leaves for JamboPay (through client.request, only the network is mocked)."""

    def setUp(self):
        client = pc.jambopay
        self.pin_on = True
        reply = mock.Mock(status_code=201, content=b"{}", text="{}", headers={})
        reply.json.return_value = {"ref": "JP1"}
        for p in (
            mock.patch.object(client, "get_token", return_value=(None, "token")),
            mock.patch.object(client, "blocked_for", return_value=0),
            mock.patch.object(client, "_take_slot", return_value=True),
            mock.patch.object(client, "_reachable"),
            mock.patch.object(client, "_is_rate_limited", return_value=False),
            mock.patch.object(pc, "till_pin", return_value="0000"),
            mock.patch.object(pc, "escrow_auto_release_on", side_effect=lambda: self.pin_on),
            mock.patch("payments.utils.collection.collection_account_or_none", return_value="TILL"),
        ):
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch.object(client.requests, "request", return_value=reply)
        self.sent = p.start()
        self.addCleanup(p.stop)

    def _bodies(self):
        return [json.loads(c.kwargs["data"]) for c in self.sent.call_args_list]

    def test_automatic_release_reaches_jambopay_as_pin(self):
        for kind in ("TILL", "WALLET"):  # /payout and /wallet/transaction/transfer
            self.sent.reset_mock()
            self.assertEqual(pc.release_from_escrow(100, kind, "555", None, "WZ1", "test"), "JP1")
            created, authorised = self._bodies()
            self.assertEqual((created["accountFrom"], created["verificationType"]), ("TILL", "PIN"))
            self.assertEqual(authorised["ref"], "JP1")

    def test_every_other_payout_reaches_jambopay_as_otp(self):
        for account in ("TILL", "OTHER"):
            for kind in ("TILL", "WALLET"):
                self.sent.reset_mock()
                pc.create(account, 100, kind, "555", None, "WZ1", "test")
                self.assertEqual(self._bodies()[0]["verificationType"], "OTP")

    def test_a_pin_asked_for_outside_the_payout_core_is_sent_as_otp(self):
        for path in ("/payout", "/wallet/transaction/transfer"):
            for account in ("TILL", "OTHER"):
                self.sent.reset_mock()
                pc.jambopay.post(path, data=json.dumps({"accountFrom": account, "verificationType": "PIN"}))
                self.assertEqual(self._bodies()[0]["verificationType"], "OTP")

    def test_the_payout_core_cannot_send_a_pin_for_another_account_or_when_off(self):
        pc._call("/payout", {"accountFrom": "OTHER", "verificationType": "PIN"})
        self.pin_on = False
        pc._call("/payout", {"accountFrom": "TILL", "verificationType": "PIN"})
        self.assertEqual([b["verificationType"] for b in self._bodies()], ["OTP", "OTP"])


class JamboPayDocumentTests(SimpleTestCase):
    """The rules of JamboPay's API document (v1.1, July 2023)."""

    def setUp(self):
        self.redis = {}
        client = pc.jambopay
        for name, new in (("_rget", self.redis.get), ("_rset", lambda k, v, ttl=None: self.redis.__setitem__(k, v)), ("_settle", mock.Mock())):
            p = mock.patch.object(client, name, new)
            p.start()
            self.addCleanup(p.stop)

    def _reply(self, status, body):
        return mock.Mock(status_code=status, json=mock.Mock(return_value=body))

    def _status(self, *replies):
        with mock.patch.object(pc.jambopay, "get", side_effect=list(replies)) as get:
            data = pc.jambopay._check_status("ORD1", "key", 15)
        return data, [c.args[0].rsplit("/", 1)[1] for c in get.call_args_list]

    def _paid(self, status=201, **extra):
        return self._reply(status, {"status": "success", "orderId": "ORD1", **extra})

    def test_status_accepts_200_and_201(self):
        for code in (200, 201):
            self.assertEqual(self._status(self._paid(code))[0]["status"], "SUCCESS")

    def test_status_is_asked_by_jambopays_ref_first(self):
        pc.jambopay._remember_ref({"data": json.dumps({"orderId": "ORD1"})}, self._reply(201, {"ref": "JP9"}))
        data, asked = self._status(self._paid())
        self.assertEqual((data["status"], asked), ("SUCCESS", ["JP9"]))

    def test_status_falls_back_to_the_order_id(self):
        pc.jambopay._remember_ref({"data": json.dumps({"orderId": "ORD1"})}, self._reply(201, {"ref": "JP9"}))
        for first in (self._reply(404, {}), self._paid(orderId="ANOTHER")):
            data, asked = self._status(first, self._paid())
            self.assertEqual((data["status"], asked), ("SUCCESS", ["JP9", "ORD1"]))

    def test_an_error_body_is_not_a_payment_state(self):
        self.assertIsNone(self._status(self._reply(200, {"status": 404, "message": ["Resource not found"]}))[0])
        self.assertIsNone(self._status(self._reply(503, {"message": ["down"]}))[0])

    def test_bank_codes_as_jambopay_lists_them(self):
        for ours, theirs in (("01", "1"), ("07", "7"), ("11", "11"), ("68", "68"), ("60", "30"), (None, "")):
            self.assertEqual(pc.jambopay_bank_code(ours), theirs)

    def test_service_type(self):
        from payments.utils import system_till as st

        for top_up, expected in ((False, "MERCHANTPAYMENT"), (True, "TOPUP")):
            with mock.patch.object(st.jambopay, "post", return_value=self._reply(201, {"ref": "JP1"})) as post:
                errors, _result, _telco = st.push_to_account("154", "ORD1", 10, "0712345678", top_up=top_up)
            self.assertEqual((errors, json.loads(post.call_args.kwargs["data"])["data"]["serviceType"]), ([], expected))

    def test_iprs_replies(self):
        from intergrations.jambopay.jambopay_wallet import iprs_result

        person = {"id": 0, "firstName": "JANE", "lastName": "DOE", "idNumber": "1", "gender": "F"}
        self.assertEqual(iprs_result(201, person), ([], person))
        self.assertEqual(iprs_result(404, {"status": 404, "message": ["Not found"]}), (["Not found"], None))
        self.assertEqual(iprs_result(200, {"status": "404", "message": ["Not found"]}), (["Not found"], None))
        self.assertEqual(iprs_result(200, {"statusCode": 400, "message": "Bad ID"}), (["Bad ID"], None))
        self.assertIn("could not be reached", iprs_result(503, {"message": ["x"]})[0][0])


class UnknownPayoutOutcomeTests(SimpleTestCase):
    """A payout whose authorisation got no clear answer may have been paid: it is never sent twice."""

    def _call(self, *replies):
        return mock.patch.object(pc, "_call", side_effect=list(replies))

    def _escrow(self):
        for name, value in (("_escrow_pin_allowed", True), ("till_pin", "1234")):
            p = mock.patch.object(pc, name, return_value=value)
            p.start()
            self.addCleanup(p.stop)
        p = mock.patch("payments.utils.collection.collection_account_or_none", return_value="TILL")
        p.start()
        self.addCleanup(p.stop)

    def _release(self, saved):
        return pc.release_from_escrow(100, "TILL", "555", None, "WZ1", "test", on_created=saved.append)

    def test_server_errors_while_authorising_are_unknown_not_refused(self):
        for status in (500, 502, 504, 520, 524):
            with self._call((status, {"message": "x"})), self.assertRaises(pc.PayoutUnreachable):
                pc.authorize("JP1", "1234", kind="TILL")

    def test_a_clear_refusal_is_still_a_refusal(self):
        with self._call((400, {"message": ["Wrong OTP"]})), self.assertRaises(pc.PayoutError):
            pc.authorize("JP1", "1234", kind="TILL")

    def test_calls_held_back_on_our_side_were_not_sent(self):
        busy = {"message": ["Busy"], "error_code": pc.jambopay.ERROR_CODE}
        with self._call((503, busy)), self.assertRaises(pc.PayoutNotSent):
            pc.authorize("JP1", "1234", kind="TILL")

    def test_the_reference_is_saved_before_authorising(self):
        self._escrow()
        for failure, error in ((pc.PayoutUnreachable("timeout"), pc.PayoutUnreachable), ((504, {}), pc.PayoutUnreachable)):
            saved = []
            with self._call((201, {"ref": "JP1"}), failure), self.assertRaises(error):
                self._release(saved)
            self.assertEqual(saved, ["JP1"])

    def test_nothing_is_authorised_when_the_reference_cannot_be_saved(self):
        self._escrow()
        with self._call((201, {"ref": "JP1"})) as call, self.assertRaises(RuntimeError):
            pc.release_from_escrow(100, "TILL", "555", None, "WZ1", "test", on_created=mock.Mock(side_effect=RuntimeError))
        self.assertEqual(call.call_count, 1)  # created (held), never authorised

    def test_our_own_cool_down_is_not_a_refused_pin(self):
        self._escrow()
        busy = {"message": ["Busy"], "error_code": pc.jambopay.ERROR_CODE}
        with self._call((201, {"ref": "JP1"}), (503, busy)), self.assertRaises(pc.PayoutNotSent):
            self._release([])

    def _stale_row(self, psp_reference):
        return SimpleNamespace(
            psp_reference=psp_reference, reference_number="WZ1", order_kind="customer", order_reference="A1", amount=Decimal("100"),
            attempts=1, status="PROCESSING", note="", updated=op.timezone.now() - op.timedelta(minutes=20), save=mock.Mock(),
        )

    def test_a_payout_jambopay_may_have_paid_is_never_resent(self):
        row = self._stale_row("JP1")
        with mock.patch("payments.utils.system_till.fetch_transaction", return_value=None), mock.patch.object(op, "_alert_ops") as alert:
            self.assertEqual(op.apply_payout_status(row, "token"), "UNKNOWN")
        self.assertEqual((row.status, row.psp_reference), ("PROCESSING", "JP1"))
        alert.assert_called_once()

    def test_a_payout_never_authorised_is_sent_again(self):
        row = self._stale_row(None)
        with mock.patch("payments.utils.system_till.fetch_transaction", return_value=None):
            op.apply_payout_status(row, "token")
        self.assertEqual(row.status, op.OrderPayouts.Status.DUE)


class PayInRouteTests(SimpleTestCase):
    """User rule (2026-12-12): assured fulfilment -> the business wallet; delivery still to come -> WaziPOS escrow."""

    def _order(self, **kw):
        return SimpleNamespace(pk=1, shipment=None, **kw)

    def test_collected_and_on_premises_orders_need_no_escrow(self):
        self.assertFalse(ew.needs_escrow(None))  # bills paid on the premises (bar, stay, salon)
        self.assertFalse(ew.needs_escrow(self._order(delivery_method="PICKUP", shipping_cost=0)))
        self.assertFalse(ew.needs_escrow(self._order(delivery_method="SELF", shipping_amount=Decimal("0"))))
        self.assertFalse(ew.needs_escrow(self._order(service_type="DINE_IN")))

    def test_orders_still_to_be_delivered_go_to_escrow(self):
        self.assertTrue(ew.needs_escrow(self._order(delivery_method="DELIVERY")))
        self.assertTrue(ew.needs_escrow(self._order(delivery_method="courier")))
        self.assertTrue(ew.needs_escrow(self._order(service_type="DELIVERY")))
        self.assertTrue(ew.needs_escrow(self._order(delivery_method="PICKUP", shipping_cost=Decimal("150"))))

    def test_a_booked_shipment_always_means_escrow(self):
        self.assertTrue(ew.needs_escrow(SimpleNamespace(pk=1, shipment=object(), delivery_method="PICKUP")))

    def test_route_by_wallet(self):
        wallet = SimpleNamespace(account_number="1600001")
        with mock.patch("payments.utils.collection.collection_account", return_value="TILL"), \
                mock.patch.object(ew, "collection_wallet", return_value=wallet):
            self.assertEqual(ew.route_for(None, self._order(delivery_method="PICKUP")), ("DIRECT", "1600001"))
            self.assertEqual(ew.route_for(None, self._order(delivery_method="DELIVERY")), ("ESCROW", "TILL"))
        with mock.patch("payments.utils.collection.collection_account", return_value="TILL"), \
                mock.patch.object(ew, "collection_wallet", return_value=None):
            # No collection account: no payments through WaziPOS at all (cash / credit only).
            with self.assertRaises(ew.EntityWalletError):
                ew.route_for(None, None)


class RevenueAccountTests(SimpleTestCase):
    """User rule (2026-12-12): tokens into WaziPOS's collection account; network commissions and bonuses out of it."""

    def _env(self, revenue):
        from payments.utils import collection

        return mock.patch.object(collection, "config", side_effect=lambda key, default="": {
            "WAZIPOS_SYSTEM_TILL": "TILL", "WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT": revenue}.get(key, default))

    def test_tokens_go_to_the_wazipos_account(self):
        from payments.utils import collection

        with self._env("REV"):
            self.assertEqual(collection.revenue_account(), "REV")
        with self._env(""):
            self.assertEqual(collection.revenue_account(), "TILL")  # not set yet: as before

    def test_commissions_and_bonuses_leave_the_wazipos_account(self):
        from payments.utils import collection

        with self._env("REV"):
            for kind in ("network_earnings", "agent_commission", "stocktaker_pay"):
                self.assertEqual(collection.payout_source_for(kind), "REV")
            for kind in ("customer", "retailer", "food", "fare_payment", "token_topup"):
                self.assertEqual(collection.payout_source_for(kind), "")  # escrow till
        with self._env(""):
            self.assertEqual(collection.payout_source_for("network_earnings"), "")

    def test_a_payout_is_sent_from_its_own_source(self):
        with mock.patch.object(op, "collection_account", return_value="TILL"):
            self.assertEqual(op.source_of(SimpleNamespace(source_account="REV")), "REV")
            self.assertEqual(op.source_of(SimpleNamespace(source_account="")), "TILL")


class SettlementSurplusTests(SimpleTestCase):
    """User rule (2026-12-12): the admin pays out only the surplus of WaziPOS's collection account."""

    def test_owed_keeps_back_unpaid_payouts_and_network_earnings(self):
        from payments.utils import wazipos_settlement as ws

        qs = mock.MagicMock()
        qs.filter.return_value = qs
        qs.aggregate.return_value = {"s": Decimal("300")}
        with mock.patch.object(ws, "_own_account", return_value="REV"), \
                mock.patch.object(ws, "_network_reserve", return_value=Decimal("1200")), \
                mock.patch.object(ws.OrderPayouts.objects, "filter", return_value=qs):
            self.assertEqual(ws._owed(), Decimal("1500.00"))
            qs.filter.assert_called_with(source_account="REV")  # only payouts from this account

    def test_without_the_account_the_till_rule_stands(self):
        from payments.utils import wazipos_settlement as ws

        qs = mock.MagicMock()
        qs.aggregate.return_value = {"s": Decimal("300")}
        with mock.patch.object(ws, "_own_account", return_value=None), \
                mock.patch.object(ws, "_network_reserve", return_value=Decimal("1200")), \
                mock.patch.object(ws.OrderPayouts.objects, "filter", return_value=qs):
            self.assertEqual(ws._owed(), Decimal("300.00"))
