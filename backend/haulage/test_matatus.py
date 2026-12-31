# haulage/test_matatus.py: pytest haulage/test_matatus.py
# A matatu owner signs up alone, runs trips with their own crew, joins a sacco, and pays tokens per trip.

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from authentication.models import Entities, Users
from billing.models import TokenLedger
from haulage.models import HaulCrew, HaulOwner, SaccoRequest
from haulage.tests import ask, decide_owner, no, ok, outside, person, picture, ticketing, wazipos  # noqa: F401
from jobtokens import services as tokens
from payments.models import JambopayAccounts, OrderPayouts, PaymentMethods
from transport.models import SaccoPersonnel, TicketPayment, Trip, TripTokenSettings, Vehicles
from transport.utils import collection_accounts, trip_tokens
from transport.utils.fares import charge_fare, fare_destination

pytestmark = pytest.mark.django_db
ENOUGH = Decimal("500")


@pytest.fixture(autouse=True)
def bank(monkeypatch, wazipos, django_capture_on_commit_callbacks):  # noqa: F811
    """JamboPay, faked. The default entity has a collection wallet: no fare may ever reach it."""
    n = iter(range(1, 999))
    monkeypatch.setattr("payments.utils.user_wallets.ensure_profile", lambda u: (u.phone, None, []))
    monkeypatch.setattr("payments.utils.user_wallets.open_account", lambda *a, **k: f"MAT{next(n)}")
    boss = person("System", is_superuser=True, is_staff=True)
    Entities.objects.filter(pk=wazipos.pk).update(owner=boss)
    JambopayAccounts.objects.create(kind="BUSINESS", entity=wazipos, holder=boss, status="ACTIVE", currency="KES", account_name="WAZIPOS", account_number="WAZIPOS-1")
    for title in ("CASH", "MOBILE MONEY", "LIPA NA MPESA"):
        PaymentMethods.objects.create(title=title, description="x", owner=boss, entity=wazipos)
    pushed = []
    monkeypatch.setattr("payments.utils.system_till.push_to_account", lambda to, *a, **k: pushed.append(to) or ([], {"ref": "R1"}, "SAFARICOM"))
    return pushed


@pytest.fixture
def commit(django_capture_on_commit_callbacks):
    return lambda: django_capture_on_commit_callbacks(execute=True)


def matatu(user, plate="KDA 123A", **over):
    data = {"registration": plate, "vehicle_type": "Matatu", "vehicle_make": "Toyota", "vehicle_model": "Hiace", "seats": 14, "licensed_operator": "Super Metro",
            "logbook_name": "NCBA BANK KENYA PLC", "logbook": picture(), "photo": picture(), **over}
    return ask(user, "SaveVehicle", multipart=True, **{k: v for k, v in data.items() if v is not None})


@pytest.fixture
def admin():
    return person("Admin", is_staff=True)


def approved(admin, commit, plate="KDA 123A", **over):  # noqa: F811
    u = person()
    ok(matatu(u, plate, **over))
    ok(ask(u, "Submit"))
    with commit():
        decide_owner(admin, u)
    return u, Vehicles.objects.get(registration=plate.replace(" ", ""))


def start(user, vehicle, **over):
    return ticketing(user, "CreateTrip", trip_details={"vehicle": str(vehicle.pk), "origin": "CBD", "destination": "Rongai", "fare": "100", **over})


def crew(owner, vehicle, role="CONDUCTOR"):
    u = person("Connie")
    ok(ask(owner, "AddCrew", vehicle=str(vehicle.pk), phone=u.phone, role=role))
    return u


def sacco(title="ROYAL SWIFT", activities=("MATATU",)):
    from saccos.activities import save

    boss = person("Boss")
    e = Entities.objects.create(title=title, entity_type="Sacco", owner=boss)
    Users.objects.filter(pk=boss.pk).update(entity=e)
    boss.refresh_from_db()
    save(e, list(activities))
    return e, boss


def tokens_on(**over):
    s = TripTokenSettings.load()
    for k, v in {"is_on": True, "small": 5, "medium": 10, "large": 15, "free_tokens": 0, **over}.items():
        setattr(s, k, v)
    s.save()


# ---------------------------------------------------------------- signing up

