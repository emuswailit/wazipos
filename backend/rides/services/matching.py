# rides/services/matching.py: finding a rider.
#
# The nearest free rider is asked, alone, for RideSettings.answer_seconds. No, or no answer: the
# next nearest. The distance widens while the search goes on, and the request closes after
# RideSettings.search_seconds with the passenger told. advance() moves a search on: it is called by
# the passenger's app (it asks every few seconds), by every answer, and by Celery every 10 seconds,
# so a search never hangs on any one of them.

from django.contrib.gis.geos import Polygon
from django.db import IntegrityError, transaction
from django.utils import timezone

from rides.models import Ride, RideOffer, Rider, RideSettings
from rides.services.common import RideError, changed, first_of, log, notice, road_km, tell_user

WIDEN_BY = 0.66  # of the search time: the widest distance is reached by then


def users_on_rides(user_ids=None):
    qs = Ride.objects.filter(status__in=Ride.WITH_RIDER, rider__isnull=False)
    if user_ids is not None:
        qs = qs.filter(rider__user_id__in=user_ids)
    return set(qs.values_list("rider__user_id", flat=True))


def _carrying_parcels(user_ids):
    """Of these people, those out on a delivery."""
    from logistics.models import DeliveryAgent
    from logistics.utils.deliveries import _busy_agent_ids

    agents = dict(DeliveryAgent.objects.filter(user_id__in=user_ids).values_list("id", "user_id"))
    return {agents[a] for a in _busy_agent_ids(list(agents)) if a in agents}


def free_riders(point, within_km, demo, settings, exclude_user=None, exclude_riders=(), limit=1):
    """[(rider, km)] free now within `within_km` by road, nearest first."""
    from rides.services import tokens
    from rides.services.riders import paper_problems, sacco_place, side_of, wallet_for

    deg = within_km / 100  # about 110 km to a degree at the equator: a box a little too big, measured below
    box = Polygon.from_bbox((point.x - deg, point.y - deg, point.x + deg, point.y + deg))
    box.srid = 4326
    fresh = timezone.now() - timezone.timedelta(seconds=settings.fresh_seconds)
    qs = (Rider.objects.filter(status=Rider.Status.APPROVED, online=True, takes_rides=True, last_seen_at__gte=fresh, last_point__coveredby=box)
          .exclude(rides__status__in=Ride.WITH_RIDER).exclude(offers__status=RideOffer.Status.OFFERED).select_related("user"))
    if exclude_user is not None:
        qs = qs.exclude(user=exclude_user)
    if exclude_riders:
        qs = qs.exclude(id__in=list(exclude_riders))
    near = sorted(((r, road_km(point, r.last_point)) for r in qs[:300]), key=lambda x: x[1])
    near = [x for x in near if x[1] <= within_km]
    carrying = _carrying_parcels([r.user_id for r, _ in near]) if near else set()
    out = []
    for rider, km in near:
        if rider.user_id in carrying or paper_problems(rider):
            continue
        _person, vehicle = sacco_place(rider.user)
        if vehicle is None or side_of(vehicle) != demo or wallet_for(rider.user, vehicle) is None:
            continue
        if not tokens.enough(rider.user, demo, settings):
            continue
        out.append((rider, km))
        if len(out) >= limit:
            break
    return out


def _within(ride, s):
    spent = (timezone.now() - ride.search_started_at).total_seconds()
    share = min(1.0, spent / max(1.0, s.search_seconds * WIDEN_BY))
    lo, hi = float(s.search_km), max(float(s.search_km), float(s.max_search_km))
    return lo + (hi - lo) * share


def advance(ride_id):
    """Expire an unanswered offer, ask the next rider, or close the search. Safe to call any time."""
    s = RideSettings.load()
    with transaction.atomic():
        ride = Ride.objects.select_for_update().filter(pk=ride_id, status=Ride.Status.SEARCHING).first()
        if ride is None:
            return
        now = timezone.now()
        offer = ride.offers.filter(status=RideOffer.Status.OFFERED).select_related("rider").first()
        if offer is not None:
            if offer.expires_at > now:
                return
            _end_offer(offer, RideOffer.Status.EXPIRED)
        if (now - ride.search_started_at).total_seconds() >= s.search_seconds:
            ride.status = Ride.Status.NO_RIDER
            ride.save(update_fields=["status", "updated"])
            log(ride, "NO_RIDER", note=f"{ride.offers.count()} riders asked")
            notice(ride.passenger, "No rider found", "No rider took your trip this time. Try again in a few minutes.")
            changed(ride)
            return
        asked = list(ride.offers.values_list("rider_id", flat=True))
        for rider, km in free_riders(ride.pickup, _within(ride, s), ride.is_demo, s, exclude_user=ride.passenger, exclude_riders=asked, limit=5):
            if _ask(ride, rider, km, s, now):
                return


