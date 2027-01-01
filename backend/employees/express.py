# employees/express.py
#
# Express "add a person" for every business's super admin (POST /api/v1/employees/express).
# Best done on a phone: the camera takes both sides of the ID and a face photo, cropped
# on the device. One procedure for everyone; only the last step (placement) differs.
#
# Who may use it:
#   - a business's own super admin, for their business: Kenyan people only (+254 phone,
#     national ID checked with IPRS). Each IPRS lookup costs the business IPRS_CHECK tokens
#     (KES 50, billing.pricing.SERVICES); a person already verified on WaziPOS is free.
#   - WaziPOS platform admins (is_staff / superuser), for any business ("entity" in the
#     request): may also add international people (other dial codes, passports).
#   - Manufacturers (GeneralManufacturer, PharmaceuticalManufacturer): NOT open to their
#     own admins; only WaziPOS platform admins add their people.
#
#   SearchExpressEntities    platform admins: find the business to add to
#   GetExpressOptions        entity facts (Kenya? transport?), categories, roles, designations,
#                            branches, countries (dial codes), transport jobs, onboardings in progress
#   CheckExpressId           Kenya: {id_number} -> IPRS. The names, gender and date of birth are
#                            shown to the admin to compare with the card in hand. Starts an onboarding.
#   SubmitExpressDetails     multipart: onboarding (Kenya) or typed names (passport / outside Kenya),
#                            confirm_match, dial_code + phone, email, category + placement,
#                            files id_front, id_back, photo. Sends the code by SMS.
#   ResendExpressCode        a new code (at most MAX_CODES per onboarding)
#   ConfirmExpressCode       {onboarding, code}: the person read the code to the admin. NOW the user
#                            is created (names from IPRS), placed, and a password is sent by SMS;
#                            a verification link is emailed.
#   ResendExpressEmail       the email link again
#   CancelExpressOnboarding  drop an onboarding that never reached the code
#   GetExpressOnboardings    the entity's onboardings (in progress first)
#
# Opening the emailed link (authentication.utils.admin_users.confirm_email) calls
# on_email_confirmed(): a NEW password goes to the phone and the email; complete.
#
# Placement (category):
#   EMPLOYEE         any business: an Employees row + the picked roles.
#   TRANSPORT_STAFF  Sacco / TransportCompany staff (driver, conductor, mechanic, booking
#                    assistant, ticket inspector, loader, administrator): an Employees row
#                    AND a SaccoPersonnel row with that job.
#   BODABODA         riders affiliated to the sacco, NOT employees: a SaccoPersonnel row only.
#                    One go: the user, then the rider, then (optional) a new motorcycle or one of
#                    the sacco's free ones (transport/utils/rider_bikes.py). Their own WaziPOS
#                    wallet is opened on their phone in the background and tried again until it is
#                    open (transport/utils/rider_wallets.py). The number on the ID photo is read and
#                    compared with the typed one (id_photos.py: ReadExpressIdPhoto). Only a sacco
#                    that does bodabodas registers riders (saccos/activities.py). WaziPOS admins may
#                    register a rider with a passport: its photo page and stamp / permit page.
#   ReadExpressIdPhoto       multipart: id_front + the typed number -> MATCH / MISMATCH / UNREADABLE / OFF
#   RetryExpressWallet       open the rider's wallet now
#   MEMBER           sacco members / investors, NOT employees: a SaccoPersonnel row only.

import json
import logging
import re
import secrets
from datetime import date, timedelta

from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.utils import timezone

from authentication.models import (
    ContactConsent, Countries, Departments, EntityBranches, Roles, UserDocuments, UserImages, Users,
)
from authentication.utils import iprs
from authentication.utils.admin_users import (
    PLACEHOLDER_EMAIL_DOMAIN, can_add_employees, has_real_email, request_email_verification,
)
from core.utils import normalize_phone, send_email, send_sms

from .models import Designations, Employees, StaffOnboarding

log = logging.getLogger(__name__)

TRANSPORT_TYPES = ("Sacco", "TransportCompany")
MANUFACTURER_TYPES = ("GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer")
KENYA_DIAL = "254"
STAFF_JOBS = ["DRIVER", "CONDUCTOR", "MECHANIC", "BOOKING_ASSISTANT", "TICKET_INSPECTOR", "LOADER", "ADMINISTRATOR"]
MEMBER_JOBS = ["MEMBER", "INVESTOR"]
TENURES = ["PERMANENT", "CONTRACTUAL", "TEMPORARY", "INTERNSHIP"]
CODE_TTL = timedelta(minutes=15)
MAX_CODE_ATTEMPTS = 5
MAX_CODES = 5
IPRS_CHECKS_PER_DAY = 40          # per business; each IPRS lookup is paid for
IPRS_REUSE = timedelta(days=30)   # a lookup's result is reused (not paid again) for this long
PHOTO_TYPES = ("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif")
PHOTO_MAX_BYTES = 8 * 1024 * 1024
OPEN = (StaffOnboarding.Status.ID_CHECKED, StaffOnboarding.Status.PHONE_PENDING)

# Dial codes offered in the app (ISO-2, name, code). Kenya first.
COUNTRIES = [
    ("KE", "Kenya", "254"), ("UG", "Uganda", "256"), ("TZ", "Tanzania", "255"), ("RW", "Rwanda", "250"),
    ("BI", "Burundi", "257"), ("SS", "South Sudan", "211"), ("ET", "Ethiopia", "251"), ("SO", "Somalia", "252"),
    ("CD", "DR Congo", "243"), ("NG", "Nigeria", "234"), ("GH", "Ghana", "233"), ("ZA", "South Africa", "27"),
    ("ZM", "Zambia", "260"), ("MW", "Malawi", "265"), ("IN", "India", "91"), ("CN", "China", "86"),
    ("AE", "United Arab Emirates", "971"), ("GB", "United Kingdom", "44"), ("US", "United States", "1"),
]
DIAL = {iso: code for iso, _, code in COUNTRIES}


class ExpressError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- small helpers

def _s(data, key):
    v = data.get(key)
    return str(v).strip() if v not in (None, "") else ""


def _bool(v):
    return str(v).strip().lower() in ("true", "1", "yes", "on")


def _title(s):
    return " ".join(w.capitalize() for w in str(s or "").split())


def _mask_phone(p):
    p = str(p or "")
    return f"•••{p[-3:]}" if len(p) >= 3 else ""


