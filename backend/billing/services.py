# billing/services.py — WaziPOS Tokens: wallet, metering, top-ups, the access gate.
#
# How a business is billed (see pricing.py for the numbers):
#   SETUP    signed up, waiting for WaziPOS to approve it: can set up (stock,
#            staff, payout account) and orders are recorded at 0 tokens.
#   LEGACY   an old monthly subscription is still running: orders covered.
#   TOKENS   pay per use from the wallet. A small overdraft keeps the till
#            working; past it (after a first top-up) the business must top up.
#
# There is no free trial: approval credits WELCOME tokens (pricing.welcome_tokens),
# spent before bought ones; what is left of them TOKEN_DAYS later expires
# (welcome_remaining / expire_welcome). Sales made offline are recorded at 0 tokens.
#
# Every token expires (Omaria, 2026-12-17 and 2026-12-31): each top-up (with its pack bonus) and each
# gift is a TokenLot (add_lot) valid pricing.TOKEN_DAYS. Spending order: welcome tokens, then tokens
# with no date (gifts and adjustments from before 2026-12-31), then lots oldest first; what is left of
# a lot when it is due is taken back (lots_left / expire_topups / topup_daily).
#
# Usage is metered from successful order payments (billing/signals.py), once per
# payment (idem_key), charged to the SELLING business.

from core.access import is_entity_super_admin  # current business + its type; superusers act as its admin
from authentication.pii import pii_q
import string
from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone

from billing import pricing
from utils.logging import create_log
from billing.models import TokenLedger, TokenLot, TokenWallet


def _name(entity):
    """The business name for messages: all-caps names ("TEST BOUTIQUE") in title case,
    mixed-case names ("WaziMart") exactly as typed. Mirrors frontend utils/displayName.ts."""
    title = str(getattr(entity, "title", "") or "").strip()
    if not title or any(c.islower() for c in title):
        return title
    return string.capwords(title.lower())

USAGE_KINDS = (TokenLedger.Kind.USAGE, TokenLedger.Kind.COVERED)


class BillingError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = list(errors or [message])


# ---------------------------------------------------------------- helpers

def _now():
    return timezone.now()


def _month_start(now=None):
    now = timezone.localtime(now or _now())
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _s(x):
    return str(pricing.q(x))


def is_entity_admin(user, entity):
    if not user or not getattr(user, "is_authenticated", False) or not entity:
        return False
    if getattr(entity, "owner_id", None) == user.pk or getattr(entity, "administrator_id", None) == user.pk:
        return True
    return is_entity_super_admin(user, entity)


def staff_blocked_message(entity):
    """What other staff see when the business can't operate: no balances, no buying — just who to ask."""
    return f"Selling at {_name(entity) or 'this business'} is paused for now. Contact your administrator."


def reason_for(user, entity, reason):
    """The refusal in words for this person: the full reason for owners/admins, a polite note for staff.
    Out of tokens, everyone but the owner and administrator is staff (billing/outage.py)."""
    from billing.outage import is_employee

    if reason and is_employee(user, entity):
        return staff_blocked_message(entity)
    if not reason or is_entity_admin(user, entity) or is_platform_admin(user):
        return reason
    return staff_blocked_message(entity)


def is_platform_admin(user):
    return bool(user and getattr(user, "is_authenticated", False) and (user.is_superuser or user.is_staff))


def wallet_for(entity, lock=False):
    w, _ = TokenWallet.objects.get_or_create(entity=entity, defaults={"low_balance_at": pricing.LOW_BALANCE_TOKENS})
    if lock:
        w = TokenWallet.objects.select_for_update().get(pk=w.pk)
    return w


def _subscription(entity, kind=None):
    from subscriptions.models import Subscription

    qs = Subscription.objects.filter(entity=entity, end_date__gt=_now())
    if kind:
        qs = qs.filter(type=kind)
    return qs.order_by("-end_date").first()


def approval_status(entity):
    """SETUP / PENDING / APPROVED / REJECTED, or None for businesses that never
    went through self sign-up (created by admins or agents)."""
    try:
        from onboarding.models import EntityApprovals

        row = EntityApprovals.objects.filter(entity=entity).only("status").first()
        return row.status if row else None
    except Exception:
        return None


def mode_of(entity, wallet=None):
    if getattr(entity, "entity_type", None) in pricing.BILLING_EXEMPT:
        return "EXEMPT"
    if _subscription(entity, "PAID"):
        return "LEGACY"
    if approval_status(entity) in ("SETUP", "PENDING", "REJECTED"):
        return "SETUP"
    return "TOKENS"


def can_operate(entity):
    """The access gate (retail_permissions.EntitySubscriptionPermission). Returns (ok, reason)."""
    if entity is None:
        return False, "You are not working in any business"
    if getattr(entity, "is_active", True) is False:
        return False, f"{_name(entity)} has been deactivated by WaziPOS. Contact WaziPOS support."
    wallet = current_wallet(entity)
    m = mode_of(entity, wallet)
    if m in ("LEGACY", "SETUP", "EXEMPT"):
        return True, ""
    if wallet.balance > 0:
        return True, ""
    from billing import charges

    if charges.not_charged_yet(entity):
        return True, ""  # its work has never cost tokens: having none locks nobody out
    if wallet.has_topped_up and wallet.balance > -pricing.OVERDRAFT_TOKENS:
        return True, ""
    if wallet.welcome_granted_at and not wallet.has_topped_up:
        return False, f"{_name(entity)}'s welcome tokens are used up or have expired. Buy WaziPOS tokens to keep selling (Billing)."
    return False, f"{_name(entity)} has no WaziPOS tokens left. Top up from Billing to keep selling."


# ---------------------------------------------------------------- sign-in and offline gates

def offline_holder_id(entity):
    """The one person whose device may work offline for the business: its administrator, else
    its owner. One account signs in on one device at a time, so that is one device."""
    return getattr(entity, "administrator_id", None) or getattr(entity, "owner_id", None)


def request_device_id():
    """The desktop app's device id on the current request (X-Device-Id), or ""."""
    try:
        from authentication.utils.sessions import device_id_of
        from core.current_request import get_current_request

        request = get_current_request()
        return device_id_of(request) if request is not None else ""
    except Exception:
        return ""


def is_shop_device(entity, device_id):
    """`device_id` is a desktop the business's admin approved as its shop device."""
    if entity is None or not device_id:
        return False
    from authentication.models import ShopDevices

    return ShopDevices.objects.filter(entity=entity, device_id=device_id, revoked_at__isnull=True).exists()


def can_work_offline(user, entity=None, device_id=None):
    """May this person, on this device, work offline for the business now? Its offline devices
    always (offline_device); while the business is out of tokens every employee too: cash sales
    kept on their device until tokens are bought (user rule, 2026-12-30)."""
    entity = entity if entity is not None else getattr(user, "entity", None)
    if offline_device(user, entity, device_id):
        return True
    from billing.outage import is_employee, out_of_tokens

    return bool(entity is not None and getattr(user, "entity_id", None) == entity.pk
                and is_employee(user, entity) and out_of_tokens(entity))


def offline_device(user, entity=None, device_id=None):
    """The business's own offline devices: its administrator's (else owner's), and its approved
    shop desktop whoever works on it.
    `device_id`: the device to judge (default: the current request's X-Device-Id)."""
    entity = entity if entity is not None else getattr(user, "entity", None)
    if entity is None or not getattr(user, "pk", None):
        return False
    if offline_holder_id(entity) == user.pk:
        return True
    did = request_device_id() if device_id is None else device_id
    return bool(getattr(user, "entity_id", None) == entity.pk and is_shop_device(entity, did))


