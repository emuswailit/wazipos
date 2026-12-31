# rides/services/trip.py: the ride itself, from the request to the destination.
#
#   request -> SEARCHING -> ACCEPTED -> ARRIVED -> ONGOING -> ENDED -> COMPLETED (once paid)
#   Either side can cancel, free, until the trip starts. A rider who cancels only leaves: the
#   passenger's search goes on without them.

import secrets

from django.contrib.gis.geos import Point
from django.db import IntegrityError, transaction
from django.utils import timezone

from core.demo import viewer_is_demo
from rides.models import Ride, RideOffer
from rides.services import fares, matching, tokens
from rides.services.access import can_hail
from rides.services.common import RideError, changed, first_of, limited, log, metres, notice, point_from, tell_user, text
from rides.services.matching import _uuid

FAR_M = 500            # arriving or ending further away than this has to be confirmed
CODE_TRIES = 5
LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _new_code():
    while True:
        code = "BR" + "".join(secrets.choice(LETTERS) for _ in range(6))
        if not Ride.objects.filter(code=code).exists():
            return code


def open_ride(user):
    return Ride.objects.filter(passenger=user, status__in=Ride.OPEN).select_related("rider__user").first()


def request(user, data):
    """RequestRide {quote, method: WALLET | MOBILE | CASH}"""
    if not can_hail(user):
        raise RideError("Boda rides aren't open yet", "OFF")
    if limited(user, "request", 20, 3600):
        raise RideError("Too many requests. Wait a few minutes and try again.")
    now_open = open_ride(user)
    if now_open is not None:
        raise RideError("Pay for your last ride first" if now_open.status == Ride.Status.ENDED else "You already have a ride", "OPEN_RIDE")
    if Ride.objects.filter(rider__user=user, status__in=Ride.WITH_RIDER).exists():
        raise RideError("Finish the ride you are giving first")
    method = str(data.get("method") or "CASH").upper()
    if method not in Ride.Method.values:
        raise RideError("Choose how you will pay")
    demo = viewer_is_demo(user)
    if demo:
        method = Ride.Method.CASH  # no real money in Demo mode
    q = fares.read_quote(user, data.get("quote"))
    a, b = (Point(q[k][1], q[k][0], srid=4326) for k in ("a", "b"))
    if not fares.in_service_area(a):
        raise RideError("Boda rides aren't available at that pickup yet", "OUT_OF_AREA")
    try:
        with transaction.atomic():
            ride = Ride.objects.create(
                code=_new_code(), passenger=user, is_demo=demo, pickup=a, pickup_name=q["an"], destination=b, destination_name=q["bn"],
                km=q["km"], minutes=q["min"], route=q["line"], is_estimate=q["est"], fare=q["fare"], rates=q["rates"], method=method,
                start_code=f"{secrets.randbelow(10000):04d}", search_started_at=timezone.now(),
            )
            log(ride, "REQUESTED", by=user, note=f"KES {ride.fare}, {ride.km} km")
            changed(ride)
    except IntegrityError:
        raise RideError("You already have a ride", "OPEN_RIDE")
    matching.advance(ride.pk)
    return Ride.objects.get(pk=ride.pk)


def _locked(ride_id, **who):
    ride = Ride.objects.select_for_update().filter(pk=_uuid(ride_id), **who).first()
    if ride is None:
        raise RideError("Ride not found", "GONE")
    return ride


def _forget_places(ride):
    """After the ride neither side sees where the other is."""
    ride.passenger_point, ride.passenger_seen_at = None, None


def passenger_cancel(user, data):
    with transaction.atomic():
        ride = _locked(data.get("ride"), passenger=user)
        if ride.status == Ride.Status.CANCELLED:
            return ride
        if ride.status not in (Ride.Status.SEARCHING, Ride.Status.ACCEPTED, Ride.Status.ARRIVED):
            raise RideError("The trip has started, so it can't be cancelled. Ask your rider to end it.")
        back = _cancel(ride, "PASSENGER", user, data.get("reason"))
        if ride.rider_id:
            notice(ride.rider.user, "Ride cancelled", f"The passenger cancelled. {'Your tokens are back. ' if back else ''}You're free for the next ride.", "/rideDesk")
    return ride


def _cancel(ride, by, user, reason):
    ride.status, ride.cancelled_at, ride.cancelled_by = Ride.Status.CANCELLED, timezone.now(), by
    ride.cancel_reason = text(reason, 300)
    _forget_places(ride)
    ride.save()
    for offer in ride.offers.filter(status=RideOffer.Status.OFFERED).select_related("rider"):
        matching._end_offer(offer, RideOffer.Status.WITHDRAWN)
    log(ride, "CANCELLED", by=user, note=f"{by.title()}: {ride.cancel_reason or 'no reason given'}")
    back = tokens.give_back(ride, by)
    changed(ride)
    return back


