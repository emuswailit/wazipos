# transport/utils/logbooks.py - a vehicle's logbook: the owner's name exactly as it shows it, and a copy.
#
# Asked for every vehicle under Transport -> Vehicles, motorcycles included (Omaria, 2026-12-31).
#   - The name may be a bank's (a vehicle on a loan) or another person's: it is never compared
#     with the driver, the rider or the wallet holder, and never blocks anything.
#   - It is not Vehicles.administrator, the person who holds the vehicle's wallet.
#   - Both are required for a new vehicle. Vehicles from before keep working: has_logbook is
#     false until somebody adds it (UpdateVehicle takes either one alone).
#   - The copy is private (network/storage.py). Only the business's own admins and WaziPOS
#     admins get the name and a link, which expires after 30 minutes.
#
# Requests: vehicle_details.logbook_name + the file "logbook" (multipart; vehicle_details is then
# a JSON string).

import io
import json
import uuid

from django.core.files.base import ContentFile

MAX_BYTES = 8 * 1024 * 1024
NAME_NEEDED = "Enter the owner's name exactly as it is in the logbook"
FILE_NEEDED = "Attach the logbook (a photo or a PDF)"
KINDS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}


def unpack(request):
    """(data, logbook file) of a vehicle request, JSON or multipart."""
    data = {k: request.data.get(k) for k in request.data}
    details = data.get("vehicle_details")
    if isinstance(details, str):
        try:
            details = json.loads(details)
        except ValueError:
            details = None
    if isinstance(details, dict):
        data["vehicle_details"] = details
    else:
        data.pop("vehicle_details", None)
    return data, request.FILES.get("logbook")


def clean_name(raw):
    return " ".join(str(raw or "").split())[:160]


def _extension(f):
    """jpg / png / webp / pdf from what the file really is, or None. Its own name is never trusted."""
    f.seek(0)
    head = f.read(1024)
    f.seek(0)
    if b"%PDF-" in head:
        return "pdf"
    try:
        from PIL import Image

        with Image.open(io.BytesIO(f.read())) as im:
            kind = KINDS.get(im.format)
            im.verify()
        return kind
    except Exception:  # noqa: BLE001 - not a picture
        return None
    finally:
        f.seek(0)


def file_error(f):
    if (getattr(f, "size", 0) or 0) > MAX_BYTES:
        return "The logbook file is too large (8 MB at most)"
    if _extension(f) is None:
        return "The logbook must be a photo (JPG, PNG) or a PDF"
    return None


def check(name, file, required=True):
    """Why these can't be saved, [] = fine. required: a new vehicle needs both."""
    errors = []
    if required and not clean_name(name):
        errors.append(NAME_NEEDED)
    if file is not None:
        problem = file_error(file)
        if problem:
            errors.append(problem)
    elif required:
        errors.append(FILE_NEEDED)
    return errors


def save(vehicle, name=None, file=None):
    """Keep what was given; an empty one leaves what is there. The earlier copy stays on disk."""
    changed = []
    if clean_name(name):
        vehicle.logbook_name = clean_name(name)
        changed.append("logbook_name")
    if file is not None:
        ext = _extension(file)
        file.seek(0)
        vehicle.logbook.save(f"{uuid.uuid4().hex}.{ext}", ContentFile(file.read()), save=False)
        changed.append("logbook")
    if changed:
        vehicle.save(update_fields=[*changed, "updated"])


def may_see(user, vehicle):
    from transport.access import is_operator, is_platform_admin

    if not user or not getattr(user, "is_authenticated", False):
        return False
    return is_platform_admin(user) or (user.entity_id == vehicle.entity_id and is_operator(user, vehicle.entity))


def out(vehicle, request=None):
    """logbook_name, has_logbook, logbook (a link that expires). None for people who may not see them."""
    from core.current_request import get_current_request

    request = request or get_current_request()
    if request is None or not _may_see_cached(request, vehicle):
        return {"logbook_name": None, "has_logbook": None, "logbook": None}
    has = bool(vehicle.logbook)
    return {
        "logbook_name": vehicle.logbook_name or "",
        "has_logbook": has,
        "logbook": request.build_absolute_uri(vehicle.logbook.url) if has else None,
    }


def _may_see_cached(request, vehicle):
    """The same answer for every vehicle of one business in a list."""
    user = getattr(request, "user", None)
    seen = request.__dict__.setdefault("_logbook_viewers", {})
    key = (str(getattr(user, "pk", "")), str(vehicle.entity_id))
    if key not in seen:
        seen[key] = may_see(user, vehicle)
    return seen[key]
