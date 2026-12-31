# farms/accounts.py — regular customers who take produce on a standing order and pay monthly.
#
#   Customers   name + phone (encrypted), route, bill day (1-28), days to pay, credit limit,
#               "hold the round after N days overdue", standing lines (produce × qty × weekdays,
#               agreed price or the produce's price).
#   Round       today's drops from the standing lines (held / paused customers flagged); staff
#               tick them off (quantities editable) or mark a stop not delivered with the reason
#               and a note. Every drop keeps the subscription quantity that day; a missed or short
#               drop carries what's owed into the next round (double milk tomorrow), unless the
#               customer doesn't want it. Each delivered drop is a FarmDelivery: the produce
#               leaves the store at once (FarmProduceMove SALE, mirrored to its stock line), and
#               counts as a sale that day in the farm's sales, project P&L and balance sheet.
#   Bills       on the customer's bill day (celery farm_monthly_bills, 07:00) every unbilled drop
#               before today becomes one FarmBill, due bill day + pay_within_days; any credit
#               the customer has is used first. "Bill now" does the same by hand.
#   Payments    booked by the farm's people (M-Pesa, cash, bank): oldest open bill first, anything
#               over kept as credit for the next bill.
#   Reminders   (celery farm_bill_reminders, 09:00; user rule 2026-12-12: "reminder messages sent
#               to them on default or failure to pay by due date"): SMS (+ email when the customer
#               is a WaziPOS user) 3 days before the due date, on it, then 1, 3, 7, 14, 21 and 30
#               days overdue and every 14 days after; each stage once (FarmBill.reminder_stage).
#               The farm's admins get one email a day listing bills that fell overdue and
#               customers put on hold. Staff can also send one by hand (12-hour cooldown).
#   SMS go through core.utils.send_sms like the shops' credit-order reminders.

import logging
from datetime import date, timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from farms.models import (
    FarmBill, FarmBillingSettings, FarmCustomer, FarmCustomerLine, FarmCustomerPayment, FarmDelivery, FarmProduce,
    FarmProduceMove,
)
from farms.services import (
    ZERO, FarmError, _bool, _choice, _date, _dec, _employee, _employee_of, _farm, _get, _is_admin, _mirror, _money,
    _q2, _q3, _str,
)

log = logging.getLogger(__name__)

STAGES_BEFORE = {-3: "D-3", 0: "DUE"}
OVERDUE_STEPS = (1, 3, 7, 14, 21, 30)
MANUAL_COOLDOWN = timedelta(hours=12)
KINDS = ("HOUSEHOLD", "HOTEL", "RESTAURANT", "SCHOOL", "HOSPITAL", "SHOP", "OFFICE", "OTHER")


def _d(v):
    return Decimal(str(v or 0))


def settings_for(e):
    s, _ = FarmBillingSettings.objects.get_or_create(entity=e)
    return s


def _kes(v):
    return f"KES {_d(v):,.0f}" if _d(v) == _d(v).to_integral_value() else f"KES {_d(v):,.2f}"


# ---------------------------------------------------------------- balances

def _open_bills(c):
    return FarmBill.objects.filter(customer=c, status="OPEN").order_by("due_on", "created")


def _unbilled(c):
    return FarmDelivery.objects.filter(customer=c, bill__isnull=True, status="DELIVERED")


def account_of(c, today=None):
    """What the customer owes now: open bills (overdue part) + drops not billed yet − credit."""
    today = today or timezone.localdate()
    billed = overdue = ZERO
    oldest_overdue = None
    for b in _open_bills(c):
        left = _d(b.amount) - _d(b.paid)
        billed += left
        if b.due_on < today and left > 0:
            overdue += left
            oldest_overdue = oldest_overdue or b.due_on
    unbilled = _d(_unbilled(c).aggregate(s=Sum("amount"))["s"])
    days_overdue = (today - oldest_overdue).days if oldest_overdue else 0
    held = bool(c.hold_after_days and days_overdue >= c.hold_after_days)
    owes = billed + unbilled - _d(c.credit)
    over_limit = bool(_d(c.credit_limit) and owes > _d(c.credit_limit))
    return {"billed": billed, "unbilled": unbilled, "overdue": overdue, "days_overdue": days_overdue,
            "credit": _d(c.credit), "owes": owes, "held": held, "over_limit": over_limit}


def _next_bill_day(c, today):
    day = min(max(int(c.bill_day or 1), 1), 28)
    d = date(today.year, today.month, day)
    if d <= today:
        m = today.month % 12 + 1
        d = date(today.year + (1 if m == 1 else 0), m, day)
    return d


def line_out(l):
    price = l.unit_price if l.unit_price is not None else l.produce.unit_price
    return {"id": str(l.pk), "produce": {"id": str(l.produce_id), "title": l.produce.title, "unit": l.produce.unit},
            "quantity": _q3(l.quantity), "days": l.days, "unit_price": _q2(price),
            "agreed_price": _q2(l.unit_price) if l.unit_price is not None else None, "note": l.note}


