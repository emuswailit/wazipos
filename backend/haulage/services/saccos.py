# haulage/services/saccos.py: a matatu whose owner works alone joins a sacco, at sign-up or later (Omaria, 2026-12-31).
#
#   owner   FindSaccos {q} · AskToJoin {vehicle, sacco} · CancelJoin {vehicle}
#   sacco   GetJoinRequests · DecideJoinRequest {request, accept, reason?}   (its admins, transport/access.py)
#
# Until the sacco's admin accepts, nothing changes: the matatu runs on its own. The sacco sees the
# request once WaziPOS has approved the owner and the matatu. On accepting, the SAME vehicle moves:
#   its wallet, holder and trips stay; fares from then on carry the sacco as entity;
#   fares before it keep WaziPOS's default entity, so the sacco never sees them, and the owner still does;
#   the owner and crew become the sacco's personnel, so the sacco manages them like any other.

from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from haulage.services.common import HaulError, full_name, owner_of
from transport.utils.freelance import is_freelance, is_passenger

LIST = 20


def takes_matatus(entity):
    from saccos import activities

    if not activities.is_sacco(entity) or not entity.is_active or getattr(entity, "is_demo", False):
        return False
    picked = activities.chosen(entity)
    return activities.MATATU in (picked if picked is not None else activities.suggested(entity))


def find(data):
    from authentication.models import Entities

    q = " ".join(str(data.get("q") or "").split())
    if len(q) < 2:
        return []
    rows = Entities.objects.filter(entity_type="Sacco", title__icontains=q, is_active=True).order_by("title")[:60]
    out = []
    for e in rows:
        if takes_matatus(e):
            out.append({"id": str(e.pk), "title": e.title})
            if len(out) == LIST:
                break
    return out


def latest(vehicle):
    """The last request, for the owner. Nothing once it is a sacco's."""
    row = vehicle.sacco_requests.select_related("sacco").order_by("-created").first() if is_freelance(vehicle) else None
    if row is None or row.status in ("ACCEPTED", "CANCELLED"):
        return None
    return {"id": str(row.pk), "sacco": row.sacco.title, "status": row.status, "reason": row.reason or None, "created": row.created.isoformat()}


def _mine(user, data):
    from haulage.services import matatus, vehicles

    vehicle = vehicles.mine(owner_of(user), data.get("vehicle"))
    if not is_passenger(vehicle):
        raise HaulError("Only matatus, shuttles and buses join a sacco here")
    matatus.still_mine(vehicle)
    return vehicle


def ask(user, data):
    from authentication.models import Entities
    from haulage.models import SaccoRequest
    from haulage.services.vehicles import as_id
    from transport.models import Vehicles

    vehicle = _mine(user, data)
    sacco = Entities.objects.filter(pk=as_id(data.get("sacco"))).first()
    if sacco is None or not takes_matatus(sacco):
        raise HaulError("That sacco doesn't take matatus on WaziPOS")
    with transaction.atomic():
        Vehicles.objects.select_for_update(of=("self",)).get(pk=vehicle.pk)
        waiting = vehicle.sacco_requests.filter(status="PENDING").select_related("sacco").first()
        if waiting and waiting.sacco_id == sacco.pk:
            return
        if waiting:
            raise HaulError(f"{waiting.sacco.title} hasn't answered yet. Cancel that request first.")
        row = SaccoRequest.objects.create(vehicle=vehicle, sacco=sacco)
    if _ready(vehicle):
        _tell_sacco(row)


def cancel(user, data):
    if not _mine(user, data).sacco_requests.filter(status="PENDING").update(status="CANCELLED", updated=timezone.now()):
        raise HaulError("There is no request to cancel")


def _ready(vehicle):
    row = vehicle.haul
    return row.status == "APPROVED" and row.owner.status == "APPROVED"


def approved_now(vehicles):
    """WaziPOS approved these matatus: the saccos they asked hear about it now."""
    from haulage.models import SaccoRequest

    for row in SaccoRequest.objects.filter(vehicle__in=[v.pk for v in vehicles], status="PENDING").select_related("vehicle__haul__owner__user", "sacco"):
        _tell_sacco(row)


def _tell_sacco(row):
    from core.notify import deliver_to_entity, later

    plate, owner, sacco = row.vehicle.registration, full_name(row.vehicle.haul.owner.user), row.sacco
    later(lambda: deliver_to_entity(sacco, f"{plate} asks to join {sacco.title}", [f"{owner} wants to run {plate} under {sacco.title}. Open Transport, Vehicles on WaziPOS to accept or decline."],
                                    push=True, data={"type": "matatu_join"}))


# ---------------------------------------------------------------- the sacco

def _waiting(sacco):
    from haulage.models import SaccoRequest

    return SaccoRequest.objects.filter(sacco=sacco, status="PENDING", vehicle__haul__status="APPROVED", vehicle__haul__owner__status="APPROVED", vehicle__is_active="true")


