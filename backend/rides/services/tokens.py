# rides/services/tokens.py: what a ride costs its rider in tokens (Omaria, 2026-12-31).
#
# A flat few tokens for each ride accepted, from the rider's own balance (jobtokens/services.py). The
# fare is never touched. Off until an admin switches it on in Settings, apart from the switch for rides.
#   starting work    refused with too few tokens for one ride; the unused ones stay when they stop, until they expire
#   accepting        charged once per acceptance; without enough tokens no rides are offered
#   given back       the passenger cancels, doesn't show up, or WaziPOS closes the ride; not when the
#                    rider is the one who gives the ride up
# A ride already accepted is never stopped by a low balance. Demo rides are free.

from django.utils import timezone

from jobtokens import services as tokens
from rides.models import RideOffer, RideSettings
from rides.services.common import RideError, log, notice

SERVICE = "BODA"
NO_SHOW = "The passenger is not there"   # the rider's reason on the app's cancel sheet
NO_SHOW_AFTER = timezone.timedelta(minutes=5)


def price(demo=False, settings=None):
    s = settings or RideSettings.load()
    return s.tokens_per_ride if s.tokens_on and not demo else 0


def enough(user, demo=False, settings=None):
    return not tokens.short(user, price(demo, settings))


def start_work(user, vehicle, demo):
    """Before a rider goes online for rides: their free tokens the first time, then enough for one ride."""
    s = RideSettings.load()
    need = price(demo, s)
    if not need:
        return
    if s.free_tokens and tokens.grant_free(user, SERVICE, s.free_tokens, vehicle.registration if vehicle else ""):
        notice(user, f"{s.free_tokens} free tokens", f"Use them by {tokens.use_by()}. Each ride you accept takes {need}. Your fares stay yours.", "/rideDesk", 3600)
    if not enough(user, demo, s):
        raise RideError(f"You need {need} tokens to take a ride and you have {tokens.plain(tokens.balance(user))}. Buy tokens first.", "TOKENS")


def charge(offer, ride, user):
    """Inside the transaction that accepts the ride."""
    need = price(ride.is_demo)
    if not need:
        return
    try:
        entry = tokens.charge(user, SERVICE, offer.pk, need, f"Ride {ride.code}")
    except tokens.NotEnough as e:
        raise RideError(f"You need {need} tokens to take a ride and you have {tokens.plain(e.balance)}. Buy tokens first.", "TOKENS")
    log(ride, "TOKENS_TAKEN", by=user, note=f"{need} tokens")
    if entry.balance_after < need:
        notice(user, "Your tokens are finished", "Finish this ride as usual. Buy tokens to get the next one.", "/rideDesk", 3600)


def give_back(ride, reason):
    """The rider on this ride gets their tokens back. Call it before the rider is taken off the ride."""
    offer = ride.offers.filter(rider=ride.rider, status__in=(RideOffer.Status.ACCEPTED, RideOffer.Status.DROPPED)).first() if ride.rider_id else None
    back = tokens.give_back(SERVICE, offer.pk, reason, f"Ride {ride.code}: tokens given back") if offer else None
    if back is not None:
        log(ride, "TOKENS_BACK", note=f"{tokens.plain(back.tokens)} tokens")
    return back


def for_rider(user, vehicle, demo):
    """The rider's screen: nothing at all while tokens are off."""
    s = RideSettings.load()
    need = price(demo, s)
    if not need:
        return None
    has = tokens.balance(user)
    return {"balance": tokens.plain(has), "per_ride": need, "enough": has >= need, "rides_left": int(max(has, 0) // need),
            "free": s.free_tokens if s.free_tokens and tokens.free_waiting(user, SERVICE, vehicle.registration or "") else 0,
            "expiry": tokens.expiry(user)}