def test_an_owner_signs_up_alone(outside, wazipos, admin, commit):  # noqa: F811
    u = person(entity=wazipos)
    out = ok(matatu(u))
    row = out["vehicles"][0]
    # No sacco, no business, and no question about where they park.
    assert out["can_submit"] and row["seats"] == 14 and row["licensed_operator"] == "Super Metro" and row["logbook_name"] == "NCBA BANK KENYA PLC"
    with commit():
        ok(ask(u, "Submit"))
    v = Vehicles.objects.get()
    assert v.entity == wazipos and v.owner == u and not SaccoPersonnel.objects.exists()
    assert outside == [] and not JambopayAccounts.objects.filter(kind="VEHICLE").exists()  # no wallet before approval
    seen = ok(ask(admin, "Owners", door="admin"), "data")["results"][0]["vehicles"][0]
    assert seen["licensed_operator"] == "Super Metro" and seen["seats"] == 14 and seen["logbook"]
    with commit():
        decide_owner(admin, u)
    w = JambopayAccounts.objects.get(kind="VEHICLE")
    assert (w.holder, w.vehicle, w.status) == (u, v, "ACTIVE")
    assert ok(ask(u, "GetMyHaulage"))["vehicles"][0]["takes_payments"]


@pytest.mark.parametrize("change, words", [
    ({"seats": "0"}, "seats"), ({"seats": None}, "seats"), ({"licensed_operator": ""}, "licensed under"), ({"vehicle_type": "Bodaboda"}, "what kind"),
    ({"vehicle_make": ""}, "make"), ({"logbook": None}, "logbook"), ({"logbook_name": ""}, "logbook"),
])
def test_what_a_matatu_needs(change, words):
    no(matatu(person(), **change), words)
    assert not Vehicles.objects.exists()


def test_no_payment_ever_reaches_wazipos(admin, commit, bank, monkeypatch):
    u = person()
    ok(matatu(u))
    v = Vehicles.objects.get()
    refused = lambda: charge_fare(Vehicles.objects.get(), 100, "254711000000", "X1")[0]  # noqa: E731
    assert fare_destination(v) == (None, None) and refused()
    no(ticketing(u, "OpenVehicleCollectionAccount", vehicle=str(v.pk)), "approve")
    ok(ask(u, "Submit"))
    monkeypatch.setattr("payments.utils.collection.collect_all_on", lambda: True)  # even in the old mode
    assert refused() and bank == []
    with commit():
        decide_owner(admin, u)
    v = Vehicles.objects.get()
    number = JambopayAccounts.objects.get(kind="VEHICLE").account_number
    assert not refused() and bank == [number]
    JambopayAccounts.objects.filter(kind="VEHICLE").update(status="FAILED")
    assert fare_destination(Vehicles.objects.get()) == (None, None) and refused() and bank == [number]
    assert collection_accounts.entity_collection_account(v.entity) is None


def test_strangers_in_the_same_default_entity_see_nothing(admin, commit, wazipos):  # noqa: F811
    u, v = approved(admin, commit)
    other, theirs = approved(admin, commit, plate="KDB 456B")
    shopper = person(entity=wazipos)
    for who in (other, shopper):
        assert start(who, v)["response_code"] == 1
        for action in ("GetVehicleTakings", "CollectFare", "GetVehicleDues", "OpenVehicleCollectionAccount"):
            assert ticketing(who, action, vehicle=str(v.pk), method="CASH", amount="10")["response_code"] == 1, action
        no(ask(who, "AddCrew", vehicle=str(v.pk), phone=who.phone, role="DRIVER"), "not found")
    trip = ok(start(u, v), "trip")
    assert ticketing(other, "UpdateTrip", trip_details={"trip_id": trip["id"], "fare": "1", "vehicle": str(theirs.pk)})["response_code"] == 1
    assert ticketing(other, "UpdateTrip", vehicle=str(theirs.pk), trip_details={"trip_id": trip["id"], "is_active": "false"})["response_code"] == 1
    assert Trip.objects.get().is_active == "true"
    assert [x["registration"] for x in ticketing(other, "GetCrewDesk")["result"]["vehicles"]] == ["KDB456B"]
    assert ticketing(shopper, "GetCrewDesk")["result"]["vehicles"] == []


