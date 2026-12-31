# haulage/services/review.py: WaziPOS admins check pickup and lorry owners, their vehicles and logbooks.
#
# A new owner is decided together with the vehicles they sent (Owners, DecideOwner). Vehicles an
# approved owner adds or changes later are decided one by one (Vehicles, DecideVehicle).

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# REPLACED 2026-12-31 (hiring pickups and lorries): earlier code, kept for reference
# from haulage.models import HaulOwner, HaulVehicle, Status
from haulage.models import HaulOwner, HaulSettings, HaulVehicle, Status
# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# from haulage.services import vehicles
# from haulage.services.common import HaulError, full_name
from haulage.services import matatus, saccos, vehicles
from haulage.services.common import HaulError, full_name, is_passenger
from transport.utils.freelance import PASSENGER_TYPES

SHOWN = (Status.PENDING, Status.REJECTED, Status.APPROVED)


def _same_name(a, b):
    words = lambda x: {w for w in str(x or "").upper().replace(".", " ").replace(",", " ").split() if len(w) > 1}  # noqa: E731
    a, b = words(a), words(b)
    return bool(a and b) and len(a & b) >= min(2, len(a), len(b))


def _vehicle_out(vehicle, user, request):
    """With the logbook, and whether the name on it is somebody else's. That is allowed: only shown."""
    return {**vehicles.out(vehicle, request, papers=True), "logbook_is_owner": _same_name(vehicle.logbook_name, full_name(user))}


def _owner_out(row, request):
    from authentication.utils.iprs import _photo_url, id_photo
    from haulage.services.owners import checklist

    def link(side):
        url = _photo_url(id_photo(row.user, side))
        return request.build_absolute_uri(url) if url and request else url

    return {
        "id": str(row.pk), "name": full_name(row.user), "phone": row.user.phone, "id_number": row.user.identifier_number,
        "business": row.business.title if row.business else None,
        "status": row.status, "reason": row.reason or None, "submissions": row.submissions,
        "submitted_at": row.submitted_at.isoformat() if row.submitted_at else None,
        "parks_at": row.parks_at, "location": {"latitude": row.point.y, "longitude": row.point.x} if row.point else None,
        "id_front": link("FRONT"), "id_back": link("BACK"),
        "missing": [s["label"] for s in checklist(row, row.user) if not s["done"]],
        "vehicles": [_vehicle_out(v, row.user, request) for v in vehicles.of_owner(row)],
    }


def _asked(data):
    status = str(data.get("status") or Status.PENDING).upper()
    if status not in SHOWN:
        raise HaulError("Unknown status")
    return status, str(data.get("q") or "").strip()


def _counts(rows):
    return {s: rows.filter(status=s).count() for s in SHOWN}


def _plate(q):
    from transport.utils.vehicle_registry import normalize_registration

    return normalize_registration(q)


def owners_list(data, request=None):
    """Owners {status?: PENDING | REJECTED | APPROVED, q?: name, phone or plate}"""
    status, q = _asked(data)
    every = HaulOwner.objects.all()
    rows = every.filter(status=status).select_related("user", "business")
    for word in q.split():
        rows = rows.filter(Q(user__first_name__icontains=word) | Q(user__middle_name__icontains=word) | Q(user__last_name__icontains=word)
                           | Q(user__phone__icontains=word.lstrip("+0")) | Q(vehicles__vehicle__registration__icontains=_plate(q)))
    rows = rows.distinct().order_by("submitted_at" if status == Status.PENDING else "-updated")[:60]
    return {"results": [_owner_out(r, request) for r in rows], "counts": _counts(every), "vehicles_waiting": _later().filter(status=Status.PENDING).count()}


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def _later():
#     """Vehicles of approved owners: the rest are decided with their owner."""
#     return HaulVehicle.objects.filter(owner__status=Status.APPROVED)
# END REPLACED

