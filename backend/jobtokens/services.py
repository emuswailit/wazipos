# jobtokens/services.py: jobs paid for with a PERSON's own tokens (Omaria, 2026-12-31).
#
# WaziPOS earns from tokens here instead of a share of the fare, so riders and vehicle owners keep
# everything they collect, cash included. The tokens are the ones people already have: their own
# balance (aiconsole.UserTokenWallet), which WaziPOS AI uses too. Each lot of
# tokens lasts billing.pricing.TOKEN_DAYS (aiconsole/lots.py), working or not, and is bought with
# BuyUserTokens (M-Pesa, Airtel or the WaziPOS wallet). Business tokens (billing/) are not touched.
#
# Each service (boda rides, pickups and lorries) keeps its own price and on/off switch and calls:
#
#   short(user, amount)                      how many tokens are missing, 0 when there are enough
#   charge(user, service, job, amount)       once per job; NotEnough when the balance is too low
#   give_back(service, job, reason)          the whole charge back, once
#   returns_in_month(user, service, reason)  how often that happened this month
#   grant_free(user, service, amount, key)   once per person and service, and once per key (a plate)
#   free_waiting(user, service, key)         whether they can still get those

from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from aiconsole import lots
from aiconsole.models import UserTokenLedger, UserTokenWallet
from aiconsole.services import user_wallet

Kind = UserTokenLedger.Kind
ZERO = Decimal("0")
MAX_ADJUST = 10_000


class TokenError(Exception):
    """Something the person can be told."""

    def __init__(self, message, code=""):
        super().__init__(message)
        self.message, self.code = message, code


class NotEnough(TokenError):
    def __init__(self, short_by, has):
        super().__init__(f"You need {plain(short_by)} more tokens. You have {plain(has)}.", "TOKENS")
        self.short, self.balance = short_by, has


def plain(x):
    """5.00 is shown as 5."""
    x = Decimal(str(x)).quantize(Decimal("0.01"))
    return str(x.quantize(Decimal("1"))) if x == x.to_integral_value() else str(x)


def _tokens(x):
    x = Decimal(str(x)).quantize(Decimal("0.01"))
    if x < 0:
        raise ValueError("tokens can't be negative here")
    return x


def _key(*parts):
    return ":".join(str(p) for p in parts)[:160]


def balance(user):
    w = UserTokenWallet.objects.filter(user=user).first()
    return lots.settle(w).balance if w else ZERO


def expiry(user):
    """{days, tokens, expires_at}: how long tokens last, and the next of theirs to expire."""
    return lots.summary(UserTokenWallet.objects.filter(user=user).first())


def use_by():
    """The date tokens given or bought now expire, as text."""
    return lots.day(lots.expiry())


def short(user, amount):
    amount = _tokens(amount)
    return max(ZERO, amount - balance(user)) if amount else ZERO


def _move(wallet, kind, tokens, meter, note, key=None, reference=""):
    return lots.move(wallet, kind, tokens, meter=meter[:30], list_tokens=abs(tokens), reference=str(reference)[:120], idem_key=key, note=str(note)[:255])


# ---------------------------------------------------------------- jobs

def charge(user, service, job, amount, note=""):
    """
    Take a job's tokens, once. Asked again for the same job, the first entry is the answer. Call it in
    the transaction that gives the job, so both happen or neither does.
    """
    amount = _tokens(amount)
    if not amount:
        return None
    key = _key("JOB", service, job)
    with transaction.atomic():
        w = user_wallet(user, lock=True)
        done = UserTokenLedger.objects.filter(idem_key=key).first()
        if done is not None:
            return done
        if w.balance < amount:
            raise NotEnough(amount - w.balance, w.balance)
        return _move(w, Kind.USAGE, -amount, service, note, key, job)


