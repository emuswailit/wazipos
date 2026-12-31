# rides/services/privacy.py: forgetting what is no longer needed.

from django.db import transaction
from django.utils import timezone

from rides.models import Ride, RidePoint, Rider, RideSettings


def forget_routes():
    """Celery, daily: the detailed route goes after keep_route_days. The trip, fare and receipt stay."""
    before = timezone.now() - timezone.timedelta(days=RideSettings.load().keep_route_days)
    n = 0
    while True:
        ids = list(RidePoint.objects.filter(at__lt=before).values_list("pk", flat=True)[:5000])
        if not ids:
            return n
        n += RidePoint.objects.filter(pk__in=ids).delete()[0]


def blocker(user):
    """Why this account can't be deleted yet, or None (authentication/utils/account_deletion.py)."""
    if Ride.objects.filter(passenger=user, status__in=Ride.OPEN).exists():
        return "You have a boda ride that isn't finished or paid. Finish it first (Hail a boda)."
    if Ride.objects.filter(rider__user=user, status__in=Ride.WITH_RIDER).exists():
        return "You are giving a boda ride. Finish it first."
    return None


def forget_rider(user):
    """The account is being deleted: the rider's papers, photo and position go with it."""
    rider = Rider.objects.filter(user=user).first()
    if rider is None:
        return
    names = [f.name for f in (rider.licence_photo, rider.insurance_photo, rider.photo) if f]
    store = Rider._meta.get_field("photo").storage
    rider.licence_photo = rider.insurance_photo = rider.photo = None
    rider.licence_number = rider.insurance_number = ""
    rider.online, rider.last_point, rider.status, rider.status_reason = False, None, Rider.Status.REJECTED, "Account deleted"
    rider.save()
    transaction.on_commit(lambda: [store.delete(n) for n in names])
