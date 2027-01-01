# employees/test_riders.py: pytest employees/test_riders.py
# Registering bodaboda riders in one go, and what a sacco does (savings / matatu / bodaboda).
# SMS, email, IPRS, JamboPay and the ID photo reader are all faked.

import io
import json
import re

import pytest
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from authentication.models import Clusters, Countries, Entities, Roles, UserDocuments, Users
from employees.models import StaffOnboarding
from payments.models import JambopayAccounts
from saccos import activities
from saccos.models import SaccoProfiles
from transport.models import SaccoPersonnel, VehicleRegistrationFlags, Vehicles
from transport.utils import rider_wallets

pytestmark = pytest.mark.django_db
_n = iter(range(100, 999))
KENYA = "b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f"


class Outside:
    """What the faked outside world was asked."""

    def __init__(self):
        self.sms, self.read, self.reads, self.wallets, self.down = [], None, 0, 0, False


@pytest.fixture(autouse=True)
def out(settings, monkeypatch, tmp_path):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.MEDIA_ROOT = str(tmp_path / "media")
    settings.ANTHROPIC_API_KEY, settings.ID_AI_ENABLED = "k", True
    settings.IPRS_ENABLED = True  # the names come from IPRS in these; without it: test_without_iprs_*
    cache.clear()
    from network.storage import private_storage

    monkeypatch.setattr(private_storage, "_location", str(tmp_path / "private"))
    private_storage.__dict__.pop("base_location", None)
    private_storage.__dict__.pop("location", None)
    o = Outside()
    monkeypatch.setattr("core.rate_limits._redis", lambda: None)
    monkeypatch.setattr("employees.express._sms", lambda phone, text: o.sms.append(text) or [])
    monkeypatch.setattr("employees.express.request_email_verification", lambda user: ([], True))
    monkeypatch.setattr("employees.express.iprs.lookup", lambda n: (
        {"id_number": n, "first_name": "JUMA", "middle_name": "", "last_name": "OTIENO", "gender": "M", "dob": "1995-02-03"}, None))
    monkeypatch.setattr("billing.services.service_problem", lambda *a, **k: None)
    monkeypatch.setattr("billing.services.charge_service", lambda *a, **k: None)

    def structured(system, content, schema, **kw):
        o.reads += 1
        if isinstance(o.read, Exception):
            raise o.read
        return {"document": "NATIONAL_ID", "readable": bool(o.read), "number": o.read or ""}

    monkeypatch.setattr("core.ai.structured", structured)

    def jambopay(method, path, **kw):
        from payments.utils.user_wallets import WalletError

        if o.down:
            raise WalletError("Could not reach JamboPay. Try again shortly.")
        if path == "/wallet/account":
            o.wallets += 1
            return 200, {"accountNo": f"9900{o.wallets}{next(_n)}"}
        return 200, {"id": "p1"}

    monkeypatch.setattr("payments.utils.user_wallets._jambopay", jambopay)
    monkeypatch.setattr("payments.utils.user_wallets.config", lambda *a, **k: "WL")
    # The background task runs at once.
    monkeypatch.setattr("transport.tasks.open_rider_wallet.apply_async", lambda args, retry: rider_wallets.open_now(Users.objects.get(pk=args[0])))
    yield o


def person(first="Boss", **extra):
    n = next(_n)
    return Users.objects.create(first_name=first, last_name="Test", email=f"u{n}@example.com", phone=f"254700000{n}", is_active=True, **extra)


def sacco(picked=("BODABODA",), kind="Sacco"):
    boss = person()
    e = Entities.objects.create(title=f"SACCO {next(_n)}", owner=boss, entity_type=kind)
    boss.entity = e
    boss.save()
    cluster = Clusters.objects.filter(title__iexact="SuperAdmin").first() or Clusters.objects.create(title="SuperAdmin", value="SuperAdmin", entity=e, owner=boss)
    boss.roles.add(Roles.objects.create(entity=e, owner=boss, cluster=cluster, title="Super admin", value=f"{kind}SuperAdmin"))
    if picked:
        activities.save(e, list(picked))
    return e


