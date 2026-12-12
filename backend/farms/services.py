# farms/services.py — the farm console, the worker's view and the Farm produce market.
#
# Who (the current business decides: core/access.py):
#   farm admins   the owner, FarmSuperAdmin role holders (superusers act as one), WaziPOS staff:
#                 everything below, incl. costs, prices, receipts, sales and expenses.
#   farm staff    active employees of the farm (FarmStaff role in the token): see the farm, move
#                 their tasks on, record harvests, issue / return inputs and equipment.
#   buyers        anyone signed in: browse listed produce, get delivery quotes, order, pay by
#                 mobile money (buyers pay mobile money only; the farm's staff take any method).
#
# Console      FarmOverview · GetFarmTeam
# Plots        GetPlots · SavePlot
# Tasks        GetTasks {status?, mine?, plot?} · SaveTask · SetTaskStatus {task, status, notes?}
# Equipment    GetEquipment · SaveEquipment · IssueEquipment {equipment, employee, note?}
#              ReturnEquipment {equipment, condition?, note?} · RepairEquipment {equipment, back?, cost?, note?}
#              RetireEquipment {equipment, note?} · GetEquipmentLog {equipment}
# Inputs       GetInputs · SaveInput · ReceiveInput {item, quantity, unit_cost, supplier?, receipt_number?, record_expense?}
#              IssueInput {item, quantity, employee?, plot?, task?, note?} · ReturnInput {item, quantity, employee?, note?}
#              CountInput {item, quantity, note?} · GetInputLog {item?}
# Produce      GetProduce · SaveProduce (incl. is_listed, unit_price, min_order, image) · RecordHarvest
#              {produce, quantity, plot?, grade?, employee?, harvested_on?} · CountProduce · GetHarvests
# Money        GetFarmSales {from?, to?, project?} (paid shop orders / POS sales of the farm's produce)
#              GetExpenses {from?, to?, project?, category?} · SaveExpense · RemoveExpense
#              (expenses.EntityExpenses, categories expenses.EntityExpenseCategories of the farm)
# Worker       MyFarmWork (my tasks, equipment I hold, inputs issued to me)
#
# Selling reuses the shops: listed produce sits on its stock line (source PRODUCE), so shoppers find
# it from the shops search ("eggs"), order it through the shop front, pay mobile money and get it
# delivered through logistics; the farm's staff sell at the gate with the point of sale. Orders,
# escrow, delivery and payouts are the shop's (retailers.CustomerOrders); the farm's produce count
# follows the line (products/unify.follow_line).

import logging
import secrets
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from core.access import is_entity_super_admin
from farms.models import (
    FarmEquipment, FarmEquipmentMove, FarmHarvest, FarmInput, FarmInputMove, FarmPlot, FarmProduce,
    FarmProduceMove, FarmProject, FarmTask,
)

log = logging.getLogger(__name__)

ENTITY_TYPE = "Farm"
ZERO = Decimal("0")


class FarmError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- who

def _is_admin(user, entity):
    return bool(user.is_staff or entity.owner_id == user.pk or is_entity_super_admin(user, entity))


def _employee_of(user, entity):
    from employees.models import Employees

    return Employees.objects.filter(entity=entity, user=user, is_active="true").first()


def is_farm_staff(user):
    """For the login token: an active employee of a farm (FarmStaff role)."""
    from employees.models import Employees

    # The current business decides (core/access.py): staff of the farm they are working in now.
    return bool(getattr(user, "entity_id", None)) and Employees.objects.filter(
        user=user, is_active="true", entity_id=user.entity_id, entity__entity_type=ENTITY_TYPE).exists()


def _farm(user, admin=False):
    entity = user.entity if getattr(user, "entity_id", None) else None
    if entity is None or entity.entity_type != ENTITY_TYPE:
        raise FarmError("Switch to your farm first")
    if admin and not _is_admin(user, entity):
        raise FarmError("Only the farm's admins can do this")
    if not admin and not (_is_admin(user, entity) or _employee_of(user, entity)):
        raise FarmError("Only the farm's people can do this")
    return entity


# ---------------------------------------------------------------- cleaning

def _dec(v, name, low=ZERO, required=True, places="0.001"):
    if v in (None, ""):
        if required:
            raise FarmError(f"Enter the {name}")
        return None
    try:
        d = Decimal(str(v).replace(",", "").strip()).quantize(Decimal(places))
    except (InvalidOperation, ValueError):
        raise FarmError(f"The {name} must be a number")
    if d < low:
        raise FarmError(f"The {name} can't be less than {low}")
    return d


def _money(v, name, required=True):
    return _dec(v, name, ZERO, required, "0.01")


def _date(v, default=None):
    if v in (None, ""):
        return default
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise FarmError("Dates look like 2026-12-31")


def _bool(v):
    return str(v).strip().lower() in ("true", "1", "yes", "on")


def _str(v, n=160):
    return str(v or "").strip()[:n]


def _choice(v, choices, default):
    v = str(v or "").strip().upper()
    return v if v in dict(choices) else default


def _get(model, entity, pk, name):
    obj = model.objects.filter(entity=entity, pk=str(pk or "") or None).first() if pk else None
    if obj is None:
        raise FarmError(f"{name} not found")
    return obj


def _employee(entity, pk, required=False):
    from employees.models import Employees

    if not pk:
        if required:
            raise FarmError("Pick the employee")
        return None
    e = Employees.objects.select_related("user").filter(entity=entity, pk=str(pk), is_active="true").first()
    if e is None:
        raise FarmError("That employee isn't active at this farm")
    return e


