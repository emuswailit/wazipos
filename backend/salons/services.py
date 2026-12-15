# salons/services.py — barbershops and salons (see salons/models.py).
#
# Clients (any signed-in user):
#   FindSalons {kind?: BARBERSHOP | SALON, q?, latitude?, longitude?}
#   SalonPage {salon}                                 hours, services, stylists
#   FreeSlots {salon, date, services[], stylist?, appointment?}
#   BookAppointment {salon, services[], starts_at, stylist?, notes?, draft_id?}
#   RescheduleAppointment {appointment, starts_at, stylist?}
#   CancelAppointment {appointment, reason?}
#   MyAppointments · PayInvoice {invoice, mobile_money_phone} · RefreshSalonPayment {reference}
# Salon staff (working in a Barbershop / Salon) — plus every client action:
#   SalonSetup · SaveSalonSettings {...} · SaveSalonService {...} · SaveStylist {...}
#   Appointments {date?, scope?: day | upcoming | done} · BookAppointment (walk-in / phone, customer_name, customer_phone)
#   UpdateAppointment {appointment, status}           CONFIRMED · IN_SERVICE · COMPLETED · NO_SHOW · CANCELLED
#   Products · SaveProduct · ReceiveProduct {product, quantity, cost?} · CountProduct {product, counted}
#   UseProduct {product, quantity, reason?} (used in a service, not charged) · WasteProduct {product, quantity, reason}
#   Invoices {scope?: open | paid} · NewSale {items[{product, quantity}], customer_name?, customer_phone?}
#   AddInvoiceLine {invoice, product+quantity | service} · VoidInvoiceLine {line}
#   RecordSalonPayment {invoice, payment_method}      cash / card at the counter
#   PayInvoice {invoice, mobile_money_phone}          mobile money prompt to the client
#
# Slots: from opening to closing time every slot_minutes. A start is free when the
# whole visit (the booked services' minutes added up) fits before closing and,
# for every minute of it, fewer than `chairs` live appointments overlap — and the
# chosen stylist (if any) has none.

import math
import secrets
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

from authentication.models import Entities
from salons import models as sm
from core.demo import acting_is_demo, can_see, viewer_is_demo

SALON_TYPES = ("Barbershop", "Salon", "Garage", "CarWash")
# Bookings for these are for a vehicle: its registration is required.
VEHICLE_TYPES = ("Garage", "CarWash")
KIND_TYPES = {"BARBERSHOP": ["Barbershop"], "SALON": ["Salon"], "GARAGE": ["Garage"], "CARWASH": ["CarWash"],
              "BEAUTY": ["Barbershop", "Salon"], "MOTOR": ["Garage", "CarWash"]}
LIVE = ("BOOKED", "CONFIRMED", "IN_SERVICE")
STATUS_LABELS = {
    "BOOKED": "Booked", "CONFIRMED": "Confirmed", "IN_SERVICE": "Being served", "COMPLETED": "Done",
    "CANCELLED": "Cancelled", "NO_SHOW": "No show",
}
NEXT = {
    "BOOKED": {"CONFIRMED", "IN_SERVICE", "CANCELLED", "NO_SHOW"},
    "CONFIRMED": {"IN_SERVICE", "CANCELLED", "NO_SHOW"},
    "IN_SERVICE": {"COMPLETED"},
}
MAX_RESCHEDULES = 5
MAX_SERVICES = 8