def sign_in_problem(user):
    """Why `user` may not sign in now, or None. Signing in to a business needs it to have tokens
    (or need none). Its owner / admins still sign in (to buy them), and so does anyone on its
    approved shop desktop (cash sales are kept on the device until tokens are bought)."""
    entity = getattr(user, "entity", None)
    if entity is None:
        return None
    # The platform's own business ("Default") is where every new sign-up and shopper sits.
    # They're not its staff, so its token balance must never keep them out.
    if str(getattr(entity, "entity_type", "") or "").lower() == "default":
        return None
    ok, _reason = can_operate(entity)
    if ok or is_entity_admin(user, entity) or is_platform_admin(user) or offline_device(user, entity):
        return None
    return (f"Sorry, {_name(entity) or 'this business'} has no WaziPOS tokens, so its staff can't sign in. "
            "Contact your administrator.")


def offline_problem(user, entity, made_at=None):
    """Why sales made offline can't be sent now, or None. Taken from the business admin's device and
    its approved shop desktop, and from employees when made (`made_at`, the device's time) while the
    business was out of tokens or within a day after. Sending needs tokens: the sales are free."""
    if entity is None:
        return "You are not working in any business"
    from billing.outage import is_employee, was_out

    if not can_work_offline(user, entity) and not (
        getattr(user, "entity_id", None) == entity.pk and is_employee(user, entity) and was_out(entity, made_at)
    ):
        try:  # the business's admins are told (once a day per person)
            from authentication.utils.unsent_alerts import refused

            refused(user, entity)
        except Exception:
            pass
        return (f"Only {_name(entity) or 'the business'}'s admin's device and its approved shop desktop can sell offline. "
                "This sale wasn't sent: make it again while online.")
    ok, reason = can_operate(entity)
    if not ok:
        return (reason or "This business has no WaziPOS tokens.") + " Your offline sales stay on this device and are sent once tokens are bought."
    return None


# ---------------------------------------------------------------- metering

def _month_usage(entity, now=None):
    from billing import charges

    # Work that is still free (billing/charges.py) is recorded, but isn't part of the month's figures.
    rows = (TokenLedger.objects.filter(entity=entity, kind__in=USAGE_KINDS, created__gte=_month_start(now))
            .exclude(meter__in=charges.off_meters()))
    agg = rows.aggregate(charged=Sum("tokens"), listed=Sum("list_tokens"), value=Sum("order_value"))
    orders = rows.exclude(order_ref="").values("order_ref").distinct().count()
    return {
        "orders": orders,
        "charged": -(agg["charged"] or Decimal("0")),
        "listed": agg["listed"] or Decimal("0"),
        "value": agg["value"] or Decimal("0"),
    }


def meter(entity, meter_code, value, reference, order_ref="", note="", free=None):
    """Record one successful order payment against the selling business. Idempotent.
    `free`: record it at 0 tokens with this note (a sale made offline: offline selling is free).
    Never raises into the payment flow — returns the ledger row or None."""
    if entity is None or meter_code not in pricing.METERS:
        return None
    if entity.entity_type in pricing.BILLING_EXEMPT:
        return None  # not billed: nothing recorded, nothing charged
    from billing import charges

    if not charges.meter_on(meter_code):
        free = free or "Free for now"
    key = f"USE:{meter_code}:{reference}"
    if TokenLedger.objects.filter(idem_key=key).exists():
        return None
    try:
        with transaction.atomic():
            wallet = wallet_for(entity, lock=True)
            m = mode_of(entity, wallet)
            usage = _month_usage(entity)
            first = not (order_ref and TokenLedger.objects.filter(entity=entity, meter=meter_code, order_ref=str(order_ref)).exists())
            listed = pricing.price(meter_code, value, usage["orders"], first)
            kind, charge = TokenLedger.Kind.USAGE, listed
            if free:
                kind, charge, note = TokenLedger.Kind.COVERED, Decimal("0"), free
            elif m == "LEGACY":
                kind, charge, note = TokenLedger.Kind.COVERED, Decimal("0"), note or "Covered by your monthly subscription"
            elif m == "SETUP":
                kind, charge, note = TokenLedger.Kind.COVERED, Decimal("0"), note or "Before approval"
            else:
                cap = pricing.monthly_cap(entity.entity_type)
                room = max(Decimal("0"), cap - usage["charged"])
                if room <= 0:
                    kind, charge, note = TokenLedger.Kind.COVERED, Decimal("0"), note or "Monthly ceiling reached: free for the rest of the month"
                elif charge > room:
                    charge = room
            wallet.balance = pricing.q(wallet.balance - charge)
            wallet.save(update_fields=["balance", "updated"])
            row = TokenLedger.objects.create(
                wallet=wallet, entity=entity, kind=kind, meter=meter_code, tokens=-charge, list_tokens=listed,
                balance_after=wallet.balance, order_value=pricing.q(value), order_ref=str(order_ref or "")[:64],
                reference=str(reference)[:120], idem_key=key, note=note[:255],
            )
    except IntegrityError:
        return None  # counted already by a parallel signal
    if row.kind == TokenLedger.Kind.USAGE:
        transaction.on_commit(lambda: _maybe_alert(wallet.pk))
    return row


def service_cost(entity, code):
    """Tokens a paid service costs this business (0 when it isn't charged)."""
    if entity is None or code not in pricing.SERVICES or entity.entity_type == "Default":
        return Decimal("0")
    if entity.entity_type in pricing.SERVICE_EXEMPT and code not in pricing.UNIVERSAL_SERVICES:
        return Decimal("0")
    return pricing.SERVICES[code][1]


def _costly():
    return Q(meter__in=pricing.COSTLY_SERVICES) | Q(meter__startswith="AI_")


def _welcome_limit(w):
    """How many of this business's welcome tokens may go to services WaziPOS pays for (SMS, ID checks,
    AI), or None: welcome tokens given before there was a limit have none."""
    if not w.welcome_granted_at or w.welcome_expired_at:
        return None
    ref = TokenLedger.objects.filter(idem_key=f"WELCOME:{w.entity_id}").values_list("reference", flat=True).first() or ""
    return Decimal(ref.split(":")[1]) if ref.startswith("WELCOME:") else None


def spendable_on_service(w, code=""):
    """Tokens this business can use on a paid service now. Welcome tokens past the limit are kept for
    its orders; tokens it bought are all usable, and the overdraft once it has topped up."""
    room = w.balance + (pricing.OVERDRAFT_TOKENS if w.has_topped_up else Decimal("0"))
    limit = _welcome_limit(w) if code in pricing.COSTLY_SERVICES or code.startswith("AI_") else None
    if limit is None:
        return room
    used = -(TokenLedger.objects.filter(_costly(), entity_id=w.entity_id, created__gte=w.welcome_granted_at, tokens__lt=0)
             .aggregate(t=Sum("tokens"))["t"] or Decimal("0"))
    kept = welcome_remaining(w) - max(Decimal("0"), limit - used)
    return room if kept <= 0 else w.balance - kept


def service_problem(entity, code, units=1):
    """Why this business can't pay for the service now (`units` uses of it), or None."""
    cost = service_cost(entity, code) * Decimal(str(units))
    if cost <= 0:
        return None
    wallet = wallet_for(entity)
    room = spendable_on_service(wallet, code)
    if cost > room:
        label = pricing.SERVICES[code][0]
        if wallet.balance >= cost:  # only the welcome limit stands in the way
            return welcome_limit_message(entity, wallet)
        if units != 1:
            return (f"{units} × {label} cost {pricing.q(cost)} WaziPOS tokens (KES {pricing.q(cost * pricing.TOKEN_KES)}); "
                    f"{_name(entity)} has {pricing.q(wallet.balance)}. Top up from Billing.")
        article = "An" if label[:1].lower() in "aeiou" else "A"
        return (f"{article} {label} costs {pricing.q(cost)} WaziPOS tokens (KES {pricing.q(cost * pricing.TOKEN_KES)}); "
                f"{_name(entity)} has {pricing.q(wallet.balance)}. Top up from Billing.")
    return None


