# haulage/tests_hire.py: pytest haulage/tests_hire.py
# Hiring a pickup or lorry: requests, quotes, the pick, the job, tokens and payment.
# SMS, pushes and JamboPay are faked.

import datetime
from unittest import mock

import pytest
from django.utils import timezone

from haulage.models import HaulOwner, HaulPayment, HaulQuote, HaulReport, HaulRequest, HaulSettings, HaulVehicle
from haulage.services import duty, market, payments, requests
from haulage.tests import ask as post
from haulage.tests import outside, person, picture, wazipos  # noqa: F401
from jobtokens import services as tokens
from payments.models import JambopayAccounts
from transport.models import Vehicles

pytestmark = pytest.mark.django_db
GIKOMBA, KAREN, MOMBASA = (-1.2860, 36.8400), (-1.3300, 36.7000), (-4.0435, 39.6682)


@pytest.fixture(autouse=True)
def said(monkeypatch):
    """What people were told: [(phone, title, body)]."""
    out = []
    monkeypatch.setattr("haulage.services.market.notice", lambda user, title, body, screen="", ttl=0: out.append((user.phone, title, body)))
    monkeypatch.setattr("rides.services.maps.server_key", lambda: "")
    HaulSettings.objects.update_or_create(pk=1, defaults={"enabled": True})
    return out


def settings(**fields):
    HaulSettings.load()
    HaulSettings.objects.filter(pk=1).update(**fields)


def at(p, name="Somewhere"):
    return {"latitude": p[0], "longitude": p[1], "name": name}


def owner(wazipos, kind="Lorry", tonnes="5", where=GIKOMBA, on_duty=True, wallet=True):
    from django.contrib.gis.geos import Point

    u = person("Otieno")
    v = Vehicles.objects.create(entity=wazipos, owner=u, registration=f"KDA{u.phone[-3:]}A", vehicle_type=kind, vehicle_make="Isuzu", vehicle_model="NQR", tonnage=tonnes, seats=0, is_active="true")
    o = HaulOwner.objects.create(user=u, status="APPROVED", parks_at="Gikomba", point=Point(where[1], where[0], srid=4326))
    HaulVehicle.objects.create(owner=o, vehicle=v, status="APPROVED")
    if wallet:
        JambopayAccounts.objects.create(kind="PERSONAL", holder=u, status="ACTIVE", account_number=f"9{u.phone[-6:]}")
    if on_duty:
        work(u, "CheckIn", vehicle=str(v.pk), latitude=where[0], longitude=where[1])
    return u


def good(body):
    assert body["response_code"] == 0, body
    return body["data"]


def bad(body, words="", code=None):
    assert body["response_code"] == 1, body
    assert words.lower() in " ".join(body["errors"]).lower(), body
    assert code is None or body["code"] == code, body


def work(user, action, **data):
    return good(post(user, action, door="work", **data))


def customer(user, action, **data):
    return good(post(user, action, door="customer", **data))


MOVE = {"kind": "MOVE", "what": "2-bedroom house: 3 beds, fridge, sofa set", "size": "LIGHT", "origin": at(GIKOMBA, "Pumwani flats"), "destination": at(KAREN, "Karen"), "helpers": 2, "floors": 1}


def requested(c=None, **over):
    c = c or person("Achieng")
    return c, customer(c, "PostRequest", **{**MOVE, **over})


def quoted(u, r, price=8000, **over):
    v = Vehicles.objects.get(haul__owner__user=u)
    return work(u, "SendQuote", request=r["id"], vehicle=str(v.pk), transport=price, trips=1, comes="In 1 hour", **over)


def picked(c, r, **over):
    q = customer(c, "Get", request=r["id"])["quotes"][0]
    return customer(c, "Pick", quote=q["id"], total=q["total"], **over)


def delivered(u, c, r):
    code = HaulRequest.objects.get(pk=r["id"]).start_code
    work(u, "SetOff", request=r["id"])
    work(u, "Arrived", request=r["id"])
    work(u, "Loaded", request=r["id"], code=code)
    return work(u, "Delivered", request=r["id"])