def customer_out(c, full=False, today=None):
    today = today or timezone.localdate()
    a = account_of(c, today)
    out = {
        "id": str(c.pk), "name": c.name, "phone": c.phone, "kind": c.kind, "address": c.address, "route": c.route,
        "latitude": float(c.latitude) if c.latitude is not None else None,
        "longitude": float(c.longitude) if c.longitude is not None else None,
        "bill_day": c.bill_day, "pay_within_days": c.pay_within_days, "credit_limit": _q2(c.credit_limit),
        "hold_after_days": c.hold_after_days, "status": c.status, "status_label": c.get_status_display(),
        "reminders_on": c.reminders_on, "started_on": c.started_on.isoformat() if c.started_on else None, "notes": c.notes,
        "is_user": bool(c.user_id), "next_bill_on": _next_bill_day(c, today).isoformat(),
        "lines": [line_out(l) for l in c.lines.select_related("produce").all()],
        "owes": _q2(a["owes"]), "billed": _q2(a["billed"]), "unbilled": _q2(a["unbilled"]), "overdue": _q2(a["overdue"]),
        "days_overdue": a["days_overdue"], "credit": _q2(a["credit"]), "held": a["held"], "over_limit": a["over_limit"],
    }
    if full:
        out["bills"] = [bill_out(b) for b in c.bills.all()[:24]]
        out["deliveries"] = [delivery_out(x) for x in c.deliveries.select_related("produce").all()[:120]]
        out["payments"] = [payment_out(p) for p in c.payments.all()[:60]]
    return out


def bill_out(b, today=None):
    today = today or timezone.localdate()
    left = _d(b.amount) - _d(b.paid)
    late = (today - b.due_on).days if b.status == "OPEN" and left > 0 and b.due_on < today else 0
    return {"id": str(b.pk), "number": b.number, "customer": {"id": str(b.customer_id), "name": b.customer.name, "phone": b.customer.phone},
            "period_from": b.period_from.isoformat(), "period_to": b.period_to.isoformat(), "issued_on": b.issued_on.isoformat(),
            "due_on": b.due_on.isoformat(), "amount": _q2(b.amount), "paid": _q2(b.paid), "balance": _q2(max(left, ZERO)),
            "status": b.status, "status_label": "Overdue" if late else b.get_status_display(), "days_overdue": late,
            "reminders_sent": b.reminders_sent, "reminder_stage": b.reminder_stage,
            "last_reminder_at": b.last_reminder_at.isoformat() if b.last_reminder_at else None}


def delivery_out(x):
    return {"id": str(x.pk), "customer": str(x.customer_id), "produce": {"id": str(x.produce_id), "title": x.produce.title, "unit": x.produce.unit},
            "status": x.status, "status_label": x.get_status_display(), "reason": x.reason, "reason_label": x.get_reason_display() if x.reason else "",
            "ordered": _q3(x.ordered_quantity), "carried_in": _q3(x.carried_in), "carry_forward": _q3(x.carry_forward),
            "quantity": _q3(x.quantity), "unit_price": _q2(x.unit_price), "amount": _q2(x.amount),
            "delivered_on": x.delivered_on.isoformat(), "recorded_at": x.created.isoformat() if x.created else None,
            "billed": bool(x.bill_id), "note": x.note}


def payment_out(p):
    return {"id": str(p.pk), "amount": _q2(p.amount), "method": p.method, "method_label": p.get_method_display(),
            "reference": p.reference, "paid_on": p.paid_on.isoformat(), "allocations": p.allocations, "note": p.note}


# ---------------------------------------------------------------- customers

def get_customers(user, data):
    e = _farm(user)
    today = timezone.localdate()
    qs = FarmCustomer.objects.filter(entity=e)
    status = str(data.get("status") or "").upper()
    if status in dict(FarmCustomer.Status.choices):
        qs = qs.filter(status=status)
    elif not _bool(data.get("all")):
        qs = qs.exclude(status="STOPPED")
    q = _str(data.get("q"), 60)
    if q:
        qs = qs.filter(Q(name__icontains=q) | Q(phone=q) | Q(route__icontains=q) | Q(address__icontains=q))
    rows = [customer_out(c, today=today) for c in qs.prefetch_related("lines__produce")[:500]]
    if _bool(data.get("owing")):
        rows = [r for r in rows if _d(r["owes"]) > 0]
    rows.sort(key=lambda r: (-r["days_overdue"], r["route"], r["name"].lower()))
    owed = sum((_d(r["owes"]) for r in rows if _d(r["owes"]) > 0), ZERO)
    overdue = sum((_d(r["overdue"]) for r in rows), ZERO)
    s = settings_for(e)
    return {"customers": rows, "total_owed": _q2(owed), "total_overdue": _q2(overdue),
            "defaulters": sum(1 for r in rows if r["days_overdue"] > 0), "routes": sorted({r["route"] for r in rows if r["route"]}),
            "kinds": list(KINDS), "settings": {"pay_instructions": s.pay_instructions, "sms_bills": s.sms_bills, "sms_reminders": s.sms_reminders}}


def get_customer(user, data):
    e = _farm(user)
    return customer_out(_get(FarmCustomer, e, data.get("customer"), "Customer"), full=True)


def _lines(e, c, rows):
    if not isinstance(rows, list):
        raise FarmError("Standing order lines must be a list")
    keep = []
    for r in rows:
        r = r or {}
        p = _get(FarmProduce, e, r.get("produce"), "Produce")
        qty = _dec(r.get("quantity"), f"quantity of {p.title} each time", Decimal("0.001"))
        days = "".join(sorted({ch for ch in str(r.get("days") or "1234567") if ch in "1234567"})) or "1234567"
        price = _money(r.get("unit_price"), f"price of {p.title}", required=False) if r.get("unit_price") not in (None, "") else None
        line = FarmCustomerLine.objects.filter(customer=c, pk=str(r.get("id") or "") or None).first() if r.get("id") else None
        line = line or FarmCustomerLine(customer=c)
        line.produce, line.quantity, line.days, line.unit_price, line.note = p, qty, days, price, _str(r.get("note"), 120)
        line.save()
        keep.append(line.pk)
    FarmCustomerLine.objects.filter(customer=c).exclude(pk__in=keep).delete()