def welcome_limit_message(entity, w):
    return (f"Up to {_welcome_limit(w):,.0f} of {_name(entity)}'s welcome tokens can go to SMS, ID checks and WaziPOS AI. "
            "The rest are for your orders. Buy tokens in Billing to use more.")


def charge_service(entity, code, reference, note="", units=1):
    """Take a paid service's flat tokens (× units) from the business. Idempotent per reference.
    Returns the ledger row, or None when nothing is charged."""
    cost = service_cost(entity, code) * Decimal(str(units))
    if cost <= 0:
        return None
    key = f"SVC:{code}:{reference}"
    if TokenLedger.objects.filter(idem_key=key).exists():
        return None
    try:
        with transaction.atomic():
            wallet = wallet_for(entity, lock=True)
            wallet.balance = pricing.q(wallet.balance - cost)
            wallet.save(update_fields=["balance", "updated"])
            row = TokenLedger.objects.create(
                wallet=wallet, entity=entity, kind=TokenLedger.Kind.SERVICE, meter=code, tokens=-cost, list_tokens=cost,
                balance_after=wallet.balance, order_value=pricing.q(cost * pricing.TOKEN_KES), order_ref="",
                reference=str(reference)[:120], idem_key=key, note=(note or pricing.SERVICES[code][0])[:255],
            )
    except IntegrityError:
        return None
    transaction.on_commit(lambda: _maybe_alert(wallet.pk))
    return row


BURN_DAYS = 14  # pace = tokens taken out per day over this many days
NEARLY_OUT_DAYS = 3  # remind when the balance lasts about this many days or less


def daily_burn(entity, now=None):
    """Tokens this business uses a day, on average over the last BURN_DAYS (orders and paid
    services; expiries don't count)."""
    since = (now or _now()) - timedelta(days=BURN_DAYS)
    used = TokenLedger.objects.filter(
        entity=entity, created__gte=since, tokens__lt=0, kind__in=(TokenLedger.Kind.USAGE, TokenLedger.Kind.SERVICE),
    ).aggregate(t=Sum("tokens"))["t"] or Decimal("0")
    return pricing.q(-used / BURN_DAYS)


def nearly_out(w, now=None):
    """(True when the tokens are nearly used up, about how many days they last or None).
    Nearly out = at or below the business's reminder level, or lasting NEARLY_OUT_DAYS or
    less at its recent pace."""
    burn = daily_burn(w.entity, now)
    days = int(w.balance / burn) if burn > 0 and w.balance > 0 else None
    low = 0 < w.balance and (w.balance <= w.low_balance_at or (days is not None and days <= NEARLY_OUT_DAYS))
    return low, days


def _maybe_alert(wallet_pk):
    """Nearly out: email + push the admins (once a day), plus an SMS when about a day is left.
    Empty: email + SMS — they must act. Only for businesses that pay in tokens."""
    from core.notify import deliver_to_entity, later

    w = TokenWallet.objects.select_related("entity").filter(pk=wallet_pk).first()
    if not w or mode_of(w.entity, w) != "TOKENS":
        return
    now = _now()
    day_ago = now - timedelta(hours=24)
    entity = w.entity
    low, days = nearly_out(w, now)
    if w.balance <= 0 and (w.last_empty_alert_at is None or w.last_empty_alert_at < day_ago):
        TokenWallet.objects.filter(pk=w.pk).update(last_empty_alert_at=now)
        sms = f"WaziPOS: {_name(entity)} is out of tokens. Top up in the app (Billing) to keep selling."
        later(lambda: deliver_to_entity(
            entity, f"{_name(entity)} is out of WaziPOS tokens",
            [f"Your balance is {_s(w.balance)} tokens.",
             f"Sales keep working until -{_s(pricing.OVERDRAFT_TOKENS)} tokens; then the till pauses until you top up.",
             "Open Billing on WaziPOS and buy a token pack by M-Pesa or Airtel Money."],
            sms=True, sms_text=sms, push=True, data={"type": "billing"},
        ))
    elif low and (w.last_low_alert_at is None or w.last_low_alert_at < day_ago):
        TokenWallet.objects.filter(pk=w.pk).update(last_low_alert_at=now)
        pace = (f"At your recent pace they last about {days} more day{'' if days == 1 else 's'}."
                if days is not None else "")
        urgent = days is not None and days <= 1
        lines = [f"{_name(entity)} has {_s(w.balance)} WaziPOS tokens left.", pace,
                 "Top up from Billing before you run out — bigger packs carry bonus tokens."]
        later(lambda: deliver_to_entity(
            entity, f"{_name(entity)}: WaziPOS tokens nearly used up", [x for x in lines if x],
            push=True, sms=urgent, data={"type": "billing"},
            sms_text=(f"WaziPOS: {_name(entity)} has {_s(w.balance)} tokens left, about a day of sales. "
                      "Top up in the app (Billing) to keep selling.") if urgent else None,
        ))


def low_balance_daily():
    """Daily: remind every token-paying business whose tokens are nearly used up (expiries can
    bring a balance down without a sale). _maybe_alert sends at most one a day."""
    ids = TokenWallet.objects.filter(balance__gt=0, has_topped_up=True).values_list("pk", flat=True)
    welcome = TokenWallet.objects.filter(balance__gt=0, welcome_granted_at__isnull=False).values_list("pk", flat=True)
    for pk in set(ids) | set(welcome):
        try:
            _maybe_alert(pk)
        except Exception as e:  # noqa: BLE001 — one business must not stop the rest
            create_log("error", f"Token low-balance check {pk} failed: {e}")


def set_reminder(user, data):
    """Business admins: remind me when the tokens fall to {tokens} (0 = only by pace)."""
    entity = getattr(user, "entity", None)
    if not entity or not is_entity_admin(user, entity):
        raise BillingError("Not allowed", ["Only the business's owner or administrators can change this"])
    try:
        tokens = pricing.q(data.get("tokens"))
    except Exception:
        raise BillingError("Check the details", ["Enter a number of tokens"])
    if tokens < 0 or tokens > 1000000:
        raise BillingError("Check the details", ["Enter a number of tokens from 0 to 1,000,000"])
    w = wallet_for(entity)
    w.low_balance_at = tokens
    w.last_low_alert_at = None
    w.save(update_fields=["low_balance_at", "last_low_alert_at", "updated"])
    transaction.on_commit(lambda: _maybe_alert(w.pk))
    return {"low_balance_at": _s(w.low_balance_at)}


# ---------------------------------------------------------------- welcome tokens

