# haulage/tests.py: pytest haulage/tests.py
# A pickup or lorry owner registers alone, WaziPOS checks them, and goods vehicles stay out of fares.
# SMS, IPRS and JamboPay are faked.

import io

import pytest
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from authentication.models import Entities, UserDocuments, Users
from haulage.models import HaulOwner, HaulVehicle
from payments.models import JambopayAccounts
from transport.models import SaccoPersonnel, Trip, Vehicles
from transport.utils import goods_vehicles, rider_wallets

pytestmark = pytest.mark.django_db
_n = iter(range(100, 999))


@pytest.fixture(autouse=True)
def outside(settings, monkeypatch, tmp_path):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.MEDIA_ROOT = str(tmp_path / "media")
    cache.clear()
    from network.storage import private_storage

    monkeypatch.setattr(private_storage, "_location", str(tmp_path / "private"))
    private_storage.__dict__.pop("base_location", None)
    private_storage.__dict__.pop("location", None)
    monkeypatch.setattr("core.rate_limits._redis", lambda: None)
    started = []
    monkeypatch.setattr("transport.utils.rider_wallets.start", lambda u: started.append(u.pk))
    monkeypatch.setattr("core.notify.later", lambda build: None)
    return started


@pytest.fixture(autouse=True)
def wazipos(outside):
    """The default entity every ordinary person is in."""
    return Entities.objects.create(title="WAZIPOS", entity_type="Default", entity_ownership="PRIVATE")


def picture(name="p.jpg"):
    b = io.BytesIO()
    Image.new("RGB", (320, 200), "white").save(b, "JPEG")
    return SimpleUploadedFile(name, b.getvalue(), content_type="image/jpeg")


def person(first="Juma", checked=True, **extra):
    n = next(_n)
    u = Users.objects.create(first_name=first, last_name=f"Otieno{n}", email=f"u{n}@example.com", phone=f"254700000{n}", is_active=True,
                             identifier_type="NationalId", identifier_number=f"30000{n}", **extra)
    if checked:
        u.iprs_verified, u.phone_verified_at, u.phone_otp_verified = "true", timezone.now(), "true"
        u.save()
        for side in ("FRONT", "BACK"):
            UserDocuments.objects.create(owner=u, document=picture(), document_type="NationalId", document_number=u.identifier_number, side=side)
    return u


def ask(user, action, door="owner", multipart=False, **data):
    c = APIClient()
    c.force_authenticate(Users.objects.get(pk=user.pk))
    return c.post(f"/api/v1/haulage/{door}", {"action": action, **data}, format="multipart" if multipart else "json").json()


def decide_owner(admin, user, approve=True, **data):
    return ok(ask(admin, "DecideOwner", door="admin", owner=str(HaulOwner.objects.get(user=user).pk), approve=approve, **data), "data")


def ok(body, key="haulage"):
    assert body["response_code"] == 0, body
    return body[key]


def no(body, words=""):
    assert body["response_code"] == 1, body
    assert words.lower() in " ".join(body["errors"]).lower(), body
    return body


def lorry(user, plate="KDA 123A", **over):
    data = {"registration": plate, "vehicle_type": "Lorry", "vehicle_make": "Mitsubishi", "vehicle_model": "Fuso Fighter", "tonnage": "7",
            "logbook_name": "EQUITY BANK (KENYA) LIMITED", "logbook": picture(), "photo": picture(), **over}
    return ask(user, "SaveVehicle", multipart=True, **{k: v for k, v in data.items() if v is not None})


def registered(user=None, send=True):
    user = user or person()
    ok(lorry(user, plate=f"KDA{next(_n)}A"))
    ok(ask(user, "SavePlace", parks_at="Gikomba market", latitude=-1.28, longitude=36.84))
    if send:
        ok(ask(user, "Submit"))
    return user


