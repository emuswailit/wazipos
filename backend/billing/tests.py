# billing/tests.py: pytest billing (every kind of token expiring).

import itertools
from datetime import timedelta
from decimal import Decimal
from unittest import mock

import pytest
from django.utils import timezone

from aiconsole import lots
from aiconsole.models import UserTokenLedger, UserTokenLot, UserTokenWallet
from aiconsole.services import credit_user_topup, user_wallet
from authentication.models import Entities, Users
from billing import pricing, services
from billing.models import TokenLedger, TokenLot, TokenWallet
from jobtokens import services as job
from subscriptions.models import SubscriptionPayment

pytestmark = pytest.mark.django_db
_n = itertools.count(100)
DAYS = pricing.TOKEN_DAYS


@pytest.fixture(autouse=True)
def sent(settings, monkeypatch):
    """What people are told, instead of sending it."""
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    out = []
    monkeypatch.setattr("core.notify.later", lambda f: f())
    monkeypatch.setattr("core.notify._deliver", lambda people, subject, lines, *a: out.append((subject, " ".join(lines))))
    return out


def person(**extra):
    n = next(_n)
    return Users.objects.create(first_name="Asha", last_name="Test", email=f"b{n}@example.com", phone=f"254711000{n}", is_active=True, **extra)


def shop(kind="GeneralRetailer"):
    e = Entities.objects.create(title=f"Shop {next(_n)}", owner=person(), entity_type=kind)
    TokenLedger.objects.filter(entity=e).delete()
    TokenLot.objects.filter(entity=e).delete()
    TokenWallet.objects.filter(entity=e).delete()
    return e


def paid(entity, tokens, amount=None, purpose="TOKENS", owner=None):
    return SubscriptionPayment.objects.create(reference_number=f"R{next(_n)}", amount=amount or tokens, tokens=tokens, months=1, purpose=purpose,
                                              entity=entity, owner=owner or entity.owner, status="PENDING")


def later(**by):
    return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(**by))


def held(entity):
    return services.current_wallet(entity).balance


def use(entity, tokens):
    w = services.wallet_for(entity)
    w.balance -= tokens
    w.save()
    TokenLedger.objects.create(wallet=w, entity=entity, kind="USAGE", tokens=-tokens, balance_after=w.balance)


def test_one_setting_for_every_token():
    assert pricing.TOKEN_DAYS == pricing.TOPUP_DAYS == pricing.WELCOME_DAYS == DAYS == 30
    assert pricing.catalogue("GeneralRetailer")["token_days"] == 30 and lots.summary(None)["days"] == 30


# ---------------------------------------------------------------- business tokens

def test_bought_tokens_last_30_days_from_payment():
    e = shop()
    services.credit_topup(paid(e, 630, 600))
    with later(days=DAYS - 1, hours=23):
        assert held(e) == 630
    with later(days=DAYS, minutes=1):
        assert services.can_operate(e)  # reading is enough: no need to wait for the morning
        assert held(e) == 0 and TokenLedger.objects.get(kind="TOPUP_EXPIRED").tokens == -630


def test_oldest_business_tokens_go_first():
    e = shop()
    services.credit_topup(paid(e, 100))
    with later(days=3):
        services.credit_topup(paid(e, 300))
    use(e, 60)
    with later(days=DAYS, minutes=1):
        assert held(e) == 300


def test_free_business_tokens_expire_too(sent):
    boss = person(is_superuser=True, is_staff=True)
    e, other = shop(), shop("GeneralManufacturer")
    with mock.patch.object(services, "is_platform_admin", return_value=True):
        services.adjust(boss, {"entity": str(e.pk), "tokens": 40, "note": "Gift"})
    services.send_trial_tokens(boss, {"entity": str(e.pk), "tokens": 50})
    services.grant_welcome(other)
    assert held(e) == 90 and held(other) == 25000
    with later(days=DAYS, minutes=1):
        assert held(e) == 0 and held(other) == 0