def grant_welcome(entity, by=None):
    """
    On approval: credit the business's welcome tokens (pricing.welcome_tokens), valid
    TOKEN_DAYS. Given once per business, ever. Returns the wallet.
    """
    if getattr(entity, "entity_type", None) in pricing.BILLING_EXEMPT:
        return wallet_for(entity)
    tokens = pricing.welcome_tokens(entity.entity_type)
    with transaction.atomic():
        w = wallet_for(entity, lock=True)
        if w.welcome_granted_at or tokens <= 0:
            return w
        now = _now()
        w.welcome_granted_at, w.welcome_expires_at = now, now + timedelta(days=pricing.WELCOME_DAYS)
        w.welcome_tokens = tokens
        w.balance = pricing.q(w.balance + tokens)
        w.save(update_fields=["welcome_granted_at", "welcome_expires_at", "welcome_tokens", "balance", "updated"])
        TokenLedger.objects.create(
            wallet=w, entity=entity, kind=TokenLedger.Kind.WELCOME, tokens=tokens, balance_after=w.balance,
            # The reference keeps the limit these tokens were given with (spendable_on_service).
            reference=f"WELCOME:{pricing.WELCOME_SERVICE_LIMIT:.0f}", idem_key=f"WELCOME:{entity.pk}", created_by=by if getattr(by, "pk", None) else None,
            note=f"Welcome tokens: valid until {timezone.localtime(w.welcome_expires_at):%d %b %Y}"[:255],
        )
    try:
        from core.notify import deliver_to_entity, later

        until = timezone.localtime(w.welcome_expires_at).strftime("%d %b %Y")
        later(lambda: deliver_to_entity(
            entity, f"{_s(tokens)} welcome tokens for {_name(entity)}",
            [f"WaziPOS has added {_s(tokens)} free tokens to {_name(entity)}: enough for a busy month of orders.",
             f"They are valid until {until}; whatever is left then expires.",
             f"Up to {pricing.WELCOME_SERVICE_LIMIT:.0f} of them can go to SMS, ID checks and WaziPOS AI.", "Buy more any time in Billing."],
            push=True, data={"type": "billing"},
        ))
    except Exception:
        pass
    return w


def welcome_remaining(w, now=None):
    """Welcome tokens not yet used. They are spent first: the welcome amount less every token
    taken out since it was given (usage, services, the assistant, negative adjustments)."""
    if not w.welcome_granted_at or w.welcome_expired_at:
        return Decimal("0")
    spent = -(TokenLedger.objects.filter(entity_id=w.entity_id, created__gte=w.welcome_granted_at, tokens__lt=0)
              .exclude(kind__in=(TokenLedger.Kind.WELCOME_EXPIRED, TokenLedger.Kind.TOPUP_EXPIRED))
              .aggregate(t=Sum("tokens"))["t"] or Decimal("0"))
    limit = _welcome_limit(w)
    if limit is not None:  # services past the limit were paid with bought tokens, not these
        services = -(TokenLedger.objects.filter(_costly(), entity_id=w.entity_id, created__gte=w.welcome_granted_at, tokens__lt=0)
                     .aggregate(t=Sum("tokens"))["t"] or Decimal("0"))
        spent -= max(Decimal("0"), services - limit)
    return pricing.q(max(Decimal("0"), min(w.welcome_tokens - spent, w.balance)))


def expire_welcome(entity, now=None):
    """Take back the unused welcome tokens once they are due (idempotent). Returns the wallet
    when it changed, else None."""
    now = now or _now()
    w = TokenWallet.objects.filter(entity=entity).only("welcome_expires_at", "welcome_expired_at").first()
    if not w or not w.welcome_expires_at or w.welcome_expired_at or w.welcome_expires_at > now:
        return None
    with transaction.atomic():
        w = wallet_for(entity, lock=True)
        if w.welcome_expired_at:
            return None
        left = welcome_remaining(w)
        w.welcome_expired_at = now
        if left > 0:
            w.balance = pricing.q(w.balance - left)
            TokenLedger.objects.create(
                wallet=w, entity=entity, kind=TokenLedger.Kind.WELCOME_EXPIRED, tokens=-left, balance_after=w.balance,
                reference="WELCOME", idem_key=f"WELCOME_EXPIRED:{entity.pk}", note="Unused welcome tokens expired",
            )
        w.save(update_fields=["welcome_expired_at", "balance", "updated"])
    return w


def current_wallet(entity):
    """The business's wallet with everything that is due already taken back."""
    changed = expire_welcome(entity)
    return wallet_for(entity) if expire_topups(entity) or changed is None else changed


SHORT_LIFE = timedelta(days=10)  # tokens that last no longer than this get no "5 days left" reminder
TOLD_WITHIN = timedelta(days=2)  # tokens taken back between two daily runs are still reported


def welcome_daily():
    """Daily: reminders 5 days (when they last that long) and 1 day before the welcome tokens expire, then expiry."""
    from core.notify import deliver_to_entity, later

    now = _now()
    sent = 0
    soon = TokenWallet.objects.select_related("entity").filter(
        Q(welcome_expired_at__isnull=True) | Q(welcome_expired_at__gte=now - TOLD_WITHIN),
        welcome_expires_at__isnull=False, welcome_expires_at__lte=now + timedelta(days=5))
    for w in soon:
        entity = w.entity
        days = (w.welcome_expires_at - now).total_seconds() / 86400
        if days <= 0:
            expire_welcome(entity, now)
            left = -(TokenLedger.objects.filter(idem_key=f"WELCOME_EXPIRED:{entity.pk}").values_list("tokens", flat=True).first() or Decimal("0"))
            if left <= 0:
                continue
            tag = "END"
        else:
            tag = "D1" if days <= 1.2 else "D5"
            left = welcome_remaining(w)
            if left <= 0 or (tag == "D5" and w.welcome_granted_at and w.welcome_expires_at - w.welcome_granted_at <= SHORT_LIFE):
                continue
        if tag in (w.welcome_reminders or []):
            continue
        TokenWallet.objects.filter(pk=w.pk).update(welcome_reminders=list(w.welcome_reminders or []) + [tag])
        w.refresh_from_db(fields=["balance"])
        lines = (
            [f"{_s(left)} unused welcome tokens of {_name(entity)} have expired.", f"Your balance is now {_s(w.balance)} tokens.",
             "Buy a token pack in Billing to keep selling."]
            if tag == "END" else
            [f"{_name(entity)} has {_s(left)} welcome tokens left; they expire in {'1 day' if tag == 'D1' else '5 days'}.",
             "Top up in Billing any time — bigger packs carry bonus tokens."]
        )
        needs_action = tag == "END" and w.balance <= 0
        later(lambda e=entity, ls=lines, a=needs_action, t=tag: deliver_to_entity(
            e, f"{_name(e)}: welcome tokens {'expired' if t == 'END' else 'expiring soon'}", ls, push=True, sms=a,
            sms_text=f"WaziPOS: {_name(e)}'s welcome tokens have expired. Buy tokens in the app (Billing) to keep selling." if a else None,
            data={"type": "billing"},
        ))
        sent += 1
    return sent


# ---------------------------------------------------------------- bought tokens expire

def _day(dt):
    return timezone.localtime(dt).strftime("%d %b %Y")


def add_lot(w, tokens, payment=None):
    """Tokens just added to the wallet last pricing.TOKEN_DAYS from now: a paid top-up, or a gift (no
    payment). Call it with the balance already raised, in the same transaction."""
    if tokens > 0:
        return TokenLot.objects.create(
            wallet=w, entity_id=w.entity_id, payment=payment, tokens=pricing.q(tokens),
            expires_at=_now() + timedelta(days=pricing.TOKEN_DAYS))


def lots_left(w):
    """[(lot, tokens left)] for the wallet's unexpired top-ups and gifts, soonest expiry first. Lots are
    spent oldest first, after the welcome tokens and any with no date, so what the balance holds
    beyond the welcome tokens belongs to the newest lots."""
    lots = list(TokenLot.objects.filter(wallet_id=w.pk, expired_at__isnull=True).order_by("expires_at", "created"))
    pool = max(Decimal("0"), w.balance - welcome_remaining(w))
    out = []
    for lot in reversed(lots):
        take = min(lot.tokens, pool)
        pool -= take
        out.append((lot, pricing.q(take)))
    out.reverse()
    return out


