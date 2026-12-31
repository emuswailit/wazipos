# saccos/tests.py — white-label SACCO sites, their bills, fees and payouts.
#
#   python manage.py test saccos

from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.models.signals import post_save, pre_save
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APIRequestFactory

from authentication.models import Entities, Users
from saccos import bills
from saccos import whitelabel as wl
from saccos.models import Members, SaccoBrands, SaccoContributions, SaccoProfiles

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
                self.assertEqual(ew.route_for(self.other), ("DIRECT", "NIFWALLET"))  # every sacco, with its own site or not
            with mock.patch.object(ew, "collection_wallet", return_value=None):
                for sacco in (self.nif, self.other):
                    self.assertRaises(ew.EntityWalletError, ew.route_for, sacco)
                    self.assertFalse(ew.takes_payments(sacco))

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
            call_command("whitelabel_sacco", off=True, **args)
        self.assertIsNone(wl.brand_of(self.other))


class FakeJamboPay:
    """Records phone prompts and payouts; `drop` loses the answer to the next authorisation."""

    def __init__(self):
        self.prompts, self.held, self.paid, self.drop = [], [], [], False
        self.errors = None  # what the next prompts answer with

    def push(self, account_to, reference, amount, phone, description=""):
        self.prompts.append((account_to, reference, amount))
        if self.errors:
            return self.errors, None, "MPESA"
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
        self.chair, self.treasurer, self.jane, self.secretary = (
            self.person(n, f"071234560{i}") for i, n in enumerate(("Chair", "Treasurer", "Jane", "Secretary")))
        self.nif = _sacco("NIF Sacco", "NIF01", self.treasurer)
        SaccoProfiles.objects.create(sacco=self.nif, signup_sites="nifsacco.co.ke")
        self.brand = SaccoBrands.objects.create(sacco=self.nif, is_active=True, app_name="NIF SACCO", site_url=NIF_SITE)
        for role, user in (("CHAIR", self.chair), ("TREASURER", self.treasurer), ("SECRETARY", self.secretary)):
            SaccoOfficers.objects.create(sacco=self.nif, user=user, role=role)
        self.member = Members(entity=self.nif, user=self.jane, owner=self.jane, isActive="true")
        self.member.save_base()
        self.wallet = JambopayAccounts(kind="BUSINESS", entity=self.nif, holder=self.treasurer, account_number="NIFW", status=SETUP_OPEN, phone="254711000000",
                                       entity_number=True)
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

    def authorized(self, amount=None, **data):
        """A payout both the chairperson and the secretary have authorised."""
        p = self.ask(amount or 1001, **data)["payout"]
        for user in (self.chair, self.secretary):
            p = self.call(user, "ApproveSaccoPayout", payout=p["id"])["payout"]
        return p

    def pay_out(self, p):
        """The treasurer releases an authorised payout and it goes through."""
        from payments.models import EntityWalletPayouts

        self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 0)
        self.states[EntityWalletPayouts.objects.get(pk=p["id"]).reference_number] = "SUCCESS"
        return self.call(self.treasurer, "RefreshSaccoPayout", payout=p["id"])["payout"]

    def ask(self, amount, user=None, **data):
        return self.call(user or self.treasurer, "RequestSaccoPayout", amount=amount, payout_account=str(self.bank.pk), **data)

    # -- bills and fees
    def test_the_prompt_asks_for_exactly_the_bill(self):
        bills = self.call(self.jane, "MyBills")["result"]
        self.assertEqual((bills["count"], bills["amount_due"]), (1, "1001.00"))
        bill = bills["bills"][0]
        self.assertEqual((bill["amount"], bill["total"], bill["fee"]), ("1001.00", "1001", "0.00"))  # JamboPay applies its own charges
        paid = self.pay_in()
        self.assertEqual((paid["status"], paid["amount"], paid["fee"]), ("SUCCESS", "1001.00", "0.00"))
        self.assertEqual((self.jp.prompts[0][0], self.jp.prompts[0][2]), ("NIFW", 1001))
        self.assertEqual(self.call(self.jane, "MyBills")["result"]["count"], 0)
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((w["collected"], Decimal(w["fees"]), w["available"]), ("1001.00", 0, "1001.00"))

    def test_one_prompt_at_a_time(self):
        pay = self.call(self.jane, "MyBills")["result"]["bills"][0]["pay"]
        self.assertEqual(self.call(self.jane, **pay)["response_code"], 0)
        self.assertTrue(self.call(self.jane, "MyBills")["result"]["bills"][0]["prompt_sent"])
        self.assertEqual(self.call(self.jane, **pay)["response_code"], 1)
        self.assertEqual(len(self.jp.prompts), 1)

    def test_wallet_method_still_goes_by_phone(self):
        c = self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=500, method="WALLET")["contribution"]
        self.assertEqual((c["method"], Decimal(c["fee"])), ("MOBILE", Decimal("0")))

    def test_old_fee_settings_change_nothing(self):
        SaccoBrands.objects.update(fee_bands=[["500", "10"]])
        with mock.patch.dict("os.environ", {"SACCO_MEMBER_FEES": "500:10"}):
            for amount in (500, 5001):
                self.assertEqual(self.call(self.jane, "PaymentQuote", amount=amount)["quote"]["total"], str(amount))
        self.assertTrue(self.call(self.jane, "SaccoSession")["session"]["mobile_payments"])

    def test_only_what_is_really_in_the_wallet_can_be_paid_out(self):
        """JamboPay's charges may leave less than members paid."""
        self.pay_in()
        with mock.patch("payments.utils.user_wallets.account_balance", return_value=Decimal("950")):
            self.assertEqual(self.call(self.treasurer, "SaccoWallet")["wallet"]["available"], "950")
            self.assertEqual(self.ask(1000)["response_code"], 1)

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
        self.assertEqual(self.jp.prompts[0][2], 1000)
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((w["collected"], Decimal(w["fees"])), ("1000.00", 0))

    # -- lost answers and late confirmations
    def save(self, amount=100):
        return self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=amount, method="MOBILE")

    def age(self, row, minutes, **fields):
        """`row` was made `minutes` ago."""
        type(row).objects.filter(pk=row.pk).update(created=timezone.now() - timedelta(minutes=minutes), **fields)

    def route(self, reference, status):
        """What jambopay.client records when JamboPay gives a final answer (it is mocked here)."""
        from payments.models import PayInRoutes

        PayInRoutes.objects.filter(reference=reference).update(status=status)

    def test_every_payment_has_its_own_order_id(self):
        from saccos import community

        now = timezone.now()
        with mock.patch.object(community.timezone, "now", return_value=now), mock.patch.object(community, "_no_prompt_waiting"):
            for _ in range(5):  # the same member, in the same second
                self.assertEqual(self.save()["response_code"], 0)
        refs = [p[1] for p in self.jp.prompts]
        self.assertEqual(len(set(refs)), 5)
        with mock.patch.object(community.secrets, "token_hex", side_effect=[refs[0][3:], "ab" * 8]):
            self.assertEqual(community.new_order_id("SAC"), "SAC" + "AB" * 8)  # a used one is skipped

    def test_payment_is_saved_before_the_prompt(self):
        def push(account_to, reference, *a, **k):
            self.assertTrue(SaccoContributions.objects.filter(reference_number=reference, status="PENDING").exists())
            return None, {"ref": "R"}, "MPESA"

        with mock.patch("payments.utils.system_till.push_to_account", push):
            self.assertEqual(self.save()["response_code"], 0)

    def test_lost_answer_keeps_the_payment(self):
        from intergrations.jambopay.client import CHECKOUT_UNCONFIRMED

        self.jp.errors = [CHECKOUT_UNCONFIRMED]
        res = self.save()
        self.assertEqual((res["response_code"], res["contribution"]["status"]), (0, "PENDING"))
        self.states[self.jp.prompts[0][1]] = "SUCCESS"
        c = self.call(self.jane, "RefreshSaccoPayment", contribution=res["contribution"]["id"])["contribution"]
        self.assertEqual(c["status"], "SUCCESS")

    def test_refused_prompt_fails_and_can_be_retried(self):
        self.jp.errors = ["Invalid phone"]
        self.assertEqual(self.save()["response_code"], 1)
        self.assertEqual(SaccoContributions.objects.get().status, "FAILED")
        self.jp.errors = None
        self.assertEqual(self.save()["response_code"], 0)

    def test_late_payment_counts(self):
        from saccos import community

        self.save()
        c, ref = SaccoContributions.objects.get(), self.jp.prompts[0][1]
        self.age(c, 45)
        community.reconcile_pending()
        c.refresh_from_db()
        self.assertEqual(c.status, "FAILED")
        self.states[ref] = "SUCCESS"
        at = timezone.localtime()
        with mock.patch.object(community, "_notify_paid", wraps=community._notify_paid) as told:
            with mock.patch.object(community.timezone, "localtime", return_value=at.replace(minute=5)):
                community.reconcile_pending()  # not its turn yet
            c.refresh_from_db()
            self.assertEqual(c.status, "FAILED")
            with mock.patch.object(community.timezone, "localtime", return_value=at.replace(minute=10)):
                community.reconcile_pending()
            community.payment_reported(ref)
        c.refresh_from_db()
        self.assertEqual((c.status, told.call_count), ("SUCCESS", 1))

    def test_payment_jambopay_refused_stays_failed(self):
        from saccos import community

        self.save()
        c, ref = SaccoContributions.objects.get(), self.jp.prompts[0][1]
        self.assertTrue(community.late_payments(SaccoContributions.objects.filter(pk=c.pk)).count() == 0)  # still pending
        self.states[ref] = "FAILED"
        self.route(ref, "FAILED")
        community.reconcile_pending()
        c.refresh_from_db()
        self.assertEqual(c.status, "FAILED")
        self.assertFalse(community.late_payments(SaccoContributions.objects.all()).exists())

    def test_bill_paid_late_is_not_asked_again(self):
        pay = self.call(self.jane, "MyBills")["result"]["bills"][0]["pay"]
        self.call(self.jane, **pay)
        c = SaccoContributions.objects.get()
        self.age(c, 45, status="FAILED")
        self.states[self.jp.prompts[0][1]] = "SUCCESS"
        self.assertEqual(self.call(self.jane, **pay)["response_code"], 1)  # already fully paid
        self.assertEqual(len(self.jp.prompts), 1)

    def test_receipt_goes_once(self):
        from saccos import community

        self.save()
        c = SaccoContributions.objects.get()
        with mock.patch("core.notify.later") as later:
            community._notify_paid(c)
            community._notify_paid(c)  # the callback and Celery at once, both with the old row
        self.assertEqual(later.call_count, 1)

    def test_callback_settles_a_timed_out_payment(self):
        from intergrations.jambopay import client
        from payments import views

        self.save()
        c, ref = SaccoContributions.objects.get(), self.jp.prompts[0][1]
        self.age(c, 45, status="FAILED")
        self.states[ref] = "SUCCESS"

        class Now:  # the view's thread, run at once
            def __init__(self, target, **k):
                self.run = target

            def start(self):
                self.run()

        import threading
        with mock.patch.object(threading, "Thread", Now), mock.patch.object(client, "transaction_status") as status, \
                mock.patch.object(client, "_redis", return_value=None), mock.patch("django.db.connection.close"):
            views.jambopayCallbackAPIView(APIRequestFactory().post("/", {"orderId": ref}, format="json"))
        status.assert_called_once()
        c.refresh_from_db()
        self.assertEqual(c.status, "SUCCESS")

    def test_joining_fee_lost_answer_retry_and_late_payment(self):
        from intergrations.jambopay.client import CHECKOUT_UNCONFIRMED
        from saccos import community, membership
        from saccos.models import SaccoMembershipApplications as App

        applicant = self.person("New", "0712345608")
        app = App.objects.create(sacco=self.nif, user=applicant)
        api = APIClient()
        api.force_authenticate(applicant)

        def call(action):
            return api.post("/api/v1/saccos/membership", {"action": action}, format="json", HTTP_ORIGIN=NIF_SITE).json()

        with mock.patch.object(membership, "require_identity"), mock.patch.object(membership, "_submit") as submit:
            self.jp.errors = ["Invalid phone"]
            self.assertEqual(call("PayRegistrationFee")["response_code"], 1)
            app.refresh_from_db()
            self.assertEqual(app.fee_status, "FAILED")
            self.jp.errors = [CHECKOUT_UNCONFIRMED]
            self.assertEqual(call("PayRegistrationFee")["response_code"], 0)
            app.refresh_from_db()
            first = app.fee_reference
            self.assertEqual((app.fee_status, first), ("PENDING", self.jp.prompts[1][1]))
            App.objects.filter(pk=app.pk).update(fee_requested_at=timezone.now() - timedelta(minutes=45))
            call("RefreshRegistrationFee")
            app.refresh_from_db()
            self.assertEqual(app.fee_status, "FAILED")
            # The fee changes, they are prompted again, and then pay the FIRST prompt.
            SaccoProfiles.objects.filter(sacco=self.nif).update(registration_fee=2000)
            self.jp.errors = None
            self.assertEqual(call("PayRegistrationFee")["response_code"], 0)
            self.states[first] = "SUCCESS"
            community.payment_reported(first)
            app.refresh_from_db()
            self.assertEqual((app.fee_status, app.fee_reference, app.fee_amount, app.fee_charge), ("PAID", first, 1000, 0))
            self.assertEqual(call("PayRegistrationFee")["response_code"], 1)
            community.payment_reported(first)
        self.assertEqual((submit.call_count, len(self.jp.prompts)), (1, 3))

    def test_due_day_only_reminds(self):
        from saccos import community

        # reminders need no wallet
        self.assertEqual(self.call(self.jane, "SetPlanAutoRequest", plan=str(self.plan.pk), on=True)["response_code"], 0)
        with mock.patch.object(community, "_sms") as sms:
            self.assertEqual(community.send_scheduled_requests(), 1)
        self.assertIn("Pay at nifsacco.co.ke", sms.call_args.args[1])
        self.assertEqual(self.jp.prompts + self.jp.held, [])

    # -- payouts
    def test_treasurer_asks_two_authorise_treasurer_releases(self):
        self.pay_in()
        self.assertEqual(self.ask(1002)["response_code"], 1)  # the fee is not the SACCO's
        for other in (self.chair, self.secretary, self.jane):
            self.assertEqual(self.ask(100, user=other)["response_code"], 1)
        p = self.ask(1001)["payout"]
        self.assertEqual((p["status"], {x["name"] for x in p["waiting_for"]}), ("PENDING_CHECKER", {"Chair X", "Secretary X"}))
        self.assertEqual(self.ask(1)["response_code"], 1)  # already promised
        for user in (self.treasurer, self.jane):
            self.assertEqual(self.call(user, "ApproveSaccoPayout", payout=p["id"])["response_code"], 1)
        # One authorisation, twice, is still one: no OTP is asked for.
        p1 = self.call(self.chair, "ApproveSaccoPayout", payout=p["id"])["payout"]
        self.assertEqual((p1["status"], [x["done"] for x in p1["steps"]]), ("PENDING_CHECKER", [True, True, False, False]))
        self.assertEqual(self.call(self.chair, "ApproveSaccoPayout", payout=p["id"])["response_code"], 1)
        for user in (self.treasurer, self.chair):
            self.assertEqual(self.call(user, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        self.assertEqual(self.jp.held, [])
        self.assertEqual(self.call(self.secretary, "ApproveSaccoPayout", payout=p["id"])["payout"]["status"], "PENDING_ADMIN")
        for user in (self.chair, self.secretary):
            self.assertEqual(self.call(user, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        seen = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual(seen["payouts"][0]["can"], ["release", "reject", "cancel"])
        self.assertEqual(self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])["payout"]["status"], "OTP_SENT")
        self.assertEqual(self.call(self.chair, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="0000")["response_code"], 1)
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["payout"]["status"], "PROCESSING")
        self.assertEqual(self.jp.held, [("NIFW", Decimal("1001"), "BANK", "0110", "OTP")])
        self.assertEqual(self.jp.paid, ["P1"])

    def test_an_empty_office_blocks_and_a_new_official_authorises_again(self):
        from saccos.models import SaccoOfficers

        self.pay_in()
        p = self.authorized(500)
        self.assertEqual(self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])["payout"]["status"], "OTP_SENT")
        self.nif.sacco_officers.filter(role="SECRETARY").update(is_active=False)
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        self.assertIn("no secretary", self.call(self.treasurer, "SaccoWallet")["wallet"]["problem"])
        self.assertEqual(self.ask(1)["response_code"], 1)
        new = self.person("New", "0712345609")
        SaccoOfficers.objects.create(sacco=self.nif, user=new, role="SECRETARY")
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        self.assertEqual(self.jp.paid, [])
        self.assertEqual(self.call(new, "ApproveSaccoPayout", payout=p["id"])["response_code"], 0)
        self.assertEqual(self.pay_out(p)["status"], "SUCCESS")

    def test_every_official_sees_the_balance(self):
        self.pay_in()
        for user in (self.treasurer, self.chair, self.secretary):
            self.assertEqual(self.call(user, "SaccoWallet")["wallet"]["wallet_balance"], "100000")
        self.assertEqual(self.call(self.jane, "SaccoWallet")["response_code"], 1)

    def test_the_treasurer_cannot_replace_who_checks_them(self):
        """They own the SACCO in WaziPOS (the wallet needs it) but have only the treasurer's powers."""
        for action, data in (("SaveSaccoOfficer", {"phone": "0712345602", "role": "CHAIR"}),
                             ("RemoveSaccoOfficer", {"officer": str(self.nif.sacco_officers.get(role="CHAIR").pk)})):
            self.assertEqual(self.call(self.treasurer, action, **data)["response_code"], 1, action)
        self.assertEqual(self.call(self.treasurer, "SaccoSession")["session"]["role"], "TREASURER")

    # -- a new treasurer
    def test_handover_keeps_the_wallet(self):
        from payments.models import EntityWalletPayouts, JambopayAccounts
        from payments.utils.entity_wallets import collection_wallet
        from saccos.models import SaccoOfficers

        self.pay_in()
        p = self.authorized(500)
        self.nif.sacco_officers.filter(user=self.treasurer).update(is_active=False)
        new = self.person("Amina", "0712345610")
        SaccoOfficers.objects.create(sacco=self.nif, user=new, role="TREASURER")
        # Out of office: nothing more, though still the owner on paper. The new one must take over first.
        self.assertEqual(self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        self.assertEqual(self.call(new, "RequestSaccoPayout", amount=10, payout_account=str(self.bank.pk))["response_code"], 1)
        self.assertTrue(self.call(new, "SaccoWallet")["wallet"]["handover"]["can_start"])
        for user in (self.treasurer, self.chair):
            self.assertEqual(self.call(user, "StartWalletHandover")["response_code"], 1)
        with mock.patch("saccos.wallet_handover.sc.require_identity") as identity, mock.patch("core.utils.send_sms", return_value=(None, "ok")) as sms:
            self.assertEqual(self.call(new, "StartWalletHandover")["response_code"], 0)
            self.assertEqual(self.call(new, "StartWalletHandover")["response_code"], 1)  # wait a minute
            self.assertTrue(identity.called)  # not a member: checked like anyone joining
            self.assertIn("254711000000", str(sms.call_args.args[0]))
            code = sms.call_args.args[1].split(": ")[1][:6]
            self.assertEqual(collection_wallet(self.nif).pk, self.wallet.pk)  # members can pay all the while
            self.call(self.jane, "PaySacco", kind="IMPROMPTU", narrative="SAVINGS", amount=100)
            self.states[self.jp.prompts[-1][1]] = "SUCCESS"
            wrong = "000000" if code != "000000" else "111111"
            self.assertEqual(self.call(new, "ConfirmWalletHandover", code=wrong)["response_code"], 1)
            self.assertEqual(JambopayAccounts.objects.get(pk=self.wallet.pk).phone_code_attempts, 1)
            done = self.call(new, "ConfirmWalletHandover", code=code)
        self.assertEqual((done["response_code"], done["handover"]["needed"]), (0, False), done)
        self.nif.refresh_from_db()
        wallet = collection_wallet(self.nif)
        self.assertEqual((wallet.pk, wallet.holder_id, self.nif.owner_id, wallet.account_number), (self.wallet.pk, new.pk, new.pk, "NIFW"))
        self.assertEqual(EntityWalletPayouts.objects.get().status, "CANCELLED")
        self.assertEqual(self.call(self.treasurer, "SaccoWallet")["response_code"], 1)
        self.treasurer = new
        self.assertEqual(self.call(new, "SaccoWallet")["wallet"]["available"], "1001.00")  # the old payout no longer holds it
        self.assertEqual(self.pay_out(self.authorized(1001))["status"], "SUCCESS")

    def test_a_personal_number_cannot_be_handed_over(self):
        from payments.models import JambopayAccounts
        from payments.utils.entity_wallets import collection_wallet
        from saccos.models import SaccoOfficers

        JambopayAccounts.objects.filter(pk=self.wallet.pk).update(entity_number=False)
        row = JambopayAccounts.objects.get(pk=self.wallet.pk)
        row.phone = "0712345601"
        row.save_base()
        self.assertEqual(self.call(self.treasurer, "SetSaccoWalletNumber", registered=True)["response_code"], 1)  # their own phone
        self.assertEqual(self.call(self.secretary, "SetSaccoWalletNumber", registered=True)["response_code"], 1)
        self.nif.sacco_officers.filter(user=self.treasurer).update(is_active=False)
        SaccoOfficers.objects.create(sacco=self.nif, user=self.jane, role="TREASURER")
        self.assertEqual(self.call(self.jane, "StartWalletHandover")["response_code"], 1)
        Entities.objects.filter(pk=self.nif.pk).update(owner=self.jane)
        self.nif.refresh_from_db()
        self.assertIsNone(collection_wallet(self.nif))  # as for every other business

    def test_only_the_saved_bank_account(self):
        from payments.models import PayoutAccounts

        self.pay_in()
        phone = PayoutAccounts(entity=self.nif, owner=self.chair, account_type="MOBILE", account_number="0712345678", account_name="X", is_active="true")
        phone.save_base()
        self.assertEqual(self.call(self.treasurer, "RequestSaccoPayout", amount=10, payout_account=str(phone.pk))["response_code"], 1)
        self.assertEqual(self.call(self.treasurer, "RequestSaccoPayout", amount=10, account_type="MOBILE", phone="0712345678")["response_code"], 1)

    def test_lost_answer_is_not_paid_twice(self):
        self.pay_in()
        p = self.authorized(1001)
        self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])
        self.jp.drop = True
        self.assertEqual(self.call(self.treasurer, "AuthorizeSaccoPayout", payout=p["id"], otp="1234")["response_code"], 1)
        for step in ("SendSaccoPayoutOtp", "CancelSaccoPayout", "RejectSaccoPayout"):
            self.assertEqual(self.call(self.treasurer, step, payout=p["id"])["response_code"], 1, step)
        self.assertEqual(self.ask(1)["response_code"], 1)

    def test_same_rules_in_the_wazipos_app(self):
        from payments.utils import entity_wallets as ew

        self.pay_in()
        self.chair.entity = self.nif
        details = {"amount": 10, "account_type": "MOBILE", "phone": "0712345678"}
        self.assertRaises(ew.EntityWalletError, ew.handle, "RequestCollectionWalletPayout", {**details, "payout_account": str(self.bank.pk)}, self.chair)
        self.assertRaises(ew.EntityWalletError, ew.handle, "SetCollectionWalletRoles", {"makers": []}, self.chair)

    def _plain(self):
        """A sacco without its own site, in the WaziPOS app."""
        SaccoBrands.objects.all().delete()
        SaccoProfiles.objects.update(signup_sites="")
        api = {}

        def call(user, action, **data):
            c = api.setdefault(user.pk, APIClient())
            c.force_authenticate(user)
            return c.post(COMMUNITY, {"action": action, "sacco": str(self.nif.pk), **data}, format="json").json()
        return call

    def test_a_sacco_without_a_site_collects_into_its_own_wallet(self):
        from payments.models import JambopayAccounts

        call, fees = self._plain(), {"COLLECT_ALL_PAYMENTS": "True"}
        with mock.patch.dict("os.environ", fees):
            # No wallet yet: no phone prompt at all, never into WaziPOS's account, and the officials see what to do.
            JambopayAccounts.objects.update(status="CLOSED")
            res = call(self.jane, "PaySacco", plan=str(self.plan.pk), method="MOBILE")
            self.assertEqual((res["response_code"], self.jp.prompts), (1, []))
            self.assertFalse(call(self.jane, "SaccoPage")["page"]["pays_by_phone"])
            w = call(self.chair, "SaccoWallet")["wallet"]
            self.assertEqual((w["open"], [s["done"] for s in w["setup"]]), (False, [True, False, False, True]))
            # Open: phone only, into it, for exactly the amount, and the same rules for its officials.
            JambopayAccounts.objects.update(status="OPEN" if self.wallet.status == "OPEN" else self.wallet.status)
            self.assertTrue(call(self.jane, "SaccoPage")["page"]["pays_by_phone"])
            self.assertTrue(all(s["done"] for s in call(self.chair, "SaccoWallet")["wallet"]["setup"]))
            paid = call(self.jane, "PayBills", items=[{"plan": str(self.plan.pk), "amount": 100}])
            self.assertEqual(paid["response_code"], 0, paid)
            self.assertEqual((self.jp.prompts[-1][0], self.jp.prompts[-1][2]), ("NIFW", 100))
            self.assertNotIn("officials.manage", call(self.treasurer, "MySaccoConsoles")["result"][0]["permissions"])
            self.assertEqual(call(self.jane, "SaccoWallet")["response_code"], 1)

    def test_the_first_chairperson_can_be_appointed(self):
        """A new sacco's owner opens the wallet and is its treasurer: they must be able to appoint the others."""
        from saccos.models import SaccoOfficers
        from saccos.roles import can

        self._plain()
        self.assertFalse(can(self.treasurer, self.nif, "officials.manage"))
        SaccoOfficers.objects.filter(role="CHAIR").delete()
        self.assertTrue(can(self.treasurer, self.nif, "officials.manage"))

    def test_two_saccos_are_kept_apart(self):
        """One person in two saccos: each shows only its own bills and members."""
        call = self._plain()
        other = _sacco("Other Sacco", "OTH01", self.chair)
        Members(entity=other, user=self.jane, owner=self.jane, isActive="true").save_base()
        self.assertEqual({x["title"] for x in call(self.jane, "MySaccos")["result"]}, {"NIF Sacco", "Other Sacco"})
        self.assertEqual(call(self.jane, "MyBills")["result"]["count"], 1)
        self.assertEqual(call(self.jane, "MyBills", sacco=str(other.pk))["result"]["count"], 0)
        self.assertEqual(call(self.secretary, "SaccoWallet", sacco=str(other.pk))["response_code"], 1)


