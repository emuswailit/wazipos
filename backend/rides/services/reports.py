# rides/services/reports.py: ratings, problems and the emergency button.

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from rides.models import Ride, RideRating, RideReport, Rider, RideSettings
from rides.services.common import RideError, changed, limited, log, name_of, point_from, tell_admins, text
from rides.services.matching import _uuid

RATE_DAYS = 7


def my_ride(user, ride_id):
    """(ride, PASSENGER | RIDER): only the two people on it."""
    ride = Ride.objects.filter(pk=_uuid(ride_id)).select_related("rider__user", "passenger").first()
    if ride is not None and ride.passenger_id == user.pk:
        return ride, "PASSENGER"
    if ride is not None and ride.rider_id and ride.rider.user_id == user.pk:
        return ride, "RIDER"
    raise RideError("Ride not found", "GONE")


def rate(user, data):
    """RateRide {ride, stars, comment?}"""
    ride, role = my_ride(user, data.get("ride"))
    if ride.status not in (Ride.Status.ENDED, Ride.Status.COMPLETED) or not ride.rider_id:
        raise RideError("You can rate once the trip is over")
    if ride.ended_at and timezone.now() - ride.ended_at > timezone.timedelta(days=RATE_DAYS):
        raise RideError("It's too late to rate this trip")
    try:
        stars = int(data.get("stars"))
    except (TypeError, ValueError):
        stars = 0
    if not 1 <= stars <= 5:
        raise RideError("Give 1 to 5 stars")
    try:
        with transaction.atomic():
            RideRating.objects.create(ride=ride, by=role, stars=stars, comment=text(data.get("comment"), 500))
            if role == "PASSENGER":
                Rider.objects.filter(pk=ride.rider_id).update(rating_total=F("rating_total") + stars, rating_count=F("rating_count") + 1)
    except IntegrityError:
        raise RideError("You already rated this trip")
    return ride


def report(user, data):
    """ReportProblem {ride, kind, details}"""
    ride, _role = my_ride(user, data.get("ride"))
    kind = str(data.get("kind") or "OTHER").upper()
    if kind not in RideReport.Kind.values or kind == "EMERGENCY":
        raise RideError("Choose what went wrong")
    details = str(data.get("details") or "").strip()[:2000]
    if len(details) < 5:
        raise RideError("Tell us what happened")
    if limited(user, "report", 10, 86400):
        raise RideError("You've sent several reports today. We're looking at them.")
    row = RideReport.objects.create(ride=ride, raised_by=user, kind=kind, details=details)
    log(ride, "REPORTED", by=user, note=row.get_kind_display())
    tell_admins({"event": "report", "report": str(row.id)})
    return row


def emergency(user, data):
    """
    Emergency {ride, latitude?, longitude?}: the app calls the emergency number itself; this puts
    the alert at the top of the admin page and tells every WaziPOS admin by SMS and push.
    WaziPOS doesn't send help and the app says so.
    """
    from authentication.models import Users
    from core.notify import notify_users

    ride, role = my_ride(user, data.get("ride"))
    try:
        point = point_from(data)
    except RideError:
        point = ride.rider.last_point if ride.rider_id else None
    # Pressed again within 10 minutes: the same alert, with the newer place.
    row = RideReport.objects.filter(ride=ride, raised_by=user, kind="EMERGENCY", created__gt=timezone.now() - timezone.timedelta(minutes=10)).first()
    if row is not None:
        if point:
            RideReport.objects.filter(pk=row.pk).update(point=point)
        tell_admins({"event": "report", "report": str(row.id)})
        return row
    row = RideReport.objects.create(ride=ride, raised_by=user, kind="EMERGENCY", point=point, details=f"Emergency button pressed by the {role.lower()}")
    log(ride, "EMERGENCY", by=user)
    where = f" Last place: https://maps.google.com/?q={point.y:.5f},{point.x:.5f}" if point else ""
    admins = list(Users.objects.filter(is_superuser=True, is_active=True)[:20]) + list(Users.objects.filter(is_staff=True, is_superuser=False, is_active=True)[:20])
    notify_users(
        admins, f"Boda ride emergency: {ride.code}",
        [f"{name_of(user)} ({role.lower()}, {user.phone or 'no phone'}) pressed the emergency button on ride {ride.code}, boda {ride.plate or 'not assigned'}.{where}",
         "Open Boda rides, Problems, in the admin panel."],
        sms=True, push=True, sms_text=f"Boda ride emergency {ride.code}, boda {ride.plate}, {user.phone or 'no phone'}.{where}", data={"type": "boda_ride", "screen": "/bodaRides?tab=problems"})
    tell_admins({"event": "report", "report": str(row.id)})
    changed(ride)
    return row


def emergency_number():
    return RideSettings.load().emergency_number


def handle(admin, data):
    """HandleReport {report, status, outcome?}: resolving needs a written outcome."""
    row = RideReport.objects.filter(pk=_uuid(data.get("report"))).first()
    if row is None:
        raise RideError("Report not found", "GONE")
    status = str(data.get("status") or "").upper()
    if status not in RideReport.Status.values:
        raise RideError("Choose a status")
    outcome = str(data.get("outcome") or "").strip()[:2000]
    if status == "RESOLVED" and not (outcome or row.outcome):
        raise RideError("Write what was done before you resolve it")
    row.status, row.outcome = status, outcome or row.outcome
    row.handled_by, row.handled_at = admin, timezone.now()
    row.save()
    if row.ride_id:
        log(row.ride, "REPORT_" + status, by=admin, note=row.outcome)
    tell_admins({"event": "report", "report": str(row.id)})
    return row
