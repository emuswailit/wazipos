# rides/tests.py: pytest rides (JamboPay, Google and pushes are all faked).

import datetime
from decimal import Decimal
from unittest import mock

import pytest
from django.contrib.gis.geos import Point
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.models import Entities, Users
from payments.models import JambopayAccounts, UserWalletTransactions
from rides.models import Ride, RideOffer, RidePayment, RidePoint, RideReport, Rider, RideSettings, RouteView, ServiceArea
from rides.services import fares, matching, payments, privacy, riders
from transport.models import SaccoPersonnel, Vehicles

pytestmark = pytest.mark.django_db

HERE = {"latitude": -1.2864, "longitude": 36.8172, "name": "Kencom"}
THERE = {"latitude": -1.3000, "longitude": 36.7800, "name": "Prestige Plaza"}
_n = iter(range(100, 999))


@pytest.fixture(autouse=True)
def quiet(settings, monkeypatch):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.CELERY_TASK_ALWAYS_EAGER = False
    cache.clear()
    monkeypatch.setattr("rides.services.maps.server_key", lambda: "")
    monkeypatch.setattr("rides.services.matching._later", lambda *a: None)
    monkeypatch.setattr("rides.services.common._push", lambda *a: None)
    monkeypatch.setattr("payments.utils.collection.collect_all_on", lambda: False)
    yield


def person(first="Asha", **extra):
    n = next(_n)
    u = Users.objects.create(first_name=first, last_name="Test", email=f"u{n}@example.com", phone=f"254700000{n}", is_active=True, **extra)
    u.phone_verified_at = timezone.now()
    u.iprs_verified = "true"
    u.save()
    return u


def sacco(owner, demo=False):
    return Entities.objects.create(title=f"Boda Sacco {next(_n)}", owner=owner, entity_type="TransportSacco", is_demo=demo)


def boda_rider(entity, lat=-1.2870, lng=36.8180, online=True, wallet=True, papers=True, approved=True, first="Juma"):
    u = person(first)
    p = SaccoPersonnel.objects.create(entity=entity, user=u, owner=u, personnel_type="BODABODA", is_active="true", hire_date=timezone.localdate(), retire_date=timezone.localdate() + datetime.timedelta(days=900))
    Vehicles.objects.create(entity=entity, owner=entity.owner, vehicle_type="Bodaboda", registration=f"KMF{next(_n)}A", seats=1, driver=p)
    if wallet:
        JambopayAccounts.objects.create(kind="PERSONAL", holder=u, status="ACTIVE", account_number=f"10{next(_n)}555")
    r = Rider.objects.create(user=u, status="APPROVED" if approved else "PENDING")
    if papers:
        soon = timezone.localdate() + datetime.timedelta(days=90)
        r.licence_number, r.licence_expiry, r.insurance_expiry = "DL1", soon, soon
        r.licence_photo.name = r.insurance_photo.name = r.photo.name = "rides/riders/x.jpg"
        r.save()
    if online:
        Rider.objects.filter(pk=r.pk).update(online=True, last_point=Point(lng, lat, srid=4326), last_seen_at=timezone.now())
    return Rider.objects.get(pk=r.pk)


def ask(user, door, action, **data):
    c = APIClient()
    c.force_authenticate(user)
    res = c.post(f"/api/v1/rides/{door}", {"action": action, **data}, format="json")
    return res.json()


def ok(body):
    assert body["response_code"] == 0, body
    return body["data"]


def no(body, code=None):
    assert body["response_code"] == 1, body
    if code:
        assert body["code"] == code, body
    return body["response_message"]


@pytest.fixture
def world():
    s = RideSettings.load()
    s.enabled = True
    s.save()
    boss = person("Boss")
    entity = sacco(boss)
    near = boda_rider(entity)
    return {"passenger": person("Asha"), "entity": entity, "near": near, "admin": person("Admin", is_staff=True)}


def hail(user, method="CASH", a=HERE, b=THERE):
    q = ok(ask(user, "passenger", "Quote", pickup=a, destination=b))
    return ok(ask(user, "passenger", "RequestRide", quote=q["quote"], method=method))


def accept(rider):
    offer = ok(ask(rider.user, "rider", "Home"))["offer"]
    assert offer, "no offer"
    return ok(ask(rider.user, "rider", "AnswerOffer", offer=offer["id"], accept=True))


def to_end(world, method="CASH"):
    p, r = world["passenger"], world["near"]
    ride = hail(p, method)
    accept(r)
    ok(ask(r.user, "rider", "Arrived", ride=ride["id"]))
    code = ok(ask(p, "passenger", "GetRide", ride=ride["id"]))["start_code"]
    ok(ask(r.user, "rider", "StartRide", ride=ride["id"], code=code))
    ok(ask(r.user, "rider", "EndRide", ride=ride["id"], confirm=True))
    return Ride.objects.get(pk=ride["id"])


# ---------------------------------------------------------------- fares

def test_fare_is_base_plus_km_with_a_minimum():
    rates = {"base": "50", "per_km": "18", "minimum": "100"}
    assert fares.price(1, rates) == Decimal("100")
    assert fares.price(10, rates) == Decimal("230")
    assert fares.price("10.01", rates) == Decimal("231")  # rounded up to a whole shilling


def test_quote_cannot_be_changed_or_borrowed(world):
    q = ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))
    assert q["is_estimate"] is True and Decimal(q["fare"]) > 50
    no(ask(world["passenger"], "passenger", "RequestRide", quote=q["quote"][:-3] + "abc", method="CASH"), "QUOTE_EXPIRED")
    no(ask(person(), "passenger", "RequestRide", quote=q["quote"], method="CASH"), "QUOTE_EXPIRED")
    assert Ride.objects.count() == 0


def test_google_distance_is_used_when_there_is_a_key(world, monkeypatch):
    monkeypatch.setattr("rides.services.maps.server_key", lambda: "k")
    res = mock.Mock(status_code=200)
    res.json.return_value = {"routes": [{"distanceMeters": 6100, "duration": "840s", "polyline": {"encodedPolyline": "abc"}}]}
    with mock.patch("rides.services.maps.requests.post", return_value=res) as post:
        q = ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))
        ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))
    assert (q["km"], q["minutes"], q["is_estimate"], q["fare"]) == (6.1, 14, False, "160")
    assert post.call_count == 1  # the second came from the cache
    assert post.call_args.kwargs["json"]["travelMode"] == "DRIVE"


def test_google_down_falls_back_to_an_estimate(world, monkeypatch):
    monkeypatch.setattr("rides.services.maps.server_key", lambda: "k")
    with mock.patch("rides.services.maps.requests.post", side_effect=OSError):
        assert ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))["is_estimate"] is True