def expire_topups(entity, now=None):
    """Take back what is left of every top-up and gift that is due (idempotent).
    Returns [(lot, tokens taken back)] for the lots expired now."""
    now = now or _now()
    if not TokenLot.objects.filter(entity=entity, expired_at__isnull=True, expires_at__lte=now).exists():
        return []
    done = []
    with transaction.atomic():
        w = wallet_for(entity, lock=True)
        for lot, left in lots_left(w):
            if lot.expires_at > now:
                continue
            if left > 0:
                w.balance = pricing.q(w.balance - left)
                w.save(update_fields=["balance", "updated"])
                TokenLedger.objects.create(
                    wallet=w, entity=entity, kind=TokenLedger.Kind.TOPUP_EXPIRED, tokens=-left, balance_after=w.balance,
                    reference=getattr(lot.payment, "reference_number", "") or "", idem_key=f"TOPUP_EXPIRED:{lot.pk}",
                    payment=lot.payment, note=f"Unused tokens {'bought' if lot.payment_id else 'given'} {_day(lot.created)} expired",
                )
            lot.expired_at, lot.expired_tokens = now, left
            lot.save(update_fields=["expired_at", "expired_tokens"])
            done.append((lot, left))
    return done


def topup_daily():
    """Daily: reminders 5 days (when they last that long) and 1 day before tokens expire, then expiry."""
    from core.notify import deliver_to_entity, later

    now = _now()
    sent = 0
    due = (TokenLot.objects.select_related("entity", "wallet")
           .filter(Q(expired_at__isnull=True) | Q(expired_at__gte=now - TOLD_WITHIN), expires_at__lte=now + timedelta(days=5))
           .order_by("expires_at"))
    for lot in due:
        entity = lot.entity
        if lot.expires_at <= now:
            expire_topups(entity, now)  # it may already have been taken back when the wallet was read
            lot.refresh_from_db(fields=["expired_tokens"])
            left, tag = lot.expired_tokens, "END"
        else:
            tag = "D1" if (lot.expires_at - now).total_seconds() / 86400 <= 1.2 else "D5"
            if tag == "D5" and lot.expires_at - lot.created <= SHORT_LIFE:
                continue
            w = TokenWallet.objects.get(pk=lot.wallet_id)
            left = next((t for x, t in lots_left(w) if x.pk == lot.pk), Decimal("0"))
        if left <= 0 or tag in (lot.reminders or []):
            continue
        TokenLot.objects.filter(pk=lot.pk).update(reminders=list(lot.reminders or []) + [tag])
        balance = TokenWallet.objects.filter(pk=lot.wallet_id).values_list("balance", flat=True).first() or Decimal("0")
        came = f"{'bought' if lot.payment_id else 'was given'} on {_day(lot.created)}"
        if tag == "END":
            lines = [f"{_s(left)} unused tokens {_name(entity)} {came} have expired.",
                     f"Your balance is now {_s(balance)} tokens.", "Buy a token pack in Billing to keep selling."]
        else:
            lines = [f"{_name(entity)} has {_s(left)} unused tokens it {came}; "
                     f"they expire {'tomorrow' if tag == 'D1' else 'in 5 days'} ({_day(lot.expires_at)}).",
                     "Tokens are used oldest first, so keep selling and they are used before newer ones."]
        needs_action = tag == "END" and balance <= 0
        later(lambda e=entity, ls=lines, a=needs_action, t=tag: deliver_to_entity(
            e, f"{_name(e)}: WaziPOS tokens {'expired' if t == 'END' else 'expiring soon'}", ls, push=True, sms=a,
            sms_text=f"WaziPOS: {_name(e)}'s tokens have expired. Buy tokens in the app (Billing) to keep selling." if a else None,
            data={"type": "billing"},
        ))
        sent += 1
    return sent


def topup_expiry(payment):
    """When the tokens a top-up bought expire (its lot, else TOKEN_DAYS from now)."""
    lot = TokenLot.objects.filter(payment_id=getattr(payment, "pk", None)).first()
    return lot.expires_at if lot else _now() + timedelta(days=pricing.TOPUP_DAYS)


# ---------------------------------------------------------------- top-ups

def platform_payout_account():
    """
    (platform business, its active payout account) — where token payments end up. Either may be
    None. The platform business is the one entity_type "Default" (its title can change); the
    account is read from the database every time, never from code or env.
    """
    from authentication.utils.platform_entity import platform_entity
    from payments.models import PayoutAccounts

    wazipos = platform_entity()
    account = PayoutAccounts.objects.filter(entity=wazipos, is_active="true").first() if wazipos else None
    return wazipos, account


def buy(user, data):
    from subscriptions.views import start_subscription_payment

    entity = getattr(user, "entity", None)
    if not entity:
        raise BillingError("No business", ["You are not working in any business"])
    if not is_entity_admin(user, entity):
        raise BillingError("Not allowed", ["Only the business's admins can buy tokens"])
    phone = str(data.get("phone") or "").strip()
    if not phone:
        raise BillingError("Check the details", ["Enter the M-Pesa / Airtel Money number to charge"])
    code = str(data.get("pack") or "").strip().upper()
    if code and code != "CUSTOM":
        p = pricing.pack(code)
        if not p:
            raise BillingError("Check the details", ["Pick a token pack"])
    else:
        # "Other amount": what the buyer pays; the tokens are worked out from it (pricing.custom_pack_paid).
        try:
            kes = Decimal(str(data.get("amount")))
        except Exception:
            raise BillingError("Check the details", ["Enter how much to pay"])
        if not kes.is_finite():
            raise BillingError("Check the details", ["Enter how much to pay"])
        if kes != kes.to_integral_value():
            raise BillingError("Check the details", ["Enter whole shillings (M-Pesa and Airtel Money don't take cents)"])
        if kes < pricing.MIN_CUSTOM_KES or kes > pricing.MAX_CUSTOM_KES:
            raise BillingError("Check the details", [f"Pay between KES {pricing.MIN_CUSTOM_KES:,.2f} and KES {pricing.MAX_CUSTOM_KES:,.2f}"])
        p = pricing.custom_pack_paid(kes)
    # Token payments go into WaziPOS's own collection account (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT).
    # Only while it isn't set do they land in the escrow till and get paid on to the WAZIPOS
    # business's payout account: then, without that payout account, don't take the money.
    from payments.utils.collection import revenue_account_or_none

    wazipos, account = platform_payout_account()
    if not revenue_account_or_none() and (wazipos is None or account is None):
        create_log("error", "Token purchase refused: the WAZIPOS business has no active payout account")
        raise BillingError("Payments not set up", [
            "WaziPOS can't take token payments right now — its payout account isn't set up yet. "
            "Nothing was charged. Please contact WaziPOS support."
        ])
    # pay_kes = kes less the testing discount (pricing.TEST_DISCOUNT_PCT); the tokens stay the pack's.
    resp = start_subscription_payment(entity, user, phone, amount=p["pay_kes"], purpose="TOKENS", tokens=p["tokens"])
    body = getattr(resp, "data", None) or {}
    if str(body.get("response_code")) != "0":
        msg = body.get("response_message") or "The payment prompt could not be sent"
        raise BillingError("Payment not started", [msg])
    pay = body.get("payment") or {}
    return {
        "payment_id": str(pay.get("payment_id")),
        "reference_number": pay.get("reference_number"),
        "kes": _s(p["pay_kes"]),
        "list_kes": _s(p["kes"]),
        "tokens": _s(p["tokens"]),
        "bonus": _s(p["bonus"]),
        "pack": p["code"],
        "status": "PENDING",
    }


def _recheck_topup(p):
    """A PENDING token payment: ask JamboPay, and credit the tokens when it was paid."""
    from payments.utils.system_till import fetch_transaction
    from subscriptions.tasks import create_subscription_from_payment

    tx = fetch_transaction(p.reference_number)
    st = (tx or {}).get("status")
    if st and st != "PENDING":
        p.status = st if st in ("SUCCESS", "FAILED", "CANCELLED") else "FAILED"
        p.description = str((tx or {}).get("description") or p.description or "")[:120]
        if (tx or {}).get("providerRef"):
            p.provider_reference_number = tx["providerRef"]
        p.save()
        if p.status == "SUCCESS":
            create_subscription_from_payment(p)
    elif (_now() - p.created).total_seconds() > 30 * 60:
        p.status, p.description = "FAILED", "Payment expired (timed out waiting for PIN)."
        p.save()
    return p