def _q(v):
    return Decimal(str(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _d(v, default=None):
    try:
        return Decimal(str(v if v not in (None, "") else default))
    except Exception:
        return None


def _yes(v):
    return str(v).lower() in ("true", "1", "yes")


def _push(user, title, body, data=None):
    from core.utils import send_push_notification

    if user and getattr(user, "notification_token", None):
        try:
            send_push_notification(user.notification_token, title, body, data or {})
        except Exception:
            pass


def is_salon(entity):
    return bool(entity) and entity.entity_type in SALON_TYPES


def is_salon_staff(user):
    return bool(getattr(user, "entity_id", None)) and is_salon(user.entity)


def salon(entity_id):
    return Entities.objects.filter(id=entity_id, entity_type__in=SALON_TYPES).first() if entity_id else None


def settings_for(entity):
    s = sm.SalonSettings.objects.filter(entity=entity).first()
    if not s:
        s = sm.SalonSettings.objects.create(entity=entity, owner=entity.owner if getattr(entity, "owner_id", None) else None)
    return s


def _local(dt):
    return timezone.localtime(dt) if timezone.is_aware(dt) else dt


def _aware(d, t):
    return timezone.make_aware(datetime.combine(d, t))


# ================================================================ output

def settings_out(s):
    return {
        "opens_at": s.opens_at.strftime("%H:%M") if isinstance(s.opens_at, time) else str(s.opens_at)[:5],
        "closes_at": s.closes_at.strftime("%H:%M") if isinstance(s.closes_at, time) else str(s.closes_at)[:5],
        "open_days": [int(x) for x in str(s.open_days or "").split(",") if x.strip().isdigit()],
        "slot_minutes": s.slot_minutes, "chairs": s.chairs, "attendants": s.attendants, "buffer_minutes": s.buffer_minutes,
        "break_starts": _hm(s.break_starts), "break_ends": _hm(s.break_ends),
        "day_hours": {str(k): v for k, v in (s.day_hours or {}).items()},
        "min_notice_minutes": s.min_notice_minutes,
        "max_days_ahead": s.max_days_ahead, "accepts_online_booking": s.accepts_online_booking, "about": s.about,
    }


def _hm(t):
    if not t:
        return None
    return t.strftime("%H:%M") if isinstance(t, time) else str(t)[:5]


def _days(csv):
    return [int(x) for x in str(csv or "").split(",") if x.strip().isdigit()]


def service_out(s):
    return {
        "id": str(s.id), "title": s.title, "category": s.category, "description": s.description,
        "price": str(s.price), "duration_minutes": s.duration_minutes, "is_available": s.is_available,
    }


def stylist_out(s, staff=False):
    out = {"id": str(s.id), "name": s.name, "specialties": s.specialties, "is_active": s.is_active}
    if staff:
        out.update(
            phone=s.phone, chair=s.chair, work_days=_days(s.work_days),
            user=str(s.user_id) if s.user_id else None, commission_pct=str(s.commission_pct or 0),
            shift_starts=_hm(s.shift_starts), shift_ends=_hm(s.shift_ends),
            services=[str(x) for x in s.services.values_list("id", flat=True)] if s.pk else [],
        )
    return out


def product_out(p):
    stock = Decimal(p.stock or 0)
    return {
        "id": str(p.id), "title": p.title, "product": str(p.product_id) if p.product_id else None, "bar_code": p.bar_code,
        "unit": p.unit, "cost": str(p.cost), "price": str(p.price), "stock": str(stock), "reorder_level": str(p.reorder_level),
        "is_low": stock <= Decimal(p.reorder_level or 0), "sells_retail": p.sells_retail, "is_available": p.is_available,
        "expiry_date": p.expiry_date.isoformat() if p.expiry_date else None,
        "stock_value": str(_q(max(stock, Decimal("0")) * Decimal(p.cost or 0))),
    }


def paid_amount(invoice):
    return sum((p.amount for p in sm.SalonPayment.objects.filter(invoice=invoice, status="SUCCESS")), Decimal("0"))


def amount_due(invoice):
    if invoice.status == "CANCELLED":
        return Decimal("0")
    return max(Decimal("0"), Decimal(invoice.total or 0) - paid_amount(invoice))


def invoice_out(inv):
    last = sm.SalonPayment.objects.filter(invoice=inv).order_by("-created").first()
    lines = list(inv.lines.all().order_by("created"))
    return {
        "id": str(inv.id), "reference": inv.reference, "status": inv.status,
        "salon": str(inv.entity_id), "salon_title": inv.entity.title if inv.entity_id else None,
        "appointment": str(inv.appointment_id) if inv.appointment_id else None,
        "customer_name": inv.customer_name, "customer_phone": inv.customer_phone,
        "lines": [{
            "id": str(l.id), "kind": l.kind, "title": l.title, "quantity": str(l.quantity), "unit_price": str(l.unit_price),
            "amount": str(l.amount), "is_void": l.is_void, "service": str(l.service_id) if l.service_id else None,
            "product": str(l.product_id) if l.product_id else None,
        } for l in lines],
        "services_total": str(_q(sum((l.amount for l in lines if l.kind == "SERVICE" and not l.is_void), Decimal("0")))),
        "products_total": str(_q(sum((l.amount for l in lines if l.kind == "PRODUCT" and not l.is_void), Decimal("0")))),
        "total": str(inv.total), "paid": str(paid_amount(inv)), "amount_due": str(amount_due(inv)),
        "is_paid": inv.status == "PAID",
        "tax": _bill_tax(inv.entity, inv.total),  # VAT inside the prices (taxes/invoices.py)
        "last_payment": {"reference": last.reference_number, "status": last.status, "description": last.description} if last else None,
        "created": inv.created.isoformat() if inv.created else None,
        "paid_at": inv.paid_at.isoformat() if inv.paid_at else None,
    }


def appointment_out(a, staff=False):
    inv = sm.SalonInvoice.objects.filter(appointment=a).first()
    starts, ends = _local(a.starts_at), _local(a.ends_at)
    return {
        "id": str(a.id), "reference": a.reference, "status": a.status, "status_label": STATUS_LABELS.get(a.status, a.status),
        "salon": str(a.entity_id), "salon_title": a.entity.title if a.entity_id else None,
        "salon_type": a.entity.entity_type if a.entity_id else None,
        "salon_phone": getattr(a.entity, "phone", None) if a.entity_id else None,
        "customer_name": a.customer_name, "customer_phone": a.customer_phone if staff or a.customer_id else None,
        "stylist": stylist_out(a.stylist) if a.stylist_id else None,
        "chair": a.chair,
        "vehicle_reg": a.vehicle_reg, "vehicle_desc": a.vehicle_desc,
        "starts_at": starts.isoformat(), "ends_at": ends.isoformat(), "duration_minutes": a.duration_minutes,
        "services": [{"id": str(x.service_id) if x.service_id else None, "title": x.title, "price": str(x.price), "duration_minutes": x.duration_minutes}
                     for x in a.booked_services.all()],
        "origin": a.origin, "notes": a.notes, "reschedule_count": a.reschedule_count,
        "can_reschedule": a.status in ("BOOKED", "CONFIRMED") and a.starts_at > timezone.now() and a.reschedule_count < MAX_RESCHEDULES,
        "invoice": invoice_out(inv) if inv else None,
        "created": a.created.isoformat() if a.created else None,
    }


# ================================================================ slots

def _hours(s, day):
    """(opens, closes) as aware datetimes for the day, or None when closed."""
    if day.weekday() not in _days(s.open_days):
        return None
    o, c = s.opens_at, s.closes_at
    special = (s.day_hours or {}).get(str(day.weekday()))
    if isinstance(special, dict):
        try:
            o = datetime.strptime(str(special.get("opens"))[:5], "%H:%M").time()
            c = datetime.strptime(str(special.get("closes"))[:5], "%H:%M").time()
        except ValueError:
            o, c = s.opens_at, s.closes_at
    if c <= o:
        return None
    return _aware(day, o), _aware(day, c)


def _open_on(s, day):
    return _hours(s, day) is not None


class _Ctx:
    """Everything one day's slot search needs, loaded once.

    At every moment of a visit (plus the clean-up time after it):
      - fewer visits than chairs;
      - named stylists listed: one who works then, does all the services and is free
        (the one asked for, or the least booked of them that day);
      - no stylists listed: fewer visits than min(chairs, attendants);
      - not during the daily break.
    The visit sits in its stylist's own chair when free, else the first free chair
    (other stylists' own chairs last).
    """

    def __init__(self, entity, day, exclude=None):
        self.entity, self.day = entity, day
        self.s = settings_for(entity)
        self.hours = _hours(self.s, day)
        self.buffer = timedelta(minutes=self.s.buffer_minutes or 0)
        self.roster = list(sm.SalonStylist.objects.filter(entity=entity, is_active=True).prefetch_related("services"))
        self.skills = {st.id: {str(x.id) for x in st.services.all()} for st in self.roster}
        self.busy = []
        if self.hours:
            lo, hi = self.hours[0] - timedelta(hours=12), self.hours[1] + timedelta(hours=12)
            qs = sm.Appointment.objects.filter(entity=entity, status__in=LIVE, starts_at__lt=hi, ends_at__gt=lo)
            if exclude:
                qs = qs.exclude(id=exclude)
            for b in qs.values("starts_at", "ends_at", "stylist_id", "chair"):
                b["until"] = b["ends_at"] + self.buffer
                self.busy.append(b)
        self.brk = None
        if self.s.break_starts and self.s.break_ends and self.s.break_ends > self.s.break_starts:
            self.brk = (_aware(day, self.s.break_starts), _aware(day, self.s.break_ends))

    def works(self, st, start, end):
        if self.day.weekday() not in _days(st.work_days):
            return False
        o = _aware(self.day, st.shift_starts) if st.shift_starts else self.hours[0]
        c = _aware(self.day, st.shift_ends) if st.shift_ends else self.hours[1]
        return o <= start and end <= c

    def can(self, st, service_ids):
        skills = self.skills.get(st.id) or set()
        return not skills or set(service_ids or []) <= skills

    def plan(self, start, end, stylist_id=None, service_ids=None):
        """(stylist_id | None, chair | None) for a visit [start, end), or False when it doesn't fit."""
        s = self.s
        if self.brk and start < self.brk[1] and end > self.brk[0]:
            return False
        until = end + self.buffer
        rel = [b for b in self.busy if b["starts_at"] < until and b["until"] > start]
        points = {start} | {b["starts_at"] for b in rel if start <= b["starts_at"] < until}

        def peak(items):
            return max((sum(1 for b in items if b["starts_at"] <= p < b["until"]) for p in points), default=0)

        if peak(rel) >= max(1, s.chairs):
            return False
        used_chairs = {b["chair"] for b in rel if b["chair"]}
        pick = None
        if self.roster:
            on_duty = [st for st in self.roster if self.works(st, start, end) and self.can(st, service_ids)]
            named_busy = {b["stylist_id"] for b in rel if b["stylist_id"]}
            free = [st for st in on_duty if st.id not in named_busy]
            unnamed = peak([b for b in rel if not b["stylist_id"]])
            if len(free) <= unnamed:
                return False
            if stylist_id:
                pick = next((st for st in free if str(st.id) == str(stylist_id)), None)
                if not pick:
                    return False
            else:
                load = {}
                for b in self.busy:
                    if b["stylist_id"]:
                        load[b["stylist_id"]] = load.get(b["stylist_id"], 0) + 1
                pick = min(free, key=lambda st: (load.get(st.id, 0), st.name))
        elif peak(rel) >= max(1, min(s.chairs, s.attendants or 1)):
            return False
        if pick and pick.chair and pick.chair <= s.chairs and pick.chair not in used_chairs:
            chair = pick.chair
        else:
            own = {st.chair for st in self.roster if st.chair and (not pick or st.id != pick.id)}
            free_chairs = [n for n in range(1, max(1, s.chairs) + 1) if n not in used_chairs]
            chair = next((n for n in free_chairs if n not in own), free_chairs[0] if free_chairs else None)
        return (pick.id if pick else None), chair


def free_slots(entity, day, duration, stylist_id=None, exclude=None, staff=False, service_ids=None):
    """[{starts_at, ends_at}] for a day."""
    ctx = _Ctx(entity, day, exclude)
    s = ctx.s
    if not ctx.hours or duration <= 0:
        return []
    today = timezone.localdate()
    if day < today or (not staff and day > today + timedelta(days=s.max_days_ahead)):
        return []
    opens, closes = ctx.hours
    earliest = timezone.now() + (timedelta(minutes=0) if staff else timedelta(minutes=s.min_notice_minutes))
    step = timedelta(minutes=max(5, s.slot_minutes))
    length = timedelta(minutes=duration)
    out, t = [], opens
    while t + length <= closes:
        if t >= earliest and ctx.plan(t, t + length, stylist_id, service_ids) is not False:
            out.append({"starts_at": _local(t).isoformat(), "ends_at": _local(t + length).isoformat()})
        t += step
    return out


def _services(entity, ids, staff=False):
    ids = [str(i) for i in (ids or []) if i][:MAX_SERVICES]
    if not ids:
        return ["Pick at least one service"], []
    found = {str(x.id): x for x in sm.SalonService.objects.filter(entity=entity, id__in=ids)}
    out = []
    for i in ids:
        x = found.get(i)
        if not x:
            return ["A service you picked isn't offered here any more"], []
        if not staff and not x.is_available:
            return [f"{x.title} isn't available right now"], []
        out.append(x)
    return [], out


def _stylist(entity, sid):
    if not sid:
        return [], None
    st = sm.SalonStylist.objects.filter(id=sid, entity=entity, is_active=True).first()
    return ([], st) if st else (["That stylist isn't available"], None)


def slots_for(data, user):
    entity = salon(data.get("salon"))
    if not entity:
        return ["Business not found"], None
    staff = getattr(user, "entity_id", None) == entity.id
    day = parse_date(str(data.get("date") or "")[:10])
    if not day:
        return ["Pick a day"], None
    errors, services = _services(entity, data.get("services"), staff)
    if errors:
        return errors, None
    errors, st = _stylist(entity, data.get("stylist"))
    if errors:
        return errors, None
    duration = sum(x.duration_minutes for x in services)
    exclude = None
    if data.get("appointment"):
        a = sm.Appointment.objects.filter(id=data.get("appointment"), entity=entity).first()
        exclude = a.id if a else None
    return [], {
        "date": day.isoformat(), "duration_minutes": duration, "price": str(_q(sum(x.price for x in services))),
        "slots": free_slots(entity, day, duration, st.id if st else None, exclude=exclude, staff=staff,
                            service_ids=[str(x.id) for x in services]),
    }


def _start(data, entity, duration, stylist_id, exclude, staff, service_ids=None):
    """(errors, start, (stylist_id, chair)) — the start must be one of the free slots of its day;
    the plan names the stylist (picked when none was asked for) and the chair."""
    raw = parse_datetime(str(data.get("starts_at") or ""))
    if not raw:
        return ["Pick a time"], None, None
    start = raw if timezone.is_aware(raw) else timezone.make_aware(raw)
    day = timezone.localtime(start).date()
    free = {x["starts_at"] for x in free_slots(entity, day, duration, stylist_id, exclude=exclude, staff=staff, service_ids=service_ids)}
    if _local(start).isoformat() not in free:
        return ["That time was just taken or is outside opening hours — pick another slot"], None, None
    plan = _Ctx(entity, day, exclude).plan(start, start + timedelta(minutes=duration), stylist_id, service_ids)
    if plan is False:
        return ["That time was just taken — pick another slot"], None, None
    return [], start, plan


# ================================================================ clients

def find_salons(data, user):
    from django.contrib.gis.geos import Point

    from entitylocations.models import Locations
    from logistics.utils.deliveries import km_between

    kind = str(data.get("kind") or "").upper()
    types = KIND_TYPES.get(kind) or list(SALON_TYPES)
    from core.market_search import on_market_q

    qs = Entities.objects.filter(on_market_q(), entity_type__in=types, is_demo=viewer_is_demo(user)).order_by("title")
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(title__icontains=q)
    entities = list(qs[:300])
    points = {l.entity_id: l.point for l in Locations.objects.filter(entity__in=entities, point__isnull=False)}
    here = None
    try:
        here = Point(float(data["longitude"]), float(data["latitude"]), srid=4326)
    except (KeyError, TypeError, ValueError):
        pass
    stats = {}
    for row in sm.SalonService.objects.filter(entity__in=entities, is_available=True, price__gt=0).values("entity_id", "price"):
        n, low = stats.get(row["entity_id"], (0, None))
        stats[row["entity_id"]] = (n + 1, row["price"] if low is None else min(low, row["price"]))
    online = {s.entity_id: s.accepts_online_booking for s in sm.SalonSettings.objects.filter(entity__in=entities)}
    out = []
    for e in entities:
        p = points.get(e.id)
        n, low = stats.get(e.id, (0, None))
        out.append({
            "id": str(e.id), "title": e.title, "entity_type": e.entity_type, "town": e.town, "road": e.road, "building": e.building,
            "phone": getattr(e, "phone", None), "latitude": p.y if p else None, "longitude": p.x if p else None,
            "distance_km": float(km_between(here, p)) if here and p else None,
            "services": n, "price_from": str(low) if low is not None else None, "books_online": online.get(e.id, True),
        })
    out.sort(key=lambda r: (r["services"] == 0, r["distance_km"] if r["distance_km"] is not None else 1e9, r["title"]))
    return out


def salon_page(data, user):
    entity = salon(data.get("salon"))
    if not entity:
        return ["Business not found"], None
    staff = getattr(user, "entity_id", None) == entity.id
    services = sm.SalonService.objects.filter(entity=entity)
    if not staff:
        services = services.filter(is_available=True, price__gt=0)
    products = sm.SalonProduct.objects.filter(entity=entity, is_available=True, sells_retail=True, stock__gt=0, price__gt=0)
    return [], {
        "salon": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type, "town": entity.town, "road": entity.road,
                  "building": entity.building, "phone": getattr(entity, "phone", None)},
        "settings": settings_out(settings_for(entity)),
        "services": [service_out(x) for x in services.order_by("category", "title")],
        "stylists": [stylist_out(x, staff) for x in sm.SalonStylist.objects.filter(entity=entity, is_active=True)],
        "products": [product_out(x) for x in products.order_by("title")[:200]],
    }


def _new_ref(prefix):
    return f"{prefix}{timezone.now():%y%m%d}{secrets.token_hex(3).upper()}"


def _recalc(inv):
    total = sum((l.amount for l in inv.lines.filter(is_void=False)), Decimal("0"))
    inv.total = _q(total)
    inv.save(update_fields=["total", "updated"])
    _sync_paid(inv)


def _sync_paid(inv):
    if inv.status == "CANCELLED":
        return
    due = amount_due(inv)
    if due <= 0 and Decimal(inv.total or 0) > 0 and inv.status != "PAID":
        inv.status, inv.paid_at = "PAID", timezone.now()
        inv.save(update_fields=["status", "paid_at", "updated"])
    elif due > 0 and inv.status == "PAID":
        inv.status = "OPEN"
        inv.save(update_fields=["status", "updated"])


def book(data, user):
    """A client books, or staff book a walk-in / phone client. Returns (errors, appointment)."""
    entity = salon(data.get("salon") or (getattr(user, "entity_id", None) if is_salon_staff(user) else None))
    if not entity:
        return ["Business not found"], None
    staff = getattr(user, "entity_id", None) == entity.id
    if not staff and not can_see(entity, user):
        return ["Business not found"], None  # demo businesses only in Demo mode (core/demo.py)
    s = settings_for(entity)
    if not staff and not s.accepts_online_booking:
        return [f"{entity.title} isn't taking bookings in the app — call them"], None
    from payments.utils.entity_wallets import remote_order_errors

    blocked = remote_order_errors(entity, user)
    if blocked:
        return blocked, None
    draft = str(data.get("draft_id") or "").strip()[:120]
    if draft:
        done = sm.Appointment.objects.filter(entity=entity, draft_id=draft).first()
        if done:
            return [], done
    errors, services = _services(entity, data.get("services"), staff)
    if errors:
        return errors, None
    errors, st = _stylist(entity, data.get("stylist"))
    if errors:
        return errors, None
    name = str(data.get("customer_name") or "").strip() or ("" if staff else f"{user.first_name or ''} {user.last_name or ''}".strip())
    phone = str(data.get("customer_phone") or "").strip() or ("" if staff else str(getattr(user, "phone", "") or "").replace("None", ""))
    if len(name) < 2:
        return ["Whose name is the booking under?"], None
    reg = "".join(str(data.get("vehicle_reg") or "").upper().split())[:20]
    vehicle = str(data.get("vehicle_desc") or "").strip()[:120]
    if entity.entity_type in VEHICLE_TYPES and len(reg) < 4:
        return ["Enter the vehicle's registration, e.g. KDA 123A"], None
    if not staff and len("".join(c for c in phone if c.isdigit())) < 9:
        return ["A phone number the salon can reach you on"], None
    duration = sum(x.duration_minutes for x in services)
    with transaction.atomic():
        # One booking at a time per salon, so two clients can't take the last chair.
        sm.SalonSettings.objects.select_for_update().filter(id=s.id).first()
        errors, start, plan = _start(data, entity, duration, st.id if st else None, None, staff, [str(x.id) for x in services])
        if errors:
            return errors, None
        a = sm.Appointment.objects.create(
            entity=entity, owner=user, reference=_new_ref("SA"), customer=None if staff else user,
            customer_name=name[:120], customer_phone=phone[:56] or None, stylist_id=plan[0], chair=plan[1], stylist_requested=bool(st),
            vehicle_reg=reg or None, vehicle_desc=vehicle or None,
            starts_at=start, ends_at=start + timedelta(minutes=duration), duration_minutes=duration,
            status="CONFIRMED" if staff else "BOOKED", origin="STAFF" if staff else "CUSTOMER",
            notes=str(data.get("notes") or "")[:300] or None, draft_id=draft or None,
        )
        inv = sm.SalonInvoice.objects.create(
            entity=entity, owner=user, reference=_new_ref("SI"), appointment=a, customer=a.customer,
            customer_name=a.customer_name, customer_phone=a.customer_phone,
        )
        for x in services:
            sm.AppointmentService.objects.create(appointment=a, service=x, title=x.title, price=x.price, duration_minutes=x.duration_minutes)
            sm.InvoiceLine.objects.create(invoice=inv, kind="SERVICE", service=x, title=x.title, quantity=1, unit_price=x.price, amount=_q(x.price))
        _recalc(inv)
        from salons import notify

        notify.event("booked", a, by_staff=staff)
    return [], a


def _mine(data, user):
    a = sm.Appointment.objects.filter(id=data.get("appointment")).select_related("entity", "stylist").first() if data.get("appointment") else None
    if not a:
        return None, False
    staff = getattr(user, "entity_id", None) == a.entity_id
    if not staff and a.customer_id != user.id:
        return None, False
    return a, staff


def reschedule(data, user):
    a, staff = _mine(data, user)
    if not a:
        return ["Appointment not found"], None
    if a.status not in ("BOOKED", "CONFIRMED"):
        return [f"A visit that is {STATUS_LABELS.get(a.status, a.status).lower()} can't be moved"], None
    if not staff and a.starts_at <= timezone.now():
        return ["This visit has already started — call the salon"], None
    if not staff and a.reschedule_count >= MAX_RESCHEDULES:
        return [f"This visit has been moved {MAX_RESCHEDULES} times — call the salon"], None
    st = a.stylist
    if "stylist" in data:
        errors, st = _stylist(a.entity, data.get("stylist"))
        if errors:
            return errors, None
    s = settings_for(a.entity)
    with transaction.atomic():
        sm.SalonSettings.objects.select_for_update().filter(id=s.id).first()
        service_ids = [str(x) for x in a.booked_services.exclude(service_id=None).values_list("service_id", flat=True)]
        # Keep a stylist the client (or staff now) asked for; one the salon picked may change with the time.
        keep = st.id if st and ("stylist" in data or a.stylist_requested) else None
        errors, start, plan = _start(data, a.entity, a.duration_minutes, keep, a.id, staff, service_ids)
        if errors:
            return errors, None
        before = a.starts_at
        a.starts_at, a.ends_at = start, start + timedelta(minutes=a.duration_minutes)
        a.stylist_id, a.chair = plan
        a.reminded_at = None
        if "stylist" in data:
            a.stylist_requested = bool(st)
        a.reschedule_count += 1
        if not staff:
            a.status = "BOOKED"  # the salon confirms the new time
        a.save()
        from salons import notify

        notify.event("moved", a, by_staff=staff, before=before)
    return [], a


def _release_products(inv, user, reason):
    for l in inv.lines.filter(kind="PRODUCT", is_void=False).select_related("product"):
        l.is_void = True
        l.save(update_fields=["is_void"])
        if l.product_id:
            _move(l.product, "VOID", Decimal(l.quantity), user, reason=reason, invoice=inv)


def cancel(data, user):
    a, staff = _mine(data, user)
    if not a:
        return ["Appointment not found"], None
    if a.status not in ("BOOKED", "CONFIRMED"):
        return ["This visit can't be cancelled any more"], None
    inv = sm.SalonInvoice.objects.filter(appointment=a).first()
    if inv and paid_amount(inv) > 0:
        return ["This visit is paid — the salon can move it, or call them to cancel"], None
    with transaction.atomic():
        a.status, a.cancelled_at = "CANCELLED", timezone.now()
        a.save(update_fields=["status", "cancelled_at", "updated"])
        if inv:
            _release_products(inv, user, "Visit cancelled")
            inv.status = "CANCELLED"
            inv.save(update_fields=["status", "updated"])
        from salons import notify

        notify.event("cancelled", a, by_staff=staff)
    return [], a


def my_appointments(user):
    return sm.Appointment.objects.filter(customer=user).select_related("entity", "stylist").prefetch_related("booked_services").order_by("-starts_at")[:100]


# ================================================================ staff: set-up

def save_settings(data, user):
    s = settings_for(user.entity)
    get = lambda k: str(data.get(k) or "").strip()

    def _t(v):
        try:
            return datetime.strptime(v[:5], "%H:%M").time()
        except ValueError:
            return None

    if get("opens_at") or get("closes_at"):
        o, c = _t(get("opens_at") or s.opens_at.strftime("%H:%M")), _t(get("closes_at") or s.closes_at.strftime("%H:%M"))
        if not o or not c or c <= o:
            return ["Closing time must be after opening time (HH:MM)"], None
        s.opens_at, s.closes_at = o, c
    if "open_days" in data:
        days = data.get("open_days")
        days = days if isinstance(days, list) else str(days or "").split(",")
        days = sorted({int(x) for x in days if str(x).strip().isdigit() and 0 <= int(x) <= 6})
        if not days:
            return ["Pick at least one day you're open"], None
        s.open_days = ",".join(str(x) for x in days)
    for key, lo, hi, msg in (("slot_minutes", 5, 120, "Slots every 5–120 minutes"), ("chairs", 1, 50, "Seats / chairs: 1–50"),
                             ("attendants", 1, 50, "Attendants on duty: 1–50"), ("buffer_minutes", 0, 120, "Clean-up time: 0–120 minutes"),
                             ("min_notice_minutes", 0, 2880, "Notice: up to 2 days"), ("max_days_ahead", 1, 180, "Book ahead: 1–180 days")):
        if get(key):
            try:
                v = int(get(key))
            except ValueError:
                return [msg], None
            if not lo <= v <= hi:
                return [msg], None
            setattr(s, key, v)
    if "break_starts" in data or "break_ends" in data:
        bs, be = get("break_starts"), get("break_ends")
        if not bs and not be:
            s.break_starts = s.break_ends = None
        else:
            b0, b1 = _t(bs), _t(be)
            if not b0 or not b1 or b1 <= b0:
                return ["The break needs a start and an end time (HH:MM), end after start"], None
            if b0 < s.opens_at or b1 > s.closes_at:
                return ["The break must be within opening hours"], None
            s.break_starts, s.break_ends = b0, b1
    if "day_hours" in data:
        raw = data.get("day_hours") or {}
        if not isinstance(raw, dict):
            return ["Day hours must be per day"], None
        clean = {}
        for k, v in raw.items():
            if not str(k).isdigit() or not 0 <= int(k) <= 6 or not v:
                continue
            o, c = _t(str((v or {}).get("opens") or "")), _t(str((v or {}).get("closes") or ""))
            if not o or not c or c <= o:
                return [f"{('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')[int(k)]}: closing must be after opening (HH:MM)"], None
            clean[str(int(k))] = {"opens": o.strftime("%H:%M"), "closes": c.strftime("%H:%M")}
        s.day_hours = clean
    if "accepts_online_booking" in data:
        s.accepts_online_booking = _yes(data.get("accepts_online_booking"))
    if "about" in data:
        s.about = get("about")[:500] or None
    if s.attendants and s.attendants < 1:
        s.attendants = 1
    s.save()
    return [], s


def save_service(data, user):
    get = lambda k: str(data.get(k) or "").strip()
    x = None
    if get("id"):
        x = sm.SalonService.objects.filter(id=get("id"), entity=user.entity).first()
        if not x:
            return ["Service not found"], None
    title = get("title")
    if len(title) < 2:
        return ["Name the service, e.g. Haircut — fade"], None
    price = _d(get("price"), "0")
    if price is None or price <= 0:
        return ["Enter the price"], None
    try:
        minutes = int(get("duration_minutes") or 30)
    except ValueError:
        minutes = 0
    if not 5 <= minutes <= 720:
        return ["How long does it take? 5–720 minutes"], None
    clash = sm.SalonService.objects.filter(entity=user.entity, title__iexact=title)
    if x:
        clash = clash.exclude(id=x.id)
    if clash.exists():
        return ["You already have a service with this name"], None
    x = x or sm.SalonService(entity=user.entity, owner=user)
    x.title, x.price, x.duration_minutes = title[:120], _q(price), minutes
    x.category = get("category")[:60] or None
    x.description = get("description")[:300] or None
    if "is_available" in data:
        x.is_available = _yes(data.get("is_available"))
    x.save()
    return [], x


def save_stylist(data, user):
    get = lambda k: str(data.get(k) or "").strip()
    x = None
    if get("id"):
        x = sm.SalonStylist.objects.filter(id=get("id"), entity=user.entity).first()
        if not x:
            return ["Stylist not found"], None
    if len(get("name")) < 2:
        return ["Enter the stylist's name"], None
    st_settings = settings_for(user.entity)

    def _t(v):
        try:
            return datetime.strptime(v[:5], "%H:%M").time()
        except ValueError:
            return None

    chair = None
    if get("chair"):
        try:
            chair = int(get("chair"))
        except ValueError:
            chair = 0
        if not 1 <= chair <= st_settings.chairs:
            return [f"Pick a chair from 1 to {st_settings.chairs}"], None
    days = None
    if "work_days" in data:
        raw = data.get("work_days")
        raw = raw if isinstance(raw, list) else str(raw or "").split(",")
        days = sorted({int(d) for d in raw if str(d).strip().isdigit() and 0 <= int(d) <= 6})
        if not days:
            return ["Pick the days they work"], None
    shift = None
    if "shift_starts" in data or "shift_ends" in data:
        a, b = get("shift_starts"), get("shift_ends")
        if a or b:
            o, c = _t(a), _t(b)
            if not o or not c or c <= o:
                return ["Their shift needs a start and an end (HH:MM), end after start"], None
            shift = (o, c)
        else:
            shift = (None, None)
    link = False
    linked_user = None
    if "user" in data:
        link = True
        if get("user"):
            # Only the business's own employees can be linked (they're paid to their user payout account).
            from employees.models import Employees

            emp = Employees.objects.filter(entity=user.entity, user_id=get("user"), is_active="true").select_related("user").first()
            if not emp:
                return ["Pick one of your employees (add them first under Team → Add a person)"], None
            clash = sm.SalonStylist.objects.filter(entity=user.entity, user=emp.user)
            if x:
                clash = clash.exclude(id=x.id)
            if clash.exists():
                return [f"{emp.user.first_name} is already on your list"], None
            linked_user = emp.user
    pct = None
    if "commission_pct" in data:
        pct = _d(get("commission_pct") or "0", "0")
        if pct is None or pct < 0 or pct > 100:
            return ["Commission is a percentage from 0 to 100"], None
    services = None
    if "services" in data:
        ids = [str(i) for i in (data.get("services") or []) if i]
        services = list(sm.SalonService.objects.filter(entity=user.entity, id__in=ids))
        if len(services) != len(set(ids)):
            return ["A service picked isn't on your menu"], None

    x = x or sm.SalonStylist(entity=user.entity, owner=user)
    x.name, x.phone = get("name")[:120], get("phone")[:30] or None
    x.specialties = get("specialties")[:200] or None
    if link:
        x.user = linked_user
        if linked_user and not x.phone:
            x.phone = linked_user.phone
    if pct is not None:
        x.commission_pct = _q(pct)
    if x.commission_pct and not x.user_id:
        return ["Link the person to one of your employees to pay them commission"], None
    if "chair" in data:
        x.chair = chair
    if days is not None:
        x.work_days = ",".join(str(d) for d in days)
    if shift is not None:
        x.shift_starts, x.shift_ends = shift
    if "is_active" in data:
        x.is_active = _yes(data.get("is_active"))
    x.save()
    if services is not None:
        x.services.set(services)
    return [], x


def _team(entity):
    """The business's employees, to link to its stylists / mechanics / washers."""
    from employees.models import Employees
    from payments.models import UserPayoutAccounts

    rows = Employees.objects.filter(entity=entity, is_active="true").select_related("user")
    with_account = set(UserPayoutAccounts.objects.filter(user__in=[r.user_id for r in rows], is_active="true").values_list("user_id", flat=True))
    return [
        {"user": str(r.user_id), "name": " ".join(x for x in (r.user.first_name, r.user.last_name) if x), "phone": r.user.phone,
         "has_payout_account": r.user_id in with_account}
        for r in rows
    ]


def setup(user):
    e = user.entity
    return {
        "salon": {"id": str(e.id), "title": e.title, "entity_type": e.entity_type},
        "settings": settings_out(settings_for(e)),
        "services": [service_out(x) for x in sm.SalonService.objects.filter(entity=e).order_by("category", "title")],
        "stylists": [stylist_out(x, True) for x in sm.SalonStylist.objects.filter(entity=e).prefetch_related("services").order_by("-is_active", "name")],
        "team": _team(e),
    }


# ================================================================ staff: the day's book

def appointments(data, user):
    qs = sm.Appointment.objects.filter(entity=user.entity).select_related("entity", "stylist").prefetch_related("booked_services")
    scope = str(data.get("scope") or "day")
    if scope == "upcoming":
        return qs.filter(status__in=LIVE, ends_at__gte=timezone.now()).order_by("starts_at")[:300]
    if scope == "done":
        return qs.exclude(status__in=LIVE).order_by("-starts_at")[:200]
    day = parse_date(str(data.get("date") or "")[:10]) or timezone.localdate()
    start = _aware(day, time.min)
    return qs.filter(starts_at__gte=start, starts_at__lt=start + timedelta(days=1)).order_by("starts_at")


def update_status(data, user):
    a = sm.Appointment.objects.filter(id=data.get("appointment"), entity=user.entity).select_related("entity").first() if data.get("appointment") else None
    if not a:
        return ["Appointment not found"], None
    new = str(data.get("status") or "").upper()
    if new == "CANCELLED":
        return cancel({"appointment": a.id}, user)
    if new not in NEXT.get(a.status, set()):
        return [f"A visit that is {STATUS_LABELS.get(a.status, a.status).lower()} can't be moved to {STATUS_LABELS.get(new, new).lower()}"], None
    inv = sm.SalonInvoice.objects.filter(appointment=a).first()
    now = timezone.now()
    if new == "COMPLETED" and inv and amount_due(inv) > 0:
        return [f"KES {amount_due(inv)} is still due — take payment before finishing"], None
    if new == "IN_SERVICE":
        a.started_at = now
    elif new == "COMPLETED":
        a.completed_at = now
    elif new == "NO_SHOW":
        a.cancelled_at = now
        if inv and paid_amount(inv) <= 0:
            _release_products(inv, user, "No show")
            inv.status = "CANCELLED"
            inv.save(update_fields=["status", "updated"])
    a.status = new
    a.save()
    if new == "CONFIRMED":
        from salons import notify

        notify.event("confirmed", a, by_staff=True)
    msgs = {"COMPLETED": "is done. Thank you!"}
    if a.customer_id and new in msgs:
        _push(a.customer, a.entity.title, f"Your visit {a.reference} {msgs[new]}", {"type": "SALON_APPOINTMENT", "appointment": str(a.id)})
    return [], a


# ================================================================ staff: consumables

def _move(product, kind, qty, user, reason=None, invoice=None, draft_id=None, unit_cost=0):
    """Signed stock change (row-locked)."""
    p = sm.SalonProduct.objects.select_for_update().get(id=product.id)
    p.stock = _q(Decimal(p.stock or 0) + Decimal(qty))
    p.save(update_fields=["stock", "updated"])
    sm.SalonStockMovement.objects.create(
        entity=p.entity, owner=user, product=p, kind=kind, quantity=_q(qty), balance=p.stock,
        unit_cost=_q(unit_cost or 0), reason=(reason or "")[:200] or None, invoice=invoice, draft_id=draft_id,
    )
    # The unified inventory follows (products/unify.py): logged in base units with the reason.
    from products.unify import mirror

    mirror("SALON", p, kind, user, reference=getattr(invoice, "reference", "") or "", note=reason or "")
    return p


def _done(draft_id, entity):
    return bool(draft_id) and sm.SalonStockMovement.objects.filter(entity=entity, draft_id=draft_id).exists()


def list_products(user):
    return sm.SalonProduct.objects.filter(entity=user.entity).order_by("title")


def save_product(data, user):
    from products.models import Products

    get = lambda k: str(data.get(k) or "").strip()
    x = None
    if get("id"):
        x = sm.SalonProduct.objects.filter(id=get("id"), entity=user.entity).first()
        if not x:
            return ["Product not found"], None
    elif get("draft_id"):
        done = sm.SalonProduct.objects.filter(entity=user.entity, draft_id=get("draft_id")).first()
        if done:
            return [], done
    master = Products.objects.filter(id=get("product")).first() if get("product") else None
    title = get("title") or (master.title if master else "")
    if len(title) < 2:
        return ["Name the product, e.g. Dark & Lovely relaxer"], None
    sells = _yes(data.get("sells_retail")) if "sells_retail" in data else (x.sells_retail if x else True)
    price = _d(get("price"), "0")
    if price is None or price < 0 or (sells and price <= 0):
        return ["Enter the price you charge clients"], None
    x = x or sm.SalonProduct(entity=user.entity, owner=user, draft_id=get("draft_id") or None)
    x.product = master or x.product
    x.title, x.unit, x.price, x.sells_retail = title[:160], get("unit")[:30] or x.unit or "piece", _q(price), sells
    if get("cost"):
        x.cost = _q(_d(get("cost"), "0") or 0)
    if get("reorder_level"):
        x.reorder_level = _q(_d(get("reorder_level"), "0") or 0)
    if get("bar_code") or master:
        x.bar_code = get("bar_code") or getattr(master, "bar_code", None) or x.bar_code
    if "expiry_date" in data:
        x.expiry_date = parse_date(get("expiry_date")[:10]) if get("expiry_date") else None
    if "is_available" in data:
        x.is_available = _yes(data.get("is_available"))
    x.save()
    from products.unify import mirror

    mirror("SALON", x, "ADJUST", user)
    return [], x


def _product(data, user):
    return sm.SalonProduct.objects.filter(id=data.get("product"), entity=user.entity).first() if data.get("product") else None


def receive_product(data, user):
    p = _product(data, user)
    if not p:
        return ["Product not found"], None
    draft = str(data.get("draft_id") or "") or None
    if _done(draft, user.entity):
        p.refresh_from_db()
        return [], p
    qty, cost = _d(data.get("quantity")), _d(data.get("cost"), str(p.cost))
    if qty is None or qty <= 0:
        return ["How many came in?"], None
    with transaction.atomic():
        if cost and cost > 0:
            have = max(Decimal(p.stock or 0), Decimal("0"))
            p.cost = _q((have * Decimal(p.cost or 0) + qty * cost) / (have + qty))
            p.save(update_fields=["cost", "updated"])
        p = _move(p, "RECEIVE", qty, user, reason=str(data.get("supplier") or "Received")[:200], draft_id=draft, unit_cost=cost or 0)
    return [], p


def count_product(data, user):
    p = _product(data, user)
    if not p:
        return ["Product not found"], None
    draft = str(data.get("draft_id") or "") or None
    if _done(draft, user.entity):
        p.refresh_from_db()
        return [], p
    counted = _d(data.get("counted"))
    if counted is None or counted < 0:
        return ["Enter what you counted"], None
    with transaction.atomic():
        p = _move(p, "ADJUST", counted - Decimal(p.stock or 0), user, reason=str(data.get("reason") or "Stock count"), draft_id=draft)
    return [], p


def use_product(data, user, kind="USE"):
    """Used up in a service without charging the client (USE), or spoilt / lost (WASTE)."""
    p = _product(data, user)
    if not p:
        return ["Product not found"], None
    draft = str(data.get("draft_id") or "") or None
    if _done(draft, user.entity):
        p.refresh_from_db()
        return [], p
    qty = _d(data.get("quantity"))
    if qty is None or qty <= 0:
        return ["How much?"], None
    if Decimal(p.stock or 0) < qty:
        return [f"Only {p.stock} {p.unit} of {p.title} in stock"], None
    reason = str(data.get("reason") or ("Used in a service" if kind == "USE" else "Spoilt / lost"))
    with transaction.atomic():
        p = _move(p, kind, -qty, user, reason=reason, draft_id=draft, unit_cost=p.cost)
    return [], p


# ================================================================ staff: invoices (one bill for services + products)

def _invoice(data, user, staff_only=True):
    inv = sm.SalonInvoice.objects.filter(id=data.get("invoice")).select_related("entity", "appointment").first() if data.get("invoice") else None
    if not inv:
        return None
    if getattr(user, "entity_id", None) == inv.entity_id:
        return inv
    return None if staff_only else (inv if inv.customer_id == user.id else None)


def _add_product_line(inv, p, qty, user):
    if not p.is_available:
        return [f"{p.title} is switched off"]
    if not p.sells_retail:
        return [f"{p.title} is for use in services only — switch on 'Sold to clients' to charge for it"]
    if Decimal(p.stock or 0) < qty:
        return [f"Only {p.stock} {p.unit} of {p.title} left"]
    price = Decimal(p.price or 0)
    sm.InvoiceLine.objects.create(invoice=inv, kind="PRODUCT", product=p, title=p.title, quantity=qty, unit_price=price, amount=_q(price * qty))
    _move(p, "SALE", -qty, user, reason=f"Invoice {inv.reference}", invoice=inv, unit_cost=p.cost)
    return []


def add_line(data, user):
    inv = _invoice(data, user)
    if not inv:
        return ["Invoice not found"], None
    if inv.status != "OPEN" and not (inv.status == "PAID" and inv.appointment_id and inv.appointment.status in LIVE):
        return ["This bill is closed"], None
    with transaction.atomic():
        if data.get("service"):
            x = sm.SalonService.objects.filter(id=data.get("service"), entity=inv.entity).first()
            if not x:
                return ["Service not found"], None
            sm.InvoiceLine.objects.create(invoice=inv, kind="SERVICE", service=x, title=x.title, quantity=1, unit_price=x.price, amount=_q(x.price))
        else:
            p = sm.SalonProduct.objects.select_for_update().filter(id=data.get("product"), entity=inv.entity).first() if data.get("product") else None
            qty = _d(data.get("quantity"), "1")
            if not p:
                return ["Pick a product"], None
            if qty is None or qty <= 0:
                return ["How many?"], None
            errors = _add_product_line(inv, p, qty, user)
            if errors:
                return errors, None
        _recalc(inv)
    return [], inv


def void_line(data, user):
    line = sm.InvoiceLine.objects.filter(id=data.get("line"), invoice__entity=user.entity).select_related("invoice", "product").first() if data.get("line") else None
    if not line:
        return ["Line not found"], None
    inv = line.invoice
    if line.is_void:
        return [], inv
    if inv.status == "CANCELLED":
        return ["This bill is cancelled"], None
    # Removing a line must not leave the client having paid more than the bill.
    if paid_amount(inv) > Decimal(inv.total or 0) - Decimal(line.amount):
        return ["The client has paid for this already — it can't be removed"], None
    with transaction.atomic():
        line.is_void = True
        line.save(update_fields=["is_void"])
        if line.product_id:
            _move(line.product, "VOID", Decimal(line.quantity), user, reason=f"Removed from {inv.reference}", invoice=inv)
        _recalc(inv)
    return [], inv


def new_sale(data, user):
    """Products sold on their own (no appointment): one bill. Returns (errors, invoice)."""
    draft = str(data.get("draft_id") or "").strip()[:120]
    if draft:
        done = sm.SalonInvoice.objects.filter(entity=user.entity, draft_id=draft).first()
        if done:
            return [], done
    items = data.get("items") or []
    if not items:
        return ["Add at least one product"], None
    with transaction.atomic():
        inv = sm.SalonInvoice.objects.create(
            entity=user.entity, owner=user, reference=_new_ref("SI"), draft_id=draft or None,
            customer_name=str(data.get("customer_name") or "").strip()[:120] or "Walk-in",
            customer_phone=str(data.get("customer_phone") or "").strip()[:56] or None,
        )
        for i in items:
            p = sm.SalonProduct.objects.select_for_update().filter(id=i.get("product"), entity=user.entity).first() if isinstance(i, dict) else None
            qty = _d(i.get("quantity") if isinstance(i, dict) else None, "1")
            if not p:
                transaction.set_rollback(True)
                return ["A product on this sale isn't in your stock list"], None
            if qty is None or qty <= 0:
                transaction.set_rollback(True)
                return [f"Quantity for {p.title} must be more than 0"], None
            errors = _add_product_line(inv, p, qty, user)
            if errors:
                transaction.set_rollback(True)
                return errors, None
        _recalc(inv)
    return [], inv


def invoices(data, user):
    qs = sm.SalonInvoice.objects.filter(entity=user.entity).select_related("entity", "appointment").prefetch_related("lines")
    scope = str(data.get("scope") or "open")
    if scope == "paid":
        return qs.filter(status="PAID").order_by("-paid_at")[:200]
    if scope == "all":
        return qs.order_by("-created")[:300]
    return qs.filter(status="OPEN", total__gt=0).order_by("-created")[:300]


# ================================================================ payments

def pay_mobile_money(data, user):
    """Mobile money prompt for what's due — into the WaziPOS collection account. Returns (errors, payment)."""
    from authentication.utils.utils import generate_reference_number, use_reference_number
    from payments.models import PaymentMethods
    from payments.utils.system_till import push_to_seller

    inv = _invoice(data, user, staff_only=False)
    if not inv:
        return ["Bill not found"], None
    if inv.status == "CANCELLED":
        return ["This bill was cancelled"], None
    due = amount_due(inv)
    if due <= 0:
        _sync_paid(inv)
        return ["This bill is already paid"], None
    phone = str(data.get("mobile_money_phone") or "").strip()
    if not phone:
        return ["Enter the mobile money number to charge"], None
    method = PaymentMethods.objects.filter(title="MOBILE MONEY").first()
    if not method:
        return ["Mobile money isn't set up"], None
    reference = generate_reference_number(inv.entity, user)
    errors, result, telco = push_to_seller(inv.entity, reference, math.ceil(due), phone, description=f"{inv.entity.title}"[:60])
    if errors:
        return errors, None
    payment = sm.SalonPayment.objects.create(
        entity=inv.entity, owner=user, invoice=inv, payment_method=method, reference_number=reference,
        psp_reference_number=str((result or {}).get("ref") or "")[:50], status="PENDING", description="Waiting for PIN entry.",
        amount=math.ceil(due), currency="KES", telco_name=(telco or "")[:28],
    )
    use_reference_number(reference)
    return [], payment


def refresh_payment(data, user):
    from payments.utils.system_till import PENDING_TIMEOUT_MINUTES, fetch_transaction

    p = sm.SalonPayment.objects.filter(reference_number=data.get("reference")).select_related("invoice").first() if data.get("reference") else None
    if not p:
        return ["Payment not found"], None
    inv = p.invoice
    if getattr(user, "entity_id", None) != inv.entity_id and user.id not in (inv.customer_id, p.owner_id):
        return ["Payment not found"], None
    if p.status == "PENDING":
        if p.created < timezone.now() - timedelta(minutes=PENDING_TIMEOUT_MINUTES):
            p.status, p.description = "FAILED", "Payment expired (no PIN entered)."
            p.save()
        else:
            tx = fetch_transaction(p.reference_number)
            st = (tx or {}).get("status")
            if st and st != "PENDING":
                with transaction.atomic():
                    p = sm.SalonPayment.objects.select_for_update().select_related("invoice").get(id=p.id)
                    if p.status == "PENDING":
                        p.status = "SUCCESS" if st == "SUCCESS" else "FAILED"
                        p.description = str(tx.get("description") or p.description)[:256]
                        p.provider_reference_num = str(tx.get("providerRef") or "")[:50]
                        p.save()
                        if p.status == "SUCCESS":
                            _sync_paid(p.invoice)
    return [], p


def record_payment(data, user):
    """Staff take cash / card / bank at the counter for what's due. Returns (errors, invoice)."""
    from payments.models import PaymentMethods

    inv = _invoice(data, user)
    if not inv:
        return ["Bill not found"], None
    due = amount_due(inv)
    if due <= 0:
        return ["This bill is already paid"], None
    method = (PaymentMethods.objects.filter(id=data.get("payment_method")).first() if data.get("payment_method") else None) or PaymentMethods.objects.filter(title="CASH").first()
    if not method:
        return ["Pick a payment method"], None
    if str(method.title).upper() in ("CREDIT", "MOBILE MONEY"):
        return ["Record cash, card or bank here — use the mobile money prompt for mobile money"], None
    sm.SalonPayment.objects.create(
        entity=inv.entity, owner=user, invoice=inv, payment_method=method, reference_number=f"CASH{secrets.token_hex(4).upper()}",
        status="SUCCESS", description=f"{method.title} at the counter"[:256], amount=due, currency="KES", is_settled=True,
    )
    _sync_paid(inv)
    inv.refresh_from_db()
    return [], inv


# ================================================================ dashboard

def summary(user):
    e = user.entity
    today = timezone.localdate()
    start = _aware(today, time.min)
    todays = sm.Appointment.objects.filter(entity=e, starts_at__gte=start, starts_at__lt=start + timedelta(days=1))
    paid_today = sm.SalonPayment.objects.filter(entity=e, status="SUCCESS", created__gte=start)
    return {
        "today": today.isoformat(),
        "appointments_today": todays.exclude(status__in=("CANCELLED",)).count(),
        "waiting": todays.filter(status__in=("BOOKED", "CONFIRMED")).count(),
        "in_service": todays.filter(status="IN_SERVICE").count(),
        "to_confirm": sm.Appointment.objects.filter(entity=e, status="BOOKED", starts_at__gte=timezone.now()).count(),
        "takings_today": str(_q(sum((p.amount for p in paid_today), Decimal("0")))),
        "open_bills": sm.SalonInvoice.objects.filter(entity=e, status="OPEN", total__gt=0).count(),
        "low_stock": sum(1 for p in sm.SalonProduct.objects.filter(entity=e, is_available=True) if Decimal(p.stock or 0) <= Decimal(p.reorder_level or 0)),
    }


def _bill_tax(seller, amount):
    """VAT inside a bill's prices, for receipts (taxes/invoices.py)."""
    from taxes.invoices import bill_tax

    return bill_tax(seller, amount)
