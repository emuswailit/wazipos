# haulage/services/duty.py: an owner checks in and out of work, and where they are meanwhile.
#
# The place is kept only while they are checked in, and cleared when they check out. Nobody can check
# out in the middle of a job. Whoever forgets is checked out at midnight.

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulOwner, HaulQuote, HaulRequest, HaulVehicle, Status
from haulage.services import market, tokens
from haulage.services.common import HaulError, owner_of
from rides.services.common import point_from
from transport.utils.goods_vehicles import GOODS_TYPES


def working_owner(user):
    owner = owner_of(user)
    if owner is None or owner.status != Status.APPROVED:
        raise HaulError("WaziPOS has to approve you and your vehicle first", code="NOT_APPROVED")
    if owner.blocked:
        raise HaulError(f"WaziPOS has paused your work. {owner.blocked_reason}".strip(), code="BLOCKED")
    return owner


def check_in(user, data):
    """CheckIn {vehicle, latitude, longitude}: free from now, with this vehicle, here."""
    from core.demo import is_demo_entity
    from haulage.services.vehicles import as_id

    owner, point = working_owner(user), point_from(data)
    haul = HaulVehicle.objects.filter(owner=owner, vehicle_id=as_id(data.get("vehicle")), status=Status.APPROVED, vehicle__is_active="true", vehicle__vehicle_type__in=GOODS_TYPES).select_related("vehicle__entity").first()
    if haul is None:
        raise HaulError("Choose one of your approved vehicles")
    tokens.start_work(user, haul.vehicle, is_demo_entity(haul.vehicle.entity))
    now = timezone.now()
    HaulOwner.objects.filter(pk=owner.pk).update(
        on_duty=True, on_duty_since=now if not owner.on_duty else owner.on_duty_since, duty_vehicle=haul, last_point=point, last_seen_at=now)


def check_out(user=None, owner=None, forced=False):
    owner = owner or owner_of(user)
    if owner is None or not owner.on_duty:
        return False
    with transaction.atomic():
        owner = HaulOwner.objects.select_for_update().get(pk=owner.pk)
        if market.busy(owner):
            if forced:
                return False
            raise HaulError("Finish your job before you check out")
        HaulOwner.objects.filter(pk=owner.pk).update(on_duty=False, on_duty_since=None, duty_vehicle=None, last_point=None)
        lapse(owner)
    return True


def lapse(owner, keep=None):
    """Their quotes for jobs now no longer stand: they went home or took another job."""
    HaulQuote.objects.filter(owner=owner, status=HaulQuote.Status.SENT, request__move_date=None, request__status=HaulRequest.Status.OPEN).exclude(pk=keep).update(
        status=HaulQuote.Status.LAPSED, updated=timezone.now())


def position(user, data):
    """Position {latitude, longitude}: from the open app, while on duty or on a job."""
    owner = owner_of(user)
    if owner is None or not (owner.on_duty or owner.jobs.filter(status__in=HaulRequest.MOVING).exists()):
        return {"on_duty": False}
    HaulOwner.objects.filter(pk=owner.pk).update(last_point=point_from(data), last_seen_at=timezone.now())
    return {"on_duty": True}


def midnight():
    """Celery, just after midnight: check out whoever forgot. Those on a job, or who only just came, stay."""
    since = timezone.now() - timezone.timedelta(hours=2)
    return sum(check_out(owner=o, forced=True) for o in HaulOwner.objects.filter(on_duty=True, on_duty_since__lt=since))
