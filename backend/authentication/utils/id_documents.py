# authentication/utils/id_documents.py
#
# Who a person is, without IPRS (user, 2027-01-01: "disable all iprs checks for now"). While
# settings.IPRS_ENABLED is False, authentication/utils/iprs.py uses this instead:
#
#   1. the person's ID or passport number, typed in;
#   2. photos: both sides of the national ID, or the passport's photo page (and, when they have
#      one, the page with the entry stamp, visa or permit);
#   3. the number on the photo compared with the typed one by Claude (employees/id_photos.py).
#
# Needed by every business owner before the business is created: people opening their own, and the
# owners agents and WaziPOS admins register (iprs.require_verified_owner).
#
# The comparison, kept on the FRONT photo (UserDocuments.number_check):
#   MATCH       the same number
#   MISMATCH    a different number: refused; found later (see PENDING) the person is no longer
#               identified, and they and WaziPOS are told
#   UNREADABLE  couldn't be read: asked for a clearer photo twice, then left for WaziPOS to look at
#   PENDING     Claude couldn't be reached (or isn't set up): compared later by
#               authentication.tasks.check_pending_id_photos
#   BY_EYE      WaziPOS staff looked at the photo and confirmed the number
#   ""          a photo from before this, or kept by another flow: compared when its owner opens a business

import logging
import re

from django.db import transaction
from django.utils import timezone

log = logging.getLogger(__name__)

CLEARER_PHOTO_TRIES = 2
SAVES_PER_DAY = 10
DOC_NAME = {"NationalId": "national ID", "Passport": "passport"}
PHOTO_NAME = {
    ("NationalId", "FRONT"): "front of the ID", ("NationalId", "BACK"): "back of the ID",
    ("Passport", "FRONT"): "passport page with the photo", ("Passport", "BACK"): "passport page with the entry stamp, visa or permit",
}


def _error(message, errors=None, code="INVALID"):
    from authentication.utils.iprs import IdentityError

    return IdentityError(message, errors, code)


def clean_number(id_type, number):
    """The number as kept, or IdentityError."""
    number = re.sub(r"\s", "", str(number or "")).upper()
    if id_type == "Passport":
        if not re.fullmatch(r"[A-Z0-9]{6,12}", number) or not re.search(r"\d", number):
            raise _error("Enter the passport number as printed on it, e.g. AK0123456")
    elif not (number.isdigit() and 6 <= len(number) <= 10):
        raise _error("Enter the national ID number (digits only)")
    return number


def _staff(user):
    from authentication.utils.admin_users import is_platform_admin

    return user is not None and is_platform_admin(user)


def has_number(user):
    return str(user.identifier_type or "") in DOC_NAME and bool(str(user.identifier_number or "").strip())


def photos_missing(user):
    """Sides still needed for the document on the account: a passport's second page is optional."""
    from authentication.utils.iprs import id_photo

    sides = ("FRONT",) if user.identifier_type == "Passport" else ("FRONT", "BACK")
    return [s for s in sides if id_photo(user, s) is None]


def number_check(user):
    """{"status", "read"} of the front photo on file, or None without one."""
    from authentication.utils.iprs import id_photo

    doc = id_photo(user, "FRONT") if has_number(user) else None
    return {"status": doc.number_check or "", "read": doc.number_read or None} if doc is not None else None


def is_identified(user):
    """A document number, its photos, and no different number read off them."""
    if not getattr(user, "pk", None) or not has_number(user) or photos_missing(user):
        return False
    return (number_check(user) or {}).get("status") != "MISMATCH"


def taken(user, number):
    """Another account already identified with this number."""
    from authentication.models import Users
    from authentication.utils.iprs import is_verified

    others = Users.objects.filter(identifier_number__iexact=number).exclude(pk=user.pk)[:10]
    return any(is_verified(o) for o in others)


def _differs(result, number):
    return _error("The ID number and the photo are different", [
        f"The number on the photo looks like {result['read']}, but {number} was typed. "
        "Correct the number, or take the photo again so the number is clear."
    ], code="NUMBER_DIFFERS")