def photo(name="front.jpg", color="white"):
    b = io.BytesIO()
    Image.new("RGB", (320, 200), color).save(b, "JPEG")
    return SimpleUploadedFile(name, b.getvalue(), content_type="image/jpeg")


def ask(user, action, multipart=False, **data):
    c = APIClient()
    c.force_authenticate(user)
    return c.post("/api/v1/employees/express", {"action": action, **data}, format="multipart" if multipart else "json").json()


def ok(body, key="onboarding"):
    assert body["response_code"] == 0, body
    return body[key]


def no(body):
    assert body["response_code"] == 1, body
    return " ".join(body["errors"])


def details(onb=None, motorcycle=None, **extra):
    n = next(_n)
    return {
        "category": "BODABODA", "confirm_match": "true", "dial_code": "254", "phone": f"712000{n}", "email": f"r{n}@example.com",
        "placement": json.dumps({"motorcycle": motorcycle or {"mode": "NONE"}}),
        "id_front": photo(), "id_back": photo("back.jpg", "grey"), "photo": photo("face.jpg", "red"),
        **({"logbook": photo("logbook.jpg")} if (motorcycle or {}).get("logbook_name") else {}),
        **({"onboarding": onb["id"]} if onb else {}), **extra,
    }


def register(boss, out, motorcycle=None, id_number="30111222", **extra):
    onb = ok(ask(boss, "CheckExpressId", id_number=id_number, category="BODABODA", **{k: v for k, v in extra.items() if k == "entity"}))
    onb = ok(ask(boss, "SubmitExpressDetails", True, **details(onb, motorcycle, **extra)))
    return onb, re.search(r"code is (\d{6})", out.sms[-1]).group(1)


def confirm(boss, onb, code, capture, **extra):
    with capture(execute=True):
        return ok(ask(boss, "ConfirmExpressCode", onboarding=onb["id"], code=code, **extra))


# ---------------------------------------------------------------- one go

def test_one_go_makes_the_user_the_rider_a_new_motorcycle_and_the_wallet(out, django_capture_on_commit_callbacks):
    e = sacco()
    out.read = "30111222"
    onb, code = register(e.owner, out, {"mode": "NEW", "registration": "kmfa 123b", "title": "Boxer", "logbook_name": "Mwananchi Credit  Bank Ltd"})
    assert onb["id_check"]["status"] == "MATCH"
    assert not Users.objects.filter(identifier_number="30111222").exists()  # nothing before the code
    done = confirm(e.owner, onb, code, django_capture_on_commit_callbacks)
    rider = Users.objects.get(identifier_number="30111222")
    p = SaccoPersonnel.objects.get(user=rider)
    bike = Vehicles.objects.get(registration="KMFA123B")
    assert (p.entity, p.personnel_type, bike.entity, bike.driver, bike.vehicle_type) == (e, "BODABODA", e, p, "Bodaboda")
    assert done["motorcycle"]["registration"] == "KMFA123B" and not done["notes"]
    # The logbook may be in a bank's name; its copy is private.
    assert bike.logbook_name == "Mwananchi Credit Bank Ltd" and bike.logbook.storage.exists(bike.logbook.name)
    assert JambopayAccounts.objects.get(holder=rider).kind == "PERSONAL"
    assert rider_wallets.state(rider)["status"] == "OPEN"
    # ID photos are private: signed links only, and the person's document opens.
    docs = UserDocuments.objects.filter(owner=rider)
    assert docs.count() == 2 and all(d.document.storage.exists(d.document.name) for d in docs)
    assert "/network/file?t=" in done["photos"]["id_front"]


def _vehicles(user, action, details, logbook=None):
    c = APIClient()
    c.force_authenticate(user)
    if logbook is None:
        return c.post("/api/v1/transport/ticketing", {"action": action, "vehicle_details": details}, format="json").json()
    return c.post("/api/v1/transport/ticketing", {"action": action, "vehicle_details": json.dumps(details), "logbook": logbook}, format="multipart").json()


def _crew(e, first, kind):
    u = person(first)
    u.entity = e
    u.save()
    today = timezone.now().date()
    return SaccoPersonnel.objects.create(entity=e, owner=e.owner, user=u, personnel_type=kind, is_active="true", hire_date=today, retire_date=today)