def test_service_areas_limit_the_pickup(world):
    ServiceArea.objects.create(name="Kisumu", centre=Point(34.76, -0.09, srid=4326), radius_km=5)
    no(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE), "OUT_OF_AREA")


# ---------------------------------------------------------------- the switch

def test_switched_off_only_admins_can_hail(world):
    RideSettings.objects.update(enabled=False)
    q = ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))
    no(ask(world["passenger"], "passenger", "RequestRide", quote=q["quote"], method="CASH"), "OFF")
    assert ok(ask(world["passenger"], "passenger", "Config"))["open"] is False
    assert ok(ask(world["admin"], "passenger", "Config"))["testing"] is True
    hail(world["admin"])


def test_nobody_signed_out_gets_in():
    for door in ("passenger", "rider", "papers", "admin"):
        assert APIClient().post(f"/api/v1/rides/{door}", {"action": "Config"}, format="json").status_code in (401, 403)


# ---------------------------------------------------------------- matching

def test_nearest_rider_is_asked_first_then_the_next(world):
    far = boda_rider(world["entity"], lat=-1.2950, lng=36.8250)
    ride = hail(world["passenger"])
    offers = list(RideOffer.objects.filter(ride_id=ride["id"]))
    assert [o.rider_id for o in offers] == [world["near"].pk]
    assert ok(ask(far.user, "rider", "Home"))["offer"] is None
    ok(ask(world["near"].user, "rider", "AnswerOffer", offer=str(offers[0].id), accept=False))
    assert ok(ask(far.user, "rider", "Home"))["offer"]["ride"] == ride["id"]
    assert ok(ask(world["near"].user, "rider", "Home"))["offer"] is None


def test_no_answer_moves_on_and_a_late_yes_is_refused(world):
    far = boda_rider(world["entity"], lat=-1.2950, lng=36.8250)
    ride = hail(world["passenger"])
    first = RideOffer.objects.get()
    RideOffer.objects.update(expires_at=timezone.now() - datetime.timedelta(seconds=1))
    no(ask(world["near"].user, "rider", "AnswerOffer", offer=str(first.id), accept=True), "GONE")
    ok(ask(world["passenger"], "passenger", "GetRide", ride=ride["id"]))  # the passenger's app moves it on
    first.refresh_from_db()
    assert first.status == "EXPIRED"
    assert RideOffer.objects.get(status="OFFERED").rider_id == far.pk


def test_search_closes_when_nobody_takes_it(world):
    world["near"].__class__.objects.update(online=False)
    ride = hail(world["passenger"])
    assert ride["status"] == "SEARCHING"
    Ride.objects.update(search_started_at=timezone.now() - datetime.timedelta(seconds=200))
    matching.sweep()
    assert Ride.objects.get().status == "NO_RIDER"
    hail(world["passenger"])  # free to try again


def test_search_widens_with_time(world):
    Rider.objects.update(last_point=Point(36.8172, -1.2404, srid=4326))  # about 6.6 km by road
    ride = hail(world["passenger"])
    assert not RideOffer.objects.exists()
    Ride.objects.update(search_started_at=timezone.now() - datetime.timedelta(seconds=110))
    matching.advance(ride["id"])
    assert RideOffer.objects.count() == 1


@pytest.mark.parametrize("change", [
    lambda w: Rider.objects.update(status="SUSPENDED"),
    lambda w: Rider.objects.update(online=False),
    lambda w: Rider.objects.update(takes_rides=False),
    lambda w: Rider.objects.update(last_seen_at=timezone.now() - datetime.timedelta(minutes=10)),
    lambda w: Rider.objects.update(insurance_expiry=timezone.localdate() - datetime.timedelta(days=1)),
    lambda w: JambopayAccounts.objects.update(status="SUSPENDED"),
    lambda w: SaccoPersonnel.objects.update(is_active="false"),
    lambda w: Vehicles.objects.update(vehicle_type="Tuktuk"),
    lambda w: Entities.objects.filter(pk=w["entity"].pk).update(is_demo=True),
])
def test_riders_who_must_not_be_asked(world, change):
    change(world)
    hail(world["passenger"])
    assert not RideOffer.objects.exists()


def test_a_rider_out_on_a_delivery_is_not_asked(world):
    with mock.patch("rides.services.matching._carrying_parcels", return_value={world["near"].user_id}):
        hail(world["passenger"])
    assert not RideOffer.objects.exists()


def test_a_rider_on_a_ride_is_busy_for_deliveries(world):
    from logistics.models import DeliveryAgent
    from logistics.utils.deliveries import _busy_agent_ids

    agent = DeliveryAgent.objects.create(entity=world["entity"], user=world["near"].user, mode="MOTORBIKE") if not DeliveryAgent.objects.filter(user=world["near"].user).exists() else DeliveryAgent.objects.filter(user=world["near"].user).first()
    assert _busy_agent_ids([agent.id]) == set()
    hail(world["passenger"])
    accept(world["near"])
    assert _busy_agent_ids([agent.id]) == {agent.id}


def test_two_passengers_never_get_the_same_rider(world):
    hail(world["passenger"])
    hail(person("Second"))
    assert RideOffer.objects.filter(status="OFFERED").count() == 1
    accept(world["near"])
    matching.sweep()
    assert RideOffer.objects.filter(rider=world["near"]).count() == 1


def test_database_refuses_two_open_rides(world):
    hail(world["passenger"])
    r = Ride.objects.get()
    r.pk, r.code, r.share_token = None, "OTHER", None
    import uuid
    r.id = uuid.uuid4()
    with pytest.raises(IntegrityError), transaction.atomic():
        r.save(force_insert=True)
    no(ask(world["passenger"], "passenger", "RequestRide", quote=ok(ask(world["passenger"], "passenger", "Quote", pickup=HERE, destination=THERE))["quote"]), "OPEN_RIDE")


def test_you_cannot_hail_yourself(world):
    hail(world["near"].user)
    assert not RideOffer.objects.exists()


# ---------------------------------------------------------------- the trip

