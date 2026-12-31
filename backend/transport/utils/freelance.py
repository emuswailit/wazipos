# transport/utils/freelance.py: matatus whose owner works on their own under WaziPOS (Omaria, 2026-12-31).
#
# "Lets allow freelancing under WaziPOS for matatus but with option of registering them under a sacco.
#  But bodaboda's must remain under a sacco."
#
# The owner registers with haulage/ (the same registration as pickup and lorry owners). Until a sacco
# takes the matatu in, it sits in WaziPOS's default entity with every other private owner's, so that
# entity proves nothing here: people are matched by the OWNER and the matatu's own crew (HaulCrew).
#   Money   only ever into the matatu's own wallet, and only once WaziPOS has approved the owner and
#           the matatu. The default entity's wallet and the WaziPOS account are never a fallback.
#   Sacco   haulage/services/saccos.py. From then on it is an ordinary sacco matatu.

from django.db.models import Q

PASSENGER_TYPES = ("Matatu", "Shuttle", "Bus")
NOT_APPROVED = "{registration} can't take payments in the app until WaziPOS approves it. Cash is fine."


def is_passenger(kind):
    return str(getattr(kind, "vehicle_type", kind) or "") in PASSENGER_TYPES


def on_platform(vehicle):
    """In WaziPOS's default entity: nobody's business but its owner's."""
    from authentication.utils.platform_entity import is_platform_entity

    return vehicle is not None and is_platform_entity(vehicle.entity)


def registration_of(vehicle):
    """The owner's own registration of this vehicle (haulage.HaulVehicle), or None."""
    return getattr(vehicle, "haul", None)


def is_freelance(vehicle):
    return on_platform(vehicle) and registration_of(vehicle) is not None and is_passenger(vehicle)


def owns(user, vehicle):
    row = registration_of(vehicle)
    return bool(row and row.owner.user_id == user.pk)


def works_on(user, vehicle):
    """The owner, or crew the owner added. A sacco's matatu goes by the sacco's own crew (matatu.on_vehicle)."""
    if owns(user, vehicle):
        return True
    return on_platform(vehicle) and vehicle.haul_crew.filter(user=user).exists()


def approved(vehicle):
    """WaziPOS approved the owner and this vehicle. A later change being checked doesn't stop its payments."""
    row = registration_of(vehicle)
    if row is None or row.owner.status != "APPROVED" or vehicle.is_active != "true":
        return False
    if row.status == "PENDING":
        from transport.utils.collection_accounts import collection_account_of

        return collection_account_of(vehicle) is not None  # opened when it was first approved
    return row.status == "APPROVED"


def run_by(vehicle):
    """What passengers and crew are shown beside the number plate: the sacco, or the licensed operator the owner typed."""
    if not on_platform(vehicle):
        return getattr(vehicle.entity, "title", "") or ""
    row = registration_of(vehicle)
    return row.licensed_operator if row else ""


def label(vehicle):
    """KDA123A: SUPER METRO, or just the plate."""
    who = run_by(vehicle)
    return f"{vehicle.registration}: {who}" if who else str(vehicle.registration)


def named_in(data):
    """The privately registered vehicle a request is about (its id, or its trip's), or None."""
    from haulage.services.vehicles import as_id
    from transport.models import Trip, Vehicles

    details = data.get("trip_details") if hasattr(data, "get") else None
    details = details if isinstance(details, dict) else {}
    pk = as_id(data.get("vehicle") or details.get("vehicle"))
    trip = as_id(details.get("trip_id"))
    if trip:  # a trip decides which vehicle it is about, whatever else is sent
        pk = Trip.objects.filter(pk=trip).values_list("vehicle_id", flat=True).first()
    if not pk:
        return None
    return Vehicles.objects.filter(pk=pk, haul__isnull=False).select_related("entity", "haul__owner").first()


def desk_vehicles(user):
    """Matatus this person owns or works on whichever business they are signed in to."""
    from transport.models import Vehicles

    slots = Q()
    for slot in ("driver", "standby_driver", "conductor", "standby_conductor"):
        slots |= Q(**{f"{slot}__user": user, f"{slot}__is_active": "true"})
    return (Vehicles.objects.filter(haul__isnull=False, vehicle_type__in=PASSENGER_TYPES)
            .filter(Q(haul__owner__user=user) | Q(entity__entity_type__iexact="Default", haul_crew__user=user) | (slots & ~Q(entity__entity_type__iexact="Default")))
            .select_related("entity", "haul__owner").distinct())


def roles_of(user, vehicle):
    """The names the crew desk uses for the caller's jobs on this vehicle."""
    roles = ["administrator"] if owns(user, vehicle) else []
    if on_platform(vehicle):
        return roles + [r.lower() for r in vehicle.haul_crew.filter(user=user).order_by("role").values_list("role", flat=True)]
    return roles + [s for s in ("driver", "standby_driver", "conductor", "standby_conductor") if getattr(getattr(vehicle, s), "user_id", None) == user.pk]