def _later():
    """Vehicles of approved owners: the rest are decided with their owner. A matatu a sacco took in is the sacco's."""
    return HaulVehicle.objects.filter(owner__status=Status.APPROVED).exclude(Q(vehicle__vehicle_type__in=PASSENGER_TYPES) & ~Q(vehicle__entity__entity_type__iexact="Default"))


def vehicles_list(data, request=None):
    """Vehicles {status?, q?: plate}"""
    status, q = _asked(data)
    rows = _later().filter(status=status).select_related("vehicle", "owner__user")
    if q:
        rows = rows.filter(vehicle__registration__icontains=_plate(q))
    rows = rows.order_by("submitted_at" if status == Status.PENDING else "-updated")[:100]
    return {
        "results": [{**_vehicle_out(r.vehicle, r.owner.user, request), "owner": full_name(r.owner.user), "owner_phone": r.owner.user.phone} for r in rows],
        "counts": _counts(_later()),
    }


def _decide(row, admin, data):
    """Sets it, or raises. Returns (approved, reason)."""
    if row.status != Status.PENDING:
        raise HaulError("This isn't waiting for a decision")
    yes, reason = data.get("approve") is True, str(data.get("reason") or "").strip()[:1000]
    if not yes and len(reason) < 5:
        raise HaulError("Say what the owner must fix")
    row.status, row.reason = (Status.APPROVED, "") if yes else (Status.REJECTED, reason)
    row.decided_at, row.decided_by = timezone.now(), admin
    row.save()
    return yes, reason


def _find(rows, pk, what):
    row = rows.select_for_update(of=("self",)).filter(pk=vehicles.as_id(pk)).first()
    if row is None:
        raise HaulError(f"That {what} was not found")
    return row


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def _tell(user, subject, line, sms=None):
#     from core.notify import deliver_to_users, later
#
#     later(lambda: deliver_to_users([user], subject, [line], sms=bool(sms), sms_text=sms, push=True, data={"type": "haulage"}))
# END REPLACED

def _tell(user, subject, line, sms=None, kind="haulage"):
    from core.notify import deliver_to_users, later

    later(lambda: deliver_to_users([user], subject, [line], sms=bool(sms), sms_text=sms, push=True, data={"type": kind}))


def _door(vehicles_):
    """What the owner's screen is called in the menu."""
    return "My matatus" if vehicles_ and all(is_passenger(v) for v in vehicles_) else "Hire out my vehicle"


def _kind(vehicles_):
    """Which screen the message opens (frontend hooks/usePushRegistration.ts)."""
    return "my_matatu" if _door(vehicles_) == "My matatus" else "haulage"


def _after_approval(approved):
    """Matatus: each one's own wallet opens, and the sacco its owner asked hears about it."""
    approved = [v for v in approved if is_passenger(v)]
    for v in approved:
        v.refresh_from_db()  # its registration says approved now
    matatus.open_wallets(approved)
    saccos.approved_now(approved)


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def decide_owner(admin, data):
#     """DecideOwner {owner, approve, reason?}: the vehicles sent with the registration go with it."""
#     with transaction.atomic():
#         row = _find(HaulOwner.objects.all(), data.get("owner"), "owner")
#         yes, reason = _decide(row, admin, data)
#         sent = HaulVehicle.objects.filter(owner=row, status=Status.PENDING)
#         if yes:
#             sent.update(status=Status.APPROVED, reason="", decided_at=timezone.now(), decided_by=admin, updated=timezone.now())
#         else:
#             sent.update(status=Status.DRAFT, updated=timezone.now())  # the owner can change them again
#     if yes:
#         _tell(row.user, "You are approved on WaziPOS", "WaziPOS has checked your ID, your vehicle and its logbook. We'll tell you as soon as customers can start sending requests.",
#               "WaziPOS: you and your vehicle are approved. We'll tell you when customers can start sending requests.")
#     else:
#         _tell(row.user, "A change is needed before we approve you", f"{reason} Fix it under Hire out my vehicle on WaziPOS and send it again.",
#               f"WaziPOS: a change is needed before approval: {reason[:90]}. Open the app to fix and resend.")
#     return {"owner": str(row.pk), "status": row.status}
# END REPLACED

