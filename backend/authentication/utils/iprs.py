# authentication/utils/iprs.py
#
# Identity checks against IPRS (Kenya's population register, through JamboPay's
# /iprs/verify). Not needed to sign up; REQUIRED for anyone who owns a business
# (create_local_entity / create_my_business call require_verified_owner).
#
#   verify_identity(user, id_number)
#       Positively identified = IPRS returns the ID number AND the person's names
#       overlap (any of first / middle / last) AND, when the user gave a date of birth,
#       it matches. Then first, middle and last name and gender are taken from IPRS
#       (date of birth too, when missing), and user.iprs_verified = "true".
#   Passports can't be checked against IPRS: owners with a passport may create a
#   business, but it is flagged for a manual identity check at approval.
#
# OFF since 2027-01-01 (settings.IPRS_ENABLED): nothing is looked up. Everything below then asks for
# the ID or passport number and photos of it (authentication/utils/id_documents.py), and is_verified
# means "those are in". The IPRS code is kept for when it is switched on again.

import logging
import re
from datetime import date

from django.utils import timezone

log = logging.getLogger(__name__)

# Passports are accepted again (2027-01-01; they were off from 2026-12-11). While False, a
# passport is refused wherever an ID is entered and never counts as an owner's identity.
PASSPORTS_ACCEPTED = True
NATIONAL_ID_ONLY = "Only national IDs are accepted for now (passports are coming later)"


def accepted_id_types():
    return ("NationalId", "Passport") if PASSPORTS_ACCEPTED else ("NationalId",)


class IdentityError(Exception):
    def __init__(self, message, errors=None, code="NOT_VERIFIED"):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]
        self.code = code


def iprs_on():
    from django.conf import settings

    return bool(getattr(settings, "IPRS_ENABLED", False))


def checked_with_iprs(user):
    """Really looked up in the national register (also before it was switched off)."""
    return str(getattr(user, "iprs_verified", "")).lower() == "true"


def is_verified(user):
    """The person is identified: with IPRS, or while it is off by their ID / passport number and photos."""
    if checked_with_iprs(user):
        return True
    if iprs_on():
        return False
    from authentication.utils.id_documents import is_identified

    return is_identified(user)


def _pick(record, *keys):
    for k in keys:
        for variant in (k, k.lower(), k[:1].upper() + k[1:]):
            v = record.get(variant) if isinstance(record, dict) else None
            if v not in (None, ""):
                return str(v).strip()
    return ""


def _normalise(raw):
    """IPRS / JamboPay replies vary; pull the fields we use."""
    rec = raw.get("data") if isinstance(raw, dict) and isinstance(raw.get("data"), dict) else raw
    if not isinstance(rec, dict):
        return None
    out = {
        "id_number": _pick(rec, "idNumber", "id_number", "IDNumber"),
        "first_name": _pick(rec, "firstName", "first_name", "First_Name"),
        "middle_name": _pick(rec, "middleName", "otherName", "other_name", "Other_Name", "middle_name"),
        "last_name": _pick(rec, "lastName", "surname", "Surname", "last_name"),
        "gender": _pick(rec, "gender", "Gender", "sex"),
        "dob": _pick(rec, "dateOfBirth", "dob", "Date_of_Birth", "date_of_birth"),
    }
    return out if (out["first_name"] or out["last_name"]) else None


def _gender(raw):
    g = str(raw or "").strip().upper()
    if g in ("M", "MALE"):
        return "Male"
    if g in ("F", "FEMALE"):
        return "Female"
    return "Other" if g else None


def _dob(raw):
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", str(raw or ""))
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    # Day first, as IPRS writes it: 18-05-1980 or 18/05/1980.
    m = re.search(r"(\d{1,2})[/-](\d{1,2})[/-](\d{4})", str(raw or ""))
    if m:
        try:
            return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        except ValueError:
            return None
    return None


def _tokens(*names):
    return {t for n in names for t in re.split(r"[\s\-']+", str(n or "").lower()) if len(t) > 1}


def _title(s):
    return " ".join(w.capitalize() for w in str(s or "").split())


def lookup(id_number):
    """(record | None, error | None) from IPRS."""
    if not iprs_on():
        return None, "IPRS checks are switched off"
    from intergrations.jambopay.jambopay_wallet import iprs_verify

    try:
        errors, result = iprs_verify(str(id_number).strip())
    except Exception as e:  # noqa: BLE001 - network / JamboPay down
        log.warning("IPRS lookup failed: %s", e)
        return None, "IPRS could not be reached. Try again in a few minutes."
    if errors:
        msg = errors[0] if isinstance(errors, list) else str(errors)
        return None, f"IPRS: {msg}"
    rec = _normalise(result)
    if not rec:
        return None, "No record was found in IPRS for that ID number"
    return rec, None