def save_customer(user, data):
    e = _farm(user, admin=True)
    c = _get(FarmCustomer, e, data.get("customer"), "Customer") if data.get("customer") else FarmCustomer(entity=e, owner=user)
    new = c._state.adding
    if new or "name" in data:
        c.name = _str(data.get("name"), 120)
    if not c.name:
        raise FarmError("Enter the customer's name")
    if new or "phone" in data:
        from core.utils import normalize_phone

        phone = normalize_phone(data.get("phone"))
        if not phone:
            raise FarmError("Enter the customer's phone number (reminders go to it)")
        c.phone = phone
    for f, n in (("kind", 20), ("address", 200), ("route", 60)):
        if f in data:
            setattr(c, f, _str(data.get(f), n).upper() if f == "kind" else _str(data.get(f), n))
    for f in ("latitude", "longitude"):
        if f in data:
            v = data.get(f)
            setattr(c, f, Decimal(str(round(float(v), 6))) if v not in (None, "") else None)
    if "bill_day" in data or new:
        day = int(_dec(data.get("bill_day") or 1, "bill day", Decimal("1"), places="1"))
        if day > 28:
            raise FarmError("Pick a bill day from 1 to 28 (every month has it)")
        c.bill_day = day
    if "pay_within_days" in data:
        c.pay_within_days = int(_dec(data.get("pay_within_days") or 0, "days to pay", places="1"))
    if "credit_limit" in data:
        c.credit_limit = _money(data.get("credit_limit"), "credit limit", required=False) or ZERO
    if "hold_after_days" in data:
        c.hold_after_days = int(_dec(data.get("hold_after_days") or 0, "hold after days", places="1"))
    if "status" in data:
        c.status = _choice(data.get("status"), FarmCustomer.Status.choices, c.status or "ACTIVE")
    if "reminders_on" in data:
        c.reminders_on = _bool(data.get("reminders_on"))
    c.started_on = _date(data.get("started_on"), c.started_on or timezone.localdate())
    if "notes" in data:
        c.notes = str(data.get("notes") or "")[:2000]
    if new:
        from authentication.models import Users

        c.user = Users.objects.filter(phone=c.phone).first()  # a WaziPOS user also gets bills and reminders by email
    if new and not (isinstance(data.get("lines"), list) and data.get("lines")):
        raise FarmError("Add what they take: the produce, the quantity each time and the days")
    with transaction.atomic():
        c.save()
        if "lines" in data:
            _lines(e, c, data.get("lines"))
    return customer_out(c, full=True)


def save_billing_settings(user, data):
    e = _farm(user, admin=True)
    s = settings_for(e)
    if "pay_instructions" in data:
        s.pay_instructions = _str(data.get("pay_instructions"), 160)
    for f in ("sms_bills", "sms_reminders"):
        if f in data:
            setattr(s, f, _bool(data.get(f)))
    s.save()
    return {"pay_instructions": s.pay_instructions, "sms_bills": s.sms_bills, "sms_reminders": s.sms_reminders}


# ---------------------------------------------------------------- the round and deliveries

def _carried(c, produce_id, on):
    """What earlier misses / short drops left owed for this produce, going into `on`."""
    last = (FarmDelivery.objects.filter(customer=c, produce_id=produce_id, delivered_on__lt=on)
            .order_by("-delivered_on", "-created").only("carry_forward").first())
    return _d(last.carry_forward) if last else ZERO


def _due_items(c, on):
    """{produce id: (line or None, ordered that day, carried in)} for a customer's stop on a day."""
    wd = str(on.isoweekday())
    out = {}
    for l in c.lines.all():
        ordered = _d(l.quantity) if wd in l.days else ZERO
        carried = _carried(c, l.produce_id, on)
        if ordered or carried:
            out[str(l.produce_id)] = (l, ordered, carried)
    return out


