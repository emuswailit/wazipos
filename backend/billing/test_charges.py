# billing/test_charges.py: pytest billing (what each activity costs, and when a new charge starts).

from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

import pytest
from django.utils import timezone

from authentication import system_settings
from authentication.models import SystemSettings
from billing import auto_sms, charges, pricing, services, signals
from billing.models import TokenLedger, TokenWallet
from billing.tests import person, sent, shop  # noqa: F401 (sent: nothing is really sent)

pytestmark = pytest.mark.django_db
D = Decimal


@pytest.fixture(autouse=True)
def at_once(monkeypatch):
    monkeypatch.setattr("django.db.transaction.on_commit", lambda f, *a, **k: f())


def start(key, days=0):
    day = timezone.localdate() + timedelta(days=days)
    SystemSettings.objects.update_or_create(key=charges.setting_key(key), defaults={"value": day.isoformat()})


def rich(kind, balance=1000, topped=True):
    e = shop(kind)
    w = services.wallet_for(e)
    w.balance, w.has_topped_up = D(balance), topped
    w.save()
    return e


def bal(e):
    return TokenWallet.objects.get(entity=e).balance


# ---------------------------------------------------------------- prices

@pytest.mark.parametrize("meter,value,tokens", [
    ("RETAIL_SALE", 20, "0.20"), ("RETAIL_SALE", 100, "0.40"), ("RETAIL_SALE", 1000, "4.00"), ("RETAIL_SALE", 50000, "40.00"),
    ("FOOD_ORDER", 30, "0.20"), ("FOOD_ORDER", 150, "0.75"), ("SALON_SALE", 100, "1.00"), ("WHOLESALE_SALE", 100, "2.00"),
    ("SACCO_PAYMENT", 100, "0.50"), ("SACCO_PAYMENT", 199, "0.50"), ("SACCO_PAYMENT", 200, "1.00"), ("SACCO_PAYMENT", 90000, "1.00"),
    ("RENT_PAYMENT", 1000, "5.00"), ("RENT_PAYMENT", 10000, "20.00"), ("RENT_PAYMENT", 100000, "50.00"),
    ("PARKING_PAYMENT", 100, "0.50"), ("PARKING_PAYMENT", 5000, "5.00"), ("WIFI_PACKAGE", 50, "0.25"), ("WIFI_PACKAGE", 10, "0.20"),
    ("EVENT_CHECKIN", 0, "2.00"), ("FARM_ACCOUNT", 3600, "14.40"), ("FARM_ACCOUNT", 50, "0.50"),
])
def test_prices(meter, value, tokens):
    assert pricing.price(meter, value) == D(tokens)


def test_a_small_sale_is_charged_the_new_price():
    e = rich("GeneralRetailer")
    services.meter(e, "RETAIL_SALE", 20, "a", "a")
    assert bal(e) == D("999.80")


# ---------------------------------------------------------------- free until the date

def test_new_charge_is_free_until_its_day_then_charged():
    e = rich("Realty")
    row = services.meter(e, "RENT_PAYMENT", 10000, "p1", "p1")
    assert (row.kind, row.tokens, row.list_tokens, bal(e)) == ("COVERED", 0, 20, 1000)
    start("rent", 5)
    services.meter(e, "RENT_PAYMENT", 10000, "p2", "p2")
    assert bal(e) == 1000 and charges.would_have("rent") == {"tokens": D("40.00"), "businesses": 1}
    start("rent")
    assert services.meter(e, "RENT_PAYMENT", 10000, "p3", "p3").kind == "USAGE" and bal(e) == 980
    services.meter(e, "RENT_PAYMENT", 10000, "p3", "p3")  # the same payment again
    assert bal(e) == 980
    SystemSettings.objects.all().delete()  # switched off again
    services.meter(e, "RENT_PAYMENT", 10000, "p4", "p4")
    assert bal(e) == 980


def test_shop_ceiling_goes_up_on_its_day_and_welcome_stays():
    assert pricing.monthly_cap("GeneralRetailer") == 3000
    start("shops")
    assert pricing.monthly_cap("GeneralRetailer") == 4000 and pricing.monthly_cap("Boutique") == 2500
    assert pricing.welcome_tokens("GeneralRetailer") == 3000
    assert (pricing.monthly_cap("Realty"), pricing.welcome_tokens("Realty")) == (4000, 3000)


