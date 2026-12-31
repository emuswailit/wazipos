# transport/tests.py — matatus and their saccos, bodabodas, and WaziPOS Credit staying shelved.
#
#   python manage.py test transport

import hashlib
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.contrib.gis.geos import Point
from django.db.models.signals import post_save, pre_save
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import Entities, Users
from payments.models import JambopayAccounts, OfflinePayments, OrderPayouts, PaymentMethods, PayoutAccounts
from transport import models

OFFLINE = "/api/v1/payments/payments/offline"
TICKETING = "/api/v1/transport/ticketing"
CREDIT = "/api/v1/credit/"
USSD = "/api/v1/ussd/"


class TransportTests(TestCase):
    def setUp(self):
        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            self.owner = self._user("254711000001", "Olive")
            self.rider = self._user("254711000002", "Rita")
            self.passenger = self._user("254711000003", "Pat")
            self.vendor_owner = self._user("254711000004", "Vera")
            self.sacco = self._entity("Boda Sacco", "BOD01", "Sacco", self.owner)
            self.shop = self._entity("Corner Shop", "SHP01", "GeneralRetailer", self.vendor_owner)
            for u, e in ((self.owner, self.sacco), (self.rider, self.sacco), (self.vendor_owner, self.shop)):
                Users.objects.filter(pk=u.pk).update(entity=e)
                u.refresh_from_db()
            self.conductor = self._user("254711000005", "Connie")
            self.stranger = self._user("254711000006", "Stan")
            for u in (self.conductor, self.stranger):
                Users.objects.filter(pk=u.pk).update(entity=self.sacco)
                u.refresh_from_db()
            self.admin_row = self._person(self.owner, "ADMINISTRATOR")
            self.conductor_row = self._person(self.conductor, "CONDUCTOR")
            self._person(self.stranger, "CONDUCTOR")
            self.rider_row = self._person(self.rider, "BODABODA")
            self.bike = self._vehicle("KMFA123A", "Bodaboda", driver=self.rider_row)
            self.matatu = self._vehicle("KDA123A", "Matatu")
            models.Vehicles.objects.filter(pk=self.matatu.pk).update(conductor=self.conductor_row, seats=14)
            self.matatu.refresh_from_db()
            self.rider_wallet = self._wallet("PERSONAL", "W-RIDER", holder=self.rider)
            self.matatu_wallet = self._wallet("VEHICLE", "W-MATATU", holder=self.owner, vehicle=self.matatu, entity=self.sacco)
            PaymentMethods.objects.create(title="MOBILE MONEY", description="x", owner=self.owner, entity=self.sacco)
            PaymentMethods.objects.create(title="CASH", description="x", owner=self.owner, entity=self.sacco)

    # -- fixtures
    def _user(self, phone, name):
        u = Users(phone=phone, email=f"{name.lower()}@example.com", first_name=name, last_name="Test", is_active=True,
                  iprs_verified="true", phone_verified_at=timezone.now())
        Users.save(u)
        return u

    def _entity(self, title, code, kind, owner):
        e = Entities(title=title, entity_type=kind, entity_code=code, owner=owner, is_active=True)
        e.save_base()
        return e

    def _person(self, user, kind):
        return models.SaccoPersonnel.objects.create(
            entity=self.sacco, owner=self.owner, user=user, personnel_type=kind, tenure="PERMANENT",
            hire_date=date.today(), retire_date=date.today() + timedelta(days=365))

    def _vehicle(self, reg, kind, driver=None):
        return models.Vehicles.objects.create(entity=self.sacco, owner=self.owner, registration=reg, vehicle_type=kind,
                                              seats=1, administrator=self.admin_row, driver=driver)

    def _wallet(self, kind, number, **kw):
        w = JambopayAccounts(kind=kind, account_number=number, status="ACTIVE", **kw)
        w.save_base()
        return w

    def call(self, user, action, url=TICKETING, **data):
        api = APIClient()
        api.force_authenticate(Users.objects.get(pk=user.pk))
        return api.post(url, {"action": action, **data}, format="json").json()

    def ussd(self, phone, text=""):
        return self.client.get(USSD, {"sessionid": "s1", "msisdn": phone, "inputs": text}).content.decode()

    # -- boda fares
    def test_passenger_finds_and_pays_a_boda(self):
        res = self.call(self.passenger, "FareLookup", code="KMFA 123A")
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual(res["fare"]["vehicle"]["registration"], "KMFA123A")
        self.assertEqual(self.call(self.passenger, "FareLookup", code="W-RIDER")["fare"]["vehicle"]["registration"], "KMFA123A")
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "R1"}, "SAFARICOM")) as push:
            res = self.call(self.passenger, "PayFare", code="KMFA123A", method="MOBILE", phone="0711000003", amount=100)
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual(push.call_args.args[0], "W-RIDER")  # straight into the rider's own wallet
        row = models.TicketPayment.objects.get()
        self.assertEqual((row.vehicle_id, row.amount, row.status), (self.bike.pk, Decimal("100"), "PENDING"))
        self.assertEqual(len(self.call(self.passenger, "MyFares")["fares"]), 1)

    # -- the matatu flow: the conductor sets the trip, passengers pay the paybill
    def start(self, user=None, **over):
        terms = {"vehicle": str(self.matatu.pk), "origin": "Nairobi CBD", "destination": "Rongai", "fare": "100", **over}
        return self.call(user or self.conductor, "CreateTrip", trip_details=terms)

    def notice(self, ref="JP1", amount="100", account="W-MATATU", receipt="SLK1", checksum=None, **over):
        """JamboPay's offline callback, signed with the .env client id and secret unless told otherwise."""
        checksum = checksum or hashlib.sha256(f"{ref}{amount}test-idtest-secret".encode()).hexdigest()
        body = {"status": "SUCCESS", "ref": ref, "amount": amount, "accountNo": account, "orderId": f"O-{ref}", "providerRef": receipt,
                "checksum": checksum, "description": "paid", **over}
        with mock.patch("payments.utils.offline_callback.config", side_effect=lambda k, default="": {"JAMBOPAY_CLIENT_ID": "test-id", "JAMBOPAY_CLIENT_SECRET": "test-secret"}.get(k, default)):
            return APIClient().post(OFFLINE, body, format="json").json()

    def takings(self, user=None, **data):
        return self.call(user or self.conductor, "GetVehicleTakings", vehicle=str(self.matatu.pk), **data)["result"]

    def test_conductor_sets_origin_destination_and_fare(self):
        self.assertEqual(self.start()["response_code"], 0)
        res = self.start(origin="Rongai", destination="Nairobi CBD", fare=80)
        self.assertEqual(res["trip"]["route_title"], "Rongai - Nairobi CBD")
        self.assertEqual(models.Trip.objects.filter(vehicle=self.matatu, is_active="true").count(), 1)
        trip = self.call(self.conductor, "GetCrewDesk")["result"]["vehicles"][0]["current_trip"]
        self.assertEqual((trip["origin"], trip["destination"], Decimal(trip["fare"])), ("Rongai", "Nairobi CBD", 80))
        res = self.call(self.conductor, "UpdateTrip", trip_details={"trip_id": trip["id"], "fare": "120"})
        self.assertEqual(Decimal(res["trip"]["fare"]), 120)

    def test_trip_terms_are_checked(self):
        for bad in ({"fare": "0"}, {"fare": "12.5"}, {"fare": "abc"}, {"fare": ""}, {"origin": " "}, {"destination": "nairobi cbd"}, {"fare": "NaN"}):
            self.assertNotEqual(self.start(**bad)["response_code"], 0, bad)
        self.assertNotEqual(self.start(self.stranger)["response_code"], 0)  # another vehicle's conductor
        self.assertFalse(models.Trip.objects.exists())
        self.assertEqual(self.start(self.owner)["response_code"], 0)  # the sacco's admin may

    def test_paybill_payment_is_the_vehicles_and_its_saccos(self):
        self.start()
        self.assertEqual(self.notice(amount="200")["offline_payment"]["status"], "SUCCESS")
        row = models.TicketPayment.objects.get()
        self.assertEqual((row.vehicle, row.entity, row.collection_account, row.amount), (self.matatu, self.sacco, self.matatu_wallet, 200))
        self.assertEqual((row.trip.label, row.reference_number, row.status, row.is_settled), ("Nairobi CBD - Rongai", "SLK1", "SUCCESS", True))
        mine = self.takings()
        self.assertEqual((mine["trip"]["passengers"], mine["totals"]["cashless"]), (2, "200.00"))
        sacco = self.call(self.owner, "GetSaccoTakings")["result"]
        self.assertEqual((sacco["totals"]["total"], sacco["totals"]["count"]), ("200.00", 1))  # one fare, counted once
        self.assertEqual([v["total"] for v in sacco["vehicles"] if v["registration"] == "KDA123A"], ["200.00"])

    def test_the_same_payment_is_never_recorded_twice(self):
        from transport.utils.fare_payments import capture_paybill_payment

        self.start()
        self.notice()
        self.notice()
        self.notice(ref="JP1", amount="100", receipt="SLK1", status="FAILED")
        capture_paybill_payment({"TransID": "SLK1", "TransAmount": "100", "BillRefNumber": "W-MATATU", "MSISDN": "254711000003"})
        self.assertEqual(models.TicketPayment.objects.count(), 1)
        self.assertEqual(OfflinePayments.objects.get().status, "SUCCESS")
        # A prompt JamboPay also reports as an offline payment.
        models.TicketPayment.objects.filter().update(reference_number="ORDER9", provider_reference_number="", psp_reference_number="JP9")
        self.notice(ref="JP9", receipt="SLK9")
        self.assertEqual(models.TicketPayment.objects.count(), 1)

    def test_forged_and_unreadable_notices_count_nowhere(self):
        self.start()
        with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "SUCCESS"}):
            self.assertEqual(self.notice(checksum="bad")["offline_payment"]["status"], "UNVERIFIED")
        self.assertNotEqual(self.notice(amount="")["response_code"], 0)
        self.assertNotEqual(self.notice(amount="-5")["response_code"], 0)
        self.assertFalse(models.TicketPayment.objects.exists())
        # JamboPay's own lookup later confirms the ref and the amount.
        from payments.utils.offline_callback import recheck

        with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "SUCCESS", "amount": "100.00"}):
            self.assertEqual(recheck(), 1)
            self.assertEqual(recheck(), 0)
        self.assertEqual(models.TicketPayment.objects.get().amount, 100)

    def test_a_real_notice_replaces_a_forged_one(self):
        with mock.patch("intergrations.jambopay.client.transaction_status", return_value=None):
            self.notice(checksum="bad", account="W-OTHER", amount="9")
        self.notice()
        self.assertEqual((OfflinePayments.objects.get().accountNo, models.TicketPayment.objects.get().vehicle), ("W-MATATU", self.matatu))

    def test_failed_write_is_kept_and_retried(self):
        from payments.utils.offline_callback import recheck

        with mock.patch("transport.utils.fare_payments.capture_paybill_payment", side_effect=RuntimeError("db")):
            self.assertEqual(self.notice()["offline_payment"]["status"], "RETRY")
        self.assertEqual(recheck(), 1)
        self.assertEqual((OfflinePayments.objects.get().status, models.TicketPayment.objects.count()), ("SUCCESS", 1))

    def test_amounts_that_do_not_match_the_fare(self):
        from transport.utils.matatu import fare_check

        self.start()
        for n, (amount, status, people, diff) in enumerate((("100", "EXACT", 1, 0), ("300", "EXACT", 3, 0), ("70", "UNDER", 0, 30), ("250", "OVER", 2, 50))):
            self.notice(ref=f"J{n}", amount=amount, receipt=f"S{n}")
            got = next(p for p in self.takings()["payments"] if p["reference"] == f"S{n}")
            self.assertEqual((got["check"]["status"], got["check"]["passengers"], Decimal(got["check"]["difference"])), (status, people, diff))
        self.assertEqual(self.takings()["trip"]["to_check"], 2)
        # A new fare doesn't rewrite what was already paid.
        trip = models.Trip.objects.get()
        self.call(self.conductor, "UpdateTrip", trip_details={"trip_id": str(trip.pk), "fare": "50"})
        self.assertEqual(self.takings()["trip"]["to_check"], 2)
        self.assertEqual(fare_check(100, None)["status"], "NONE")

    def test_payment_without_a_trip_or_vehicle(self):
        self.notice()
        self.assertIsNone(models.TicketPayment.objects.get().trip)
        # The sacco's own wallet: the sacco's money, no vehicle until an admin names one.
        self._wallet("BUSINESS", "W-SACCO", holder=self.owner, entity=self.sacco)
        self.notice(ref="JP2", receipt="SLK2", account="W-SACCO")
        loose = self.call(self.owner, "GetSaccoTakings")["result"]["unassigned"]
        self.assertEqual((loose["count"], loose["total"]), (1, "100.00"))
        args = {"payment": loose["payments"][0]["id"], "vehicle": str(self.matatu.pk)}
        self.assertNotEqual(self.call(self.conductor, "AssignFareVehicle", **args)["response_code"], 0)
        self.assertEqual(self.call(self.owner, "AssignFareVehicle", **args)["response_code"], 0)
        self.assertEqual(self.call(self.owner, "GetSaccoTakings")["result"]["totals"]["total"], "200.00")

    def test_vehicle_without_a_wallet_never_pays_wazipos(self):
        from transport.utils.fares import fare_destination

        JambopayAccounts.objects.filter(pk=self.matatu_wallet.pk).update(status="FAILED")
        self.start()
        self.assertEqual(fare_destination(self.matatu), (None, None))
        self.assertFalse(self.call(self.passenger, "FareLookup", code="KDA123A")["fare"]["takes_payments"])
        with mock.patch("payments.utils.system_till.push_to_account") as push, mock.patch("payments.utils.user_wallets.start_payout") as send:
            for method in ("MOBILE", "WALLET"):
                self.assertNotEqual(self.call(self.passenger, "PayFare", code="KDA123A", method=method, phone="0711000003")["response_code"], 0)
            self._wallet("PERSONAL", "W-PASS", holder=self.passenger)
            self.assertIn("cash", str(self.call(self.passenger, "PayFare", code="KDA123A", method="WALLET")))
            self.assertIn("cash", self.ussd("254711000003", "1*KDA123A*1*1"))
        push.assert_not_called()
        send.assert_not_called()
        self.assertEqual(self.call(self.conductor, "CollectFare", vehicle=str(self.matatu.pk), method="CASH", passengers=2)["response_code"], 0)
        self.assertEqual(self.takings()["totals"]["cash"], "200.00")

    def test_passenger_pays_the_trips_fare_in_the_app(self):
        self.start()
        found = self.call(self.passenger, "FareLookup", code="W-MATATU")["fare"]
        self.assertEqual((found["mode"], found["route"], Decimal(found["fare"]), found["pay"]["account"]), ("TRIP", "Nairobi CBD - Rongai", 100, "W-MATATU"))
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "R1"}, "SAFARICOM")) as push:
            stale = self.call(self.passenger, "PayFare", code="KDA123A", method="MOBILE", phone="0711000003", seats=3, fare="90")
            self.assertNotEqual(stale["response_code"], 0)
            res = self.call(self.passenger, "PayFare", code="KDA123A", method="MOBILE", phone="0711000003", seats=3, fare="100.00", amount=1)
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual((push.call_count, push.call_args.args[0], push.call_args.args[2]), (1, "W-MATATU", 300))

    def test_prompts_are_followed_to_the_end(self):
        from transport.tasks import follow_fares
        from transport.utils.follow_up import reported

        self.start()
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "R1"}, "SAFARICOM")):
            for phone in ("0711000003", "0711000009"):
                res = self.call(self.conductor, "CollectFare", vehicle=str(self.matatu.pk), method="MOBILE", passengers=1, phone=phone)
                self.assertEqual((res["response_code"], res["result"]["status"]), (0, "PENDING"), res)
        self.assertEqual(self.takings()["totals"]["total"], "0.00")  # not money yet
        first, second = models.TicketPayment.objects.order_by("created")
        answers = {first.reference_number: {"status": "SUCCESS", "providerRef": "SLK7"}, second.reference_number: {"status": "FAILED"}}
        with mock.patch("intergrations.jambopay.client.transaction_status", side_effect=lambda ref, **kw: answers.get(ref)):
            reported(first.reference_number)
            self.assertEqual(follow_fares()["fares"], 1)
        self.assertEqual(list(models.TicketPayment.objects.order_by("created").values_list("status", flat=True)), ["SUCCESS", "FAILED"])
        self.assertEqual(self.takings()["totals"]["total"], "100.00")

    def test_only_the_vehicles_crew_see_and_take_its_fares(self):
        self.start()
        self.notice()
        for user in (self.stranger, self.passenger):
            for action, extra in (("GetVehicleTakings", {}), ("CollectFare", {"method": "CASH"}), ("GetVehicleDues", {})):
                self.assertNotEqual(self.call(user, action, vehicle=str(self.matatu.pk), **extra).get("response_code"), 0, action)
        self.assertNotEqual(self.call(self.conductor, "GetSaccoTakings")["response_code"], 0)

    def test_sacco_dues_go_to_the_saccos_own_wallet(self):
        due = models.SaccoSubscription.objects.create(entity=self.sacco, owner=self.owner, title="Daily fee", repayment_amount=50, schedule="DAILY")
        self.matatu.sacco_subscriptions.add(due)
        self.assertTrue(self.call(self.conductor, "GetVehicleDues", vehicle=str(self.matatu.pk))["result"][0]["due"])
        details = {"vehicle": str(self.matatu.pk), "sacco_subscription": str(due.pk), "mobile_money_phone_number": "0711000001"}
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "D1"}, "SAFARICOM")) as push, \
                mock.patch("transport.utils.collection_accounts.schedule_entity_collection_account"):
            res = self.call(self.owner, "CreateSaccoSubscriptionPayment", sacco_subscription_payment_details=details)
            self.assertNotEqual(res["response_code"], 0)  # no sacco wallet: refused, never the WaziPOS account
            push.assert_not_called()
            self._wallet("BUSINESS", "W-SACCO", holder=self.owner, entity=self.sacco)
            res = self.call(self.owner, "CreateSaccoSubscriptionPayment", sacco_subscription_payment_details=details)
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual((push.call_args.args[0], push.call_args.args[2]), ("W-SACCO", 50))
        from transport.utils.follow_up import follow_dues

        with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "SUCCESS"}):
            self.assertEqual(follow_dues(), 1)
        self.assertEqual(models.SaccoSubscriptionPayment.objects.get().status, "SETTLED")

    def test_ussd_due_prompts_the_owner_dialling(self):
        due = models.SaccoSubscription.objects.create(entity=self.sacco, owner=self.owner, title="Daily fee", repayment_amount=50, schedule="DAILY")
        with mock.patch.object(post_save, "send", return_value=[]):
            self._wallet("BUSINESS", "W-SACCO", holder=self.owner, entity=self.sacco)
        from ussd.ussd_utils.ussd_utils import finalize_subscription_payment, retrieve_user_vehicles_by_phone

        PaymentMethods.objects.create(title="JAMBOPAY WALLET", description="x", owner=self.owner, entity=self.sacco)
        n = [v.pk for v in retrieve_user_vehicles_by_phone("254711000001")].index(self.matatu.pk) + 1
        self.matatu.sacco_subscriptions.add(due)
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "D1"}, "SAFARICOM")) as push:
            out = finalize_subscription_payment(["7", str(n), "4", "1", "2", "1"], "254711000001")
        self.assertIn("END Enter your M-Pesa PIN", out)
        self.assertEqual(push.call_args.args[3], "254711000001")

    def test_ussd_offers_the_trips_fare_and_the_paybill(self):
        self.start()
        self.assertIn("Nairobi CBD - Rongai KES 100", self.ussd("254711000003", "1*KDA123A"))
        with mock.patch("transport.utils.fare_payments.config", return_value="400222"):
            text = self.ussd("254711000003", "1*KDA123A*1*2")
        for part in ("KES 200", "400222", "W-MATATU"):
            self.assertIn(part, text)

    def test_saved_routes_still_work(self):
        route = models.OperationRoutes.objects.create(entity=self.sacco, owner=self.owner, title="Route 111")
        self.assertEqual(self.start(origin="", destination="", fare="", route=str(route.pk))["trip"]["route_title"], route.title)

    def test_rider_sees_the_sacco_due(self):
        due = models.SaccoSubscription.objects.create(entity=self.sacco, owner=self.owner, title="Daily fee", repayment_amount=50, schedule="DAILY")
        self.bike.sacco_subscriptions.add(due)
        res = self.call(self.rider, "GetMyBodaDues")
        self.assertEqual(res["response_code"], 0, res)
        self.assertIn("DAILY FEE", str(res))

    # -- USSD
    def test_ussd_menu(self):
        menu = self.ussd("254711000003")
        self.assertIn("3. Pay Boda/Tuktuk Fare", menu)
        self.assertIn("1.", menu)
        self.assertIn("KMFA123A", self.ussd("254711000003", "3*KMFA123A"))

    # -- vendors recruiting riders and any other verified user
    def test_vendor_recruits_assigns_and_owes_a_boda_rider(self):
        from logistics.models import DeliveryAgent
        from logistics.utils import recruit
        from logistics.utils.deliveries import allocatable_agents
        from payments.utils.delivery_pay import board

        with mock.patch("core.notify.later"):
            for person in (self.rider, self.passenger):
                if person is self.passenger:
                    with mock.patch.object(post_save, "send", return_value=[]):
                        self._wallet("PERSONAL", "W-PAT", holder=person)
                found = recruit.pool(self.shop, {"phone": person.phone})["riders"]
                self.assertEqual([r["user"] for r in found], [str(person.pk)])
                invitation = recruit.invite(self.shop, self.vendor_owner, {"user": str(person.pk), "mode": "MOTORBIKE"})
                recruit.respond(person, {"invitation": str(invitation.pk), "accept": True})
        team = DeliveryAgent.objects.filter(entity=self.shop, is_active=True)
        self.assertEqual(set(team.values_list("user_id", flat=True)), {self.rider.pk, self.passenger.pk})

        here = Point(36.8, -1.3, srid=4326)
        leg = SimpleNamespace(distance_km=Decimal("3"), origin_point=here, quoted_cost=None,
                              shipment=SimpleNamespace(entity=self.shop, chargeable_weight_kg=Decimal("2"), origin_point=here, cargo_value=Decimal("500")))
        ready = {r["agent"].user_id for r in allocatable_agents(leg) if r["ok"]}
        self.assertEqual(ready, {self.rider.pk, self.passenger.pk})

        OrderPayouts.objects.create(payee_kind=OrderPayouts.PayeeKind.DELIVERY_PERSON, order_kind="retailer", order_id="1", order_reference="O1",
                                    seller=self.shop, payee_user=self.rider, gross_amount=150, amount=150, status=OrderPayouts.Status.SELLER_PAYS,
                                    due_at=timezone.now())
        owed = board(self.shop)
        self.assertEqual(Decimal(owed["owed_total"]), Decimal("150"))
        self.assertTrue(owed["payees"][0]["wallet_ready"])