def test_an_owner_registers_alone_from_start_to_finish(outside, wazipos, django_capture_on_commit_callbacks):
    u, admin = person(entity=wazipos), person("Admin", is_staff=True)
    out = ok(lorry(u))
    u.refresh_from_db()
    # No business is made: the vehicle sits in the default entity. The logbook may name a bank.
    assert u.entity == wazipos and Entities.objects.count() == 1 and not SaccoPersonnel.objects.exists()
    assert out["status"] == "DRAFT" and out["business"] is None and not out["can_submit"]
    v = Vehicles.objects.get()
    assert v.entity == wazipos and v.owner == u
    assert (v.registration, v.vehicle_type, v.vehicle_make, v.vehicle_model, str(v.tonnage)) == ("KDA123A", "Lorry", "Mitsubishi", "Fuso Fighter", "7.00")
    assert v.logbook_name == "EQUITY BANK (KENYA) LIMITED" and v.logbook and v.photo
    no(ask(u, "Submit"), "where you park")

    assert ok(ask(u, "SavePlace", parks_at="Gikomba market", latitude=-1.28, longitude=36.84))["can_submit"]
    with django_capture_on_commit_callbacks(execute=True):
        assert ok(ask(u, "Submit"))["status"] == "PENDING"
    assert outside == [u.pk]  # their own wallet starts opening
    ok(ask(u, "Submit"))  # a second tap changes nothing
    assert HaulOwner.objects.get().submissions == 1
    no(lorry(u, plate="KDB 1A1"), "checking your details")

    row = ok(ask(admin, "Owners", door="admin", q="kda 123"), "data")["results"][0]
    assert row["id_front"] and row["id_back"] and row["parks_at"] == "Gikomba market" and row["location"]["latitude"] == -1.28 and not row["missing"]
    assert row["vehicles"][0]["logbook"] and row["vehicles"][0]["logbook_is_owner"] is False
    decide_owner(admin, u)
    no(ask(admin, "DecideOwner", door="admin", owner=row["id"], approve=True), "waiting")
    out = ok(ask(u, "GetMyHaulage"))
    assert out["status"] == "APPROVED" and out["vehicles"][0]["status"] == "APPROVED" and out["vehicles"][0]["tonnage"] == "7"


def test_no_money_lands_in_the_default_entity(wazipos):
    """Without the owner's own wallet there is nowhere to pay: never WaziPOS's account."""
    from transport.utils.fares import fare_destination

    JambopayAccounts.objects.create(kind="BUSINESS", entity=wazipos, status="ACTIVE", currency="KES", account_name="WAZIPOS", account_number="1")
    registered()
    assert fare_destination(Vehicles.objects.get()) == (None, None)


def test_identity_comes_first():
    no(lorry(person(checked=False)), "national id")
    half = person()
    UserDocuments.objects.filter(owner=half, side="BACK").delete()
    no(lorry(half), "national id")
    assert not HaulOwner.objects.exists()


@pytest.mark.parametrize("change, words", [
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # ({"vehicle_type": "Matatu"}, "what kind"), ({"tonnage": "7000"}, "not kilograms"), ({"tonnage": "-1"}, "tonnes"), ({"tonnage": "NaN"}, "tonnes"),
    ({"vehicle_type": "Bodaboda"}, "what kind"), ({"tonnage": "7000"}, "not kilograms"), ({"tonnage": "-1"}, "tonnes"), ({"tonnage": "NaN"}, "tonnes"),
    ({"vehicle_make": " "}, "make"), ({"vehicle_model": None}, "model"), ({"logbook_name": ""}, "logbook"), ({"logbook": None}, "logbook"),
    ({"photo": None}, "photo"), ({"registration": "K"}, "number plate"),
    ({"logbook": SimpleUploadedFile("x.pdf", b"<html>", content_type="application/pdf")}, "photo"),
    ({"photo": SimpleUploadedFile("x.jpg", b"not a photo", content_type="image/jpeg")}, "photo"),
])
def test_what_a_vehicle_needs(change, words):
    u = person()
    no(lorry(u, **change), words)
    assert not Vehicles.objects.exists() and not HaulOwner.objects.exists()  # nothing half made


def test_one_plate_one_owner():
    registered(u := person())
    plate = Vehicles.objects.get().registration
    second = person()
    no(lorry(second, plate=f"{plate[:3]} {plate[3:]}"), "active under")
    assert not HaulOwner.objects.filter(user=second).exists()
    # Off the road: it can be sold on, and then the first owner can't take it back.
    mine = str(Vehicles.objects.get().pk)
    ok(ask(u, "SetVehicleActive", vehicle=mine, on=False))
    ok(lorry(second, plate=plate))
    no(ask(u, "SetVehicleActive", vehicle=mine, on=True), "cannot be reactivated")


def test_only_your_own_business_keeps_your_vehicles(outside, wazipos, django_capture_on_commit_callbacks):
    boss = person()
    shop = Entities.objects.create(title="SHOP", entity_type="GeneralRetailer", owner=boss)
    Users.objects.filter(pk=boss.pk).update(entity=shop)
    staff = person(entity=shop)
    with django_capture_on_commit_callbacks(execute=True):
        registered(boss)
        registered(staff)
    assert Vehicles.objects.get(owner=boss).entity == shop and Vehicles.objects.get(owner=staff).entity == wazipos
    assert outside == [staff.pk]  # a business is paid into the business's wallet
    out = ok(ask(boss, "GetMyHaulage"))
    assert out["business"]["title"] == "SHOP" and out["wallet"] is None and out["can_move_to"] is None