def refresh_topup(user, data):
    """The app polls this after the prompt; checks JamboPay too when it is slow."""
    from subscriptions.models import SubscriptionPayment

    entity = getattr(user, "entity", None)
    p = SubscriptionPayment.objects.filter(pk=data.get("payment_id"), entity=entity, purpose="TOKENS").first() if entity else None
    if not p:
        raise BillingError("Not found", ["That top-up does not exist"])
    if p.status == "PENDING" and (_now() - p.created).total_seconds() > 15:
        _recheck_topup(p)
    w = wallet_for(entity)
    return {"payment_id": str(p.pk), "status": p.status, "description": p.description, "tokens": _s(p.tokens), "kes": _s(p.amount), "balance": _s(w.balance)}


class _AlreadyWazipos(Exception):
    """The top-up went straight into WaziPOS's own collection account: no payout to queue."""


def credit_topup(payment):
    """A token top-up was paid: credit the wallet (once) and pay the agent's commission."""
    tokens = Decimal(str(getattr(payment, "tokens", 0) or 0)) or Decimal(str(payment.amount or 0))
    paid = pricing.q(payment.amount)
    bonus = max(Decimal("0"), pricing.q(tokens - paid / pricing.TOKEN_KES))
    base = pricing.q(tokens - bonus)
    try:
        with transaction.atomic():
            if TokenLedger.objects.filter(idem_key=f"TOPUP:{payment.pk}").exists():
                return None
            w = wallet_for(payment.entity, lock=True)
            w.balance = pricing.q(w.balance + base)
            TokenLedger.objects.create(
                wallet=w, entity=payment.entity, kind=TokenLedger.Kind.TOPUP, tokens=base, balance_after=w.balance,
                reference=payment.reference_number or "", idem_key=f"TOPUP:{payment.pk}", payment=payment,
                created_by=payment.owner, note=f"Paid KES {paid:,.0f}",
            )
            if bonus > 0:
                w.balance = pricing.q(w.balance + bonus)
                TokenLedger.objects.create(
                    wallet=w, entity=payment.entity, kind=TokenLedger.Kind.BONUS, tokens=bonus, balance_after=w.balance,
                    reference=payment.reference_number or "", idem_key=f"BONUS:{payment.pk}", payment=payment, note="Pack bonus",
                )
            add_lot(w, base + bonus, payment)
            w.has_topped_up = True
            w.last_empty_alert_at = None
            w.last_low_alert_at = None
            w.save()
    except IntegrityError:
        return None
    # Paid into WaziPOS's own collection account (user rule, 2026-12-12): the money is already
    # WaziPOS's, so nothing is paid on; commissions and bonuses leave that account. Only top-ups
    # that landed in the escrow till (before the account was set) are paid on to the WAZIPOS
    # business's payout account by the payout ledger (payments/utils/collection_payouts.py).
    try:
        from payments.models import OrderPayouts, PayInRoutes
        from payments.utils.collection_payouts import _pay

        if PayInRoutes.objects.filter(reference=str(payment.reference_number or "")[:64], route=PayInRoutes.Route.WAZIPOS).exists():
            raise _AlreadyWazipos()
        wazipos, _account = platform_payout_account()
        if wazipos is not None:
            _pay("token_topup", payment.pk, payment.reference_number, wazipos, gross=paid,
                 payee_entity=wazipos, payee_kind=OrderPayouts.PayeeKind.VENDOR, note="WaziPOS tokens bought")
        else:
            create_log("error", f"Token top-up {payment.pk}: no WAZIPOS business to pay out to")
    except _AlreadyWazipos:
        pass
    except Exception as e:  # noqa: BLE001 — the tokens are already credited
        create_log("error", f"Token top-up {payment.pk} payout not queued: {e}")
    try:
        from authentication.utils.agents import record_subscription_commission

        record_subscription_commission(payment)
    except Exception:
        pass
    return w


def adjust(user, data):
    """WaziPOS admins: gift or correct tokens {entity, tokens (+/-), note}."""
    from authentication.models import Entities

    if not is_platform_admin(user):
        raise BillingError("Not allowed", ["Only WaziPOS admins can adjust tokens"])
    entity = Entities.objects.filter(pk=data.get("entity")).first()
    if not entity:
        raise BillingError("Not found", ["Pick the business"])
    try:
        tokens = pricing.q(data.get("tokens"))
    except Exception:
        raise BillingError("Check the details", ["Enter the number of tokens"])
    note = str(data.get("note") or "").strip()
    if tokens == 0 or not note:
        raise BillingError("Check the details", ["Enter the tokens (+ or -) and a reason"])
    with transaction.atomic():
        w = wallet_for(entity, lock=True)
        w.balance = pricing.q(w.balance + tokens)
        w.save(update_fields=["balance", "updated"])
        TokenLedger.objects.create(wallet=w, entity=entity, kind=TokenLedger.Kind.ADJUST, tokens=tokens, balance_after=w.balance, note=note[:255], created_by=user)
        add_lot(w, tokens)
    return _wallet_row(w)


TRIAL_GIFT_MAX = Decimal("100")  # trial tokens a WaziPOS admin may give one business, in total
TRIAL_GIFT_REF = "TRIAL_GIFT"


def _trial_gifted(entity):
    return TokenLedger.objects.filter(entity=entity, kind=TokenLedger.Kind.BONUS, reference=TRIAL_GIFT_REF).aggregate(t=Sum("tokens"))["t"] or Decimal("0")


def trial_gift_status(user, data):
    """Super users: how many trial tokens a business has had and can still get {entity}."""
    from authentication.models import Entities

    if not _trial_admin(user):
        raise BillingError("Not allowed", ["Only system super users can send trial tokens"])
    entity = Entities.objects.filter(pk=data.get("entity")).first()
    if not entity:
        raise BillingError("Not found", ["Pick the business"])
    given = pricing.q(_trial_gifted(entity))
    w = TokenWallet.objects.filter(entity=entity).first()
    return {"entity": str(entity.id), "given": _s(given), "left": _s(max(TRIAL_GIFT_MAX - given, 0)),
            "max": _s(TRIAL_GIFT_MAX), "balance": _s(w.balance if w else 0)}


def _trial_admin(user):
    """Trial tokens: system super users only (not staff or the "Admin" role)."""
    return bool(user and getattr(user, "is_authenticated", False) and user.is_superuser)


