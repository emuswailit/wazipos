# events/services.py
#
# Events organisers (entity type "EventOrganizer"). Who may do what:
#   organisers  the owner, EventOrganizerSuperAdmin role holders, WaziPOS staff:
#               create / edit events, add / import / remove participants, retry stipends;
#   staff       any active employee of the organiser (EventStaff role in the token):
#               view events and participants;
#   attendants  check-in / check-out is done ONLY by the organiser's own active employees
#               (the owner is one from creation); WaziPOS staff and role-only admins can't.
#
# Check-in (the "universal" desk): type a national ID / passport number or a phone number.
# Found among the participants of the organiser's events running now (or of the chosen
# event) -> checked in, a coupon code is issued (QR image + SMS to the participant).
# Location: an event's venue can be pinned on the map (at creation or later, SetEventLocation).
# Pinned, check-in and check-out are refused unless the desk device's GPS puts it within the
# event's geofence (default 300 m); where it was is recorded on the participant.
# Check-out: scan (or type) the coupon -> the time is recorded, and when the event pays a
# stipend it is filed as a payout from the organiser's collection wallet (maker / checker
# consent, then the administrator's OTP: payments/utils/entity_wallets.py). If the wallet
# can't cover it, the participant waits (INSUFFICIENT_FUNDS) and the organisers are told;
# RetryStipends files the waiting ones once the wallet is topped up.

from core.access import is_entity_super_admin  # current business + its type; superusers act as its admin
from authentication.pii import sorted_by
import base64
import math
import io
import logging
import re
import secrets
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from events.models import Event, EventParticipant

log = logging.getLogger(__name__)

ENTITY_TYPE = "EventOrganizer"
MAX_IMPORT_ROWS = 5000
# Check-in opens this long before an event starts.
EARLY_CHECK_IN = timedelta(hours=3)
# Venue geofence: default radius, the radii allowed, and how much of the device's reported GPS
# accuracy is forgiven (indoors a phone may be off by tens of metres; a wild fix is not trusted).
DEFAULT_GEOFENCE_M = 300
GEOFENCE_RANGE = (50, 5000)
MAX_ACCURACY_CREDIT_M = 150


# ---------------------------------------------------------------- location

def _coord(raw, lo, hi):
    try:
        v = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return round(v, 6) if lo <= v <= hi and math.isfinite(v) else None


def _point(data, prefix=""):
    """{latitude, longitude, accuracy?} from a request -> (lat, lng, accuracy_m) or None."""
    d = data or {}
    lat = _coord(d.get(prefix + "latitude"), -90, 90)
    lng = _coord(d.get(prefix + "longitude"), -180, 180)
    if lat is None or lng is None or (lat == 0 and lng == 0):
        return None
    try:
        acc = max(float(d.get(prefix + "accuracy") or 0), 0)
    except (TypeError, ValueError):
        acc = 0
    return lat, lng, acc


def distance_m(lat1, lng1, lat2, lng2):
    """Great-circle distance in metres (haversine)."""
    r = 6371000.0
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dp, dl = p2 - p1, math.radians(float(lng2) - float(lng1))
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _has_pin(ev):
    return ev.latitude is not None and ev.longitude is not None


def _at_venue(ev, data, doing):
    """
    The desk device must be at the venue for check-in / check-out. Returns (lat, lng, distance_m)
    to record. Events without a pin: the device's location is recorded if sent, nothing enforced.
    """
    pt = _point(data)
    if not _has_pin(ev):
        return (pt[0], pt[1], None) if pt else (None, None, None)
    if pt is None:
        raise EventError(f"Turn on location on this device: {doing} must be done at the venue of {ev.title}.")
    lat, lng, acc = pt
    d = distance_m(ev.latitude, ev.longitude, lat, lng)
    if d - min(acc, MAX_ACCURACY_CREDIT_M) > ev.geofence_m:
        far = f"{d / 1000:.1f} km" if d >= 1000 else f"{int(d)} m"
        raise EventError(f"This device is {far} from the venue of {ev.title}. {doing.capitalize()} must be done "
                         f"within {ev.geofence_m} m of it{f' ({ev.venue})' if ev.venue else ''}.")
    return lat, lng, int(round(d))