def test_moving_to_a_business_later_keeps_everything(wazipos):
    u, admin = registered(person(entity=wazipos)), person("Admin", is_staff=True)
    decide_owner(admin, u)
    no(ask(u, "UseMyBusiness"), "your own business")
    v = Vehicles.objects.get()
    company = Entities.objects.create(title="JUMA MOVERS", entity_type="TransportCompany", owner=u)
    Users.objects.filter(pk=u.pk).update(entity=company)
    assert ok(ask(u, "GetMyHaulage"))["can_move_to"]["title"] == "JUMA MOVERS"
    out = ok(ask(u, "UseMyBusiness"))
    assert (out["status"], out["vehicles"][0]["id"], out["vehicles"][0]["status"]) == ("APPROVED", str(v.pk), "APPROVED")
    v.refresh_from_db()
    assert v.entity == company and out["can_move_to"] is None
    # Changed on the business's own Vehicles page: WaziPOS checks it again.
    ok(ticketing(u, "UpdateVehicle", vehicle_details={"id": str(v.pk), "tonnage": "9"}), "vehicle")
    assert HaulVehicle.objects.get().status == "PENDING"


def test_nobody_changes_someone_elses_vehicle():
    registered(send=False)
    theirs = str(Vehicles.objects.get().pk)
    other = registered(send=False)
    no(ask(other, "SetVehicleActive", vehicle=theirs, on=False), "not found")
    no(ask(other, "SaveVehicle", multipart=True, vehicle=theirs, tonnage="3"), "not found")
    # Same default entity, and still each sees only their own, by any door.
    seen = ok(ask(other, "GetMyHaulage"))["vehicles"]
    assert len(seen) == 1 and seen[0]["id"] != theirs and Vehicles.objects.values("entity").distinct().count() == 1
    for action in ("GetEntityVehicles", "FilterEntityVehicles", "GetVehicleWallets"):
        assert ticketing(other, action)["response_code"] == 1


def test_sent_back_fixed_and_sent_again():
    admin, u = person("Admin", is_staff=True), registered()
    decide_owner(admin, u, approve=False, reason="The logbook photo is blurred")
    out = ok(ask(u, "GetMyHaulage"))
    assert (out["status"], out["reason"], out["vehicles"][0]["status"]) == ("REJECTED", "The logbook photo is blurred", "DRAFT")
    ok(ask(u, "SaveVehicle", multipart=True, vehicle=out["vehicles"][0]["id"], logbook=picture()))
    assert ok(ask(u, "Submit"))["status"] == "PENDING"


def test_later_vehicles_and_changes_are_checked_again():
    admin, u = person("Admin", is_staff=True), registered()
    decide_owner(admin, u)
    first = str(Vehicles.objects.get().pk)
    ok(lorry(u, plate="KDC 777C", vehicle_type="Pickup", tonnage="1.5"))
    waiting = ok(ask(admin, "Vehicles", door="admin"), "data")
    assert [r["registration"] for r in waiting["results"]] == ["KDC777C"] and waiting["results"][0]["tonnage"] == "1.5"
    second = waiting["results"][0]["id"]
    no(ask(u, "SaveVehicle", multipart=True, vehicle=second, tonnage="1"), "checking this vehicle")
    no(ask(admin, "DecideVehicle", door="admin", vehicle=second, approve=False, reason=""), "what the owner must fix")
    ok(ask(admin, "DecideVehicle", door="admin", vehicle=second, approve=False, reason="The plate can't be read"), "data")
    ok(ask(u, "SaveVehicle", multipart=True, vehicle=second, photo=picture()))
    assert HaulVehicle.objects.get(vehicle_id=second).status == "PENDING"
    ok(ask(admin, "DecideVehicle", door="admin", vehicle=second, approve=True), "data")
    # Saving the same details changes nothing; another load has to be checked again.
    ok(ask(u, "SaveVehicle", multipart=True, vehicle=first, tonnage="7"))
    assert HaulVehicle.objects.get(vehicle_id=first).status == "APPROVED"
    ok(ask(u, "SaveVehicle", multipart=True, vehicle=first, tonnage="10"))
    assert HaulVehicle.objects.get(vehicle_id=first).status == "PENDING"


