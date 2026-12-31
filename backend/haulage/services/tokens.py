# haulage/services/tokens.py: what a job costs its owner in tokens (Omaria, 2026-12-31).
#
# Quoting is free. The owner pays once, when a customer picks their quote: a flat number by vehicle
# size, however many trips it takes, from the person's own balance (jobtokens/services.py). The price
# they agreed is never touched. Off until an admin switches it on in Settings.
#   checking in     needs enough for one job with that vehicle
#   given back      the customer cancels or isn't there; at most returns_a_month by itself, then an
#                   admin decides. Not when the owner cancels.
# A job already confirmed is never stopped by a low balance. Demo jobs are free.

from haulage.models import HaulReport, HaulSettings
from haulage.services import market
from haulage.services.common import HaulError
from jobtokens import services as tokens

SERVICE = "HAUL"
CUSTOMER_LEFT = "CUSTOMER"


def price(vehicle, demo=False, settings=None):
    """Tokens for one job with this vehicle (a transport.Vehicles row), 0 while the switch is off."""
    s = settings or HaulSettings.load()
    return int(market.size_of(s, vehicle.tonnage)["tokens"]) if s.tokens_on and not demo else 0


def missing(user, need):
    return tokens.short(user, need)


def buy_first(need, user):
    return HaulError(f"You need {need} tokens for a job with this vehicle and you have {tokens.plain(tokens.balance(user))}. Buy tokens first.", code="TOKENS")


def start_work(user, vehicle, demo):
    """Before they check in: free tokens the first time, then enough for one job."""
    s = HaulSettings.load()
    need = price(vehicle, demo, s)
    if not need:
        return
    if s.free_tokens and tokens.grant_free(user, SERVICE, s.free_tokens, vehicle.registration or ""):
        market.notice(user, f"{s.free_tokens} free tokens", f"Each job takes {need} with this vehicle. What customers pay stays yours.", market.OWNER_SCREEN, 3600)
    if tokens.short(user, need):
        raise buy_first(need, user)


def charge(request, by):
    """In the transaction that confirms the job. Raises when the owner has too few."""
    need = price(request.vehicle.vehicle, request.is_demo)
    if not need:
        return
    user = request.owner.user
    try:
        tokens.charge(user, SERVICE, request.token_job, need, f"Job {request.code}")
    except tokens.NotEnough:
        raise buy_first(need, user)
    market.log(request, "TOKENS_TAKEN", by=by, note=f"{need} tokens")


def give_back(request, admin=None):
    """
    The customer left the job. Past the month's limit it waits for an admin, because two people could
    cancel in the app and still do the job for cash. An admin's own decision has no limit.
    """
    if not request.owner_id or not was_charged(request):
        return None
    s, user = HaulSettings.load(), request.owner.user
    if admin is None and tokens.returns_in_month(user, SERVICE, CUSTOMER_LEFT) >= s.returns_a_month:
        market.open_report(request, HaulReport.Kind.TOKENS, f"{s.returns_a_month} jobs' tokens were already given back to this owner this month. Decide about this one.")
        return None
    back = tokens.give_back(SERVICE, request.token_job, "ADMIN" if admin else CUSTOMER_LEFT, f"Job {request.code}: tokens given back")
    if back is not None:
        market.log(request, "TOKENS_BACK", by=admin, note=f"{tokens.plain(back.tokens)} tokens")
    return back


def was_charged(request):
    """This pick, not an earlier one of another owner."""
    from haulage.models import HaulEvent

    return HaulEvent.objects.filter(request=request, kind="TOKENS_TAKEN", at__gte=request.confirmed_at).exists()


def for_owner(user, vehicle, demo=False):
    """The owner's screen: None while tokens are off."""
    s = HaulSettings.load()
    if not s.tokens_on or demo or vehicle is None:
        return None
    need, has = price(vehicle, demo, s), tokens.balance(user)
    return {"balance": tokens.plain(has), "per_job": need, "enough": has >= need, "jobs_left": int(max(has, 0) // need) if need else 0,
            "free": s.free_tokens if s.free_tokens and tokens.free_waiting(user, SERVICE, vehicle.registration or "") else 0, "expiry": tokens.expiry(user)}