class ShelvedCreditTests(TestCase):
    def setUp(self):
        from credit.models import Facilities, LenderProfiles

        with mock.patch.object(post_save, "send", return_value=[]), mock.patch.object(pre_save, "send", return_value=[]):
            self.user = Users(phone="254711000009", email="b@example.com", first_name="Bo", last_name="Rrower", is_active=True)
            Users.save(self.user)
            self.bank = Entities(title="Bank", entity_type="Bank", entity_code="BNK01", owner=self.user, is_active=True)
            self.bank.save_base()
            PayoutAccounts(entity=self.bank, owner=self.user, account_type="WALLET", account_name="Bank", account_number="W-BANK", is_active="true").save_base()
            lender = self.lender = LenderProfiles.objects.create(entity=self.bank, status="ACTIVE", display_name="Bank", licence_number="1", float_balance=5000)
            self.loan = Facilities.objects.create(
                reference="L1", lender=lender, segment="RETAIL", borrower_user=self.user, seller=self.bank, order_kind="retailer", order_id="1",
                principal=1000, interest=30, admin_fee=50, excise=10, total_due=1090, tenor_days=14, disbursed_at=timezone.now(), due_date=date.today())
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def call(self, action, **data):
        return self.api.post(CREDIT, {"action": action, **data}, format="json").json()

    def test_no_new_loans(self):
        for action in ("Offers", "RequestConsent", "Borrow", "SaveLender", "TopUpFloat", "DecideLender"):
            res = self.call(action)
            self.assertIn("Unknown action", str(res), action)

    def test_an_existing_loan_can_be_repaid(self):
        self.assertEqual(len(self.call("MyLoans")["facilities"]), 1)
        with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "R1"}, "SAFARICOM")) as push:
            res = self.call("Repay", facility_id=str(self.loan.pk))
        self.assertEqual(res["response_code"], 0, res)
        self.assertEqual((push.call_args.args[0], push.call_args.args[2]), ("W-BANK", 1090))

    def test_a_lender_can_take_unused_money_back(self):
        Users.objects.filter(pk=self.user.pk).update(entity=self.bank)
        self.user = Users.objects.get(pk=self.user.pk)
        self.user.is_superuser = True
        self.api.force_authenticate(self.user)
        with mock.patch("payments.utils.order_payouts.run_payouts"):
            res = self.call("WithdrawFloat", amount=2000)
        self.assertEqual(res["response_code"], 0, res)
        self.lender.refresh_from_db()
        self.assertEqual(self.lender.float_balance, 3000)
