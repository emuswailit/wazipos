# retailers/utils/rx_counter.py — paper prescriptions received at a pharmacy counter.
#
# A pharmacist or pharmaceutical technologist (prescription_flow.is_rx_professional) photographs
# the paper prescription, finds the patient's WaziPOS account by phone or creates one (name +
# phone; the person gets an SMS saying so and can sign in with that number later), and picks who
# it is for: the account holder or one of their dependants (existing or new). The prescription is
# the pharmacy's from the start (entity = the pharmacy, an open quotation), owned by the patient's
# account so they see quotations and pay by mobile money like any other.
#
# Then either the AI drafts it (rx_ai; the pharmacist approves the draft) or the pharmacist types
# the medicines straight in (CreateRetailPrescriptionItem) — both end at MarkPrescriptionDigitized,
# which quotes from the pharmacy's stock: quote -> pay -> dispense -> dosing schedule
# (prescription_flow.py). Orders stay owned by the staff member (memory: prescription orders).

import logging
from datetime import date

from django.db import transaction
from django.utils import timezone

from .. import models
from .prescription_flow import NOT_PROFESSIONAL, is_rx_professional, pharmacy_of, quotation_for

log = logging.getLogger(__name__)

GENDERS = ("FEMALE", "MALE", "OTHER")
MAX_IMAGES = 5


def _clean(data, key):
    v = data.get(key)
    return str(v).strip() if v is not None else ""


def _gate(user):
    pharmacy = pharmacy_of(user)
    if not pharmacy:
        return ["Switch to your pharmacy to receive prescriptions at the counter"], None
    if not is_rx_professional(user, pharmacy):
        return [NOT_PROFESSIONAL], None
    return [], pharmacy


def _user_by_phone(phone):
    from authentication.models import Users
    from authentication.pii import phone_hash

    h = phone_hash(phone)
    return Users.objects.filter(phone_hash=h).first() if h else None


def _dependant_out(d):
    return {
        "id": str(d.pk), "first_name": d.first_name, "last_name": d.last_name, "gender": d.gender,
        "relationship": d.relationship, "date_of_birth": d.date_of_birth.isoformat() if d.date_of_birth else None,
    }


def counter_access(data, user):
    """For the Scan prescription screen: may this person receive paper prescriptions here?"""
    errors, pharmacy = _gate(user)
    current = getattr(user, "entity", None)
    return [], {"allowed": not errors, "reason": errors[0] if errors else "",
                "pharmacy": current.title if current is not None else ""}


def find_patient(data, user):
    """By phone: the account (first name, last initial) and its dependants, for the counter."""
    from authentication.models import Dependants
    from core.utils import normalize_phone

    errors, _ = _gate(user)
    if errors:
        return errors, None
    phone = normalize_phone(data.get("phone"))
    if not phone:
        return ["Enter the patient's phone number, e.g. 0712 345 678"], None
    u = _user_by_phone(phone)
    if not u:
        return [], {"found": False, "phone": phone}
    deps = Dependants.objects.filter(user=u, is_active="true").order_by("created")[:20]
    return [], {
        "found": True, "phone": phone, "user": str(u.pk),
        "first_name": (u.first_name or "").title(), "last_initial": (u.last_name or "")[:1].upper(),
        "gender": (getattr(u, "gender", "") or "").upper(),
        "date_of_birth": u.date_of_birth.isoformat() if getattr(u, "date_of_birth", None) else None,
        "dependants": [_dependant_out(d) for d in deps],
    }


def _create_user(first, last, phone, gender, dob, by):
    """A counter registration: no password (they sign in with the phone later), Client role, on WaziPOS."""
    from authentication.models import Roles, Users
    from authentication.utils.platform_entity import platform_entity

    role = Roles.objects.filter(value="Client").first()
    home = platform_entity()
    if not role or home is None:
        raise ValueError("WaziPOS accounts can't be created right now (system roles or platform business missing)")
    u = Users(email=f"{phone}@users.wazipos.co.ke", registration_method="Admin", owner=by)
    u.set_unusable_password()
    u.first_name, u.last_name, u.phone = first, last, phone
    u.phone_otp_verified = "false"
    u.gender = {"FEMALE": "Female", "MALE": "Male"}.get(gender, "Other")
    u.date_of_birth = dob
    u.entity = home
    if home.country_id:
        u.country_id = home.country_id
    u.accepted_terms = "false"
    u.save()
    u.roles.add(role)
    return u


def _dob(data, prefix=""):
    raw = _clean(data, f"{prefix}date_of_birth")
    if raw:
        try:
            return [], date.fromisoformat(raw[:10])
        except ValueError:
            return ["Date of birth must be like 1990-05-31"], None
    age = _clean(data, f"{prefix}age")
    if age:
        try:
            years = int(age)
        except ValueError:
            return ["Age must be a whole number of years"], None
        if not 0 <= years <= 120:
            return ["Enter an age between 0 and 120"], None
        today = timezone.localdate()
        return [], date(today.year - years, 7, 1)  # age only: mid-year estimate
    return ["Enter the patient's date of birth or age"], None