def _mask_email(e):
    e = str(e or "")
    if "@" not in e or e.lower().endswith(PLACEHOLDER_EMAIL_DOMAIN):
        return ""
    name, dom = e.split("@", 1)
    return f"{name[:1]}•••@{dom}"


def entity_iso(entity):
    c = getattr(entity, "country", None)
    iso = str(getattr(c, "iso_code_two", "") or "").upper() if c else ""
    if not iso and c and str(getattr(c, "title", "")).strip().lower() == "kenya":
        iso = "KE"
    return iso or "KE"  # WaziPOS businesses are Kenyan unless set otherwise


def is_kenyan(entity):
    return entity_iso(entity) == "KE"


def is_bookings(entity):
    from salons.services import SALON_TYPES

    return str(entity.entity_type or "") in SALON_TYPES


def is_transport(entity):
    return str(entity.entity_type or "") in TRANSPORT_TYPES


def intl_phone(dial, raw):
    """Digits in international form (2547XXXXXXXX). Kenya is checked strictly."""
    dial = re.sub(r"\D", "", str(dial or "254")) or "254"
    digits = re.sub(r"\D", "", str(raw or ""))
    if not digits:
        return None
    if dial == "254":
        return normalize_phone(digits if not digits.startswith("254") else digits)
    if digits.startswith("00"):
        digits = digits[2:]
    if not digits.startswith(dial):
        digits = dial + digits.lstrip("0")
    return digits if 8 <= len(digits) <= 15 else None


def _variants(phone):
    out = {phone, "+" + phone}
    if phone.startswith("254"):
        out.add("0" + phone[3:])
    return out


def _sms(phone, message):
    """(errors). Kenyan numbers through the usual sender; others straight to the provider."""
    if phone.startswith("254"):
        errors, _ = send_sms(phone, message)
        return errors
    try:
        from intergrations.jambopay_swift.jambopay_swift_sms import send_swift_sms

        errors, _ = send_swift_sms(phone, message)
        return list(errors or [])
    except Exception as e:  # noqa: BLE001
        return [f"SMS could not be sent: {e}"]


def _password():
    alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
    core = "".join(secrets.choice(alphabet) for _ in range(8))
    return f"{core}{secrets.choice('23456789')}{secrets.choice('#@!$')}"


def _check_photo(f, label, allow_pdf=False):
    if f is None:
        return None
    ctype = str(getattr(f, "content_type", "") or "").lower()
    allowed = PHOTO_TYPES + (("application/pdf",) if allow_pdf else ())
    if ctype and ctype not in allowed:
        raise ExpressError(f"The {label} must be a photo (JPG or PNG)")
    if getattr(f, "size", 0) and f.size > PHOTO_MAX_BYTES:
        raise ExpressError(f"The {label} is too large (8 MB at most)")
    return f


def _url(f, request=None):
    try:
        if not f:
            return None
        return request.build_absolute_uri(f.url) if request else f.url
    except Exception:  # noqa: BLE001
        return None


def is_platform(admin):
    from authentication.utils.admin_users import is_platform_admin

    return is_platform_admin(admin)


def _entity_of(admin, data=None):
    """The business people are added to: the admin's own, or (platform admins) the one picked."""
    from authentication.models import Entities

    picked = _s(data or {}, "entity")
    if picked and is_platform(admin):
        entity = Entities.objects.filter(id=picked).first()
        if not entity:
            raise ExpressError("That business was not found")
        return entity
    entity = getattr(admin, "entity", None)
    # Agent network: an active agent hires field assistants into their super agent ("network": true).
    if _bool((data or {}).get("network")) or not entity or not can_add_employees(admin, entity):
        from network.services import express_entity_for

        net = express_entity_for(admin)
        if net is not None:
            return net
    if not entity or not can_add_employees(admin, entity):
        raise ExpressError("Only the business's super admin can add people to it")
    if str(entity.entity_type or "") in MANUFACTURER_TYPES and not is_platform(admin):
        raise ExpressError("Manufacturers' staff are added by WaziPOS. Contact WaziPOS support to add someone.")
    return entity


def search_entities(admin, data):
    from django.db.models import Q

    from authentication.models import Entities

    if not is_platform(admin):
        raise ExpressError("Only WaziPOS admins can pick a business")
    q = _s(data, "q")
    qs = Entities.objects.all().order_by("title")
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(entity_type__icontains=q))
    return [{"id": str(e.id), "title": e.title, "entity_type": e.entity_type} for e in qs[:30]]


def _onboarding(admin, entity, data):
    onb = StaffOnboarding.objects.filter(id=_s(data, "onboarding") or None, entity=entity).first()
    if not onb:
        raise ExpressError("This onboarding was not found; start again")
    return onb


def _category_problem(entity, admin, category):
    """Why this kind of person can't be added here, or None."""
    if category in {c["value"] for c in categories_for(entity, admin)}:
        return None
    if category == "BODABODA" and is_transport(entity):
        from saccos.activities import rider_problem

        return rider_problem(entity) or "Pick who you are adding"
    return "Pick who you are adding"


def _already_placed(entity, user, category):
    """A reason this user can't be added again in this category, or None."""
    from transport.models import SaccoPersonnel

    if category in ("NETWORK_AGENT", "FIELD_ASSISTANT"):
        from network.services import express_problem

        return express_problem(entity, user, category)

    if category in ("EMPLOYEE", "TRANSPORT_STAFF") and Employees.objects.filter(user=user, entity=entity).exists():
        return f"{user.first_name} {user.last_name} is already an employee of {entity.title}"
    if category in ("TRANSPORT_STAFF", "BODABODA", "MEMBER") and SaccoPersonnel.objects.filter(user=user, entity=entity).exists():
        return f"{user.first_name} {user.last_name} is already registered as personnel of {entity.title}"
    return None


# ---------------------------------------------------------------- output

def categories_for(entity, admin=None):
    from network.services import express_categories

    net = express_categories(entity, admin)
    if net is not None:
        return net
    if is_transport(entity):
        from saccos.activities import rider_problem

        riders = rider_problem(entity) is None  # only in a sacco that does bodabodas
        return [c for c in _TRANSPORT_CATEGORIES if riders or c["value"] != "BODABODA"]
    return [{"value": "EMPLOYEE", "title": "Employee", "hint": "Works for your business", "employee": True}]


