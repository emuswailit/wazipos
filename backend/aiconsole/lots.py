# aiconsole/lots.py: when a person's own tokens expire (Omaria, 2026-12-31: all tokens last 30 days).
#
# Tokens that come in together are one UserTokenLot, good for billing.pricing.TOKEN_DAYS from then.
# Every change to a person's balance goes through move(), which keeps the lots right:
#   in      a new lot
#   out     from the lot that expires first; tokens with no date (held before lots) last
#   back    refund(): a charge's tokens return with at least TOKEN_DAYS to use them; ones that had no
#           date still have none
# Due lots are taken back when the balance is read (settle) and every morning (daily).

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from aiconsole.models import UserTokenLedger, UserTokenLot, UserTokenWallet
from billing import pricing

ZERO = Decimal("0")
Kind = UserTokenLedger.Kind


def expiry():
    return timezone.now() + timedelta(days=pricing.TOKEN_DAYS)


def day(d):
    return timezone.localtime(d).strftime("%d %b %Y")


def _held(wallet):
    return UserTokenLot.objects.filter(wallet=wallet, left__gt=0).order_by("expires_at", "created")


def _entry(wallet, kind, tokens, **fields):
    wallet.balance = pricing.q(wallet.balance + tokens)
    wallet.save(update_fields=["balance", "updated"])
    return UserTokenLedger.objects.create(wallet=wallet, user_id=wallet.user_id, kind=kind, tokens=tokens, balance_after=wallet.balance, **fields)


def _add(wallet, tokens, expires_at):
    """After the balance went up. Tokens that only paid off a balance below zero are already used."""
    tokens = min(pricing.q(tokens), wallet.balance)
    if tokens > 0:
        UserTokenLot.objects.create(wallet=wallet, tokens=tokens, left=tokens, expires_at=expires_at)


def _take(wallet, tokens):
    """[[expiry, tokens]] taken from lots. What they don't cover comes out of the tokens with no date."""
    taken = []
    for lot in _held(wallet):
        part = min(lot.left, tokens)
        if part <= 0:
            break
        tokens -= part
        lot.left -= part
        lot.save(update_fields=["left"])
        taken.append([lot.expires_at.isoformat(), str(part)])
    return taken


def move(wallet, kind, tokens, **fields):
    """Add or take tokens, with the wallet locked (aiconsole.services.user_wallet(user, lock=True)).
    `fields` go on the ledger entry, which is returned."""
    tokens = pricing.q(tokens)
    if tokens < 0:
        return _entry(wallet, kind, tokens, from_lots=_take(wallet, -tokens), **fields)
    entry = _entry(wallet, kind, tokens, **fields)
    _add(wallet, tokens, expiry())
    return entry


def refund(wallet, paid, **fields):
    """Give back everything the ledger entry `paid` took."""
    entry = _entry(wallet, Kind.REFUND, -paid.tokens, **fields)
    dated = sum((Decimal(t) for _, t in paid.from_lots or []), ZERO)
    if dated:
        _add(wallet, dated, max([expiry(), *(timezone.datetime.fromisoformat(at) for at, _ in paid.from_lots)]))
    return entry


def expire(wallet):
    """Take back what is due from a locked wallet."""
    now = timezone.now()
    for lot in _held(wallet).filter(expires_at__lte=now):
        _entry(wallet, Kind.EXPIRED, -lot.left, reference=str(lot.pk), idem_key=f"UEXPIRED:{lot.pk}",
               note=f"Unused tokens from {day(lot.created)} expired")
        lot.expired_tokens, lot.left = lot.left, ZERO
        lot.save(update_fields=["expired_tokens", "left"])
    return wallet


def settle(wallet):
    """The wallet (not locked) with everything due taken back."""
    if not _held(wallet).filter(expires_at__lte=timezone.now()).exists():
        return wallet
    with transaction.atomic():
        return expire(UserTokenWallet.objects.select_for_update().get(pk=wallet.pk))


def summary(wallet):
    """For the screens: how long tokens last, and the next ones to expire (all that go on that day)."""
    held = list(_held(wallet)) if wallet else []
    out = {"days": pricing.TOKEN_DAYS, "tokens": None, "expires_at": None}
    if held:
        first = timezone.localdate(held[0].expires_at)
        out.update(tokens=f"{sum(x.left for x in held if timezone.localdate(x.expires_at) == first):.2f}", expires_at=held[0].expires_at.isoformat())
    return out


def daily():
    """Every morning: take back what is due, then remind people about a day before the rest goes."""
    from core.notify import deliver_to_users, later

    now = timezone.now()
    for w in UserTokenWallet.objects.filter(lots__left__gt=0, lots__expires_at__lte=now).distinct():
        settle(w)
    soon = UserTokenLot.objects.filter(left__gt=0, reminded_at__isnull=True, expires_at__gt=now, expires_at__lte=now + timedelta(hours=29))
    sent = 0
    for w in UserTokenWallet.objects.filter(lots__in=soon).select_related("user").distinct():
        mine = soon.filter(wallet=w)
        tokens, first = mine.aggregate(t=Sum("left"))["t"], mine.order_by("expires_at").first()
        if first is None:
            continue
        mine.update(reminded_at=now)
        amount = f"{tokens:,.2f}".removesuffix(".00")
        ends = timezone.localtime(first.expires_at)
        lines = [f"{amount} of your WaziPOS tokens expire from {ends:%a %d %b} at {ends:%H:%M}.", "Use them before then. Tokens are used oldest first."]
        later(lambda u=w.user, ls=lines: deliver_to_users([u], "Your tokens expire soon", ls, email=False, push=True, data={"type": "user_tokens"}))
        sent += 1
    return sent
