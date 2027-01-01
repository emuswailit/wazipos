# authentication/test_id_documents.py: pytest authentication/test_id_documents.py
# While IPRS is off: an ID or passport number with photos, compared by the photo reader (faked here),
# before anyone, their agent or WaziPOS opens a business for them.

import io

import pytest
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from authentication.models import Entities, UserDocuments, Users
from authentication.utils import id_documents as docs
from authentication.utils import iprs

pytestmark = pytest.mark.django_db
_n = iter(range(100, 999))


@pytest.fixture(autouse=True)
def outside(settings, monkeypatch, tmp_path):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.MEDIA_ROOT = str(tmp_path / "media")
    settings.IPRS_ENABLED = False
    settings.ANTHROPIC_API_KEY = "test"
    cache.clear()
    monkeypatch.setattr("core.rate_limits._redis", lambda: None)
    monkeypatch.setattr("core.notify.later", lambda build: None)
    Entities.objects.create(title="WAZIPOS", entity_type="Default", entity_ownership="PRIVATE")


@pytest.fixture
def photo_says(monkeypatch):
    """What the reader sees: a number, "" (unreadable) or None (Claude can't be reached)."""
    def set_to(number):
        seen = None if number is None else {"number": number, "document": "NATIONAL_ID"} if number else {}
        monkeypatch.setattr("employees.id_photos._read", lambda raw: seen)
    return set_to


def picture(name="p.jpg"):
    b = io.BytesIO()
    Image.new("RGB", (320, 200), "white").save(b, "JPEG")
    return SimpleUploadedFile(name, b.getvalue(), content_type="image/jpeg")


def person(**extra):
    n = next(_n)
    return Users.objects.create(**{"first_name": "Juma", "last_name": f"Otieno{n}", "email": f"d{n}@example.com", "phone": f"254700111{n}",
                                   "is_active": True, "phone_verified_at": timezone.now(), "email_verified_at": timezone.now(), **extra})


def both():
    return {"id_front": picture(), "id_back": picture()}


def save(user, number="30111222", kind="NationalId", files=None, **kw):
    docs.save_documents(user, id_type=kind, number=number, files=both() if files is None else files, **kw)
    user.refresh_from_db()


def refused(user, **kw):
    with pytest.raises(iprs.IdentityError) as e:
        save(user, **kw)
    user.refresh_from_db()
    return e.value


def status(user):
    return docs.number_check(user)["status"]


def post(who, url, action, /, multipart=False, **data):
    c = APIClient()
    c.force_authenticate(Users.objects.get(pk=who.pk))
    return c.post(f"/api/v1/authentication/{url}", {"action": action, **data}, format="multipart" if multipart else "json").json()


def test_matching_id_identifies_the_person(photo_says):
    photo_says("30111222")
    u = person()
    assert not iprs.is_verified(u) and iprs.identity_gate(u) == ["iprs"]
    save(u)
    assert iprs.is_verified(u) and iprs.identity_gate(u) == [] and status(u) == "MATCH"
    assert not iprs.checked_with_iprs(u)


def test_a_different_number_is_refused_and_nothing_is_kept(photo_says):
    photo_says("39999999")
    u = person()
    assert refused(u).code == "NUMBER_DIFFERS"
    assert not u.identifier_number and not UserDocuments.objects.filter(owner=u).exists()


def test_both_sides_of_an_id_are_needed(photo_says):
    photo_says("30111222")
    u = person()
    assert "back" in refused(u, files={"id_front": picture()}).message
    assert "front" in refused(u, files={"id_back": picture()}).message


def test_passport_needs_its_photo_page_only(photo_says):
    photo_says("AK0123456")
    u = person()
    assert "photo" in refused(u, kind="Passport", number="AK0123456", files={"id_back": picture()}).message
    save(u, kind="Passport", number="ak 0123456", files={"id_front": picture()})
    assert u.identifier_number == "AK0123456" and iprs.is_verified(u)


@pytest.mark.parametrize("kind,number", [("NationalId", "12AB567"), ("NationalId", "123"), ("Passport", "ABCDEFGH"), ("Passport", "A1"), ("Other", "123456")])
def test_impossible_numbers(photo_says, kind, number):
    photo_says(None)
    refused(person(), kind=kind, number=number)


def test_unreadable_asks_twice_then_leaves_it_for_wazipos(photo_says):
    photo_says("")
    u = person()
    assert refused(u).code == "UNREADABLE" and refused(u).code == "UNREADABLE"
    save(u)
    assert status(u) == "UNREADABLE" and iprs.is_verified(u)


def test_claude_away_then_compared_later(photo_says, monkeypatch):
    told = []
    monkeypatch.setattr(docs, "_tell", lambda doc: told.append(doc.owner_id))
    photo_says(None)
    good, bad = person(), person()
    save(good)
    save(bad, number="30111333")
    assert status(good) == status(bad) == "PENDING" and iprs.is_verified(bad)
    assert docs.check_pending() == 0  # still away
    photo_says("30111222")
    assert docs.check_pending() == 2
    assert iprs.is_verified(good) and not iprs.is_verified(bad) and told == [bad.pk]
    assert iprs.identity_gate(bad) == ["iprs"]


