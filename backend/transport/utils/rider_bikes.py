# transport/utils/rider_bikes.py - the motorcycle a new bodaboda rider starts with (optional).
#
# Express registration (employees/express.py) sends placement.motorcycle:
#   {"mode": "NONE"}
#   {"mode": "NEW", "registration": "KMFA 123B", "title": "Boxer BM 150", "logbook_name": "…"}   added to the sacco's pool
#   {"mode": "EXISTING", "vehicle": <id>}                                    one of the sacco's free bikes
# check() runs with the form; give() after the rider exists. Both go through the same rules as the
# Vehicles screen (vehicle_utils): one registration is active in one business, one rider per bike.

import copy
import re

from django.db import transaction

from utils.logging import create_log

MODES = ("NONE", "NEW", "EXISTING")


def bike_out(v):
    return {"id": str(v.id), "registration": v.registration, "title": v.title or ""}


def free_bikes(entity):
    """The sacco's active motorcycles nobody rides."""
    from transport.models import Vehicles

    return Vehicles.objects.filter(entity=entity, vehicle_type="Bodaboda", is_active="true", driver__isnull=True).order_by("registration")


def bike_of(personnel_id):
    from transport.models import Vehicles

    return Vehicles.objects.filter(driver_id=personnel_id).first() if personnel_id else None


def check(entity, raw, has_logbook=False):
    """(errors, what to keep on the registration). A new motorcycle needs its logbook (utils/logbooks.py)."""
    from transport.utils.logbooks import FILE_NEEDED, NAME_NEEDED, clean_name
    from transport.utils.vehicle_registry import normalize_registration, vehicles_with_registration

    raw = raw if isinstance(raw, dict) else {}
    mode = str(raw.get("mode") or "NONE").upper()
    if mode not in MODES:
        return ["Pick a new motorcycle, one of the sacco's, or none"], None
    if mode == "NONE":
        return [], {"mode": "NONE"}
    if mode == "EXISTING":
        bike = free_bikes(entity).filter(id=raw.get("vehicle") or None).first()
        if bike is None:
            return ["Pick one of the sacco's free motorcycles"], None
        return [], {"mode": mode, "vehicle": str(bike.id), "registration": bike.registration, "title": bike.title or ""}
    reg = normalize_registration(raw.get("registration"))
    if not re.fullmatch(r"[A-Z]{2,4}\d{2,4}[A-Z]{0,2}", reg) or len(reg) > 10:
        return ["Enter the motorcycle's number plate, e.g. KMFA 123B"], None
    holders = list(vehicles_with_registration(reg))
    here = next((v for v in holders if v.entity_id == entity.pk), None)
    if here is not None:
        if here.driver_id:
            return [f"{reg} is already in {entity.title} with another rider. Detach them under Transport → Vehicles first."], None
        return [f"{reg} is already in {entity.title}: pick it from the sacco's motorcycles"], None
    if any(v.is_active == "true" for v in holders):
        return [f"{reg} is active in another business. It must be deactivated there first."], None
    owner = clean_name(raw.get("logbook_name"))
    errors = ([] if owner else [NAME_NEEDED]) + ([] if has_logbook else [FILE_NEEDED])
    return errors, {"mode": mode, "registration": reg, "title": str(raw.get("title") or "").strip()[:80], "logbook_name": owner}


def give(entity, personnel, moto, user, logbook=None):
    """
    Add / attach the motorcycle to the rider just registered. Returns a note when it couldn't be
    done (taken meanwhile…): the rider stays registered and the admin finishes under Vehicles.
    """
    from transport.utils.vehicle_utils import attach_vehicle_personnel, create_vehicle

    mode = (moto or {}).get("mode") or "NONE"
    if mode == "NONE":
        return None
    # The vehicle rules act for the signed-in business; a WaziPOS admin may be adding to another one.
    actor = copy.copy(user)
    actor.entity = entity
    try:
        with transaction.atomic():
            if mode == "NEW":
                errors, _ = create_vehicle({"vehicle_details": {
                    "registration": moto["registration"], "title": moto.get("title") or "", "vehicle_type": "Bodaboda", "seats": 1,
                    # The rider holds its wallet; the owner on paper is the logbook's name, whoever that is.
                    "administrator": str(personnel.id), "driver": str(personnel.id), "crew_members": [str(personnel.id)],
                    "logbook_name": moto.get("logbook_name"),
                }}, actor, logbook)
            else:
                bike = free_bikes(entity).select_for_update().filter(id=moto["vehicle"]).first()
                errors, _ = (["it now has another rider"], None) if bike is None else attach_vehicle_personnel({"attachment_details": {
                    "vehicle": moto["vehicle"], "sacco_personnel": str(personnel.id), "role": "driver",
                }}, actor)
    except Exception as e:  # noqa: BLE001 - never undo the registration for the bike
        create_log("error", f"Motorcycle for rider {personnel.id}: {e}")
        errors = ["please add it under Transport → Vehicles"]
    if errors:
        return f"The motorcycle {moto.get('registration') or ''} wasn't given to them: {'; '.join(str(e) for e in errors)}"
    return None
