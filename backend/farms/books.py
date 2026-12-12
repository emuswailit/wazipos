# farms/books.py — the farm's books: each project's profit and loss, and the year-end balance sheet.
#
# Projects      GetProjects {status?} · SaveProject · GetProject {project} (live P&L + KPIs)
#               CloseProject {project, closed_on?} (freezes the statement) · ReopenProject {project}
# Books         GetBalanceSheet {as_of?: "YYYY-MM-DD" (default 31 Dec this year, or today if earlier)}
#               GetBalanceItems · SaveBalanceItem · RemoveBalanceItem
#
# A project's P&L (from the day it started until it closes):
#   revenue   paid shop orders / POS sales of produce that belongs to the project
#             (FarmProduce.project), through retailers.CustomerOrders (farms/services.produce_sales)
#   costs     inputs used on it at cost (issues, less returns, to the project or its flocks,
#             animals or plantings) · day-old chicks (placed × cost per chick) · animals bought ·
#             labour (done tasks) · its expenses (expenses.EntityExpenses.farm_project), except the
#             automatic ones already counted above (input purchases: counted when used; equipment:
#             a fixed asset, depreciated on the balance sheet)
#   per unit  cost per egg / litre / kg / bird, mortality, lay %, feed per bird
#
# The balance sheet (as at a date): stock (produce and inputs at cost), equipment at cost less
# straight-line depreciation, livestock (animals at cost, birds alive at chick cost), money owed
# by buyers (unpaid orders), plus what the farmer types in (cash, land, loans: FarmBalanceItem).
# Equity = assets − liabilities. Quantities are today's counts: run it at year end.

from datetime import date
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from farms.models import (
    Animal, FarmBalanceItem, FarmEquipment, FarmHarvest, FarmInput, FarmInputMove, FarmProduce, FarmProject,
    FarmTask, Flock, FlockDaily, MilkRecord, Planting,
)
from farms.services import (
    FarmError, _date, _farm, _get, _money, _q2, _q3, _str, expenses_qs, produce_items, produce_sales,
)

ZERO = Decimal("0")
# Straight-line depreciation a year, by equipment category (Kenyan wear-and-tear practice, rounded).
DEPRECIATION = {"TRACTOR": Decimal("0.125"), "IMPLEMENT": Decimal("0.125"), "SPRAYER": Decimal("0.20"),
                "PUMP": Decimal("0.125"), "MILKING": Decimal("0.125"), "VEHICLE": Decimal("0.25"),
                "TOOL": Decimal("0.333"), "PROTECTIVE": Decimal("0.50"), "OTHER": Decimal("0.20")}
# Automatic expenses counted elsewhere (inputs when used; equipment as an asset).
NOT_PROJECT_COST = ("input:", "equipment:")


def _d(v):
    return Decimal(str(v or 0))


def _of_project(p):
    """Q for records linked to the project directly or through its flock / animal / planting."""
    return Q(project=p) | Q(flock__project=p) | Q(animal__project=p) | Q(planting__project=p)


# ---------------------------------------------------------------- one project's P&L