def get_round(user, data):
    """A day's stops from the standing orders: what each customer is owed (subscription + make-up
    from earlier misses), and what was delivered or missed (with why)."""
    e = _farm(user)
    on = _date(data.get("day"), timezone.localdate())
    done = {}
    for x in FarmDelivery.objects.filter(entity=e, delivered_on=on).select_related("produce").order_by("created"):
        done.setdefault((str(x.customer_id), str(x.produce_id)), []).append(x)
    stops = []
    for c in FarmCustomer.objects.filter(entity=e).exclude(status="STOPPED").prefetch_related("lines__produce"):
        due = _due_items(c, on)
        extra = [k[1] for k in done if k[0] == str(c.pk) and k[1] not in due]
        if not due and not extra:
            continue
        a = account_of(c, on)
        items = []
        for pid, (l, ordered, carried) in due.items():
            rec = done.get((str(c.pk), pid), [])
            price = l.unit_price if l.unit_price is not None else l.produce.unit_price
            items.append({"line": str(l.pk), "produce": {"id": pid, "title": l.produce.title, "unit": l.produce.unit, "in_store": _q3(l.produce.quantity)},
                          "ordered": _q3(ordered), "carried_in": _q3(carried), "quantity": _q3(ordered + carried),
                          "unit_price": _q2(price), "records": [delivery_out(x) for x in rec],
                          "delivered": [delivery_out(x) for x in rec if x.status == "DELIVERED"]})
        for pid in extra:
            rec = done[(str(c.pk), pid)]
            p = rec[0].produce
            items.append({"line": None, "produce": {"id": pid, "title": p.title, "unit": p.unit, "in_store": _q3(p.quantity)},
                          "ordered": "0", "carried_in": "0", "quantity": "0", "unit_price": _q2(rec[0].unit_price),
                          "records": [delivery_out(x) for x in rec], "delivered": [delivery_out(x) for x in rec if x.status == "DELIVERED"]})
        recorded = [i for i in items if i["records"]]
        missed = [r for i in items for r in i["records"] if r["status"] == "MISSED"]
        stops.append({"customer": {"id": str(c.pk), "name": c.name, "phone": c.phone, "address": c.address, "route": c.route,
                                   "status": c.status, "owes": _q2(a["owes"]), "days_overdue": a["days_overdue"],
                                   "held": a["held"], "over_limit": a["over_limit"]},
                      "items": items, "done": len(recorded) == len(items),
                      "state": "MISSED" if missed and len(recorded) == len(items) and not any(i["delivered"] for i in items)
                      else "DELIVERED" if len(recorded) == len(items) else "PARTLY" if recorded else "TO_DO",
                      "missed": missed})
    stops.sort(key=lambda s: (s["customer"]["route"], s["customer"]["name"].lower()))
    need = {}
    for s in stops:
        if s["customer"]["status"] != "ACTIVE" or s["customer"]["held"]:
            continue
        for i in s["items"]:
            if i["line"] and not i["records"]:
                row = need.setdefault(i["produce"]["id"], {"produce": i["produce"]["title"], "unit": i["produce"]["unit"],
                                                           "quantity": ZERO, "in_store": i["produce"]["in_store"]})
                row["quantity"] += _d(i["quantity"])
    return {"day": on.isoformat(), "stops": stops,
            "to_load": [{**r, "quantity": _q3(r["quantity"])} for r in need.values()],
            "routes": sorted({s["customer"]["route"] for s in stops if s["customer"]["route"]}),
            "reasons": [{"key": k, "label": v} for k, v in FarmDelivery.Reason.choices],
            "summary": {"stops": len(stops), "delivered": sum(1 for s in stops if s["state"] == "DELIVERED"),
                        "missed": sum(1 for s in stops if s["state"] == "MISSED"), "to_do": sum(1 for s in stops if s["state"] in ("TO_DO", "PARTLY"))}}


def _deliver(e, user, c, produce, qty, price, on, *, line=None, ordered=ZERO, carried=ZERO, carry=True, employee=None, note=""):
    owed = ordered + carried
    with transaction.atomic():
        p = FarmProduce.objects.select_for_update().get(pk=produce.pk)
        if qty > _d(p.quantity):
            raise FarmError(f"Only {_q3(p.quantity)} {p.unit} of {p.title} in the store: record the milking / harvest first, "
                            "or mark the drop as not delivered (not enough in the store)")
        # A missed drop recorded earlier the same day becomes this delivery.
        FarmDelivery.objects.filter(customer=c, produce=p, delivered_on=on, status="MISSED").delete()
        x = FarmDelivery.objects.create(
            entity=e, owner=user, customer=c, produce=p, line=line, status="DELIVERED",
            ordered_quantity=ordered, carried_in=carried, quantity=qty,
            carry_forward=max(owed - qty, ZERO) if carry else ZERO,
            unit_price=price, amount=(qty * price).quantize(Decimal("0.01")), delivered_on=on,
            employee=employee, note=note[:200], by=user)
        p.quantity = _d(p.quantity) - qty
        p.save(update_fields=["quantity", "updated"])
        FarmProduceMove.objects.create(produce=p, kind="SALE", quantity=-qty, reference=f"delivery:{x.pk}"[:64],
                                       note=f"Delivered to {c.name}"[:300], by=user)
    _mirror("PRODUCE", p, "SALE", user, reference=str(x.pk)[:12], note="Delivery to a monthly customer")
    return x


def _stop_checks(user, e, c, on, data):
    if c.status == "STOPPED":
        raise FarmError(f"{c.name}'s account is stopped: restart it first")
    if on > timezone.localdate():
        raise FarmError("That day hasn't come yet")
    if on < timezone.localdate() - timedelta(days=7) and not _is_admin(user, e):
        raise FarmError("Only the farm's admins can record drops more than a week back")