def test_the_owners_own_crew_run_it(admin, commit):
    u, v = approved(admin, commit)
    no(ask(u, "AddCrew", vehicle=str(v.pk), phone="0799999999", role="DRIVER"), "no wazipos account")
    c = crew(u, v)
    desk = ticketing(c, "GetCrewDesk")["result"]
    assert desk["entity"] is None and desk["vehicles"][0]["my_roles"] == ["conductor"] and desk["vehicles"][0]["run_by"] == "Super Metro"
    ok(start(c, v), "trip")
    ok(ticketing(c, "CollectFare", vehicle=str(v.pk), method="CASH", passengers=3), "result")
    got = ok(ticketing(u, "GetVehicleTakings", vehicle=str(v.pk)), "result")
    assert got["totals"]["cash"] == "300.00" and got["vehicle"]["sacco"] == "Super Metro" and got["pay"]["pays"] == "VEHICLE"
    assert ok(ticketing(c, "GetVehicleDues", vehicle=str(v.pk)), "result") == []
    look = ok(ticketing(person(), "FareLookup", code="KDA123A"), "fare")
    assert look["vehicle"]["sacco"] == "Super Metro" and look["takes_payments"]
    ok(ask(c, "LeaveCrew", vehicle=str(v.pk)))
    assert ticketing(c, "CollectFare", vehicle=str(v.pk), method="CASH")["response_code"] == 1


def test_paybill_money_is_recorded_for_the_matatu(admin, commit):
    from transport.utils.fare_payments import capture_paybill_payment

    u, v = approved(admin, commit)
    number = JambopayAccounts.objects.get(kind="VEHICLE").account_number
    capture_paybill_payment({"TransID": "SLK1", "TransAmount": "100", "BillRefNumber": number, "MSISDN": "254711000000"})
    p = TicketPayment.objects.get()
    assert p.vehicle == v and p.collection_account.account_number == number and p.owner == u


def test_a_changed_matatu_keeps_its_wallet_while_checked(admin, commit):
    u, v = approved(admin, commit)
    ok(ask(u, "SaveVehicle", multipart=True, vehicle=str(v.pk), licensed_operator="Lopha"))
    v = Vehicles.objects.get()
    assert v.haul.status == "PENDING" and fare_destination(v)[0]
    ok(ask(admin, "DecideVehicle", door="admin", vehicle=str(v.pk), approve=False, reason="Send the new licence"), "data")
    assert fare_destination(Vehicles.objects.get()) == (None, None)
    no(ask(u, "SaveVehicle", multipart=True, vehicle=str(v.pk), vehicle_type="Lorry", tonnage="7"), "goods vehicle")


def test_wallets_jambopay_refused_are_tried_again(admin, commit, monkeypatch):
    from payments.utils.user_wallets import WalletError

    def down(*a, **k):
        raise WalletError("JamboPay is down")

    with monkeypatch.context() as m:
        m.setattr("payments.utils.user_wallets.open_account", down)
        u, v = approved(admin, commit)
    assert fare_destination(v) == (None, None)
    type(v.haul).objects.update(decided_at=timezone.now() - timedelta(minutes=6))
    assert collection_accounts.sweep_freelance() == 1 and fare_destination(Vehicles.objects.get())[0]


def test_matatus_stay_when_the_owner_opens_a_shop(admin, commit, wazipos):  # noqa: F811
    u, v = approved(admin, commit)
    shop = Entities.objects.create(title="SHOP", entity_type="GeneralRetailer", owner=u)
    Users.objects.filter(pk=u.pk).update(entity=shop)
    ok(ask(u, "UseMyBusiness"))
    ok(matatu(u, "KDC 777C"))
    assert set(Vehicles.objects.values_list("entity", flat=True)) == {wazipos.pk}
    ok(start(u, v), "trip")  # signed in to the shop, still their matatu


# ---------------------------------------------------------------- joining a sacco