# ---------------------------------------------------------------- the whole way

def test_a_house_move_from_request_to_stars(wazipos, said, django_capture_on_commit_callbacks):
    near, second, far = owner(wazipos), owner(wazipos), owner(wazipos, where=MOMBASA)
    with django_capture_on_commit_callbacks(execute=True):
        c, r = requested()
    assert {s[0] for s in said} == {near.phone, second.phone}
    assert r["guide"] and r["km"] and r["is_estimate"]
    assert not work(far, "Home")["requests"]
    row = work(near, "Home")["requests"][0]
    seen = work(near, "Get", request=row["id"])
    assert seen["customer"]["phone"] is None and seen["origin"]["latitude"] == round(GIKOMBA[0], 2) and c.phone not in str(seen)
    quoted(near, r, 9000)
    quoted(second, r, 8000)
    got = customer(c, "Get", request=r["id"])
    assert [q["total"] for q in got["quotes"]] == [8000, 9000]
    assert near.phone not in str(got) and "KDA" not in str([q["vehicle"].get("registration") for q in got["quotes"]])
    job = picked(c, r)
    assert job["status"] == "CONFIRMED" and job["price"] == 8000 and job["owner"]["phone"] == second.phone and len(job["start_code"]) == 4
    mine = work(second, "Get", request=r["id"])
    assert mine["customer"]["phone"] == c.phone and mine["origin"]["latitude"] == GIKOMBA[0] and "start_code" not in mine
    bad(post(near, "Get", door="work", request=r["id"]), code="GONE")
    bad(post(second, "CheckOut", door="work"), "finish your job")
    work(second, "SetOff", request=r["id"])
    bad(post(second, "Loaded", door="work", request=r["id"], code="1"), code="GONE")
    work(second, "Arrived", request=r["id"])
    bad(post(second, "Delivered", door="work", request=r["id"]), "load first")
    wrong = "0000" if job["start_code"] != "0000" else "1111"
    bad(post(second, "Loaded", door="work", request=r["id"], code=wrong), code="WRONG_CODE")
    work(second, "Loaded", request=r["id"], code=job["start_code"])
    bad(post(c, "Cancel", door="customer", request=r["id"]), "too late")
    work(second, "Delivered", request=r["id"])
    assert work(second, "CashReceived", request=r["id"])["status"] == "COMPLETED"
    customer(c, "Rate", request=r["id"], stars=4)
    bad(post(c, "Rate", door="customer", request=r["id"], stars=4), "already rated")
    assert HaulOwner.objects.get(user=second).rating == 4.0
    assert work(second, "CheckOut")["on_duty"] is False and HaulOwner.objects.get(user=second).last_point is None


def test_switched_off_only_admins_can_post(wazipos):
    settings(enabled=False)
    bad(post(person(), "PostRequest", door="customer", **MOVE), code="CLOSED")
    requested(person(is_superuser=True, is_staff=True))


# ---------------------------------------------------------------- who is offered what

@pytest.mark.parametrize("kind, tonnes, asked, yes", [
    ("Pickup", "1", {}, False), ("Lorry", "10", {}, True), ("Van", "3", {}, True),
    ("Van", "3", {"kind": "SAND", "size": "SMALL", "origin": None}, False), ("Tipper", "18", {"kind": "SAND", "size": "HEAVY", "origin": None}, True),
])
def test_the_right_vehicle_for_the_load(wazipos, kind, tonnes, asked, yes):
    u = owner(wazipos, kind, tonnes, where=KAREN if asked else GIKOMBA)
    requested(**asked)
    assert bool(work(u, "Home")["requests"]) is yes


def test_now_needs_a_check_in_and_later_does_not(wazipos):
    u = owner(wazipos, on_duty=False)
    _c, now = requested()
    _c, later = requested(date=str(timezone.localdate() + datetime.timedelta(days=3)))
    assert [r["id"] for r in work(u, "Home")["requests"]] == [later["id"]]
    quoted(u, later)
    v = Vehicles.objects.get(owner=u)
    bad(post(u, "SendQuote", door="work", request=now["id"], vehicle=str(v.pk), transport=5000), code="GONE")