def verify_identity(user, id_number=None):
    """
    Check the user's national ID against IPRS and, if positively identified, take the
    official names, gender (and date of birth when missing). Returns a dict for the app.
    Raises IdentityError when not positively identified.
    """
    id_number = str(id_number or user.identifier_number or "").strip().replace(" ", "")
    if not iprs_on():
        # The number and photos are saved by id_documents.save_documents; here they only have to be in.
        if is_verified(user) and (not id_number or str(user.identifier_number or "").upper() == id_number.upper()):
            return result_out(user, already=True)
        raise IdentityError("Add your ID or passport number and photos of it first", code="UNVERIFIED")
    if not id_number.isdigit() or not 6 <= len(id_number) <= 10:
        raise IdentityError("Enter your national ID number (digits only)", code="INVALID")
    if is_verified(user) and str(user.identifier_number or "") == id_number:
        return result_out(user, already=True)

    from core.rate_limits import hit

    limited = hit("iprs-user", user.pk, [(86400, 5)])
    if limited:
        raise IdentityError(limited, code="LIMIT")
    rec, problem = lookup(id_number)
    if problem:
        raise IdentityError(problem, code="UNAVAILABLE" if "reached" in problem else "NOT_FOUND")

    # Positive identification: names overlap, and the date of birth agrees if we have one.
    # Google / Facebook sign-ups: the social profile name is not evidence, so it is not
    # compared; all three names are replaced with IPRS's (the ID photos uploaded with the
    # check are reviewed by WaziPOS at approval).
    if not is_social(user) and not (_tokens(user.first_name, user.middle_name, user.last_name) & _tokens(rec["first_name"], rec["middle_name"], rec["last_name"])):
        raise IdentityError("The names on your account don't match this ID number. Check the number, or update your name to match your ID.", code="MISMATCH")
    iprs_dob = _dob(rec["dob"])
    if user.date_of_birth and iprs_dob and user.date_of_birth != iprs_dob:
        raise IdentityError("Your date of birth doesn't match this ID number", code="MISMATCH")

    from authentication.models import Users

    if Users.objects.filter(identifier_number=id_number, iprs_verified="true").exclude(pk=user.pk).exists():
        raise IdentityError("This ID number is already verified on another WaziPOS account", code="DUPLICATE")

    # All three names as IPRS has them (an empty middle name clears the old one).
    if is_social(user):
        log.info("IPRS names replace social sign-up names for user %s", user.pk)
    user.first_name = _title(rec["first_name"]) or user.first_name
    user.middle_name = _title(rec["middle_name"]) or None
    user.last_name = _title(rec["last_name"]) or user.last_name
    gender = _gender(rec["gender"])
    if gender:
        user.gender = gender
    if iprs_dob and not user.date_of_birth:
        user.date_of_birth = iprs_dob
    user.identifier_type = "NationalId"
    user.identifier_number = id_number
    user.iprs_verified = "true"
    user.iprs_verified_at = timezone.now()
    user.save()
    log.info("IPRS verified user %s", user.pk)
    return result_out(user)


def result_out(user, already=False):
    return {
        "verified": is_verified(user),
        "already": already,
        "first_name": user.first_name,
        "middle_name": user.middle_name,
        "last_name": user.last_name,
        "gender": user.gender,
        "date_of_birth": user.date_of_birth.isoformat() if user.date_of_birth else None,
        "identifier_type": user.identifier_type,
        "identifier_number": user.identifier_number,
        "verified_at": user.iprs_verified_at.isoformat() if getattr(user, "iprs_verified_at", None) else None,
    }


def owner_identity_status(owner):
    """VERIFIED | PASSPORT (manual check at approval) | UNVERIFIED."""
    if is_verified(owner):
        return "VERIFIED"
    if PASSPORTS_ACCEPTED and str(owner.identifier_type or "") == "Passport" and (owner.identifier_number or "").strip():
        return "PASSPORT"
    return "UNVERIFIED"