class BillingTests(MoneyTests):
    """Parts, extra, several bills at once, months ahead, funds and refunds (saccos/billing.py...)."""

    def setUp(self):
        super().setUp()
        from saccos.models import ContributionPlans, PlanEnrollments

        self.savings = ContributionPlans.objects.create(sacco=self.nif, title="Monthly savings", kind="SAVINGS", frequency="MONTHLY",
                                                        amount=1000, cycle_start=timezone.localdate())
        PlanEnrollments.objects.create(plan=self.savings, member=self.member, position=1)
        self.plan.amount = 500
        self.plan.save()

    def bills(self, user=None):
        return self.call(user or self.jane, "MyBills")["result"]

    def confirm(self, ref=None):
        """The last prompt (or this one) is paid and JamboPay's answer is picked up."""
        from saccos import community

        self.states[ref or self.jp.prompts[-1][1]] = "SUCCESS"
        community._sync(SaccoContributions.objects.filter(reference_number=ref or self.jp.prompts[-1][1]))

    def pay_items(self, *items, ok=True):
        res = self.call(self.jane, "PayBills", items=list(items))
        self.assertEqual(res["response_code"], 0 if ok else 1, res)
        if ok:
            self.confirm()
        return res

    def paid(self, plan=None):
        """{period: paid} for Jane."""
        from saccos.billing import PlanAccount

        account = PlanAccount(self.member, plan or self.plan)
        return {n: int(account._paid[n]) for n in account.paid_periods()}

    def second_member(self, name="Paul", phone="0712345611"):
        m = Members(entity=self.nif, user=self.person(name, phone), owner=self.jane, isActive="true")
        m.save_base()
        return m

    # -- paying
    def test_ten_small_parts(self):
        for _ in range(5):
            self.pay_items({"plan": str(self.plan.pk), "amount": 100})
        self.assertEqual(self.paid(), {1: 500})
        self.assertEqual([b["kind"] for b in self.bills()["bills"]], ["SAVINGS"])

    def test_twelve_months_of_two_bills_in_one_prompt(self):
        items = [{"plan": str(self.plan.pk), "until": 12}, {"plan": str(self.savings.pk), "until": 12}]
        quote = self.call(self.jane, "QuoteBills", items=items)["quote"]
        self.assertEqual((quote["amount"], quote["fee"], quote["total"], len(quote["shares"]), len(quote["prompts"])),
                         ("18000.00", "0.00", "18000", 24, 1))
        res = self.pay_items(*items)["payment"]
        self.assertEqual((res["left"], res["next_items"], len(self.jp.prompts), self.jp.prompts[0][2]), ("0", [], 1, 18000))
        self.assertEqual((sum(self.paid().values()), sum(self.paid(self.savings).values())), (6000, 12000))
        b = self.bills()
        self.assertEqual((b["count"], b["paid_ahead"]), (0, "16500.00"))
        self.assertEqual([p["paid_until"]["period"] for p in b["plans"]], [12, 12])
        page = self.call(self.jane, "SaccoPage")["page"]
        self.assertEqual((len(page["payments"]), page["payments"][0]["amount"], page["payments"][0]["total"], len(page["payments"][0]["shares"])),
                         (1, "18000.00", "18000.00", 24))
        from saccos.loans import savings
        self.assertEqual(savings(self.member), 12000)  # counts for loans at once
        self.assertEqual(self.plan.cycles.count(), 1)  # later periods are not opened early

    def test_above_one_prompt(self):
        items = [{"plan": str(self.plan.pk), "until": 6}]
        with mock.patch("saccos.billing.PROMPT_MAX", Decimal("2000")):
            res = self.pay_items(*items)["payment"]
            self.assertEqual((res["left"], self.jp.prompts[-1][2]), ("1000.00", 2000))
            res = self.pay_items(*res["next_items"])["payment"]
        self.assertEqual((res["left"], self.paid()), ("0", {n: 500 for n in range(1, 7)}))

    def test_extra_goes_to_the_next_periods(self):
        res = self.call(self.jane, "PaySacco", kind="SCHEDULED", plan=str(self.plan.pk), cycle=1, amount=1200)
        self.assertEqual([(s["period"], s["amount"]) for s in res["contribution"]["shares"]], [(1, "500.00"), (2, "500.00"), (3, "200.00")])
        self.confirm()
        self.assertEqual(self.paid(), {1: 500, 2: 500, 3: 200})
        # Extra savings stay in their month.
        self.pay_items({"plan": str(self.savings.pk), "amount": 2500})
        self.assertEqual(self.paid(self.savings), {1: 2500})
        self.pay_items({"plan": str(self.plan.pk), "amount": 100000}, ok=False)

    def test_paid_twice_by_accident_becomes_credit(self):
        pay = {"kind": "SCHEDULED", "plan": str(self.plan.pk), "cycle": 1}
        self.call(self.jane, "PaySacco", **pay)
        SaccoContributions.objects.update(created=timezone.now() - timedelta(minutes=3))
        self.assertEqual(self.call(self.jane, "PaySacco", **pay)["response_code"], 0)
        for _a, ref, _t in self.jp.prompts:
            self.confirm(ref)
        self.assertEqual(self.paid(), {1: 500, 2: 500})
        self.assertEqual(SaccoContributions.objects.filter(status="SUCCESS").count(), 2)
        self.assertEqual(self.bills()["paid_ahead"], "500.00")

    def test_a_double_tap_is_refused(self):
        items = [{"plan": str(self.plan.pk), "until": 3}]
        self.assertEqual(self.call(self.jane, "PayBills", items=items)["response_code"], 0)
        self.assertEqual(self.call(self.jane, "PayBills", items=items)["response_code"], 1)
        self.assertEqual(self.call(self.jane, "PayBills", items=[{"plan": str(self.savings.pk), "amount": 100}])["response_code"], 0)
        self.pay_items(items[0], items[0], ok=False)

    def test_a_refused_prompt_fails_every_row(self):
        self.jp.errors = ["Insufficient funds"]
        self.pay_items({"plan": str(self.plan.pk), "until": 3}, ok=False)
        self.assertEqual(set(SaccoContributions.objects.values_list("status", flat=True)), {"FAILED"})

    def test_a_late_payment_counts_whole_and_one_receipt(self):
        from saccos import community

        self.call(self.jane, "PayBills", items=[{"plan": str(self.plan.pk), "until": 3}])
        SaccoContributions.objects.update(created=timezone.now() - timedelta(minutes=40))
        community.reconcile_pending()
        self.assertEqual(self.paid(), {})
        ref = self.jp.prompts[-1][1]
        with mock.patch.object(community, "_notify_paid") as told:
            self.confirm(ref)
            self.confirm(ref)
        self.assertEqual((self.paid(), told.call_count), ({1: 500, 2: 500, 3: 500}, 1))

    # -- amounts that change
    def test_price_changes(self):
        self.pay_items({"plan": str(self.plan.pk), "until": 2})
        self.pay_items({"plan": str(self.plan.pk), "amount": 100, "cycle": 3})
        save = {"plan": str(self.plan.pk), "title": "Monthly welfare", "frequency": "MONTHLY"}
        self.assertEqual(self.call(self.chair, "SavePlan", amount=600, **save)["response_code"], 0)
        owed = {p["period"]: p["owed"] for p in self.bills()["plans"][1]["periods"]}
        self.assertNotIn(2, owed)  # paid in full: stays paid
        self.assertEqual((Decimal(owed[3]), Decimal(owed[4])), (500, 600))
        self.assertEqual(self.call(self.chair, "SavePlan", amount=400, **save)["response_code"], 0)
        self.assertEqual(self.paid(), {1: 500, 2: 400, 3: 200})  # the 100 left over moved on

    def test_one_members_amount(self):
        change = {"plan": str(self.plan.pk), "member": str(self.member.pk), "cycle": 1}
        self.assertEqual(self.call(self.jane, "ChangePlanLine", amount=0, reason="x", **change)["response_code"], 1)
        self.assertEqual(self.call(self.chair, "ChangePlanLine", amount=0, **change)["response_code"], 1)  # why?
        self.assertEqual(self.call(self.chair, "ChangePlanLine", amount=0, reason="Ill this month", **change)["response_code"], 0)
        self.assertEqual([b["kind"] for b in self.bills()["bills"]], ["SAVINGS"])
        row = self.call(self.chair, "PlanDetail", plan=str(self.plan.pk))["plan"]["current_cycle"]
        self.assertEqual((Decimal(row["expected"]), row["rows"][0]["reason"]), (0, "Ill this month"))
        self.pay_items({"plan": str(self.plan.pk), "until": 2})
        self.assertEqual(self.call(self.chair, "ChangePlanLine", amount=100, reason="x", **{**change, "cycle": 2})["response_code"], 1)
        ahead = self.call(self.chair, "PlanDetail", plan=str(self.plan.pk), cycle=2)["plan"]["current_cycle"]
        self.assertEqual((Decimal(ahead["collected"]), self.plan.cycles.count()), (500, 1))

    def test_end_date_and_long_periods(self):
        from saccos import community
        from saccos.models import ContributionPlans

        start = timezone.localdate()
        end = community._add_months(start, 7)
        res = self.call(self.chair, "SavePlan", title="Levy", kind="OTHER", frequency="QUARTERLY", amount=300, is_mandatory=True,
                        cycle_start=start.isoformat(), ends_on=end.isoformat())
        self.assertEqual(res["response_code"], 0, res)
        plan = ContributionPlans.objects.get(title="Levy")
        self.assertEqual([community.due_date(plan, n) for n in (2, 3)], [community._add_months(start, 3), community._add_months(start, 6)])
        self.assertEqual([p["period"] for p in self.bills()["plans"][0]["periods"]], [1, 2, 3])  # the end date stops it
        for months, n in ((0, 1), (1, 2), (3, 2), (4, 3), (30, 3)):
            self.assertEqual(community.current_cycle_number(plan, community._add_months(start, months)), n, months)
        self.pay_items({"plan": str(plan.pk), "until": 3})
        res = self.call(self.chair, "SavePlan", plan=str(plan.pk), ends_on=community._add_months(start, 3).isoformat())
        self.assertEqual(res["response_code"], 1)

    # -- one-off bills
    def make_bill(self, members="ALL", **data):
        res = self.call(self.chair, "CreateSaccoBill", **{"title": "Office land", "kind": "SHARES", "amount": 2000, "members": members,
                                                          "due_on": timezone.localdate().isoformat(), **data})
        self.assertEqual(res["response_code"], 0, res)
        return res["bill"]

    def test_one_off_bill(self):
        paul = self.second_member()
        self.assertEqual(self.call(self.jane, "CreateSaccoBill", title="x")["response_code"], 1)
        bill = self.make_bill(amounts={str(paul.pk): 500})
        self.assertEqual((bill["members"], bill["expected"]), (2, "2500.00"))
        self.pay_items({"bill": bill["id"], "amount": 700})
        self.pay_items({"bill": bill["id"], "amount": 1301}, ok=False)
        change = {"bill": bill["id"], "member": str(self.member.pk), "reason": "Paid some in land"}
        self.assertEqual(self.call(self.chair, "ChangeBillLine", amount=600, **change)["response_code"], 1)
        self.assertEqual(self.call(self.chair, "ChangeBillLine", amount=1000, **change)["response_code"], 0)
        mine = next(b for b in self.bills()["bills"] if b["title"] == "Office land")
        self.assertEqual((mine["amount"], mine["paid"], mine["asked"]), ("300.00", "700.00", "1000.00"))
        self.assertEqual(self.call(self.jane, **mine["pay"])["response_code"], 0)
        self.confirm()
        rows = {r["name"]: r for r in self.call(self.chair, "SaccoBillDetail", bill=bill["id"])["bill"]["rows"]}
        self.assertEqual((Decimal(rows["Jane X"]["owed"]), Decimal(rows["Paul X"]["owed"])), (0, 500))

    def test_cancelled_bill_is_refunded(self):
        bill = self.make_bill()
        self.pay_items({"bill": bill["id"]})
        self.assertEqual(self.call(self.chair, "EndSaccoBill", bill=bill["id"], how="CANCEL", reason="Deal fell through")["response_code"], 0)
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((Decimal(w["available"]), w["held"], w["refunds_due"][0]["amount"]), (0, "2000", "2000"))
        self.assertEqual(self.ask(2000)["response_code"], 1)  # held for Jane
        ask = {"member": str(self.member.pk), "fund": "SHARES"}
        self.assertEqual(self.call(self.chair, "RequestSaccoRefund", **ask)["response_code"], 1)
        res = self.call(self.treasurer, "RequestSaccoRefund", **ask)
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual(self.call(self.treasurer, "RequestSaccoRefund", **ask)["response_code"], 1)  # once
        p = res["payout"]
        self.assertEqual(self.call(self.treasurer, "SendSaccoPayoutOtp", payout=p["id"])["response_code"], 1)
        # Rejected: owed again.
        self.call(self.secretary, "RejectSaccoPayout", payout=p["id"], reason="Check first")
        p = self.call(self.treasurer, "RequestSaccoRefund", **ask)["payout"]
        for user in (self.chair, self.secretary):
            self.call(user, "ApproveSaccoPayout", payout=p["id"])
        self.assertEqual(self.pay_out(p)["status"], "SUCCESS")
        self.assertEqual(self.jp.held[-1][2:4], ("MOBILE", "254712345602"))
        w = self.call(self.treasurer, "SaccoWallet")["wallet"]
        self.assertEqual((w["refunds_due"], Decimal(w["held"]), Decimal(w["available"]), w["paid_out"]), ([], 0, 0, "2000.00"))
        self.assertEqual(Decimal(self.call(self.jane, "SaccoPage")["page"]["total_paid"]), 0)

    # -- funds
    def test_a_fund_cannot_spend_anothers_money_nor_money_paid_ahead(self):
        self.pay_items({"plan": str(self.plan.pk), "until": 3}, {"plan": str(self.savings.pk), "until": 2})
        w = self.call(self.secretary, "SaccoWallet")["wallet"]
        funds = {f["fund"]: f for f in w["funds"]}
        self.assertEqual((funds["WELFARE"]["held_ahead"], funds["WELFARE"]["available"], funds["SAVINGS"]["available"]), ("1000.00", "500.00", "2000.00"))
        self.assertEqual(self.ask(100)["response_code"], 1)  # which fund?
        self.assertEqual(self.ask(501, fund="WELFARE")["response_code"], 1)
        self.assertEqual(self.ask(10, fund="SHARES")["response_code"], 1)
        self.assertEqual(self.ask(500, fund="WELFARE")["payout"]["fund"], "WELFARE")
        self.assertEqual(self.ask(2000, fund="SAVINGS")["response_code"], 0)
        # Next month the second period is the SACCO's.
        from saccos import payouts
        from saccos import community

        later = community._add_months(timezone.localdate(), 1)
        with mock.patch.object(timezone, "localdate", return_value=later):
            self.assertEqual(payouts.funds(self.wallet)["WELFARE"]["available"], 500)

    def test_an_account_with_a_route_takes_only_its_fund(self):
        from saccos.models import SaccoPayoutRoutes

        self.pay_items({"plan": str(self.plan.pk), "until": 1}, {"plan": str(self.savings.pk), "until": 1})
        SaccoPayoutRoutes.objects.create(sacco=self.nif, narrative="WELFARE", payout_account=self.bank)
        self.assertEqual(self.ask(100, fund="SAVINGS")["response_code"], 1)
        self.assertEqual(self.ask(100, fund="WELFARE")["response_code"], 0)

    def test_leaving_member_is_owed_the_periods_ahead(self):
        self.pay_items({"plan": str(self.plan.pk), "until": 4}, {"plan": str(self.savings.pk), "until": 4})
        self.assertEqual(self.call(self.chair, "SetSaccoMemberActive", member=str(self.member.pk), active=False)["response_code"], 0)
        due = self.call(self.treasurer, "SaccoWallet")["wallet"]["refunds_due"]
        self.assertEqual([(d["fund"], d["amount"], len(d["why"])) for d in due], [("WELFARE", "1500", 3)])  # never savings

    # -- reminders
    def test_reminders(self):
        from core import notify
        from saccos import billing

        self.assertEqual(self.call(self.jane, "SetPlanReminder", plan=str(self.plan.pk), every="DAILY", amount=100)["enrollment"]["reminder"], "DAILY")
        with mock.patch.object(notify, "notify_users") as told:
            self.assertEqual((billing.send_reminders(), billing.send_reminders()), (1, 0))  # once a day
            self.assertEqual((told.call_args.kwargs["sms"], told.call_args.kwargs["email"], told.call_args.kwargs["push"]), (False, False, True))
            self.assertIn("100", told.call_args.args[2][0])
            self.assertTrue(self.bills()["plans"][1]["remind_now"])
            self.pay_items({"plan": str(self.plan.pk), "until": 1})
            self.assertEqual(billing.send_reminders(timezone.localdate() + timedelta(days=0)), 0)  # paid: quiet
            from saccos.models import PlanEnrollments
            PlanEnrollments.objects.update(reminded_on=None)
            self.assertEqual(billing.send_reminders(), 0)


    def test_rows_from_before_and_wallet_payments(self):
        """Ordinary saccos: one wallet payout is one row; the extra moves on when it is paid. Rows
        written before `period` existed still count."""
        from saccos import billing, community

        cycle = community.current_cycle(self.plan)
        old = SaccoContributions.objects.create(sacco=self.nif, plan=self.plan, member=self.member, cycle=cycle, kind="SCHEDULED",
                                                narrative="WELFARE", amount=300, status="SUCCESS", method="WALLET")
        self.assertEqual((billing.owed(self.member, cycle), self.paid()), (200, {1: 300}))
        row = SaccoContributions.objects.create(sacco=self.nif, plan=self.plan, member=self.member, cycle=cycle, period=1, kind="SCHEDULED",
                                                narrative="WELFARE", amount=1000, status="SUCCESS", method="WALLET", reference_number="W1")
        billing.after_paid([row])
        self.assertEqual(self.paid(), {1: 500, 2: 500, 3: 300})
        old.refresh_from_db()
        self.assertEqual(sum(SaccoContributions.objects.values_list("amount", flat=True)), 1300)

    def test_overpaid_welfare_and_loans_are_owed_back(self):
        from saccos import refunds
        from saccos.models import SaccoWelfareCases

        case = SaccoWelfareCases.objects.create(sacco=self.nif, member=self.member, title="Hospital", event_type="ILLNESS", amount_per_member=200,
                                                due_on=timezone.localdate(), raised_by=self.chair)
        self.pay_items({"welfare_case": str(case.pk), "amount": 300}, ok=False)
        self.call(self.jane, "PaySacco", welfare_case=str(case.pk))
        SaccoContributions.objects.update(created=timezone.now() - timedelta(minutes=3))
        self.call(self.jane, "PaySacco", welfare_case=str(case.pk))
        for _a, ref, _t in self.jp.prompts:
            self.confirm(ref)
        self.assertEqual([(d["fund"], d["amount"]) for d in refunds.due(self.nif)], [("WELFARE", 200)])


# The money tests run once, in MoneyTests: BillingTests only borrows their set-up.
for _name in [n for n in vars(MoneyTests) if n.startswith("test_")]:
    setattr(BillingTests, _name, None)