def test_nobody_quotes_for_their_own_request_or_before_approval(wazipos):
    u = owner(wazipos)
    _c, r = requested(u)
    assert not work(u, "Home")["requests"]
    HaulOwner.objects.filter(user=u).update(status="PENDING")
    bad(post(u, "Home", door="work"), code="NOT_APPROVED")


def test_checking_out_takes_back_quotes_for_jobs_now(wazipos):
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r)
    work(u, "CheckOut")
    assert HaulQuote.objects.get().status == "LAPSED" and customer(c, "Get", request=r["id"])["quotes"] == []


def test_an_owner_on_a_job_cannot_be_picked_again(wazipos):
    u = owner(wazipos)
    c1, r1 = requested()
    c2, r2 = requested()
    quoted(u, r1)
    quoted(u, r2)
    q2 = customer(c2, "Get", request=r2["id"])["quotes"][0]
    picked(c1, r1)
    bad(post(c2, "Pick", door="customer", quote=q2["id"], total=q2["total"]), code="QUOTE_GONE")


def test_a_changed_price_is_seen_before_the_pick(wazipos):
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r, 5000)
    q = customer(c, "Get", request=r["id"])["quotes"][0]
    quoted(u, r, 9000)
    bad(post(c, "Pick", door="customer", quote=q["id"], total=q["total"]), "9,000", code="CHANGED")
    assert HaulQuote.objects.count() == 1


def test_only_the_customer_picks_and_only_once(wazipos):
    a, b = owner(wazipos), owner(wazipos)
    c, r = requested()
    quoted(a, r)
    quoted(b, r)
    q = customer(c, "Get", request=r["id"])["quotes"]
    bad(post(person(), "Pick", door="customer", quote=q[0]["id"]), code="GONE")
    bad(post(person(), "Get", door="customer", request=r["id"]), code="GONE")
    customer(c, "Pick", quote=q[0]["id"], total=q[0]["total"])
    bad(post(c, "Pick", door="customer", quote=q[1]["id"], total=q[1]["total"]), code="GONE")


@pytest.mark.parametrize("typed", ["call 0712 345 678", "+254-712-345-678", "me@mail.com", "wa.me/254712345678", "see www.movers.co.ke"])
def test_contacts_are_hidden_before_the_pick(typed):
    out = market.hide_contacts(f"3 beds and 18 tonnes, {typed} please", 300)
    assert "[hidden]" in out and "3 beds and 18 tonnes" in out and "please" in out and "345" not in out and "mail" not in out and "movers" not in out


def test_ordinary_numbers_stay():
    same = "2-bedroom, 18 tonnes, KES 25,000, 100 by 50 by 20 cm"
    assert market.hide_contacts(same, 300) == same


def test_questions_are_answered_for_every_owner(wazipos):
    a, b = owner(wazipos), owner(wazipos)
    c, r = requested()
    work(a, "Ask", request=r["id"], question="Is there a lift?")
    qid = customer(c, "Get", request=r["id"])["questions"][0]["id"]
    bad(post(person(), "Answer", door="customer", question=qid, answer="No"), code="GONE")
    customer(c, "Answer", question=qid, answer="No lift")
    assert work(b, "Get", request=r["id"])["questions"][0]["answer"] == "No lift"


def test_photos_are_private_and_only_while_open(wazipos):
    c, r = requested()
    got = good(post(c, "AddPhoto", door="customer", multipart=True, request=r["id"], photo=picture()))
    assert "/network/file?t=" in got["photos"][0]
    customer(c, "Cancel", request=r["id"])
    bad(post(c, "AddPhoto", door="customer", multipart=True, request=r["id"], photo=picture()), code="GONE")


# ---------------------------------------------------------------- sand