def test_billing_screen_says_what_is_free_and_what_is_coming():
    e = rich("Realty")
    e.owner.entity = e
    services.meter(e, "RENT_PAYMENT", 10000, "p1", "p1")
    start("rent", 31)
    s = services.status(e.owner)
    [m] = s["pricing"]["meters"]
    assert m["free_now"] and m["starts_on"] and s["pricing"]["upcoming"][0]["key"] == "rent"
    assert s["month"]["listed"] == "0.00" and s["month"]["by_meter"][0]["free_now"]  # not in the estimate


# ---------------------------------------------------------------- where the work is counted

def pay_row(e, amount, ref="R1", method="MOBILE"):
    return SimpleNamespace(sacco=e, amount=D(amount), reference_number=ref, method=method, pk="x")


def test_one_sacco_prompt_counts_once():
    start("sacco")
    e = rich("Sacco")
    rows = [pay_row(e, 150), pay_row(e, 150)]  # two bills, one prompt: KES 300
    signals.sacco_paid(rows)
    signals.sacco_paid(rows)
    assert bal(e) == 999
    signals.sacco_paid([pay_row(e, 100, "R2")])
    assert bal(e) == D("998.5")
    signals.sacco_paid([pay_row(e, 5000, "R3", "RECORDED")])
    signals.sacco_paid([pay_row(e, -500, "R4", "REFUND")])
    assert bal(e) == D("998.5")


def test_event_check_in_counts_once_per_person():
    start("events")
    e = rich("EventOrganizer")
    p = SimpleNamespace(event=SimpleNamespace(entity=e), pk="p")
    signals.checked_in(p)
    signals.checked_in(p)
    assert bal(e) == 998


def test_wifi_package_marked_paid_without_a_signal():
    from wifi.models import WifiSubscriptionPayments

    start("wifi")
    e = rich("InternetServiceProvider")
    p = WifiSubscriptionPayments.objects.create(entity=e, owner=e.owner, amount=50, status="PENDING", psp_reference_number="X")
    assert bal(e) == 1000
    WifiSubscriptionPayments.objects.filter(pk=p.pk).update(status="SUCCESS")
    p.refresh_from_db()
    signals.wifi_paid(p)
    p.save()
    assert bal(e) == D("999.75")


def test_farm_payment_counts_when_recorded():
    from farms.models import FarmCustomer, FarmCustomerPayment

    start("farm")
    e = rich("Farm")
    c = FarmCustomer.objects.create(entity=e, owner=e.owner, name="Hotel", phone="254711000000")
    FarmCustomerPayment.objects.create(entity=e, owner=e.owner, customer=c, amount=3600, paid_on=timezone.localdate())
    assert bal(e) == D("985.60")


# ---------------------------------------------------------------- automatic SMS

@pytest.fixture
def phone():
    with mock.patch("core.utils.send_sms", return_value=([], {})) as m:
        yield m


def test_fifty_free_then_a_token_each(phone):
    start("sms")
    e = rich("Salon", 2)
    for _ in range(50):
        assert auto_sms.send(e, "254711000000", "hi") == []
    assert bal(e) == 2 and TokenLedger.objects.filter(entity=e, meter="AUTO_SMS").count() == 1  # one line, not fifty
    auto_sms.send(e, "254711000000", "hi")
    assert bal(e) == 1
    TokenWallet.objects.filter(entity=e).update(has_topped_up=False, balance=0)
    assert auto_sms.send(e, "254711000000", "hi") and phone.call_count == 51


def test_a_big_sacco_notice_pays_only_past_fifty(phone):
    start("sms")
    e = rich("Sacco")
    assert auto_sms.allowed(e, 120) == 120
    auto_sms.sent(e, 120)
    assert bal(e) == 930


def test_sms_are_free_and_only_counted_before_the_day(phone):
    e = rich("Farm", 0, topped=False)
    auto_sms.sent(e, 80)
    assert auto_sms.allowed(e, 500) == 500 and bal(e) == 0
    assert charges.would_have("sms") == {"tokens": D("30.00"), "businesses": 1}


