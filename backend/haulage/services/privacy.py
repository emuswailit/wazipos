# haulage/services/privacy.py: a person deletes their account (authentication/utils/account_deletion.py).

from django.db import transaction

from haulage.models import HaulOwner, HaulPhoto, HaulRequest


def blocker(user):
    """Why the account can't be deleted yet, or None."""
    if HaulRequest.objects.filter(customer=user, status__in=(*HaulRequest.WITH_OWNER, "DELIVERED")).exists():
        return "You have a pickup or lorry job that isn't finished or paid. Finish it first (Hire a pickup or lorry)."
    if HaulRequest.objects.filter(owner__user=user, status__in=HaulRequest.WITH_OWNER).exists():
        return "You have a pickup or lorry job to finish first (Hire out my vehicle)."
    return None


def forget(user):
    """Open requests close, photos of their loads go, and an owner is no longer offered work."""
    from haulage.services import requests

    for r in HaulRequest.objects.select_for_update(of=("self",)).filter(customer=user, status="OPEN"):
        requests.end(r, HaulRequest.Status.CANCELLED, "CUSTOMER", "")
    photos = list(HaulPhoto.objects.filter(request__customer=user))
    names = [p.photo.name for p in photos]
    store = HaulPhoto._meta.get_field("photo").storage
    HaulPhoto.objects.filter(pk__in=[p.pk for p in photos]).delete()
    HaulOwner.objects.filter(user=user).update(on_duty=False, duty_vehicle=None, last_point=None, point=None, blocked=True, blocked_reason="Account deleted")
    transaction.on_commit(lambda: [store.delete(n) for n in names])