_TRANSPORT_CATEGORIES = [
    {"value": "TRANSPORT_STAFF", "title": "Staff", "hint": "Drivers, conductors, mechanics, booking assistants, ticket inspectors, loaders, office staff — on your payroll", "employee": True},
    {"value": "BODABODA", "title": "Bodaboda rider", "hint": "Rides under your sacco but is not your employee — no salary or staff access", "employee": False},
    {"value": "MEMBER", "title": "Member / investor", "hint": "Owns shares or vehicles in the sacco — not an employee", "employee": False},
]


def _rider_out(onb):
    """A registered rider's wallet and motorcycle, as they stand now."""
    if onb.category != "BODABODA" or not onb.phone_confirmed_at or not onb.user_id:
        return {"wallet": None, "motorcycle": None}
    from transport.utils.rider_bikes import bike_of, bike_out
    from transport.utils.rider_wallets import state

    bike = bike_of(onb.personnel_id)
    return {"wallet": state(onb.user), "motorcycle": bike_out(bike) if bike else None}


def onboarding_out(onb, request=None):
    p = onb.placement or {}
    return {
        "id": str(onb.id),
        "status": onb.status,
        "status_label": onb.get_status_display(),
        "category": onb.category,
        "category_label": onb.get_category_display(),
        "country_code": onb.country_code,
        "identifier_type": onb.identifier_type,
        "identifier_number": onb.identifier_number,
        "iprs_checked": onb.iprs_checked,
        "names": " ".join(x for x in (onb.first_name, onb.middle_name, onb.last_name) if x),
        "first_name": onb.first_name,
        "middle_name": onb.middle_name,
        "last_name": onb.last_name,
        "gender": onb.gender,
        "date_of_birth": onb.date_of_birth.isoformat() if onb.date_of_birth else None,
        "dial_code": onb.dial_code,
        "phone": onb.phone,
        "email": onb.email,
        "photos": {"id_front": _url(onb.id_front, request), "id_back": _url(onb.id_back, request), "photo": _url(onb.photo, request)},
        "placement": p,
        "id_check": onb.id_check or None,
        "has_logbook": bool(onb.logbook),
        **_rider_out(onb),
        "existing_user": onb.existing_user,
        "user": str(onb.user_id) if onb.user_id else None,
        "code_sent_at": onb.code_sent_at.isoformat() if onb.code_sent_at else None,
        "code_expires_at": onb.code_expires_at.isoformat() if onb.code_expires_at else None,
        "codes_left": max(0, MAX_CODES - onb.codes_sent),
        "sms_error": onb.sms_error,
        "phone_confirmed_at": onb.phone_confirmed_at.isoformat() if onb.phone_confirmed_at else None,
        "password_sms_at": onb.password_sms_at.isoformat() if onb.password_sms_at else None,
        "email_sent_at": onb.email_sent_at.isoformat() if onb.email_sent_at else None,
        "email_confirmed_at": onb.email_confirmed_at.isoformat() if onb.email_confirmed_at else None,
        "completed_at": onb.completed_at.isoformat() if onb.completed_at else None,
        "notes": onb.notes,
        "created": onb.created.isoformat() if onb.created else None,
    }


def options(admin, data=None, request=None):
    entity = _entity_of(admin, data)
    roles = Roles.objects.filter(entity=entity).exclude(value__endswith="SuperAdmin").order_by("title")
    iso = entity_iso(entity)
    countries = [{"iso": i, "title": t, "dial": d} for i, t, d in COUNTRIES]
    if iso not in DIAL:
        c = entity.country
        dial = re.sub(r"\D", "", str(getattr(c, "country_code", "") or ""))
        if dial:
            countries.insert(0, {"iso": iso, "title": c.title, "dial": dial})
    onboardings = StaffOnboarding.objects.filter(entity=entity).exclude(status=StaffOnboarding.Status.CANCELLED)[:50]
    platform = is_platform(admin)
    if not platform:
        # Business admins add Kenyans only (+254, national ID with IPRS) for now.
        countries = [c for c in countries if c["dial"] == KENYA_DIAL]
    from billing.services import service_cost

    return {
        "platform_admin": platform,
        "international": platform,
        "iprs_cost": str(service_cost(entity, "IPRS_CHECK")) if iprs.iprs_on() else "0",
        # False: the names are typed from the ID, and the number is compared with its photo.
        "iprs_on": iprs.iprs_on(),
        "entity": {
            "id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type,
            "kenyan": is_kenyan(entity), "transport": is_transport(entity), "bookings": is_bookings(entity), "iso": iso,
            "verified": str(entity.is_verified).lower() == "true",
        },
        "categories": categories_for(entity, admin),
        "roles": [{"id": str(r.id), "title": r.title, "value": r.value} for r in roles],
        "designations": [{"id": str(d.id), "title": d.title} for d in Designations.objects.filter(entity=entity).order_by("title")],
        "departments": [{"id": str(d.id), "title": d.title} for d in Departments.objects.filter(entity=entity)] if hasattr(Departments, "entity") else [],
        "branches": [{"id": str(b.id), "title": getattr(b, "title", None) or str(b)} for b in EntityBranches.objects.filter(entity=entity)],
        "countries": countries,
        "default_dial": KENYA_DIAL,
        "jobs": STAFF_JOBS,
        "member_jobs": MEMBER_JOBS,
        "tenures": TENURES,
        "onboardings": [onboarding_out(o, request) for o in onboardings],
        "rider": _rider_options(entity, platform),
    }


def _rider_options(entity, platform):
    """What the bodaboda part of the form needs. problem: why this business can't add riders."""
    if not is_transport(entity):
        return None
    from employees.id_photos import enabled
    from saccos.activities import rider_problem
    from transport.utils.rider_bikes import bike_out, free_bikes

    problem = rider_problem(entity)
    return {
        "problem": problem,
        "passports": platform,
        "reads_id_photo": enabled(),
        "motorcycles": [] if problem else [bike_out(v) for v in free_bikes(entity)[:200]],
    }


# ---------------------------------------------------------------- 1. the ID

def _existing_by_id(id_number):
    return Users.objects.filter(identifier_number=id_number).order_by("-iprs_verified", "-created_at").first()


