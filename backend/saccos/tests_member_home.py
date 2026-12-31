# saccos/tests_member_home.py - "My sacco" for ordinary members, riders, vehicle owners and crew.
#
#   python manage.py test saccos.tests_member_home

from datetime import date, timedelta
from unittest import mock

from django.db.models.signals import post_save, pre_save
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import Entities, Users
from broadcasts.models import Broadcast, Delivery
from payments.models import JambopayAccounts, PaymentMethods
from saccos.models import ContributionPlans, Members, SaccoBillLines, SaccoBills, SaccoContributions, SaccoProfiles
from transport import models as tm

URL = "/api/v1/saccos/community"


class MemberHomeTests(TestCase):
    def setUp(self):
        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            self.boss = self.user("0712000001", "Boss")
            self.jane, self.juma, self.rider, self.owner, self.old_rider, self.stranger = (
                self.user(f"071200000{i}", n) for i, n in enumerate(["Jane", "Juma", "Rita", "Olive", "Omar", "Stan"], start=2))
            self.umoja, self.bodas, self.wazipos = self.entity("Umoja Sacco", "UMO01"), self.entity("Boda Sacco", "BOD01"), self.entity("Wazipos", "WZP01", "Default")
            SaccoProfiles.objects.create(sacco=self.umoja, activities=["SAVINGS", "MATATU"])
            SaccoProfiles.objects.create(sacco=self.bodas, activities=["BODABODA"])
            self.m_jane, self.m_juma = self.member(self.umoja, self.jane, "U-1"), self.member(self.umoja, self.juma, "U-2")
            self.p_rider, self.p_old = self.person(self.bodas, self.rider, "BODABODA"), self.person(self.bodas, self.old_rider, "BODABODA")
            self.p_owner = self.person(self.umoja, self.owner, "ADMINISTRATOR")
            self.p_boss = self.person(self.bodas, self.boss, "ADMINISTRATOR")
            self.p_alone = self.person(self.wazipos, self.stranger, "ADMINISTRATOR")
            self.bike = self.vehicle(self.bodas, "KMFA123A", "Bodaboda", administrator=self.p_boss, driver=self.p_rider)
            self.matatu = self.vehicle(self.umoja, "KDA123A", "Matatu", administrator=self.p_owner)
            self.others = self.vehicle(self.umoja, "KDB999B", "Matatu")
            self.alone = self.vehicle(self.wazipos, "KDC111C", "Matatu", administrator=self.p_alone)
            for u, n in ((self.rider, "W-RIDER"), (self.old_rider, "W-OLD")):
                JambopayAccounts(kind="PERSONAL", account_number=n, status="ACTIVE", holder=u).save_base()
            self.mobile = PaymentMethods.objects.create(title="MOBILE MONEY", description="x", owner=self.boss, entity=self.umoja)
            self.cash = PaymentMethods.objects.create(title="CASH", description="x", owner=self.boss, entity=self.umoja)
            self.plan = ContributionPlans.objects.create(sacco=self.umoja, title="Monthly savings", kind="SAVINGS", frequency="FLEXIBLE")
            for m, amount in ((self.m_jane, 700), (self.m_juma, 9999)):
                self.pay(m, amount, plan=self.plan, narrative="SAVINGS")

    # -- fixtures
    def user(self, phone, name):
        u = Users(phone=phone, email=f"{name.lower()}@example.com", first_name=name, last_name="Test", is_active=True)
        Users.save_base(u)
        return u

    def entity(self, title, code, kind="Sacco"):
        e = Entities(title=title, entity_type=kind, entity_code=code, owner=self.boss, is_active=True)
        e.save_base()
        return e

    def member(self, sacco, user, number):
        m = Members(entity=sacco, user=user, owner=user, isActive="true", membershipNumber=number)
        m.save_base()
        return m

    def person(self, sacco, user, kind):
        return tm.SaccoPersonnel.objects.create(entity=sacco, owner=self.boss, user=user, personnel_type=kind, tenure="PERMANENT",
                                                hire_date=date.today(), retire_date=date.today() + timedelta(days=365))

    def vehicle(self, sacco, reg, kind, **slots):
        return tm.Vehicles.objects.create(entity=sacco, owner=self.boss, registration=reg, vehicle_type=kind, seats=14, **slots)

    def pay(self, member, amount, days_ago=0, **kw):
        c = SaccoContributions.objects.create(sacco=member.entity, member=member, kind="IMPROMPTU", amount=amount,
                                              **{"status": "SUCCESS", "method": "RECORDED", **kw})
        if days_ago:
            SaccoContributions.objects.filter(pk=c.pk).update(created=timezone.now() - timedelta(days=days_ago))
        return c

    def fare(self, vehicle, amount, owner=None, method=None, **kw):
        return tm.TicketPayment.objects.create(vehicle=vehicle, entity=vehicle.entity, owner=owner or self.boss, amount=amount,
                                               payment_method=method or self.mobile, status="SUCCESS", **kw)

    def call(self, user, action, **data):
        api = APIClient()
        api.force_authenticate(Users.objects.get(pk=user.pk))
        return api.post(URL, {"action": action, **data}, format="json").json()

    def ok(self, user, action, key="result", **data):
        res = self.call(user, action, **data)
        self.assertEqual(res["response_code"], 0, res)
        return res[key]

    def refused(self, user, action, **data):
        self.assertEqual(self.call(user, action, **data)["response_code"], 1, f"{action} should be refused")

    # -- who belongs where
    def test_every_way_of_belonging(self):
        def roles(u, **kw):
            return {r["title"]: r["my_roles"] for r in self.ok(u, "MemberHome", **kw)}

        self.assertEqual(roles(self.jane), {"Umoja Sacco": ["MEMBER"]})
        self.assertEqual(roles(self.rider), {"Boda Sacco": ["RIDER"]})
        self.assertEqual(roles(self.owner), {"Umoja Sacco": ["OWNER"]})
        self.assertEqual(roles(self.owner, brief=True), {"Umoja Sacco": ["OWNER"]})
        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            self.member(self.umoja, self.rider, "U-3")
        self.assertEqual(roles(self.rider), {"Boda Sacco": ["RIDER"], "Umoja Sacco": ["MEMBER"]})

    def test_a_matatu_without_a_sacco_shows_no_sacco(self):
        self.assertEqual(self.ok(self.stranger, "MemberHome"), [])
        self.refused(self.stranger, "MyVehicles", sacco=str(self.wazipos.pk))

    def test_someone_who_left_sees_nothing(self):
        tm.SaccoPersonnel.objects.filter(pk=self.p_rider.pk).update(is_active="false")
        self.assertEqual(self.ok(self.rider, "MemberHome"), [])
        self.refused(self.rider, "MemberSacco", sacco=str(self.bodas.pk))

    def test_sections_follow_the_sacco_and_the_person(self):
        def sections(u, s):
            return self.ok(u, "MemberSacco", "page", sacco=str(s.pk))["sections"]

        self.assertEqual(sections(self.jane, self.umoja), ["OVERVIEW", "BILLS", "SAVINGS", "LOANS", "STATEMENT", "NOTICES"])
        self.assertEqual(sections(self.rider, self.bodas), ["OVERVIEW", "VEHICLES", "STATEMENT", "NOTICES"])
        self.assertEqual(sections(self.owner, self.umoja), ["OVERVIEW", "VEHICLES", "STATEMENT", "NOTICES"])

    # -- own records only
    def test_other_saccos_are_closed(self):
        for action in ("MemberSacco", "MyStatement", "MyVehicles", "MyNotices", "MyVehicleTakings"):
            self.refused(self.jane, action, sacco=str(self.bodas.pk), vehicle=str(self.bike.pk))
            self.refused(self.rider, action, sacco=str(self.umoja.pk), vehicle=str(self.matatu.pk))
        for action in ("SaccoPage", "MyBills"):
            self.refused(self.owner, action, sacco=str(self.umoja.pk))  # on a vehicle, not a member

    def test_statement_is_the_members_own(self):
        self.pay(self.m_jane, 300, days_ago=40, narrative="WELFARE", purpose="Welfare")
        self.pay(self.m_jane, -100, narrative="SAVINGS", method="REFUND")
        self.pay(self.m_jane, 5555, narrative="SAVINGS", status="FAILED")
        sacco = str(self.umoja.pk)
        # Naming somebody else changes nothing: the person is always the signed-in one.
        s = self.ok(self.jane, "MyStatement", "statement", sacco=sacco, member=str(self.m_juma.pk))
        self.assertEqual([float(x["amount"]) for x in s["lines"]], [300, 700, -100])
        self.assertEqual([float(x["balance"]) for x in s["lines"]], [300, 1000, 900])
        self.assertEqual({f["fund"]: float(f["total"]) for f in s["by_fund"]}, {"SAVINGS": 600, "WELFARE": 300})
        s = self.ok(self.jane, "MyStatement", "statement", sacco=sacco, **{"from": (date.today() - timedelta(days=7)).isoformat()})
        self.assertEqual((float(s["opening"]), float(s["closing"]), len(s["lines"])), (300, 900, 2))
        self.assertEqual(float(self.ok(self.jane, "MemberSacco", "page", sacco=sacco)["total_paid"]), 900)

    def test_one_payment_for_several_bills_is_one_line(self):
        for narrative, amount, fee in (("SAVINGS", 200, 10), ("WELFARE", 50, 0)):
            self.pay(self.m_jane, amount, narrative=narrative, method="MOBILE", reference_number="REF1", fee=fee)
        s = self.ok(self.jane, "MyStatement", "statement", sacco=str(self.umoja.pk))
        self.assertEqual([float(x["amount"]) for x in s["lines"]], [700, 250])
        self.assertEqual(float(s["fees"]), 10)

    def test_dues_a_rider_paid_are_in_their_statement_only(self):
        sub = tm.SaccoSubscription.objects.create(entity=self.bodas, owner=self.boss, title="Daily due", schedule="DAILY", repayment_amount=100, is_active="true")
        page = self.ok(self.rider, "MemberSacco", "page", sacco=str(self.bodas.pk))
        self.assertEqual((float(page["dues_due"]), page["dues"][0]["registration"]), (100, "KMFA123A"))
        for who, amount in ((self.rider, 100), (self.old_rider, 77)):
            tm.SaccoSubscriptionPayment.objects.create(vehicle=self.bike, sacco_subscription=sub, amount=amount, owner=who, entity=self.bodas, status="SETTLED",
                                                       reference_number=f"D{amount}", valid_from=date.today(), valid_to=date.today())
        s = self.ok(self.rider, "MyStatement", "statement", sacco=str(self.bodas.pk))
        self.assertEqual([float(x["amount"]) for x in s["lines"]], [100])
        self.assertEqual(float(self.ok(self.rider, "MemberSacco", "page", sacco=str(self.bodas.pk))["dues_due"]), 0)

    def test_vehicles_and_takings(self):
        self.fare(self.matatu, 150)
        self.fare(self.others, 9000)
        sacco = str(self.umoja.pk)
        rows = self.ok(self.owner, "MyVehicles", sacco=sacco)
        self.assertEqual([v["registration"] for v in rows], ["KDA123A"])
        self.assertEqual((rows[0]["my_roles"], float(rows[0]["takings"]["today"]["total"])), (["administrator"], 150))
        self.assertEqual(float(self.ok(self.owner, "MyVehicleTakings", "takings", sacco=sacco, vehicle=str(self.matatu.pk))["totals"]["total"]), 150)
        self.refused(self.owner, "MyVehicleTakings", sacco=sacco, vehicle=str(self.others.pk))
        self.refused(self.jane, "MyVehicleTakings", sacco=sacco, vehicle=str(self.matatu.pk))
        self.assertEqual(self.ok(self.jane, "MyVehicles", sacco=sacco), [])

    def test_a_rider_sees_only_fares_paid_to_them(self):
        self.fare(self.bike, 200, description="Rider wallet W-RIDER")
        self.fare(self.bike, 60, description="Rider wallet W-RIDER (paybill 123)")
        self.fare(self.bike, 40, owner=self.rider, method=self.cash)
        self.fare(self.bike, 999, description="Rider wallet W-OLD")
        self.fare(self.bike, 888, owner=self.old_rider, method=self.cash)
        sacco = str(self.bodas.pk)
        self.assertEqual(float(self.ok(self.rider, "MyVehicles", sacco=sacco)[0]["takings"]["today"]["total"]), 300)
        # The bike's owner sees the bike, not its rider's earnings; official or not.
        self.assertIsNone(self.ok(self.boss, "MyVehicles", sacco=sacco)[0]["takings"])
        self.refused(self.boss, "MyVehicleTakings", sacco=sacco, vehicle=str(self.bike.pk))

    def test_notices_are_the_persons_own(self):
        bill = SaccoBills.objects.create(sacco=self.umoja, title="Uniform", amount=500, due_on=date.today())
        SaccoBillLines.objects.create(bill=bill, member=self.m_juma, amount=500)
        b = Broadcast.objects.create(entity=self.umoja, owner=self.boss, title="AGM on Friday", body="Come early")
        Delivery.objects.create(broadcast=b, user=self.jane)
        sacco = str(self.umoja.pk)
        jane = [n["title"] for n in self.ok(self.jane, "MyNotices", sacco=sacco)]
        self.assertIn("AGM on Friday", jane)
        self.assertNotIn("Uniform", jane)
        juma = [n["title"] for n in self.ok(self.juma, "MyNotices", sacco=sacco)]
        self.assertIn("Uniform", juma)
        # What is due on the list is what the sacco's page asks for, one-off bills included.
        self.assertEqual([float(r["due_now"]) for r in self.ok(self.juma, "MemberHome")], [500])
        self.assertNotIn("AGM on Friday", juma)

    def test_signed_out_is_refused(self):
        self.assertIn(APIClient().post(URL, {"action": "MemberHome"}, format="json").status_code, (401, 403))
