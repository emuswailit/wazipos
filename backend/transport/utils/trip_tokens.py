# transport/utils/trip_tokens.py: what a trip costs a matatu's owner in tokens (Omaria, 2026-12-31).
#
# "Let matatus pay tokens also. We minimize touching their collections." A flat few tokens for each
# trip the crew starts, by the size of the vehicle, from the OWNER's own balance (jobtokens/services.py,
# the same tokens boda riders use). The fares are never touched. Sacco and freelance matatus alike.
#   starting a trip   refused when the owner has too few tokens; the crew may use their own instead
#   a trip under way  is never stopped
#   given back        the trip is cancelled within CANCEL_MINUTES, before any fare was recorded
# Off until a WaziPOS admin switches it on. While it is on, matatus stop paying the charge on every
# fare (billing/signals.py, TRANSPORT_TICKET), so they never pay both. A freelance matatu never pays
# that one, on or off: it would land on WaziPOS's own business.

from decimal import Decimal

from django.utils import timezone

from jobtokens import services as tokens
from transport.utils.freelance import is_passenger, on_platform

SERVICE = "MATATU"
CANCEL_MINUTES = 15
SMALL_SEATS, MEDIUM_SEATS = 14, 33
LIMITS = {"small": (1, 500), "medium": (1, 500), "large": (1, 500), "free_tokens": (0, 5000)}


class TripTokenError(Exception):
    pass


def _settings():
    from transport.models import TripTokenSettings

    return TripTokenSettings.load()


def is_on():
    return _settings().is_on


def price(vehicle, settings=None):
    s = settings or _settings()
    if not s.is_on or not is_passenger(vehicle) or getattr(vehicle.entity, "is_demo", False):
        return 0
    seats = vehicle.seats or 0
    return s.small if seats <= SMALL_SEATS else s.medium if seats <= MEDIUM_SEATS else s.large


def payer(vehicle):
    """The owner: whoever holds the matatu's wallet and gets its fares."""
    from transport.utils.collection_accounts import holder_of

    return holder_of(vehicle)


def replaces_fare_charge(payment):
    """True when this fare must not be charged to its business as well (billing/signals.py)."""
    from authentication.utils.platform_entity import is_platform_entity

    if is_platform_entity(payment.entity):
        return True
    if payment.vehicle_id and not is_passenger(payment.vehicle):
        return False  # bodabodas, tuktuks: as before
    return is_on()


def _free(vehicle, owner, s):
    if s.free_tokens and tokens.grant_free(owner, SERVICE, s.free_tokens, vehicle.registration or ""):
        _tell(owner, f"{s.free_tokens} free tokens", f"Each trip {vehicle.registration} starts takes {price(vehicle, s)}. The fares stay yours.")


def charge(trip, user, from_me=False):
    """Inside the transaction that starts the trip. from_me: the crew member's own tokens."""
    vehicle, s = trip.vehicle, _settings()
    need = price(vehicle, s)
    owner = payer(vehicle)
    if not need or owner is None:
        return None
    _free(vehicle, owner, s)
    who = user if from_me else owner
    try:
        entry = tokens.charge(who, SERVICE, trip.pk, need, f"{vehicle.registration}: {trip.label}")
    except tokens.NotEnough as e:
        has = tokens.plain(e.balance)
        if who.pk == user.pk:
            raise TripTokenError(f"A trip takes {need} tokens and you have {has}. Buy tokens, then start the trip.")
        raise TripTokenError(f"A trip takes {need} tokens and {vehicle.registration}'s owner has too few. Ask them to buy some, or use your own.")
    if who.pk == owner.pk and entry.balance_after < need:
        _tell(owner, "Your tokens are finished", f"{vehicle.registration} can finish this trip. Buy tokens before its next one.")
    return entry


def ask_owner(vehicle):
    """A trip could not start for lack of tokens: the owner hears about it (not more than hourly)."""
    from django.core.cache import cache

    owner = payer(vehicle)
    if owner is not None and cache.add(f"trip-tokens-short:{vehicle.pk}", 1, 3600):
        _tell(owner, f"{vehicle.registration} needs tokens", "Its crew can't start a trip because your tokens are finished. Buy tokens on WaziPOS.", sms=True)


def give_back(trip):
    return tokens.give_back(SERVICE, trip.pk, "CANCELLED", f"{trip.vehicle.registration}: trip cancelled, tokens given back")


def may_cancel(trip):
    """Why a trip can't be cancelled any more, or None."""
    from transport.models import TicketPayment

    if trip.is_active != "true":
        return "This trip has ended"
    if TicketPayment.objects.filter(trip=trip).exclude(status__in=("FAILED", "CANCELLED")).exists():
        return "This trip already has a fare. End it instead"
    if timezone.now() - trip.created > timezone.timedelta(minutes=CANCEL_MINUTES):
        return f"A trip can be cancelled in its first {CANCEL_MINUTES} minutes. End it instead"
    return None


def for_desk(vehicle, user):
    """The crew desk: nothing while tokens are off. Only the owner sees how many they have."""
    s = _settings()
    need, owner = price(vehicle, s), payer(vehicle)
    if not need or owner is None:
        return None
    has = tokens.balance(owner)
    free = s.free_tokens if s.free_tokens and tokens.free_waiting(owner, SERVICE, vehicle.registration or "") else 0
    mine = owner.pk == user.pk
    out = {"per_trip": need, "enough": has + free >= need, "is_mine": mine, "owner": owner.first_name or "the owner"}
    own = has if mine else tokens.balance(user)
    out["mine"] = {"balance": tokens.plain(own), "trips_left": int(max(own, Decimal(0)) // need), "free": free if mine else 0}
    return out


def _tell(user, subject, text, sms=False):
    from core.notify import deliver_to_users, later

    later(lambda: deliver_to_users([user], subject, [text], email=False, push=True, sms=sms, sms_text=f"WaziPOS: {text}"[:300], data={"type": "matatu_tokens"}))


# ---------------------------------------------------------------- WaziPOS admins

def settings_out():
    s = _settings()
    return {"is_on": s.is_on, "small": s.small, "medium": s.medium, "large": s.large, "free_tokens": s.free_tokens,
            "small_seats": SMALL_SEATS, "medium_seats": MEDIUM_SEATS}


def save_settings(data, admin):
    from utils.logging import create_log

    s = _settings()
    for key, (low, high) in LIMITS.items():
        if key not in data:
            continue
        try:
            v = int(str(data[key]).strip())
        except (TypeError, ValueError):
            v = -1
        if not low <= v <= high:
            raise TripTokenError(f"{'Free tokens' if key == 'free_tokens' else 'Tokens for a trip'} must be a whole number, {low} to {high:,}")
        setattr(s, key, v)
    if "is_on" in data:
        s.is_on = data["is_on"] in (True, "true", 1)
    s.updated_by = admin
    s.save()
    create_log("info", f"Matatu trip tokens saved by {admin.pk}: {settings_out()}")
    return settings_out()