def record_delivery(user, data):
    """Delivered: {customer, day?, items: [{produce, quantity, note?, carry?}]}.

    Each item records the subscription quantity that day and any make-up carried in, so the
    rider may bring double after a missed day. Bringing less leaves the rest owed for the next
    round (unless carry is false: the customer didn't want it)."""
    e = _farm(user)
    c = _get(FarmCustomer, e, data.get("customer"), "Customer")
    on = _date(data.get("day"), timezone.localdate())
    _stop_checks(user, e, c, on, data)
    a = account_of(c, on)
    if a["held"] and not _bool(data.get("despite_hold")):
        raise FarmError(f"{c.name} is on hold: {_kes(a['overdue'])} has been overdue for {a['days_overdue']} days",
                        ["Record the payment first, or deliver anyway (the farm's admins can)"])
    if a["held"] and not _is_admin(user, e):
        raise FarmError("Only the farm's admins can deliver to a customer on hold")
    items = data.get("items")
    if not isinstance(items, list) or not items:
        raise FarmError("Add what was delivered")
    due = _due_items(c, on)
    lines = {str(l.produce_id): l for l in c.lines.all()}
    employee = _employee(e, data.get("employee")) or _employee_of(user, e)
    made = []
    for it in items:
        it = it or {}
        p = _get(FarmProduce, e, it.get("produce"), "Produce")
        qty = _dec(it.get("quantity"), f"quantity of {p.title}", Decimal("0"))
        if qty <= 0:
            continue
        line, ordered, carried = due.get(str(p.pk), (lines.get(str(p.pk)), ZERO, _carried(c, p.pk, on)))
        if it.get("unit_price") not in (None, "") and _is_admin(user, e):
            price = _money(it.get("unit_price"), f"price of {p.title}")
        else:
            price = line.unit_price if line is not None and line.unit_price is not None else _d(p.unit_price)
        if price <= 0:
            raise FarmError(f"Set a price for {p.title} (on the produce or the customer's standing order) first")
        # Ticking the round twice never delivers twice; a second drop the same day is asked for explicitly.
        if FarmDelivery.objects.filter(customer=c, produce=p, delivered_on=on, status="DELIVERED").exists() and not _bool(it.get("again")):
            continue
        made.append(_deliver(e, user, c, p, qty, price, on, line=line, ordered=ordered, carried=carried,
                             carry=_bool(it.get("carry", True)), employee=employee, note=_str(it.get("note") or data.get("note"), 200)))
    if not made:
        raise FarmError("Nothing new to record: already delivered that day, or every quantity was 0")
    a = account_of(c, on)
    warn = []
    for x in made:
        if _d(x.carry_forward) > 0:
            warn.append(f"{_q3(x.carry_forward)} {x.produce.unit} of {x.produce.title} is still owed: it is added to the next round.")
    if a["over_limit"]:
        warn.append(f"{c.name} now owes {_kes(a['owes'])}, over the {_kes(c.credit_limit)} limit.")
    return {"deliveries": [delivery_out(x) for x in made], "customer": customer_out(c), "warnings": warn}


def record_missed(user, data):
    """Not delivered: {customer, day?, reason, note?, carry? (default yes: bring it next time), produce? [ids]}.

    Every item due that day (or the ones named) is recorded as missed with its quantity owed; with
    carry the next round asks for it on top of the usual (e.g. double milk tomorrow)."""
    e = _farm(user)
    c = _get(FarmCustomer, e, data.get("customer"), "Customer")
    on = _date(data.get("day"), timezone.localdate())
    _stop_checks(user, e, c, on, data)
    reason = str(data.get("reason") or "").upper()
    if reason not in dict(FarmDelivery.Reason.choices):
        raise FarmError("Say why it wasn't delivered")
    note = _str(data.get("note"), 200)
    if reason == "OTHER" and not note:
        raise FarmError("Add a note saying why it wasn't delivered")
    carry = _bool(data.get("carry", True))
    only = {str(x) for x in (data.get("produce") or [])} if isinstance(data.get("produce"), list) else None
    due = _due_items(c, on)
    employee = _employee(e, data.get("employee")) or _employee_of(user, e)
    made = []
    with transaction.atomic():
        for pid, (line, ordered, carried) in due.items():
            if only is not None and pid not in only:
                continue
            if FarmDelivery.objects.filter(customer=c, produce_id=pid, delivered_on=on).exists():
                continue  # already delivered or already marked
            price = line.unit_price if line.unit_price is not None else _d(line.produce.unit_price)
            made.append(FarmDelivery.objects.create(
                entity=e, owner=user, customer=c, produce=line.produce, line=line, status="MISSED", reason=reason,
                ordered_quantity=ordered, carried_in=carried, quantity=ZERO,
                carry_forward=(ordered + carried) if carry else ZERO,
                unit_price=_d(price), amount=ZERO, delivered_on=on, employee=employee, note=note, by=user))
    if not made:
        raise FarmError("Nothing to mark: every item for that day is already recorded")
    owed = "; ".join(f"{_q3(x.carry_forward)} {x.produce.unit} {x.produce.title}" for x in made if _d(x.carry_forward) > 0)
    return {"deliveries": [delivery_out(x) for x in made], "customer": customer_out(c),
            "note": f"To bring on the next round: {owed}." if owed else "Not carried forward: the next round is the usual quantity."}


def clear_carry(user, data):
    """Drop what a customer is still owed for a produce (they no longer want the make-up)."""
    e = _farm(user, admin=True)
    c = _get(FarmCustomer, e, data.get("customer"), "Customer")
    p = _get(FarmProduce, e, data.get("produce"), "Produce")
    last = FarmDelivery.objects.filter(customer=c, produce=p).order_by("-delivered_on", "-created").first()
    if last is None or _d(last.carry_forward) <= 0:
        raise FarmError("Nothing is owed to carry forward")
    last.carry_forward = ZERO
    last.note = (f"{last.note} · " if last.note else "") + "make-up dropped"
    last.save(update_fields=["carry_forward", "note"])
    return {"customer": customer_out(c)}