def counter_prescription(data, files, user):
    """
    Create a prescription from a paper one received at the counter.

    data:  phone; user (when find_patient found the account) or first_name + last_name (new
           account); for = SELF | DEPENDANT; dependant (existing) or dependant_first_name,
           dependant_last_name, dependant_gender, dependant_relationship, dependant_date_of_birth /
           dependant_age (new); gender + date_of_birth / age (for SELF when the account has none);
           nature ACUTE | REPEAT; comment; read_with_ai (default true).
    files: images (1-5 photos of the paper).
    """
    from authentication.models import Dependants
    from core.notify import later
    from core.utils import normalize_phone, send_sms

    errors, pharmacy = _gate(user)
    if errors:
        return errors, None
    images = list(files or [])[:MAX_IMAGES]
    use_ai = str(data.get("read_with_ai", "true")).lower() not in ("false", "0", "no", "off")
    if use_ai and not images:
        return ["Take a photo of the prescription for the AI to read, or switch the AI off and type it in"], None

    phone = normalize_phone(data.get("phone"))
    if not phone:
        return ["Enter the patient's phone number, e.g. 0712 345 678"], None
    account = _user_by_phone(phone)
    if data.get("user") and (account is None or str(account.pk) != str(data.get("user"))):
        return ["That phone number belongs to a different account — search again"], None
    new_account = account is None
    first, last = _clean(data, "first_name").upper(), _clean(data, "last_name").upper()
    if new_account and (not first or not last):
        return ["Enter the account holder's first and last name to create their WaziPOS account"], None

    for_whom = (_clean(data, "for") or "SELF").upper()
    nature = (_clean(data, "nature") or "ACUTE").upper()
    if nature not in ("ACUTE", "REPEAT"):
        return ["Nature must be ACUTE or REPEAT"], None

    dependant = None
    if for_whom == "DEPENDANT":
        if _clean(data, "dependant"):
            if new_account:
                return ["A new account has no dependants yet — add the dependant's details"], None
            dependant = Dependants.objects.filter(pk=data.get("dependant"), user=account).first()
            if not dependant:
                return ["That dependant isn't on this account"], None
            patient_name = f"{dependant.first_name} {dependant.last_name}".strip()
            gender, relationship, dob = dependant.gender, dependant.relationship, dependant.date_of_birth
            if dob is None:
                errors, dob = _dob(data, "dependant_")
                if errors:
                    return errors, None
        else:
            dfirst, dlast = _clean(data, "dependant_first_name").upper(), _clean(data, "dependant_last_name").upper()
            gender = _clean(data, "dependant_gender").upper()
            relationship = _clean(data, "dependant_relationship").upper() or "CHILD"
            if not dfirst or not dlast:
                return ["Enter the patient's first and last name"], None
            if gender not in GENDERS:
                return ["Choose the patient's gender"], None
            if relationship not in ("CHILD", "SIBLING", "SPOUSE", "PARENT"):
                return ["Choose how the patient is related to the account holder"], None
            errors, dob = _dob(data, "dependant_")
            if errors:
                return errors, None
            patient_name = f"{dfirst} {dlast}"
    else:
        gender = _clean(data, "gender").upper() or (str(getattr(account, "gender", "") or "").upper() if account else "")
        if gender not in GENDERS:
            return ["Choose the patient's gender"], None
        dob = getattr(account, "date_of_birth", None) if account else None
        if dob is None or _clean(data, "date_of_birth") or _clean(data, "age"):
            errors, dob = _dob(data)
            if errors:
                return errors, None
        relationship = "SELF"
        patient_name = f"{first} {last}" if new_account else f"{account.first_name} {account.last_name}".strip()

    try:
        with transaction.atomic():
            if new_account:
                account = _create_user(first, last, phone, gender if for_whom != "DEPENDANT" else "OTHER",
                                       dob if for_whom != "DEPENDANT" else None, user)
            if for_whom == "DEPENDANT" and dependant is None:
                dependant = Dependants.objects.create(
                    user=account, owner=user, first_name=dfirst, last_name=dlast, gender=gender,
                    relationship=relationship, date_of_birth=dob)
            p = models.Prescriptions.objects.create(
                created_by=user, owner=account, entity=pharmacy, patient=dependant,
                patient_name=patient_name, patient_gender=gender, relationship=relationship,
                patient_date_of_birth=dob, nature=nature, comment=_clean(data, "comment")[:256],
                ai_extraction_status="PENDING" if use_ai else "COMPLETED",
            )
            quotation_for(p, pharmacy, create=True, requested_by=user)
            for f in images:
                models.PrescriptionImages.objects.create(owner=user, image=f, prescription=p, entity=pharmacy)
            if use_ai:
                from . import rx_ai

                rx_ai.queue(p)
    except ValueError as e:
        return [str(e)], None
    except Exception as e:  # noqa: BLE001
        log.exception("Counter prescription failed")
        return [f"Prescription not saved: {str(e)[:200]}"], None

    if new_account and not getattr(pharmacy, "is_demo", False):
        name = pharmacy.title

        def tell():
            send_sms(phone, f"WaziPOS: {name} opened a WaziPOS account on this number for your prescription. "
                            f"Sign in with this number to see prices, pay and get dose reminders.")
        later(tell)
    return [], p