def rider_cancel(user, data):
    """
    The rider leaves before the trip starts: the search goes on with the others. When it is the
    passenger who never came, the ride closes instead and the rider's tokens come back.
    """
    with transaction.atomic():
        ride = _locked(data.get("ride"), rider__user=user)
        if ride.status not in (Ride.Status.ACCEPTED, Ride.Status.ARRIVED):
            raise RideError("This ride can't be cancelled now")
        reason = text(data.get("reason"), 300)
        if not reason:
            raise RideError("Say why you're cancelling")
        if reason == tokens.NO_SHOW:
            _no_show(ride, user, reason)
            return ride
        ride.offers.filter(rider=ride.rider).update(status=RideOffer.Status.DROPPED, answered_at=timezone.now())
        log(ride, "RIDER_LEFT", by=user, note=reason)
        ride.rider = ride.vehicle = ride.sacco = None
        ride.plate, ride.told = "", {}
        ride.accepted_at = ride.arrived_at = None
        ride.status, ride.search_started_at = Ride.Status.SEARCHING, timezone.now()
        ride.start_code = f"{secrets.randbelow(10000):04d}"
        ride.save()
        notice(ride.passenger, "Finding you another rider", "Your rider had to cancel. We're asking the next one.")
        changed(ride, user.pk)
    matching.advance(ride.pk)
    return Ride.objects.get(pk=ride.pk)


def _no_show(ride, user, reason):
    away = metres(ride.rider.last_point, ride.pickup)
    if ride.status != Ride.Status.ARRIVED or timezone.now() - ride.arrived_at < tokens.NO_SHOW_AFTER or away is None or away > FAR_M:
        raise RideError("Tap that you have arrived, call the passenger, and wait at the pickup for 5 minutes first")
    _cancel(ride, "RIDER", user, reason)
    notice(ride.passenger, "Ride cancelled", "Your rider waited at the pickup and couldn't find you. Hail again when you're ready.")


def _distance_check(ride, target, data, what):
    away = metres(ride.rider.last_point, target)
    if away is not None and away > FAR_M and data.get("confirm") not in (True, "true", 1):
        raise RideError(f"You look about {away / 1000:.1f} km from the {what}. Are you sure?", "FAR")
    return f"{away / 1000:.1f} km from the {what}" if away is not None and away > FAR_M else ""


def rider_arrived(user, data):
    with transaction.atomic():
        ride = _locked(data.get("ride"), rider__user=user)
        if ride.status == Ride.Status.ARRIVED:
            return ride
        if ride.status != Ride.Status.ACCEPTED:
            raise RideError("This ride has changed. Open it again.")
        note = _distance_check(ride, ride.pickup, data, "pickup")
        ride.status, ride.arrived_at = Ride.Status.ARRIVED, timezone.now()
        ride.save(update_fields=["status", "arrived_at", "updated"])
        log(ride, "ARRIVED", by=user, note=note)
        notice(ride.passenger, "Your rider has arrived", f"{ride.plate} is at {ride.pickup_name}. Give them your start code: {ride.start_code}.")
        changed(ride)
    return ride


def start(user, data):
    """StartRide {ride, code}: the passenger reads the 4-digit code to the rider."""
    from django.core.cache import cache

    ride_id = _uuid(data.get("ride"))
    key = f"rides:code:{ride_id}"
    if (cache.get(key) or 0) >= CODE_TRIES:
        raise RideError("Too many wrong codes. Wait two minutes and ask the passenger again.")
    with transaction.atomic():
        ride = _locked(ride_id, rider__user=user)
        if ride.status == Ride.Status.ONGOING:
            return ride
        if ride.status != Ride.Status.ARRIVED:
            raise RideError("Tap that you have arrived first" if ride.status == Ride.Status.ACCEPTED else "This ride has changed. Open it again.")
        if not secrets.compare_digest(str(data.get("code") or "").strip().encode(), ride.start_code.encode()):
            cache.set(key, (cache.get(key) or 0) + 1, 120)
            raise RideError("That code is wrong. Ask the passenger for the 4 digits on their screen.", "WRONG_CODE")
        ride.status, ride.started_at = Ride.Status.ONGOING, timezone.now()
        ride.save(update_fields=["status", "started_at", "updated"])
        log(ride, "STARTED", by=user)
        notice(ride.passenger, "Your trip has started", f"On the way to {ride.destination_name}. Have a safe ride.")
        changed(ride)
    return ride


def end(user, data):
    """EndRide {ride, confirm?}: at the destination. The fare stays what the passenger saw."""
    with transaction.atomic():
        ride = _locked(data.get("ride"), rider__user=user)
        if ride.status in (Ride.Status.ENDED, Ride.Status.COMPLETED):
            return ride
        if ride.status != Ride.Status.ONGOING:
            raise RideError("This trip hasn't started")
        note = _distance_check(ride, ride.destination, data, "destination")
        ride.status, ride.ended_at = Ride.Status.ENDED, timezone.now()
        _forget_places(ride)
        ride.save(update_fields=["status", "ended_at", "passenger_point", "passenger_seen_at", "updated"])
        log(ride, "ENDED", by=user, note=note)
        notice(ride.passenger, "You have arrived", f"{ride.destination_name}. Pay KES {ride.fare:,.0f}.", ttl=3600)
        changed(ride)
    return ride