def require_verified_owner(owner, *, acting_user=None, override=False):
    """
    Every business owner must be identified. A national ID is checked against IPRS now
    if it hasn't been; a passport is accepted for a manual check at approval. WaziPOS
    staff may override (recorded in the logs) when IPRS is down.
    """
    if owner is None:
        raise IdentityError("The business needs an owner")
    # The system super admin is exempt (2026-12-13): they set up businesses (test, demo,
    # platform) without the IPRS check or ID photo. Recorded in the logs.
    if acting_user is not None and getattr(acting_user, "is_superuser", False):
        log.info("Identity check skipped: system super admin %s creating a business for owner %s", acting_user.pk, owner.pk)
        return "SUPERUSER"
    if not iprs_on():
        from authentication.utils.id_documents import require_owner

        try:
            require_owner(owner)
            return "VERIFIED"
        except IdentityError as e:
            if override and acting_user is not None and acting_user.is_staff:
                log.warning("ID documents override by staff %s for owner %s: %s", acting_user.pk, owner.pk, e.message)
                return "OVERRIDDEN"
            raise
    status = owner_identity_status(owner)
    if status in ("VERIFIED", "PASSPORT") and not id_photo(owner, "FRONT"):
        if override and acting_user is not None and acting_user.is_staff:
            return "OVERRIDDEN"
        raise IdentityError("Upload a photo of the owner's ID before creating the business", code="UNVERIFIED")
    if status in ("VERIFIED", "PASSPORT"):
        return status
    if str(owner.identifier_type or "") == "NationalId" and (owner.identifier_number or "").strip():
        try:
            verify_identity(owner, owner.identifier_number)
            if not id_photo(owner, "FRONT") and not (override and acting_user is not None and acting_user.is_staff):
                raise IdentityError("Upload a photo of the owner's ID before creating the business", code="UNVERIFIED")
            return "VERIFIED"
        except IdentityError as e:
            if override and acting_user is not None and acting_user.is_staff:
                log.warning("IPRS override by staff %s for owner %s: %s", acting_user.pk, owner.pk, e.message)
                return "OVERRIDDEN"
            raise IdentityError(f"Identity not verified: {e.message}", e.errors, e.code)
    if override and acting_user is not None and acting_user.is_staff:
        return "OVERRIDDEN"
    raise IdentityError("Verify your national ID (IPRS) before creating a business", code="UNVERIFIED")


# ---------------------------------------------------------------- the identity gate
#
# Social sign-ups (Google / Facebook, e.g. straight from an advert) only give an email.
# Before they open a business or a wallet they complete their identity:
#   phone (confirmed with an SMS code) + national ID (checked against IPRS; names,
#   gender and date of birth then come from IPRS).
# Everyone opening a business passes the same gate; non-social users may instead
# use a passport (with a copy of it), checked by WaziPOS at approval.

SOCIAL_METHODS = {"Google", "Facebook"}
ID_PHOTO_TYPES = ("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf")
ID_PHOTO_MAX_BYTES = 8 * 1024 * 1024


def id_photo(user, side):
    """The latest photo of this side of the user's current ID, or None."""
    from authentication.models import UserDocuments

    if not (user.identifier_number or "").strip():
        return None
    return (
        UserDocuments.objects.filter(owner=user, document_type=user.identifier_type or "NationalId", side=side,
                                     document_number__iexact=user.identifier_number.strip())
        .exclude(document="")
        .order_by("-created")
        .first()
    )


def _photo_url(doc):
    try:
        return doc.document.url if doc and doc.document else None
    except Exception:
        return None


def _check_photo(f, label):
    if f is None:
        return None
    ctype = str(getattr(f, "content_type", "") or "").lower()
    if ctype and ctype not in ID_PHOTO_TYPES:
        raise IdentityError(f"The {label} must be a photo (JPG, PNG) or a PDF", code="INVALID")
    if getattr(f, "size", 0) and f.size > ID_PHOTO_MAX_BYTES:
        raise IdentityError(f"The {label} is too large (8 MB at most)", code="INVALID")
    return f


def is_social(user):
    return str(getattr(user, "registration_method", "") or "") in SOCIAL_METHODS


def identity_gate(user, *, allow_passport=None):
    """Missing steps, in order: phone, phone_confirmed, iprs ([] = through the gate)."""
    from core.utils import normalize_phone

    # The system super admin is exempt from the identity steps (2026-12-13).
    if getattr(user, "is_superuser", False):
        return []

    if allow_passport is None:
        allow_passport = not is_social(user)
    allow_passport = allow_passport and PASSPORTS_ACCEPTED
    missing = []
    if not normalize_phone(user.phone or ""):
        missing.append("phone")
    elif not getattr(user, "phone_verified_at", None):
        missing.append("phone_confirmed")
    if not iprs_on():
        # "iprs": the ID / passport number (or one that differs from its photo); "id_photos": the photos.
        from authentication.utils.id_documents import has_number, number_check, photos_missing

        if not has_number(user):
            missing.append("iprs")
        elif photos_missing(user):
            missing.append("id_photos")
        elif (number_check(user) or {}).get("status") == "MISMATCH":
            missing.append("iprs")
        return missing
    status = owner_identity_status(user)
    if not (status == "VERIFIED" or (allow_passport and status == "PASSPORT")):
        missing.append("iprs")
    # Photos of the ID (front and back) are kept for WaziPOS records.
    elif status == "VERIFIED" and not (id_photo(user, "FRONT") and id_photo(user, "BACK")):
        missing.append("id_photos")
    return missing