def test_joining_a_sacco_needs_its_admin_and_keeps_the_history(admin, commit, wazipos):  # noqa: F811
    e, boss = sacco()
    boda, _ = sacco("ROYAL RIDERS", ("BODABODA",))
    other, other_boss = sacco("ROYAL OTHERS")
    u = person()
    assert {r["title"] for r in ask(u, "FindSaccos", q="royal")["saccos"]} == {"ROYAL SWIFT", "ROYAL OTHERS"}
    ok(matatu(u, sacco=str(e.pk)))  # chosen at sign-up
    assert ticketing(boss, "GetJoinRequests")["result"]["requests"] == []  # WaziPOS first
    ok(ask(u, "Submit"))
    with commit():
        decide_owner(admin, u)
    v = Vehicles.objects.get()
    c = crew(u, v)
    ok(start(c, v), "trip")
    ok(ticketing(c, "CollectFare", vehicle=str(v.pk), method="CASH"), "result")
    no(ask(u, "AskToJoin", vehicle=str(v.pk), sacco=str(boda.pk)), "doesn't take matatus")
    no(ask(u, "AskToJoin", vehicle=str(v.pk), sacco=str(other.pk)), "hasn't answered")

    req = ticketing(boss, "GetJoinRequests")["result"]["requests"][0]
    assert req["vehicle"]["logbook"] and req["crew"][0]["role"] == "CONDUCTOR"
    assert ticketing(other_boss, "DecideJoinRequest", request=req["id"], accept=True)["response_code"] == 1
    assert ticketing(u, "DecideJoinRequest", request=req["id"], accept=True)["response_code"] == 1
    assert Vehicles.objects.get().entity == wazipos and ticketing(boss, "GetVehicleTakings", vehicle=str(v.pk)).get("response_code") != 0
    number = JambopayAccounts.objects.get(kind="VEHICLE").account_number
    out = ok(ticketing(boss, "DecideJoinRequest", request=req["id"], accept=True), "result")
    assert out["accepted"] and out["requests"] == [] and out["without_a_place"] == []

    v = Vehicles.objects.get()
    assert v.entity == e and v.administrator.user == u and v.conductor.user == c
    assert fare_destination(v)[0] == number and collection_accounts.holder_of(v) == u
    ok(ticketing(c, "CollectFare", vehicle=str(v.pk), method="CASH"), "result")
    # The sacco sees the fares from now on; the owner sees both.
    assert ok(ticketing(boss, "GetSaccoTakings"), "result")["totals"]["total"] == "100.00"
    assert ok(ticketing(u, "GetVehicleTakings", vehicle=str(v.pk)), "result")["totals"]["total"] == "200.00"
    mine = ok(ask(u, "GetMyHaulage"))["vehicles"][0]
    assert mine["sacco"]["title"] == "ROYAL SWIFT" and mine["takes_payments"]
    no(ask(u, "SetVehicleActive", vehicle=str(v.pk), on=False), "ask its admins")
    no(ask(u, "AskToJoin", vehicle=str(v.pk), sacco=str(other.pk)), "ask its admins")


def test_the_sacco_does_not_see_money_from_before(admin, commit):
    e, boss = sacco()
    u, v = approved(admin, commit, sacco=str(e.pk))
    ok(start(u, v), "trip")
    ok(ticketing(u, "CollectFare", vehicle=str(v.pk), method="CASH"), "result")
    req = ticketing(boss, "GetJoinRequests")["result"]["requests"][0]
    ok(ticketing(boss, "DecideJoinRequest", request=req["id"], accept=True), "result")
    seen = ok(ticketing(boss, "GetVehicleTakings", vehicle=str(v.pk)), "result")
    assert seen["totals"]["total"] == "0.00" and seen["payments"] == [] and seen["trip"]["total"] == "0.00"


def test_a_sacco_can_say_no_and_the_matatu_keeps_running(admin, commit, wazipos):  # noqa: F811
    e, boss = sacco()
    u, v = approved(admin, commit)
    ok(ask(u, "AskToJoin", vehicle=str(v.pk), sacco=str(e.pk)))
    req = ticketing(boss, "GetJoinRequests")["result"]["requests"][0]
    no(ticketing(boss, "DecideJoinRequest", request=req["id"], accept=False), "why")
    ok(ticketing(boss, "DecideJoinRequest", request=req["id"], accept=False, reason="Our route is full"), "result")
    assert ok(ask(u, "GetMyHaulage"))["vehicles"][0]["sacco_request"]["reason"] == "Our route is full"
    assert Vehicles.objects.get().entity == wazipos and SaccoRequest.objects.get().status == "DECLINED"
    ok(start(u, v), "trip")
    ok(ask(u, "AskToJoin", vehicle=str(v.pk), sacco=str(e.pk)))
    ok(ask(u, "CancelJoin", vehicle=str(v.pk)))
    assert ticketing(boss, "GetJoinRequests")["result"]["requests"] == []


# ---------------------------------------------------------------- tokens

def test_each_trip_takes_the_owners_tokens(admin, commit, wazipos):  # noqa: F811
    u, v = approved(admin, commit)
    c = crew(u, v)
    ok(start(c, v), "trip")  # off: free
    assert ticketing(c, "GetCrewDesk")["result"]["vehicles"][0]["tokens"] is None
    tokens_on()
    first = Trip.objects.get(is_active="true")
    no(start(c, v), "too few")
    assert Trip.objects.get(is_active="true") == first  # the trip under way goes on
    desk = ticketing(c, "GetCrewDesk")["result"]["vehicles"][0]["tokens"]
    assert not desk["enough"] and not desk["is_mine"] and desk["mine"]["balance"] == "0"
    tokens.adjust(admin, u, 12, "test")
    ok(start(c, v), "trip")
    assert tokens.plain(tokens.balance(u)) == "7" and tokens.balance(c) == 0
    ok(start(c, v), "trip")
    no(start(c, v), "too few")
    tokens.adjust(admin, c, 5, "test")
    ok(start(c, v, tokens_from="ME"), "trip")
    assert tokens.balance(c) == 0 and tokens.plain(tokens.balance(u)) == "2"
    assert ticketing(u, "GetCrewDesk")["result"]["vehicles"][0]["tokens"]["mine"]["balance"] == "2"