def test_only_wazipos_admins_decide():
    u = registered()
    c = APIClient()
    c.force_authenticate(u)
    assert c.post("/api/v1/haulage/admin", {"action": "Vehicles"}, format="json").status_code == 403
    assert APIClient().post("/api/v1/haulage/owner", {"action": "GetMyHaulage"}, format="json").status_code in (401, 403)


def test_a_logbook_in_the_owners_own_name_is_recognised():
    from haulage.services.review import _same_name

    assert _same_name("OTIENO JUMA", "Juma Peter Otieno") and not _same_name("JUMA KAMAU", "Juma Otieno") and not _same_name("", "Juma")


# ---------------------------------------------------------------- Transport -> Vehicles

def ticketing(user, action, multipart=False, **data):
    c = APIClient()
    c.force_authenticate(Users.objects.get(pk=user.pk))
    return c.post("/api/v1/transport/ticketing", {"action": action, **data}, format="multipart" if multipart else "json").json()


@pytest.fixture
def company():
    import json

    boss = person()
    e = Entities.objects.create(title="ROAD FREIGHT LTD", entity_type="TransportCompany", owner=boss)
    Users.objects.filter(pk=boss.pk).update(entity=e)
    boss.refresh_from_db()
    today = timezone.localdate()
    p = SaccoPersonnel.objects.create(entity=e, user=boss, owner=boss, personnel_type="ADMINISTRATOR", hire_date=today, retire_date=today)

    def add(**over):
        details = {"registration": "KBX900X", "vehicle_type": "Tipper", "administrator": str(p.pk), "vehicle_make": "Isuzu", "vehicle_model": "FVZ",
                   "tonnage": "18", "logbook_name": "Road Freight Ltd", **over}
        return ticketing(boss, "CreateVehicle", multipart=True, vehicle_details=json.dumps(details), logbook=picture())

    return boss, add


def test_a_company_adds_a_tipper_under_vehicles(company):
    boss, add = company
    no(add(tonnage=""), "tonnes")
    v = ok(add(), "vehicle")
    assert (v["vehicle_make"], v["vehicle_model"], v["tonnage"], v["seats"]) == ("Isuzu", "FVZ", "18.00", 0)
    row = Vehicles.objects.get()
    assert not JambopayAccounts.objects.exists() and not HaulVehicle.objects.exists()  # no fare wallet; not offered for hire
    body = ticketing(boss, "UpdateVehicle", vehicle_details={"id": str(row.pk), "tonnage": "20", "vehicle_make": "Isuzu Giga"})
    assert ok(body, "vehicle")["tonnage"] == "20.00" and ok(body, "vehicle")["vehicle_make"] == "Isuzu Giga"


def test_goods_vehicles_have_no_trips_or_fares(company):
    boss, add = company
    ok(add(), "vehicle")
    v = Vehicles.objects.get()
    no(ticketing(boss, "CreateTrip", trip_details={"vehicle": str(v.pk), "origin": "A", "destination": "B", "fare": "100"}), "carries goods")
    assert not Trip.objects.exists()
    from transport.utils.app_fares import AppFareError, lookup
    from transport.utils.fares import fare_destination

    with pytest.raises(AppFareError, match="goods"):
        lookup(boss, {"code": "KBX900X"})
    assert fare_destination(v) == (None, None)


def test_make_and_model_are_kept_for_a_matatu_too(company):
    boss, add = company
    v = ok(add(registration="KBZ111Z", vehicle_type="Matatu", seats=14, collector=str(boss.pk), tonnage=""), "vehicle")
    assert v["vehicle_make"] == "Isuzu" and v["tonnage"] is None and v["seats"] == 14


def test_wallets_that_failed_are_tried_again_for_owners(monkeypatch):
    from datetime import timedelta

    u = registered()
    w = JambopayAccounts.objects.create(kind="PERSONAL", holder=u, status="FAILED", currency="KES", account_name="x")
    JambopayAccounts.objects.filter(pk=w.pk).update(updated=timezone.now() - timedelta(hours=1))
    tried = []
    monkeypatch.setattr(rider_wallets, "open_now", lambda user: tried.append(user.pk) or {"status": "OPEN"})
    assert rider_wallets.sweep() == 1 and tried == [u.pk]


def test_a_lorry_does_not_make_a_matatu_sacco():
    from saccos.activities import suggested

    u = person()
    sacco = Entities.objects.create(title="HAULIERS", entity_type="Sacco", owner=u)
    Vehicles.objects.create(entity=sacco, owner=u, vehicle_type="Lorry", registration="KDD001D")
    assert suggested(sacco) == [] and goods_vehicles.is_goods_type("Tipper") and not goods_vehicles.is_goods_type("Bus")