def give_back(service, job, reason="", note=""):
    """The whole charge back to the person who paid it, once, never already expired. None when nothing was charged or it already came back."""
    paid = UserTokenLedger.objects.filter(idem_key=_key("JOB", service, job)).select_related("user").first()
    if paid is None:
        return None
    key = _key("BACK", service, job)
    with transaction.atomic():
        w = user_wallet(paid.user, lock=True)
        if UserTokenLedger.objects.filter(idem_key=key).exists():
            return None
        return lots.refund(w, paid, meter=f"{service}:{reason}"[:30], list_tokens=-paid.tokens, reference=str(job)[:120], idem_key=key,
                           note=str(note or "Tokens given back")[:255])


def returns_in_month(user, service, reason=""):
    start = timezone.localtime().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    qs = UserTokenLedger.objects.filter(user=user, kind=Kind.REFUND, created__gte=start)
    return qs.filter(meter=f"{service}:{reason}"[:30]).count() if reason else qs.filter(meter__startswith=f"{service}:").count()


def _free(user, service, key):
    """(ledger meter, idem key, the rows that mean they were already given)."""
    key = "".join(str(key or "").split()).upper()
    meter, idem = f"FREE_{service}"[:30], _key("FREE", service, key or f"user:{user.pk}")
    return meter, idem, UserTokenLedger.objects.filter(Q(user=user, meter=meter) | Q(idem_key=idem))


def free_waiting(user, service, key=""):
    """True while this person (and plate) can still be given their free tokens."""
    return not _free(user, service, key)[2].exists()


def grant_free(user, service, amount, key=""):
    """Free tokens to start with: once per person and service, and once per `key` (a number plate)."""
    amount = _tokens(amount)
    if not amount:
        return None
    meter, idem, had = _free(user, service, key)
    if had.exists():
        return None
    try:
        with transaction.atomic():
            w = user_wallet(user, lock=True)
            if had.all().exists():
                return None
            return _move(w, Kind.BONUS, amount, meter, "Free tokens to start with", idem)
    except IntegrityError:  # the same plate, at the same moment
        return None


def adjust(admin, user, tokens, note):
    """A WaziPOS admin gives or takes tokens, with a reason."""
    note = " ".join(str(note or "").split())[:180]
    try:
        tokens = Decimal(str(tokens))
        tokens = tokens.quantize(Decimal("0.01")) if tokens.is_finite() else ZERO
    except (InvalidOperation, ValueError):
        tokens = ZERO
    if not tokens or abs(tokens) > MAX_ADJUST:
        raise TokenError(f"Enter the tokens to give or take, up to {MAX_ADJUST:,}")
    if not note:
        raise TokenError("Say why: it stays on the record")
    with transaction.atomic():
        w = user_wallet(user, lock=True)
        if tokens < 0 and w.balance + tokens < 0:
            raise TokenError(f"They only have {plain(w.balance)} tokens")
        return _move(w, Kind.ADJUST, tokens, "ADMIN", note, reference=f"admin:{admin.pk}")


# ---------------------------------------------------------------- figures

def figures(start, end, service):
    """A service's tokens used, given back and given free in [start, end); and what people bought (one balance for every service)."""
    from subscriptions.models import SubscriptionPayment

    rows = UserTokenLedger.objects.filter(created__gte=start, created__lt=end)
    total = lambda q: rows.filter(q).aggregate(t=Sum("tokens"))["t"] or ZERO  # noqa: E731
    sold = SubscriptionPayment.objects.filter(purpose="USER_TOKENS", status="SUCCESS", created__gte=start, created__lt=end).aggregate(t=Sum("tokens"), kes=Sum("amount"))
    return {
        "used": plain(-total(Q(kind=Kind.USAGE, meter=service))), "returned": plain(total(Q(kind=Kind.REFUND, meter__startswith=f"{service}:"))),
        "free": plain(total(Q(kind=Kind.BONUS, meter=f"FREE_{service}"[:30]))), "sold": plain(sold["t"] or 0), "sold_kes": str(sold["kes"] or 0),
    }
