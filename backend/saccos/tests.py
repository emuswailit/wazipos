# saccos/tests.py — white-label SACCO sites, their bills, fees and payouts.
#
#   python manage.py test saccos

from decimal import Decimal
from unittest import mock

from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.models.signals import post_save, pre_save
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import Entities, Users
from saccos import bills
from saccos import whitelabel as wl
from saccos.models import Members, SaccoBrands, SaccoProfiles

COMMUNITY = "/api/v1/saccos/community"
BRAND = "/api/v1/saccos/brand"
NIF_SITE = "https://nifsacco.co.ke"


def _sacco(title, code, owner):
    e = Entities(title=title, entity_type="Sacco", entity_code=code, owner=owner, is_active=True)
    e.save_base()
    return e


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", DEFAULT_FROM_EMAIL="no-reply@example.com", EMAIL_HOST_USER="")
class WhiteLabelTests(TestCase):
    def setUp(self):
        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            self.user = Users(phone="0712345678", email="jane@example.com", first_name="Jane", last_name="Doe", is_active=True)
            Users.save_base(self.user)
            self.nif = _sacco("NATIONAL ITESO FAMILY (NIF) SACCO", "NIF01", self.user)
            self.other = _sacco("Other Sacco", "OTH01", self.user)
            SaccoProfiles.objects.create(sacco=self.nif, signup_sites="nifsacco.co.ke, localhost")
            SaccoProfiles.objects.create(sacco=self.other, signup_sites="other.co.ke")
            self.brand = SaccoBrands.objects.create(
                sacco=self.nif, is_active=True, app_name="NIF SACCO", primary_color="#1F5A2E", secondary_color="#C9A227",
                site_url=NIF_SITE, support_email="help@nifsacco.co.ke",
            )
            for s in (self.nif, self.other):
                Members(entity=s, user=self.user, owner=self.user, isActive="true").save_base()
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def call(self, action, origin=NIF_SITE, **data):
        extra = {"HTTP_ORIGIN": origin} if origin else {}
        return self.api.post(COMMUNITY, {"action": action, **data}, format="json", **extra).json()

    # -- the public look
    def test_brand_by_site_and_by_code(self):
        for res in (APIClient().get(BRAND, HTTP_ORIGIN=NIF_SITE), APIClient().get(BRAND, {"sacco": "nif01"}), APIClient().get(BRAND, HTTP_X_SACCO="NIF01")):
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["brand"]["app_name"], "NIF SACCO")
            self.assertEqual(res.json()["brand"]["colors"]["primary"], "#1F5A2E")

    def test_no_brand_for_others(self):
        self.assertEqual(APIClient().get(BRAND, {"sacco": "OTH01"}).status_code, 404)
        self.assertEqual(APIClient().get(BRAND, HTTP_ORIGIN="https://evil.example").status_code, 404)
        self.brand.is_active = False
        self.brand.save()
        self.assertEqual(APIClient().get(BRAND, HTTP_ORIGIN=NIF_SITE).status_code, 404)

    # -- which browser sites may call what
    def cors(self, path, origin):
        res = APIClient().options(path, HTTP_ORIGIN=origin, HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST")
        return res.headers.get("Access-Control-Allow-Origin")

    def test_cors_only_for_its_site_and_paths(self):
        self.assertEqual(self.cors(COMMUNITY, NIF_SITE), NIF_SITE)
        self.assertEqual(self.cors("/api/v1/authentication/login/", "https://www.nifsacco.co.ke"), "https://www.nifsacco.co.ke")
        self.assertEqual(self.cors("/api/v1/saccos/membership/identity", NIF_SITE), NIF_SITE)
        self.assertIsNone(self.cors("/api/v1/payments/admin", NIF_SITE))
        self.assertIsNone(self.cors("/api/v1/authentication/users/admin", NIF_SITE))
        self.assertIsNone(self.cors(COMMUNITY, "http://nifsacco.co.ke"))
        self.assertIsNone(self.cors(COMMUNITY, "https://other.co.ke"))
        self.assertIsNone(self.cors(COMMUNITY, "https://nifsacco.co.ke.evil.example"))

    # -- pinned to the site's SACCO
    def test_site_sees_only_its_sacco(self):
        for action in ("MySaccos", "FindSaccos", "MySaccoConsoles"):
            self.assertEqual({r["id"] for r in self.call(action)["result"]}, {str(self.nif.pk)}, action)
            self.assertEqual({r["id"] for r in self.call(action, origin=None)["result"]}, {str(self.nif.pk), str(self.other.pk)}, action)

    def test_sacco_filled_in_and_another_refused(self):
        self.assertEqual(self.call("SaccoSession")["session"]["sacco"], str(self.nif.pk))
        self.assertEqual(self.call("SaccoSession", sacco=str(self.other.pk))["response_code"], 1)
        # The header can't move a site to another SACCO, and only narrows elsewhere.
        res = self.api.post(COMMUNITY, {"action": "SaccoSession"}, format="json", HTTP_ORIGIN=NIF_SITE, HTTP_X_SACCO="OTH01").json()
        self.assertEqual(res["session"]["sacco"], str(self.nif.pk))
        self.assertEqual(self.call("SaccoSession", origin=None, sacco=str(self.other.pk))["session"]["sacco"], str(self.other.pk))

    def test_site_gives_no_rights(self):
        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            stranger = Users(phone="0722000111", email="s@example.com", first_name="S", last_name="T", is_active=True)
            Users.save_base(stranger)
        self.api.force_authenticate(stranger)
        session = self.call("SaccoSession")["session"]
        self.assertFalse(session["is_member"])
        self.assertEqual((session["role"], session["permissions"]), (None, []))
        self.assertEqual(self.call("SaccoMembers")["response_code"], 1)
        self.assertEqual(self.call("SaveSaccoBrand", tagline="x")["response_code"], 1)

    def test_officials_change_the_look_not_the_name_or_site(self):
        res = self.call("SaveSaccoBrand", tagline="Unity and Prosperity", app_name="M-PESA", site_url="https://evil.example")
        self.assertEqual(res["brand"]["tagline"], "Unity and Prosperity")
        self.assertEqual((res["brand"]["app_name"], res["brand"]["site_url"]), ("NIF SACCO", NIF_SITE))
        self.assertEqual(self.call("SaveSaccoBrand", primary_color="red;}")["response_code"], 1)
        self.assertEqual(self.call("SaveSaccoBrand", logo_url="javascript:alert(1)")["response_code"], 1)

    # -- money
    def test_pay_ins_go_to_its_own_wallet_even_in_collect_all_mode(self):
        from payments.utils import entity_wallets as ew

        with mock.patch("payments.utils.collection.collect_all_on", return_value=True), \
             mock.patch("payments.utils.collection.collection_account", return_value="WAZIPOS"), \
             mock.patch.object(ew, "is_demo_pay_in", return_value=False):
            with mock.patch.object(ew, "collection_wallet", return_value=mock.Mock(account_number="NIFWALLET")):
                self.assertEqual(ew.route_for(self.nif), ("DIRECT", "NIFWALLET"))
                self.assertEqual(ew.route_for(self.other), ("COLLECT", "WAZIPOS"))  # unchanged
            with mock.patch.object(ew, "collection_wallet", return_value=None):
                self.assertRaises(ew.EntityWalletError, ew.route_for, self.nif)
                self.assertFalse(ew.takes_payments(self.nif))
                self.assertTrue(ew.takes_payments(self.other))

    # -- messages
    def test_messages_carry_the_saccos_name(self):
        from core import notify

        with mock.patch("core.utils.send_sms") as sms, mock.patch.object(notify, "_broadcast"), mock.patch.object(notify, "_real_email", return_value=True):
            notify.deliver_to_users([self.user], f"{self.nif.title}: loan approved", ["Your loan is approved."], sms=True, brand=wl.brand_of(self.nif))
            notify.deliver_to_users([self.user], "Order paid", ["Thank you."], sms=True, brand=wl.brand_of(self.other))
        self.assertTrue(sms.call_args_list[0].args[1].startswith("NIF SACCO: loan approved"))
        self.assertTrue(sms.call_args_list[1].args[1].startswith("WaziPOS: "))
        nif, plain = mail.outbox
        self.assertEqual(nif.subject, "NIF SACCO · loan approved")
        self.assertIn("NIF SACCO <", nif.from_email)
        self.assertEqual(nif.reply_to, ["help@nifsacco.co.ke"])
        self.assertNotIn("wazipos", (nif.alternatives[0][0].replace("<!--wazipos-email-->", "") + nif.body).lower())
        self.assertIn("WaziPOS", plain.alternatives[0][0])

    def test_password_reset_from_the_site(self):
        with mock.patch("core.utils.send_sms") as sms, mock.patch("authentication.utils.password_reset.hit", return_value=None), \
             mock.patch("authentication.utils.password_reset.find_user", return_value=self.user):
            url = "/api/v1/authentication/password-reset"
            APIClient().post(url, {"action": "SendCode", "identifier": "0712345678"}, format="json", HTTP_ORIGIN=NIF_SITE)
            APIClient().post(url, {"action": "SendCode", "identifier": "0712345678"}, format="json")
        self.assertIn("Your NIF SACCO password reset code", sms.call_args_list[0].args[1])
        self.assertIn("Your WaziPOS password reset code", sms.call_args_list[1].args[1])

    def test_email_link_page(self):
        url = "/api/v1/authentication/users/verify-email"
        page = self.client.get(url, {"u": str(self.user.pk), "t": "x", "s": "NIF01"}).content.decode()
        self.assertIn(f'<a href="{NIF_SITE}">Open NIF SACCO</a>', page)
        self.assertIn("Open WaziPOS</a>", self.client.get(url, {"u": str(self.user.pk), "t": "x"}).content.decode())

    # -- turning it on
    def test_command(self):
        with mock.patch("payments.utils.entity_wallets.collection_wallet", return_value=None):
            args = {"sacco": "OTH01", "site": ["other.co.ke"], "stdout": mock.Mock()}
            self.assertRaises(CommandError, call_command, "whitelabel_sacco", **args)  # no name yet
            self.assertRaises(CommandError, call_command, "whitelabel_sacco", **{**args, "site": ["nifsacco.co.ke"], "app_name": "Other"})
            call_command("whitelabel_sacco", app_name="Other", primary="#112233", **args)
            self.assertEqual(wl.brand_of(self.other).primary, "#112233")
            self.assertEqual(self.other.sacco_brand.site_url, "https://other.co.ke")
            self.assertFalse(bills.fees_set(self.other))
            self.assertRaises(CommandError, call_command, "whitelabel_sacco", fees="500", **args)
            call_command("whitelabel_sacco", fees="500:10", **args)
            self.assertEqual(bills.with_fee(self.other, 200), (Decimal("10"), Decimal("210")))
            call_command("whitelabel_sacco", off=True, **args)
        self.assertIsNone(wl.brand_of(self.other))


class FakeJamboPay:
    """Records phone prompts and payouts; `drop` loses the answer to the next authorisation."""

    def __init__(self):
        self.prompts, self.held, self.paid, self.drop = [], [], [], False

    def push(self, account_to, reference, amount, phone, description=""):
        self.prompts.append((account_to, reference, amount))
        return None, {"ref": f"R{len(self.prompts)}"}, "MPESA"

    def create(self, account, amount, kind, number, ref, reference, narration, name=None, verification=None):
        self.held.append((account, amount, kind, number, verification))
        return f"P{len(self.held)}"

    def authorize(self, psp_reference, secret, kind=None, verification=None):
        from payments.utils import payout_core

        if secret != "1234":
            raise payout_core.PayoutError(["Wrong OTP"])
        self.paid.append(psp_reference)
        if self.drop:
            raise payout_core.PayoutUnreachable()


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend", EMAIL_HOST_USER="")
class MoneyTests(TestCase):
    """Bills, the member's fee, and treasurer -> chairperson payouts (saccos/bills.py, saccos/payouts.py)."""

    def setUp(self):
        from payments.models import JambopayAccounts, PayoutAccounts
        from payments.utils.entity_wallets import SETUP_OPEN
        from saccos.models import ContributionPlans, PlanEnrollments, SaccoOfficers

        for sig in (post_save, pre_save):
            p = mock.patch.object(sig, "send", return_value=[])
            p.start()
            self.addCleanup(p.stop)
        self.chair, self.treasurer, self.jane = (self.person(n, f"071234560{i}") for i, n in enumerate(("Chair", "Treasurer", "Jane")))
        self.nif = _sacco("NIF Sacco", "NIF01", self.chair)
        SaccoProfiles.objects.create(sacco=self.nif, signup_sites="nifsacco.co.ke")
        self.brand = SaccoBrands.objects.create(sacco=self.nif, is_active=True, app_name="NIF SACCO", site_url=NIF_SITE,
                                                fee_bands=[["500", "10"], ["5000", "1.5%"]])
        for role, user in (("CHAIR", self.chair), ("TREASURER", self.treasurer)):
            SaccoOfficers.objects.create(sacco=self.nif, user=user, role=role)
        self.member = Members(entity=self.nif, user=self.jane, owner=self.jane, isActive="true")
        self.member.save_base()
        self.wallet = JambopayAccounts(kind="BUSINESS", entity=self.nif, holder=self.chair, account_number="NIFW", status=SETUP_OPEN, phone="0712345600")
        self.wallet.save_base()
        self.bank = PayoutAccounts(entity=self.nif, owner=self.chair, account_type="BANK", account_code="11", account_number="0110", account_name="NIF", is_active="true")
        self.bank.save_base()
        self.plan = ContributionPlans.objects.create(sacco=self.nif, title="Monthly welfare", kind="WELFARE", frequency="MONTHLY",
                                                     amount=1001, cycle_start=timezone.localdate())
        PlanEnrollments.objects.create(plan=self.plan, member=self.member, position=1)
        self.jp, self.states = FakeJamboPay(), {}
        for target, new in {
            "payments.utils.system_till.push_to_account": self.jp.push,
            "payments.utils.system_till.fetch_transaction": lambda ref, *a, **k: {"status": self.states.get(ref, "PENDING")},
            "payments.utils.payout_core.create": self.jp.create, "payments.utils.payout_core.authorize": self.jp.authorize,
            "payments.utils.user_wallets.account_balance": lambda number: Decimal("100000"),
        }.items():
            p = mock.patch(target, new)
            p.start()
            self.addCleanup(p.stop)

    def person(self, name, phone):
        u = Users(phone=phone, email=f"{name.lower()}@example.com", first_name=name, last_name="X", is_active=True)
        Users.save_base(u)
        return u

    def call(self, user, action, **data):
        api = APIClient()
        api.force_authenticate(user)
        return api.post(COMMUNITY, {"action": action, **data}, format="json", HTTP_ORIGIN=NIF_SITE).json()

    def pay_in(self, amount=None):
        """Jane pays (the due bill, or savings of `amount`) and it goes through."""
        if amount is None:
            bill = self.call(self.jane, "MyBills")["result"]["bills"][0]
            res = self.call(self.jane, **bill["pay"])
            self.assertEqual(res["response_code"], 0, res)
            c = res["contribution"]
        else:
            c = self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=amount, method="MOBILE")["contribution"]
        self.states[self.jp.prompts[-1][1]] = "SUCCESS"
        return self.call(self.jane, "RefreshSaccoPayment", contribution=c["id"])["contribution"]

    def ask(self, amount, user=None, **data):
        return self.call(user or self.treasurer, "RequestSaccoPayout", amount=amount, payout_account=str(self.bank.pk), **data)

    # -- bills and fees
    def test_bill_is_paid_with_the_fee_on_top(self):
        bills = self.call(self.jane, "MyBills")["result"]
        self.assertEqual((bills["count"], bills["amount_due"]), (1, "1001.00"))
        bill = bills["bills"][0]
        self.assertEqual((bill["amount"], bill["total"], bill["fee"]), ("1001.00", "1017", "16.00"))  # 1.5% = 15.015, whole shillings
        paid = self.pay_in()
        self.assertEqual((paid["status"], paid["amount"], paid["fee"]), ("SUCCESS", "1001.00", "16.00"))
        self.assertEqual((self.jp.prompts[0][0], self.jp.prompts[0][2]), ("NIFW", 1017))
        self.assertEqual(self.call(self.jane, "MyBills")["result"]["count"], 0)
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((w["collected"], w["fees"], w["available"]), ("1001.00", "16.00", "1001.00"))

    def test_one_prompt_at_a_time(self):
        pay = self.call(self.jane, "MyBills")["result"]["bills"][0]["pay"]
        self.assertEqual(self.call(self.jane, **pay)["response_code"], 0)
        self.assertTrue(self.call(self.jane, "MyBills")["result"]["bills"][0]["prompt_sent"])
        self.assertEqual(self.call(self.jane, **pay)["response_code"], 1)
        self.assertEqual(len(self.jp.prompts), 1)

    def test_wallet_method_still_goes_by_phone(self):
        c = self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=500, method="WALLET")["contribution"]
        self.assertEqual((c["method"], Decimal(c["fee"])), ("MOBILE", Decimal("10")))

    def test_fee_rules(self):
        self.assertEqual(self.call(self.jane, "PaymentQuote", amount=500)["quote"]["total"], "510")
        self.assertEqual(self.call(self.jane, "PaymentQuote", amount=5001)["response_code"], 1)  # above the last band
        SaccoBrands.objects.update(fee_bands=None)
        self.assertEqual(self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=100)["response_code"], 1)
        self.assertFalse(self.call(self.jane, "SaccoSession")["session"]["mobile_payments"])
        self.assertIsNotNone(self.call(self.jane, "MyBills")["result"]["bills"][0]["problem"])
        SaccoBrands.objects.update(fee_bands=[])
        self.assertEqual(self.call(self.jane, "PaymentQuote", amount=500)["quote"]["total"], "500")
        self.assertEqual(self.jp.prompts, [])
        self.assertEqual(bills.parse_fees("500:10, 5000:1.5%"), [["500", "10"], ["5000", "1.5%"]])
        for bad in ("", "500", "500:x", "500:-1", "5000:10,500:20", "500:50%", "nan:1"):
            self.assertRaises(ValueError, bills.parse_fees, bad)

    def test_joining_fee(self):
        from saccos import membership
        from saccos.models import SaccoMembershipApplications as App

        applicant = self.person("New", "0712345608")
        App.objects.create(sacco=self.nif, user=applicant)
        api = APIClient()
        api.force_authenticate(applicant)

        def call(action):
            return api.post("/api/v1/saccos/membership", {"action": action}, format="json", HTTP_ORIGIN=NIF_SITE).json()

        with mock.patch.object(membership, "require_identity"), mock.patch.object(membership, "_submit"):
            self.assertEqual(call("PayRegistrationFee")["response_code"], 0)
            self.states[self.jp.prompts[0][1]] = "SUCCESS"
            call("RefreshRegistrationFee")
        self.assertEqual(self.jp.prompts[0][2], 1015)
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((w["collected"], w["fees"]), ("1000.00", "15.00"))

    def test_due_day_only_reminds(self):
        from saccos import community

        # reminders need no wallet
        self.assertEqual(self.call(self.jane, "SetPlanAutoRequest", plan=str(self.plan.pk), on=True)["response_code"], 0)
        with mock.patch.object(community, "_sms") as sms:
            self.assertEqual(community.send_scheduled_requests(), 1)
        self.assertIn("Pay at nifsacco.co.ke", sms.call_args.args[1])
        self.assertEqual(self.jp.prompts + self.jp.held, [])

    # -- payouts
    def test_treasurer_asks_chairperson_releases(self):
        self.pay_in()
        self.assertEqual(self.ask(1002)["response_code"], 1)  # the fee is not the SACCO's
        for other in (self.chair, self.jane):
            self.assertEqual(self.ask(100, user=other)["response_code"], 1)
        p = self.ask(1001)["payout"]
        self.assertEqual((p["status"], [x["name"] for x in p["waiting_for"]]), ("PENDING_ADMIN", ["Chair X"]))
        self.assertEqual(self.ask(1)["response_code"], 1)  # already promised
        for step in ("ApproveSaccoPayout", "SendSaccoPayoutOtp"):
            self.assertEqual(self.call(self.treasurer, step, payout=p["id"])["response_code"], 1, step)
        self.assertEqual(self.call(self.chair, "SaccoWallet")["wallet"]["payouts"][0]["can"], ["release", "reject"])
        self.assertEqual(self.call(self.chair, "SendSaccoPayoutOtp", payout=p["id"])["payout"]["status"], "OTP_SENT")
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        self.assertEqual(self.call(self.chair, "AuthorizeSaccoPayout", payout=p["id"], otp="0000")["response_code"], 1)
        self.assertEqual(self.call(self.chair, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["payout"]["status"], "PROCESSING")
        self.assertEqual(self.jp.held, [("NIFW", Decimal("1001"), "BANK", "0110", "OTP")])
        self.assertEqual(self.jp.paid, ["P1"])

    def test_someone_else_holds_the_wallet(self):
        from payments.models import EntityWalletPayouts, JambopayAccounts

        holder = self.person("Holder", "0712345609")
        Entities.objects.filter(pk=self.nif.pk).update(owner=holder)
        JambopayAccounts.objects.filter(pk=self.wallet.pk).update(holder=holder)
        self.pay_in()
        p = self.ask(500)["payout"]
        self.assertEqual((p["status"], [x["name"] for x in p["waiting_for"]]), ("PENDING_CHECKER", ["Chair X"]))
        self.assertEqual(self.call(holder, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        self.assertEqual(self.call(self.chair, "ApproveSaccoPayout", payout=p["id"])["payout"]["status"], "PENDING_ADMIN")
        # No chairperson in office any more: nothing leaves, rather than one approval fewer.
        self.nif.sacco_officers.filter(role="CHAIR").update(is_active=False)
        self.assertEqual(self.call(holder, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        self.assertEqual(self.jp.held, [])
        self.nif.sacco_officers.filter(role="CHAIR").update(is_active=True)
        self.assertEqual(self.call(holder, "SendSaccoPayoutOtp", payout=p["id"])["payout"]["status"], "OTP_SENT")
        self.assertEqual(EntityWalletPayouts.objects.get().checker_approved_by, self.chair)

    def test_only_the_saved_bank_account(self):
        from payments.models import PayoutAccounts

        self.pay_in()
        phone = PayoutAccounts(entity=self.nif, owner=self.chair, account_type="MOBILE", account_number="0712345678", account_name="X", is_active="true")
        phone.save_base()
        self.assertEqual(self.call(self.treasurer, "RequestSaccoPayout", amount=10, payout_account=str(phone.pk))["response_code"], 1)
        self.assertEqual(self.call(self.treasurer, "RequestSaccoPayout", amount=10, account_type="MOBILE", phone="0712345678")["response_code"], 1)

    def test_lost_answer_is_not_paid_twice(self):
        self.pay_in()
        p = self.ask(1001)["payout"]
        self.call(self.chair, "SendSaccoPayoutOtp", payout=p["id"])
        self.jp.drop = True
        self.assertEqual(self.call(self.chair, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        for step in ("SendSaccoPayoutOtp", "CancelSaccoPayout", "RejectSaccoPayout"):
            self.assertEqual(self.call(self.chair, step, payout=p["id"])["response_code"], 1, step)
        self.assertEqual(self.ask(1)["response_code"], 1)

    def test_same_rules_in_the_wazipos_app(self):
        from payments.utils import entity_wallets as ew

        self.pay_in()
        self.chair.entity = self.nif
        details = {"amount": 10, "account_type": "MOBILE", "phone": "0712345678"}
        self.assertRaises(ew.EntityWalletError, ew.handle, "RequestCollectionWalletPayout", {**details, "payout_account": str(self.bank.pk)}, self.chair)
        self.assertRaises(ew.EntityWalletError, ew.handle, "SetCollectionWalletRoles", {"makers": []}, self.chair)

    def test_other_saccos_are_unchanged(self):
        """Ordinary saccos keep the old behaviour: no fee, no treasurer rule, no wallet screen."""
        SaccoBrands.objects.update(is_active=False)
        self.assertEqual(bills.with_fee(self.nif, 1001), (Decimal("0"), Decimal("1001")))
        api = APIClient()
        api.force_authenticate(self.treasurer)
        self.assertEqual(api.post(COMMUNITY, {"action": "SaccoWallet", "sacco": str(self.nif.pk)}, format="json").json()["response_code"], 1)
