# haulage/services/owners.py: a pickup or lorry owner registers on their own.
#
#   1. Who they are   phone (SMS code), national ID (IPRS) and photos of both sides:
#                     authentication/utils/iprs.py, the same check as for any business owner
#   2. The vehicle    kind, make, model, tonnes, plate, photo, and the logbook with its owner's name
#   3. Where they park, then send: WaziPOS checks it all (haulage/services/review.py)
#
# No business, email or payout account is needed. Without a business the vehicles are kept in
# WaziPOS's default entity and customers pay the owner's own wallet, which opens in the background.
# Someone who has a business keeps the vehicles in it, or moves them there later (use_business).

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulOwner, HaulVehicle, Status
# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# from haulage.services import vehicles
# from haulage.services.common import HaulError, business_of, full_name, owner_of
from haulage.services import matatus, vehicles
from haulage.services.common import HaulError, business_of, full_name, is_passenger, owner_of
from transport.utils.freelance import PASSENGER_TYPES

IDENTITY_FIRST = "Confirm your phone and national ID first"


def _register(user):
    """Made once, with the first vehicle: two taps make one owner."""
    return HaulOwner.objects.get_or_create(user=user, defaults={"business": business_of(user)})[0]


def _editable(owner):
    if owner.status == Status.PENDING:
        raise HaulError("WaziPOS is checking your details. You can change them once that is done.", code="PENDING")


def save_vehicle(user, data, files):
    from authentication.utils.iprs import identity_gate

    if identity_gate(user, allow_passport=False):
        raise HaulError(IDENTITY_FIRST, code="IDENTITY")
    owner = owner_of(user)
    if owner:
        _editable(owner)
    with transaction.atomic():
        owner = owner or _register(user)
        return vehicles.save(owner, user, data, files)


def take_off_road(user, data):
    """SetVehicleActive {vehicle, on}"""
    from transport.utils import vehicle_registry

    vehicle = vehicles.mine(owner_of(user), data.get("vehicle"))
    matatus.still_mine(vehicle)
    on = bool(data.get("on"))
    if on and vehicle.is_active != "true":
        with transaction.atomic():
            problems = vehicle_registry.check_reactivation(vehicle, user)
        if problems:
            raise HaulError(problems[0], problems)
    vehicle.is_active = "true" if on else "false"
    vehicle.save(update_fields=["is_active", "updated"])


def save_place(user, data):
    """SavePlace {parks_at, latitude?, longitude?}: the market centre or stage where customers find them."""
    from django.contrib.gis.geos import Point

    owner = owner_of(user)
    if owner is None:
        raise HaulError("Add your vehicle first")
    _editable(owner)
    place = " ".join(str(data.get("parks_at") or "").split())[:120]
    if len(place) < 3:
        raise HaulError("Say where you usually park, for example Gikomba market")
    point = None
    if data.get("latitude") not in (None, "") and data.get("longitude") not in (None, ""):
        try:
            lat, lng = float(data["latitude"]), float(data["longitude"])
        except (TypeError, ValueError):
            raise HaulError("That location could not be read. Try again.")
        if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            raise HaulError("That location could not be read. Try again.")
        point = Point(lng, lat, srid=4326)
    owner.parks_at = place
    owner.point = point or owner.point
    owner.save(update_fields=["parks_at", "point", "updated"])


def use_business(user):
    """UseMyBusiness: keep the vehicles in the business the owner is signed in to. Their records go with them."""
    from transport.models import Vehicles

    owner, business = owner_of(user), business_of(user)
    if owner is None:
        raise HaulError("Add your vehicle first")
    if business is None:
        raise HaulError("Open your own business first, then switch to it")
    with transaction.atomic():
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # rows = list(Vehicles.objects.select_for_update(of=("self",)).filter(haul__owner=owner))
        # Matatus stay where they are: a business has no fares, and a sacco takes them in by accepting (saccos.py).
        rows = list(Vehicles.objects.select_for_update(of=("self",)).filter(haul__owner=owner).exclude(vehicle_type__in=PASSENGER_TYPES))
        there = set(Vehicles.objects.filter(entity=business).exclude(pk__in=[v.pk for v in rows]).values_list("registration", flat=True))
        clash = sorted(v.registration for v in rows if v.registration in there)
        if clash:
            raise HaulError(f"{', '.join(clash)} is already registered in {business.title}")
        Vehicles.objects.filter(pk__in=[v.pk for v in rows]).update(entity=business, updated=timezone.now())
        owner.business = business
        owner.save(update_fields=["business", "updated"])