def project_statement(p, upto=None):
    e = p.entity
    upto = upto or p.closed_on or timezone.localdate()
    frm = p.started_on

    sales = produce_sales(e, frm, upto, project=p)
    moves = FarmInputMove.objects.filter(_of_project(p), item__entity=e, kind__in=("ISSUE", "RETURN"), created__date__range=(frm, upto))
    inputs = -_d(moves.aggregate(s=Sum("total_cost"))["s"])  # issues are negative, returns positive
    by_input = {}
    for m in moves.select_related("item"):
        row = by_input.setdefault(m.item.category, ZERO)
        by_input[m.item.category] = row - _d(m.total_cost)

    flocks = list(Flock.objects.filter(entity=e, project=p))
    chicks = sum((_d(f.chick_cost) * f.placed_count for f in flocks), ZERO)
    animals = Animal.objects.filter(entity=e, project=p)
    bought = _d(animals.aggregate(s=Sum("purchase_cost"))["s"])
    labour = _d(FarmTask.objects.filter(_of_project(p), entity=e, status="DONE").aggregate(s=Sum("labour_cost"))["s"])
    exp = expenses_qs(e).filter(farm_project=p, expense_date__range=(frm, upto))
    for prefix in NOT_PROJECT_COST:
        exp = exp.exclude(source__startswith=prefix)
    by_cat = {(r["expense_category__title"] or "OTHER"): _d(r["s"]) for r in exp.values("expense_category__title").annotate(s=Sum("amount"))}
    expenses = sum(by_cat.values(), ZERO)

    costs = inputs + chicks + bought + labour + expenses
    revenue = sales["total"]
    profit = revenue - costs

    # What it produced, and the cost of each unit.
    produced = {}
    days = FlockDaily.objects.filter(flock__in=flocks)
    agg = days.aggregate(eggs=Sum("eggs"), dead=Sum("mortality"), culls=Sum("culls"), feed=Sum("feed_kg"), sold=Sum("sold"))
    placed = sum(f.placed_count for f in flocks)
    if flocks:
        dead = (agg["dead"] or 0) + (agg["culls"] or 0)
        produced["birds"] = {
            "placed": placed, "died_or_culled": dead, "sold": agg["sold"] or 0,
            "alive": max(placed - dead - (agg["sold"] or 0), 0),
            "mortality_pct": _q2(Decimal(dead) * 100 / placed) if placed else "0",
            "feed_kg": _q2(agg["feed"] or 0),
            "feed_kg_per_bird": _q2(_d(agg["feed"]) / placed) if placed else "0",
            "cost_per_bird_placed": _q2(costs / placed) if placed else None,
        }
        if agg["eggs"]:
            produced["eggs"] = {"total": agg["eggs"], "trays": _q2(Decimal(agg["eggs"]) / 30),
                                "cost_per_egg": _q2(costs / agg["eggs"]), "cost_per_tray": _q2(costs * 30 / agg["eggs"])}
    milk = MilkRecord.objects.filter(animal__project=p, milked_on__range=(frm, upto)).aggregate(s=Sum("litres"))["s"]
    if milk:
        produced["milk"] = {"litres": _q2(milk), "cost_per_litre": _q2(costs / _d(milk))}
    harvest = FarmHarvest.objects.filter(Q(project=p) | Q(planting__project=p), entity=e, harvested_on__range=(frm, upto))
    by_produce = {}
    for h in harvest.select_related("produce"):
        row = by_produce.setdefault(h.produce.title, {"unit": h.produce.unit, "quantity": ZERO})
        row["quantity"] += _d(h.quantity)
    if by_produce:
        produced["harvest"] = [{"produce": k, "unit": v["unit"], "quantity": _q3(v["quantity"])} for k, v in by_produce.items()]
        if len(by_produce) == 1:
            only = next(iter(by_produce.values()))
            if only["quantity"] > 0:
                produced["cost_per_unit_harvested"] = {"unit": only["unit"], "cost": _q2(costs / only["quantity"])}

    unsold = sum((_d(x.quantity) * _d(x.unit_price) for x in FarmProduce.objects.filter(entity=e, project=p)), ZERO)
    return {
        "project": project_out(p),
        "period": {"from": frm.isoformat(), "to": upto.isoformat(), "days": (upto - frm).days + 1},
        "revenue": {"total": _q2(revenue), "by_produce": sales["by_produce"], "orders": sales["orders"]},
        "costs": {
            "inputs_used": _q2(inputs), "inputs_by_category": {k: _q2(v) for k, v in by_input.items()},
            "chicks": _q2(chicks), "animals_bought": _q2(bought), "labour": _q2(labour),
            "expenses": _q2(expenses), "expenses_by_category": {k: _q2(v) for k, v in by_cat.items()},
            "total": _q2(costs),
        },
        "gross_profit": _q2(revenue - inputs - chicks - bought),
        "net_profit": _q2(profit),
        "margin_pct": _q2(profit * 100 / revenue) if revenue else None,
        "return_on_cost_pct": _q2(profit * 100 / costs) if costs else None,
        "budget": {"budget": _q2(p.budget), "spent_pct": _q2(costs * 100 / _d(p.budget)) if _d(p.budget) else None,
                   "target_revenue": _q2(p.target_revenue),
                   "revenue_pct": _q2(revenue * 100 / _d(p.target_revenue)) if _d(p.target_revenue) else None},
        "produced": produced,
        "unsold_produce_value": _q2(unsold),
        "frozen": False,
    }