def check_id(admin, data, request=None):
    """Kenya: look the national ID up in IPRS and start an onboarding with the record."""
    entity = _entity_of(admin, data)
    if not iprs.iprs_on():
        raise ExpressError("ID numbers aren't looked up for now: type the names from the ID. Update the app if it doesn't ask for them.")
    if not is_kenyan(entity):
        raise ExpressError("IPRS checks are for Kenyan businesses; type the names from the ID instead")
    from billing.services import charge_service, service_problem

    id_number = _s(data, "id_number").replace(" ", "")
    if not id_number.isdigit() or not 6 <= len(id_number) <= 10:
        raise ExpressError("Enter the national ID number (digits only)")
    category = _s(data, "category") or (categories_for(entity, admin) or [{"value": ""}])[0]["value"]
    problem = _category_problem(entity, admin, category)
    if problem:
        raise ExpressError(problem)

    existing = _existing_by_id(id_number)
    if existing:
        reason = _already_placed(entity, existing, category)
        if reason:
            raise ExpressError(reason)

    onb = StaffOnboarding.objects.filter(entity=entity, identifier_number=id_number, status__in=OPEN, iprs_checked=True).first()
    if onb:
        onb.category = category
        onb.save(update_fields=["category", "updated"])
        return onboarding_out(onb, request) | {"existing": _existing_out(existing), "reused": True}

    if existing and iprs.is_verified(existing):
        # Already identified on WaziPOS: no paid lookup needed.
        rec = {
            "id_number": id_number, "first_name": existing.first_name, "middle_name": existing.middle_name or "",
            "last_name": existing.last_name, "gender": existing.gender or "",
            "dob": existing.date_of_birth.isoformat() if existing.date_of_birth else "", "source": "WAZIPOS",
        }
    else:
        # The same ID looked up recently (a cancelled / restarted onboarding): reuse, don't pay twice.
        recent = (
            StaffOnboarding.objects.filter(identifier_number=id_number, iprs_checked=True, iprs__source="IPRS",
                                           created__gte=timezone.now() - IPRS_REUSE)
            .order_by("-created").first()
        )
        rec = dict(recent.iprs, source="IPRS_RECENT") if recent else None
    if rec is None:
        today = timezone.localdate()
        checks = StaffOnboarding.objects.filter(entity=entity, iprs__source="IPRS", created__date=today).count()
        if checks >= IPRS_CHECKS_PER_DAY:
            raise ExpressError(f"Your business has made {IPRS_CHECKS_PER_DAY} ID checks today. Try again tomorrow.")
        # Each lookup costs the business (KES 50 in tokens): check it can pay first.
        problem = service_problem(entity, "IPRS_CHECK")
        if problem:
            raise ExpressError(problem)
        rec, problem = iprs.lookup(id_number)
        if problem:
            if "reached" not in problem:
                # IPRS answered (no record): the lookup was still paid for.
                charge_service(entity, "IPRS_CHECK", f"{entity.id}:{id_number}:{timezone.now().isoformat()}",
                               note=f"ID check {id_number} (no record) by {admin.first_name}")
            raise ExpressError(problem)
        rec = dict(rec, source="IPRS")

    onb = StaffOnboarding.objects.create(
        entity=entity, owner=admin, category=category, country_code="KE",
        identifier_type="NationalId", identifier_number=id_number, iprs=rec, iprs_checked=True,
        first_name=_title(rec.get("first_name")), middle_name=_title(rec.get("middle_name")),
        last_name=_title(rec.get("last_name")), gender=iprs._gender(rec.get("gender")),
        date_of_birth=iprs._dob(rec.get("dob")), dial_code=KENYA_DIAL,
    )
    if rec.get("source") == "IPRS":
        charge_service(entity, "IPRS_CHECK", str(onb.id), note=f"ID check {id_number} by {admin.first_name}")
    return onboarding_out(onb, request) | {"existing": _existing_out(existing)}


def _existing_out(user):
    if not user:
        return None
    return {
        "id": str(user.id),
        "names": " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x),
        "phone": _mask_phone(user.phone),
        "email": _mask_email(user.email),
        "iprs_verified": iprs.is_verified(user),
    }


# ---------------------------------------------------------------- 2. details + photos -> code

def _placement(entity, category, data, has_logbook=False):
    """Validate the placement for the category. Returns the dict stored on the onboarding."""
    raw = data.get("placement") or {}
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "{}")
        except ValueError:
            raw = {}
    errors = []
    role_ids = [str(r) for r in (raw.get("roles") or []) if r]
    roles = list(Roles.objects.filter(entity=entity, id__in=role_ids).exclude(value__endswith="SuperAdmin"))
    if len(roles) != len(set(role_ids)):
        errors.append("One of the roles isn't one of your business's roles")
    out = {"roles": [str(r.id) for r in roles], "role_titles": [r.title for r in roles]}

    hire = _s(raw, "hire_date") or timezone.localdate().isoformat()
    try:
        hire_d = date.fromisoformat(hire)
    except ValueError:
        errors.append("The start date isn't a valid date")
        hire_d = timezone.localdate()
    out["hire_date"] = hire_d.isoformat()

    if category in ("EMPLOYEE", "TRANSPORT_STAFF"):
        if not roles:
            errors.append("Pick at least one role (what they may do in WaziPOS)")
        designation = _s(raw, "designation")
        if designation and not Designations.objects.filter(id=designation, entity=entity).exists():
            errors.append("Pick one of your designations")
        branch = _s(raw, "branch")
        if branch and not EntityBranches.objects.filter(id=branch, entity=entity).exists():
            errors.append("Pick one of your branches")
        out.update(designation=designation or None, branch=branch or None, can_deliver=_bool(raw.get("can_deliver")))
        if is_bookings(entity) and _bool(raw.get("bookable")):
            # Barbershops, salons, garages, car washes: they take bookings (stylist / mechanic / washer).
            try:
                pct = float(_s(raw, "commission_pct") or 0)
            except ValueError:
                pct = -1
            if not 0 <= pct <= 100:
                errors.append("Commission is a percentage from 0 to 100")
            out.update(bookable=True, commission_pct=str(max(0, min(pct, 100))))

    if category in ("TRANSPORT_STAFF", "BODABODA", "MEMBER"):
        job = {"BODABODA": "BODABODA"}.get(category) or _s(raw, "personnel_type").upper()
        allowed = STAFF_JOBS if category == "TRANSPORT_STAFF" else (MEMBER_JOBS if category == "MEMBER" else ["BODABODA"])
        if job not in allowed:
            errors.append("Pick the job" if category == "TRANSPORT_STAFF" else "Pick member or investor")
        tenure = (_s(raw, "tenure") or ("PERMANENT" if category == "TRANSPORT_STAFF" else "CONTRACTUAL")).upper()
        if tenure not in TENURES:
            errors.append("Pick the terms")
        retire = _s(raw, "retire_date")
        try:
            retire_d = date.fromisoformat(retire) if retire else hire_d.replace(year=hire_d.year + (5 if category == "TRANSPORT_STAFF" else 1))
        except ValueError:
            errors.append("The end date isn't a valid date")
            retire_d = hire_d + timedelta(days=365)
        if retire_d <= hire_d:
            errors.append("The end date must be after the start date")
        out.update(personnel_type=job, tenure=tenure, retire_date=retire_d.isoformat())
    if category == "BODABODA":
        from transport.utils.rider_bikes import check as check_motorcycle

        bike_errors, out["motorcycle"] = check_motorcycle(entity, raw.get("motorcycle"), has_logbook)
        errors += bike_errors
    if errors:
        raise ExpressError("Check the placement", errors)
    return out


