# farms/crops.py — what's planted where, sprays with their safe-harvest dates, and each crop's results.
#
#   GetPlantings {status?} · SavePlanting (a new planting gets its crop calendar as tasks and,
#   unless one is named, its own project) · GetPlanting {planting} (calendar, inputs, harvests, money)
#   RecordSpray {planting, input, quantity, sprayed_on?, employee?, note?}
#     → the chemical leaves the store; the crop can't be harvested until sprayed_on + the
#       product's pre-harvest interval (FarmInput.phi_days), which RecordHarvest enforces.

from datetime import timedelta
from decimal import Decimal

from django.db.models import Sum
from django.utils import timezone

from farms import schedules
from farms.models import FarmHarvest, FarmInput, FarmInputMove, FarmPlot, FarmProduce, FarmProject, FarmTask, Planting
from farms.services import (
    FarmError, _bool, _choice, _date, _dec, _employee, _farm, _get, _q2, _q3, _str, issue_input, task_out,
)

ZERO = Decimal("0")
PRODUCE_CATEGORY = {"MAIZE": "CEREALS", "BEANS": "CEREALS", "WHEAT": "CEREALS", "SORGHUM": "CEREALS",
                    "TOMATO": "VEGETABLES", "KALE": "VEGETABLES", "SUKUMA": "VEGETABLES", "CABBAGE": "VEGETABLES",
                    "POTATO": "VEGETABLES", "ONION": "VEGETABLES", "AVOCADO": "FRUITS", "MANGO": "FRUITS",
                    "BANANA": "FRUITS", "TEA": "CASH_CROPS", "COFFEE": "CASH_CROPS", "NAPIER": "OTHER"}


def planting_out(x, full=False):
    today = timezone.localdate()
    out = {
        "id": str(x.pk), "crop": x.crop, "variety": x.variety, "season": x.season,
        "plot": {"id": str(x.plot_id), "title": x.plot.title}, "area_acres": _q2(x.area_acres) if x.area_acres is not None else None,
        "planted_on": x.planted_on.isoformat() if x.planted_on else None,
        "days_since_planting": (today - x.planted_on).days if x.planted_on else None,
        "expected_harvest_on": x.expected_harvest_on.isoformat() if x.expected_harvest_on else None,
        "safe_harvest_from": x.safe_harvest_from.isoformat() if x.safe_harvest_from and x.safe_harvest_from > today else None,
        "expected_yield": _q3(x.expected_yield) if x.expected_yield is not None else None, "yield_unit": x.yield_unit,
        "produce": {"id": str(x.produce_id), "title": x.produce.title} if x.produce_id else None,
        "project": {"id": str(x.project_id), "title": x.project.title} if x.project_id else None,
        "status": x.status, "status_label": x.get_status_display(),
    }
    if full:
        moves = FarmInputMove.objects.filter(planting=x, kind__in=("ISSUE", "RETURN")).select_related("item")
        harvests = FarmHarvest.objects.filter(planting=x).select_related("produce")
        got = harvests.aggregate(s=Sum("quantity"))["s"] or ZERO
        cost = -(moves.aggregate(s=Sum("total_cost"))["s"] or ZERO)
        labour = FarmTask.objects.filter(planting=x, status="DONE").aggregate(s=Sum("labour_cost"))["s"] or ZERO
        value = sum((Decimal(h.quantity) * Decimal(h.produce.unit_price) for h in harvests), ZERO)
        out.update({
            "inputs": [{"input": m.item.title, "quantity": _q3(-m.quantity), "unit": m.item.unit, "cost": _q2(-m.total_cost),
                        "on": m.created.date().isoformat()} for m in moves[:100]],
            "harvests": [{"on": h.harvested_on.isoformat(), "quantity": _q3(h.quantity), "unit": h.produce.unit, "grade": h.grade} for h in harvests[:100]],
            "harvested": _q3(got),
            "yield_per_acre": _q3(Decimal(got) / Decimal(x.area_acres)) if x.area_acres else None,
            "money": {"inputs": _q2(cost), "labour": _q2(labour), "harvest_value": _q2(value), "margin": _q2(value - cost - labour)},
            "tasks": [task_out(t) for t in FarmTask.objects.filter(planting=x).select_related("plot", "assignee__user").order_by("due_on")[:60]],
            "notes": x.notes,
        })
    return out


def get_plantings(user, data):
    e = _farm(user)
    qs = Planting.objects.filter(entity=e).select_related("plot", "produce", "project")
    if data.get("status"):
        qs = qs.filter(status=str(data["status"]).upper())
    else:
        qs = qs.exclude(status__in=("DONE", "FAILED"))
    return [planting_out(x) for x in qs.order_by("-planted_on")[:300]]