def test_a_failed_sms_costs_nothing():
    start("sms")
    e = rich("Salon")
    auto_sms.sent(e, 50)
    with mock.patch("core.utils.send_sms", return_value=(["down"], None)):
        assert auto_sms.send(e, "254711000000", "hi") == ["down"]
    assert bal(e) == 1000


# ---------------------------------------------------------------- welcome tokens and paid services

def welcomed(kind="GeneralWholesaler"):
    e = shop(kind)
    return services.grant_welcome(e).entity


def test_only_200_welcome_tokens_go_to_paid_services():
    e = welcomed()
    assert services.service_problem(e, "BROADCAST_SMS", units=200) is None
    assert "Up to 200" in services.service_problem(e, "BROADCAST_SMS", units=201)
    assert services.service_problem(e, "JOB_ADVERT", units=5) is None  # costs WaziPOS nothing
    services.charge_service(e, "BROADCAST_SMS", "b1", units=200)
    assert services.service_problem(e, "IPRS_CHECK")
    assert services.can_operate(e)[0]


def test_bought_tokens_are_all_usable_and_not_handed_back_at_expiry():
    e = welcomed()  # 8,000 welcome tokens
    w = services.wallet_for(e)
    w.balance += 1000
    w.save()
    services.add_lot(w, D(1000))
    assert services.spendable_on_service(w, "BROADCAST_SMS") == 1200
    services.charge_service(e, "BROADCAST_SMS", "b1", units=700)  # 200 welcome + 500 bought
    w = services.wallet_for(e)
    assert services.spendable_on_service(w, "BROADCAST_SMS") == 500
    assert services.welcome_remaining(w) == 7800 and services.lots_left(w)[0][1] == 500


def test_welcome_tokens_from_before_have_no_limit():
    e = welcomed()
    TokenLedger.objects.filter(entity=e, kind="WELCOME").update(reference="WELCOME")
    assert services.service_problem(e, "BROADCAST_SMS", units=5000) is None


# ---------------------------------------------------------------- no tokens must not lock out who was never charged

def test_uncharged_kinds_are_not_locked_out():
    for kind in ("Realty", "Parking", "InternetServiceProvider", "EventOrganizer", "Sacco", "Courier"):
        assert services.can_operate(shop(kind))[0], kind
    for kind in ("GeneralRetailer", "Farm", "TransportCompany"):
        assert not services.can_operate(shop(kind))[0], kind


def test_once_charged_it_needs_tokens_like_any_business():
    start("rent")
    e = rich("Realty", 10, topped=False)
    services.meter(e, "RENT_PAYMENT", 10000, "p1", "p1")
    assert bal(e) == -10 and not services.can_operate(e)[0]
    assert services.meter(e, "RENT_PAYMENT", 10000, "p2", "p2")  # the next tenant still pays


# ---------------------------------------------------------------- the switch and the notice

def test_the_date_must_leave_the_notice_period():
    key = "billing.start.rent"
    soon, ok = timezone.localdate() + timedelta(days=29), timezone.localdate() + timedelta(days=30)
    with pytest.raises(system_settings.SettingError):
        system_settings._clean(key, soon.isoformat())
    assert system_settings._clean(key, ok.isoformat()) == ok.isoformat() and system_settings._clean(key, "") is None
    out = {s["key"]: s for s in system_settings.all_out()["settings"]}
    assert out[key]["is_on"] is False and out[key]["first_day"] == ok.isoformat() and out[key]["would_have"]["tokens"] == "0.00"
    assert out["billing.start.shops"]["would_have"] is None


def test_businesses_are_told_once_per_date(sent):  # noqa: F811
    e = rich("Realty")
    services.meter(e, "RENT_PAYMENT", 10000, "p1", "p1")
    shop("GeneralRetailer")
    assert charges.tell_daily() == 0
    start("rent", 30)
    assert charges.tell_daily() == 1 and charges.tell_daily() == 0
    assert "about 20 tokens" in sent[-1][1]
    start("rent", 40)
    assert charges.tell_daily() == 1