def _compare(user, photo, number, *, by_eye=False):
    """(status, number read) for a new front photo. Raises when it must be changed first."""
    from core.rate_limits import hit
    from employees.id_photos import MATCH, MISMATCH, UNREADABLE, compare

    result = compare(photo, number)
    status = result["status"]
    if status == MATCH:
        return MATCH, None
    if by_eye:
        return "BY_EYE", result["read"]
    if status == MISMATCH:
        raise _differs(result, number)
    if status == UNREADABLE:
        if hit("id-photo-unreadable", user.pk, [(86400, CLEARER_PHOTO_TRIES)]) is None:
            raise _error("The number on the photo can't be read",
                         ["Take the photo again in good light, close up, with the whole number showing"], code="UNREADABLE")
        return UNREADABLE, None
    return "PENDING", None


def save_documents(user, *, id_type, number, files=None, by=None, by_eye=False):
    """
    Keep the person's document number and its photos (files id_front, id_back). `by`: an agent or
    WaziPOS admin doing it for them. by_eye: WaziPOS staff only, the number was checked by looking.
    Raises IdentityError; nothing is saved then.
    """
    from authentication.models import UserDocuments, Users
    from authentication.utils.iprs import _check_photo, accepted_id_types, id_photo
    from core.rate_limits import hit

    id_type = str(id_type or "NationalId")
    if id_type not in accepted_id_types():
        raise _error("Pick the document: national ID or passport")
    number = clean_number(id_type, number)
    by_eye = bool(by_eye and _staff(by))
    same = user.identifier_type == id_type and str(user.identifier_number or "").strip().upper() == number
    if str(getattr(user, "iprs_verified", "")).lower() == "true" and not same:
        raise _error("This account's ID was already confirmed with the national register. Contact WaziPOS to change it.", code="LOCKED")
    if taken(user, number):
        raise _error("This ID / passport number is already used by another WaziPOS account", code="DUPLICATE")

    files = files or {}
    new = {side: _check_photo(files.get(key), f"photo of the {PHOTO_NAME[(id_type, side)]}") for side, key in (("FRONT", "id_front"), ("BACK", "id_back"))}
    on_file = {side: id_photo(user, side) if same else None for side in ("FRONT", "BACK")}
    wanted = ["FRONT"] if id_type == "Passport" else ["FRONT", "BACK"]
    lacking = [f"Add a photo of the {PHOTO_NAME[(id_type, s)]}" for s in wanted if new[s] is None and on_file[s] is None]
    if lacking:
        raise _error(lacking[0], lacking)

    check = None
    if new["FRONT"] is not None:
        limited = hit("id-documents", user.pk, [(86400, SAVES_PER_DAY)])
        if limited:
            raise _error(limited, code="LIMIT")
        check = _compare(user, new["FRONT"], number, by_eye=by_eye)
    now = timezone.now()
    with transaction.atomic():
        if not same:
            Users.objects.filter(pk=user.pk).update(identifier_type=id_type, identifier_number=number)
            user.identifier_type, user.identifier_number = id_type, number
        for side, f in new.items():
            if f is None:
                continue
            extra = {}
            if side == "FRONT":
                extra = {"number_check": check[0], "number_read": check[1], "number_checked_at": None if check[0] == "PENDING" else now}
                if check[0] == "BY_EYE":
                    extra["verified_by"] = by
            doc = UserDocuments.objects.create(owner=user, document=f, document_type=id_type, document_number=number, side=side, **extra)
            user.documents.add(doc)
    if new["FRONT"] is None and on_file["FRONT"] is not None:
        if by_eye:
            confirm_by_eye(user, by)
        else:
            check_on_file(user)
    log.info("ID documents kept for user %s by %s", user.pk, getattr(by, "pk", user.pk))


def check_on_file(user):
    """Compare the front photo on file when that hasn't been done. Raises on a different number."""
    from authentication.utils.iprs import id_photo

    doc = id_photo(user, "FRONT")
    if doc is None:
        return
    if doc.number_check in ("", "PENDING"):
        _record(doc, _compare_file(doc))
    if doc.number_check == "MISMATCH":
        raise _differs({"read": doc.number_read or "another number"}, user.identifier_number)


def _compare_file(doc):
    from employees.id_photos import OFF, compare

    try:
        with doc.document.open("rb") as f:
            return compare(f, doc.document_number)
    except Exception as e:  # noqa: BLE001 - a missing file is WaziPOS's to look at, not an error page
        log.warning("ID photo %s not opened: %s", doc.pk, e)
        return {"status": OFF, "read": None}