def test_sand_needs_a_permit_daylight_and_a_code_on_arrival(wazipos, monkeypatch):
    u = owner(wazipos, "Tipper", "18", where=KAREN)
    c, r = requested(kind="SAND", what="18 tonnes of river sand", size="HEAVY", origin=None)
    assert r["guide"] is None and r["origin"] is None
    v = Vehicles.objects.get(owner=u)
    bad(post(u, "SendQuote", door="work", request=r["id"], vehicle=str(v.pk), transport=15000, material=20000), code="PERMIT")
    quoted(u, r, 15000, material=20000, permit=True)
    assert picked(c, r)["price"] == 35000
    real = timezone.localtime()
    monkeypatch.setattr("haulage.services.trip.timezone.localtime", lambda *a: real.replace(hour=20))
    bad(post(u, "SetOff", door="work", request=r["id"]), "6 am and 6 pm")
    monkeypatch.setattr("haulage.services.trip.timezone.localtime", lambda *a: real.replace(hour=10))
    work(u, "SetOff", request=r["id"])
    work(u, "Arrived", request=r["id"])
    bad(post(u, "Delivered", door="work", request=r["id"]), code="WRONG_CODE")
    assert work(u, "Delivered", request=r["id"], code=HaulRequest.objects.get().start_code)["status"] == "DELIVERED"


# ---------------------------------------------------------------- a changed price, cancelling

def test_a_bigger_job_costs_more_only_when_agreed(wazipos):
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r, 8000)
    picked(c, r)
    work(u, "AskPrice", request=r["id"], price=12000, reason="Two trips, not one")
    bad(post(c, "AnswerPrice", door="customer", request=r["id"], price=11000, accept=True), code="CHANGED")
    assert customer(c, "AnswerPrice", request=r["id"], price=12000, accept=False)["price"] == 8000
    work(u, "AskPrice", request=r["id"], price=10000, reason="Two trips, not one")
    assert customer(c, "AnswerPrice", request=r["id"], price=10000, accept=True)["price"] == 10000


def test_when_the_owner_cancels_the_other_quotes_come_back(wazipos):
    a, b = owner(wazipos), owner(wazipos)
    c, r = requested()
    quoted(a, r, 5000)
    quoted(b, r, 7000)
    picked(c, r)
    work(a, "CancelJob", request=r["id"], reason="Puncture")
    got = customer(c, "Get", request=r["id"])
    assert got["status"] == "OPEN" and [q["total"] for q in got["quotes"]] == [7000] and "owner" not in got
    assert r["id"] not in [x["id"] for x in work(a, "Home")["requests"]]
    assert picked(c, r)["owner"]["phone"] == b.phone


def test_old_requests_close_themselves(wazipos):
    c, r = requested()
    assert requests.expire() == 0
    HaulRequest.objects.update(closes_at=timezone.now() - datetime.timedelta(minutes=1))
    assert requests.expire() == 1 and customer(c, "Get", request=r["id"])["status"] == "EXPIRED"


def test_forgotten_check_ins_end_at_midnight_but_not_on_a_job(wazipos):
    idle, working = owner(wazipos), owner(wazipos)
    c, r = requested()
    quoted(working, r)
    picked(c, r)
    HaulOwner.objects.update(on_duty_since=timezone.now() - datetime.timedelta(hours=9))
    assert duty.midnight() == 1
    assert not HaulOwner.objects.get(user=idle).on_duty and HaulOwner.objects.get(user=working).on_duty


# ---------------------------------------------------------------- tokens

def test_no_tokens_while_the_switch_is_off(wazipos):
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r)
    picked(c, r)
    assert tokens.balance(u) == 0 and work(u, "Home")["tokens"] is None


def test_tokens_by_size_free_first_and_back_when_the_customer_cancels(wazipos):
    settings(tokens_on=True)
    u = owner(wazipos, tonnes="5")
    assert tokens.balance(u) == 300
    c, r = requested()
    quoted(u, r)
    picked(c, r)
    assert tokens.balance(u) == 240
    customer(c, "Cancel", request=r["id"], reason="Not moving")
    assert tokens.balance(u) == 300


def test_an_owner_who_cancels_pays_and_the_next_one_is_charged(wazipos):
    settings(tokens_on=True)
    a, b = owner(wazipos), owner(wazipos, tonnes="12")
    c, r = requested()
    quoted(a, r, 5000)
    quoted(b, r, 7000)
    picked(c, r)
    work(a, "CancelJob", request=r["id"], reason="Puncture")
    picked(c, r)
    assert tokens.balance(a) == 240 and tokens.balance(b) == 150