def _person(u):
    if u is None:
        return None
    name = f"{getattr(u, 'first_name', '') or ''} {getattr(u, 'last_name', '') or ''}".strip()
    return name or "A WaziPOS user"


def _emp_out(e):
    return {"id": str(e.pk), "name": _person(e.user)} if e is not None else None


def _q2(v):
    return str(Decimal(str(v or 0)).quantize(Decimal("0.01")))


def _q3(v):
    return str(Decimal(str(v or 0)).normalize()) if v is not None else "0"


def _mirror(source, item, kind, user, reference="", note=""):
    try:
        from products.unify import mirror

        mirror(source, item, kind=kind, user=user, reference=reference, note=note)
    except Exception as e:  # noqa: BLE001 - the farm's own record already stands
        log.warning("Farm stock mirror failed (%s %s): %s", source, item.pk, e)


def _ref(prefix):
    return f"{prefix}{timezone.now():%y%m%d}{secrets.token_hex(3).upper()}"


# ---------------------------------------------------------------- outputs

def plot_out(p):
    return {
        "id": str(p.pk), "title": p.title, "kind": p.kind, "kind_label": p.get_kind_display(),
        "size_acres": _q2(p.size_acres) if p.size_acres is not None else None, "current_use": p.current_use,
        "season": p.season, "planted_on": p.planted_on.isoformat() if p.planted_on else None,
        "expected_harvest_on": p.expected_harvest_on.isoformat() if p.expected_harvest_on else None,
        "latitude": float(p.latitude) if p.latitude is not None else None,
        "longitude": float(p.longitude) if p.longitude is not None else None,
        "notes": p.notes, "is_active": p.is_active,
    }


def task_out(t):
    return {
        "id": str(t.pk), "title": t.title, "kind": t.kind, "kind_label": t.get_kind_display(),
        "plot": {"id": str(t.plot_id), "title": t.plot.title} if t.plot_id else None,
        "assignee": _emp_out(t.assignee) if t.assignee_id else None,
        "due_on": t.due_on.isoformat() if t.due_on else None, "status": t.status, "status_label": t.get_status_display(),
        "labour_cost": _q2(t.labour_cost), "notes": t.notes, "suggested_input": t.suggested_input,
        "subject": _subject_label(t),
        "done_at": t.done_at.isoformat() if t.done_at else None, "done_by": _person(t.done_by) if t.done_by_id else None,
        "overdue": bool(t.due_on and t.status in ("TODO", "DOING") and t.due_on < timezone.localdate()),
    }


def _subject_label(t):
    for key in ("flock", "animal", "planting", "project"):
        if getattr(t, f"{key}_id", None):
            o = getattr(t, key)
            title = getattr(o, "title", None) or getattr(o, "name", None) or getattr(o, "tag", None) or getattr(o, "crop", "")
            return {"kind": key, "id": str(o.pk), "title": title}
    return None


def equipment_out(e):
    return {
        "id": str(e.pk), "title": e.title, "category": e.category, "category_label": e.get_category_display(),
        "serial_number": e.serial_number, "purchase_cost": _q2(e.purchase_cost),
        "purchase_date": e.purchase_date.isoformat() if e.purchase_date else None,
        "condition": e.condition, "status": e.status, "status_label": e.get_status_display(),
        "holder": _emp_out(e.holder) if e.holder_id else None, "issued_at": e.issued_at.isoformat() if e.issued_at else None,
        "notes": e.notes,
    }


def input_out(i):
    return {
        "id": str(i.pk), "title": i.title, "category": i.category, "category_label": i.get_category_display(),
        "unit": i.unit, "quantity": _q3(i.quantity), "unit_cost": _q2(i.unit_cost),
        "value": _q2(Decimal(i.quantity) * Decimal(i.unit_cost)), "reorder_level": _q3(i.reorder_level),
        "low": Decimal(i.quantity) <= Decimal(i.reorder_level),
    }


def produce_out(p, request=None):
    image = None
    if p.image:
        try:
            image = p.image.url
        except Exception:  # noqa: BLE001
            image = None
    return {
        "id": str(p.pk), "title": p.title, "category": p.category, "category_label": p.get_category_display(),
        "unit": p.unit, "weight_kg_per_unit": _q3(p.weight_kg_per_unit), "quantity": _q3(p.quantity),
        "unit_price": _q2(p.unit_price), "unit_cost": _q2(p.unit_cost), "description": p.description,
        "image": image, "is_listed": p.is_listed, "min_order": _q3(p.min_order),
    }


def move_out(m, kind_label=None):
    return {
        "id": str(m.pk), "kind": m.kind, "kind_label": kind_label or m.get_kind_display(), "quantity": _q3(m.quantity),
        "note": m.note, "by": _person(m.by) if m.by_id else None, "created": m.created.isoformat(),
    }


def input_move_out(m):
    return {
        **move_out(m), "item": m.item.title, "unit": m.item.unit, "unit_cost": _q2(m.unit_cost), "total_cost": _q2(m.total_cost),
        "employee": _emp_out(m.employee) if m.employee_id else None, "plot": m.plot.title if m.plot_id else None,
        "supplier": m.supplier, "receipt_number": m.receipt_number,
    }