def project_out(p):
    return {
        "id": str(p.pk), "title": p.title, "kind": p.kind, "kind_label": p.get_kind_display(), "status": p.status,
        "started_on": p.started_on.isoformat(), "planned_end_on": p.planned_end_on.isoformat() if p.planned_end_on else None,
        "closed_on": p.closed_on.isoformat() if p.closed_on else None, "budget": _q2(p.budget),
        "target_revenue": _q2(p.target_revenue), "notes": p.notes,
    }


# ---------------------------------------------------------------- projects

def get_projects(user, data):
    e = _farm(user, admin=True)
    qs = FarmProject.objects.filter(entity=e)
    if data.get("status"):
        qs = qs.filter(status=str(data["status"]).upper())
    out = []
    for p in qs:
        if p.status == "CLOSED" and p.closing_statement:
            st = p.closing_statement
        else:
            st = project_statement(p)
        out.append({**project_out(p), "revenue": st["revenue"]["total"], "costs": st["costs"]["total"], "net_profit": st["net_profit"]})
    return out


def save_project(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else FarmProject(entity=e, owner=user)
    if p.status == "CLOSED":
        raise FarmError("This project is closed; reopen it to change it")
    p.title = _str(data.get("title"), 120) or p.title
    if not p.title:
        raise FarmError("Name the project, e.g. “Broilers batch 4 (500 Kenbro)”")
    kind = str(data.get("kind") or p.kind or "OTHER").upper()
    p.kind = kind if kind in dict(FarmProject.Kind.choices) else "OTHER"
    p.started_on = _date(data.get("started_on"), p.started_on or timezone.localdate())
    p.planned_end_on = _date(data.get("planned_end_on"))
    p.budget = _money(data.get("budget"), "budget", required=False) or ZERO
    p.target_revenue = _money(data.get("target_revenue"), "target revenue", required=False) or ZERO
    p.notes = str(data.get("notes") or "")[:2000]
    if str(data.get("status") or "").upper() in ("PLANNED", "ACTIVE"):
        p.status = str(data["status"]).upper()
    p.save()
    # Link what it runs on: a flock, planting or animals picked on the form.
    for model, key in ((Flock, "flocks"), (Planting, "plantings"), (Animal, "animals"), (FarmProduce, "produce")):
        ids = data.get(key)
        if isinstance(ids, list):
            model.objects.filter(entity=e, pk__in=[str(i) for i in ids]).update(project=p)
    return project_out(p)


def get_project(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmProject, e, data.get("project"), "Project")
    if p.status == "CLOSED" and p.closing_statement:
        return {**p.closing_statement, "project": project_out(p), "frozen": True}
    st = project_statement(p)
    st["linked"] = {
        "flocks": [{"id": str(f.pk), "title": f.title} for f in Flock.objects.filter(project=p)],
        "plantings": [{"id": str(x.pk), "title": f"{x.crop} {x.variety}".strip()} for x in Planting.objects.filter(project=p)],
        "animals": [{"id": str(a.pk), "title": a.name or a.tag} for a in Animal.objects.filter(project=p)],
        "produce": [{"id": str(x.pk), "title": x.title} for x in FarmProduce.objects.filter(project=p)],
    }
    return st


def close_project(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmProject, e, data.get("project"), "Project")
    if p.status == "CLOSED":
        raise FarmError("Already closed")
    p.closed_on = _date(data.get("closed_on"), timezone.localdate())
    if p.closed_on < p.started_on:
        raise FarmError("A project can't close before it started")
    p.status = "CLOSED"
    st = project_statement(p, upto=p.closed_on)
    st["frozen"] = True
    st["closed_at"] = timezone.now().isoformat()
    p.closing_statement = st
    p.save(update_fields=["status", "closed_on", "closing_statement", "updated"])
    Flock.objects.filter(project=p, status="ACTIVE").update(status="CLOSED")
    return st


def reopen_project(user, data):
    e = _farm(user, admin=True)
    p = _get(FarmProject, e, data.get("project"), "Project")
    p.status, p.closed_on, p.closing_statement = "ACTIVE", None, {}
    p.save(update_fields=["status", "closed_on", "closing_statement", "updated"])
    return project_out(p)


# ---------------------------------------------------------------- balance sheet

def _depreciated(x, as_of):
    cost = _d(x.purchase_cost)
    if not cost or not x.purchase_date or x.purchase_date > as_of:
        return cost, ZERO
    years = Decimal((as_of - x.purchase_date).days) / Decimal("365.25")
    dep = min(cost, (cost * DEPRECIATION.get(x.category, Decimal("0.20")) * years).quantize(Decimal("0.01")))
    return cost - dep, dep


def _manual(e, as_of):
    """Latest value of each typed-in item (title + kind) on or before the date."""
    latest = {}
    for i in FarmBalanceItem.objects.filter(entity=e, as_of__lte=as_of).order_by("as_of", "created"):
        latest[(i.side, i.kind, i.title.strip().lower())] = i
    return list(latest.values())


def balance_sheet(e, as_of):
    year_start = date(as_of.year, 1, 1)
    assets, liabilities = [], []

    def add(rows, group, title, amount, note=""):
        if _d(amount):
            rows.append({"group": group, "title": title, "amount": _q2(amount), "note": note})

    produce = sum((_d(x.quantity) * (_d(x.unit_cost) or _d(x.unit_price)) for x in FarmProduce.objects.filter(entity=e)), ZERO)
    inputs = sum((_d(x.quantity) * _d(x.unit_cost) for x in FarmInput.objects.filter(entity=e)), ZERO)
    add(assets, "Current", "Produce in store", produce, "at cost (price if no cost)")
    add(assets, "Current", "Inputs in store (feed, fertiliser, drugs…)", inputs, "at cost")

    unpaid = ZERO
    from retailers.models import CustomerOrderItems

    for it in CustomerOrderItems.objects.filter(customer_order__entity=e, customer_order__is_paid="false",
                                                retailer_receipt__source="PRODUCE").exclude(customer_order__status="CANCELLED"):
        unpaid += _d(it.item_net_price_total if it.item_net_price_total is not None else it.item_price_total)
    add(assets, "Current", "Owed by buyers (unpaid orders)", unpaid)
    from farms.accounts import receivables

    owed, advance = receivables(e, as_of)
    add(assets, "Current", "Owed by monthly customers", owed, "delivered, not paid yet")

    birds = ZERO
    for f in Flock.objects.filter(entity=e, status="ACTIVE"):
        agg = f.days.aggregate(d=Sum("mortality"), c=Sum("culls"), s=Sum("sold"))
        alive = max(f.placed_count - (agg["d"] or 0) - (agg["c"] or 0) - (agg["s"] or 0), 0)
        birds += alive * _d(f.chick_cost)
    add(assets, "Livestock", "Poultry (birds alive at chick cost)", birds)
    add(assets, "Livestock", "Cattle, goats, pigs… (at cost)", _d(Animal.objects.filter(entity=e, status="ACTIVE").aggregate(s=Sum("purchase_cost"))["s"]))

    eq_cost = eq_net = dep_year = ZERO
    for x in FarmEquipment.objects.filter(entity=e).exclude(status="RETIRED"):
        net, dep = _depreciated(x, as_of)
        eq_cost += _d(x.purchase_cost)
        eq_net += net
        if x.purchase_date and x.purchase_date <= as_of:
            _, dep_before = _depreciated(x, year_start) if x.purchase_date < year_start else (ZERO, ZERO)
            dep_year += dep - dep_before
    add(assets, "Fixed", "Equipment and machinery", eq_net, f"cost {_q2(eq_cost)} less depreciation {_q2(eq_cost - eq_net)}")

    for i in _manual(e, as_of):
        group = {"CASH": "Current", "RECEIVABLE": "Current", "LAND": "Fixed", "OTHER_ASSET": "Other",
                 "PAYABLE": "Current", "LOAN": "Long-term", "OTHER_LIABILITY": "Other"}.get(i.kind, "Other")
        add(assets if i.side == "ASSET" else liabilities, group, i.title, i.amount, f"{i.get_kind_display()} · as of {i.as_of:%d %b %Y}")

    add(liabilities, "Current", "Monthly customers' advance payments", advance)

    total_a = sum((_d(r["amount"]) for r in assets), ZERO)
    total_l = sum((_d(r["amount"]) for r in liabilities), ZERO)

    # The year's result: sales less what was used up.
    sales = produce_sales(e, year_start, as_of)["total"]
    used = -_d(FarmInputMove.objects.filter(item__entity=e, kind__in=("ISSUE", "RETURN", "WASTE"), created__date__range=(year_start, as_of)).aggregate(s=Sum("total_cost"))["s"])
    exp = expenses_qs(e).filter(expense_date__range=(year_start, as_of))
    for prefix in NOT_PROJECT_COST:
        exp = exp.exclude(source__startswith=prefix)
    spent = _d(exp.aggregate(s=Sum("amount"))["s"])
    labour = _d(FarmTask.objects.filter(entity=e, status="DONE", done_at__date__range=(year_start, as_of)).aggregate(s=Sum("labour_cost"))["s"])
    stock_bought = sum((_d(f.chick_cost) * f.placed_count for f in Flock.objects.filter(entity=e, placed_on__range=(year_start, as_of))), ZERO)
    stock_bought += _d(Animal.objects.filter(entity=e, created__date__range=(year_start, as_of)).aggregate(s=Sum("purchase_cost"))["s"])
    year_profit = sales - used - spent - labour - dep_year

    return {
        "farm": e.title, "as_of": as_of.isoformat(),
        "assets": assets, "total_assets": _q2(total_a),
        "liabilities": liabilities, "total_liabilities": _q2(total_l),
        "equity": _q2(total_a - total_l),
        "year": {
            "from": year_start.isoformat(), "to": as_of.isoformat(), "sales": _q2(sales), "inputs_used": _q2(used),
            "expenses": _q2(spent), "labour": _q2(labour), "depreciation": _q2(dep_year),
            "chicks_and_animals_bought": _q2(stock_bought), "profit": _q2(year_profit),
            "note": "Chicks and animals bought are held as livestock (an asset), not a cost, until sold or lost.",
        },
        "note": "Stock and livestock are today's counts: run the balance sheet at the year end.",
    }


def get_balance_sheet(user, data):
    e = _farm(user, admin=True)
    today = timezone.localdate()
    as_of = _date(data.get("as_of"), min(date(today.year, 12, 31), today))
    return balance_sheet(e, as_of)


def balance_item_out(i):
    return {"id": str(i.pk), "side": i.side, "kind": i.kind, "kind_label": i.get_kind_display(), "title": i.title,
            "amount": _q2(i.amount), "as_of": i.as_of.isoformat(), "note": i.note}


def get_balance_items(user, data):
    e = _farm(user, admin=True)
    return {"items": [balance_item_out(i) for i in FarmBalanceItem.objects.filter(entity=e).order_by("-as_of")[:300]],
            "kinds": [{"key": k, "label": v} for k, v in FarmBalanceItem.Kind.choices]}


def save_balance_item(user, data):
    e = _farm(user, admin=True)
    i = _get(FarmBalanceItem, e, data.get("item"), "Item") if data.get("item") else FarmBalanceItem(entity=e, owner=user)
    kind = str(data.get("kind") or i.kind or "").upper()
    if kind not in dict(FarmBalanceItem.Kind.choices):
        raise FarmError("Pick what it is: cash, land, a loan…")
    i.kind = kind
    i.side = "LIABILITY" if kind in ("PAYABLE", "LOAN", "OTHER_LIABILITY") else "ASSET"
    i.title = _str(data.get("title"), 120) or i.title or i.get_kind_display()
    i.amount = _money(data.get("amount"), "amount")
    i.as_of = _date(data.get("as_of"), timezone.localdate())
    i.note = _str(data.get("note"), 300)
    i.save()
    return balance_item_out(i)


def remove_balance_item(user, data):
    e = _farm(user, admin=True)
    _get(FarmBalanceItem, e, data.get("item"), "Item").delete()
    return {"removed": True}