def test_the_warning_is_sent(photo_says, monkeypatch):
    sent = []
    monkeypatch.setattr("core.notify.notify_users", lambda users, *a, **k: sent.append(len(list(users))))
    boss = person(is_superuser=True, is_staff=True)
    photo_says(None)
    u = person()
    save(u)
    photo_says("1234567")
    docs.check_pending()
    assert sent == [1, 1] and boss.pk


def test_one_account_per_number(photo_says):
    photo_says("30111222")
    save(person())
    assert refused(person()).code == "DUPLICATE"


def test_only_staff_confirm_by_eye(photo_says):
    photo_says("39999999")
    u = person()
    assert refused(u, by=person(), by_eye=True).code == "NUMBER_DIFFERS"
    save(u, by=person(is_staff=True), by_eye=True)
    assert status(u) == "BY_EYE" and iprs.is_verified(u)


def test_api_keeps_passport_and_reports_it(photo_says):
    photo_says("AK0123456")
    u = person()
    r = post(u, "users", "CompleteMyIdentity", multipart=True, phone="0" + u.phone[3:], identifier_type="Passport", id_number="AK0123456", id_front=picture())
    assert r["response_code"] == 0, r
    me = r["identity"]
    assert me["missing"] == [] and me["identifier_type"] == "Passport" and me["iprs_on"] is False and me["checked_with_iprs"] is False


def _business(**extra):
    return {"title": "Duka Moja", "entity_type": "GeneralRetailer", "latitude": -1.28, "longitude": 36.82, **extra}


def test_my_business_needs_my_id(photo_says):
    from authentication.utils.seller_onboarding import create_my_business

    u = person()
    errors, entity = create_my_business({"entity_details": _business()}, u)
    assert entity is None and any("ID or passport" in e for e in errors), errors
    photo_says("30111222")
    save(u)
    errors, _ = create_my_business({"entity_details": _business()}, u)
    assert not any("ID" in e for e in errors or []), errors


def test_an_old_photo_is_compared_before_the_business(photo_says):
    photo_says(None)
    u = person()
    save(u)
    UserDocuments.objects.filter(owner=u).update(number_check="")
    photo_says("39999999")
    with pytest.raises(iprs.IdentityError):
        iprs.require_verified_owner(u, acting_user=u)
    assert status(u) == "MISMATCH" and not iprs.is_verified(u)


def _agent():
    from authentication.models import Agents

    a = person(first_name="Agent")
    return a, Agents.objects.create(user=a, entity=Entities.objects.get(entity_type="Default"), owner=a)


def test_agents_give_the_owners_id_first(photo_says):
    from authentication.utils import agents as ag

    user, agent = _agent()
    owner = person()
    Users.objects.filter(pk=owner.pk).update(creating_agent=agent)
    photo_says("30111222")
    r = post(user, "agents/me", "AgentGetUserIdentity", user=str(owner.pk))
    assert r["response_code"] == 0 and r["identity"]["ready"] is False
    errors, _ = ag.create_entity({"entity_details": _business(owner=str(owner.pk))}, agent, user)
    assert any("ID or passport" in e for e in errors), errors
    r = post(user, "agents/me", "AgentSaveUserIdentity", multipart=True, user=str(owner.pk), identifier_type="NationalId", id_number="30111222", confirm_number="true", **both())
    assert r["response_code"] == 0 and r["identity"]["ready"] is True and r["identity"]["number_check"]["status"] == "MATCH"
    errors, _ = ag.create_entity({"entity_details": _business(owner=str(owner.pk))}, agent, user)
    assert not any("ID" in e or "photo" in e for e in errors), errors


def test_agents_cannot_confirm_a_number_by_eye(photo_says):
    user, agent = _agent()
    owner = person()
    Users.objects.filter(pk=owner.pk).update(creating_agent=agent)
    photo_says("39999999")
    r = post(user, "agents/me", "AgentSaveUserIdentity", multipart=True, user=str(owner.pk), identifier_type="NationalId", id_number="30111222", confirm_number="true", **both())
    assert r["response_code"] != 0 and "different" in r["response_message"]


def test_approving_a_different_number_needs_a_look(photo_says):
    from onboarding import services
    from onboarding.models import EntityApprovals

    boss, owner = person(is_superuser=True, is_staff=True), person()
    photo_says(None)
    save(owner)
    shop = Entities.objects.create(title="Duka", entity_type="GeneralRetailer", entity_ownership="PRIVATE", owner=owner)
    EntityApprovals.objects.update_or_create(entity=shop, defaults={"status": EntityApprovals.Status.PENDING})
    photo_says("39999999")
    docs.check_pending()
    with pytest.raises(services.OnboardingError) as e:
        services.admin_approve(boss, {"entity": str(shop.pk)})
    assert "ID" in e.value.message
    services.admin_approve(boss, {"entity": str(shop.pk), "confirm_id": True})
    assert status(owner) == "BY_EYE"


def test_agents_cannot_touch_other_people(photo_says):
    user, _ = _agent()
    r = post(user, "agents/me", "AgentSaveUserIdentity", multipart=True, user=str(person().pk), identifier_type="NationalId", id_number="30111222", **both())
    assert r["response_code"] != 0


def test_no_iprs_call_while_off(monkeypatch):
    from intergrations.jambopay import jambopay_wallet

    def call(*a, **k):
        raise AssertionError("IPRS was called")

    monkeypatch.setattr("requests.sessions.Session.request", call)
    assert iprs.lookup("30111222")[0] is None
    errors, record = jambopay_wallet.iprs_verify("30111222")
    assert errors and not record