def submit_details(admin, data, files, request=None):
    entity = _entity_of(admin, data)
    files = files or {}
    kenyan = is_kenyan(entity)
    id_type = _s(data, "identifier_type") or "NationalId"
    from authentication.utils.iprs import NATIONAL_ID_ONLY, accepted_id_types

    platform = is_platform(admin)
    rider = _s(data, "category") == "BODABODA"
    # Passports are off for now, except a rider registered by a WaziPOS admin (Omaria, 2026-12-31).
    if id_type not in accepted_id_types() and not (id_type == "Passport" and rider and platform):
        raise ExpressError(NATIONAL_ID_ONLY if id_type == "Passport" else "The ID must be a national ID")
    if not platform and (id_type != "NationalId" or not kenyan):
        raise ExpressError("Only WaziPOS admins can add people with a passport or from outside Kenya for now")

    onb = None
    if _s(data, "onboarding"):
        onb = _onboarding(admin, entity, data)
        if onb.status not in OPEN:
            raise ExpressError("This onboarding is past this step")
    elif kenyan and id_type == "NationalId" and iprs.iprs_on():
        raise ExpressError("Check the national ID with IPRS first")

    errors = []
    if onb and onb.iprs_checked:
        if not _bool(data.get("confirm_match")):
            errors.append("Confirm that the IPRS details match the ID card in your hand")
    else:
        # Passports (and IDs outside Kenya): names typed from the document, checked by eye.
        number = _s(data, "identifier_number").replace(" ", "").upper()
        if not number:
            errors.append("Enter the ID / passport number")
        elif kenyan and id_type == "NationalId" and not (number.isdigit() and 6 <= len(number) <= 10):
            errors.append("Enter the national ID number (digits only)")
        first, last = _title(_s(data, "first_name")), _title(_s(data, "last_name"))
        if not first or not last:
            errors.append("Enter the first and last name exactly as on the ID")
        gender = _s(data, "gender") or None
        if gender and gender not in ("Female", "Male", "Other"):
            errors.append("Pick a valid gender")
        dob = None
        if _s(data, "date_of_birth"):
            try:
                dob = date.fromisoformat(_s(data, "date_of_birth"))
            except ValueError:
                errors.append("The date of birth isn't a valid date")
        if rider and not (gender and dob):
            errors.append("Enter their gender and date of birth: their wallet is opened with them")
        if not _bool(data.get("confirm_match")):
            errors.append("Confirm the names match the ID exactly")
        if errors:
            raise ExpressError("Check the details", errors)
        if onb is None:
            onb = StaffOnboarding(entity=entity, owner=admin)
        onb.identifier_type, onb.identifier_number = id_type, number
        onb.country_code = entity_iso(entity)
        onb.iprs_checked = False
        onb.first_name, onb.middle_name, onb.last_name = first, _title(_s(data, "middle_name")), last
        onb.gender, onb.date_of_birth = gender, dob

    category = _s(data, "category") or onb.category or (categories_for(entity, admin) or [{"value": ""}])[0]["value"]
    problem = _category_problem(entity, admin, category)
    if problem:
        errors.append(problem)

    dial = re.sub(r"\D", "", _s(data, "dial_code") or KENYA_DIAL)
    if dial != KENYA_DIAL and not platform:
        errors.append("Only WaziPOS admins can add people with a phone number outside Kenya (+254) for now")
    elif dial != KENYA_DIAL and category == "BODABODA":
        errors.append("A rider needs a Kenyan phone number (+254): their wallet is opened on it")
    phone = intl_phone(dial, _s(data, "phone"))
    if not phone:
        errors.append("Enter a valid phone number for the country picked" + (" (e.g. 0712 345 678)" if dial == "254" else ""))
    email = _s(data, "email").lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", email) or email.endswith(PLACEHOLDER_EMAIL_DOMAIN):
        errors.append("Enter the person's email address")

    front_name, back_name = (
        ("passport photo page", "passport page with the entry stamp or permit") if id_type == "Passport" else ("front of the ID", "back of the ID")
    )
    try:
        front = _check_photo(files.get("id_front"), f"photo of the {front_name}")
        back = _check_photo(files.get("id_back"), f"photo of the {back_name}")
        face = _check_photo(files.get("photo"), "photo of the person")
    except ExpressError as e:
        errors.append(e.message)
        front = back = face = None
    if not front and not onb.id_front:
        errors.append(f"Take a photo of the {front_name}")
    if not back and not onb.id_back:
        errors.append(f"Take a photo of the {back_name}")
    if not face and not onb.photo:
        errors.append("Take a photo of the person")
    if errors:
        raise ExpressError("Check the details", errors)

    # A rider's new motorcycle comes with its logbook (transport/utils/logbooks.py).
    logbook = files.get("logbook") if category == "BODABODA" else None
    if logbook is not None:
        from transport.utils.logbooks import file_error

        problem = file_error(logbook)
        if problem:
            raise ExpressError("Check the logbook", [problem])
    placement = _placement(entity, category, data, bool(logbook or onb.logbook))

    # Who is this on WaziPOS already? By ID, then by phone / email.
    by_id = _existing_by_id(onb.identifier_number) if onb.identifier_number else None
    by_phone = Users.objects.filter(phone__in=_variants(phone)).first()
    by_email = Users.objects.filter(email__iexact=email).first()
    person = by_id
    for other, what in ((by_phone, "phone number"), (by_email, "email")):
        if not other:
            continue
        if person is None:
            # Same person if that account has no ID yet, or the same ID.
            if other.identifier_number and str(other.identifier_number) != onb.identifier_number and iprs.is_verified(other):
                raise ExpressError(f"This {what} belongs to another WaziPOS account with a different ID")
            person = other
        elif other.pk != person.pk:
            raise ExpressError(f"This {what} belongs to a different WaziPOS account")
    if person:
        if iprs.is_verified(person) and onb.identifier_number and str(person.identifier_number) != onb.identifier_number:
            raise ExpressError("This person is already verified on WaziPOS with a different ID")
        if has_real_email(person) and person.email.lower() != email:
            raise ExpressError(f"This person's WaziPOS email is {_mask_email(person.email)}; use that address")
        reason = _already_placed(entity, person, category)
        if reason:
            raise ExpressError(reason)
        if Users.objects.filter(identifier_number=onb.identifier_number, iprs_verified="true").exclude(pk=person.pk).exists():
            raise ExpressError("This ID number is already verified on another WaziPOS account")
    elif Users.objects.filter(identifier_number=onb.identifier_number, iprs_verified="true").exists():
        raise ExpressError("This ID number is already verified on another WaziPOS account")

    if category == "BODABODA" or not iprs.iprs_on():
        _check_id_photo(onb, front, _bool(data.get("confirm_number")))
    onb.category = category
    onb.placement = placement
    onb.dial_code, onb.phone, onb.email = dial, phone, email
    onb.user = person
    onb.existing_user = bool(person)
    if front:
        onb.id_front = front
    if back:
        onb.id_back = back
    if face:
        onb.photo = face
    if logbook:
        onb.logbook = logbook
    onb.status = StaffOnboarding.Status.PHONE_PENDING
    onb.save()
    _send_code(onb)
    return onboarding_out(onb, request) | {"existing": _existing_out(person)}


