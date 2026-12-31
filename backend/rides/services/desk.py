# rides/services/desk.py: the rider's screen: what they're missing, the ride offered, the ride they're on, earnings.

import datetime

from django.db.models import Count, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone

from rides.models import Ride, RideOffer, RidePayment
from rides.services import present
from rides.services.access import hailing_open
from rides.services import tokens
from rides.services.riders import can_be_rider, problems, rider_of, sacco_place, side_of


def _earned(rider, start, end):
    a = timezone.make_aware(datetime.datetime.combine(start, datetime.time.min))
    b = timezone.make_aware(datetime.datetime.combine(end + datetime.timedelta(days=1), datetime.time.min))
    return RidePayment.objects.filter(ride__rider=rider, status="SUCCESS", is_extra=False, settled_at__gte=a, settled_at__lt=b)


def home(user):
    rider = rider_of(user)
    person, vehicle = sacco_place(user)
    out = {
        "is_rider": can_be_rider(user), "open": hailing_open(user), "sacco": person.entity.title if person and person.entity_id else None,
        "plate": vehicle.registration if vehicle else None, "profile": present.rider_profile(rider),
        "missing": [{"code": c, "text": t} for c, t in problems(user, rider)], "offer": None, "ride": None, "unpaid": [], "today": None,
        "tokens": tokens.for_rider(user, vehicle, side_of(vehicle)) if vehicle else None,
    }
    if rider is None:
        return out
    offer = rider.offers.filter(status=RideOffer.Status.OFFERED, expires_at__gt=timezone.now()).select_related("ride__passenger").first()
    out["offer"] = present.offer_out(offer) if offer else None
    ride = rider.rides.filter(status__in=Ride.WITH_RIDER).select_related("passenger", "rider__user", "sacco").first()
    out["ride"] = present.for_rider(ride) if ride else None
    # Trips just finished and still to be paid (cash to confirm, or a payment on its way).
    out["unpaid"] = [present.for_rider(r) for r in rider.rides.filter(status=Ride.Status.ENDED).select_related("passenger", "rider__user", "sacco").order_by("-ended_at")[:5]]
    today = timezone.localdate()
    t = _earned(rider, today, today).aggregate(total=Sum("amount"), trips=Count("id"))
    out["today"] = {"total": str(t["total"] or 0), "trips": t["trips"]}
    return out


def earnings(user, data):
    """Earnings {week: 0 this week, 1 last week...}: Monday to Sunday, by day and by method."""
    from rides.services.common import RideError

    rider = rider_of(user)
    if rider is None:
        raise RideError("You aren't a rider yet")
    try:
        back = min(52, max(0, int(data.get("week") or 0)))
    except (TypeError, ValueError):
        back = 0
    today = timezone.localdate()
    monday = today - datetime.timedelta(days=today.weekday() + 7 * back)
    rows = _earned(rider, monday, monday + datetime.timedelta(days=6))
    by_day = {r["d"]: r for r in rows.annotate(d=TruncDate("settled_at")).values("d").annotate(total=Sum("amount"), trips=Count("id"))}
    days = []
    for i in range(7):
        d = monday + datetime.timedelta(days=i)
        r = by_day.get(d) or {}
        days.append({"date": d.isoformat(), "total": str(r.get("total") or 0), "trips": r.get("trips", 0)})
    by = {r["method"]: r["t"] for r in rows.values("method").annotate(t=Sum("amount"))}
    return {
        "week": back, "from": monday.isoformat(), "to": (monday + datetime.timedelta(days=6)).isoformat(), "days": days,
        "total": str(sum(by.values()) if by else 0), "trips": sum(d["trips"] for d in days),
        "to_wallet": str((by.get("WALLET") or 0) + (by.get("MOBILE") or 0)), "cash": str(by.get("CASH") or 0),
        "acceptance": present.acceptance(rider, timezone.now() - datetime.timedelta(days=30)), "rating": rider.rating,
    }