def test_every_new_vehicle_needs_its_logbook_whoever_it_names(out):
    e = sacco(["MATATU"])
    p = _crew(e, "Driver", "DRIVER")
    new = {"registration": "KDA001A", "vehicle_type": "Matatu", "seats": 14, "administrator": str(p.id), "collector": str(p.user_id), "routes": []}
    said = no(_vehicles(e.owner, "CreateVehicle", new))
    assert "owner's name" in said and "Attach the logbook" in said
    fake = SimpleUploadedFile("logbook.pdf", b"<html>not one</html>", content_type="application/pdf")
    assert "photo" in no(_vehicles(e.owner, "CreateVehicle", new | {"logbook_name": "NCBA Bank"}, fake))
    assert not Vehicles.objects.filter(registration="KDA001A").exists()
    pdf = SimpleUploadedFile("../x.html", b"%PDF-1.4 logbook", content_type="text/html")
    v = ok(_vehicles(e.owner, "CreateVehicle", new | {"logbook_name": "NCBA Bank"}, pdf), "vehicle")
    assert v["logbook_name"] == "NCBA Bank" and v["has_logbook"] and "/network/file?t=" in v["logbook"]
    assert Vehicles.objects.get(pk=v["id"]).logbook.name.endswith(".pdf")
    # The link opens; a crew member sees neither the name nor a link.
    assert APIClient().get(v["logbook"]).status_code == 200
    seen = _vehicles(p.user, "GetEntityVehicles", {})["results"][0]
    assert seen["registration"] == "KDA001A" and (seen["logbook_name"], seen["has_logbook"], seen["logbook"]) == (None, None, None)


def test_older_vehicles_keep_working_without_a_logbook(out):
    e = sacco(["MATATU"])
    v = Vehicles.objects.create(entity=e, owner=e.owner, vehicle_type="Matatu", registration="KCA002B", seats=14)
    mine = lambda: _vehicles(e.owner, "GetEntityVehicles", {})["results"][0]
    assert mine()["has_logbook"] is False
    assert ok(_vehicles(e.owner, "UpdateVehicle", {"id": str(v.id), "seats": 16}), "vehicle")["seats"] == 16
    ok(_vehicles(e.owner, "UpdateVehicle", {"id": str(v.id), "logbook_name": "Achieng Otieno"}), "vehicle")
    ok(_vehicles(e.owner, "UpdateVehicle", {"id": str(v.id)}, photo("l.jpg")), "vehicle")
    assert mine()["has_logbook"] and mine()["logbook_name"] == "Achieng Otieno"


def test_a_free_motorcycle_of_the_sacco_and_one_taken_meanwhile(out, django_capture_on_commit_callbacks):
    e = sacco()
    bike = Vehicles.objects.create(entity=e, owner=e.owner, vehicle_type="Bodaboda", registration="KMGG222A", seats=1)
    assert [m["id"] for m in ok(ask(e.owner, "GetExpressOptions"), "options")["rider"]["motorcycles"]] == [str(bike.id)]
    pick = {"mode": "EXISTING", "vehicle": str(bike.id)}
    first, c1 = register(e.owner, out, pick)
    second, c2 = register(e.owner, out, pick, id_number="30111333")
    assert confirm(e.owner, first, c1, django_capture_on_commit_callbacks)["motorcycle"]["id"] == str(bike.id)
    late = confirm(e.owner, second, c2, django_capture_on_commit_callbacks)
    assert late["motorcycle"] is None and "another rider" in late["notes"]  # registered all the same
    assert SaccoPersonnel.objects.filter(entity=e).count() == 2