def quote_change(user, data):
    ride = _changeable(Ride.objects.filter(pk=_uuid(data.get("ride")), passenger=user).select_related("rider").first())
    return fares.quote_change(user, ride, data)


def _changeable(ride):
    if ride is None or ride.status not in (Ride.Status.ACCEPTED, Ride.Status.ARRIVED, Ride.Status.ONGOING):
        raise RideError("The destination can't be changed now")
    return ride


def change_destination(user, data):
    q = fares.read_quote(user, data.get("quote"), salt=fares.CHANGE_SALT)
    with transaction.atomic():
        ride = _changeable(_locked(q["ride"], passenger=user))
        old = f"{ride.destination_name} (KES {ride.fare})"
        ride.destination = Point(q["b"][1], q["b"][0], srid=4326)
        ride.destination_name, ride.km, ride.minutes, ride.is_estimate = q["bn"], q["km"], q["min"], q["est"]
        ride.fare, ride.route = q["fare"], q["line"]
        ride.told = {k: v for k, v in ride.told.items() if k != "near_end"}
        ride.save()
        log(ride, "NEW_DESTINATION", by=user, note=f"{old} to {ride.destination_name} (KES {ride.fare})")
        notice(ride.rider.user, "New destination", f"{ride.destination_name}. The fare is now KES {float(ride.fare):,.0f}.", "/rideDesk")
        changed(ride)
    return Ride.objects.get(pk=ride.pk)


def passenger_position(user, data):
    """While the passenger's ride screen is open and the rider is coming: helps them meet."""
    point = point_from(data)
    ride = Ride.objects.filter(passenger=user, status__in=(Ride.Status.ACCEPTED, Ride.Status.ARRIVED)).select_related("rider").first()
    if ride is None:
        return {"kept": False}
    Ride.objects.filter(pk=ride.pk).update(passenger_point=point, passenger_seen_at=timezone.now())
    if ride.rider_id:
        tell_user(ride.rider.user_id, {"event": "passenger", "ride": str(ride.id), "latitude": point.y, "longitude": point.x})
    return {"kept": True}


# ---------------------------------------------------------------- share my trip

def share(user, data):
    with transaction.atomic():
        ride = _locked(data.get("ride"), passenger=user)
        if ride.status not in Ride.WITH_RIDER:
            raise RideError("You can share a trip once a rider has accepted it")
        if not ride.share_token:
            ride.share_token = secrets.token_urlsafe(24)
            ride.save(update_fields=["share_token", "updated"])
            log(ride, "SHARED", by=user)
    return ride.share_token


SHARE_AFTER_MINUTES = 30


def shared(token):
    """What someone with the link sees: no phone numbers, no full names, no fare. Closes soon after the ride."""
    ride = Ride.objects.filter(share_token=str(token or "x")).select_related("rider__user").first() if token else None
    if ride is None:
        raise RideError("This link doesn't work any more", "GONE")
    over = ride.ended_at or ride.cancelled_at
    if over and timezone.now() - over > timezone.timedelta(minutes=SHARE_AFTER_MINUTES):
        raise RideError("This trip is over, so the link has closed", "GONE")
    from rides.services.common import latlng
    from rides.services.riders import progress

    live = progress(ride, ride.rider)
    return {
        "status": ride.status, "passenger": first_of(ride.passenger), "rider": first_of(ride.rider.user) if ride.rider_id else None,
        "plate": ride.plate, "sacco": ride.sacco.title if ride.sacco_id else None,
        "pickup": {**latlng(ride.pickup), "name": ride.pickup_name},
        "destination": {**latlng(ride.destination), "name": ride.destination_name},
        "route": ride.route, "started_at": ride.started_at, "ended_at": ride.ended_at, **live,
    }


# ---------------------------------------------------------------- admin

def admin_close(admin, data):
    """CloseRide {ride, reason}: a ride that got stuck (a dead phone, a dispute). It is cancelled, nothing is charged."""
    reason = text(data.get("reason"), 300)
    if not reason:
        raise RideError("Say why you're closing this ride")
    with transaction.atomic():
        ride = _locked(data.get("ride"))
        if ride.status not in (Ride.Status.SEARCHING, *Ride.WITH_RIDER):
            raise RideError("This ride is already over")
        _cancel(ride, "ADMIN", admin, reason)
        notice(ride.passenger, "Ride closed", "WaziPOS closed your ride. You owe nothing for it.")
        if ride.rider_id:
            notice(ride.rider.user, "Ride closed", "WaziPOS closed this ride.", "/rideDesk")
    return ride