def test_full_ride_paid_in_cash_and_rated(world):
    p, r = world["passenger"], world["near"]
    ride = hail(p)
    home = accept(r)
    assert home["ride"]["id"] == ride["id"] and "start_code" not in home["ride"]
    seen = ok(ask(p, "passenger", "GetRide", ride=ride["id"]))
    assert seen["status"] == "ACCEPTED" and seen["rider"]["phone"] and seen["plate"] and len(seen["start_code"]) == 4 and seen["position"]
    no(ask(r.user, "rider", "StartRide", ride=ride["id"], code=seen["start_code"]))  # not arrived yet
    ok(ask(r.user, "rider", "Arrived", ride=ride["id"]))
    wrong = "0000" if seen["start_code"] != "0000" else "1111"
    no(ask(r.user, "rider", "StartRide", ride=ride["id"], code=wrong), "WRONG_CODE")
    ok(ask(r.user, "rider", "StartRide", ride=ride["id"], code=seen["start_code"]))
    no(ask(p, "passenger", "CancelRide", ride=ride["id"]))
    no(ask(r.user, "rider", "EndRide", ride=ride["id"]), "FAR")  # still at the pickup
    ok(ask(r.user, "rider", "Position", latitude=THERE["latitude"], longitude=THERE["longitude"]))
    Rider.objects.update(last_point=Point(THERE["longitude"], THERE["latitude"], srid=4326))
    home = ok(ask(r.user, "rider", "EndRide", ride=ride["id"]))
    assert home["ride"] is None and home["unpaid"][0]["passenger"]["phone"] is None
    over = ok(ask(p, "passenger", "GetRide", ride=ride["id"]))
    assert over["status"] == "ENDED" and over["rider"]["phone"] is None and over["position"] is None and over["fare"] == ride["fare"]
    no(ask(p, "passenger", "RequestRide", quote="x"), "OPEN_RIDE")
    no(ask(p, "rider", "CashReceived", ride=ride["id"]))  # the passenger can't say it was paid
    ok(ask(p, "passenger", "PayCash", ride=ride["id"]))
    home = ok(ask(r.user, "rider", "CashReceived", ride=ride["id"]))
    assert home["today"] == {"total": ride["fare"], "trips": 1} or Decimal(home["today"]["total"]) == Decimal(ride["fare"])
    assert Ride.objects.get().status == "COMPLETED"
    ok(ask(p, "passenger", "RateRide", ride=ride["id"], stars=4, comment="Good"))
    no(ask(p, "passenger", "RateRide", ride=ride["id"], stars=5))
    ok(ask(r.user, "rider", "RateRide", ride=ride["id"], stars=5))
    r.refresh_from_db()
    assert r.rating == 4.0
    week = ok(ask(r.user, "rider", "Earnings"))
    assert Decimal(week["total"]) == Decimal(ride["fare"]) == Decimal(week["cash"]) and week["trips"] == 1
    assert ok(ask(p, "passenger", "MyRides"))["rides"][0]["rated"] is True


def test_strangers_see_nothing(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    other = person("Nosy")
    other_rider = boda_rider(world["entity"], first="Other")
    for door, action in (("passenger", "GetRide"), ("passenger", "CancelRide"), ("passenger", "ShareTrip"), ("passenger", "Emergency")):
        no(ask(other, door, action, ride=ride["id"]), "GONE")
    for action in ("Arrived", "StartRide", "EndRide", "CancelRide", "CashReceived"):
        no(ask(other_rider.user, "rider", action, ride=ride["id"], reason="x", code="1234"), "GONE")
    for action in ("Live", "Overview", "Trips", "Riders", "Settings", "SaveSettings", "SetRiderStatus", "ClearPayment"):
        assert ask(world["near"].user, "admin", action)["code"] == "FORBIDDEN"


def test_wrong_codes_are_limited(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    ok(ask(world["near"].user, "rider", "Arrived", ride=ride["id"]))
    code = Ride.objects.get().start_code
    wrong = "0000" if code != "0000" else "1111"
    for _ in range(5):
        no(ask(world["near"].user, "rider", "StartRide", ride=ride["id"], code=wrong), "WRONG_CODE")
    assert "Too many" in no(ask(world["near"].user, "rider", "StartRide", ride=ride["id"], code=code))


def test_rider_cancels_and_the_next_is_found(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    next_one = boda_rider(world["entity"], lat=-1.2950, lng=36.8250)
    no(ask(world["near"].user, "rider", "CancelRide", ride=ride["id"]))  # a reason is needed
    ok(ask(world["near"].user, "rider", "CancelRide", ride=ride["id"], reason="Puncture"))
    r = Ride.objects.get()
    assert r.status == "SEARCHING" and r.rider is None
    assert RideOffer.objects.get(status="OFFERED").rider_id == next_one.pk
    accept(next_one)


def test_passenger_cancels_and_the_offer_goes(world):
    ride = hail(world["passenger"])
    ok(ask(world["passenger"], "passenger", "CancelRide", ride=ride["id"], reason="Too long"))
    assert RideOffer.objects.get().status == "WITHDRAWN" and Ride.objects.get().cancelled_by == "PASSENGER"
    hail(world["passenger"])


def test_new_destination_changes_the_fare_once_agreed(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    further = {"latitude": -1.3300, "longitude": 36.7000, "name": "Karen"}
    q = ok(ask(world["passenger"], "passenger", "QuoteChange", ride=ride["id"], destination=further))
    assert Decimal(q["fare"]) > Decimal(ride["fare"]) and Ride.objects.get().fare == Decimal(ride["fare"])
    after = ok(ask(world["passenger"], "passenger", "ChangeDestination", quote=q["quote"]))
    assert Decimal(after["fare"]) == Decimal(q["fare"]) and after["destination"]["name"] == "Karen"
    no(ask(world["near"].user, "passenger", "ChangeDestination", quote=q["quote"]))


def test_positions_draw_the_route_and_warn_once(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    u = world["near"].user
    for lat in (-1.2869, -1.2866, -1.2865):
        ok(ask(u, "rider", "Position", latitude=lat, longitude=36.8175))
    r = Ride.objects.get()
    assert r.told == {"near_pickup": True} and r.events.filter(kind="NEAR_PICKUP").count() == 1
    assert RidePoint.objects.filter(ride=r, on_trip=False).exists()
    ok(ask(world["passenger"], "passenger", "MyPosition", latitude=-1.2864, longitude=36.8172))
    assert ok(ask(u, "rider", "Home"))["ride"]["passenger"]["position"]
    ok(ask(world["passenger"], "passenger", "CancelRide", ride=ride["id"]))
    assert Ride.objects.get().passenger_point is None


def test_waiting_riders_leave_no_route(world):
    ok(ask(world["near"].user, "rider", "Position", latitude=-1.2869, longitude=36.8175))
    assert not RidePoint.objects.exists()


def test_shared_link_shows_no_phone_and_closes(world):
    ride = hail(world["passenger"])
    no(ask(world["passenger"], "passenger", "ShareTrip", ride=ride["id"]))
    accept(world["near"])
    token = ok(ask(world["passenger"], "passenger", "ShareTrip", ride=ride["id"]))["token"]
    c = APIClient()
    body = c.post("/api/v1/rides/shared", {"action": "Trip", "token": token}, format="json").json()
    assert body["data"]["plate"] and body["data"]["position"]
    assert world["near"].user.phone not in str(body) and world["passenger"].phone not in str(body) and "fare" not in body["data"]
    Ride.objects.update(status="CANCELLED", cancelled_at=timezone.now() - datetime.timedelta(hours=1))
    assert c.post("/api/v1/rides/shared", {"action": "Trip", "token": token}, format="json").json()["code"] == "GONE"
    for bad in ("", None, "abc"):
        assert c.post("/api/v1/rides/shared", {"action": "Trip", "token": bad}, format="json").json()["code"] == "GONE"


def test_nearby_bikes_have_no_names(world):
    d = ok(ask(world["passenger"], "passenger", "Nearby", **HERE))
    assert d["bikes"] == [{"latitude": -1.287, "longitude": 36.818}]


# ---------------------------------------------------------------- paying

def charge(result=None, errors=None):
    def fake(vehicle, amount, phone, reference, description="FARE"):
        from transport.utils.fares import fare_destination
        return errors or [], result or {"ref": "PSP1"}, fare_destination(vehicle)[1], "MPESA"
    return mock.patch("transport.utils.fares.charge_fare", side_effect=fake)


def says(status):
    return mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": status})


def test_mobile_payment_completes_the_ride(world):
    ride = to_end(world, "MOBILE")
    p = world["passenger"]
    with charge() as pushed, says("PENDING"):
        out = ok(ask(p, "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"))
        assert out["payment"]["status"] == "PENDING"
        no(ask(p, "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"), "CHECKING")
        assert pushed.call_count == 1
        no(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)), "CHECKING")
    pay = RidePayment.objects.get()
    assert pay.account_to == JambopayAccounts.objects.get(holder=world["near"].user).account_number and "345" not in pay.paid_from
    with says("SUCCESS"):
        assert ok(ask(p, "passenger", "GetRide", ride=str(ride.pk)))["status"] == "COMPLETED"


def test_failed_mobile_payment_can_be_retried_in_cash(world):
    ride = to_end(world, "MOBILE")
    p = world["passenger"]
    with charge(), says("FAILED"):
        ok(ask(p, "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"))
        out = ok(ask(p, "passenger", "GetRide", ride=str(ride.pk)))
        assert out["status"] == "ENDED" and out["payment"]["status"] == "FAILED"
    ok(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)))
    assert Ride.objects.get().status == "COMPLETED"


def test_unclear_prompt_is_followed_not_repeated(world):
    from intergrations.jambopay import client

    ride = to_end(world, "MOBILE")
    with charge(errors=[client.CHECKOUT_UNCONFIRMED]), says("PENDING"):
        assert ok(ask(world["passenger"], "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"))["payment"]["status"] == "PENDING"


def test_paying_twice_is_flagged(world):
    ride = to_end(world, "MOBILE")
    with charge(), says("PENDING"):
        ok(ask(world["passenger"], "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"))
        RidePayment.objects.update(created=timezone.now() - datetime.timedelta(minutes=4))
        ok(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)))
    with says("SUCCESS"):
        payments.sweep()
    assert RidePayment.objects.get(method="MOBILE").is_extra is True
    assert RideReport.objects.get().kind == "PAYMENT"
    assert Decimal(ok(ask(world["near"].user, "rider", "Earnings"))["total"]) == ride.fare