def _set_pin(ev, data):
    """latitude / longitude (both, or clear_location) and geofence_m on an event."""
    if str(data.get("clear_location") or "").lower() in ("true", "1", "yes"):
        ev.latitude = ev.longitude = None
    elif data.get("latitude") not in (None, "") or data.get("longitude") not in (None, ""):
        pt = _point(data)
        if pt is None:
            raise EventError("Pick the venue on the map (latitude and longitude)")
        ev.latitude, ev.longitude = Decimal(str(pt[0])), Decimal(str(pt[1]))
    if data.get("geofence_m") not in (None, ""):
        try:
            g = int(float(data.get("geofence_m")))
        except (TypeError, ValueError):
            raise EventError("Enter the check-in radius in metres")
        lo, hi = GEOFENCE_RANGE
        if not lo <= g <= hi:
            raise EventError(f"The check-in radius must be between {lo} and {hi} metres")
        ev.geofence_m = g


class EventError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- who

def _is_organiser(user, entity):
    if user.is_staff or entity.owner_id == user.pk:
        return True
    return is_entity_super_admin(user, entity)


def _is_staff(user, entity):
    if _is_organiser(user, entity):
        return True
    from employees.models import Employees

    return Employees.objects.filter(entity=entity, user=user, is_active="true").exists()


def _is_attendant(user, entity):
    """Check-in / check-out desk: only the organiser's own active employees (the owner is one)."""
    from employees.models import Employees

    return Employees.objects.filter(entity=entity, user=user, is_active="true").exists()


def is_event_staff(user):
    """For the login token: an active employee of an events organiser (EventStaff role)."""
    from employees.models import Employees

    return Employees.objects.filter(user=user, is_active="true", entity__entity_type=ENTITY_TYPE).exists()


def _entity(user, data, organiser=False, attendant=False):
    entity = user.entity
    if user.is_staff and not attendant and (data or {}).get("entity"):
        from authentication.models import Entities

        entity = Entities.objects.filter(id=str(data.get("entity"))).first()
    if entity is None or entity.entity_type != ENTITY_TYPE:
        raise EventError("Sign in to an events organiser first")
    if organiser and not _is_organiser(user, entity):
        raise EventError("Only the organiser's admins can do this")
    if attendant and not _is_attendant(user, entity):
        raise EventError(f"Only {entity.title}'s employees can check participants in and out")
    if not organiser and not attendant and not _is_staff(user, entity):
        raise EventError("Only the organiser's staff can do this")
    return entity


def _event(entity, data):
    ev = Event.objects.filter(entity=entity, id=str((data or {}).get("event") or "") or None).first()
    if ev is None:
        raise EventError("Event not found")
    return ev


# ---------------------------------------------------------------- cleaning

GENDERS = {"m": "Male", "male": "Male", "f": "Female", "female": "Female", "o": "Other", "other": "Other"}


def _phone(raw):
    from core.utils import normalize_phone

    raw = str(raw or "").strip()
    if not raw:
        return None
    # Excel turns 0712… into 712… (a number): normalize_phone accepts both.
    if re.fullmatch(r"\d+\.0", raw):
        raw = raw[:-2]
    p = normalize_phone(raw)
    if not p:
        raise EventError(f"{raw} is not a valid Kenyan phone number")
    return p


def _id(raw):
    raw = str(raw or "").strip().replace(" ", "").upper()
    if re.fullmatch(r"\d+\.0", raw):
        raw = raw[:-2]
    return raw or None


def _name(raw, label, required=False):
    v = " ".join(str(raw or "").split()).title()
    if required and not v:
        raise EventError(f"Enter the {label}")
    return v[:100] or None


def _dt(raw, label):
    if isinstance(raw, datetime):
        dt = raw
    else:
        dt = parse_datetime(str(raw or "").strip().replace(" ", "T")) if raw else None
    if dt is None:
        raise EventError(f"Enter the {label} as YYYY-MM-DD HH:MM")
    return timezone.make_aware(dt) if timezone.is_naive(dt) else dt


