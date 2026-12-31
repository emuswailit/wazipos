# rides/services/admin_data.py: the admin "Boda rides" page. WaziPOS platform admins only (views.py).

import datetime
from decimal import Decimal, InvalidOperation

from django.db.models import Avg, Count, F, Q, Sum
from django.utils import timezone

from rides.models import Ride, RideOffer, RidePayment, RideReport, Rider, RideSettings, RouteView, ServiceArea
from rides.services import present
from rides.services.common import RideError, latlng, log, name_of, notice, tell_admins, text
from rides.services.matching import _uuid

PAGE = 25
CANCELS_WATCHED = 3   # this many cancelled rides in 7 days puts someone on the list


def _day(value, default=None):
    try:
        return datetime.date.fromisoformat(str(value))
    except ValueError:
        return default


def _between(start, end):
    a = timezone.make_aware(datetime.datetime.combine(start, datetime.time.min))
    b = timezone.make_aware(datetime.datetime.combine(end + datetime.timedelta(days=1), datetime.time.min))
    return a, b


def live(_admin=None, _data=None):
    """The map: riders online, riders on a trip, passengers waiting."""
    riders, rides = [], []
    on = {r.rider_id: r for r in Ride.objects.filter(status__in=Ride.WITH_RIDER)}
    for r in Rider.objects.filter(online=True, last_point__isnull=False).select_related("user")[:1000]:
        ride = on.get(r.pk)
        riders.append({
            "id": str(r.id), "name": name_of(r.user), **latlng(r.last_point), "heading": r.last_heading, "ride": str(ride.id) if ride else None,
            "ride_status": ride.status if ride else None, "plate": ride.plate if ride else "",
            "seen_seconds": int((timezone.now() - r.last_seen_at).total_seconds()) if r.last_seen_at else None,
            "takes_rides": r.takes_rides, "takes_deliveries": r.takes_deliveries,
        })
    for r in Ride.objects.filter(status__in=[Ride.Status.SEARCHING, *Ride.WITH_RIDER]).select_related("passenger", "rider__user")[:500]:
        rides.append({
            "id": str(r.id), "code": r.code, "status": r.status, "status_label": r.get_status_display(), "passenger": name_of(r.passenger),
            "rider": name_of(r.rider.user) if r.rider_id else None, "pickup": {**latlng(r.pickup), "name": r.pickup_name},
            "destination": {**latlng(r.destination), "name": r.destination_name}, "fare": str(r.fare), "created": r.created.isoformat(),
        })
    return {"riders": riders, "rides": rides}