def test_mobile_never_goes_to_a_wazipos_account(world, monkeypatch):
    ride = to_end(world, "MOBILE")
    p = world["passenger"]
    with charge() as pushed:
        monkeypatch.setattr("payments.utils.collection.collect_all_on", lambda: True)
        no(ask(p, "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"), "CASH_ONLY")
        monkeypatch.setattr("payments.utils.collection.collect_all_on", lambda: False)
        JambopayAccounts.objects.update(status="SUSPENDED")
        no(ask(p, "passenger", "PayMobile", ride=str(ride.pk), phone="0712345678"), "CASH_ONLY")
        no(ask(p, "passenger", "PayWallet", ride=str(ride.pk)), "CASH_ONLY")
        assert not pushed.called
    ok(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)))  # cash still works


@pytest.fixture
def wallet_ride(world):
    ride = to_end(world, "WALLET")
    JambopayAccounts.objects.create(kind="PERSONAL", holder=world["passenger"], status="ACTIVE", account_number="20777001")
    with mock.patch("payments.utils.user_wallets.send_from_account", return_value="PSPREF") as send:
        out = ok(ask(world["passenger"], "passenger", "PayWallet", ride=str(ride.pk)))
    assert out["status"] == "AWAITING_OTP"
    assert send.call_args.args[3] == JambopayAccounts.objects.get(holder=world["near"].user).account_number
    assert send.call_args.args[1] == ride.fare
    return {**world, "ride": ride, "payment": out["id"]}


def test_wallet_payment_with_otp(wallet_ride):
    w = wallet_ride
    with mock.patch("payments.utils.user_wallets.authorize_send") as auth, says("SUCCESS"):
        no(ask(w["near"].user, "passenger", "ConfirmWallet", payment=w["payment"], otp="1234"), "GONE")
        assert ok(ask(w["passenger"], "passenger", "ConfirmWallet", payment=w["payment"], otp="1234"))["status"] == "COMPLETED"
        assert auth.call_count == 1
        no(ask(w["passenger"], "passenger", "ConfirmWallet", payment=w["payment"], otp="1234"), "PAID")
        assert auth.call_count == 1
    assert UserWalletTransactions.objects.get().status == "SUCCESS"


def test_wrong_otp_can_be_tried_again(wallet_ride):
    from payments.utils.user_wallets import WalletError

    w = wallet_ride
    with mock.patch("payments.utils.user_wallets.authorize_send", side_effect=WalletError("Wrong OTP")):
        no(ask(w["passenger"], "passenger", "ConfirmWallet", payment=w["payment"], otp="1"), "OTP")
    assert RidePayment.objects.get().status == "AWAITING_OTP"


def test_unclear_wallet_answer_is_followed_never_resent(wallet_ride):
    from payments.utils import payout_core

    w = wallet_ride
    with mock.patch("payments.utils.payout_core.authorize", side_effect=payout_core.PayoutUnreachable()) as auth, says("PENDING"):
        assert ok(ask(w["passenger"], "passenger", "ConfirmWallet", payment=w["payment"], otp="1234"))["payment"]["status"] == "PENDING"
        ok(ask(w["passenger"], "passenger", "ConfirmWallet", payment=w["payment"], otp="1234"))
        no(ask(w["passenger"], "passenger", "PayWallet", ride=str(w["ride"].pk)), "CHECKING")
        assert auth.call_count == 1
    with says("SUCCESS"):
        payments.sweep()
    assert Ride.objects.get().status == "COMPLETED"