def _money(raw):
    try:
        v = Decimal(str(raw or "0")).quantize(Decimal("1"))
    except (InvalidOperation, ValueError):
        raise EventError("Enter the stipend as a whole amount in KES")
    if v < 0:
        raise EventError("The stipend can't be negative")
    if 0 < v < 10:
        raise EventError("A stipend must be at least KES 10 (or 0 for none)")
    return v


def _clean_participant(row):
    """A participant's fields from a form or an import row. Raises EventError."""
    id_number = _id(row.get("id_number"))
    id_type = str(row.get("id_type") or "").strip()
    if id_number:
        if id_type.lower() in ("passport", "pp"):
            id_type = EventParticipant.IdType.PASSPORT
        elif id_type.lower() in ("", "nationalid", "national id", "id", "national_id"):
            id_type = EventParticipant.IdType.PASSPORT if not id_number.isdigit() else EventParticipant.IdType.NATIONAL_ID
        else:
            raise EventError("ID type must be National ID or Passport")
        if id_type == EventParticipant.IdType.NATIONAL_ID and not (id_number.isdigit() and 6 <= len(id_number) <= 10):
            raise EventError(f"{id_number} is not a valid national ID number")
    else:
        id_type = None
    gender = GENDERS.get(str(row.get("gender") or "").strip().lower())
    if str(row.get("gender") or "").strip() and not gender:
        raise EventError("Gender must be Male, Female or Other")
    email = str(row.get("email") or "").strip() or None
    return {
        "first_name": _name(row.get("first_name"), "first name", required=True),
        "middle_name": _name(row.get("middle_name"), "middle name"),
        "last_name": _name(row.get("last_name"), "last name", required=True),
        "gender": gender,
        "id_type": id_type,
        "id_number": id_number,
        "phone": _phone(row.get("phone")),
        "email": email[:254] if email else None,
    }


# ---------------------------------------------------------------- output

COUPON_RE = re.compile(r"EV-[A-Z0-9]{8}")


def masked_phone(phone):
    """2547XXXXXXXX -> 0712***678: enough for the desk to recognise the holder, not to call them."""
    digits = re.sub(r"\D", "", str(phone or ""))
    if not digits:
        return None
    local = "0" + digits[3:] if digits.startswith("254") and len(digits) == 12 else digits
    return local[:4] + "***" + local[-3:] if len(local) >= 8 else "***" + local[-2:]


def coupon_payload(p):
    """What the QR holds: the coupon code, then the participant's masked phone ("EV-XXXXXXXX|0712***678")."""
    if not p.coupon_code:
        return None
    m = masked_phone(p.phone)
    return f"{p.coupon_code}|{m}" if m else p.coupon_code