def send_trial_tokens(user, data):
    """Super users: give a business tokens to try WaziPOS {entity, tokens, note?}.
    At most TRIAL_GIFT_MAX per business across all gifts."""
    from authentication.models import Entities

    if not _trial_admin(user):
        raise BillingError("Not allowed", ["Only system super users can send trial tokens"])
    entity = Entities.objects.filter(pk=data.get("entity")).first()
    if not entity:
        raise BillingError("Not found", ["Pick the business"])
    try:
        tokens = pricing.q(data.get("tokens"))
    except Exception:
        raise BillingError("Check the details", ["Enter the number of tokens"])
    if tokens <= 0:
        raise BillingError("Check the details", ["Enter how many tokens to send (1 to 100)"])
    note = str(data.get("note") or "").strip() or "Trial tokens from WaziPOS"
    with transaction.atomic():
        w = wallet_for(entity, lock=True)  # the lock also serialises concurrent gifts
        left = TRIAL_GIFT_MAX - _trial_gifted(entity)
        if left <= 0:
            raise BillingError("Limit reached", [f"{_name(entity)} has already had the {TRIAL_GIFT_MAX:.0f} trial tokens allowed"])
        if tokens > left:
            raise BillingError("Too many tokens", [f"{_name(entity)} can get at most {_s(left)} more trial tokens (limit {TRIAL_GIFT_MAX:.0f})"])
        w.balance = pricing.q(w.balance + tokens)
        w.save(update_fields=["balance", "updated"])
        TokenLedger.objects.create(wallet=w, entity=entity, kind=TokenLedger.Kind.BONUS, tokens=tokens, balance_after=w.balance,
                                   reference=TRIAL_GIFT_REF, note=note[:255], created_by=user)
        until = _day(add_lot(w, tokens).expires_at)
    try:
        from core.notify import deliver_to_entity, later

        later(lambda: deliver_to_entity(entity, f"{_s(tokens)} trial tokens for {_name(entity)}",
                                        [f"WaziPOS has added {_s(tokens)} tokens to {_name(entity)} so you can try it out. Use them by {until}; what is left then expires.",
                                         f"Your balance is now {_s(w.balance)} tokens.", note]))
    except Exception:
        pass
    row = _wallet_row(w)
    given = pricing.q(_trial_gifted(entity))
    row.update({"trial_given": _s(given), "trial_left": _s(max(TRIAL_GIFT_MAX - given, 0))})
    return row


# ---------------------------------------------------------------- reading

def _entry(e):
    return {
        "id": str(e.id), "kind": e.kind, "meter": e.meter, "meter_label": (pricing.METERS.get(e.meter) or pricing.SERVICES.get(e.meter) or ("",))[0],
        "tokens": _s(e.tokens), "list_tokens": _s(e.list_tokens), "balance_after": _s(e.balance_after),
        "order_value": _s(e.order_value), "reference": e.reference, "note": e.note, "created": e.created.isoformat(),
    }