def expense_out(x):
    photo = None
    if x.receipt_photo:
        try:
            photo = x.receipt_photo.url
        except Exception:  # noqa: BLE001
            photo = None
    return {
        "id": str(x.pk), "category": x.expense_category.title if x.expense_category_id else "OTHER",
        "amount": _q2(x.amount), "spent_on": x.expense_date.isoformat() if x.expense_date else None,
        "plot": {"id": str(x.farm_plot_id), "title": x.farm_plot.title} if x.farm_plot_id else None,
        "project": {"id": str(x.farm_project_id), "title": x.farm_project.title} if x.farm_project_id else None,
        "payee": x.payee, "receipt_number": x.receipt_number, "receipt_photo": photo, "note": x.description or "",
        "automatic": bool(x.source), "by": _person(x.owner) if x.owner_id else None,
    }


# ---------------------------------------------------------------- console

def overview(user, data):
    e = _farm(user)
    admin = _is_admin(user, e)
    today = timezone.localdate()
    month_start = today.replace(day=1)
    tasks = FarmTask.objects.filter(entity=e)
    out = {
        "farm": {"id": str(e.pk), "title": e.title, "is_demo": bool(getattr(e, "is_demo", False))},
        "is_admin": admin,
        "plots": FarmPlot.objects.filter(entity=e, is_active=True).count(),
        "acres": _q2(FarmPlot.objects.filter(entity=e, is_active=True).aggregate(s=Sum("size_acres"))["s"] or 0),
        "tasks_due_today": tasks.filter(status__in=("TODO", "DOING"), due_on__lte=today).count(),
        "tasks_overdue": tasks.filter(status__in=("TODO", "DOING"), due_on__lt=today).count(),
        "equipment_out": FarmEquipment.objects.filter(entity=e, status="ISSUED").count(),
        "equipment_repair": FarmEquipment.objects.filter(entity=e, status="REPAIR").count(),
        "low_inputs": [input_out(i) for i in FarmInput.objects.filter(entity=e) if Decimal(i.quantity) <= Decimal(i.reorder_level)][:8],
        "orders_waiting": _open_orders(e),
        "next_tasks": [task_out(t) for t in tasks.filter(status__in=("TODO", "DOING")).select_related("plot", "assignee__user").order_by("due_on")[:6]],
    }
    if admin:
        sales = produce_sales(e, month_start, today)["total"]
        spent = expenses_qs(e).filter(expense_date__gte=month_start).aggregate(s=Sum("amount"))["s"] or ZERO
        labour = tasks.filter(status="DONE", done_at__date__gte=month_start).aggregate(s=Sum("labour_cost"))["s"] or ZERO
        out["month"] = {"from": month_start.isoformat(), "income": _q2(sales), "expenses": _q2(spent),
                        "labour_from_tasks": _q2(labour), "profit": _q2(sales - spent)}
        out["stock_value"] = {
            "inputs": _q2(sum((Decimal(i.quantity) * Decimal(i.unit_cost) for i in FarmInput.objects.filter(entity=e)), ZERO)),
            "produce": _q2(sum((Decimal(p.quantity) * Decimal(p.unit_price) for p in FarmProduce.objects.filter(entity=e)), ZERO)),
            "equipment": _q2(FarmEquipment.objects.filter(entity=e).exclude(status="RETIRED").aggregate(s=Sum("purchase_cost"))["s"] or 0),
        }
        out["plot_results"] = plot_results(e)
    return out


def plot_results(e):
    """Per plot: what went in (inputs issued, expenses, labour) and what came out (harvest value)."""
    rows = []
    for p in FarmPlot.objects.filter(entity=e, is_active=True):
        inputs = -(FarmInputMove.objects.filter(plot=p, kind="ISSUE").aggregate(s=Sum("total_cost"))["s"] or ZERO)
        inputs += -(FarmInputMove.objects.filter(plot=p, kind="RETURN").aggregate(s=Sum("total_cost"))["s"] or ZERO)
        spent = expenses_qs(e).filter(farm_plot=p).exclude(source__startswith="input:").aggregate(s=Sum("amount"))["s"] or ZERO
        labour = FarmTask.objects.filter(plot=p, status="DONE").aggregate(s=Sum("labour_cost"))["s"] or ZERO
        harvest = sum((Decimal(h.quantity) * Decimal(h.produce.unit_price) for h in FarmHarvest.objects.filter(plot=p).select_related("produce")), ZERO)
        cost = abs(inputs) + spent + labour
        rows.append({"plot": p.title, "current_use": p.current_use, "inputs": _q2(abs(inputs)), "expenses": _q2(spent),
                     "labour": _q2(labour), "cost": _q2(cost), "harvest_value": _q2(harvest), "margin": _q2(harvest - cost)})
    return rows


def team(user, data):
    from employees.models import Employees

    e = _farm(user)
    return [{"id": str(x.pk), "name": _person(x.user)} for x in Employees.objects.filter(entity=e, is_active="true").select_related("user")]


# ---------------------------------------------------------------- plots

def get_plots(user, data):
    e = _farm(user)
    return [plot_out(p) for p in FarmPlot.objects.filter(entity=e).order_by("-is_active", "title")]