def _qr_data_uri(text):
    import qrcode

    img = qrcode.make(text, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _at(v):
    return v.isoformat() if v else None


def _status_of(ev, now=None):
    now = now or timezone.now()
    if not ev.is_active:
        return "CANCELLED"
    if now < ev.starts_at:
        return "UPCOMING"
    if now > ev.ends_at:
        return "ENDED"
    return "LIVE"


def event_json(ev, counts=None):
    c = counts or {}
    return {
        "id": str(ev.id), "title": ev.title, "description": ev.description, "venue": ev.venue,
        "starts_at": _at(ev.starts_at), "ends_at": _at(ev.ends_at), "stipend_amount": str(ev.stipend_amount),
        "is_active": ev.is_active, "status": _status_of(ev),
        "latitude": float(ev.latitude) if ev.latitude is not None else None,
        "longitude": float(ev.longitude) if ev.longitude is not None else None,
        "geofence_m": ev.geofence_m, "has_location": _has_pin(ev),
        "participants": c.get("participants", 0), "checked_in": c.get("checked_in", 0),
        "checked_out": c.get("checked_out", 0), "stipends_paid": c.get("stipends_paid", 0),
        "stipends_waiting": c.get("stipends_waiting", 0),
    }


def participant_json(p, with_qr=False):
    out = {
        "id": str(p.id), "event": str(p.event_id), "event_title": p.event.title,
        "first_name": p.first_name, "middle_name": p.middle_name, "last_name": p.last_name,
        "name": " ".join(x for x in (p.first_name, p.middle_name, p.last_name) if x),
        "gender": p.gender, "id_type": p.id_type, "id_number": p.id_number, "phone": p.phone, "email": p.email,
        "checked_in_at": _at(p.checked_in_at), "checked_out_at": _at(p.checked_out_at),
        "check_in_distance_m": p.check_in_distance_m, "check_out_distance_m": p.check_out_distance_m,
        "coupon_code": p.coupon_code, "coupon_qr": coupon_payload(p), "phone_masked": masked_phone(p.phone),
        "stipend_status": p.stipend_status,
        "stipend_label": p.get_stipend_status_display(), "stipend_note": p.stipend_note,
    }
    if with_qr and p.coupon_code:
        out["qr"] = _qr_data_uri(coupon_payload(p))
    return out


def _counts(events):
    ids = [e.id for e in events]
    waiting = [EventParticipant.Stipend.INSUFFICIENT_FUNDS, EventParticipant.Stipend.NO_WALLET, EventParticipant.Stipend.FAILED]
    rows = (
        EventParticipant.objects.filter(event_id__in=ids).values("event_id").annotate(
            participants=Count("id"),
            checked_in=Count("id", filter=Q(checked_in_at__isnull=False)),
            checked_out=Count("id", filter=Q(checked_out_at__isnull=False)),
            stipends_paid=Count("id", filter=Q(stipend_status=EventParticipant.Stipend.PAID)),
            stipends_waiting=Count("id", filter=Q(stipend_status__in=waiting)),
        )
    )
    return {r["event_id"]: r for r in rows}


# ---------------------------------------------------------------- events

def events(user, data):
    entity = _entity(user, data)
    qs = Event.objects.filter(entity=entity)
    when = str(data.get("when") or "").upper()
    now = timezone.now()
    if when == "UPCOMING":
        qs = qs.filter(ends_at__gte=now, is_active=True).order_by("starts_at")
    elif when == "PAST":
        qs = qs.filter(ends_at__lt=now)
    rows = list(qs[:200])
    counts = _counts(rows)
    return {
        "organiser": {"id": str(entity.id), "title": entity.title, "is_admin": _is_organiser(user, entity)},
        "events": [event_json(e, counts.get(e.id)) for e in rows],
    }


def save_event(user, data):
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data) if data.get("event") else Event(entity=entity, created_by=user)
    title = " ".join(str(data.get("title") or "").split())
    if not title:
        raise EventError("Enter the event title")
    starts_at, ends_at = _dt(data.get("starts_at"), "start date and time"), _dt(data.get("ends_at"), "end date and time")
    if ends_at <= starts_at:
        raise EventError("The event must end after it starts")
    ev.title = title[:200]
    ev.description = str(data.get("description") or "").strip() or None
    ev.venue = str(data.get("venue") or "").strip()[:200] or None
    ev.starts_at, ev.ends_at = starts_at, ends_at
    _set_pin(ev, data)
    if "stipend_amount" in data:
        ev.stipend_amount = _money(data.get("stipend_amount"))
    if "is_active" in data:
        ev.is_active = str(data.get("is_active")).lower() in ("true", "1", "yes")
    ev.save()
    return event_json(ev, _counts([ev]).get(ev.id))


def set_location(user, data):
    """SetEventLocation {event, latitude, longitude | clear_location, geofence_m?}: pin the venue later."""
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data)
    _set_pin(ev, data)
    ev.save(update_fields=["latitude", "longitude", "geofence_m", "updated"])
    return event_json(ev, _counts([ev]).get(ev.id))


