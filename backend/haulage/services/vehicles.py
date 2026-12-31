# haulage/services/vehicles.py: the vehicles people hire out, and WaziPOS's check of each.

from django.db import IntegrityError, transaction
from django.utils import timezone

from haulage.models import HaulVehicle, Status
# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# from haulage.services.common import OWNER_TYPES, HaulError, home_of
from haulage.services import matatus
from haulage.services.common import OWNER_TYPES, HaulError, home_of, is_passenger
from transport.utils import goods_vehicles, logbooks, vehicle_registry

MAX_PHOTO = 8 * 1024 * 1024
KINDS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
PLATE_NEEDED = "Enter the number plate, for example KDA 123A"


def needs_check(vehicle, changed=False):
    """
    Called whenever a goods vehicle is added or changed, from any screen. Only for vehicles offered
    for hire here. Once the owner is approved, a new or changed vehicle goes straight to WaziPOS to check;
    before that it waits for the owner to send everything together.
    """
    row = HaulVehicle.objects.select_related("owner").filter(vehicle=vehicle).first()
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # if row is None or not changed:
    if row is None or not changed or matatus.in_sacco(vehicle):  # a sacco's matatu is the sacco's to check
        return row
    if row.owner.status == Status.APPROVED:
        send(row)
    elif row.status != Status.PENDING:  # the owner's own registration is still open
        row.status = Status.DRAFT
        row.save(update_fields=["status", "updated"])
    return row


def send(row):
    row.status, row.submitted_at, row.reason = Status.PENDING, timezone.now(), ""
    row.save(update_fields=["status", "submitted_at", "reason", "updated"])


def _photo(f):
    """The picture, checked by what it really is, and named by us. Hidden data (place, phone) is dropped."""
    import io
    import uuid

    from django.core.files.base import ContentFile
    from PIL import Image, ImageOps

    if f.size > MAX_PHOTO:
        raise HaulError("The photo is too large (8 MB at most)")
    try:
        with Image.open(f) as im:
            if im.format not in KINDS:
                raise ValueError("format")
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((1600, 1600))
            out = io.BytesIO()
            im.save(out, "JPEG", quality=85)
    except Exception:  # noqa: BLE001
        raise HaulError("Use a JPG, PNG or WebP photo of the vehicle")
    return ContentFile(out.getvalue(), name=f"{uuid.uuid4().hex}.jpg")