def save_plot(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else FarmPlot(entity=e, owner=user)
    p.title = _str(data.get("title"), 120) or p.title
    if not p.title:
        raise FarmError("Name the plot (e.g. Block A, Greenhouse 1, Dairy unit)")
    p.kind = _choice(data.get("kind"), FarmPlot.Kind.choices, p.kind or "FIELD")
    p.size_acres = _dec(data.get("size_acres"), "size", required=False, places="0.01")
    p.current_use = _str(data.get("current_use"))
    p.season = _str(data.get("season"), 60)
    p.planted_on = _date(data.get("planted_on"))
    p.expected_harvest_on = _date(data.get("expected_harvest_on"))
    for f in ("latitude", "longitude"):
        v = data.get(f)
        setattr(p, f, Decimal(str(round(float(v), 6))) if v not in (None, "") else None)
    p.notes = str(data.get("notes") or "")[:2000]
    if "is_active" in data:
        p.is_active = _bool(data.get("is_active"))
    p.save()
    return plot_out(p)


# ---------------------------------------------------------------- tasks

def get_tasks(user, data):
    e = _farm(user)
    qs = FarmTask.objects.filter(entity=e).select_related("plot", "assignee__user", "done_by")
    status = str(data.get("status") or "OPEN").upper()
    if status == "OPEN":
        qs = qs.filter(status__in=("TODO", "DOING"))
    elif status in dict(FarmTask.Status.choices):
        qs = qs.filter(status=status)
    if _bool(data.get("mine")) or not _is_admin(user, e):
        me = _employee_of(user, e)
        if not _is_admin(user, e) or _bool(data.get("mine")):
            qs = qs.filter(assignee=me) if me else qs.none()
    if data.get("plot"):
        qs = qs.filter(plot_id=str(data["plot"]))
    return [task_out(t) for t in qs.order_by("due_on", "-created")[:300]]


def save_task(user, data):
    e = _farm(user, admin=True)
    t = _get(FarmTask, e, data.get("task"), "Task") if data.get("task") else FarmTask(entity=e, owner=user)
    t.title = _str(data.get("title")) or t.title
    if not t.title:
        raise FarmError("Say what needs doing")
    t.kind = _choice(data.get("kind"), FarmTask.Kind.choices, t.kind or "OTHER")
    t.plot = _get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else None
    t.assignee = _employee(e, data.get("assignee"))
    t.due_on = _date(data.get("due_on"), t.due_on or timezone.localdate())
    t.labour_cost = _money(data.get("labour_cost"), "labour cost", required=False) or ZERO
    t.notes = str(data.get("notes") or "")[:2000]
    for key, obj in _subjects(e, data).items():
        if obj is not None or key in data:
            setattr(t, key, obj)
    t.save()
    if t.assignee_id:
        _tell_employee(t.assignee, "New farm task", f"{t.title}{f' ({t.plot.title})' if t.plot_id else ''}, due {t.due_on:%d %b}.")
    return task_out(t)


def set_task_status(user, data):
    e = _farm(user)
    t = _get(FarmTask, e, data.get("task"), "Task")
    me = _employee_of(user, e)
    if not _is_admin(user, e) and (me is None or t.assignee_id != me.pk):
        raise FarmError("Only the person given this task (or the farm's admins) can update it")
    status = _choice(data.get("status"), FarmTask.Status.choices, None)
    if status is None:
        raise FarmError("Pick a status")
    t.status = status
    if data.get("notes"):
        t.notes = (t.notes + "\n" if t.notes else "") + str(data["notes"])[:500]
    if status == "DONE":
        t.done_at, t.done_by = timezone.now(), user
    t.save()
    return task_out(t)


def _tell_employee(emp, subject, text):
    try:
        from core.notify import deliver_to_users, later

        person = emp.user
        later(lambda: deliver_to_users([person], subject, [text], email=False, push=True))
    except Exception:  # noqa: BLE001
        pass


# ---------------------------------------------------------------- equipment

def get_equipment(user, data):
    e = _farm(user)
    return [equipment_out(x) for x in FarmEquipment.objects.filter(entity=e).select_related("holder__user").order_by("status", "title")]


def save_equipment(user, data):
    e = _farm(user, admin=True)
    x = _get(FarmEquipment, e, data.get("equipment"), "Equipment") if data.get("equipment") else FarmEquipment(entity=e, owner=user)
    x.title = _str(data.get("title"), 120) or x.title
    if not x.title:
        raise FarmError("Name the equipment")
    x.category = _choice(data.get("category"), FarmEquipment.Category.choices, x.category or "TOOL")
    x.serial_number = _str(data.get("serial_number"), 80)
    x.purchase_cost = _money(data.get("purchase_cost"), "purchase cost", required=False) or ZERO
    x.purchase_date = _date(data.get("purchase_date"))
    x.condition = _choice(data.get("condition"), FarmEquipment.Condition.choices, x.condition or "GOOD")
    x.notes = str(data.get("notes") or "")[:2000]
    new = x._state.adding
    x.save()
    if new and _bool(data.get("record_expense")) and x.purchase_cost > 0:
        add_expense(e, user, "EQUIPMENT", x.purchase_cost, x.purchase_date, payee=_str(data.get("supplier")),
                    note=f"Bought {x.title}", source=f"equipment:{x.pk}")
    return equipment_out(x)


def _equip_move(x, kind, user, employee=None, condition="", cost=ZERO, note=""):
    FarmEquipmentMove.objects.create(equipment=x, kind=kind, employee=employee, condition=condition, cost=cost, note=note[:300], by=user)


def issue_equipment(user, data):
    e = _farm(user)
    with transaction.atomic():
        x = FarmEquipment.objects.select_for_update().filter(entity=e, pk=str(data.get("equipment") or "") or None).first()
        if x is None:
            raise FarmError("Equipment not found")
        if x.status != "AVAILABLE":
            raise FarmError(f"{x.title} is {x.get_status_display().lower()}" + (f" ({_person(x.holder.user)})" if x.holder_id else ""))
        emp = _employee(e, data.get("employee"), required=True)
        x.status, x.holder, x.issued_at = "ISSUED", emp, timezone.now()
        x.save()
        _equip_move(x, "ISSUE", user, emp, x.condition, note=_str(data.get("note"), 300))
    _tell_employee(emp, "Equipment issued to you", f"{x.title} was issued to you at {e.title}. Return it in good condition.")
    return equipment_out(x)


def return_equipment(user, data):
    e = _farm(user)
    with transaction.atomic():
        x = FarmEquipment.objects.select_for_update().filter(entity=e, pk=str(data.get("equipment") or "") or None).first()
        if x is None or x.status != "ISSUED":
            raise FarmError("That equipment isn't out")
        emp = x.holder
        x.condition = _choice(data.get("condition"), FarmEquipment.Condition.choices, x.condition)
        x.status, x.holder, x.issued_at = "AVAILABLE", None, None
        x.save()
        _equip_move(x, "RETURN", user, emp, x.condition, note=_str(data.get("note"), 300))
    return equipment_out(x)


def repair_equipment(user, data):
    e = _farm(user, admin=True)
    x = _get(FarmEquipment, e, data.get("equipment"), "Equipment")
    cost = _money(data.get("cost"), "repair cost", required=False) or ZERO
    with transaction.atomic():
        if _bool(data.get("back")):
            if x.status != "REPAIR":
                raise FarmError("That equipment isn't under repair")
            x.status, x.condition = "AVAILABLE", _choice(data.get("condition"), FarmEquipment.Condition.choices, "GOOD")
            kind = "REPAIRED"
        else:
            if x.status == "RETIRED":
                raise FarmError("That equipment is retired")
            x.status, x.holder, x.issued_at = "REPAIR", None, None
            kind = "REPAIR"
        x.save()
        _equip_move(x, kind, user, condition=x.condition, cost=cost, note=_str(data.get("note"), 300))
        if cost > 0:
            add_expense(e, user, "REPAIRS", cost, None, payee=_str(data.get("payee")), note=f"Repair: {x.title}", source=f"repair:{x.pk}")
    return equipment_out(x)


def retire_equipment(user, data):
    e = _farm(user, admin=True)
    x = _get(FarmEquipment, e, data.get("equipment"), "Equipment")
    x.status, x.holder, x.issued_at = "RETIRED", None, None
    x.save()
    _equip_move(x, "RETIRE", user, note=_str(data.get("note"), 300))
    return equipment_out(x)


def equipment_log(user, data):
    e = _farm(user)
    x = _get(FarmEquipment, e, data.get("equipment"), "Equipment")
    return [{"id": str(m.pk), "kind": m.kind, "kind_label": m.get_kind_display(), "note": m.note,
             "by": _person(m.by) if m.by_id else None, "created": m.created.isoformat(),
             "employee": _emp_out(m.employee) if m.employee_id else None, "condition": m.condition, "cost": _q2(m.cost)}
            for m in x.moves.select_related("employee__user", "by")[:200]]


# ---------------------------------------------------------------- inputs

def get_inputs(user, data):
    e = _farm(user)
    return [input_out(i) for i in FarmInput.objects.filter(entity=e)]


def save_input(user, data):
    e = _farm(user, admin=True)
    i = _get(FarmInput, e, data.get("item"), "Input") if data.get("item") else FarmInput(entity=e, owner=user)
    i.title = _str(data.get("title"), 120) or i.title
    if not i.title:
        raise FarmError("Name the input (e.g. DAP fertiliser 50kg, Dairy meal 70kg)")
    i.category = _choice(data.get("category"), FarmInput.Category.choices, i.category or "OTHER")
    i.unit = _str(data.get("unit"), 20) or i.unit or "kg"
    i.reorder_level = _dec(data.get("reorder_level"), "reorder level", required=False) or ZERO
    if i._state.adding and data.get("unit_cost") not in (None, ""):
        i.unit_cost = _money(data.get("unit_cost"), "unit cost")
    i.save()
    return input_out(i)


def _input_move(user, data, kind, sign, admin=False):
    e = _farm(user, admin=admin)
    qty = _dec(data.get("quantity"), "quantity", Decimal("0.001"))
    with transaction.atomic():
        i = FarmInput.objects.select_for_update().filter(entity=e, pk=str(data.get("item") or "") or None).first()
        if i is None:
            raise FarmError("Input not found")
        cost = i.unit_cost
        if kind == "RECEIVE":
            cost = _money(data.get("unit_cost"), "unit cost")
            total_qty = Decimal(i.quantity) + qty
            # Moving average: what's in the store is worth what it cost.
            i.unit_cost = ((Decimal(i.quantity) * Decimal(i.unit_cost) + qty * cost) / total_qty).quantize(Decimal("0.01")) if total_qty > 0 else cost
        if sign < 0 and qty > Decimal(i.quantity):
            raise FarmError(f"Only {_q3(i.quantity)} {i.unit} of {i.title} in the store")
        i.quantity = Decimal(i.quantity) + sign * qty
        i.save(update_fields=["quantity", "unit_cost", "updated"])
        m = FarmInputMove.objects.create(
            item=i, kind=kind, quantity=sign * qty, unit_cost=cost, total_cost=(sign * qty * cost).quantize(Decimal("0.01")),
            employee=_employee(e, data.get("employee")), plot=_get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else None,
            task=_get(FarmTask, e, data.get("task"), "Task") if data.get("task") else None,
            **_subjects(e, data),
            supplier=_str(data.get("supplier")), receipt_number=_str(data.get("receipt_number"), 60), note=_str(data.get("note"), 300), by=user,
        )
        if kind == "RECEIVE" and _bool(data.get("record_expense", True)):
            add_expense(e, user, INPUT_EXPENSE.get(i.category, "INPUTS"), m.total_cost, None, payee=m.supplier,
                        receipt_number=m.receipt_number, note=f"{_q3(qty)} {i.unit} {i.title}", source=f"input:{m.pk}",
                        project=m.project)
    _mirror("FARM", i, kind, user, reference=m.receipt_number or str(m.pk)[:12], note=m.note)
    return {"item": input_out(i), "move": input_move_out(m)}


def _subjects(e, data):
    """What an input was used on: a project, flock, animal or planting (each optional)."""
    from farms.models import Animal, Flock, Planting

    out = {}
    for key, model, name in (("project", FarmProject, "Project"), ("flock", Flock, "Flock"),
                             ("animal", Animal, "Animal"), ("planting", Planting, "Planting")):
        out[key] = _get(model, e, data.get(key), name) if data.get(key) else None
    if out["project"] is None:
        for key in ("flock", "animal", "planting"):
            if out[key] is not None and out[key].project_id:
                out["project"] = out[key].project
                break
    return out


def receive_input(user, data):
    return _input_move(user, data, "RECEIVE", 1, admin=True)


def issue_input(user, data):
    return _input_move(user, data, "ISSUE", -1)


def return_input(user, data):
    return _input_move(user, data, "RETURN", 1)


def count_input(user, data):
    e = _farm(user, admin=True)
    counted = _dec(data.get("quantity"), "counted quantity")
    with transaction.atomic():
        i = FarmInput.objects.select_for_update().filter(entity=e, pk=str(data.get("item") or "") or None).first()
        if i is None:
            raise FarmError("Input not found")
        diff = counted - Decimal(i.quantity)
        i.quantity = counted
        i.save(update_fields=["quantity", "updated"])
        m = FarmInputMove.objects.create(item=i, kind="ADJUST", quantity=diff, unit_cost=i.unit_cost,
                                         total_cost=(diff * i.unit_cost).quantize(Decimal("0.01")), note=_str(data.get("note"), 300) or "Stock count", by=user)
    _mirror("FARM", i, "ADJUST", user, note=m.note)
    return {"item": input_out(i), "move": input_move_out(m)}


def input_log(user, data):
    e = _farm(user)
    qs = FarmInputMove.objects.filter(item__entity=e).select_related("item", "employee__user", "plot", "by")
    if data.get("item"):
        qs = qs.filter(item_id=str(data["item"]))
    if not _is_admin(user, e):
        me = _employee_of(user, e)
        qs = qs.filter(employee=me) if me else qs.none()
    return [input_move_out(m) for m in qs[:300]]


# ---------------------------------------------------------------- produce

def get_produce(user, data):
    e = _farm(user)
    return [produce_out(p) for p in FarmProduce.objects.filter(entity=e)]


def save_produce(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmProduce, e, data.get("produce"), "Produce") if data.get("produce") else FarmProduce(entity=e, owner=user)
    p.title = _str(data.get("title"), 120) or p.title
    if not p.title:
        raise FarmError("Name the produce (e.g. Maize 90kg bag, Fresh milk, Eggs tray of 30)")
    p.category = _choice(data.get("category"), FarmProduce.Category.choices, p.category or "VEGETABLES")
    p.unit = _str(data.get("unit"), 20) or p.unit or "kg"
    p.weight_kg_per_unit = _dec(data.get("weight_kg_per_unit"), "weight per unit", Decimal("0.001"), required=False) or p.weight_kg_per_unit or Decimal("1")
    p.unit_price = _money(data.get("unit_price"), "price", required=False) if data.get("unit_price") not in (None, "") else p.unit_price
    p.unit_cost = _money(data.get("unit_cost"), "cost", required=False) if data.get("unit_cost") not in (None, "") else p.unit_cost
    p.description = str(data.get("description") or "")[:2000]
    p.min_order = _dec(data.get("min_order"), "minimum order", Decimal("0.001"), required=False) or p.min_order or Decimal("1")
    if "is_listed" in data:
        p.is_listed = _bool(data.get("is_listed"))
        if p.is_listed and Decimal(p.unit_price or 0) <= 0:
            raise FarmError("Set a price before listing it on the market")
    image = data.get("image")
    if image is not None and hasattr(image, "read"):
        p.image = image
    p.save()
    _mirror("PRODUCE", p, "ADJUST", user, note="Produce details")
    return produce_out(p)


def _produce_move(p, kind, qty, user, reference="", note=""):
    FarmProduceMove.objects.create(produce=p, kind=kind, quantity=qty, reference=reference[:64], note=note[:300], by=user)


def record_harvest(user, data):
    e = _farm(user)
    qty = _dec(data.get("quantity"), "quantity harvested", Decimal("0.001"))
    with transaction.atomic():
        from farms.models import Planting

        planting = _get(Planting, e, data.get("planting"), "Planting") if data.get("planting") else None
        p = FarmProduce.objects.select_for_update().filter(entity=e, pk=str(data.get("produce") or "") or None).first()
        if p is None and planting is not None and planting.produce_id:
            p = FarmProduce.objects.select_for_update().get(pk=planting.produce_id)
        if p is None:
            raise FarmError("Pick the produce harvested")
        on = _date(data.get("harvested_on"), timezone.localdate())
        # Food safety: nothing sprayed is harvested before its pre-harvest interval is over.
        if planting is not None and planting.safe_harvest_from and on < planting.safe_harvest_from:
            raise FarmError(f"Not safe to harvest {planting.crop} until {planting.safe_harvest_from:%d %b %Y}: "
                            "the last spray's pre-harvest interval isn't over")
        h = FarmHarvest.objects.create(
            entity=e, owner=user, produce=p, quantity=qty, grade=_str(data.get("grade"), 40), planting=planting,
            project=_get(FarmProject, e, data.get("project"), "Project") if data.get("project") else (planting.project if planting else p.project),
            plot=_get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else (planting.plot if planting else None),
            harvested_on=on,
            employee=_employee(e, data.get("employee")) or _employee_of(user, e), note=_str(data.get("note"), 300), by=user,
        )
        if planting is not None and planting.status in ("PLANNED", "GROWING"):
            planting.status = "HARVESTING"
            planting.save(update_fields=["status", "updated"])
        p.quantity = Decimal(p.quantity) + qty
        p.save(update_fields=["quantity", "updated"])
        _produce_move(p, "HARVEST", qty, user, reference=str(h.pk)[:12], note=f"Harvest{f' from {h.plot.title}' if h.plot_id else ''}")
    _mirror("PRODUCE", p, "HARVEST", user, note="Harvest")
    return {"produce": produce_out(p), "harvest": harvest_out(h)}


def harvest_out(h):
    return {"id": str(h.pk), "produce": h.produce.title, "unit": h.produce.unit, "quantity": _q3(h.quantity), "grade": h.grade,
            "plot": h.plot.title if h.plot_id else None, "harvested_on": h.harvested_on.isoformat(),
            "employee": _emp_out(h.employee) if h.employee_id else None, "note": h.note,
            "value": _q2(Decimal(h.quantity) * Decimal(h.produce.unit_price))}


def get_harvests(user, data):
    e = _farm(user)
    qs = FarmHarvest.objects.filter(entity=e).select_related("produce", "plot", "employee__user")
    if data.get("produce"):
        qs = qs.filter(produce_id=str(data["produce"]))
    return [harvest_out(h) for h in qs[:300]]


def count_produce(user, data):
    e = _farm(user, admin=True)
    counted = _dec(data.get("quantity"), "counted quantity")
    waste = _bool(data.get("waste"))
    with transaction.atomic():
        p = FarmProduce.objects.select_for_update().filter(entity=e, pk=str(data.get("produce") or "") or None).first()
        if p is None:
            raise FarmError("Produce not found")
        diff = counted - Decimal(p.quantity)
        p.quantity = counted
        p.save(update_fields=["quantity", "updated"])
        _produce_move(p, "WASTE" if waste and diff < 0 else "ADJUST", diff, user, note=_str(data.get("note"), 300) or ("Spoilt" if waste else "Stock count"))
    _mirror("PRODUCE", p, "WASTE" if waste else "ADJUST", user)
    return produce_out(p)


# ---------------------------------------------------------------- money: sales (shop orders / POS) & expenses

def _range(data, days=31):
    to = _date(data.get("to"), timezone.localdate())
    frm = _date(data.get("from"), to - timedelta(days=days))
    return frm, to


def produce_items(e, frm=None, to=None):
    """Paid, not cancelled shop order / POS lines of the farm's produce (its PRODUCE stock lines)."""
    from retailers.models import CustomerOrderItems

    qs = CustomerOrderItems.objects.filter(
        customer_order__entity=e, customer_order__is_paid="true", retailer_receipt__source="PRODUCE",
    ).exclude(customer_order__status="CANCELLED")
    if frm:
        qs = qs.filter(customer_order__created__date__gte=frm)
    if to:
        qs = qs.filter(customer_order__created__date__lte=to)
    return qs


def _line_total(item):
    v = item.item_net_price_total if item.item_net_price_total is not None else item.item_price_total
    return Decimal(str(v or 0))


def produce_sales(e, frm=None, to=None, project=None):
    """{total, by_produce: [{produce, quantity, amount}], orders: n} for the period / project."""
    by = {}
    produce_of = {p.stock_line_id: p for p in FarmProduce.objects.filter(entity=e, stock_line__isnull=False)}
    orders = set()
    total = ZERO
    for it in produce_items(e, frm, to).only(
        "retailer_receipt_id", "customer_order_id", "total_quantity", "quantity", "item_net_price_total", "item_price_total",
    ):
        p = produce_of.get(it.retailer_receipt_id)
        if p is None or (project is not None and p.project_id != project.pk):
            continue
        amount = _line_total(it)
        row = by.setdefault(str(p.pk), {"produce": p.title, "unit": p.unit, "quantity": ZERO, "amount": ZERO})
        row["quantity"] += Decimal(str(it.total_quantity or it.quantity or 0))
        row["amount"] += amount
        orders.add(it.customer_order_id)
        total += amount
    # Drops to monthly customers (farms/accounts.py) are sales on the day delivered, paid or not yet.
    from farms.accounts import delivered_value

    dv = delivered_value(e, frm, to, project)
    for pid, r in dv["by_produce"].items():
        row = by.setdefault(pid, {"produce": r["produce"], "unit": r["unit"], "quantity": ZERO, "amount": ZERO})
        row["quantity"] += r["quantity"]
        row["amount"] += r["amount"]
    total += dv["total"]
    rows = [{**r, "quantity": _q3(r["quantity"]), "amount": _q2(r["amount"])} for r in by.values()]
    return {"total": total, "by_produce": sorted(rows, key=lambda r: -Decimal(r["amount"])), "orders": len(orders),
            "deliveries": dv["count"], "delivered": dv["total"]}


def _open_orders(e):
    from retailers.models import CustomerOrders

    return CustomerOrders.objects.filter(
        entity=e, status__in=("PROCESSING", "PACKED", "READY", "ASSIGNED"),
        parent_order__retailer_receipt__source="PRODUCE",
    ).distinct().count()


def get_sales(user, data):
    e = _farm(user, admin=True)
    frm, to = _range(data)
    project = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else None
    out = produce_sales(e, frm, to, project)
    return {"from": frm.isoformat(), "to": to.isoformat(), "total": _q2(out["total"]), "orders": out["orders"],
            "by_produce": out["by_produce"],
            "deliveries": out["deliveries"], "delivered": _q2(out["delivered"]),
            "note": "Sales are shop orders, point-of-sale receipts and deliveries to monthly customers."}


# Farm expense categories (expenses.EntityExpenseCategories of the farm, made on first use).
CATEGORIES = ("FEED", "SEED", "FERTILISER", "AGROCHEMICALS", "VET & DRUGS", "LABOUR", "FUEL", "REPAIRS",
              "EQUIPMENT", "TRANSPORT", "WATER & POWER", "RENT & LEASE", "ANIMALS & CHICKS", "PACKAGING", "OTHER")
INPUT_EXPENSE = {"SEED": "SEED", "FERTILISER": "FERTILISER", "AGROCHEMICAL": "AGROCHEMICALS", "FEED": "FEED",
                 "VET": "VET & DRUGS", "FUEL": "FUEL", "PACKAGING": "PACKAGING"}


def expenses_qs(e):
    from expenses.models import EntityExpenses

    return EntityExpenses.objects.filter(entity=e)


def _category(e, title, user=None):
    from expenses.models import EntityExpenseCategories

    title = (str(title or "OTHER").strip().upper() or "OTHER")[:256]
    cat = EntityExpenseCategories.objects.filter(entity=e, title=title).first()
    return cat or EntityExpenseCategories.objects.create(entity=e, title=title, created_by=user)


def add_expense(e, user, category, amount, on, *, payee="", receipt_number="", note="", source="", project=None, plot=None):
    """An expense in the business's books (expenses.EntityExpenses), made by the system from another record."""
    from expenses.models import EntityExpenses

    return EntityExpenses.objects.create(
        entity=e, owner=user, expense_category=_category(e, category, user), amount=Decimal(amount),
        expense_date=on or timezone.localdate(), description=(note or "")[:300], payee=(payee or "")[:160],
        receipt_number=(receipt_number or "")[:60], source=(source or "")[:40], farm_project=project, farm_plot=plot,
    )


def get_expenses(user, data):
    e = _farm(user, admin=True)
    frm, to = _range(data)
    qs = expenses_qs(e).filter(expense_date__range=(frm, to)).select_related("expense_category", "farm_plot", "farm_project", "owner")
    if data.get("category"):
        qs = qs.filter(expense_category__title=str(data["category"]).upper())
    if data.get("project"):
        qs = qs.filter(farm_project_id=str(data["project"]))
    by_cat = {(r["expense_category__title"] or "OTHER"): _q2(r["s"]) for r in qs.values("expense_category__title").annotate(s=Sum("amount"))}
    return {"from": frm.isoformat(), "to": to.isoformat(), "total": _q2(qs.aggregate(s=Sum("amount"))["s"] or 0),
            "by_category": by_cat, "categories": list(CATEGORIES), "expenses": [expense_out(x) for x in qs.order_by("-expense_date")[:300]]}


def save_expense(user, data):
    from expenses.models import EntityExpenses

    e = _farm(user, admin=True)
    x = _get(EntityExpenses, e, data.get("expense"), "Expense") if data.get("expense") else EntityExpenses(entity=e, owner=user)
    if x.source:
        raise FarmError("This expense was recorded automatically; change the receipt or repair it came from")
    x.expense_category = _category(e, data.get("category") or (x.expense_category.title if x.expense_category_id else "OTHER"), user)
    x.amount = _money(data.get("amount"), "amount")
    if x.amount <= 0:
        raise FarmError("Enter the amount spent")
    x.expense_date = _date(data.get("spent_on"), timezone.localdate())
    x.farm_plot = _get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else None
    x.farm_project = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else None
    x.payee = _str(data.get("payee"))
    x.receipt_number = _str(data.get("receipt_number"), 60)
    x.description = _str(data.get("note"), 300)
    photo = data.get("receipt_photo")
    if photo is not None and hasattr(photo, "read"):
        x.receipt_photo = photo
    x.save()
    return expense_out(x)


def remove_expense(user, data):
    from expenses.models import EntityExpenses

    e = _farm(user, admin=True)
    x = _get(EntityExpenses, e, data.get("expense"), "Expense")
    if x.source:
        raise FarmError("This expense was recorded automatically and can't be removed here")
    x.delete()
    return {"removed": True}


# ---------------------------------------------------------------- worker

def my_work(user, data):
    e = _farm(user)
    me = _employee_of(user, e)
    if me is None:
        return {"tasks": [], "equipment": [], "inputs": [], "note": "You're not on this farm's team"}
    return {
        "tasks": [task_out(t) for t in FarmTask.objects.filter(entity=e, assignee=me, status__in=("TODO", "DOING")).select_related("plot", "assignee__user").order_by("due_on")],
        "equipment": [equipment_out(x) for x in FarmEquipment.objects.filter(entity=e, holder=me).select_related("holder__user")],
        "inputs": [input_move_out(m) for m in FarmInputMove.objects.filter(item__entity=e, employee=me).select_related("item", "plot", "by", "employee__user")[:30]],
    }