def event_detail(user, data):
    entity = _entity(user, data)
    ev = _event(entity, data)
    _sync_stipends(ev)
    qs = EventParticipant.objects.filter(event=ev).select_related("event")
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(middle_name__icontains=q)
                       | Q(id_number__icontains=q) | Q(phone__icontains=q.lstrip("0+")))
    state = str(data.get("state") or "").upper()
    if state == "IN":
        qs = qs.filter(checked_in_at__isnull=False, checked_out_at__isnull=True)
    elif state == "OUT":
        qs = qs.filter(checked_out_at__isnull=False)
    elif state == "NOT_IN":
        qs = qs.filter(checked_in_at__isnull=True)
    elif state == "STIPEND_WAITING":
        qs = qs.filter(stipend_status__in=[EventParticipant.Stipend.INSUFFICIENT_FUNDS, EventParticipant.Stipend.NO_WALLET, EventParticipant.Stipend.FAILED])
    return {
        "event": event_json(ev, _counts([ev]).get(ev.id)),
        "is_admin": _is_organiser(user, entity),
        "wallet": _wallet_summary(entity, ev),
        # Names are encrypted (authentication/pii.py): sorted here, not in the database.
        "participants": [participant_json(p) for p in sorted_by(qs[:1000], "last_name", "first_name")],
    }


# ---------------------------------------------------------------- participants

def save_participant(user, data):
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data)
    p = EventParticipant.objects.filter(event=ev, id=str(data.get("participant") or "") or None).first() if data.get("participant") else EventParticipant(event=ev, added_by=user)
    if p is None:
        raise EventError("Participant not found")
    for k, v in _clean_participant(data).items():
        setattr(p, k, v)
    _check_unique(ev, p)
    p.save()
    return participant_json(p)


def _check_unique(ev, p):
    others = EventParticipant.objects.filter(event=ev).exclude(pk=p.pk)
    if p.id_number and others.filter(id_number=p.id_number).exists():
        raise EventError(f"{p.id_number} is already a participant of {ev.title}")
    if p.phone and others.filter(phone=p.phone).exists():
        raise EventError(f"{p.phone} is already a participant of {ev.title}")


def remove_participant(user, data):
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data)
    p = EventParticipant.objects.filter(event=ev, id=str(data.get("participant") or "") or None).first()
    if p is None:
        raise EventError("Participant not found")
    if p.checked_in_at:
        raise EventError("A participant who checked in can't be removed")
    p.delete()
    return {"removed": True}


# Column headings accepted in Excel / CSV uploads (case, spaces and punctuation ignored).
HEADINGS = {
    "first_name": {"firstname", "first", "fname", "givenname"},
    "middle_name": {"middlename", "middle", "othername", "othernames", "secondname"},
    "last_name": {"lastname", "last", "surname", "lname", "familyname"},
    "gender": {"gender", "sex"},
    "id_type": {"idtype", "documenttype", "identificationtype"},
    "id_number": {"idnumber", "id", "nationalid", "nationalidnumber", "idno", "passport", "passportnumber", "passportno", "identificationnumber"},
    "phone": {"phone", "phonenumber", "mobile", "mobilenumber", "telephone", "tel", "msisdn"},
    "email": {"email", "emailaddress"},
    "name": {"name", "fullname", "names"},
}


def _key(heading):
    return re.sub(r"[^a-z]", "", str(heading or "").lower())


def _map_row(raw):
    """{heading: value} from a sheet -> our field names. A single "Name" column is split."""
    out = {}
    for heading, value in (raw or {}).items():
        if not str(value if value is not None else "").strip():
            continue  # an empty column never hides a filled one (e.g. National ID vs Passport)
        k = _key(heading)
        for field, names in HEADINGS.items():
            if k in names and field not in out:
                out[field] = value
                if field == "id_number" and k.startswith("passport") and not out.get("id_type"):
                    out["id_type"] = "Passport"
                break
    full = str(out.pop("name", "") or "").split()
    if full and not out.get("first_name"):
        out["first_name"] = full[0]
        out["last_name"] = out.get("last_name") or (full[-1] if len(full) > 1 else "")
        if len(full) > 2:
            out["middle_name"] = out.get("middle_name") or " ".join(full[1:-1])
    return out