def test_business_tokens_from_before_keep_their_promise():
    e = shop()
    w = services.wallet_for(e)
    w.balance = 180  # 80 with no date and 100 sold with 45 days
    w.save()
    TokenLot.objects.create(wallet=w, entity=e, tokens=100, expires_at=timezone.now() + timedelta(days=45))
    with later(days=44):
        assert held(e) == 180
    with later(days=46):
        assert held(e) == 80


def test_business_is_told_a_day_before_and_when_they_go(sent):
    e = shop()
    services.credit_topup(paid(e, 300))
    sent.clear()
    with later(days=20):
        services.topup_daily()
    assert not sent
    with later(days=DAYS - 4):
        services.topup_daily()
    assert "in 5 days" in sent.pop()[1]
    with later(days=DAYS - 1, hours=2):
        services.topup_daily()
        services.topup_daily()
    assert len(sent) == 1 and "tomorrow" in sent[0][1]
    with later(days=DAYS, hours=2):
        held(e)  # taken back by a sale before the morning run
        services.topup_daily()
        services.topup_daily()
    assert len(sent) == 2 and "300.00 unused tokens" in sent[1][1]


def test_sales_left_never_runs_past_the_expiry():
    e = shop()
    services.credit_topup(paid(e, 600))
    use(e, 14)
    e.owner.entity = e
    with mock.patch.object(services, "is_entity_admin", return_value=True):
        s = services.status(e.owner)
    assert s["days_left"] == DAYS - 1 and s["topups"][0]["days_left"] == DAYS


# ---------------------------------------------------------------- a person's own tokens

def give(user, tokens):
    return job.adjust(person(), user, tokens, "Test")


def test_personal_tokens_last_30_days_oldest_first(sent):
    u, e = person(), shop()
    credit_user_topup(paid(e, 100, purpose="USER_TOKENS", owner=u))
    assert "Use them by" in sent[-1][1]
    with later(days=3):
        give(u, 30)
    job.charge(u, "BODA", "ride1", 60)
    assert user_wallet(u).balance == 70
    with later(days=DAYS, minutes=1):
        assert job.balance(u) == 30
        assert job.expiry(u)["tokens"] == "30.00"
    assert UserTokenLedger.objects.get(kind="EXPIRED").tokens == -40


def test_personal_tokens_from_before_never_expire_and_go_last():
    u = person()
    UserTokenWallet.objects.create(user=u, balance=50)
    give(u, 20)
    job.charge(u, "BODA", "a", 30)
    assert job.expiry(u)["tokens"] is None
    with later(days=400):
        assert job.balance(u) == 40


def test_given_back_tokens_are_never_expired():
    u = person()
    UserTokenWallet.objects.create(user=u, balance=5)
    give(u, 10)
    job.charge(u, "BODA", "a", 12)  # 10 with a date, 2 without
    with later(days=DAYS + 2):
        job.give_back("BODA", "a", "CANCELLED")
        assert job.give_back("BODA", "a", "CANCELLED") is None
        assert job.balance(u) == 15
    with later(days=2 * DAYS + 1, hours=23):
        assert job.balance(u) == 15
    with later(days=2 * DAYS + 2, minutes=1):
        assert job.balance(u) == 5


def test_tokens_that_pay_off_a_debt_are_used():
    u = person()
    UserTokenWallet.objects.create(user=u, balance=-15)
    give(u, 20)
    assert UserTokenLot.objects.get().left == 5


def test_people_are_reminded_once_a_day_before(sent):
    u = person()
    give(u, 10)
    give(u, 5)
    with later(days=4):
        assert lots.daily() == 0
    with later(days=DAYS - 1, hours=2):
        assert lots.daily() == 1 and lots.daily() == 0
    assert "15 of your WaziPOS tokens" in sent[-1][1]
    with later(days=DAYS, hours=2):
        lots.daily()
    assert UserTokenWallet.objects.get().balance == 0