def test_cash_replaces_an_unused_otp(wallet_ride):
    w = wallet_ride
    ok(ask(w["near"].user, "rider", "CashReceived", ride=str(w["ride"].pk)))
    assert UserWalletTransactions.objects.get().status == "FAILED"
    assert Ride.objects.get().status == "COMPLETED"


def test_admin_clears_an_unpaid_fare(world):
    ride = to_end(world)
    no(ask(world["admin"], "admin", "ClearPayment", ride=str(ride.pk)))
    ok(ask(world["admin"], "admin", "ClearPayment", ride=str(ride.pk), reason="Rider agreed"))
    assert Decimal(ok(ask(world["near"].user, "rider", "Earnings"))["total"]) == 0
    hail(world["passenger"])


def test_demo_rides_take_no_real_money(world):
    demo = sacco(world["entity"].owner, demo=True)
    r = boda_rider(demo, first="Demo")
    p = person("DemoPassenger", demo_mode=True)
    ride = hail(p, "MOBILE")
    assert ride["method"] == "CASH" and RideOffer.objects.get().rider_id == r.pk
    Ride.objects.update(status="ENDED", rider=r)
    no(ask(p, "passenger", "PayMobile", ride=ride["id"], phone="0712345678"), "CASH_ONLY")


# ---------------------------------------------------------------- riders

def test_going_online_needs_everything(world):
    r = boda_rider(world["entity"], online=False, wallet=False)
    no(ask(r.user, "rider", "GoOnline", **HERE), "WALLET")
    r2 = boda_rider(world["entity"], online=False, approved=False)
    no(ask(r2.user, "rider", "GoOnline", **HERE), "PENDING")
    r3 = boda_rider(world["entity"], online=False)
    no(ask(r3.user, "rider", "GoOnline"))  # no location
    assert ok(ask(r3.user, "rider", "GoOnline", **HERE))["profile"]["online"] is True
    home = ok(ask(r3.user, "rider", "GoOffline"))
    r3.refresh_from_db()
    assert home["profile"]["online"] is False and r3.last_point is None
    assert "SACCO" in [m["code"] for m in ok(ask(person(), "rider", "Home"))["missing"]]


def test_cannot_go_offline_with_a_passenger(world):
    hail(world["passenger"])
    accept(world["near"])
    no(ask(world["near"].user, "rider", "GoOffline"))


def test_silent_riders_are_taken_offline(world):
    Rider.objects.update(last_seen_at=timezone.now() - datetime.timedelta(minutes=20))
    assert riders.sweep_silent() == 1
    assert Rider.objects.get().online is False


def _photo():
    import io

    from PIL import Image

    b = io.BytesIO()
    Image.new("RGB", (20, 20)).save(b, "JPEG")
    return ContentFile(b.getvalue(), name="me.jpg")


def test_papers_wait_for_an_admin(world, settings, tmp_path, monkeypatch):
    monkeypatch.setattr(Rider._meta.get_field("photo").storage, "_location", str(tmp_path), raising=False)
    monkeypatch.setattr(Rider._meta.get_field("photo").storage, "location", str(tmp_path), raising=False)
    monkeypatch.setattr(Rider._meta.get_field("photo").storage, "base_location", str(tmp_path), raising=False)
    r = boda_rider(world["entity"], online=False, papers=False, approved=False)
    c = APIClient()
    c.force_authenticate(r.user)
    later = (timezone.localdate() + datetime.timedelta(days=30)).isoformat()
    bad = c.post("/api/v1/rides/papers", {"action": "SavePapers", "photo": ContentFile(b"<script>", name="x.jpg")}, format="multipart").json()
    assert bad["response_code"] == 1
    body = c.post("/api/v1/rides/papers", {
        "action": "SavePapers", "licence_number": "DL9", "licence_expiry": later, "insurance_expiry": later,
        "licence_photo": _photo(), "insurance_photo": _photo(), "photo": _photo()}, format="multipart").json()
    assert ok(body)["profile"]["status"] == "PENDING"
    no(ask(r.user, "rider", "GoOnline", **HERE), "PENDING")
    no(ask(world["admin"], "admin", "SetRiderStatus", rider=str(r.pk), status="REJECTED"))
    assert ok(ask(world["admin"], "admin", "SetRiderStatus", rider=str(r.pk), status="APPROVED"))["status"] == "APPROVED"
    ok(ask(r.user, "rider", "GoOnline", **HERE))
    ok(ask(world["admin"], "admin", "SetRiderStatus", rider=str(r.pk), status="SUSPENDED", reason="Two crashes"))
    r.refresh_from_db()
    assert r.online is False and "Two crashes" in no(ask(r.user, "rider", "GoOnline", **HERE), "SUSPENDED")


# ---------------------------------------------------------------- safety and admin

def test_emergency_tells_every_admin_once(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    with mock.patch("core.notify.notify_users") as tell:
        out = ok(ask(world["passenger"], "passenger", "Emergency", ride=ride["id"], latitude=-1.29, longitude=36.8))
        ok(ask(world["passenger"], "passenger", "Emergency", ride=ride["id"], latitude=-1.30, longitude=36.8))
    assert out["number"] == "999" and tell.call_count == 1 and tell.call_args.kwargs["sms"] is True
    ok(ask(world["passenger"], "passenger", "ReportProblem", ride=ride["id"], kind="FARE", details="Asked for more money"))
    rows = ok(ask(world["admin"], "admin", "Reports"))["reports"]
    assert [x["kind"] for x in rows] == ["EMERGENCY", "FARE"] and rows[0]["point"]["latitude"] == -1.30
    no(ask(world["admin"], "admin", "HandleReport", report=rows[0]["id"], status="RESOLVED"))
    ok(ask(world["admin"], "admin", "HandleReport", report=rows[0]["id"], status="RESOLVED", outcome="Called, all safe"))
    assert len(ok(ask(world["admin"], "admin", "Reports"))["reports"]) == 1


def test_admin_pages(world):
    ride = to_end(world)
    ok(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)))
    a = world["admin"]
    o = ok(ask(a, "admin", "Overview"))
    assert (o["requests"], o["completed"], o["online"]) == (1, 1, 1) and Decimal(o["fares"][2]["total"]) == ride.fare
    assert ok(ask(a, "admin", "Live"))["riders"][0]["name"] == "Juma Test"
    for q in (ride.code, ride.plate, ride.plate[:4] + " " + ride.plate[4:], world["passenger"].phone, "0" + world["near"].user.phone[3:]):
        assert len(ok(ask(a, "admin", "Trips", search=q))["trips"]) == 1, q
    assert ok(ask(a, "admin", "Trips", search="nothing"))["trips"] == []
    t = ok(ask(a, "admin", "Trip", ride=str(ride.pk)))
    assert [e["kind"] for e in t["events"]][:3] == ["REQUESTED", "ASKED", "ACCEPTED"] and "to_pickup" not in t
    assert not RouteView.objects.exists()
    ok(ask(a, "admin", "TripRoute", ride=str(ride.pk)))
    assert RouteView.objects.get().admin == a
    assert ok(ask(a, "admin", "Riders", status="APPROVED"))["riders"][0]["plate"] == ride.plate
    d = ok(ask(a, "admin", "Rider", rider=str(world["near"].pk)))
    assert d["acceptance"] == 100 and d["trips"] == 1