def import_participants(user, data):
    """
    ImportParticipants {event, rows: [{heading: value}, …]} — rows read from an Excel / CSV file
    in the app (first sheet, first row = headings). Existing participants (same ID number or
    phone) are updated; bad rows are skipped and reported with their row number.
    """
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data)
    rows = data.get("rows") or []
    if not isinstance(rows, list) or not rows:
        raise EventError("The file has no participants")
    if len(rows) > MAX_IMPORT_ROWS:
        raise EventError(f"Upload at most {MAX_IMPORT_ROWS:,} participants at a time")
    created = updated = 0
    problems = []
    for n, raw in enumerate(rows, start=2):  # row 1 holds the headings
        if not any(str(v or "").strip() for v in (raw or {}).values()):
            continue
        try:
            fields = _clean_participant(_map_row(raw))
        except EventError as e:
            problems.append({"row": n, "error": e.message})
            continue
        match = None
        if fields["id_number"]:
            match = EventParticipant.objects.filter(event=ev, id_number=fields["id_number"]).first()
        if match is None and fields["phone"]:
            match = EventParticipant.objects.filter(event=ev, phone=fields["phone"]).first()
        p = match or EventParticipant(event=ev, added_by=user)
        for k, v in fields.items():
            if v is not None or match is None:
                setattr(p, k, v)
        try:
            _check_unique(ev, p)
            with transaction.atomic():
                p.save()
        except (EventError, IntegrityError) as e:
            problems.append({"row": n, "error": getattr(e, "message", None) or "Duplicate ID number or phone"})
            continue
        if match:
            updated += 1
        else:
            created += 1
    return {"created": created, "updated": updated, "skipped": len(problems), "problems": problems[:200],
            "event": event_json(ev, _counts([ev]).get(ev.id))}


# ---------------------------------------------------------------- check-in / check-out

def _running(entity):
    now = timezone.now()
    return Event.objects.filter(entity=entity, is_active=True, starts_at__lte=now + EARLY_CHECK_IN, ends_at__gte=now)


def check_in(user, data):
    """
    CheckIn {query: ID / passport number or phone, event?, participant?}. Without `event`, the
    organiser's events running now are searched. Several matches -> {"choices": […]} to pick
    one (send `participant`). Checking in twice returns the same coupon.
    """
    entity = _entity(user, data, attendant=True)
    events_qs = Event.objects.filter(entity=entity, id=str(data.get("event"))) if data.get("event") else _running(entity)
    qs = EventParticipant.objects.filter(event__in=events_qs).select_related("event")
    if data.get("participant"):
        matches = list(qs.filter(id=str(data.get("participant"))))
    else:
        raw = str(data.get("query") or "").strip()
        if not raw:
            raise EventError("Enter the national ID, passport or phone number")
        cond = Q(id_number=_id(raw))
        try:
            phone = _phone(raw)
        except EventError:
            phone = None
        if phone:
            cond |= Q(phone=phone)
        matches = list(qs.filter(cond)[:10])
    if not matches:
        if not events_qs.exists():
            raise EventError("No event is running now. Pick the event to check in for.")
        raise EventError("No participant with that ID or phone number is registered for this event")
    if len(matches) > 1:
        return {"choices": [participant_json(p) for p in matches]}
    p = matches[0]
    ev = p.event
    if not ev.is_active:
        raise EventError(f"{ev.title} was cancelled")
    if timezone.now() > ev.ends_at:
        raise EventError(f"{ev.title} has ended")
    already = bool(p.checked_in_at)
    if not already:
        lat, lng, dist = _at_venue(ev, data, "check-in")
        p.coupon_code = _new_coupon()
        p.checked_in_at, p.checked_in_by = timezone.now(), user
        p.check_in_latitude, p.check_in_longitude, p.check_in_distance_m = lat, lng, dist
        p.save(update_fields=["coupon_code", "checked_in_at", "checked_in_by", "check_in_latitude",
                              "check_in_longitude", "check_in_distance_m", "updated"])
        _sms_coupon(p)
        from billing.signals import checked_in

        checked_in(p)  # tokens, once per person and event
    return {"participant": participant_json(p, with_qr=True), "already": already}


def _new_coupon():
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    while True:
        code = "EV-" + "".join(secrets.choice(alphabet) for _ in range(8))
        if not EventParticipant.objects.filter(coupon_code=code).exists():
            return code