def identity_out(user):
    from authentication.utils.id_documents import number_check

    return {
        # False: no register check, the number and photos are what identifies the person.
        "iprs_on": iprs_on(),
        "checked_with_iprs": checked_with_iprs(user),
        "number_check": number_check(user),
        "status": owner_identity_status(user),
        "social": is_social(user),
        "registration_method": getattr(user, "registration_method", None),
        "missing": identity_gate(user),
        "phone": user.phone,
        "phone_verified": bool(getattr(user, "phone_verified_at", None)),
        "identifier_type": user.identifier_type,
        "identifier_number": user.identifier_number,
        "names": " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x),
        "first_name": user.first_name,
        "middle_name": user.middle_name,
        "last_name": user.last_name,
        "gender": user.gender,
        "date_of_birth": user.date_of_birth.isoformat() if user.date_of_birth else None,
        "verified_at": user.iprs_verified_at.isoformat() if getattr(user, "iprs_verified_at", None) else None,
        "id_photos": {"front": _photo_url(id_photo(user, "FRONT")), "back": _photo_url(id_photo(user, "BACK"))},
    }


def complete_identity(user, data, files=None):
    """
    CompleteMyIdentity {phone, id_number, identifier_type?} + files id_front, id_back. While IPRS is
    off the number (national ID or passport) and photos are kept and compared (id_documents). With IPRS:
    save the phone (a new
    number gets an SMS code to confirm it), check the national ID against IPRS, then keep
    the photos of both sides (required, unless already on file for this ID). Returns identity_out.
    """
    from authentication.models import UserDocuments
    from authentication.models import Users
    from core.utils import normalize_phone

    raw_phone = str(data.get("phone") or "").strip()
    phone = normalize_phone(raw_phone) if raw_phone else normalize_phone(user.phone or "")
    if not phone:
        raise IdentityError("Enter a valid phone number, e.g. 0712345678", code="INVALID")
    if Users.objects.filter(phone__in={phone, "0" + phone[3:], "+" + phone}).exclude(pk=user.pk).exists():
        raise IdentityError("Another account already uses this phone number", code="DUPLICATE")

    if phone != normalize_phone(user.phone or ""):
        user.phone = phone
        user.phone_verified_at = None
        user.phone_otp_verified = "false"
        user.save(update_fields=["phone", "phone_verified_at", "phone_otp_verified"])

    files = files or {}
    if not iprs_on():
        from authentication.utils.id_documents import save_documents

        save_documents(user, id_type=data.get("identifier_type") or "NationalId",
                       number=data.get("id_number") or user.identifier_number, files=files)
        user.refresh_from_db()
        return _with_code(user, data)

    # Both sides of the ID: new uploads, or the ones on file for the same ID number.
    front = _check_photo(files.get("id_front"), "photo of the front of your ID")
    back = _check_photo(files.get("id_back"), "photo of the back of your ID")
    id_number = str(data.get("id_number") or user.identifier_number or "").strip().replace(" ", "")
    same_id = id_number and id_number == str(user.identifier_number or "") and user.identifier_type == "NationalId"
    if not front and not (same_id and id_photo(user, "FRONT")):
        raise IdentityError("Add a photo of the front of your ID", code="INVALID")
    if not back and not (same_id and id_photo(user, "BACK")):
        raise IdentityError("Add a photo of the back of your ID", code="INVALID")

    # IPRS first: photos are kept, and the code sent, only once the person is identified.
    verify_identity(user, id_number)
    user.refresh_from_db()
    for side, f in (("FRONT", front), ("BACK", back)):
        if f:
            doc = UserDocuments.objects.create(owner=user, document=f, document_type="NationalId", document_number=user.identifier_number, side=side)
            try:
                user.documents.add(doc)
            except Exception:  # noqa: BLE001 - older schemas without the m2m
                pass

    return _with_code(user, data)


def _with_code(user, data):
    """identity_out, after texting the code for a phone that isn't confirmed yet."""
    from authentication.utils.admin_users import request_contact_consent

    note = None
    if not getattr(user, "phone_verified_at", None) and data.get("send_code", True) is not False:
        errs, _ = request_contact_consent(user)
        note = errs[0] if errs else "We sent a code to your phone"
    out = identity_out(user)
    out["note"] = note
    return out