def test_admin_closes_a_stuck_ride(world):
    ride = hail(world["passenger"])
    accept(world["near"])
    ok(ask(world["admin"], "admin", "CloseRide", ride=ride["id"], reason="Phone died"))
    r = Ride.objects.get()
    assert (r.status, r.cancelled_by) == ("CANCELLED", "ADMIN")
    ok(ask(world["near"].user, "rider", "GoOffline"))


def test_settings_are_checked(world):
    a = world["admin"]
    assert ok(ask(a, "admin", "SaveSettings", base_fare=60, enabled=False))["base_fare"] in ("60", "60.00")
    for bad in ({"per_km": -1}, {"per_km": "NaN"}, {"answer_seconds": 1}, {"search_km": 9, "max_search_km": 3}, {"base_fare": "abc"}):
        no(ask(a, "admin", "SaveSettings", **bad))
    assert RideSettings.load().enabled is False
    out = ok(ask(a, "admin", "SaveArea", name="CBD", latitude=-1.28, longitude=36.82, radius_km=6))
    assert out["areas"][0]["name"] == "CBD"


def test_old_routes_are_deleted_but_the_trip_stays(world):
    ride = to_end(world)
    RidePoint.objects.create(ride=ride, point=Point(36.8, -1.2, srid=4326), at=timezone.now() - datetime.timedelta(days=91))
    RidePoint.objects.create(ride=ride, point=Point(36.8, -1.2, srid=4326), at=timezone.now())
    privacy.forget_routes()
    assert RidePoint.objects.filter(ride=ride, at__lt=timezone.now() - datetime.timedelta(days=90)).count() == 0
    assert RidePoint.objects.filter(ride=ride).exists() and Ride.objects.count() == 1


def test_account_deletion_waits_for_the_ride_and_wipes_papers(world):
    from authentication.utils.account_deletion import blockers

    hail(world["passenger"])
    assert any("boda ride" in b for b in blockers(world["passenger"]))
    privacy.forget_rider(world["near"].user)
    r = Rider.objects.get()
    assert not r.licence_photo and r.licence_number == "" and r.online is False


# ---------------------------------------------------------------- the older endpoints

def test_old_listing_hides_who_the_riders_are(world):
    from entitylocations.models import BodaLocations

    p = SaccoPersonnel.objects.get(user=world["near"].user)
    BodaLocations.objects.create(boda=p, owner=p.user, point=Point(36.81817, -1.28711, srid=4326), is_active="true")
    c = APIClient()
    c.force_authenticate(world["passenger"])
    body = c.post("/api/v1/entitylocations/locations/bodaboda", {"action": "GetBodaLocationsWithDistances", "coords": HERE}, format="json").json()
    row = body["results"][0]
    assert set(row) == {"id", "point", "title", "farness"} and "36.818 -1.287" in row["point"]
    assert p.user.phone not in str(body) and p.user.email not in str(body) and p.user.first_name not in str(body)


def test_old_trip_can_only_be_changed_by_its_own_people(world):
    from types import SimpleNamespace

    from transport.utils import boda_utils

    p = SaccoPersonnel.objects.get(user=world["near"].user)
    trip = mock.Mock(boda=SimpleNamespace(user_id=p.user_id, user=p.user, id=1), owner_id=world["passenger"].pk)
    qs = mock.Mock(**{"exists.return_value": True, "first.return_value": trip})
    with mock.patch.object(boda_utils.models.BodabodaTrips.objects, "filter", return_value=qs), mock.patch.object(boda_utils, "async_to_sync"):
        assert boda_utils.update_bodaboda_trip({"trip": "1", "is_cancelled": "true"}, person("Nosy"))[1] is None
        assert boda_utils.update_bodaboda_trip({"trip": "1", "is_accepted": "true"}, world["passenger"])[1] is None
        assert boda_utils.update_bodaboda_trip({"trip": "1", "fare": 1}, world["passenger"])[1] is None
        assert boda_utils.update_bodaboda_trip({"trip": "1", "is_cancelled": "true"}, world["passenger"])[1] is trip
        assert boda_utils.update_bodaboda_trip({"trip": "1", "is_accepted": "true"}, p.user)[1] is trip


# ---------------------------------------------------------------- live updates

@pytest.mark.django_db(transaction=True)
async def test_socket_says_when_something_changed():
    from asgiref.sync import sync_to_async
    from channels.layers import get_channel_layer
    from channels.testing import WebsocketCommunicator
    from django.contrib.auth.models import AnonymousUser

    from rides.consumers import RidesConsumer
    from rides.services.common import user_group

    c = WebsocketCommunicator(RidesConsumer.as_asgi(), "/ws/rides/")
    c.scope["user"] = AnonymousUser()
    connected, code = await c.connect()
    assert not connected and code == 4001
    u = await sync_to_async(person)()
    c = WebsocketCommunicator(RidesConsumer.as_asgi(), "/ws/rides/")
    c.scope["user"] = u
    assert (await c.connect())[0]
    await get_channel_layer().group_send(user_group(u.pk), {"type": "ride.message", "payload": {"event": "changed", "ride": "1"}})
    assert await c.receive_json_from() == {"event": "changed", "ride": "1"}
    await c.send_json_to({"type": "ping"})
    assert await c.receive_json_from() == {"event": "pong"}
    await c.disconnect()


# ---------------------------------------------------------------- tokens

def tokens_on(per_ride=5, free=0):
    RideSettings.objects.update(tokens_on=True, tokens_per_ride=per_ride, free_tokens=free)