def remove_delivery(user, data):
    """Undo a drop entered by mistake (not once billed): the produce goes back to the store.
    A missed-drop mark can be undone by whoever made it, the same day."""
    e = _farm(user)
    x = _get(FarmDelivery, e, data.get("delivery"), "Delivery")
    own_miss = x.status == "MISSED" and x.by_id == user.pk and x.delivered_on == timezone.localdate()
    if not (_is_admin(user, e) or own_miss):
        raise FarmError("Only the farm's admins can remove a delivery")
    if x.bill_id:
        raise FarmError("This delivery is on a bill already: cancel the bill first")
    if x.status == "MISSED":
        x.delete()
        return {"removed": True}
    with transaction.atomic():
        p = FarmProduce.objects.select_for_update().get(pk=x.produce_id)
        p.quantity = _d(p.quantity) + _d(x.quantity)
        p.save(update_fields=["quantity", "updated"])
        FarmProduceMove.objects.create(produce=p, kind="RESTORE", quantity=x.quantity, reference=f"undo:{x.pk}"[:64],
                                       note="Delivery entered by mistake", by=user)
        x.delete()
    _mirror("PRODUCE", p, "RESTORE", user, note="Delivery undone")
    return {"removed": True}


# ---------------------------------------------------------------- bills

def _number(e, on):
    prefix = f"B{on:%y%m}-"
    n = FarmBill.objects.filter(entity=e, number__startswith=prefix).count() + 1
    while FarmBill.objects.filter(entity=e, number=f"{prefix}{n:04d}").exists():
        n += 1
    return f"{prefix}{n:04d}"


def make_bill(c, on, user=None, notify=True):
    """Bill every unbilled drop before `on` (inclusive of the day before). None when there's nothing to bill."""
    e = c.entity
    with transaction.atomic():
        c = FarmCustomer.objects.select_for_update().get(pk=c.pk)
        drops = list(FarmDelivery.objects.select_for_update().filter(customer=c, bill__isnull=True, delivered_on__lt=on, status="DELIVERED"))
        if not drops:
            return None
        amount = sum((_d(x.amount) for x in drops), ZERO)
        for _ in range(3):
            try:
                with transaction.atomic():
                    b = FarmBill.objects.create(
                        entity=e, owner=user or e.owner, customer=c, number=_number(e, on),
                        period_from=min(x.delivered_on for x in drops), period_to=max(x.delivered_on for x in drops),
                        issued_on=on, due_on=on + timedelta(days=int(c.pay_within_days or 0)), amount=amount, by=user)
                break
            except IntegrityError:
                continue
        else:
            raise FarmError("Couldn't number the bill: try again")
        FarmDelivery.objects.filter(pk__in=[x.pk for x in drops]).update(bill=b)
        use = min(_d(c.credit), amount)
        if use > 0:
            b.paid = use
            b.status = "PAID" if use >= amount else "OPEN"
            b.save(update_fields=["paid", "status", "updated"])
            c.credit = _d(c.credit) - use
            c.save(update_fields=["credit", "updated"])
    if notify:
        _send_bill(b, drops)
    return b


def _lines_text(drops):
    by = {}
    for x in drops:
        row = by.setdefault(x.produce.title, [x.produce.unit, ZERO, ZERO])
        row[1] += _d(x.quantity)
        row[2] += _d(x.amount)
    return [f"{t}: {_q3(q)} {u} = {_kes(a)}" for t, (u, q, a) in by.items()]


def _send_bill(b, drops=None):
    c, e = b.customer, b.entity
    s = settings_for(e)
    drops = drops if drops is not None else list(b.deliveries.select_related("produce"))
    left = _d(b.amount) - _d(b.paid)
    pay = f" {s.pay_instructions}." if s.pay_instructions else ""
    if left <= 0:
        text = f"{e.title}: your bill {b.number} for {b.period_from:%d %b}-{b.period_to:%d %b} is {_kes(b.amount)}, fully covered by your credit. Thank you!"
    else:
        text = (f"{e.title}: your bill {b.number} for {b.period_from:%d %b}-{b.period_to:%d %b} is {_kes(left)}"
                f" ({len(drops)} deliveries). Please pay by {b.due_on:%d %b}.{pay}")

    def run():
        if s.sms_bills and c.reminders_on:
            _sms(c, text)
        if c.user_id:
            _email(c.user, f"Your {e.title} bill {b.number}", [text, "", *_lines_text(drops)])

    _later(run)


# ---------------------------------------------------------------- payments

def _allocate(c, amount):
    """Pay the oldest open bills first; what's left becomes credit. Returns the allocations."""
    out = []
    left = amount
    for b in FarmBill.objects.select_for_update().filter(customer=c, status="OPEN").order_by("due_on", "created"):
        if left <= 0:
            break
        due = _d(b.amount) - _d(b.paid)
        if due <= 0:
            continue
        take = min(due, left)
        b.paid = _d(b.paid) + take
        if b.paid >= _d(b.amount):
            b.status = "PAID"
        b.save(update_fields=["paid", "status", "updated"])
        out.append({"bill": str(b.pk), "number": b.number, "amount": _q2(take)})
        left -= take
    if left > 0:
        c.credit = _d(c.credit) + left
        c.save(update_fields=["credit", "updated"])
        out.append({"credit": _q2(left)})
    return out


