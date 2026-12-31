# rides/services/passports.py: a rider registered with a passport (Omaria, 2026-12-31).
#
# National IDs are checked with the national register. There is no register for passports, so a
# rider with one takes rides only when BOTH are true:
#   1. the number read off the photo page is the number on their account (employees/id_photos.py)
#   2. a WaziPOS admin looked at the passport and confirmed it (Admin -> Boda rides -> Riders)
# Reading a number does not show that a passport is genuine, so 1 is never enough alone. When the
# reader is off or can't read the photo, the admin reads it again or adds a clearer photo.
# If the passport number on the account changes, both have to be done again.

from django.db import transaction
from django.utils import timezone

from employees.id_photos import MATCH, compare
from rides.services.common import RideError, name_of

WAITING = "WaziPOS still has to check your passport"


def _number(user):
    return str(getattr(user, "identifier_number", "") or "").replace(" ", "").upper()


def registration(user):
    """The confirmed registration that holds this rider's passport pages, or None (they don't use a passport)."""
    from employees.models import StaffOnboarding

    if getattr(user, "identifier_type", None) != "Passport" or not _number(user):
        return None
    rows = StaffOnboarding.objects.filter(user=user, identifier_type="Passport", category="BODABODA", phone_confirmed_at__isnull=False)
    return next((x for x in rows.exclude(status="CANCELLED").order_by("-created") if str(x.identifier_number).upper() == _number(user)), None)


def _matches(row):
    check = row.id_check or {}
    return check.get("status") == MATCH and str(check.get("typed") or "").upper() == str(row.identifier_number).upper()


def _confirmed(rider):
    return bool(rider and rider.passport_confirmed_at and rider.passport_number and rider.passport_number == _number(rider.user))


def is_checked(user, rider):
    if not _confirmed(rider):
        return False
    row = registration(user)
    return row is not None and _matches(row)


def out(rider):
    """For the admin's rider page. None when they don't use a passport."""
    from rides.services.present import file_url

    row = registration(rider.user)
    if row is None:
        return None
    done, check = _confirmed(rider), row.id_check or {}
    return {
        "number": row.identifier_number, "name": " ".join(x for x in (row.first_name, row.middle_name, row.last_name) if x),
        "date_of_birth": row.date_of_birth.isoformat() if row.date_of_birth else None,
        "photo_page": file_url(row.id_front), "stamp_page": file_url(row.id_back),
        "status": check.get("status") or "OFF", "read": check.get("read"), "matches": _matches(row), "confirmed": done,
        "confirmed_by": name_of(rider.passport_confirmed_by) if done and rider.passport_confirmed_by_id else None,
        "confirmed_at": rider.passport_confirmed_at.isoformat() if done else None,
    }


def _row(rider):
    row = registration(rider.user)
    if row is None:
        raise RideError("This rider isn't registered with a passport")
    return row


def _photo(f):
    from rides.services.riders import _file

    return _file({"photo_page": f}, "photo_page") if f is not None else None


def read_again(admin, rider, new_photo=None):
    """CheckPassport {rider} (+ photo_page: a clearer photo): read the number off the photo page again."""
    from core.rate_limits import hit

    row, photo = _row(rider), _photo(new_photo)
    if photo is None and not row.id_front:
        raise RideError("Add a photo of the passport's photo page")
    refused = hit("express-id-photo", str(admin.pk), [(3600, 60)])
    if refused:
        raise RideError(refused)
    result = compare(photo or row.id_front, row.identifier_number)
    with transaction.atomic():
        row = type(row).objects.select_for_update().get(pk=row.pk)
        row.id_check = {**result, "typed": row.identifier_number, "by_eye": False}
        fields = ["id_check"]
        if photo is not None:
            row.id_front = photo  # the earlier photo stays on disk
            fields.append("id_front")
        row.save(update_fields=fields)
        if photo is not None:  # what was confirmed was the other photo
            rider.passport_number, rider.passport_confirmed_by, rider.passport_confirmed_at = "", None, None
            rider.save(update_fields=["passport_number", "passport_confirmed_by", "passport_confirmed_at", "updated"])


def confirm(admin, rider, looked):
    """ConfirmPassport {rider, looked: true}: the admin looked at the passport themselves."""
    row = _row(rider)
    if admin.pk == rider.user_id:
        raise RideError("Another WaziPOS admin has to check your passport")
    if not _matches(row):
        raise RideError("The number on the photo has to match first. Read it again, or add a clearer photo.")
    if looked is not True:
        raise RideError("Look at the passport first, then tick that you checked it")
    rider.passport_number, rider.passport_confirmed_by, rider.passport_confirmed_at = _number(rider.user), admin, timezone.now()
    rider.save(update_fields=["passport_number", "passport_confirmed_by", "passport_confirmed_at", "updated"])
