# authentication/test_blocking.py: pytest authentication/test_blocking.py
# Only active users sign in; WaziPOS admins block and unblock people (AdminSetUserActive).

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from authentication.models import Agents, Clusters, Entities, Roles, Users, UserSessions
from authentication.utils import admin_users as au

pytestmark = pytest.mark.django_db
PASSWORD = "Right-pass-1"
_n = iter(range(100, 999))


@pytest.fixture(autouse=True)
def outside(settings, monkeypatch):
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    # Re-reads the whole static folder for every test client: slow, and not needed here.
    settings.MIDDLEWARE = [m for m in settings.MIDDLEWARE if "whitenoise" not in m]
    cache.clear()
    monkeypatch.setattr("core.rate_limits._redis", lambda: None)
    sent = []
    monkeypatch.setattr("core.notify.notify_users", lambda users, subject, *a, **k: sent.append(subject))
    monkeypatch.setattr("authentication.utils.sessions._email_replaced", lambda *a, **k: None)
    e = Entities.objects.create(title="WAZIPOS", entity_type="Default", entity_ownership="PRIVATE")
    cluster = Clusters.objects.create(title="People", value="People", entity=e)
    for r in ("Client", "Admin"):
        Roles.objects.create(title=r, value=r, entity=e, cluster=cluster)
    return sent


def person(**extra):
    n = next(_n)
    u = Users(first_name="Juma", last_name=f"Otieno{n}", email=f"b{n}@example.com", phone=f"254700222{n}",
              entity=Entities.objects.get(entity_type="Default"), **{"is_active": True, **extra})
    u.set_password(PASSWORD)
    u.save()
    return u


def boss():
    return person(is_staff=True, is_superuser=True)


def login(user, by="email", password=PASSWORD):
    return APIClient().post("/api/v1/authentication/login/", {"phone_or_email": getattr(user, by), "password": password}, format="json").json()


def admin_call(admin, **data):
    c = APIClient()
    c.force_authenticate(Users.objects.get(pk=admin.pk))
    return c.post("/api/v1/authentication/users/admin", data, format="json").json()


def set_active(admin, user, value):
    return admin_call(admin, action="AdminSetUserActive", user=str(user.pk), is_active=value)


@pytest.mark.parametrize("by", ["email", "phone"])
def test_only_active_users_sign_in(by):
    u = person()
    assert login(u, by)["response_code"] == 0
    Users.objects.filter(pk=u.pk).update(is_active=False)
    said = login(u, by)
    assert said["response_code"] == 1 and "blocked" in said["response_message"] and "tokens" not in said
    # A wrong password doesn't reveal it.
    assert "blocked" not in login(u, by, "wrong")["response_message"]


def test_blocking_signs_out_at_once_and_unblocking_lets_them_back(outside):
    admin, u = boss(), person()
    access = login(u)["tokens"]["access"]
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    ask = lambda: c.post("/api/v1/authentication/users", {"action": "GetMenuPrefs"}, format="json")
    assert ask().status_code == 200
    r = set_active(admin, u, False)
    assert r["response_code"] == 0 and r["user"]["is_active"] is False
    assert not UserSessions.objects.filter(user=u, ended_at__isnull=True).exists()
    refused = ask()
    assert refused.status_code == 401 and refused.json()["code"] == "user_inactive"
    assert set_active(admin, u, True)["response_code"] == 0
    assert ask().status_code == 401  # the old sign-in stays ended
    assert login(u)["response_code"] == 0
    assert outside == ["Your account is blocked", "Your account is active again"]


def test_who_can_be_blocked():
    admin, staff, other = boss(), person(is_staff=True), person(is_staff=True)
    assert set_active(admin, admin, False)["response_code"] == 1
    assert set_active(staff, boss(), False)["response_code"] == 1
    assert set_active(staff, other, False)["response_code"] == 1
    assert set_active(admin, other, False)["response_code"] == 0
    assert set_active(admin, person(), "maybe")["response_code"] == 1


def test_a_deleted_account_stays_off():
    gone = person(is_active=False)
    Users.objects.filter(pk=gone.pk).update(email="deleted-1@deleted.wazipos.co.ke")
    assert set_active(boss(), gone, True)["response_code"] == 1


def test_ordinary_people_cannot_block():
    u = person()
    c = APIClient()
    c.force_authenticate(person())
    r = c.post("/api/v1/authentication/users/admin", {"action": "AdminSetUserActive", "user": str(u.pk), "is_active": False}, format="json")
    u.refresh_from_db()
    assert r.status_code >= 400 and u.is_active


def _form(u, active):
    return {"first_name": u.first_name, "last_name": u.last_name, "email": u.email, "phone": u.phone, "is_active": active}


def test_the_edit_form_follows_the_same_rules():
    admin, u = boss(), person()
    login(u)
    errors, saved, _ = au.admin_save_user(_form(u, "false"), {}, admin, u)
    assert not errors and not Users.objects.get(pk=u.pk).is_active
    assert not UserSessions.objects.filter(user=u, ended_at__isnull=True).exists()
    errors, _, _ = au.admin_save_user(_form(admin, "false"), {}, admin, admin)
    assert errors and Users.objects.get(pk=admin.pk).is_active


def test_agents_cannot_unblock():
    who = person()
    agent = Agents.objects.create(user=who, entity=who.entity, owner=who)
    u = person(is_active=False, creating_agent=agent)
    c = APIClient()
    c.force_authenticate(who)
    c.post("/api/v1/authentication/agents/me", {"action": "AgentUpdateUser", "user": str(u.pk), **_form(u, True)}, format="json")
    assert not Users.objects.get(pk=u.pk).is_active