def record_payment(user, data):
    e = _farm(user)
    amount = _money(data.get("amount"), "amount")
    if amount <= 0:
        raise FarmError("Enter the amount paid")
    method = _choice(data.get("method"), FarmCustomerPayment.Method.choices, "MOBILE_MONEY")
    ref = _str(data.get("reference"), 60).upper()
    if method == "MOBILE_MONEY" and not ref:
        raise FarmError("Enter the M-Pesa code so the payment can be traced")
    with transaction.atomic():
        c = FarmCustomer.objects.select_for_update().filter(entity=e, pk=str(data.get("customer") or "") or None).first()
        if c is None:
            raise FarmError("Customer not found")
        if ref and FarmCustomerPayment.objects.filter(entity=e, reference=ref).exists():
            raise FarmError(f"Payment {ref} is already recorded")
        p = FarmCustomerPayment.objects.create(entity=e, owner=user, customer=c, amount=amount, method=method, reference=ref,
                                               paid_on=_date(data.get("paid_on"), timezone.localdate()),
                                               note=_str(data.get("note"), 200), by=user)
        p.allocations = _allocate(c, amount)
        p.save(update_fields=["allocations"])
    a = account_of(c)
    text = (f"{e.title}: we received {_kes(amount)}{f' ({ref})' if ref else ''}. Thank you! "
            + (f"Still to pay: {_kes(a['owes'])}." if a["owes"] > 0 else "Your account is fully paid."
               if a["credit"] <= 0 else f"You have {_kes(a['credit'])} credit for your next bill."))
    s = settings_for(e)

    def run():
        if s.sms_bills and c.reminders_on:
            from core.email_layout import sms_receipt

            _sms(c, sms_receipt(text))  # the SMS receipt carries the WaziPOS help line
        if c.user_id:
            _email(c.user, f"Payment received by {e.title}", [text])

    _later(run)
    return {"payment": payment_out(p), "customer": customer_out(c)}


def void_bill(user, data):
    """Cancel a bill made in error: its drops go back to unbilled, money paid on it becomes credit."""
    e = _farm(user, admin=True)
    with transaction.atomic():
        b = FarmBill.objects.select_for_update().filter(entity=e, pk=str(data.get("bill") or "") or None).first()
        if b is None:
            raise FarmError("Bill not found")
        if b.status == "VOID":
            raise FarmError("This bill is already cancelled")
        c = FarmCustomer.objects.select_for_update().get(pk=b.customer_id)
        if _d(b.paid) > 0:
            c.credit = _d(c.credit) + _d(b.paid)
            c.save(update_fields=["credit", "updated"])
        b.deliveries.update(bill=None)
        b.status = "VOID"
        b.save(update_fields=["status", "updated"])
    return {"bill": bill_out(b), "customer": customer_out(c)}


def bill_now(user, data):
    """Bill a customer's unbilled drops up to today, out of turn."""
    e = _farm(user, admin=True)
    c = _get(FarmCustomer, e, data.get("customer"), "Customer")
    b = make_bill(c, timezone.localdate() + timedelta(days=1), user=user)
    if b is None:
        raise FarmError(f"Nothing to bill: {c.name} has no unbilled deliveries")
    return {"bill": bill_out(b), "customer": customer_out(c)}


def get_bills(user, data):
    e = _farm(user)
    today = timezone.localdate()
    qs = FarmBill.objects.filter(entity=e).select_related("customer")
    status = str(data.get("status") or "").upper()
    if status == "OVERDUE":
        qs = qs.filter(status="OPEN", due_on__lt=today)
    elif status in dict(FarmBill.Status.choices):
        qs = qs.filter(status=status)
    if data.get("customer"):
        qs = qs.filter(customer_id=str(data["customer"]))
    rows = [bill_out(b, today) for b in qs.order_by("due_on" if status in ("OPEN", "OVERDUE") else "-issued_on")[:400]]
    return {"bills": rows, "total_open": _q2(sum((_d(r["balance"]) for r in rows if r["status"] == "OPEN"), ZERO))}


def send_reminder(user, data):
    """One reminder now, from the bill's screen (at most every 12 hours)."""
    e = _farm(user)
    b = _get(FarmBill, e, data.get("bill"), "Bill")
    if b.status != "OPEN" or _d(b.amount) - _d(b.paid) <= 0:
        raise FarmError("This bill is paid")
    if b.last_reminder_at and timezone.now() - b.last_reminder_at < MANUAL_COOLDOWN:
        nxt = timezone.localtime(b.last_reminder_at + MANUAL_COOLDOWN)
        raise FarmError(f"A reminder went out recently: you can send another after {nxt:%d %b %H:%M}")
    errors = _remind(b, stage=b.reminder_stage or "MANUAL", today=timezone.localdate(), force=True)
    if errors:
        raise FarmError("The reminder couldn't be sent", errors)
    b.refresh_from_db()
    return {"bill": bill_out(b)}


# ---------------------------------------------------------------- reminders

def _stage(days_to_due):
    """Which reminder is due for a bill `days_to_due` days from its due date (negative = overdue)."""
    if days_to_due in (3, 0):
        return "D-3" if days_to_due == 3 else "DUE"
    late = -days_to_due
    if late < 1:
        return None
    if late <= 30:
        step = max(s for s in OVERDUE_STEPS if s <= late)
        return f"OD{step}"
    return f"OD{30 + 14 * ((late - 30) // 14)}"


def _reminder_text(b, today):
    c, e = b.customer, b.entity
    s = settings_for(e)
    left = _d(b.amount) - _d(b.paid)
    pay = f" {s.pay_instructions}." if s.pay_instructions else ""
    days = (b.due_on - today).days
    if days > 0:
        return f"Reminder from {e.title}: your bill {b.number} of {_kes(left)} is due on {b.due_on:%a %d %b}.{pay}"
    if days == 0:
        return f"{e.title}: your bill {b.number} of {_kes(left)} is due today.{pay} Thank you."
    late = -days
    hold = ""
    if c.hold_after_days and late < c.hold_after_days:
        hold = f" Deliveries pause after {c.hold_after_days} days overdue."
    elif c.hold_after_days:
        hold = " Deliveries are paused until it is paid."
    return (f"{e.title}: your bill {b.number} of {_kes(left)} was due on {b.due_on:%d %b} "
            f"({late} day{'s' if late != 1 else ''} ago). Please pay today.{pay}{hold}")