def _record(doc, result):
    from authentication.models import UserDocuments
    from employees.id_photos import OFF

    off = result["status"] == OFF
    doc.number_check = "PENDING" if off else result["status"]
    doc.number_read = result.get("read")
    doc.number_checked_at = None if off else timezone.now()
    # update(), not save(): saving would compress and store the photo again.
    UserDocuments.objects.filter(pk=doc.pk).update(
        number_check=doc.number_check, number_read=doc.number_read, number_checked_at=doc.number_checked_at)


def confirm_by_eye(user, by):
    """WaziPOS staff looked at the photo: the number on it is the typed one."""
    from authentication.models import UserDocuments
    from authentication.utils.iprs import id_photo

    doc = id_photo(user, "FRONT")
    if doc is None or not _staff(by):
        return False
    UserDocuments.objects.filter(pk=doc.pk).update(number_check="BY_EYE", verified_by=by, number_checked_at=timezone.now())
    log.info("ID number of user %s confirmed by eye by %s", user.pk, by.pk)
    return True


def require_owner(owner):
    """A business owner's number, photos and comparison, or IdentityError."""
    if not has_number(owner):
        raise _error("Add the owner's ID or passport number and photos of it before creating the business", code="UNVERIFIED")
    missing = photos_missing(owner)
    if missing:
        raise _error("Add photos of the owner's ID or passport before creating the business",
                     [f"Add a photo of the {PHOTO_NAME[(owner.identifier_type, s)]}" for s in missing], code="UNVERIFIED")
    if taken(owner, str(owner.identifier_number).strip()):
        raise _error("This ID / passport number is already used by another WaziPOS account", code="DUPLICATE")
    check_on_file(owner)


def identity_json(user, request=None):
    """For agents and WaziPOS admins: where this person's ID stands (number, photos, comparison)."""
    from authentication.utils.iprs import _photo_url, id_photo, is_verified

    def link(side):
        url = _photo_url(id_photo(user, side))
        return request.build_absolute_uri(url) if url and request else url

    return {
        "user": str(user.pk),
        "name": " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x),
        "ready": is_verified(user) and not photos_missing(user),
        "identifier_type": user.identifier_type if user.identifier_type in DOC_NAME else None,
        "identifier_number": user.identifier_number,
        "missing_photos": photos_missing(user) if has_number(user) else ["FRONT", "BACK"],
        "id_photos": {"front": link("FRONT"), "back": link("BACK")},
        "number_check": number_check(user),
    }


def check_pending(limit=40):
    """Compare the photos left waiting while Claude couldn't be reached. Returns how many were done."""
    from authentication.models import UserDocuments
    from employees.id_photos import OFF, enabled

    if not enabled():
        return 0
    done = 0
    rows = UserDocuments.objects.filter(number_check="PENDING", side="FRONT").exclude(document="").select_related("owner").order_by("created")
    for doc in rows[:limit]:
        if not doc.document.storage.exists(doc.document.name):
            _record(doc, {"status": "UNREADABLE"})  # the file is gone: WaziPOS looks at it
            continue
        result = _compare_file(doc)
        if result["status"] == OFF:
            break  # unreachable again, or the day's limit: next time
        _record(doc, result)
        done += 1
        if result["status"] == "MISMATCH":
            _tell(doc)
    return done


def _tell(doc):
    """A different number found after the document was accepted: the person and WaziPOS hear about it."""
    from authentication.models import Users
    from authentication.utils.iprs import id_photo
    from core.notify import notify_users

    user = doc.owner
    if user is None:
        return
    current = id_photo(user, "FRONT")
    if current is None or current.pk != doc.pk:
        return  # replaced since
    kind = DOC_NAME.get(doc.document_type, "ID")
    data = {"type": "identity"}
    notify_users([user], f"Check your {kind} number", [
        f"The number on the photo of your {kind} doesn't match the number you typed.",
        "Open WaziPOS, then Business, and correct the number or add a clearer photo.",
    ], push=True, data=data)
    name = " ".join(x for x in (user.first_name, user.last_name) if x)
    notify_users(list(Users.objects.filter(is_superuser=True, is_active=True)[:10]), "An ID number doesn't match its photo", [
        f"{name}: the number on the {kind} photo is different from the number typed.",
        "Their details are in Admin, Sign-ups & approvals.",
    ], data=data)