def requests(sacco, request=None):
    from haulage.services.matatus import crew_out
    from haulage.services.vehicles import out as vehicle_out

    rows = []
    for r in _waiting(sacco).select_related("vehicle__haul__owner__user", "vehicle__entity").order_by("created")[:100]:
        v, owner = r.vehicle, r.vehicle.haul.owner.user
        seen = vehicle_out(v, request, papers=True)  # the sacco checks the logbook before it takes the matatu in
        rows.append({
            "id": str(r.pk), "created": r.created.isoformat(), "owner": full_name(owner), "owner_phone": owner.phone,
            "vehicle": {k: seen[k] for k in ("registration", "vehicle_type", "vehicle_make", "vehicle_model", "seats", "licensed_operator", "photo", "logbook_name", "logbook")},
            "crew": [{"name": c["name"], "role": c["role"]} for c in crew_out(v)],
        })
    return rows


def _personnel(sacco, user, kind, admin):
    """The person's row in this sacco: the one they have, else a new one."""
    from transport.models import SaccoPersonnel

    row = SaccoPersonnel.objects.filter(entity=sacco, user=user).order_by("-is_active", "created").first()
    if row is not None:
        if row.is_active != "true":
            row.is_active = "true"
            row.save(update_fields=["is_active", "updated"])
        return row
    today = timezone.localdate()
    return SaccoPersonnel.objects.create(entity=sacco, owner=admin, user=user, personnel_type=kind, tenure="CONTRACTUAL", hire_date=today,
                                         retire_date=today + timedelta(days=3650), is_active="true")


def _seat_crew(vehicle, sacco, admin):
    """The owner's crew into the sacco's places. Returns the names with no free place."""
    from transport.models import Vehicles

    left = []
    for c in vehicle.haul_crew.select_related("user").order_by("created"):
        row = _personnel(sacco, c.user, c.role, admin)
        placed = False
        for slot in (("driver", "standby_driver") if c.role == "DRIVER" else ("conductor", "standby_conductor")):
            if getattr(vehicle, f"{slot}_id"):
                continue
            # One vehicle has one driver, and a driver one vehicle: they may drive another of the sacco's.
            if c.role == "DRIVER" and Vehicles.objects.filter(**{slot: row}).exclude(pk=vehicle.pk).exists():
                continue
            setattr(vehicle, slot, row)
            placed = True
            break
        if not placed:
            left.append(full_name(c.user))
    return left


def decide(sacco, admin, data):
    from haulage.models import SaccoRequest
    from haulage.services.vehicles import as_id
    from payments.models import JambopayAccounts
    from transport.models import Trip, Vehicles
    from transport.utils import vehicle_registry
    from transport.utils.collection_accounts import collection_account_of, schedule_collection_account

    yes, reason = data.get("accept") is True, " ".join(str(data.get("reason") or "").split())[:500]
    if not yes and len(reason) < 5:
        raise HaulError("Tell the owner why")
    left = []
    with transaction.atomic():
        row = _waiting(sacco).select_for_update(of=("self",)).filter(pk=as_id(data.get("request"))).first()
        if row is None:
            raise HaulError("That request is no longer waiting")
        vehicle = Vehicles.objects.select_for_update(of=("self",)).get(pk=row.vehicle_id)
        owner = vehicle.haul.owner.user
        if yes:
            if not is_freelance(vehicle):
                raise HaulError(f"{vehicle.registration} is already under a sacco")
            if vehicle_registry.vehicles_with_registration(vehicle.registration).filter(is_active="true").exclude(pk=vehicle.pk).exists():
                raise HaulError(f"{vehicle.registration} is active somewhere else. It must be taken off the road there first.")
            vehicle.entity = sacco
            vehicle.administrator = _personnel(sacco, owner, "ADMINISTRATOR", admin)  # holds its wallet and gets its fares
            left = _seat_crew(vehicle, sacco, admin)
            vehicle.save()
            JambopayAccounts.objects.filter(kind="VEHICLE", vehicle=vehicle).update(entity=sacco)
            Trip.objects.filter(vehicle=vehicle, is_active="true").update(entity=sacco, updated=timezone.now())
            if not collection_account_of(vehicle):
                schedule_collection_account(vehicle)
        row.status, row.reason = (SaccoRequest.Status.ACCEPTED, "") if yes else (SaccoRequest.Status.DECLINED, reason)
        row.decided_at, row.decided_by = timezone.now(), admin
        row.save()
    from haulage.services.matatus import _tell

    if yes:
        _tell(owner, f"{vehicle.registration} is now under {sacco.title}", "Its wallet, crew and history stay as they were. The sacco sees its trips and fares from today.",
              f"WaziPOS: {sacco.title} accepted {vehicle.registration}. Its wallet stays yours.")
    else:
        _tell(owner, f"{sacco.title} did not take {vehicle.registration}", f"{reason} You keep running it on your own.", f"WaziPOS: {sacco.title} did not accept {vehicle.registration}: {reason[:90]}")
    return {"accepted": yes, "registration": vehicle.registration, "without_a_place": left}


def handle(action, data, user, request=None):
    from transport.access import transport_entity

    sacco = transport_entity(user)
    if action == "DecideJoinRequest":
        return {**decide(sacco, user, data), "requests": requests(sacco, request)}
    return {"requests": requests(sacco, request)}