def _ask(ride, rider, km, s, now):
    # Two searches can pick the same rider at the same moment: the lock and the constraint let one through.
    locked = Rider.objects.select_for_update(skip_locked=True).filter(pk=rider.pk, online=True).first()
    if locked is None or locked.rides.filter(status__in=Ride.WITH_RIDER).exists():
        return False
    try:
        with transaction.atomic():
            offer = RideOffer.objects.create(ride=ride, rider=rider, km_away=km, expires_at=now + timezone.timedelta(seconds=s.answer_seconds))
    except IntegrityError:
        return False
    log(ride, "ASKED", note=f"{km} km away")
    tell_user(rider.user_id, {"event": "offer", "offer": str(offer.id)})
    notice(rider.user, f"New ride: KES {ride.fare:,.0f}", f"{km} km away. From {ride.pickup_name} to {ride.destination_name}.", "/rideDesk", s.answer_seconds)
    changed(ride)
    try:
        from rides.tasks import advance_ride

        transaction.on_commit(lambda: _later(advance_ride, ride.pk, s.answer_seconds + 1))
    except Exception:  # noqa: BLE001 - the sweep does it
        pass
    return True


def _later(task, ride_id, seconds):
    try:
        task.apply_async(args=[str(ride_id)], countdown=seconds, retry=False)
    except Exception:  # noqa: BLE001 - no broker: the sweep and the passenger's app move it on
        pass


def _end_offer(offer, status):
    RideOffer.objects.filter(pk=offer.pk, status=RideOffer.Status.OFFERED).update(status=status, answered_at=timezone.now())
    tell_user(offer.rider.user_id, {"event": "offer_gone", "offer": str(offer.id)})


def close_offer(offer, status):
    """The rider said no, or went offline: ask the next one."""
    with transaction.atomic():
        ride = Ride.objects.select_for_update().get(pk=offer.ride_id)
        _end_offer(offer, status)
        log(ride, "DECLINED")
    advance(ride.pk)


def answer(user, data):
    """AnswerOffer {offer, accept}"""
    offer = RideOffer.objects.filter(pk=_uuid(data.get("offer")), rider__user=user).select_related("rider").first()
    if offer is None:
        raise RideError("That ride is no longer available", "GONE")
    yes = data.get("accept")
    if yes not in (True, "true", "True", 1, "1"):
        if offer.status == RideOffer.Status.OFFERED:
            close_offer(offer, RideOffer.Status.DECLINED)
        return None
    from rides.services import tokens
    from rides.services.riders import problems, sacco_place

    with transaction.atomic():
        ride = Ride.objects.select_for_update().get(pk=offer.ride_id)
        offer = RideOffer.objects.select_for_update().get(pk=offer.pk)
        rider = Rider.objects.select_for_update().get(pk=offer.rider_id)
        if offer.status == RideOffer.Status.ACCEPTED and ride.rider_id == rider.pk and ride.status in Ride.WITH_RIDER:
            return ride  # tapped twice, or the first answer was lost on the way
        if offer.status != RideOffer.Status.OFFERED or ride.status != Ride.Status.SEARCHING or offer.expires_at <= timezone.now():
            raise RideError("That ride is no longer available", "GONE")
        if rider.status != Rider.Status.APPROVED or not rider.online or rider.rides.filter(status__in=Ride.WITH_RIDER).exists():
            raise RideError("You can't take this ride right now", "GONE")
        stop = problems(user, rider)
        if stop:
            raise RideError(stop[0][1], stop[0][0])
        if user.pk in _carrying_parcels([user.pk]):
            raise RideError("Finish your delivery before you take a ride")
        _person, vehicle = sacco_place(user)
        tokens.charge(offer, ride, user)
        now = timezone.now()
        offer.status, offer.answered_at = RideOffer.Status.ACCEPTED, now
        offer.save(update_fields=["status", "answered_at"])
        ride.rider, ride.vehicle, ride.plate, ride.sacco = rider, vehicle, vehicle.registration or "", vehicle.entity
        ride.status, ride.accepted_at, ride.told = Ride.Status.ACCEPTED, now, {}
        ride.save()
        log(ride, "ACCEPTED", by=user, note=f"{offer.km_away} km away")
        notice(ride.passenger, "Your rider is on the way", f"{first_of(user)}, {ride.plate}. Your start code is {ride.start_code}.")
        changed(ride)
    return ride


def _uuid(value):
    import uuid

    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        return None


def sweep():
    """Celery, every 10 seconds."""
    n = 0
    for ride_id in Ride.objects.filter(status=Ride.Status.SEARCHING).values_list("pk", flat=True)[:500]:
        advance(ride_id)
        n += 1
    return n