def _sms_coupon(p):
    if not p.phone:
        return
    try:
        from core.utils import send_sms

        send_sms(p.phone, f"WaziPOS: {p.first_name}, you are checked in to {p.event.title}. "
                          f"Your coupon is {p.coupon_code}: show it when you leave to check out.")
    except Exception as e:  # noqa: BLE001 - the QR on screen still works
        log.warning("Event coupon SMS not sent: %s", e)


def check_out(user, data):
    """
    CheckOut {code}: the scanned QR (hand-held camera or built-in scanner) or the typed coupon
    code from the SMS. Fallback for someone without their coupon: their national ID, passport
    or phone, among those checked in to the organiser's running events. Records the time and
    files the stipend.
    """
    entity = _entity(user, data, attendant=True)
    raw = str(data.get("code") or "").strip()
    code = raw.upper().replace(" ", "")
    found = COUPON_RE.search(code)  # the QR also carries the masked phone: "EV-XXXXXXXX|0712***678"
    if found:
        code = found.group(0)
    if not code:
        raise EventError("Scan the participant's QR coupon, or enter the code, ID or phone")
    base = EventParticipant.objects.select_related("event", "event__entity").filter(event__entity=entity)
    candidates = [code] if code.startswith("EV-") else [code, "EV-" + code] if len(code) == 8 else [code]
    p = base.filter(coupon_code__in=candidates).first()
    if p is None and not code.startswith("EV-"):
        cond = Q(id_number=_id(raw))
        try:
            phone = _phone(raw)
        except EventError:
            phone = None
        if phone:
            cond |= Q(phone=phone)
        matches = list(base.filter(cond, event__in=_running(entity), checked_in_at__isnull=False)[:5])
        if len(matches) > 1:
            raise EventError("More than one checked-in participant matches: scan their QR coupon instead")
        p = matches[0] if matches else None
    if p is None:
        raise EventError("No checked-in participant has that coupon, ID or phone at this organiser's running events")
    if p.checked_out_at:
        return {"participant": participant_json(p), "already": True}
    lat, lng, dist = _at_venue(p.event, data, "check-out")
    p.checked_out_at, p.checked_out_by = timezone.now(), user
    p.check_out_latitude, p.check_out_longitude, p.check_out_distance_m = lat, lng, dist
    p.save(update_fields=["checked_out_at", "checked_out_by", "check_out_latitude", "check_out_longitude",
                          "check_out_distance_m", "updated"])
    _file_stipend(p, user)
    p.refresh_from_db()
    return {"participant": participant_json(p), "already": False}


# ---------------------------------------------------------------- stipends

def _wallet_summary(entity, ev):
    from payments.utils.entity_wallets import available_amount, collection_wallet

    w = collection_wallet(entity)
    if w is None:
        return {"open": False, "available": None}
    avail = available_amount(w)
    return {"open": True, "account_number": w.account_number,
            "available": str(avail) if avail is not None else None}


def _tell_organisers(ev, subject, lines, key):
    """Email + SMS the organiser's admins (they must act), at most once an hour per event and reason."""
    from django.core.cache import cache

    if not cache.add(f"wazipos:event-alert:{ev.pk}:{key}", 1, 3600):
        return
    try:
        from core.notify import notify_entity

        notify_entity(ev.entity, subject, lines, email=True, sms=True, push=True,
                      sms_text=f"{subject}. {lines[0]}", data={"type": "event_stipend", "event": str(ev.pk)})
    except Exception as e:  # noqa: BLE001
        log.warning("Event alert not sent: %s", e)


