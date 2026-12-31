# billing/charges.py: charges that start on a date WaziPOS picks (Omaria, 2026-12-31).
#
# Every new or higher charge is free until the system super admin gives it a start date in
# Admin -> System settings -> Token charges (authentication/system_settings.py, confirmed by SMS
# code). The date must leave the notice period (billing.notice_days, 30). Clearing it makes the
# charge free again at once.
#
#   before the date   the work is recorded at 0 tokens with what it would have cost, so each
#                     business sees its price on the Billing screen
#   date set          the businesses it touches are told once, by email and in the app (tell_daily)
#   from the date     charged like any other order (billing.services.meter)

from datetime import date, timedelta
from decimal import Decimal

from django.utils import timezone

PREFIX = "billing.start."

# key: what the admin sees, the meters it switches on, the kinds of business it touches, the notice.
CHARGES = {
    "sacco": {"label": "Sacco member payments", "meters": ["SACCO_PAYMENT"], "types": ["Sacco"],
              "line": "each member payment made through WaziPOS costs 1 token (KES 1), or half a token when it is under KES 200"},
    "rent": {"label": "Rent payments", "meters": ["RENT_PAYMENT"], "types": ["Realty"],
             "line": "each rent payment costs 0.2% of its value in tokens, from 5 to 50 tokens"},
    "parking": {"label": "Parking payments", "meters": ["PARKING_PAYMENT"], "types": ["Parking"],
                "line": "each parking payment costs 0.5% of its value in tokens, from 0.5 to 5 tokens"},
    "wifi": {"label": "WiFi packages", "meters": ["WIFI_PACKAGE"], "types": ["InternetServiceProvider"],
             "line": "each WiFi package sold costs 0.5% of its price in tokens, from 0.2 to 10 tokens"},
    "events": {"label": "Event check-ins", "meters": ["EVENT_CHECKIN"], "types": ["EventOrganizer"],
               "line": "each person checked in to an event costs 2 tokens, their coupon SMS included"},
    "farm": {"label": "Farm monthly customers' payments", "meters": ["FARM_ACCOUNT"], "types": ["Farm"],
             "line": "each payment from a monthly customer costs 0.4% of its value in tokens, from 0.5 to 40 tokens"},
    "sms": {"label": "Automatic SMS", "meters": [], "types": ["Sacco", "Farm", "Barbershop", "Salon", "Garage", "CarWash"],
            "line": "SMS that WaziPOS sends your customers for you are free up to 50 a month, then 1 token each"},
    "shops": {"label": "Higher monthly ceiling for general shops", "meters": [], "types": ["GeneralRetailer"],
              "line": "the most your shop can pay in a month goes from 3,000 to 4,000 tokens; after that, orders are free as before"},
}
BY_METER = {m: key for key, c in CHARGES.items() for m in c["meters"]}


def setting_key(key):
    return PREFIX + key


def starts(key):
    """The day this charge starts, or None while it is off."""
    from authentication import system_settings

    raw = system_settings.get(setting_key(key))
    try:
        return date.fromisoformat(str(raw)) if raw else None
    except ValueError:
        return None


def is_on(key, today=None):
    day = starts(key)
    return day is not None and day <= (today or timezone.localdate())


def meter_on(meter):
    """Is this kind of order charged now? Anything not listed above always is."""
    key = BY_METER.get(meter)
    return key is None or is_on(key)


def off_meters():
    return [m for m, key in BY_METER.items() if not is_on(key)]


def state(key):
    """For the price list: free now, and from when it is charged (None: no date set)."""
    day = starts(key)
    on = day is not None and day <= timezone.localdate()
    return {"free_now": not on, "starts_on": day.isoformat() if day and not on else None}


def state_of(meter):
    key = BY_METER.get(meter)
    return state(key) if key else {"free_now": False, "starts_on": None}


def upcoming(entity_type):
    today = timezone.localdate()
    out = []
    for key, c in CHARGES.items():
        if entity_type in c["types"]:
            day = starts(key)
            if day and day > today:
                out.append({"key": key, "label": c["label"], "line": c["line"], "starts_on": day.isoformat()})
    return out


def not_charged_yet(entity):
    """True for a kind of business with nothing but the new charges (or none at all) that has never
    paid for its work in tokens: having no tokens must not lock its staff out."""
    from billing import pricing
    from billing.models import TokenLedger

    kind = getattr(entity, "entity_type", "") or ""
    if kind in ("", "Default"):  # WaziPOS's own business, where shoppers sit
        return False
    if kind != "Sacco" and any(m not in BY_METER for m in pricing.meter_for_entity_type(kind)):
        return False
    return not TokenLedger.objects.filter(entity=entity, kind=TokenLedger.Kind.USAGE, tokens__lt=0).exists()


# ---------------------------------------------------------------- what it would bring in

def would_have(key, days=30, entity=None):
    """{tokens, businesses} this charge would have cost over the last `days` (from the rows recorded
    at 0 tokens), or None when it is not counted that way."""
    from django.db.models import Sum

    from billing import pricing
    from billing.models import TokenLedger

    since = timezone.now() - timedelta(days=days)
    c = CHARGES[key]
    if key == "sms":
        rows = TokenLedger.objects.filter(meter="AUTO_SMS", created__gte=since)
        if entity is not None:
            rows = rows.filter(entity=entity)
        sent = rows.values("entity").annotate(n=Sum("list_tokens"))
        over = [r["n"] - pricing.AUTO_SMS_FREE for r in sent if r["n"] > pricing.AUTO_SMS_FREE]
        return {"tokens": pricing.q(sum(over, Decimal("0"))), "businesses": len(over)}
    if not c["meters"]:
        return None
    rows = TokenLedger.objects.filter(meter__in=c["meters"], created__gte=since)
    if entity is not None:
        rows = rows.filter(entity=entity)
    return {"tokens": pricing.q(rows.aggregate(s=Sum("list_tokens"))["s"]), "businesses": rows.values("entity").distinct().count()}


# ---------------------------------------------------------------- telling the businesses

def tell_daily():
    """Daily: every business a coming charge touches hears about it once per date (email and app)."""
    from authentication.models import Entities
    from billing import services
    from billing.models import TokenWallet
    from core.notify import deliver_to_entity, later

    told = 0
    today = timezone.localdate()
    for key, c in CHARGES.items():
        day = starts(key)
        if not day or day <= today:
            continue
        tag = f"NEW:{key}:{day.isoformat()}"
        for e in Entities.objects.filter(entity_type__in=c["types"], is_demo=False).iterator():
            if getattr(e, "is_active", True) is False:
                continue
            w = services.wallet_for(e)
            if tag in (w.welcome_reminders or []) or services.mode_of(e, w) != "TOKENS":
                continue
            lines = [f"From {day:%d %b %Y}, {c['line']}.",
                     "Until then nothing changes." if key == "shops" else
                     "Until then it stays free. Billing shows what your work would have cost."]
            past = would_have(key, entity=e)
            if past and past["tokens"] > 0:
                lines.insert(1, f"Over the last 30 days that would have been about {past['tokens']:,.0f} tokens (KES {past['tokens']:,.0f}).")
            TokenWallet.objects.filter(pk=w.pk).update(welcome_reminders=list(w.welcome_reminders or []) + [tag])
            later(lambda e=e, ls=lines, d=day: deliver_to_entity(
                e, f"{services._name(e)}: a change to WaziPOS tokens from {d:%d %b %Y}", ls, push=True, data={"type": "billing"}))
            told += 1
    return told