def save(owner, user, data, files):
    """
    Add or change one of the owner's vehicles.
    {vehicle?, registration, vehicle_type, vehicle_make, vehicle_model, tonnage, logbook_name} + files photo, logbook
    A matatu, shuttle or bus: {seats, licensed_operator, sacco?} instead of tonnage.
    """
    from transport.models import Vehicles

    vehicle = None
    if data.get("vehicle"):
        vehicle = mine(owner, data["vehicle"])
        matatus.still_mine(vehicle)
        if HaulVehicle.objects.filter(vehicle=vehicle, status=Status.PENDING).exists():
            raise HaulError("WaziPOS is checking this vehicle. You can change it once that is done.")
    new = vehicle is None
    errors = []
    kind = str(data.get("vehicle_type") or getattr(vehicle, "vehicle_type", "") or "")
    if kind not in OWNER_TYPES:
        raise HaulError("Pick what kind of vehicle it is")
    people = is_passenger(kind)
    if not new and people != is_passenger(vehicle):  # another kind of business, another wallet: a new registration
        raise HaulError("A matatu can't be changed into a goods vehicle, or the other way round. Take it off the road and add it again.")
    plate = vehicle_registry.normalize_registration(data.get("registration")) if new else vehicle.registration
    if new and not (5 <= len(plate) <= 10 and plate.isalnum()):
        errors.append(PLATE_NEEDED)
    details = {k: data.get(k) for k in ("vehicle_make", "vehicle_model", "tonnage") if k in data}
    # Another kind of vehicle carries another load, so the tonnes are read again with it.
    if not new and kind != vehicle.vehicle_type and "tonnage" not in details:
        details["tonnage"] = vehicle.tonnage
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # make_errors, fields = goods_vehicles.read(details, kind, required=new)
    if people:
        make_errors, fields, extra = matatus.read(data, required=new)
    else:
        (make_errors, fields), extra = goods_vehicles.read(details, kind, required=new), {}
    errors += make_errors
    logbook, photo = files.get("logbook"), files.get("photo")
    errors += logbooks.check(data.get("logbook_name"), logbook, required=new)
    if new and photo is None:
        errors.append("Add a photo of the vehicle with its number plate showing")
    if errors:
        raise HaulError(errors[0], errors)
    picture = _photo(photo) if photo is not None else None

    if new:
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # home = home_of(owner)
        home = home_of(owner, kind)
        problems, before = vehicle_registry.check_new_registration(plate, home, user)
        if problems:
            raise HaulError(problems[0], problems, code="PLATE_TAKEN")
    with transaction.atomic():
        if new:
            vehicle = Vehicles(entity=home, owner=user, registration=plate, seats=0)
            old = None
        else:
            # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            # old = (vehicle.vehicle_type, vehicle.vehicle_make, vehicle.vehicle_model, vehicle.tonnage, vehicle.logbook_name)
            old = _facts(vehicle)
        vehicle.vehicle_type = kind
        for field, value in fields.items():
            setattr(vehicle, field, value)
        if picture is not None:
            vehicle.photo = picture
        try:
            with transaction.atomic():
                vehicle.save()
        except IntegrityError:  # the same plate, saved by someone else a moment ago
            raise HaulError(f"Vehicle {plate} is already registered", code="PLATE_TAKEN")
        logbooks.save(vehicle, data.get("logbook_name"), logbook)
        if new:
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        #     HaulVehicle.objects.create(owner=owner, vehicle=vehicle)
        #     vehicle_registry.record_moves(vehicle, before, user)
        # now = (vehicle.vehicle_type, vehicle.vehicle_make, vehicle.vehicle_model, vehicle.tonnage, vehicle.logbook_name)
        # needs_check(vehicle, changed=new or old != now or logbook is not None or picture is not None)
        # END REPLACED
            HaulVehicle.objects.create(owner=owner, vehicle=vehicle, **extra)
            vehicle_registry.record_moves(vehicle, before, user)
        elif extra:
            HaulVehicle.objects.filter(vehicle=vehicle).update(**extra)
        vehicle.refresh_from_db()
        needs_check(vehicle, changed=new or old != _facts(vehicle) or logbook is not None or picture is not None)
        if new and people and data.get("sacco"):
            from haulage.services import saccos

            saccos.ask(user, {"vehicle": str(vehicle.pk), "sacco": data["sacco"]})
    return vehicle


def _facts(vehicle):
    """What WaziPOS checked: a change sends the vehicle back to be checked."""
    row = getattr(vehicle, "haul", None)
    return (vehicle.vehicle_type, vehicle.vehicle_make, vehicle.vehicle_model, vehicle.tonnage, vehicle.logbook_name, vehicle.seats,
            row.licensed_operator if row else "")


def out(vehicle, request=None, papers=False):
    """One vehicle for the owner's or WaziPOS's screens. papers: the logbook too (they may see it)."""
    row = getattr(vehicle, "haul", None)

    def link(url):
        return request.build_absolute_uri(url) if request else url

    body = {
        "id": str(vehicle.pk), "registration": vehicle.registration, "vehicle_type": vehicle.vehicle_type,
        "vehicle_make": vehicle.vehicle_make, "vehicle_model": vehicle.vehicle_model,
        "tonnage": str(vehicle.tonnage.normalize().to_eng_string()) if vehicle.tonnage is not None else None,
        "photo": link(vehicle.photo.url) if vehicle.photo else None,
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # "is_active": vehicle.is_active == "true",
        "is_active": vehicle.is_active == "true", "passenger": is_passenger(vehicle),
        "status": row.status if row else Status.DRAFT, "reason": (row.reason or None) if row else None,
        "submitted_at": row.submitted_at.isoformat() if row and row.submitted_at else None,
    }
    if is_passenger(vehicle):
        body.update(matatus.out(vehicle))
    if papers:
        body.update(logbook_name=vehicle.logbook_name or "", has_logbook=bool(vehicle.logbook),
                    logbook=link(vehicle.logbook.url) if vehicle.logbook else None)
    return body


def of_owner(owner):
    from transport.models import Vehicles

    return Vehicles.objects.filter(haul__owner=owner).select_related("haul", "entity").order_by("created")


def as_id(value):
    """A UUID, or None for anything else."""
    import uuid

    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


def mine(owner, vehicle_id):
    """One of this owner's own vehicles. Others share the entity, so the entity alone proves nothing."""
    found = of_owner(owner).filter(pk=as_id(vehicle_id)).first() if owner else None
    if found is None:
        raise HaulError("That vehicle was not found")
    return found