def test_a_motorcycle_active_elsewhere_is_refused(out):
    other = sacco()
    Vehicles.objects.create(entity=other, owner=other.owner, vehicle_type="Bodaboda", registration="KMHH 333A", seats=1)
    e = sacco()
    onb = ok(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    assert "another business" in no(ask(e.owner, "SubmitExpressDetails", True, **details(onb, {"mode": "NEW", "registration": "KMHH333A"})))
    said = no(ask(e.owner, "SubmitExpressDetails", True, **details(onb, {"mode": "NEW", "registration": "KMHH999Z"})))
    assert "owner's name" in said and "logbook" in said
    assert "number plate" in no(ask(e.owner, "SubmitExpressDetails", True, **details(onb, {"mode": "NEW", "registration": "??"})))


def test_wazipos_admin_adds_to_another_sacco_and_stays_in_their_own_business(out, django_capture_on_commit_callbacks):
    e, own = sacco(), sacco()
    admin = person("Admin", is_staff=True, entity=own)
    onb, code = register(admin, out, {"mode": "NEW", "registration": "KMJJ444A", "logbook_name": "Juma"}, entity=str(e.id))
    confirm(admin, onb, code, django_capture_on_commit_callbacks, entity=str(e.id))
    assert Vehicles.objects.get(registration="KMJJ444A").entity == e
    assert Users.objects.get(pk=admin.pk).entity == own


# ---------------------------------------------------------------- the wallet

def test_jambopay_down_still_registers_and_the_wallet_opens_later(out, django_capture_on_commit_callbacks):
    e = sacco()
    out.down = True
    onb, code = register(e.owner, out)
    confirm(e.owner, onb, code, django_capture_on_commit_callbacks)
    rider = Users.objects.get(identifier_number="30111222")
    seen = ok(ask(e.owner, "GetExpressOnboardings"), "onboardings")[0]["wallet"]
    assert seen["status"] == "PENDING" and "JamboPay" in seen["note"]
    out.down = False
    assert rider_wallets.sweep() == 0  # tried a moment ago
    JambopayAccounts.objects.filter(holder=rider).update(updated=timezone.now() - timezone.timedelta(minutes=11))
    assert rider_wallets.sweep() == 1
    assert ok(ask(e.owner, "RetryExpressWallet", onboarding=onb["id"]))["wallet"]["status"] == "OPEN"
    assert out.wallets == 1  # never a second one


def test_someone_with_a_wallet_keeps_it(out, django_capture_on_commit_callbacks):
    e = sacco()
    u = person("Juma", identifier_type="NationalId", identifier_number="30111222")
    JambopayAccounts.objects.create(kind="PERSONAL", holder=u, status="ACTIVE", account_number="555")
    onb = ok(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    ok(ask(e.owner, "SubmitExpressDetails", True, **details(onb, email=u.email, phone=u.phone[3:])))
    code = re.search(r"code is (\d{6})", out.sms[-1]).group(1)
    assert confirm(e.owner, onb, code, django_capture_on_commit_callbacks)["existing_user"]
    assert rider_wallets.state(u)["account"] == "555" and out.wallets == 0


# ---------------------------------------------------------------- the ID photo

def test_a_different_number_needs_the_admins_own_check(out):
    e = sacco()
    out.read = "30111999"
    onb = ok(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    seen = ok(ask(e.owner, "ReadExpressIdPhoto", True, identifier_number="30111222", id_front=photo()), "id_check")
    assert seen == {"status": "MISMATCH", "read": "30111999"}
    assert "30111999" in no(ask(e.owner, "SubmitExpressDetails", True, **details(onb)))
    after = ok(ask(e.owner, "SubmitExpressDetails", True, **details(onb, confirm_number="true")))
    assert after["id_check"]["by_eye"] and out.reads == 1  # the same photo is sent once


@pytest.mark.parametrize("read,expect", [(None, "UNREADABLE"), ("ERR", "OFF"), ("NOKEY", "OFF")])
def test_the_reader_never_blocks(out, settings, read, expect):
    from core.ai import AIError

    if read == "NOKEY":
        settings.ANTHROPIC_API_KEY = ""
    out.read = AIError("down") if read == "ERR" else None
    e = sacco()
    onb = ok(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    assert ok(ask(e.owner, "SubmitExpressDetails", True, **details(onb)))["id_check"]["status"] == expect
    assert out.reads == (0 if read == "NOKEY" else 1)


def test_both_photos_are_required(out):
    e = sacco()
    onb = ok(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    d = details(onb)
    d.pop("id_back")
    assert "back of the ID" in no(ask(e.owner, "SubmitExpressDetails", True, **d))


def test_passports_only_for_riders_added_by_wazipos(out, django_capture_on_commit_callbacks):
    e = sacco()
    typed = {"identifier_type": "Passport", "identifier_number": "a1234567", "first_name": "Okello", "last_name": "Moses", "gender": "Male"}
    assert no(ask(e.owner, "SubmitExpressDetails", True, **details(**typed)))
    admin = person("Admin", is_staff=True, entity=e)
    assert "date of birth" in no(ask(admin, "SubmitExpressDetails", True, **details(entity=str(e.id), **typed)))
    typed["date_of_birth"] = "1990-01-01"
    d = details(entity=str(e.id), **typed)
    d.pop("id_back")
    assert "entry stamp" in no(ask(admin, "SubmitExpressDetails", True, **d))
    assert no(ask(admin, "SubmitExpressDetails", True, **details(entity=str(e.id), **typed) | {"category": "MEMBER"}))
    assert "+254" in no(ask(admin, "SubmitExpressDetails", True, **details(entity=str(e.id), **typed) | {"dial_code": "256"}))
    out.read = "A1234567"
    onb = ok(ask(admin, "SubmitExpressDetails", True, **details(entity=str(e.id), **typed)))
    assert onb["id_check"]["status"] == "MATCH"
    code = re.search(r"code is (\d{6})", out.sms[-1]).group(1)
    confirm(admin, onb, code, django_capture_on_commit_callbacks, entity=str(e.id))
    assert Users.objects.get(identifier_number="A1234567").identifier_type == "Passport"


# ---------------------------------------------------------------- what a sacco does

def test_riders_only_in_a_bodaboda_sacco(out):
    for e in (sacco(["SAVINGS", "MATATU"]), sacco(None, "TransportCompany")):
        assert no(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
        opts = ok(ask(e.owner, "GetExpressOptions"), "options")
        assert "BODABODA" not in [c["value"] for c in opts["categories"]] and opts["rider"]["problem"]
        from transport.utils.sacco_personnel_utils import create_sacco_personnel, update_sacco_personnel

        u = person("New", entity=e)
        errors, _ = create_sacco_personnel({"sacco_personnel_details": {"personnel_type": "BODABODA", "tenure": "CONTRACTUAL", "user": str(u.id)}}, e.owner)
        assert errors
        p = SaccoPersonnel.objects.create(hire_date=timezone.now().date(), retire_date=timezone.now().date(), entity=e, owner=e.owner, user=u, personnel_type="LOADER", is_active="true")
        errors, _ = update_sacco_personnel({"sacco_personnel_details": {"sacco_personnel": str(p.id), "personnel_type": "BODABODA"}}, e.owner)
        assert errors


def test_turned_off_midway_refuses_and_existing_riders_stay(out):
    e = sacco()
    onb, code = register(e.owner, out)
    old = SaccoPersonnel.objects.create(hire_date=timezone.now().date(), retire_date=timezone.now().date(), entity=e, owner=e.owner, user=person("Old"), personnel_type="BODABODA", is_active="true")
    activities.save(e, ["SAVINGS"])
    assert "Bodaboda" in no(ask(e.owner, "ConfirmExpressCode", onboarding=onb["id"], code=code))
    assert not Users.objects.filter(identifier_number="30111222").exists()
    old.refresh_from_db()
    assert old.is_active == "true"
    assert activities.menu_activities(e) == ["SAVINGS", "BODABODA"]  # still in the menus


def test_saccos_from_before_stay_open_unless_clear(out):
    e = sacco(None)
    assert activities.menu_activities(e) is None and activities.rider_problem(e) is None
    Vehicles.objects.create(entity=e, owner=e.owner, vehicle_type="Tuktuk", registration="KTWA123A", seats=3)
    assert activities.suggested(e) == ["MATATU"] and activities.rider_problem(e)
    assert activities.menu_activities(e) is None
    from django.core.management import call_command

    call_command("suggest_sacco_activities")
    assert activities.chosen(e) == ["MATATU"]


def test_changing_what_the_sacco_does_gives_a_fresh_menu():
    e = sacco(["SAVINGS"])
    c = APIClient()
    c.force_authenticate(e.owner)

    def save(picked):
        return c.post("/api/v1/saccos/community", {"action": "SaveSaccoProfile", "sacco": str(e.pk), "activities": picked}, format="json").json()

    assert no(save([]) | {"errors": ["x"]})
    out = ok(save(["BODABODA", "SAVINGS"]), "sacco")
    assert out["activities"] == ["SAVINGS", "BODABODA"] == activities.chosen(e)
    import jwt

    assert jwt.decode(out["token"], options={"verify_signature": False})["sacco_activities"] == ["SAVINGS", "BODABODA"]


def _new(title, **sacco_part):
    return {"entity_details": {"title": title, "entity_type": "Sacco", "entity_ownership": "PRIVATE", "town": "Busia", "road": "R", "building": "B",
                               "country": KENYA, "sacco": sacco_part}}


def test_a_new_sacco_must_say_what_it_does():
    from rest_framework.exceptions import ValidationError

    from authentication.utils import utils

    Countries.objects.get_or_create(id=KENYA, defaults={"title": "Kenya"})
    boss = person()
    for part in ({}, {"activities": []}, {"activities": ["FARMING"]}):
        assert any("sacco" in x.lower() for x in utils.validate_create_local_entity_data(_new("S1", **part), boss))
    assert not utils.validate_create_local_entity_data(_new("S1", activities=["BODABODA", "SAVINGS"]), boss)
    with pytest.raises(ValidationError):
        utils.create_local_entity(_new("S1"), boss)
    e = utils.create_local_entity(_new("S2", activities=["BODABODA", "SAVINGS"]), boss, demo_test=True)
    assert SaccoProfiles.objects.get(sacco=e).activities == ["SAVINGS", "BODABODA"]
    # Changed later: by its owner / WaziPOS (UpdateEntity) and in the Sacco console.
    utils.update_entity({"entity_details": {"id": str(e.id), "sacco": {"activities": ["MATATU"]}}}, boss)
    assert activities.chosen(e) == ["MATATU"]
    with pytest.raises(ValidationError):
        utils.update_entity({"entity_details": {"id": str(e.id), "sacco": {"activities": []}}}, boss)
    from saccos import community

    assert community.save_profile(boss, {"sacco": str(e.id), "activities": ["SAVINGS"]})["activities"] == ["SAVINGS"]
    assert community.console(boss, {"sacco": str(e.id)})["activity_options"]


def test_moving_old_public_id_photos(settings):
    import os

    from django.core.management import call_command
    from network.storage import private_storage

    e = sacco()
    o = StaffOnboarding.objects.create(entity=e, owner=e.owner, identifier_number="1", id_front="staff_onboarding/id/a.jpg")
    os.makedirs(f"{settings.MEDIA_ROOT}/staff_onboarding/id")
    open(f"{settings.MEDIA_ROOT}/staff_onboarding/id/a.jpg", "wb").write(b"x")
    call_command("move_id_photos_private")
    assert private_storage.exists(o.id_front.name) and not os.path.exists(f"{settings.MEDIA_ROOT}/staff_onboarding/id/a.jpg")


# ---------------------------------------------------------------- while IPRS is off

def test_without_iprs_names_are_typed_and_the_number_is_compared(out, settings, django_capture_on_commit_callbacks):
    settings.IPRS_ENABLED = False
    e = sacco()
    assert "type the names" in str(ask(e.owner, "CheckExpressId", id_number="30111222", category="BODABODA"))
    typed = {"identifier_type": "NationalId", "identifier_number": "30111222", "first_name": "Juma", "last_name": "Otieno",
             "gender": "Male", "date_of_birth": "1995-02-03"}
    out.read = "39999999"
    assert ask(e.owner, "SubmitExpressDetails", True, **details(**typed))["response_message"] == "Document number differs"
    out.read = "30111222"
    # A new photo: what was read off the same one is remembered.
    onb = ok(ask(e.owner, "SubmitExpressDetails", True, **(details(**typed) | {"id_front": photo("again.jpg", "blue")})))
    assert onb["id_check"]["status"] == "MATCH" and not onb["iprs_checked"]
    code = re.search(r"code is (\d{6})", out.sms[-1]).group(1)
    confirm(e.owner, onb, code, django_capture_on_commit_callbacks)
    from authentication.utils import iprs

    rider = Users.objects.get(identifier_number="30111222")
    assert iprs.is_verified(rider) and not iprs.checked_with_iprs(rider)