def give(user, n):
    from jobtokens import services as tokens

    tokens.adjust(person("Boss"), user, n, "Test")


def held(user):
    from jobtokens import services as tokens

    return tokens.balance(user)


def go_online(rider, work="RIDES"):
    with mock.patch("logistics.utils.duty.check_in"):
        return ask(rider.user, "rider", "GoOnline", latitude=-1.2870, longitude=36.8180, work=work)


def test_tokens_are_off_until_switched_on(world):
    assert RideSettings().tokens_on is False
    hail(world["passenger"])
    home = accept(world["near"])
    assert home["tokens"] is None and held(world["near"].user) == 0


def test_starting_work_needs_tokens_and_unused_ones_stay(world):
    tokens_on()
    r = world["near"]
    ok(ask(r.user, "rider", "GoOffline"))
    assert "Buy tokens" in no(go_online(r), "TOKENS")
    give(r.user, 4)
    no(go_online(r), "TOKENS")
    give(r.user, 1)
    got = ok(go_online(r))["tokens"]
    assert got.pop("expiry")["tokens"] == "5.00"
    assert got == {"balance": "5", "per_ride": 5, "enough": True, "rides_left": 1, "free": 0}
    ok(ask(r.user, "rider", "GoOffline"))
    assert held(r.user) == 5


def test_deliveries_only_needs_no_ride_tokens(world):
    tokens_on()
    ok(ask(world["near"].user, "rider", "GoOffline"))
    ok(go_online(world["near"], "DELIVERIES"))


def test_free_tokens_once_per_rider_and_plate(world):
    from jobtokens import services as tokens

    tokens_on(free=50)
    r = world["near"]
    assert ok(ask(r.user, "rider", "Home"))["tokens"]["free"] == 50
    for _ in range(2):
        ok(ask(r.user, "rider", "GoOffline"))
        ok(go_online(r))
    assert held(r.user) == 50 and ok(ask(r.user, "rider", "Home"))["tokens"]["free"] == 0
    plate = Vehicles.objects.get(driver__user=r.user).registration
    assert tokens.grant_free(person("Other"), "BODA", 50, plate.lower()) is None


def test_accepting_takes_tokens_once_and_the_fare_stays_whole(world):
    tokens_on()
    give(world["near"].user, 8)
    ride = hail(world["passenger"])
    offer = ok(ask(world["near"].user, "rider", "Home"))["offer"]
    for _ in range(2):  # a double tap
        ok(ask(world["near"].user, "rider", "AnswerOffer", offer=offer["id"], accept=True))
    assert held(world["near"].user) == 3
    assert ok(ask(world["passenger"], "passenger", "GetRide", ride=ride["id"]))["fare"] == ride["fare"]


def test_a_low_balance_never_stops_the_ride_but_ends_the_offers(world):
    tokens_on()
    give(world["near"].user, 5)
    ride = to_end(world)
    ok(ask(world["near"].user, "rider", "CashReceived", ride=str(ride.pk)))
    assert held(world["near"].user) == 0
    hail(world["passenger"])
    home = ok(ask(world["near"].user, "rider", "Home"))
    assert home["offer"] is None and home["tokens"]["enough"] is False


def test_tokens_spent_elsewhere_before_accepting(world):
    tokens_on()
    give(world["near"].user, 5)
    hail(world["passenger"])
    offer = ok(ask(world["near"].user, "rider", "Home"))["offer"]
    give(world["near"].user, -5)
    no(ask(world["near"].user, "rider", "AnswerOffer", offer=offer["id"], accept=True), "TOKENS")
    assert Ride.objects.get().status == "SEARCHING"


@pytest.mark.parametrize("who, back", [("passenger", True), ("admin", True), ("rider", False)])
def test_tokens_come_back_unless_the_rider_gave_up(world, who, back):
    tokens_on()
    give(world["near"].user, 5)
    ride = hail(world["passenger"])["id"]
    accept(world["near"])
    if who == "passenger":
        for _ in range(2):
            ok(ask(world["passenger"], "passenger", "CancelRide", ride=ride))
    elif who == "admin":
        ok(ask(world["admin"], "admin", "CloseRide", ride=ride, reason="Stuck"))
    else:
        ok(ask(world["near"].user, "rider", "CancelRide", ride=ride, reason="Puncture"))
    assert held(world["near"].user) == (5 if back else 0)


def test_no_show_closes_the_ride_after_a_real_wait(world):
    tokens_on()
    give(world["near"].user, 5)
    ride = hail(world["passenger"])["id"]
    accept(world["near"])
    leave = lambda: ask(world["near"].user, "rider", "CancelRide", ride=ride, reason="The passenger is not there")  # noqa: E731
    no(leave())
    ok(ask(world["near"].user, "rider", "Arrived", ride=ride))
    no(leave())
    Ride.objects.update(arrived_at=timezone.now() - datetime.timedelta(minutes=6))
    ok(leave())
    assert Ride.objects.get().status == "CANCELLED" and held(world["near"].user) == 5


def test_a_second_rider_pays_their_own_tokens(world):
    tokens_on()
    second = boda_rider(world["entity"], lat=-1.2900)
    for r in (world["near"], second):
        give(r.user, 5)
    ride = hail(world["passenger"])["id"]
    accept(world["near"])
    ok(ask(world["near"].user, "rider", "CancelRide", ride=ride, reason="Puncture"))
    accept(second)
    ok(ask(world["passenger"], "passenger", "CancelRide", ride=ride))
    assert (held(world["near"].user), held(second.user)) == (0, 5)


def test_admin_sets_tokens_and_sees_them_used(world):
    admin, r = world["admin"], world["near"]
    s = ok(ask(admin, "admin", "SaveSettings", tokens_on=True, tokens_per_ride=7, free_tokens=0))
    assert (s["tokens_on"], s["tokens_per_ride"]) == (True, "7")
    no(ask(admin, "admin", "SaveSettings", tokens_per_ride=0))

    def tok(who, action, **data):
        c = APIClient()
        c.force_authenticate(who)
        return c.post("/api/v1/job-tokens/", {"action": action, **data}, format="json")

    assert tok(r.user, "Adjust", user=str(r.user_id), tokens=100, note="Me").status_code == 403
    no(tok(admin, "Adjust", user=str(r.user_id), tokens=10).json())
    assert ok(tok(admin, "Adjust", user=str(r.user_id), tokens=10, note="Welcome").json())["balance"] == "10"
    no(tok(admin, "Adjust", user=str(r.user_id), tokens=-11, note="Too much").json())
    hail(world["passenger"])
    accept(r)
    f = ok(tok(admin, "Overview", service="BODA").json())
    assert (f["used"], f["returned"]) == ("7", "0")
    assert ok(tok(admin, "Purchases").json())["purchases"] == []
    assert ok(ask(admin, "admin", "Rider", rider=str(r.pk)))["user"] == str(r.user_id)