def overview(_admin, data):
    """Figures for a day (default today) or from / to."""
    today = timezone.localdate()
    start = _day(data.get("from"), today)
    end = _day(data.get("to"), start if data.get("from") else today)
    if end < start or (end - start).days > 366:
        raise RideError("Choose dates up to a year apart")
    a, b = _between(start, end)
    rides = Ride.objects.filter(created__gte=a, created__lt=b, is_demo=False)
    S = Ride.Status
    n = rides.aggregate(
        requests=Count("id"), completed=Count("id", filter=Q(status=S.COMPLETED)), cancelled=Count("id", filter=Q(status=S.CANCELLED)),
        by_passenger=Count("id", filter=Q(status=S.CANCELLED, cancelled_by="PASSENGER")), nobody=Count("id", filter=Q(status=S.NO_RIDER)),
        unpaid=Count("id", filter=Q(status=S.ENDED)), wait=Avg(F("arrived_at") - F("created"), filter=Q(arrived_at__isnull=False)),
        km=Sum("km", filter=Q(status=S.COMPLETED)),
    )
    paid = {r["method"]: r for r in RidePayment.objects.filter(status="SUCCESS", settled_at__gte=a, settled_at__lt=b, is_extra=False, ride__is_demo=False)
            .values("method").annotate(total=Sum("amount"), count=Count("id"))}
    week = timezone.now() - datetime.timedelta(days=7)
    from authentication.models import Users

    many = list(Ride.objects.filter(status=S.CANCELLED, cancelled_by="PASSENGER", cancelled_at__gte=week, accepted_at__isnull=False)
                .values("passenger").annotate(n=Count("id")).filter(n__gte=CANCELS_WATCHED).order_by("-n")[:20])
    left = list(RideOffer.objects.filter(status=RideOffer.Status.DROPPED, answered_at__gte=week)
                .values("rider__user").annotate(n=Count("id")).filter(n__gte=CANCELS_WATCHED).order_by("-n")[:20])
    people = Users.objects.in_bulk([x["passenger"] for x in many] + [x["rider__user"] for x in left])
    cancellers = [{"name": name_of(people[k]), "phone": people[k].phone, "count": x["n"], "role": role}
                  for role, rows, key in (("Passenger", many, "passenger"), ("Rider", left, "rider__user")) for x in rows for k in [x[key]] if k in people]
    return {
        "from": start.isoformat(), "to": end.isoformat(),
        "requests": n["requests"], "completed": n["completed"], "cancelled": n["cancelled"], "cancelled_by_passenger": n["by_passenger"],
        "nobody_took": n["nobody"], "unpaid": n["unpaid"], "km": float(n["km"] or 0),
        "wait_minutes": round(n["wait"].total_seconds() / 60, 1) if n["wait"] else None,
        "fares": [{"method": m, "label": label, "total": str(paid.get(m, {}).get("total") or 0), "count": paid.get(m, {}).get("count", 0)} for m, label in Ride.Method.choices],
        "online": Rider.objects.filter(online=True).count(), "on_trip": Ride.objects.filter(status__in=Ride.WITH_RIDER).count(),
        "waiting": Ride.objects.filter(status=S.SEARCHING).count(),
        "riders_to_approve": Rider.objects.filter(status=Rider.Status.PENDING).count(),
        "open_reports": RideReport.objects.exclude(status="RESOLVED").count(),
        "emergencies": RideReport.objects.filter(kind="EMERGENCY").exclude(status="RESOLVED").count(),
        "enabled": RideSettings.load().enabled, "cancellers": cancellers,
    }


