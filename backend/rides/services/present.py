# rides/services/present.py: what each side is shown of a ride.
#
# Phone numbers and positions are shown to the other side only between "accepted" and the end of
# the trip. The start code is shown to the passenger only: the rider has to be told it.

from django.db.models import Avg, Q
from django.utils import timezone

from rides.models import Ride, RideOffer, RidePayment, RideRating, RideSettings
from rides.services.common import first_of, latlng, name_of


def file_url(f):
    """A signed link that expires (network/storage.py); the app adds the server's address."""
    return f.url if f else None


def _iso(d):
    return d.isoformat() if d else None


def passenger_rating(user):
    v = RideRating.objects.filter(by="RIDER", ride__passenger=user).aggregate(a=Avg("stars"))["a"]
    return round(v, 1) if v is not None else None


def payment_out(p):
    return {
        "id": str(p.id), "method": p.method, "status": p.status, "amount": str(p.amount), "message": p.message,
        "paid_from": p.paid_from, "created": _iso(p.created), "settled_at": _iso(p.settled_at), "is_extra": p.is_extra,
        "reference": p.reference,
    }


def _core(ride):
    return {
        "id": str(ride.id), "code": ride.code, "status": ride.status, "status_label": ride.get_status_display(),
        "pickup": {**latlng(ride.pickup), "name": ride.pickup_name},
        "destination": {**latlng(ride.destination), "name": ride.destination_name},
        "km": float(ride.km), "minutes": ride.minutes, "route": ride.route, "is_estimate": ride.is_estimate, "rates": ride.rates,
        "fare": str(ride.fare), "method": ride.method, "is_demo": ride.is_demo, "plate": ride.plate,
        "sacco": ride.sacco.title if ride.sacco_id else None,
        "created": _iso(ride.created), "accepted_at": _iso(ride.accepted_at), "arrived_at": _iso(ride.arrived_at),
        "started_at": _iso(ride.started_at), "ended_at": _iso(ride.ended_at), "completed_at": _iso(ride.completed_at),
        "cancelled_at": _iso(ride.cancelled_at), "cancelled_by": ride.cancelled_by, "cancel_reason": ride.cancel_reason,
        "cleared": bool(ride.cleared_reason),
    }


def for_passenger(ride):
    from rides.services.riders import progress

    live = ride.status in Ride.WITH_RIDER
    out = _core(ride)
    out["start_code"] = ride.start_code if ride.status in (Ride.Status.ACCEPTED, Ride.Status.ARRIVED) else None
    out["share_token"] = ride.share_token if live else None
    rider = ride.rider
    out["rider"] = None
    if rider is not None:
        out["rider"] = {
            "name": first_of(rider.user) if not live else name_of(rider.user), "photo": file_url(rider.photo), "rating": rider.rating,
            "trips": rider.rides.filter(status=Ride.Status.COMPLETED).count(), "phone": rider.user.phone if live else None,
        }
        out.update(progress(ride, rider))
    if ride.status == Ride.Status.SEARCHING:
        s = RideSettings.load()
        out["search_seconds_left"] = max(0, int(s.search_seconds - (timezone.now() - ride.search_started_at).total_seconds()))
        out["asked"] = ride.offers.count()
    last = ride.payments.first()
    out["payment"] = payment_out(last) if last else None
    out["my_rating"] = ride.ratings.filter(by="PASSENGER").values("stars", "comment").first()
    return out


def for_rider(ride):
    from rides.services.riders import progress

    live = ride.status in Ride.WITH_RIDER
    out = _core(ride)
    p = ride.passenger
    out["passenger"] = {"name": first_of(p), "rating": passenger_rating(p), "phone": p.phone if live else None,
                        "position": latlng(ride.passenger_point) if ride.status in (Ride.Status.ACCEPTED, Ride.Status.ARRIVED) else None}
    out.update(progress(ride, ride.rider))
    last = ride.payments.first()
    out["payment"] = {"method": last.method, "status": last.status, "amount": str(last.amount)} if last else None
    out["my_rating"] = ride.ratings.filter(by="RIDER").values("stars", "comment").first()
    return out


def offer_out(offer):
    r = offer.ride
    return {
        "id": str(offer.id), "ride": str(r.id), "fare": str(r.fare), "km_away": float(offer.km_away), "km": float(r.km), "minutes": r.minutes,
        "pickup": {**latlng(r.pickup), "name": r.pickup_name}, "destination": {**latlng(r.destination), "name": r.destination_name},
        "method": r.method, "passenger_rating": passenger_rating(r.passenger),
        "seconds_left": max(0, int((offer.expires_at - timezone.now()).total_seconds())), "expires_at": _iso(offer.expires_at),
    }


def receipt_row(ride, role):
    """A line of the trip history."""
    return {
        "id": str(ride.id), "code": ride.code, "status": ride.status, "status_label": ride.get_status_display(), "fare": str(ride.fare),
        "km": float(ride.km), "pickup": ride.pickup_name, "destination": ride.destination_name, "method": ride.method, "created": _iso(ride.created),
        "with": (first_of(ride.rider.user) if ride.rider_id else None) if role == "PASSENGER" else first_of(ride.passenger), "plate": ride.plate,
        "rated": any(x.by == role for x in ride.ratings.all()),
    }


def rider_profile(rider):
    if rider is None:
        return None
    return {
        "id": str(rider.id), "status": rider.status, "status_label": rider.get_status_display(), "status_reason": rider.status_reason,
        "licence_number": rider.licence_number, "licence_expiry": _iso(rider.licence_expiry), "licence_photo": file_url(rider.licence_photo),
        "insurance_number": rider.insurance_number, "insurance_expiry": _iso(rider.insurance_expiry), "insurance_photo": file_url(rider.insurance_photo),
        "photo": file_url(rider.photo), "rating": rider.rating, "rating_count": rider.rating_count,
        "online": rider.online, "online_since": _iso(rider.online_since),
        "work": "BOTH" if rider.takes_rides and rider.takes_deliveries else "DELIVERIES" if rider.takes_deliveries else "RIDES",
    }


def acceptance(rider, since):
    """Share of the rides offered that were taken, or None before any."""
    from django.db.models import Count

    S = RideOffer.Status
    n = rider.offers.filter(created__gte=since).aggregate(
        yes=Count("id", filter=Q(status__in=[S.ACCEPTED, S.DROPPED])),
        all=Count("id", filter=Q(status__in=[S.ACCEPTED, S.DROPPED, S.DECLINED, S.EXPIRED])))
    return round(100 * n["yes"] / n["all"]) if n["all"] else None


PAID = RidePayment.Status.SUCCESS
