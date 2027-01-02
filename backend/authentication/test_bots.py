# authentication/test_bots.py: pytest authentication/test_bots.py
# Keeping scripts out: wrong passwords are limited, made-up emails refused, the API list hidden.

import dns.exception
import dns.resolver
import pytest
from django.contrib.auth import authenticate

from authentication.models import Users
from authentication.test_blocking import PASSWORD, login, outside, person  # noqa: F401
from core import real_email
from core.login_limits import limit_message
from rest_framework.test import APIClient

pytestmark = pytest.mark.django_db


def test_guessing_one_account_is_stopped_even_with_the_right_password():
    u, other = person(), person()
    for _ in range(10):
        assert "Too many" not in login(u, password="wrong")["response_message"]
    said = login(u)
    assert said["response_code"] == 1 and "Too many wrong passwords" in said["response_message"] and "tokens" not in said
    assert login(other)["response_code"] == 0  # others on the same connection still sign in


def test_signing_in_clears_the_count():
    u = person()
    for _ in range(3):
        for _ in range(9):
            login(u, password="wrong")
        assert login(u)["response_code"] == 0


def test_one_connection_trying_many_accounts_is_stopped():
    u = person()
    for n in range(100):
        login(type("X", (), {"email": f"nobody{n}@wazipos.co.ke"}), password="wrong")
    assert "Too many" in login(u)["response_message"]


def test_account_limit_holds_across_connections_and_old_routes(rf):
    u = person()
    for n in range(30):
        assert authenticate(rf.post("/", REMOTE_ADDR=f"41.90.1.{n + 1}"), phone_or_email=u.email, password="wrong") is None
    assert authenticate(rf.post("/", REMOTE_ADDR="41.90.2.1"), phone_or_email=u.email, password=PASSWORD) is None
    for route in ("transport", "restaurants"):
        said = APIClient().post(f"/api/v1/{route}/login/", {"phone_or_email": u.email, "password": PASSWORD}, format="json")
        assert b"tokens" not in said.content


def test_admin_site_is_limited_too(client):
    u = person(is_staff=True, is_superuser=True)
    for _ in range(10):
        client.post("/admin/login/", {"username": u.email, "password": "wrong"})
    client.post("/admin/login/", {"username": u.email, "password": PASSWORD})
    assert "_auth_user_id" not in client.session


def test_same_phone_written_differently_is_one_account(rf):
    r = rf.post("/", REMOTE_ADDR="41.90.1.1")
    for n in range(10):
        authenticate(r, phone_or_email=["0700111222", "254700111222", "+254700111222"][n % 3], password="wrong")
    assert limit_message(r, "0700 111 222")


def fake_dns(monkeypatch, answers):
    def resolve(self, domain, kind):
        found = answers.get(kind, dns.resolver.NoAnswer)
        if isinstance(found, type) and issubclass(found, BaseException):
            raise found
        return [type("R", (), {"exchange": v}) for v in found]
    monkeypatch.setattr(dns.resolver.Resolver, "resolve", resolve)


@pytest.mark.parametrize("answers, ok", [
    ({"MX": ["mail.shop.co.ke."]}, True),
    ({"A": ["1.2.3.4"]}, True),
    ({"MX": ["."]}, False),
    ({}, False),
    ({"MX": dns.resolver.NXDOMAIN}, False),
    ({"MX": dns.exception.Timeout}, True),
    ({"MX": dns.resolver.NoNameservers}, True),
    ({"MX": OSError}, True),
])
def test_email_domain_must_take_mail(monkeypatch, answers, ok):
    fake_dns(monkeypatch, answers)
    assert (real_email.email_problem("jane@shop.co.ke") is None) is ok


def sign_up(email):
    return APIClient().post("/api/v1/authentication/register", {
        "first_name": "Jane", "last_name": "Wanjiru", "email": email, "phone": "0711009877",
        "password": "Right-pass-1", "accepted_terms": "true"}, format="json").json()


@pytest.mark.parametrize("email", ["qa.waziprobe@example.org", "a@mail.example.com", "a@b.test", "a@b", "@x.co.ke", ""])
def test_made_up_emails_cannot_sign_up(monkeypatch, email):
    fake_dns(monkeypatch, {"MX": ["mail."]})
    said = sign_up(email)
    assert said["response_code"] == 1 and any("email" in e.lower() for e in said["errors"])
    assert not Users.objects.filter(phone="254711009877").exists()


def test_real_email_can_still_sign_up(monkeypatch):
    fake_dns(monkeypatch, {"MX": ["mail."]})
    monkeypatch.setattr("authentication.utils.admin_users.request_contact_consent", lambda *a, **k: ([], None))
    said = sign_up("jane@shop.co.ke")
    assert said["response_code"] == 0, said


def test_api_list_is_hidden(client):
    home = client.get("/")
    assert home.json() == {"service": "WaziPOS", "status": "ok"}
    for path in ("/redoc/", "/?format=openapi", "/swagger/", "/swagger.json"):
        assert b"api/v1" not in client.get(path).content