def decide_owner(admin, data):
    """DecideOwner {owner, approve, reason?}: the vehicles sent with the registration go with it."""
    with transaction.atomic():
        row = _find(HaulOwner.objects.all(), data.get("owner"), "owner")
        yes, reason = _decide(row, admin, data)
        sent = HaulVehicle.objects.filter(owner=row, status=Status.PENDING)
        plates = [h.vehicle for h in sent.select_related("vehicle__entity", "vehicle__owner")]
        if yes:
            sent.update(status=Status.APPROVED, reason="", decided_at=timezone.now(), decided_by=admin, updated=timezone.now())
            _after_approval(plates)
        else:
            sent.update(status=Status.DRAFT, updated=timezone.now())  # the owner can change them again
    if yes and plates and all(is_passenger(v) for v in plates):
        names = ", ".join(v.registration for v in plates)
        _tell(row.user, "You are approved on WaziPOS", f"{names} can now take M-Pesa and app payments. Its own wallet is opening. Add your crew under My matatus and start a trip.",
              f"WaziPOS: you are approved. {names} can take payments in the app as soon as its wallet opens.", kind="my_matatu")
    elif yes and HaulSettings.load().enabled:
        _tell(row.user, "You are approved on WaziPOS", "WaziPOS has checked your ID, your vehicle and its logbook. Check in to work to get requests near you.",
              "WaziPOS: you and your vehicle are approved. Open the app and check in to get requests near you.")
    elif yes:
        _tell(row.user, "You are approved on WaziPOS", "WaziPOS has checked your ID, your vehicle and its logbook. We'll tell you as soon as customers can start sending requests.",
              "WaziPOS: you and your vehicle are approved. We'll tell you when customers can start sending requests.")
    else:
        _tell(row.user, "A change is needed before we approve you", f"{reason} Fix it under {_door(plates)} on WaziPOS and send it again.",
              f"WaziPOS: a change is needed before approval: {reason[:90]}. Open the app to fix and resend.", kind=_kind(plates))
    return {"owner": str(row.pk), "status": row.status}


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def decide_vehicle(admin, data):
#     """DecideVehicle {vehicle, approve, reason?}"""
#     with transaction.atomic():
#         found = _later().filter(vehicle_id=vehicles.as_id(data.get("vehicle"))).first()
#         row = _find(HaulVehicle.objects.all(), found.pk if found else None, "vehicle")
#         yes, reason = _decide(row, admin, data)
#     plate, user = row.vehicle.registration, row.owner.user
#     if yes:
#         _tell(user, f"{plate} is approved", f"WaziPOS has checked {plate} and its logbook.")
#     else:
#         _tell(user, f"{plate}: a change is needed", f"{reason} Fix it under Hire out my vehicle; it is sent to us again when you save.",
#               f"WaziPOS: {plate} needs a change: {reason[:100]}. Open the app to fix it.")
#     return {"vehicle": str(row.vehicle_id), "status": row.status}
# END REPLACED

def decide_vehicle(admin, data):
    """DecideVehicle {vehicle, approve, reason?}"""
    with transaction.atomic():
        found = _later().filter(vehicle_id=vehicles.as_id(data.get("vehicle"))).first()
        row = _find(HaulVehicle.objects.all(), found.pk if found else None, "vehicle")
        yes, reason = _decide(row, admin, data)
        if yes:
            _after_approval([row.vehicle])
    plate, user = row.vehicle.registration, row.owner.user
    if yes:
        _tell(user, f"{plate} is approved", f"WaziPOS has checked {plate} and its logbook.", kind=_kind([row.vehicle]))
    else:
        _tell(user, f"{plate}: a change is needed", f"{reason} Fix it under {_door([row.vehicle])}; it is sent to us again when you save.",
              f"WaziPOS: {plate} needs a change: {reason[:100]}. Open the app to fix it.", kind=_kind([row.vehicle]))
    return {"vehicle": str(row.vehicle_id), "status": row.status}
