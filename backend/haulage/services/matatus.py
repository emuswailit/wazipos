# haulage/services/matatus.py: a matatu, shuttle or bus whose owner registers it themselves (Omaria, 2026-12-31).
#
# Same registration as a pickup or lorry (owners.py, vehicles.py, review.py). What differs:
#   fields   seats, and the sacco or company it is licensed under (any name: it need not use WaziPOS)
#   money    fares go to the matatu's OWN wallet, held by the owner; it opens when WaziPOS approves
#   crew     the owner adds a driver and conductors by their WaziPOS phone number (HaulCrew)
#   sacco    the owner may ask a sacco to take it in, now or later (saccos.py)
# Trips, fares and takings are the ordinary ones: transport/utils/{freelance,matatu,trip_utils}.py.

from django.db import IntegrityError, transaction

from haulage.services.common import HaulError, full_name, owner_of
from transport.utils.freelance import is_passenger, on_platform

MAX_SEATS = 100
MAX_CREW = 6


def in_sacco(vehicle):
    return is_passenger(vehicle) and not on_platform(vehicle)


def still_mine(vehicle):
    """The owner changes it here only while it isn't a sacco's."""
    if in_sacco(vehicle):
        raise HaulError(f"{vehicle.registration} is under {vehicle.entity.title} now. Ask its admins to change it.", code="IN_SACCO")


def _words(raw, most):
    return " ".join(str(raw or "").split())[:most]


def read(data, required):
    """(errors, vehicle fields, registration fields) of a matatu, shuttle or bus."""
    errors, fields, extra = [], {}, {}
    for key, what in (("vehicle_make", "make, for example Toyota"), ("vehicle_model", "model, for example Hiace")):
        if key in data or required:
            fields[key] = _words(data.get(key), 40)
            if not fields[key]:
                errors.append(f"Enter the {what}")
    if "seats" in data or required:
        try:
            fields["seats"] = int(str(data.get("seats") or "").strip())
        except ValueError:
            fields["seats"] = 0
        if not 4 <= fields["seats"] <= MAX_SEATS:
            errors.append(f"Enter the number of passenger seats, 4 to {MAX_SEATS}")
    if "licensed_operator" in data or required:
        extra["licensed_operator"] = _words(data.get("licensed_operator"), 120)
        if len(extra["licensed_operator"]) < 3:
            errors.append("Enter the sacco or company the matatu is licensed under")
    return errors, fields, extra


def _person(user):
    return {"id": str(user.pk), "name": full_name(user), "phone": user.phone}


def crew_out(vehicle):
    return [{**_person(c.user), "role": c.role} for c in vehicle.haul_crew.select_related("user").order_by("-role", "created")]


def out(vehicle):
    from haulage.services.saccos import latest
    from transport.utils.collection_accounts import collection_account_of
    from transport.utils.freelance import approved

    wallet = collection_account_of(vehicle)
    row, ask = vehicle.haul, latest(vehicle)
    return {
        "seats": vehicle.seats, "licensed_operator": row.licensed_operator,
        "wallet": {"open": wallet is not None, "account_number": wallet.account_number if wallet else None},
        "takes_payments": wallet is not None and (in_sacco(vehicle) or approved(vehicle)),
        "crew": [] if in_sacco(vehicle) else crew_out(vehicle),
        "sacco": {"id": str(vehicle.entity_id), "title": vehicle.entity.title} if in_sacco(vehicle) else None,
        "sacco_request": ask,
    }


def _mine(user, data):
    from haulage.services import vehicles

    vehicle = vehicles.mine(owner_of(user), data.get("vehicle"))
    if not is_passenger(vehicle):
        raise HaulError("Only matatus, shuttles and buses have a crew here")
    still_mine(vehicle)
    return vehicle


def add_crew(user, data):
    """AddCrew {vehicle, phone, role: DRIVER | CONDUCTOR}: someone who has a WaziPOS account."""
    from authentication.models import Users
    from authentication.pii import phone_hash
    from haulage.models import HaulCrew

    vehicle = _mine(user, data)
    role = str(data.get("role") or "").upper()
    if role not in HaulCrew.Role.values:
        raise HaulError("Choose driver or conductor")
    h = phone_hash(data.get("phone"))
    person = Users.objects.filter(phone_hash=h, is_active=True).first() if h else None
    if person is None or not person.phone_verified_at:
        raise HaulError("No WaziPOS account has that number. Ask them to sign up and confirm their phone, then add them.", code="NO_ACCOUNT")
    if vehicle.haul_crew.exclude(user=person).count() >= MAX_CREW:
        raise HaulError(f"A matatu can have {MAX_CREW} crew members here. Remove someone first.")
    try:
        with transaction.atomic():
            row, new = HaulCrew.objects.update_or_create(vehicle=vehicle, user=person, defaults={"role": role})
    except IntegrityError:
        return
    if new and person.pk != user.pk:
        _tell(person, f"You are on {vehicle.registration}'s crew", f"{full_name(user)} added you as {row.get_role_display().lower()} of {vehicle.registration}. "
              "Open Crew desk on WaziPOS to start trips. Not you? Leave it there.")


def remove_crew(user, data):
    """RemoveCrew {vehicle, person}"""
    from haulage.services.vehicles import as_id

    if not _mine(user, data).haul_crew.filter(user_id=as_id(data.get("person"))).delete()[0]:
        raise HaulError("That person is not on the crew")


def leave_crew(user, data):
    """LeaveCrew {vehicle}: the crew member takes themselves off."""
    from haulage.models import HaulCrew
    from haulage.services.vehicles import as_id

    row = HaulCrew.objects.filter(user=user, vehicle_id=as_id(data.get("vehicle"))).select_related("vehicle__haul__owner__user").first()
    if row is None:
        raise HaulError("You are not on that matatu's crew")
    row.delete()
    owner = row.vehicle.haul.owner.user
    if owner.pk != user.pk:
        _tell(owner, f"{full_name(user)} left {row.vehicle.registration}'s crew", "Add someone else under My matatus if you need to.")


def working_on(user):
    """Matatus other owners added this person to."""
    from haulage.models import HaulCrew

    rows = HaulCrew.objects.filter(user=user, vehicle__is_active="true", vehicle__entity__entity_type__iexact="Default").exclude(vehicle__haul__owner__user=user)
    return [{"vehicle": str(c.vehicle_id), "registration": c.vehicle.registration, "role": c.role, "owner": full_name(c.vehicle.haul.owner.user)}
            for c in rows.select_related("vehicle__haul__owner__user").order_by("created")]


def _tell(user, subject, text, sms=None):
    from core.notify import deliver_to_users, later

    later(lambda: deliver_to_users([user], subject, [text], push=True, sms=bool(sms), sms_text=sms, data={"type": "my_matatu"}))


def open_wallets(vehicles):
    """WaziPOS just approved these: each matatu's own wallet starts opening after the commit."""
    from transport.utils.collection_accounts import collection_account_of, schedule_collection_account

    for v in vehicles:
        if is_passenger(v) and v.is_active == "true" and not collection_account_of(v):
            schedule_collection_account(v)