def _check_id_photo(onb, front, by_eye):
    """Compare the number on the photo with the typed one; a difference needs the admin's own check."""
    from employees.id_photos import MISMATCH, compare

    last = onb.id_check or {}
    if front is None and last.get("typed") == onb.identifier_number:
        result = dict(last)  # the same photo and number as before
        by_eye = by_eye or bool(last.get("by_eye"))
    else:
        result = compare(front or onb.id_front, onb.identifier_number) | {"typed": onb.identifier_number}
    if result["status"] == MISMATCH and not by_eye:
        raise ExpressError(NUMBER_DIFFERS, [
            f"The number on the photo looks like {result['read']}, but {onb.identifier_number} was typed. "
            "Take the photo again, correct the number, or confirm that you checked it yourself."
        ])
    onb.id_check = result | {"by_eye": result["status"] != "MATCH" and by_eye}


NUMBER_DIFFERS = "Document number differs"


def read_id_photo(admin, data, files, request=None):
    """While the form is open: what the photo's number says against the typed one. Saves nothing."""
    from core.rate_limits import hit
    from employees.id_photos import compare

    entity = _entity_of(admin, data)
    problem = _category_problem(entity, admin, "BODABODA")
    if problem:
        raise ExpressError(problem)
    number = _s(data, "identifier_number").replace(" ", "")
    front = _check_photo((files or {}).get("id_front"), "photo")
    if not number or front is None:
        raise ExpressError("Type the number and take the photo first")
    refused = hit("express-id-photo", str(admin.pk), [(3600, 60)])
    if refused:
        raise ExpressError(refused)
    return compare(front, number)


def _send_code(onb):
    if onb.codes_sent >= MAX_CODES:
        raise ExpressError("Too many codes were sent for this person; cancel and start again later")
    code = f"{secrets.randbelow(10**6):06d}"
    onb.code_hash = make_password(code)
    onb.code_sent_at = timezone.now()
    onb.code_expires_at = onb.code_sent_at + CODE_TTL
    onb.code_attempts = 0
    onb.codes_sent += 1
    name = onb.first_name or "Hello"
    message = (
        f"WaziPOS: {name}, {onb.entity.title} is registering you. Your code is {code}. "
        f"Read it to the person registering you (valid {int(CODE_TTL.total_seconds() // 60)} min). "
        "It also allows WaziPOS vendors and their staff to SMS and call this number. "
        "Ignore this if you did not agree to be registered."
    )
    errors = _sms(onb.phone, message)
    onb.sms_error = "; ".join(errors)[:255] if errors else None
    onb.save(update_fields=["code_hash", "code_sent_at", "code_expires_at", "code_attempts", "codes_sent", "sms_error", "updated"])
    if errors:
        raise ExpressError(f"The code could not be sent: {errors[0]}")


def resend_code(admin, data, request=None):
    entity = _entity_of(admin, data)
    onb = _onboarding(admin, entity, data)
    if onb.status != StaffOnboarding.Status.PHONE_PENDING:
        raise ExpressError("No code is waiting for this person")
    _send_code(onb)
    return onboarding_out(onb, request)


# ---------------------------------------------------------------- 3. the code -> user + placement