@pytest.mark.parametrize("seats, cost", [(14, 5), (15, 10), (33, 10), (34, 15)])
def test_a_trip_costs_by_size(admin, commit, seats, cost):
    _u, v = approved(admin, commit, seats=seats)
    assert trip_tokens.price(v) == 0
    tokens_on()
    assert trip_tokens.price(v) == cost


def test_free_tokens_once_per_matatu(admin, commit):
    u, v = approved(admin, commit)
    tokens_on(free_tokens=20)
    ok(start(u, v), "trip")
    ok(start(u, v), "trip")
    assert tokens.plain(tokens.balance(u)) == "10"


def test_a_trip_started_by_mistake_gives_the_tokens_back(admin, commit):
    u, v = approved(admin, commit)
    tokens_on()
    tokens.adjust(admin, u, 10, "test")
    trip = ok(start(u, v), "trip")
    cancel = lambda t: ticketing(u, "UpdateTrip", trip_details={"trip_id": t["id"], "cancel": True})  # noqa: E731
    ok(cancel(trip), "trip")
    assert tokens.plain(tokens.balance(u)) == "10" and Trip.objects.get().cancelled_at
    no(cancel(trip), "ended")
    no(ticketing(u, "UpdateTrip", trip_details={"trip_id": trip["id"], "is_active": "true"}), "start a new one")
    trip = ok(start(u, v), "trip")
    ok(ticketing(u, "CollectFare", vehicle=str(v.pk), method="CASH"), "result")
    no(cancel(trip), "already has a fare")
    no(ticketing(u, "UpdateTrip", trip_details={"trip_id": trip["id"], "origin": "Rongai", "destination": "CBD"}), "start a new trip")
    ok(ticketing(u, "UpdateTrip", trip_details={"trip_id": trip["id"], "fare": "80"}), "trip")
    trip = ok(start(u, v), "trip")
    Trip.objects.filter(pk=trip["id"]).update(created=timezone.now() - timedelta(minutes=16))
    no(cancel(trip), "first 15 minutes")


def test_never_both_charges(admin, commit, wazipos):  # noqa: F811
    """The per-fare charge: never on a freelance matatu; on a sacco's until tokens per trip are switched on; bodas as before."""
    e, boss = sacco()
    u, v = approved(admin, commit)
    row = SaccoPersonnel.objects.create(entity=e, user=boss, owner=boss, personnel_type="ADMINISTRATOR", hire_date=timezone.localdate(), retire_date=timezone.localdate())
    bus = Vehicles.objects.create(entity=e, owner=boss, administrator=row, registration="KBB001B", vehicle_type="Matatu", seats=14)
    boda = Vehicles.objects.create(entity=e, owner=boss, administrator=row, registration="KMFA001B", vehicle_type="Bodaboda", seats=1)
    cash = PaymentMethods.objects.get(title="CASH")

    def fare(vehicle, ref):
        with commit():
            TicketPayment.objects.create(vehicle=vehicle, entity=vehicle.entity, amount=100, status="SUCCESS", reference_number=ref, payment_method=cash, owner=boss)
        return TokenLedger.objects.filter(meter="TRANSPORT_TICKET").count()

    assert fare(v, "A") == 0 and fare(bus, "B") == 1
    tokens_on()
    assert fare(v, "C") == 1 and fare(bus, "D") == 1 and fare(boda, "E") == 2
    # A sacco's matatu: the wallet holder pays for the trip.
    tokens.adjust(admin, boss, 5, "test")
    ok(start(boss, bus), "trip")
    assert tokens.balance(boss) == 0


def test_only_wazipos_sets_the_tokens(admin):
    u = person()
    assert ticketing(u, "SaveTripTokenSettings", is_on=True)["response_code"] == 1 and not trip_tokens.is_on()
    no(ticketing(admin, "SaveTripTokenSettings", small="0"), "whole number")
    assert ok(ticketing(admin, "SaveTripTokenSettings", is_on=True, small=6), "result")["small"] == 6 and trip_tokens.is_on()