def _remind(b, stage, today, force=False):
    c = b.customer
    s = settings_for(b.entity)
    text = _reminder_text(b, today)
    errors = []
    sent = False
    if (s.sms_reminders or force) and c.phone:
        err = _sms(c, text)
        errors += err
        sent = sent or not err
    if c.user_id:
        _email(c.user, f"Payment reminder: {b.entity.title} bill {b.number}", [text])
        sent = True
    if sent:
        FarmBill.objects.filter(pk=b.pk).update(reminder_stage=stage[:8], reminders_sent=b.reminders_sent + 1,
                                                last_reminder_at=timezone.now())
    return errors if not sent else []


def run_reminders(today=None):
    """Daily: each open bill gets the reminder its stage calls for, once; admins get a digest."""
    today = today or timezone.localdate()
    digest = {}
    qs = (FarmBill.objects.filter(status="OPEN", due_on__lte=today + timedelta(days=3), entity__is_demo=False,
                                  customer__reminders_on=True)
          .exclude(customer__status="STOPPED").select_related("customer", "entity"))
    sent = 0
    for b in qs.iterator():
        if _d(b.amount) - _d(b.paid) <= 0:
            continue
        stage = _stage((b.due_on - today).days)
        if not stage or stage == b.reminder_stage:
            continue
        if not _remind(b, stage, today):
            sent += 1
        if stage == "OD1" or (b.customer.hold_after_days and (today - b.due_on).days == b.customer.hold_after_days):
            digest.setdefault(b.entity, []).append(b)
    for e, bills in digest.items():
        lines = []
        for b in bills:
            late = (today - b.due_on).days
            held = b.customer.hold_after_days and late >= b.customer.hold_after_days
            lines.append(f"{b.customer.name} ({b.customer.phone}): {b.number} {_kes(_d(b.amount) - _d(b.paid))}, "
                         f"{late} day{'s' if late != 1 else ''} overdue{' — deliveries now on hold' if held else ''}")
        try:
            from core.notify import deliver_to_entity

            deliver_to_entity(e, "Customers who haven't paid", ["These bills are now overdue (reminders were sent):", *lines,
                                                                "", "Farm → Customers shows every balance."], email=True)
        except Exception as ex:  # noqa: BLE001
            log.warning("Farm defaulter digest for %s failed: %s", e.pk, ex)
    return sent


def run_monthly_bills(today=None):
    """Daily: customers whose bill day is today get their bill for every drop before today."""
    today = today or timezone.localdate()
    made = 0
    for c in (FarmCustomer.objects.filter(bill_day=today.day, entity__is_demo=False).exclude(status="STOPPED")
              .select_related("entity")):
        try:
            if make_bill(c, today) is not None:
                made += 1
        except Exception as ex:  # noqa: BLE001 - one customer never stops the rest
            log.warning("Farm bill for customer %s failed: %s", c.pk, ex)
    return made


# ---------------------------------------------------------------- sending

def _later(fn):
    try:
        from core.notify import later

        later(fn)
    except Exception:  # noqa: BLE001
        pass


def _sms(c, text):
    from billing.auto_sms import send  # the farm's free SMS first, then its tokens

    errors = send(c.entity, c.phone, text[:300])
    if errors:
        log.warning("Farm customer SMS to %s failed: %s", c.pk, errors)
    return list(errors or [])


def _email(u, subject, lines):
    if u is None:
        return
    try:
        from core.notify import deliver_to_users

        deliver_to_users([u], subject, lines, email=True, push=True)
    except Exception as ex:  # noqa: BLE001
        log.warning("Farm customer email failed: %s", ex)


# ---------------------------------------------------------------- books

def delivered_value(e, frm=None, to=None, project=None):
    """Drops to monthly customers in the period: {total, by_produce, count} (sales at delivery)."""
    qs = FarmDelivery.objects.filter(entity=e, status="DELIVERED").select_related("produce")
    if frm:
        qs = qs.filter(delivered_on__gte=frm)
    if to:
        qs = qs.filter(delivered_on__lte=to)
    if project is not None:
        qs = qs.filter(produce__project=project)
    by = {}
    total = ZERO
    for x in qs:
        row = by.setdefault(str(x.produce_id), {"produce": x.produce.title, "unit": x.produce.unit, "quantity": ZERO, "amount": ZERO})
        row["quantity"] += _d(x.quantity)
        row["amount"] += _d(x.amount)
        total += _d(x.amount)
    return {"total": total, "by_produce": by, "count": qs.count()}


def receivables(e, as_of):
    """(owed by monthly customers, their advance credit) on a date."""
    delivered = _d(FarmDelivery.objects.filter(entity=e, delivered_on__lte=as_of).aggregate(s=Sum("amount"))["s"])
    paid = _d(FarmCustomerPayment.objects.filter(entity=e, paid_on__lte=as_of).aggregate(s=Sum("amount"))["s"])
    net = delivered - paid
    return (net, ZERO) if net >= 0 else (ZERO, -net)