def confirm_code(admin, data, request=None):
    entity = _entity_of(admin, data)
    onb = _onboarding(admin, entity, data)
    if onb.status != StaffOnboarding.Status.PHONE_PENDING:
        raise ExpressError("No code is waiting for this person")
    if onb.code_expires_at and onb.code_expires_at < timezone.now():
        raise ExpressError("That code has expired; send a new one")
    if onb.code_attempts >= MAX_CODE_ATTEMPTS:
        raise ExpressError("Too many wrong codes; send a new one")
    if not onb.code_hash or not check_password(_s(data, "code"), onb.code_hash):
        onb.code_attempts += 1
        onb.save(update_fields=["code_attempts", "updated"])
        left = MAX_CODE_ATTEMPTS - onb.code_attempts
        raise ExpressError(f"That code is wrong ({left} attempt{'s' if left != 1 else ''} left)")

    password = None
    with transaction.atomic():
        onb = StaffOnboarding.objects.select_for_update().get(pk=onb.pk)
        if onb.status != StaffOnboarding.Status.PHONE_PENDING:
            raise ExpressError("This person was already confirmed")
        now = timezone.now()
        user, password = _make_user(onb, admin, now)
        _record_consent(user, onb, admin, now)
        _keep_photos(user, onb)
        bike_note = _place(onb, user, admin)
        onb.user = user
        onb.code_hash = None
        onb.phone_confirmed_at = now
        onb.status = StaffOnboarding.Status.EMAIL_PENDING
        onb.save()

    # Outside the transaction: messages.
    notes = [bike_note] if bike_note else []
    if onb.category == "BODABODA":
        _photo_for_rides(onb, user)
    if password:
        errs = _sms(onb.phone, (
            f"WaziPOS: welcome {onb.first_name}! You have been added to {entity.title}. "
            f"Sign in with {onb.phone if onb.phone.startswith('254') else '+' + onb.phone} or {onb.email} "
            f"and password {password} . Confirm your email from the link we sent to get your final password."
        ))
        if errs:
            notes.append(f"The password SMS failed: {errs[0]}")
        else:
            onb.password_sms_at = timezone.now()
    else:
        _sms(onb.phone, f"WaziPOS: {onb.first_name}, you have been added to {entity.title}. Sign in with your usual WaziPOS password.")

    if str(user.is_email_verified).lower() == "true":
        _complete(onb)  # existing user with a confirmed email: nothing more to wait for
    else:
        errs, sent = request_email_verification(user)
        if sent:
            onb.email_sent_at = timezone.now()
        elif errs:
            notes.append(f"The verification email failed: {errs[0]}")
    onb.notes = "; ".join(notes) or None
    onb.save()
    return onboarding_out(onb, request)


def _make_user(onb, admin, now):
    """Create the user (names from IPRS / the ID) or update the existing one. Returns (user, password|None)."""
    from authentication.models import Countries as _C

    country = _C.objects.filter(iso_code_two__iexact=onb.country_code).first() or getattr(onb.entity, "country", None)
    user = onb.user
    password = None
    if user is None:
        # Created only now, once the phone is proven. A user can't have been made meanwhile with
        # this phone / email / verified ID.
        if Users.objects.filter(phone__in=_variants(onb.phone)).exists() or Users.objects.filter(email__iexact=onb.email).exists():
            raise ExpressError("This phone or email was registered on WaziPOS meanwhile; start again")
        client_role = Roles.objects.filter(value="Client").first()
        user = Users(email=onb.email, registration_method="Admin", owner=admin, accepted_terms="false")
        user.entity = onb.entity
        password = _password()
        user.set_password(password)
        new = True
    else:
        user = Users.objects.select_for_update().get(pk=user.pk)
        new = False
        client_role = None

    if onb.iprs_checked or new:
        # IPRS names (or, for passports, the names on the document) are the official ones.
        user.first_name = onb.first_name or user.first_name
        user.middle_name = onb.middle_name or None
        user.last_name = onb.last_name or user.last_name
        if onb.gender:
            user.gender = onb.gender
        if onb.date_of_birth and not user.date_of_birth:
            user.date_of_birth = onb.date_of_birth
        user.identifier_type = onb.identifier_type
        user.identifier_number = onb.identifier_number
    if onb.iprs_checked:
        user.iprs_verified = "true"
        user.iprs_verified_at = user.iprs_verified_at or now
    if not has_real_email(user):
        user.email = onb.email
        user.is_email_verified = "false"
        user.email_verified_at = None
    user.phone = onb.phone
    user.phone_otp_verified = "true"
    user.phone_verified_at = now
    if not user.country_id and country:
        user.country = country
    if onb.category in ("EMPLOYEE", "TRANSPORT_STAFF") or new:
        user.entity = onb.entity
    user.save()
    if client_role:
        user.roles.add(client_role)
    return user, password


def _record_consent(user, onb, admin, now):
    # The person read the code to the admin: phone proven, consent to SMS / calls given.
    ContactConsent.objects.filter(user=user, status=ContactConsent.Status.PENDING).update(status=ContactConsent.Status.REVOKED)
    ContactConsent.objects.create(
        user=user, phone=onb.phone, code_hash=make_password(secrets.token_hex(8)), status=ContactConsent.Status.CONFIRMED,
        expires_at=now, requested_by=admin, confirmed_at=now, confirmed_by=admin, confirmed_via="STAFF",
        sms_sent_at=onb.code_sent_at,
    )


def _keep_photos(user, onb):
    for side, f in (("FRONT", onb.id_front), ("BACK", onb.id_back)):
        if f:
            extra = {}
            check = onb.id_check or {}
            if side == "FRONT" and check.get("status") and not iprs.iprs_on():
                # What the photo said (id_photos.py), kept with it. OFF: compared later (id_documents.py).
                extra["number_check"] = "BY_EYE" if check.get("by_eye") else "PENDING" if check["status"] == "OFF" else check["status"]
                extra["number_read"] = check.get("read")
            doc = UserDocuments.objects.create(owner=user, document=f.name, document_type=onb.identifier_type,
                                               document_number=onb.identifier_number, side=side, **extra)
            user.documents.add(doc)
    if onb.photo:
        img = UserImages.objects.create(owner=user, image=onb.photo.name)
        user.images.add(img)


def _photo_for_rides(onb, user):
    """The face photo also starts their boda ride profile (rides app), so they needn't take it again."""
    from django.core.files.base import ContentFile

    try:
        from rides.services.riders import rider_of, save_papers

        with transaction.atomic():
            rider = rider_of(user)
            if onb.photo and not (rider and rider.photo):
                with onb.photo.open("rb") as f:
                    copy = ContentFile(f.read(), name=onb.photo.name.rsplit("/", 1)[-1])
                save_papers(user, {}, {"photo": copy})
    except Exception as e:  # noqa: BLE001 - only a head start; they can add it on the ride desk
        log.info("Ride profile photo not copied for %s: %s", user.pk, e)