def _file_stipend(p, user=None):
    """File the participant's stipend as a wallet payout, or record why it waits."""
    from payments.utils import entity_wallets as ew

    S = EventParticipant.Stipend
    ev = p.event
    amount = ev.stipend_amount or Decimal("0")
    if amount <= 0 or p.stipend_status in (S.REQUESTED, S.PAID):
        return
    if not p.checked_out_at:
        return
    if not p.phone:
        p.stipend_status, p.stipend_note = S.NO_PHONE, "Add the participant's phone number to pay the stipend"
        p.save(update_fields=["stipend_status", "stipend_note", "updated"])
        return
    w = ew.collection_wallet(ev.entity)
    if w is None:
        p.stipend_status, p.stipend_note = S.NO_WALLET, "Open the business wallet (Profile → Business wallet) to pay stipends"
        p.save(update_fields=["stipend_status", "stipend_note", "updated"])
        _tell_organisers(ev, f"{ev.title}: stipends can't be paid", [
            "There is no business wallet to pay stipends from.",
            "Open it on WaziPOS → Profile → Business wallet, then use Retry stipends on the event.",
        ], "no-wallet")
        return
    available = ew.available_amount(w)
    if available is not None and available < amount:
        p.stipend_status = S.INSUFFICIENT_FUNDS
        p.stipend_note = f"The wallet has KES {max(available, 0):,.0f} free: not enough for KES {amount:,.0f}"
        p.save(update_fields=["stipend_status", "stipend_note", "updated"])
        waiting = EventParticipant.objects.filter(event=ev, stipend_status=S.INSUFFICIENT_FUNDS).count()
        _tell_organisers(ev, f"{ev.title}: top up the wallet for stipends", [
            f"{waiting} stipend{'s' if waiting != 1 else ''} of KES {amount:,.0f} {'are' if waiting != 1 else 'is'} waiting: "
            f"wallet {w.account_number} has KES {max(available, 0):,.0f} free.",
            "Load the wallet, then use Retry stipends on the event.",
        ], "funds")
        return
    try:
        payout = ew.system_payout(ev.entity, amount, "MOBILE", p.phone,
                                  " ".join(x for x in (p.first_name, p.last_name) if x),
                                  f"Stipend {ev.title}"[:60], requested_by=user)
    except ew.EntityWalletError as e:
        p.stipend_status, p.stipend_note = S.FAILED, e.message[:300]
        p.save(update_fields=["stipend_status", "stipend_note", "updated"])
        return
    p.stipend_status, p.stipend_payout = S.REQUESTED, payout
    p.stipend_note = "Filed: waiting for approval and the administrator's OTP (Profile → Business wallet)"
    p.save(update_fields=["stipend_status", "stipend_payout", "stipend_note", "updated"])


def _sync_stipends(ev):
    """Mirror the wallet payouts' outcome onto the participants."""
    S = EventParticipant.Stipend
    for p in EventParticipant.objects.filter(event=ev, stipend_status=S.REQUESTED).select_related("stipend_payout")[:2000]:
        payout = p.stipend_payout
        if payout is None:
            continue
        if payout.status == "SUCCESS":
            p.stipend_status, p.stipend_note = S.PAID, None
        elif payout.status in ("FAILED", "REJECTED", "CANCELLED"):
            p.stipend_status = S.FAILED
            p.stipend_note = f"Payout {payout.get_status_display().lower()}{': ' + payout.note if payout.note else ''}"[:300]
        else:
            continue
        p.save(update_fields=["stipend_status", "stipend_note", "updated"])


def retry_stipends(user, data):
    """RetryStipends {event}: file again the stipends waiting for funds, a wallet or a phone, and failed ones."""
    entity = _entity(user, data, organiser=True)
    ev = _event(entity, data)
    S = EventParticipant.Stipend
    _sync_stipends(ev)
    filed = 0
    for p in EventParticipant.objects.filter(event=ev, checked_out_at__isnull=False,
                                             stipend_status__in=[S.NONE, S.INSUFFICIENT_FUNDS, S.NO_WALLET, S.NO_PHONE, S.FAILED]).select_related("event", "event__entity"):
        if p.stipend_status == S.FAILED:
            p.stipend_payout = None
        _file_stipend(p, user)
        p.refresh_from_db(fields=["stipend_status"])
        if p.stipend_status == S.REQUESTED:
            filed += 1
        elif p.stipend_status == S.INSUFFICIENT_FUNDS:
            break  # the rest would not fit either
    out = event_detail(user, {"event": str(ev.id), "entity": data.get("entity")})
    out["filed"] = filed
    return out