def test_tokens_come_back_when_nobody_is_there_but_only_after_waiting(wazipos):
    settings(tokens_on=True)
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r)
    picked(c, r)
    work(u, "SetOff", request=r["id"])
    work(u, "Arrived", request=r["id"])
    bad(post(u, "CancelJob", door="work", request=r["id"], reason="The customer is not there"), "30 minutes")
    HaulRequest.objects.update(arrived_at=timezone.now() - datetime.timedelta(minutes=31))
    work(u, "CancelJob", request=r["id"], reason="The customer is not there")
    assert tokens.balance(u) == 300 and HaulRequest.objects.get().status == "CANCELLED"


def test_after_three_returns_an_admin_decides(wazipos):
    settings(tokens_on=True)
    u, admin = owner(wazipos), person(is_superuser=True, is_staff=True)
    for _ in range(4):
        c, r = requested()
        quoted(u, r)
        picked(c, r)
        customer(c, "Cancel", request=r["id"])
    assert tokens.balance(u) == 240 and HaulReport.objects.get().kind == "TOKENS"
    good(post(admin, "ReturnTokens", door="admin", request=r["id"]))
    assert tokens.balance(u) == 300
    bad(post(admin, "ReturnTokens", door="admin", request=r["id"]), "no tokens")


def test_too_few_tokens_stops_the_pick_and_tells_only_the_owner(wazipos, said):
    settings(tokens_on=True)
    u = owner(wazipos)
    c, r = requested()
    quoted(u, r)
    tokens.charge(u, "HAUL", "x", 290)
    q = customer(c, "Get", request=r["id"])["quotes"][0]
    bad(post(c, "Pick", door="customer", quote=q["id"], total=q["total"]), "10 minutes", code="WAIT")
    assert HaulRequest.objects.get().status == "OPEN" and HaulQuote.objects.get().status == "SENT"
    assert (u.phone, "A customer wants to pick you") in [s[:2] for s in said]
    work(u, "CheckOut")
    v = Vehicles.objects.get(owner=u)
    bad(post(u, "CheckIn", door="work", vehicle=str(v.pk), latitude=GIKOMBA[0], longitude=GIKOMBA[1]), code="TOKENS")


# ---------------------------------------------------------------- paying

def done(wazipos, **kw):
    u = owner(wazipos, **kw)
    c, r = requested()
    quoted(u, r)
    picked(c, r)
    delivered(u, c, r)
    return u, c, r


def test_mobile_money_goes_to_the_owners_own_wallet(wazipos):
    u, c, r = done(wazipos)
    account = JambopayAccounts.objects.get(holder=u).account_number
    with mock.patch("payments.utils.system_till.push_to_account", return_value=([], {"ref": "P1"}, "MPESA")) as push, \
            mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "PENDING"}):
        got = customer(c, "PayMobile", request=r["id"], phone="0712345678")
        assert got["payment"]["status"] == "PENDING" and push.call_args.args[0] == account and push.call_args.kwargs["top_up"] is True
        bad(post(c, "PayMobile", door="customer", request=r["id"], phone="0712345678"), code="CHECKING")
        bad(post(u, "CashReceived", door="work", request=r["id"]), code="CHECKING")
    with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "SUCCESS"}):
        assert customer(c, "Get", request=r["id"])["status"] == "COMPLETED"


def test_without_the_owners_wallet_it_is_cash(wazipos):
    _u, c, r = done(wazipos, wallet=False)
    assert customer(c, "Get", request=r["id"])["can_pay_wallet"] is False
    with mock.patch("payments.utils.system_till.push_to_account") as push:
        bad(post(c, "PayMobile", door="customer", request=r["id"], phone="0712345678"), code="CASH_ONLY")
        bad(post(c, "PayWallet", door="customer", request=r["id"]), code="CASH_ONLY")
    assert not push.called and not HaulPayment.objects.exists()