def _template_for(crop):
    c = crop.strip().upper()
    for t in schedules.templates_for("PLANTING", c):
        return t["key"]
    return None


def save_planting(user, data):
    from farms.livestock import apply_template

    e = _farm(user, admin=True)
    x = _get(Planting, e, data.get("planting"), "Planting") if data.get("planting") else Planting(entity=e, owner=user)
    new = x._state.adding
    x.plot = _get(FarmPlot, e, data.get("plot"), "Plot") if data.get("plot") else getattr(x, "plot", None)
    if x.plot is None:
        raise FarmError("Pick the plot or field")
    x.crop = _str(data.get("crop"), 60) or x.crop
    if not x.crop:
        raise FarmError("Name the crop (maize, beans, tomatoes…)")
    x.variety = _str(data.get("variety"), 60)
    x.season = _str(data.get("season"), 60)
    if data.get("area_acres") not in (None, ""):
        x.area_acres = _dec(data["area_acres"], "area", places="0.01")
    x.planted_on = _date(data.get("planted_on"), x.planted_on)
    x.expected_harvest_on = _date(data.get("expected_harvest_on"), x.expected_harvest_on)
    if data.get("expected_yield") not in (None, ""):
        x.expected_yield = _dec(data["expected_yield"], "expected yield")
    x.yield_unit = _str(data.get("yield_unit"), 20) or x.yield_unit or "kg"
    x.status = _choice(data.get("status"), Planting.Status.choices, x.status or ("GROWING" if x.planted_on else "PLANNED"))
    x.notes = str(data.get("notes") or x.notes or "")[:2000]
    if data.get("produce"):
        x.produce = _get(FarmProduce, e, data["produce"], "Produce")
    elif new and x.produce_id is None:
        word = next((k for k in PRODUCE_CATEGORY if k in x.crop.upper()), None)
        x.produce = FarmProduce.objects.filter(entity=e, title__icontains=x.crop).first() or FarmProduce.objects.create(
            entity=e, owner=user, title=x.crop.title()[:120], category=PRODUCE_CATEGORY.get(word, "OTHER"), unit=x.yield_unit)
    if data.get("project"):
        x.project = _get(FarmProject, e, data["project"], "Project")
    elif new and _bool(data.get("new_project", True)):
        x.project = FarmProject.objects.create(
            entity=e, owner=user, kind="HORTICULTURE" if PRODUCE_CATEGORY.get(next((k for k in PRODUCE_CATEGORY if k in x.crop.upper()), ""), "") == "VEGETABLES" else "CROP",
            title=f"{x.crop.title()} {x.variety} {x.season or x.plot.title}".strip()[:120],
            started_on=x.planted_on or timezone.localdate(), planned_end_on=x.expected_harvest_on)
    x.save()
    if x.produce_id and x.project_id and not x.produce.project_id:
        FarmProduce.objects.filter(pk=x.produce_id).update(project=x.project)
    made = 0
    if new and x.planted_on:
        key = data.get("template") or _template_for(x.crop)
        if key:
            made = apply_template(e, user, key, x.planted_on, planting=x, project=x.project, assignee=_employee(e, data.get("assignee")))
    return {**planting_out(x, full=True), "tasks_made": made}


def get_planting(user, data):
    e = _farm(user)
    return planting_out(_get(Planting, e, data.get("planting"), "Planting"), full=True)


def record_spray(user, data):
    e = _farm(user)
    x = _get(Planting, e, data.get("planting"), "Planting")
    item = _get(FarmInput, e, data.get("input"), "Chemical")
    on = _date(data.get("sprayed_on"), timezone.localdate())
    res = issue_input(user, {"item": str(item.pk), "quantity": data.get("quantity"), "planting": str(x.pk),
                             "plot": str(x.plot_id), "employee": data.get("employee"),
                             "note": _str(data.get("note"), 300) or f"Sprayed {x.crop} ({x.plot.title})"})
    safe = on + timedelta(days=int(item.phi_days or 0))
    if not x.safe_harvest_from or safe > x.safe_harvest_from:
        x.safe_harvest_from = safe
        x.save(update_fields=["safe_harvest_from", "updated"])
    return {"planting": planting_out(x), "move": res["move"],
            "safe_harvest_from": safe.isoformat() if item.phi_days else None,
            "note": f"Don't harvest before {safe:%d %b %Y} (pre-harvest interval {item.phi_days} days)." if item.phi_days
            else "Set this chemical's pre-harvest interval on the input so the farm knows when harvest is safe."}