def _place(onb, user, admin):
    """Put the person where they belong. Returns a note for the admin (the motorcycle), or None."""
    from transport.models import SaccoPersonnel

    p = onb.placement or {}
    entity = onb.entity
    reason = _already_placed(entity, user, onb.category)
    if reason:
        raise ExpressError(reason)
    if onb.category == "BODABODA":
        from saccos.activities import rider_problem

        problem = rider_problem(entity)
        if problem:
            raise ExpressError(problem)
    if onb.category in ("NETWORK_AGENT", "FIELD_ASSISTANT"):
        from network.services import NetworkError, express_place

        try:
            express_place(onb, user, admin)
        except NetworkError as e:
            raise ExpressError(e.message, e.errors)
        return None
    roles = list(Roles.objects.filter(entity=entity, id__in=p.get("roles") or []).exclude(value__endswith="SuperAdmin"))
    hire = date.fromisoformat(p.get("hire_date")) if p.get("hire_date") else timezone.localdate()

    if onb.category in ("EMPLOYEE", "TRANSPORT_STAFF"):
        emp = Employees.objects.create(
            entity=entity, owner=admin, user=user, hire_date=hire, designation_id=p.get("designation") or None,
            can_deliver=bool(p.get("can_deliver")), current_branch_id=p.get("branch") or None, is_active="true",
        )
        if p.get("branch"):
            emp.assigned_branches.add(p["branch"])
        onb.employee = emp
        if p.get("bookable") and is_bookings(entity):
            from decimal import Decimal

            from salons.models import SalonStylist

            if not SalonStylist.objects.filter(entity=entity, user=user).exists():
                SalonStylist.objects.create(
                    entity=entity, owner=admin, user=user, name=f"{user.first_name} {user.last_name}".strip()[:120],
                    phone=user.phone, commission_pct=Decimal(str(p.get("commission_pct") or 0)),
                )
    if onb.category in ("TRANSPORT_STAFF", "BODABODA", "MEMBER"):
        person = SaccoPersonnel.objects.create(
            entity=entity, owner=admin, user=user, personnel_type=p.get("personnel_type"), tenure=p.get("tenure"),
            hire_date=hire, retire_date=date.fromisoformat(p["retire_date"]), is_active="true",
        )
        if roles:
            person.roles.add(*roles)
        onb.personnel_id = person.id
    if roles:
        user.roles.add(*roles)
    if onb.category == "BODABODA":
        from transport.utils.rider_bikes import give

        return give(entity, person, p.get("motorcycle"), admin, onb.logbook or None)
    return None


# ---------------------------------------------------------------- 4. the email link -> new password

def _complete(onb):
    onb.status = StaffOnboarding.Status.COMPLETE
    onb.completed_at = timezone.now()
    onb.email_confirmed_at = onb.email_confirmed_at or onb.completed_at


def on_email_confirmed(user):
    """
    Called when the person opens the emailed link. For a person added by express onboarding:
    a NEW password to the phone and the email, and the onboarding is complete.
    Returns True when a new password was sent.
    """
    onb = StaffOnboarding.objects.filter(user=user, status=StaffOnboarding.Status.EMAIL_PENDING).order_by("-created").first()
    if not onb:
        return False
    onb.email_confirmed_at = timezone.now()
    sent = False
    if not onb.existing_user:
        password = _password()
        user.set_password(password)
        user.save(update_fields=["password"])
        sign_in = onb.phone if onb.phone.startswith("254") else "+" + onb.phone
        errs = _sms(onb.phone, (
            f"WaziPOS: {onb.first_name}, your email is confirmed. Your new password is {password} . "
            "The earlier one no longer works. Keep it private."
        ))
        name = onb.first_name or "there"
        body = (
            f"Hello {name},\n\nYour email is confirmed and your WaziPOS account at {onb.entity.title} is ready.\n\n"
            f"Sign in with: {user.email} (or {sign_in})\nPassword: {password}\n\n"
            "The password we sent earlier by SMS no longer works. Keep this one private; you can change it from your profile."
        )
        try:
            from core.email_layout import branded_html, details, paragraph

            html = branded_html(
                "Your WaziPOS account is ready",
                paragraph(f"Hello {name},")
                + paragraph(f"Your email is confirmed and your WaziPOS account at {onb.entity.title} is ready.")
                + details([("Sign in with", f"{user.email} (or {sign_in})"), ("Password", password)])
                + paragraph("The password we sent earlier by SMS no longer works. Keep this one private; you can change it from your profile."),
            )
            send_email(to=user.email, subject="Your WaziPOS password", body=body, html_body=html)
        except Exception as e:  # noqa: BLE001 - the SMS still carries it
            log.warning("Express onboarding password email failed for %s: %s", user.pk, e)
        sent = True
        if errs:
            log.warning("Express onboarding password SMS failed for %s: %s", user.pk, errs)
    _complete(onb)
    onb.save()
    return sent


def resend_email(admin, data, request=None):
    entity = _entity_of(admin, data)
    onb = _onboarding(admin, entity, data)
    if onb.status != StaffOnboarding.Status.EMAIL_PENDING or not onb.user:
        raise ExpressError("This person isn't waiting for the email link")
    errs, sent = request_email_verification(onb.user)
    if not sent:
        raise ExpressError(errs[0] if errs else "The email could not be sent")
    onb.email_sent_at = timezone.now()
    onb.save(update_fields=["email_sent_at", "updated"])
    return onboarding_out(onb, request)


def retry_wallet(admin, data, request=None):
    """The admin's "Try again" for a rider whose wallet JamboPay hasn't opened yet."""
    from core.rate_limits import hit
    from transport.utils.rider_wallets import open_now

    entity = _entity_of(admin, data)
    onb = _onboarding(admin, entity, data)
    if onb.category != "BODABODA" or not onb.phone_confirmed_at or not onb.user:
        raise ExpressError("This person has no rider wallet to open")
    refused = hit("rider-wallet-retry", str(onb.pk), [(3600, 10)])
    if refused:
        raise ExpressError(refused)
    open_now(onb.user)
    return onboarding_out(onb, request)


def cancel(admin, data, request=None):
    entity = _entity_of(admin, data)
    onb = _onboarding(admin, entity, data)
    if onb.status not in OPEN:
        raise ExpressError("This person is already added; manage them from Employees")
    onb.status = StaffOnboarding.Status.CANCELLED
    onb.code_hash = None
    onb.save(update_fields=["status", "code_hash", "updated"])
    return onboarding_out(onb, request)


def list_onboardings(admin, data, request=None):
    entity = _entity_of(admin, data)
    qs = StaffOnboarding.objects.filter(entity=entity)
    if _s(data, "status"):
        qs = qs.filter(status=_s(data, "status"))
    else:
        qs = qs.exclude(status=StaffOnboarding.Status.CANCELLED)
    return [onboarding_out(o, request) for o in qs[:200]]