def status(user):
    """Everything the Billing screen shows for the user's current business."""
    from billing.outage import is_employee

    entity = getattr(user, "entity", None)
    if not entity:
        raise BillingError("No business", ["You are not working in any business"])
    w = current_wallet(entity)
    m = mode_of(entity, w)
    ok, reason = can_operate(entity)
    if not is_entity_admin(user, entity):
        # Staff: only whether they can sell. Token balances, usage and buying are for the
        # business's owner and admins.
        return {
            "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type},
            "mode": m,
            "can_operate": ok,
            "blocked_reason": reason_for(user, entity, reason) or None,
            "approval": approval_status(entity),
            "is_admin": False,
            "contact_admin": not ok and is_employee(user, entity),
            # This person on this device may sell offline (the admin's device or the shop desktop).
            "can_work_offline": can_work_offline(user, entity),
        }
    now = _now()
    usage = _month_usage(entity, now)
    # Projection: this month's pace over a full month.
    day = max(1, timezone.localtime(now).day)
    days_in_month = 30
    projected = pricing.q(usage["listed"] / day * days_in_month)
    cap = pricing.monthly_cap(entity.entity_type)
    welcome_left = welcome_remaining(w)
    welcome_end = w.welcome_expires_at if welcome_left > 0 else None
    welcome_days_left = max(0, -(-int((welcome_end - now).total_seconds()) // 86400)) if welcome_end and welcome_end > now else None
    legacy = _subscription(entity, "PAID")
    low, days_left = nearly_out(w, now)
    topups = [
        {"tokens": _s(left), "bought": lot.created.isoformat(), "expires_at": lot.expires_at.isoformat(),
         "days_left": max(0, -(-int((lot.expires_at - now).total_seconds()) // 86400))}
        for lot, left in lots_left(w) if left > 0
    ]
    # Tokens can't outlast their date, however slowly they are used.
    ends = [x for x in [welcome_end, *(lot.expires_at for lot, left in lots_left(w) if left > 0)] if x]
    dated = welcome_left + sum((Decimal(t["tokens"]) for t in topups), Decimal("0"))
    last_day = max(0, (max(ends) - now).days) if ends and dated >= w.balance else None
    from billing import auto_sms, charges

    by_meter = (
        TokenLedger.objects.filter(entity=entity, kind__in=USAGE_KINDS, created__gte=_month_start(now))
        .values("meter").annotate(n=Count("id"), listed=Sum("list_tokens"), charged=Sum("tokens"), value=Sum("order_value"))
    )
    recent = TokenLedger.objects.filter(entity=entity).order_by("-created")[:25]
    avg_daily = usage["listed"] / day if usage["listed"] else Decimal("0")
    runway = int(w.balance / avg_daily) if avg_daily > 0 and w.balance > 0 else None
    return {
        "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type},
        "mode": m,
        "can_operate": ok,
        "blocked_reason": reason_for(user, entity, reason) or None,
        # Out of tokens: everyone but the owner and administrator is told to contact them.
        "contact_admin": not ok and is_employee(user, entity),
        "approval": approval_status(entity),
        "can_work_offline": can_work_offline(user, entity),
        "balance": _s(w.balance),
        "low_balance_at": _s(w.low_balance_at),
        "is_low": low,
        # About how many days the tokens last at the recent pace (None: no recent use).
        "days_left": days_left if days_left is None or last_day is None else min(days_left, last_day),
        "has_topped_up": w.has_topped_up,
        "welcome_left": _s(welcome_left),
        "welcome_expires_at": welcome_end.isoformat() if welcome_end else None,
        "welcome_days_left": welcome_days_left,
        # Bought and given tokens still held, soonest expiry first.
        "topups": topups,
        "legacy_until": legacy.end_date.isoformat() if legacy else None,
        "runway_days": runway if runway is None or last_day is None else min(runway, last_day),
        "month": {
            "orders": usage["orders"], "charged": _s(usage["charged"]), "listed": _s(usage["listed"]),
            "value": _s(usage["value"]), "projected": _s(min(projected, cap)), "cap": _s(cap),
            "cap_used_pct": int(min(100, (usage["charged"] / cap * 100))) if cap else 0,
            "by_meter": [
                {"meter": r["meter"], "label": pricing.METERS.get(r["meter"], (r["meter"],))[0], "orders": r["n"],
                 "listed": _s(r["listed"]), "charged": _s(-(r["charged"] or 0)), "value": _s(r["value"]),
                 "free_now": not charges.meter_on(r["meter"])}
                for r in by_meter
            ],
        },
        "auto_sms_month": auto_sms.sent_this_month(entity),
        "is_admin": is_entity_admin(user, entity),
        "pricing": pricing.catalogue(entity.entity_type),
        "applies": pricing.meter_for_entity_type(entity.entity_type),
        "recent": [_entry(e) for e in recent],
    }


def ledger(user, data):
    entity = getattr(user, "entity", None)
    if not entity:
        raise BillingError("No business", ["You are not working in any business"])
    if not is_entity_admin(user, entity):
        raise BillingError("Not allowed", ["Only the business's owner and admins can see its tokens."])
    qs = TokenLedger.objects.filter(entity=entity)
    kind = str(data.get("kind") or "").upper()
    if kind == "IN":
        qs = qs.filter(kind__in=("TOPUP", "BONUS", "ADJUST"))
    elif kind == "OUT":
        qs = qs.filter(kind__in=USAGE_KINDS)
    page = max(1, int(data.get("page") or 1))
    size = min(100, max(10, int(data.get("page_size") or 40)))
    total = qs.count()
    rows = qs.order_by("-created")[(page - 1) * size: page * size]
    return {"results": [_entry(e) for e in rows], "count": total, "page": page, "has_more": page * size < total}


def _wallet_row(w):
    e = w.entity
    usage = _month_usage(e)
    return {
        "entity": str(e.id), "title": e.title, "entity_type": e.entity_type, "town": getattr(e, "town", None),
        "balance": _s(w.balance), "mode": mode_of(e, w), "welcome_expires_at": w.welcome_expires_at.isoformat() if w.welcome_expires_at and not w.welcome_expired_at else None,
        "has_topped_up": w.has_topped_up, "month_orders": usage["orders"], "month_charged": _s(usage["charged"]),
        "month_listed": _s(usage["listed"]),
    }


def admin_overview(user, data):
    if not is_platform_admin(user):
        raise BillingError("Not allowed", ["Only WaziPOS admins can see all wallets"])
    qs = TokenWallet.objects.select_related("entity").order_by("balance")
    term = str(data.get("q") or "").strip()
    if term:
        qs = qs.filter(entity__title__icontains=term)
    rows = [_wallet_row(w) for w in qs[:200]]
    month = TokenLedger.objects.filter(created__gte=_month_start())
    agg_in = month.filter(kind=TokenLedger.Kind.TOPUP).aggregate(t=Sum("tokens"))["t"] or 0
    agg_use = month.filter(kind=TokenLedger.Kind.USAGE).aggregate(t=Sum("tokens"))["t"] or 0
    return {
        "wallets": rows,
        "totals": {
            "wallets": TokenWallet.objects.count(),
            "month_topups_kes": _s(agg_in),
            "month_usage": _s(-agg_use),
            "with_welcome": TokenWallet.objects.filter(welcome_expires_at__gt=_now(), welcome_expired_at__isnull=True).count(),
            "empty": TokenWallet.objects.filter(balance__lte=0, has_topped_up=True).count(),
        },
    }


# ---------------------------------------------------------------- admin: every token payment

TOKEN_PAYMENT_STATUSES = ("PENDING", "SUCCESS", "FAILED", "CANCELLED")


def _token_payments_qs(data):
    from django.db.models import Q
    from subscriptions.models import SubscriptionPayment

    qs = SubscriptionPayment.objects.filter(purpose="TOKENS").select_related("entity", "owner").order_by("-created")
    status_ = str(data.get("status") or "").strip().upper()
    if status_ in TOKEN_PAYMENT_STATUSES:
        qs = qs.filter(status=status_)
    term = str(data.get("q") or "").strip()
    if term:
        qs = qs.filter(pii_q(
            Q(entity__title__icontains=term) | Q(reference_number__icontains=term)
            | Q(provider_reference_number__icontains=term) | Q(psp_reference_number__icontains=term)
            | Q(owner__phone__icontains=term) | Q(owner__email__icontains=term)
            | Q(owner__first_name__icontains=term) | Q(owner__last_name__icontains=term), "owner"
        ))
    if data.get("entity"):
        qs = qs.filter(entity_id=data.get("entity"))
    days = str(data.get("days") or "").strip()
    if days.isdigit() and int(days) > 0:
        qs = qs.filter(created__gte=_now() - timedelta(days=int(days)))
    return qs


def _token_payment_row(p, credited, payouts):
    o = p.owner if p.owner_id else None
    payout = payouts.get(str(p.pk))
    return {
        "id": str(p.pk),
        "reference_number": p.reference_number,
        "provider_reference_number": p.provider_reference_number,
        "psp_reference_number": p.psp_reference_number,
        "entity": str(p.entity_id) if p.entity_id else None,
        "entity_title": _name(p.entity) if p.entity_id else None,
        "entity_type": p.entity.entity_type if p.entity_id else None,
        "payer": " ".join(x for x in (getattr(o, "first_name", ""), getattr(o, "last_name", "")) if x).strip() or None if o else None,
        "payer_phone": getattr(o, "phone", None) if o else None,
        "payer_email": getattr(o, "email", None) if o else None,
        "amount": _s(p.amount),
        "tokens": _s(p.tokens),
        "status": p.status,
        "description": p.description,
        "created": p.created.isoformat() if p.created else None,
        "updated": p.updated.isoformat() if p.updated else None,
        # Tokens actually put in the business's wallet for this payment (top-up + pack bonus).
        "tokens_credited": _s(credited.get(p.pk, 0)) if p.pk in credited else None,
        # The money paid on from the collection account to WaziPOS's bank (payments.OrderPayouts).
        "payout_status": payout.status if payout else None,
        "payout_status_label": payout.get_status_display() if payout else None,
        "payout_note": payout.note if payout else None,
    }


def admin_token_payments(user, data):
    """WaziPOS admins: every business's token purchases, filtered, with totals."""
    if not is_platform_admin(user):
        raise BillingError("Not allowed", ["Only WaziPOS admins can see all token payments"])
    from payments.models import OrderPayouts

    qs = _token_payments_qs(data)
    try:
        page = max(1, int(data.get("page") or 1))
        size = min(200, max(1, int(data.get("page_size") or 50)))
    except (TypeError, ValueError):
        page, size = 1, 50

    by_status = {r["status"]: r for r in qs.order_by().values("status").annotate(n=Count("id"), kes=Sum("amount"), tokens=Sum("tokens"))}
    totals = {
        "count": sum(r["n"] for r in by_status.values()),
        "paid_count": (by_status.get("SUCCESS") or {}).get("n", 0),
        "paid_kes": _s((by_status.get("SUCCESS") or {}).get("kes") or 0),
        "paid_tokens": _s((by_status.get("SUCCESS") or {}).get("tokens") or 0),
        "pending_count": (by_status.get("PENDING") or {}).get("n", 0),
        "pending_kes": _s((by_status.get("PENDING") or {}).get("kes") or 0),
        "failed_count": sum((by_status.get(k) or {}).get("n", 0) for k in ("FAILED", "CANCELLED")),
    }

    rows = list(qs[(page - 1) * size: page * size])
    ids = [p.pk for p in rows]
    credited = {
        r["payment"]: r["t"]
        for r in TokenLedger.objects.filter(payment_id__in=ids, kind__in=[TokenLedger.Kind.TOPUP, TokenLedger.Kind.BONUS])
        .values("payment").annotate(t=Sum("tokens"))
    }
    payouts = {r.order_id: r for r in OrderPayouts.objects.filter(order_kind="token_topup", order_id__in=[str(i) for i in ids])}
    return {
        "payments": [_token_payment_row(p, credited, payouts) for p in rows],
        "totals": totals,
        "page": page,
        "page_size": size,
        "has_more": totals["count"] > page * size,
    }


def admin_recheck_token_payment(user, data):
    """WaziPOS admins: ask JamboPay about one PENDING token payment now (credits the tokens if it was paid)."""
    if not is_platform_admin(user):
        raise BillingError("Not allowed", ["Only WaziPOS admins can re-check token payments"])
    from payments.models import OrderPayouts
    from subscriptions.models import SubscriptionPayment

    p = SubscriptionPayment.objects.filter(pk=data.get("payment_id") or None, purpose="TOKENS").select_related("entity", "owner").first()
    if not p:
        raise BillingError("Not found", ["That token payment does not exist"])
    if p.status == "PENDING":
        _recheck_topup(p)
    elif p.status == "SUCCESS" and not TokenLedger.objects.filter(payment=p, kind=TokenLedger.Kind.TOPUP).exists():
        # Paid but never credited (e.g. the worker was down): credit it now (idempotent).
        from subscriptions.tasks import create_subscription_from_payment

        create_subscription_from_payment(p)
    p.refresh_from_db()
    credited = {
        r["payment"]: r["t"]
        for r in TokenLedger.objects.filter(payment=p, kind__in=[TokenLedger.Kind.TOPUP, TokenLedger.Kind.BONUS]).values("payment").annotate(t=Sum("tokens"))
    }
    payouts = {r.order_id: r for r in OrderPayouts.objects.filter(order_kind="token_topup", order_id=str(p.pk))}
    return _token_payment_row(p, credited, payouts)