def checklist(owner, user):
    """What WaziPOS and the owner see: {key, label, done, required, detail}."""
    from authentication.utils.iprs import identity_gate, is_verified

    missing = identity_gate(user, allow_passport=False)
    rows = list(vehicles.of_owner(owner)) if owner else []
    papers = bool(rows) and all(v.logbook and v.logbook_name for v in rows)
    names = ", ".join(v.registration for v in rows)
    place = owner.parks_at if owner else ""
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # return [
    #     {"key": "identity", "label": "Your phone and ID", "done": not missing, "required": True,
    #      "detail": "National ID checked" if is_verified(user) else "Confirm your phone and national ID"},
    #     {"key": "vehicle", "label": "Your vehicle", "done": bool(rows), "required": True, "detail": names or "Add a pickup or lorry"},
    # END REPLACED
    only_matatus = bool(rows) and all(is_passenger(v) for v in rows)  # nobody comes looking for them where they park
    steps = [
        {"key": "identity", "label": "Your phone and ID", "done": not missing, "required": True,
         "detail": "National ID checked" if is_verified(user) else "Confirm your phone and national ID"},
        {"key": "vehicle", "label": "Your vehicle", "done": bool(rows), "required": True, "detail": names or "Add your vehicle"},
        {"key": "logbook", "label": "Logbook", "done": papers, "required": True,
         "detail": "Attached" if papers else "Attach the logbook and type the name on it"},
        {"key": "place", "label": "Where you park", "done": bool(place), "required": True, "detail": place or "Your market centre or stage"},
    ]
    return steps[:-1] if only_matatus else steps


def state(user, request=None):
    """GetMyHaulage: everything the owner's screens need."""
    from authentication.utils.iprs import identity_out
    from transport.utils.goods_vehicles import GOODS_TYPES, MOST_TONNES
    from transport.utils.rider_wallets import state as wallet_state

    owner = owner_of(user)
    steps = checklist(owner, user)
    business, now_in = owner.business if owner else None, business_of(user)
    out = lambda e: {"id": str(e.pk), "title": e.title} if e else None  # noqa: E731
    return {
        "registered": owner is not None,
        "business": out(business),  # None: no business, the owner's own wallet is paid
        "can_move_to": out(now_in) if owner and owner.status != Status.PENDING and now_in and now_in != business else None,
        "identity": identity_out(user),
        "steps": steps,
        "can_submit": bool(owner) and owner.status in (Status.DRAFT, Status.REJECTED) and all(s["done"] for s in steps),
        "status": owner.status if owner else "NEW",
        "reason": (owner.reason or None) if owner else None,
        "submitted_at": owner.submitted_at.isoformat() if owner and owner.submitted_at else None,
        "parks_at": owner.parks_at if owner else "",
        "vehicles": [vehicles.out(v, request, papers=True) for v in vehicles.of_owner(owner)] if owner else [],
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    #     "wallet": wallet_state(user) if owner and not business else None,
    #     "vehicle_types": [{"value": t, "most_tonnes": MOST_TONNES[t]} for t in GOODS_TYPES],
    # }
        "wallet": wallet_state(user) if owner and not business and _carries_goods(owner) else None,
        "vehicle_types": [{"value": t, "most_tonnes": MOST_TONNES[t]} for t in GOODS_TYPES],
        "matatu_types": list(PASSENGER_TYPES),
        "crew_on": matatus.working_on(user),
    }


def _carries_goods(owner):
    return HaulVehicle.objects.filter(owner=owner).exclude(vehicle__vehicle_type__in=PASSENGER_TYPES).exists()


def submit(user):
    """Send everything to WaziPOS. Without a business, the owner's wallet starts opening now."""
    from transport.utils.rider_wallets import start

    with transaction.atomic():
        owner = HaulOwner.objects.select_for_update(of=("self",)).filter(user=user).first()
        if owner is None:
            raise HaulError("Add your vehicle first")
        if owner.status == Status.PENDING:
            return  # sent already: a second tap changes nothing
        if owner.status == Status.APPROVED:
            raise HaulError("You are already approved")
        left = [s["label"] for s in checklist(owner, user) if not s["done"]]
        if left:
            raise HaulError("Finish these first: " + ", ".join(left), left)
        owner.status, owner.submitted_at, owner.reason = Status.PENDING, timezone.now(), ""
        owner.submissions += 1
        owner.save()
        for haul in HaulVehicle.objects.filter(owner=owner).exclude(status=Status.APPROVED):
            vehicles.send(haul)
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # if owner.business_id is None:
        if owner.business_id is None and _carries_goods(owner):  # a matatu's fares go to its own wallet
            transaction.on_commit(lambda: start(user), robust=True)
    _tell_admins(owner, user)


def _tell_admins(owner, user):
    from django.db.models import Q

    from authentication.models import Users
    from core.notify import deliver_to_users, later

    plates = ", ".join(v.registration for v in vehicles.of_owner(owner))

    def build():
        staff = list(Users.objects.filter(Q(is_staff=True) | Q(is_superuser=True), is_active=True)[:25])
        deliver_to_users(staff, f"Vehicle owner to approve: {full_name(user)}",
                         # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                         # [f"{full_name(user)} registered {plates} for hire.", "Open Admin → Sign-ups & approvals → Pickups & lorries on WaziPOS to check the ID and logbook."],
                         [f"{full_name(user)} registered {plates}.", "Open Admin → Sign-ups & approvals → Pickups & lorries on WaziPOS to check the ID and logbook."],
                         push=True, data={"type": "haulage_admin"})

    later(build)