def test_money_that_comes_twice_is_reported(wazipos):
    u, _c, r = done(wazipos)
    late = HaulPayment.objects.create(request_id=r["id"], method="MOBILE", amount=8000, reference="OLD1")
    HaulPayment.objects.update(created=timezone.now() - datetime.timedelta(minutes=10))
    with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "PENDING"}):
        work(u, "CashReceived", request=r["id"])
    with mock.patch("intergrations.jambopay.client.transaction_status", return_value={"status": "SUCCESS"}):
        payments.sweep()
    late.refresh_from_db()
    assert late.is_extra and HaulReport.objects.get().kind == "PAYMENT"


def test_only_the_jobs_owner_confirms_cash(wazipos):
    _u, c, r = done(wazipos)
    bad(post(owner(wazipos), "CashReceived", door="work", request=r["id"]), code="GONE")
    bad(post(c, "CashReceived", door="work", request=r["id"]), code="GONE")


# ---------------------------------------------------------------- admins

def test_admin_settings_jobs_problems_and_stopping_an_owner(wazipos):
    admin, u = person(is_superuser=True, is_staff=True), owner(wazipos)
    c, r = requested()
    quoted(u, r)
    bad_door = post(u, "Settings", door="admin")
    assert bad_door["response_code"] == 1
    s = good(post(admin, "SaveSettings", door="admin", sizes=[{"key": "SMALL", "tokens": 45}], tokens_on=False, search_km=30))
    assert s["sizes"][0]["tokens"] == 45 and s["sizes"][0]["base"] == 1000 and s["sizes"][1]["tokens"] == 60 and s["search_km"] == 30
    bad(post(admin, "SaveSettings", door="admin", search_km=0), "search km")
    assert good(post(admin, "Overview", door="admin"))["waiting"] == 1
    assert good(post(admin, "Jobs", door="admin", group="OPEN", q=r["code"]))["jobs"][0]["quotes"] == 1
    good(post(admin, "BlockOwner", door="admin", owner=str(HaulOwner.objects.get(user=u).pk), on=True, reason="Asked for cash first"))
    assert HaulQuote.objects.get().status == "LAPSED" and work(u, "Home")["blocked"] == "Asked for cash first"
    bad(post(u, "CheckIn", door="work", vehicle="x", latitude=1, longitude=1), code="BLOCKED")
    customer(c, "Report", request=r["id"], kind="OTHER", details="Nobody came")
    p = good(post(admin, "Problems", door="admin"))["problems"][0]
    good(post(admin, "Resolve", door="admin", report=p["id"], outcome="Called them both"))
    assert not good(post(admin, "Problems", door="admin"))["problems"]
    assert good(post(admin, "CloseJob", door="admin", request=r["id"], reason="Customer asked us"))["status"] == "CANCELLED"


def test_admin_clears_an_unpaid_job(wazipos):
    admin = person(is_superuser=True, is_staff=True)
    _u, _c, r = done(wazipos)
    bad(post(admin, "ClearPayment", door="admin", request=r["id"]), "why")
    assert good(post(admin, "ClearPayment", door="admin", request=r["id"], reason="Paid in cash, owner lost phone"))["status"] == "COMPLETED"


def test_guide_price():
    s = HaulSettings.load()
    assert market.guide_price(s, "SMALL", 6, helpers=1) == 2300
    assert market.guide_price(s, "LIGHT", 12, helpers=3, floors=5) == 7840
    assert market.guide_price(s, "LIGHT", 160, helpers=3) == 21700
    assert market.guide_price(s, "HEAVY", None) is None


def test_deleting_an_account(wazipos, django_capture_on_commit_callbacks):
    from haulage.services import privacy

    u = owner(wazipos)
    c, r = requested()
    quoted(u, r)
    assert privacy.blocker(c) is None
    picked(c, r)
    assert "finish" in privacy.blocker(u).lower() and privacy.blocker(c)
    customer(c, "Cancel", request=r["id"])
    requested(c)
    with django_capture_on_commit_callbacks(execute=True):
        privacy.forget(c)
    assert not HaulRequest.objects.filter(status="OPEN").exists()