def test_bought_tokens_let_a_rider_work(world):
    from aiconsole.services import credit_user_topup
    from subscriptions.models import SubscriptionPayment

    tokens_on()
    p = SubscriptionPayment.objects.create(reference_number="T1", amount=20, tokens=20, months=1, purpose="USER_TOKENS", entity=world["entity"], owner=world["near"].user, status="SUCCESS")
    with mock.patch("core.notify.deliver_to_users"):
        credit_user_topup(p)
        credit_user_topup(p)
    assert held(world["near"].user) == 20
    c = APIClient()
    c.force_authenticate(world["admin"])
    row = ok(c.post("/api/v1/job-tokens/", {"action": "Purchases", "status": "SUCCESS"}, format="json").json())["purchases"][0]
    assert row["credited"] and row["tokens"] == "20"


def test_demo_rides_take_no_tokens(world):
    from rides.services import tokens

    tokens_on()
    assert tokens.price(demo=True) == 0 and tokens.price() == 5


# ---------------------------------------------------------------- passport riders

@pytest.fixture
def passport(world, monkeypatch, settings, tmp_path):
    """A rider registered with a passport: everything is ready except the passport itself."""
    from employees.models import StaffOnboarding
    from network.storage import private_storage

    monkeypatch.setattr(private_storage, "_location", str(tmp_path))
    for k in ("base_location", "location"):
        private_storage.__dict__.pop(k, None)
    r = boda_rider(world["entity"], online=False, approved=False, first="Okello")
    u = r.user
    u.identifier_type, u.identifier_number, u.iprs_verified = "Passport", "A1234567", "false"
    u.save()
    row = StaffOnboarding(entity=world["entity"], owner=world["admin"], user=u, category="BODABODA", status="EMAIL_PENDING", identifier_type="Passport",
                          identifier_number="A1234567", first_name="Okello", last_name="Test", phone_confirmed_at=timezone.now(),
                          id_check={"status": "OFF", "read": None, "typed": "A1234567", "by_eye": False})
    row.id_front.save("p.jpg", ContentFile(_jpg()), save=False)
    row.save()
    state = {"rider": r, "row": row, "reads": "OFF"}
    monkeypatch.setattr("rides.services.passports.compare", lambda photo, typed: {"status": state["reads"], "read": "A1234561" if state["reads"] == "MISMATCH" else None})
    yield state
    for k in ("base_location", "location"):
        private_storage.__dict__.pop(k, None)


def _jpg():
    import io

    from PIL import Image

    f = io.BytesIO()
    Image.new("RGB", (60, 40), "#888").save(f, "JPEG")
    return f.getvalue()


def test_a_passport_rider_needs_the_match_and_the_admins_own_look(world, passport):
    admin, r = world["admin"], passport["rider"]
    act = lambda action, **d: ask(admin, "admin", action, rider=str(r.id), **d)
    home = ok(ask(r.user, "rider", "Home"))
    assert [m["code"] for m in home["missing"]] == ["PASSPORT"]
    assert ok(ask(admin, "admin", "Riders", status="PENDING"))["riders"][0]["check_passport"] is True
    assert "passport" in no(act("SetRiderStatus", status="APPROVED"))
    # Looking alone is not enough while the number wasn't read, or differs.
    for reads in ("OFF", "UNREADABLE", "MISMATCH"):
        passport["reads"] = reads
        seen = ok(act("CheckPassport"))["passport"]
        assert (seen["status"], seen["matches"], seen["confirmed"]) == (reads, False, False)
        no(act("ConfirmPassport", looked=True))
    passport["reads"] = "MATCH"
    assert ok(act("CheckPassport"))["passport"]["matches"]
    # The match alone is not enough either.
    assert "passport" in no(act("SetRiderStatus", status="APPROVED"))
    no(act("ConfirmPassport"))
    done = ok(act("ConfirmPassport", looked=True))
    assert done["passport"]["confirmed"] and done["passport"]["confirmed_by"] and not done["missing"]
    assert "/network/file?t=" in done["passport"]["photo_page"]
    assert ok(act("SetRiderStatus", status="APPROVED"))["status"] == "APPROVED"
    ok(ask(r.user, "rider", "GoOnline", work="RIDES", latitude=HERE["latitude"], longitude=HERE["longitude"]))
    assert Rider.objects.get(pk=r.pk).online


def test_a_new_photo_or_number_undoes_the_passport_check(world, passport):
    from django.core.files.uploadedfile import SimpleUploadedFile

    admin, r = world["admin"], passport["rider"]
    passport["reads"] = "MATCH"
    ok(ask(admin, "admin", "CheckPassport", rider=str(r.id)))
    ok(ask(admin, "admin", "ConfirmPassport", rider=str(r.id), looked=True))
    c = APIClient()
    c.force_authenticate(admin)
    send = lambda f: c.post("/api/v1/rides/admin", {"action": "CheckPassport", "rider": str(r.id), "photo_page": f}, format="multipart").json()
    no(send(SimpleUploadedFile("x.jpg", b"not a picture", content_type="image/jpeg")))
    seen = ok(send(SimpleUploadedFile("x.jpg", _jpg(), content_type="image/jpeg")))["passport"]
    assert seen["matches"] and not seen["confirmed"]
    ok(ask(admin, "admin", "ConfirmPassport", rider=str(r.id), looked=True))
    r.user.identifier_number = "B7654321"
    r.user.save()
    assert "ID" in [m["code"] for m in ok(ask(r.user, "rider", "Home"))["missing"]]


def test_only_wazipos_admins_check_passports_and_never_their_own(world, passport):
    r = passport["rider"]
    for u in (r.user, world["entity"].owner):
        assert ask(u, "admin", "ConfirmPassport", rider=str(r.id), looked=True)["code"] == "FORBIDDEN"
    passport["reads"] = "MATCH"
    ok(ask(world["admin"], "admin", "CheckPassport", rider=str(r.id)))
    r.user.is_staff = True
    r.user.save()
    assert "Another WaziPOS admin" in no(ask(r.user, "admin", "ConfirmPassport", rider=str(r.id), looked=True))
    # Riders with a national ID are as before.
    no(ask(world["admin"], "admin", "CheckPassport", rider=str(world["near"].id)))
    assert ok(ask(world["admin"], "admin", "Rider", rider=str(world["near"].id)))["passport"] is None