def _page(qs, data):
    try:
        page = max(1, int(data.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    rows = list(qs[(page - 1) * PAGE:page * PAGE + 1])
    return rows[:PAGE], {"page": page, "more": len(rows) > PAGE}


def _people(q):
    """Users matching a phone number, or a rider's / passenger's exact name part."""
    from authentication.models import Users
    from transport.utils.fare_payments import _phone_candidates

    phones = _phone_candidates(q) if sum(c.isdigit() for c in q) >= 9 else []
    return list(Users.objects.filter(phone__in=phones).values_list("pk", flat=True)) if phones else []


def trips(_admin, data):
    """Trips {search: phone, plate or code; status; from; to; page}"""
    qs = Ride.objects.select_related("passenger", "rider__user", "sacco").order_by("-created")
    q = text(data.get("search"), 60)
    if q:
        plain = q.replace(" ", "").upper()
        qs = qs.filter(Q(code__iexact=plain) | Q(plate__iexact=q) | Q(plate__iexact=plain)
                       | Q(plate__iexact=f"{plain[:4]} {plain[4:]}") | Q(passenger__in=_people(q)) | Q(rider__user__in=_people(q)))
    status = str(data.get("status") or "").upper()
    if status == "LIVE":
        qs = qs.filter(status__in=[Ride.Status.SEARCHING, *Ride.WITH_RIDER])
    elif status in Ride.Status.values:
        qs = qs.filter(status=status)
    start, end = _day(data.get("from")), _day(data.get("to"))
    if start:
        qs = qs.filter(created__gte=_between(start, start)[0])
    if end:
        qs = qs.filter(created__lt=_between(end, end)[1])
    rows, page = _page(qs, data)
    return {"trips": [_trip_row(r) for r in rows], **page}


def _trip_row(r):
    return {
        "id": str(r.id), "code": r.code, "status": r.status, "status_label": r.get_status_display(), "passenger": name_of(r.passenger),
        "rider": name_of(r.rider.user) if r.rider_id else None, "plate": r.plate, "sacco": r.sacco.title if r.sacco_id else None,
        "pickup": r.pickup_name, "destination": r.destination_name, "fare": str(r.fare), "km": float(r.km), "method": r.method,
        "is_demo": r.is_demo, "created": r.created.isoformat(),
    }


def _ride(data):
    r = Ride.objects.filter(pk=_uuid(data.get("ride"))).select_related("passenger", "rider__user", "sacco").first()
    if r is None:
        raise RideError("Ride not found", "GONE")
    return r


def trip(_admin, data):
    """One trip: its timeline, riders asked, payments, ratings and problems. The route is asked for apart (route())."""
    r = _ride(data)
    minutes = {}
    for key, a, b in (("to_accept", r.created, r.accepted_at), ("to_arrive", r.accepted_at, r.arrived_at), ("trip", r.started_at, r.ended_at)):
        minutes[key] = round((b - a).total_seconds() / 60, 1) if a and b else None
    return {
        **_trip_row(r), "cancel_reason": r.cancel_reason, "cancelled_by": r.cancelled_by, "cleared_reason": r.cleared_reason,
        "passenger_phone": r.passenger.phone, "rider_phone": r.rider.user.phone if r.rider_id else None, "rider_id": str(r.rider_id) if r.rider_id else None,
        "is_estimate": r.is_estimate, "rates": r.rates, "took": minutes, "travelled_km": float(r.travelled_km),
        "events": [{"kind": e.kind, "note": e.note, "by": name_of(e.by) if e.by_id else None, "at": e.at.isoformat()} for e in r.events.select_related("by")],
        "offers": [{"rider": name_of(o.rider.user), "status": o.status, "label": o.get_status_display(), "km_away": float(o.km_away), "at": o.created.isoformat()}
                   for o in r.offers.select_related("rider__user").order_by("created")],
        "payments": [present.payment_out(p) for p in r.payments.all()],
        "ratings": [{"by": x.by, "stars": x.stars, "comment": x.comment} for x in r.ratings.all()],
        "reports": [_report_row(x) for x in r.reports.select_related("raised_by", "ride")],
        "route_views": [{"by": name_of(v.admin) if v.admin_id else "Former admin", "at": v.at.isoformat()} for v in r.route_views.select_related("admin")[:20]],
    }


def route(admin, data):
    """Someone's movements: opening them is recorded, with who and when."""
    r = _ride(data)
    RouteView.objects.create(ride=r, admin=admin)
    log(r, "ROUTE_OPENED", by=admin)
    points = list(r.points.all())
    return {
        "pickup": {**latlng(r.pickup), "name": r.pickup_name}, "destination": {**latlng(r.destination), "name": r.destination_name}, "planned": r.route,
        "to_pickup": [latlng(p.point) for p in points if not p.on_trip], "on_trip": [latlng(p.point) for p in points if p.on_trip],
        "deleted": not points and r.created < timezone.now() - datetime.timedelta(days=RideSettings.load().keep_route_days),
    }


# ---------------------------------------------------------------- riders

def riders(_admin, data):
    """Riders {status, search, page}"""
    from rides.services import passports
    from rides.services.riders import paper_problems, sacco_place

    qs = Rider.objects.select_related("user").order_by("-updated")
    status = str(data.get("status") or "").upper()
    if status == "ONLINE":
        qs = qs.filter(online=True)
    elif status in Rider.Status.values:
        qs = qs.filter(status=status)
    q = text(data.get("search"), 60)
    if q:
        from transport.models import Vehicles

        plate = Vehicles.objects.filter(Q(registration__iexact=q) | Q(registration__iexact=q.replace(" ", ""))).values_list("driver__user_id", flat=True)
        qs = qs.filter(Q(user__in=_people(q)) | Q(user__in=[p for p in plate if p]))
    rows, page = _page(qs, data)
    out = []
    for r in rows:
        person, vehicle = sacco_place(r.user)
        out.append({"id": str(r.id), "name": name_of(r.user), "phone": r.user.phone, "status": r.status, "status_label": r.get_status_display(),
                    "sacco": person.entity.title if person and person.entity_id else None, "plate": vehicle.registration if vehicle else None,
                    "online": r.online, "rating": r.rating, "papers": [t for _c, t in paper_problems(r)], "check_passport": passports.registration(r.user) is not None and not passports.is_checked(r.user, r),
                    "licence_expiry": r.licence_expiry.isoformat() if r.licence_expiry else None,
                    "insurance_expiry": r.insurance_expiry.isoformat() if r.insurance_expiry else None})
    return {"riders": out, **page}


def _rider(data):
    r = Rider.objects.filter(pk=_uuid(data.get("rider"))).select_related("user", "reviewed_by").first()
    if r is None:
        raise RideError("Rider not found", "GONE")
    return r


def rider(_admin, data):
    from rides.services import passports
    from rides.services.riders import problems, sacco_place

    r = _rider(data)
    person, vehicle = sacco_place(r.user)
    month = timezone.now() - datetime.timedelta(days=30)
    paid = RidePayment.objects.filter(ride__rider=r, status="SUCCESS", is_extra=False)
    return {
        **present.rider_profile(r), "user": str(r.user_id), "name": name_of(r.user), "phone": r.user.phone, "passport": passports.out(r),
        "sacco": person.entity.title if person and person.entity_id else None, "plate": vehicle.registration if vehicle else None,
        "missing": [t for _c, t in problems(r.user, r)], "acceptance": present.acceptance(r, month),
        "trips": r.rides.filter(status=Ride.Status.COMPLETED).count(), "left_30": r.offers.filter(status="DROPPED", created__gte=month).count(),
        "earned_30": str(paid.filter(settled_at__gte=month).aggregate(s=Sum("amount"))["s"] or 0),
        "reports": RideReport.objects.filter(ride__rider=r).count(),
        "reviewed_by": name_of(r.reviewed_by) if r.reviewed_by_id else None, "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
        "comments": [{"stars": x.stars, "comment": x.comment, "at": x.created.isoformat()} for x in _rider_ratings(r)],
    }


def check_passport(admin, data):
    """CheckPassport {rider, photo_page?}: read the number again, from the same photo or a clearer one."""
    from rides.services import passports

    r = _rider(data)
    passports.read_again(admin, r, data.get("photo_page") or None)
    return rider(admin, data)


def confirm_passport(admin, data):
    """ConfirmPassport {rider, looked}: the admin's own check, kept with their name and the time."""
    from rides.services import passports

    passports.confirm(admin, _rider(data), data.get("looked"))
    return rider(admin, data)


def _rider_ratings(r):
    from rides.models import RideRating

    return RideRating.objects.filter(ride__rider=r, by="PASSENGER").order_by("-created")[:10]


def set_rider(admin, data):
    """SetRiderStatus {rider, status: APPROVED | REJECTED | SUSPENDED, reason}: always a person's decision, never automatic."""
    from rides.services.riders import go_offline, problems

    r = _rider(data)
    status, reason = str(data.get("status") or "").upper(), text(data.get("reason"), 300)
    if status not in ("APPROVED", "REJECTED", "SUSPENDED"):
        raise RideError("Choose approve, not approved or suspend")
    if status == "APPROVED":
        stop = problems(r.user, r)
        if stop:
            raise RideError(f"Not ready: {stop[0][1]}")
    elif not reason:
        raise RideError("Give the reason: the rider sees it")
    r.status, r.status_reason, r.reviewed_by, r.reviewed_at = status, "" if status == "APPROVED" else reason, admin, timezone.now()
    r.save(update_fields=["status", "status_reason", "reviewed_by", "reviewed_at", "updated"])
    if status != "APPROVED" and r.online and not r.rides.filter(status__in=Ride.WITH_RIDER).exists():
        go_offline(r.user, forced=True)
    notice(r.user, {"APPROVED": "You're approved for boda rides", "REJECTED": "Your papers need another look", "SUSPENDED": "You're suspended from boda rides"}[status],
           "Go online in WaziPOS to get rides." if status == "APPROVED" else reason, "/rideDesk", 86400)
    tell_admins({"event": "rider", "rider": str(r.id)})
    return rider(admin, {"rider": r.id})


# ---------------------------------------------------------------- problems

def _report_row(x):
    return {
        "id": str(x.id), "kind": x.kind, "kind_label": x.get_kind_display(), "status": x.status, "status_label": x.get_status_display(),
        "details": x.details, "outcome": x.outcome, "raised_by": name_of(x.raised_by) if x.raised_by_id else "WaziPOS (automatic)",
        "phone": x.raised_by.phone if x.raised_by_id else None, "ride": str(x.ride_id) if x.ride_id else None, "code": x.ride.code if x.ride_id else None,
        "point": latlng(x.point), "created": x.created.isoformat(), "handled_at": x.handled_at.isoformat() if x.handled_at else None,
    }


def reports(_admin, data):
    """Reports {status: OPEN_ALL | RESOLVED, page}: unresolved emergencies first."""
    from django.db.models import Case, IntegerField, Value, When

    qs = RideReport.objects.select_related("raised_by", "ride")
    qs = qs.filter(status="RESOLVED") if str(data.get("status") or "").upper() == "RESOLVED" else qs.exclude(status="RESOLVED")
    qs = qs.annotate(first=Case(When(kind="EMERGENCY", then=Value(0)), default=Value(1), output_field=IntegerField())).order_by("first", "-created")
    rows, page = _page(qs, data)
    return {"reports": [_report_row(x) for x in rows], **page}


# ---------------------------------------------------------------- settings

NUMBERS = {  # field: (lowest, highest, whole number?)
    "base_fare": (0, 2000, False), "per_km": (1, 500, False), "minimum_fare": (10, 2000, False), "max_trip_km": (1, 200, True),
    "search_km": ("0.5", 30, False), "max_search_km": ("0.5", 50, False), "answer_seconds": (10, 60, True), "search_seconds": (30, 900, True),
    "tokens_per_ride": (1, 200, True), "free_tokens": (0, 1000, True),
    "keep_route_days": (1, 90, True),   # the privacy page promises 90 at most
}


def settings_out(_admin=None, _data=None):
    from rides.services.maps import server_key

    s = RideSettings.load()
    return {
        "enabled": s.enabled, "tokens_on": s.tokens_on, **{k: str(getattr(s, k)) for k in NUMBERS}, "emergency_number": s.emergency_number, "maps_ready": bool(server_key()),
        "updated_by": name_of(s.updated_by) if s.updated_by_id else None, "updated": s.updated.isoformat(),
        "areas": [{"id": str(a.id), "name": a.name, **latlng(a.centre), "radius_km": str(a.radius_km), "is_active": a.is_active} for a in ServiceArea.objects.all()],
    }


def save_settings(admin, data):
    s = RideSettings.load()
    for key, (low, high, whole) in NUMBERS.items():
        if key not in data:
            continue
        try:
            v = Decimal(str(data[key]))
        except (InvalidOperation, ValueError):
            v = None
        if v is None or not v.is_finite() or not Decimal(str(low)) <= v <= Decimal(str(high)):
            raise RideError(f"{key.replace('_', ' ').capitalize()} must be between {low} and {high}")
        setattr(s, key, int(v) if whole else v)
    if s.max_search_km < s.search_km:
        raise RideError("The widest search can't be smaller than the first search")
    if "emergency_number" in data:
        number = "".join(c for c in str(data["emergency_number"]) if c.isdigit() or c == "+")[:20]
        if len(number) < 3:
            raise RideError("Enter the emergency number")
        s.emergency_number = number
    if "enabled" in data:
        s.enabled = data["enabled"] in (True, "true", 1)
    if "tokens_on" in data:
        s.tokens_on = data["tokens_on"] in (True, "true", 1)
    s.updated_by = admin
    s.save()
    tell_admins({"event": "settings"})
    return settings_out()


def save_area(_admin, data):
    """SaveArea {id?, name, latitude, longitude, radius_km, is_active}"""
    from rides.services.common import point_from

    area = ServiceArea.objects.filter(pk=_uuid(data.get("id"))).first() if data.get("id") else ServiceArea()
    if area is None:
        raise RideError("Area not found", "GONE")
    name = text(data.get("name"), 120)
    if not name:
        raise RideError("Name the area")
    try:
        radius = Decimal(str(data.get("radius_km")))
    except (InvalidOperation, ValueError):
        radius = Decimal(0)
    if not radius.is_finite() or not Decimal("0.5") <= radius <= 200:
        raise RideError("The area's radius must be between 0.5 and 200 km")
    area.name, area.centre, area.radius_km = name, point_from(data, "centre of the area"), radius
    area.is_active = data.get("is_active", True) in (True, "true", 1)
    area.save()
    return settings_out()


