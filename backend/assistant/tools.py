# assistant/tools.py — what WaziPOS Assistant can read, per kind of business. Read-only.
#
# Every tool reads only the business the owner is working in (user.entity, already checked by
# assistant.services), and only what that kind of business has (user rule 2026-12-12: "context
# limited to their business type"):
#
#   every business   business_overview, sales_summary (from billing's record of every paid
#                    order, so it works for every type), expenses_summary, token_usage
#   stock & tills    stock_status, top_products, credit_owed (shops, pharmacies, agrovets,
#                    boutiques, groceries, dispensaries, restaurants, bars, hotels, farms)
#   supply chain     supply_stock, supply_top_products, supply_buyers, supply_open_orders
#                    (wholesalers, distributors, manufacturers — each reads its own stock and
#                    the orders it receives from the tier below)
#   forecasting      reorder_plan (shops and wholesalers with demand forecasts: what runs out
#                    within the lead time and how much to buy — analytics.ai_analyst)
#   hospitals        hospital_today, hospital_activity (Hospital, Clinic) — counts and money
#                    only, never patient names or clinical details
#   farms            farm_today, flocks, dairy, crops, monthly_customers, delivery_round,
#                    projects, balance_sheet (the farm console's own functions)
#
# People's details are kept to what a question needs: first names and masked phones only.
# Results are compact JSON, cut at MAX_CHARS so one tool can't flood the conversation.

import json
from datetime import date, timedelta
from decimal import Decimal

from django.db.models import Count, Max, Min, Q, Sum
from django.utils import timezone

MAX_CHARS = 12000

WHOLESALERS = ("GeneralWholesaler", "PharmaceuticalWholesaler", "AgrovetWholesaler")
DISTRIBUTORS = ("GeneralDistributor", "PharmaceuticalDistributor", "AgrovetDistributor")
MANUFACTURERS = ("GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer")
SUPPLY = WHOLESALERS + DISTRIBUTORS + MANUFACTURERS

HOSPITALS = ("Hospital", "Clinic")

SHOP_LIKE = ("GeneralRetailer", "PharmaceuticalRetailer", "AgrovetRetailer", "Boutique", "Grocery", "Dispensary",
             "Restaurant", "Bar", "Hotel", "Farm")


class ToolError(Exception):
    pass


def _f(v):
    try:
        return round(float(v or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _day(v, default):
    if not v:
        return default
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise ToolError(f"Dates must look like 2026-12-01 (got {v!r})")


def _range(inp, days=30):
    today = timezone.localdate()
    to = _day(inp.get("date_to"), today)
    frm = _day(inp.get("date_from"), to - timedelta(days=days - 1))
    if frm > to:
        frm, to = to, frm
    if (to - frm).days > 400:
        raise ToolError("Ask for at most about a year at a time")
    return frm, to


def _first(name):
    return (str(name or "").strip().split(" ") or [""])[0].title() or "Customer"


def _mask(phone):
    p = str(phone or "")
    return f"…{p[-3:]}" if len(p) >= 3 else ""


DATES = {
    "date_from": {"type": "string", "description": "First day, YYYY-MM-DD. Default: 30 days before date_to."},
    "date_to": {"type": "string", "description": "Last day, YYYY-MM-DD. Default: today."},
}


# ---------------------------------------------------------------- every business

def business_overview(user, e, inp):
    from billing import services as billing
    from employees.models import Employees

    w = billing.wallet_for(e)
    month = timezone.localdate().replace(day=1)
    return {
        "business": e.title, "type": e.entity_type, "town": getattr(e, "town", "") or "",
        "on_wazipos_since": e.created.date().isoformat() if getattr(e, "created", None) else None,
        "active_staff": Employees.objects.filter(entity=e, is_active="true").count(),
        "wazipos_tokens": {"balance": _f(w.balance), "billing_mode": billing.mode_of(e, w)},
        "this_month_sales": sales_summary(user, e, {"date_from": month.isoformat(), "group_by": "kind"})["totals"],
        "today": timezone.localdate().isoformat(),
    }


def sales_summary(user, e, inp):
    """Paid orders as WaziPOS counts them for billing: every type of business has them."""
    from billing.models import TokenLedger
    from billing.pricing import METERS

    frm, to = _range(inp)
    rows = TokenLedger.objects.filter(entity=e, kind__in=("USAGE", "COVERED"), created__date__range=(frm, to)).exclude(meter="")
    totals = rows.aggregate(value=Sum("order_value"), n=Count("id"))
    out = {"from": frm.isoformat(), "to": to.isoformat(),
           "totals": {"paid_orders": totals["n"] or 0, "sales_kes": _f(totals["value"])},
           "note": "Every paid order or bill recorded in WaziPOS (cash, M-Pesa, cards, credit when paid)."}
    group = str(inp.get("group_by") or "day")
    if group == "kind":
        out["by_kind"] = [{"kind": METERS.get(r["meter"], (r["meter"],))[0], "orders": r["n"], "sales_kes": _f(r["v"])}
                          for r in rows.values("meter").annotate(n=Count("id"), v=Sum("order_value")).order_by("-v")]
    else:
        by = {}
        for r in rows.values("created__date").annotate(n=Count("id"), v=Sum("order_value")):
            d = r["created__date"]
            key = (d - timedelta(days=d.weekday())).isoformat() if group == "week" else d.isoformat()
            row = by.setdefault(key, {"orders": 0, "sales_kes": 0.0})
            row["orders"] += r["n"]
            row["sales_kes"] = round(row["sales_kes"] + _f(r["v"]), 2)
        out[f"by_{'week' if group == 'week' else 'day'}"] = [{"period": k, **v} for k, v in sorted(by.items())]
    return out


def expenses_summary(user, e, inp):
    from expenses.models import EntityExpenses

    frm, to = _range(inp)
    qs = EntityExpenses.objects.filter(entity=e, expense_date__range=(frm, to))
    total = qs.aggregate(s=Sum("amount"))["s"]
    return {
        "from": frm.isoformat(), "to": to.isoformat(), "total_kes": _f(total),
        "by_category": [{"category": r["expense_category__title"] or "Uncategorised", "kes": _f(r["s"]), "entries": r["n"]}
                        for r in qs.values("expense_category__title").annotate(s=Sum("amount"), n=Count("id")).order_by("-s")[:20]],
        "largest": [{"date": x.expense_date.isoformat() if x.expense_date else None, "kes": _f(x.amount),
                     "what": (x.description or "")[:80], "paid_to": (x.payee or "")[:60]}
                    for x in qs.order_by("-amount")[:10]],
    }


def token_usage(user, e, inp):
    from billing import services as billing
    from billing.models import TokenLedger

    month = timezone.localdate().replace(day=1)
    rows = TokenLedger.objects.filter(entity=e, created__date__gte=month)
    w = billing.wallet_for(e)
    return {
        "balance": _f(w.balance), "billing_mode": billing.mode_of(e, w), "month_from": month.isoformat(),
        "by_kind": [{"kind": r["kind"], "meter": r["meter"], "tokens": _f(r["s"]), "entries": r["n"]}
                    for r in rows.values("kind", "meter").annotate(s=Sum("tokens"), n=Count("id")).order_by("s")],
        "note": "One WaziPOS token = KES 1. Negative = used, positive = bought / bonus.",
    }


# ---------------------------------------------------------------- stock & tills

def stock_status(user, e, inp):
    from retailers.models import RetailerReceipts

    show = str(inp.get("show") or "low")
    low_at = int(inp.get("low_at") or 5)
    limit = min(int(inp.get("limit") or 30), 80)
    today = timezone.localdate()
    qs = RetailerReceipts.objects.filter(entity=e).exclude(source="FARM")  # a farm's own store isn't for sale
    rows = list(qs.values("product__title").annotate(
        qty=Sum("current_unit_quantity"), lines=Count("id"), price=Min("final_unit_selling_price"),
        soonest=Min("expiry_date", filter=Q(current_unit_quantity__gt=0))))
    items = []
    for r in rows:
        qty = r["qty"] or 0
        exp = r["soonest"]
        days = (exp - today).days if exp else None
        if show == "out" and qty > 0:
            continue
        if show == "low" and not (0 < qty <= low_at):
            continue
        if show == "expiring" and (days is None or days > int(inp.get("within_days") or 60)):
            continue
        items.append({"product": r["product__title"], "in_stock": qty, "price_kes": _f(r["price"]),
                      "expires": exp.isoformat() if exp else None, "days_to_expiry": days})
    key = {"expiring": lambda x: x["days_to_expiry"] if x["days_to_expiry"] is not None else 99999}.get(show, lambda x: x["in_stock"])
    items.sort(key=key)
    return {"show": show, "products_matching": len(items), "items": items[:limit],
            "products_stocked": len(rows), "out_of_stock": sum(1 for r in rows if (r["qty"] or 0) <= 0)}


def top_products(user, e, inp):
    from retailers.models import CustomerOrderItems

    frm, to = _range(inp)
    limit = min(int(inp.get("limit") or 15), 50)
    qs = (CustomerOrderItems.objects.filter(customer_order__entity=e, customer_order__is_paid="true",
                                            customer_order__created__date__range=(frm, to))
          .exclude(customer_order__status="CANCELLED"))
    rows = qs.values("retailer_receipt__product__title").annotate(qty=Sum("total_quantity"), kes=Sum("item_net_price_total"), orders=Count("customer_order", distinct=True))
    order = "-qty" if inp.get("by") == "quantity" else "-kes"
    best = [{"product": r["retailer_receipt__product__title"], "quantity": _f(r["qty"]), "sales_kes": _f(r["kes"]), "orders": r["orders"]}
            for r in rows.order_by(order)[:limit]]
    slow = []
    if inp.get("include_slow"):
        slow = [{"product": r["retailer_receipt__product__title"], "quantity": _f(r["qty"]), "sales_kes": _f(r["kes"])}
                for r in rows.order_by(order[1:])[:10]]
    return {"from": frm.isoformat(), "to": to.isoformat(), "best_sellers": best, "slowest_sellers": slow,
            "note": "Point-of-sale and online shop orders, paid and not cancelled."}


def credit_owed(user, e, inp):
    from retailers.models import CustomerOrders

    today = timezone.localdate()
    qs = (CustomerOrders.objects.filter(entity=e, selected_payment_method__title__iexact="CREDIT")
          .exclude(is_paid="true").exclude(status="CANCELLED").select_related("order_number"))
    items, total, overdue = [], Decimal("0"), Decimal("0")
    for o in qs.order_by("due_date")[:200]:
        owed = Decimal(str(o.order_net_price_total or o.order_price_total or 0)) - Decimal(str(o.paid_total or 0))
        if owed <= 0:
            continue
        late = (today - o.due_date).days if o.due_date and o.due_date < today else 0
        total += owed
        overdue += owed if late else 0
        items.append({"customer": _first(o.customer_name), "phone": _mask(o.customer_phone), "owes_kes": _f(owed),
                      "due": o.due_date.isoformat() if o.due_date else None, "days_overdue": late,
                      "order": o.order_number.document_number if o.order_number_id else str(o.pk)[:8]})
    return {"credit_orders_open": len(items), "total_owed_kes": _f(total), "overdue_kes": _f(overdue),
            "orders": items[:40], "tip": "Overdue credit orders have a Send reminder button in Customer orders."}


# ---------------------------------------------------------------- supply chain
# One shape for the three tiers; each reads its own stock model and the orders it receives.

def _supply(e):
    """Where this tier keeps stock and receives orders (models imported lazily)."""
    t = e.entity_type
    if t in WHOLESALERS:
        from wholesalers.models import RetailerOrderItems, RetailerOrders, WholesalerReceipts

        return {
            "stock": WholesalerReceipts.objects.filter(entity=e), "qty": "current_unit_quantity",
            "price": "final_unit_selling_price", "expiry": "expiry_date", "product": "product__title",
            "orders": RetailerOrders.objects.filter(wholesaler=e), "buyer": "retailer__title", "buyers": "retailers",
            "order_total": "final_price_total", "unpaid": Q(is_paid="false") | Q(is_paid__isnull=True),
            "ref": "document_number__document_number",
            "items": RetailerOrderItems.objects.filter(retailer_order__wholesaler=e), "item_order": "retailer_order",
            "item_product": "wholesaler_receipt__product__title", "item_qty": "total_quantity", "item_kes": "item_final_price_total",
        }
    if t in DISTRIBUTORS:
        from distributors.models import DistributorReceipts, WholesalerOrderItems, WholesalerOrders

        return {
            "stock": DistributorReceipts.objects.filter(entity=e), "qty": "current_unit_quantity",
            "price": "final_unit_selling_price", "expiry": "expiry_date", "product": "product__title",
            "orders": WholesalerOrders.objects.filter(distributor=e), "buyer": "wholesaler__title", "buyers": "wholesalers",
            "order_total": "final_price_total", "unpaid": Q(is_paid="false") | Q(is_paid__isnull=True),
            "ref": "reference_number",
            "items": WholesalerOrderItems.objects.filter(wholesaler_order__distributor=e), "item_order": "wholesaler_order",
            "item_product": "distributor_receipt__product__title", "item_qty": "total_quantity", "item_kes": "item_final_price_total",
        }
    if t in MANUFACTURERS:
        from manufacturers.models import DistributorPurchaseOrderItems, DistributorPurchaseOrders, ManufacturerBatches

        return {
            "stock": ManufacturerBatches.objects.filter(entity=e), "qty": "current_quantity",
            "price": "final_unit_price", "expiry": "expiry_date", "product": "product__title",
            "orders": DistributorPurchaseOrders.objects.filter(manufacturer=e), "buyer": "distributor__title", "buyers": "distributors",
            "order_total": "final_price_total", "unpaid": Q(is_paid=False),
            "ref": "reference_number",
            "items": DistributorPurchaseOrderItems.objects.filter(order__manufacturer=e), "item_order": "order",
            "item_product": "batch__product__title", "item_qty": "total_quantity", "item_kes": "item_total",
        }
    raise ToolError("This business doesn't keep supply-chain stock")


DONE_STATUSES = ("COMPLETED", "RECEIVED", "CANCELLED", "REJECTED")


def _live_orders(c):
    return c["orders"].exclude(status__in=("CANCELLED", "REJECTED"))


def supply_stock(user, e, inp):
    c = _supply(e)
    show = str(inp.get("show") or "low")
    low_at = int(inp.get("low_at") or 20)
    limit = min(int(inp.get("limit") or 30), 80)
    today = timezone.localdate()
    rows = list(c["stock"].values(c["product"]).annotate(
        qty=Sum(c["qty"]), batches=Count("id"), price=Min(c["price"]),
        soonest=Min(c["expiry"], filter=Q(**{f"{c['qty']}__gt": 0}))))
    items = []
    for r in rows:
        qty = r["qty"] or 0
        exp = r["soonest"]
        days = (exp - today).days if exp else None
        if show == "out" and qty > 0:
            continue
        if show == "low" and not (0 < qty <= low_at):
            continue
        if show == "expiring" and (days is None or days > int(inp.get("within_days") or 90)):
            continue
        items.append({"product": r[c["product"]], "in_stock": qty, "batches": r["batches"], "price_kes": _f(r["price"]),
                      "expires": exp.isoformat() if exp else None, "days_to_expiry": days})
    key = {"expiring": lambda x: x["days_to_expiry"] if x["days_to_expiry"] is not None else 99999}.get(show, lambda x: x["in_stock"])
    items.sort(key=key)
    return {"show": show, "products_matching": len(items), "items": items[:limit],
            "products_stocked": len(rows), "out_of_stock": sum(1 for r in rows if (r["qty"] or 0) <= 0)}


def supply_top_products(user, e, inp):
    c = _supply(e)
    frm, to = _range(inp)
    limit = min(int(inp.get("limit") or 15), 50)
    o = c["item_order"]
    qs = c["items"].filter(**{f"{o}__created__date__range": (frm, to)}).exclude(**{f"{o}__status__in": ("CANCELLED", "REJECTED")})
    rows = qs.values(c["item_product"]).annotate(qty=Sum(c["item_qty"]), kes=Sum(c["item_kes"]), orders=Count(o, distinct=True))
    order = "-qty" if inp.get("by") == "quantity" else "-kes"
    best = [{"product": r[c["item_product"]], "quantity": _f(r["qty"]), "sales_kes": _f(r["kes"]), "orders": r["orders"]}
            for r in rows.order_by(order)[:limit]]
    return {"from": frm.isoformat(), "to": to.isoformat(), "best_sellers": best,
            "note": f"Orders received from {c['buyers']} in the period, not cancelled or rejected."}


def supply_buyers(user, e, inp):
    c = _supply(e)
    frm, to = _range(inp, days=90)
    limit = min(int(inp.get("limit") or 20), 60)
    live = _live_orders(c)
    period = live.filter(created__date__range=(frm, to))
    top = [{"buyer": r[c["buyer"]], "orders": r["n"], "value_kes": _f(r["kes"]), "last_order": r["last"].date().isoformat() if r["last"] else None}
           for r in period.values(c["buyer"]).annotate(n=Count("id"), kes=Sum(c["order_total"]), last=Max("created")).order_by("-kes")[:limit]]
    owing = live.filter(c["unpaid"]).filter(order_terms="CREDIT")
    today = timezone.localdate()
    debts = []
    for r in owing.values(c["buyer"]).annotate(n=Count("id"), kes=Sum(c["order_total"]), oldest=Min("created")).order_by("-kes")[:limit]:
        debts.append({"buyer": r[c["buyer"]], "unpaid_credit_orders": r["n"], "owes_kes": _f(r["kes"]),
                      "oldest_unpaid_days": (today - r["oldest"].date()).days if r["oldest"] else None})
    # Buyers who used to order and have gone quiet in the last 30 days.
    recent = set(live.filter(created__date__gte=today - timedelta(days=30)).values_list(c["buyer"], flat=True))
    quiet = [b["buyer"] for b in top if b["buyer"] not in recent][:10]
    return {"from": frm.isoformat(), "to": to.isoformat(), "top_buyers": top, "owing_on_credit": debts,
            "total_owed_kes": _f(sum(d["owes_kes"] for d in debts)), "gone_quiet_30_days": quiet}


def supply_open_orders(user, e, inp):
    c = _supply(e)
    today = timezone.localdate()
    open_qs = c["orders"].exclude(status__in=DONE_STATUSES)
    by_status = {r["status"]: {"orders": r["n"], "value_kes": _f(r["kes"])}
                 for r in open_qs.values("status").annotate(n=Count("id"), kes=Sum(c["order_total"])).order_by("status")}
    oldest = [{"order": r[c["ref"]] or "", "buyer": r[c["buyer"]], "status": r["status"], "value_kes": _f(r[c["order_total"]]),
               "waiting_days": (today - r["created"].date()).days}
              for r in open_qs.order_by("created").values(c["ref"], c["buyer"], "status", c["order_total"], "created")[:15]]
    return {"open_by_status": by_status, "open_orders": sum(v["orders"] for v in by_status.values()), "oldest_open": oldest,
            "tip": "Orders waiting longest are listed first; SUBMITTED / PAID ones need processing."}


# ---------------------------------------------------------------- forecasting

def reorder_plan(user, e, inp):
    from analytics.services.ai_analyst import profit_outlook
    from analytics.utils.domains import tier_of

    tier = tier_of(e.entity_type)
    if not tier:
        raise ToolError("Demand forecasts aren't kept for this kind of business")
    out = profit_outlook(e.id, tier)
    products = out.get("products") or []
    limit = min(int(inp.get("limit") or 25), 60)
    need = [p for p in products if (p.get("reorder_qty") or 0) > 0]
    need.sort(key=lambda p: (p.get("stockout_on") or "9999", -(p.get("profit_at_risk") or 0)))
    rows = [{"product": p["title"], "on_hand": p["on_hand"], "days_of_cover": p["days_of_cover"], "runs_out_on": p["stockout_on"],
             "buy_qty": p["reorder_qty"], "unit_cost_kes": p["unit_cost"], "buy_cost_kes": round((p["reorder_qty"] or 0) * (p["unit_cost"] or 0), 2) or None,
             "profit_at_risk_kes": p["profit_at_risk"], "forecast_accuracy_pct": p["accuracy_pct"]} for p in need[:limit]]
    slow = sorted((p for p in products if (p.get("slow_stock_value") or 0) > 0), key=lambda p: -(p["slow_stock_value"] or 0))[:10]
    return {"forecast_date": out.get("run_date"), "lead_time_days": out.get("lead_time_days"), "horizon_days": out.get("horizon_days"),
            "to_buy": rows, "products_to_buy": len(need),
            "total_buy_cost_kes": round(sum(r["buy_cost_kes"] or 0 for r in rows), 2),
            "slow_stock": [{"product": p["title"], "slow_stock_value_kes": p["slow_stock_value"]} for p in slow],
            "note": out.get("note") or "From WaziPOS demand forecasts (the most accurate model per product). Quantities cover the lead time plus the forecast horizon."}


# ---------------------------------------------------------------- hospitals & clinics
# Health records: counts, waiting times and money only — no patient names or clinical notes.

def _waiting(qs, now):
    first = qs.order_by("created").values_list("created", flat=True).first()
    return round((now - first).total_seconds() / 3600, 1) if first else None


def hospital_today(user, e, inp):
    from hospitals import models as h

    now = timezone.now()
    today = timezone.localdate()
    appts = h.Appointments.objects.filter(entity=e, slot__start_time__date=today)
    in_dept = h.DepartmentalVisit.objects.filter(entity=e, is_active=True)
    inpatients = h.Admission.objects.filter(entity=e, discharge_date__isnull=True)
    out = {
        "appointments_today": {r["attendance_status"] or "UNSET": r["n"] for r in appts.values("attendance_status").annotate(n=Count("id"))},
        "patients_in_departments": {r["department__title"] or "—": r["n"] for r in in_dept.values("department__title").annotate(n=Count("id")).order_by("-n")},
        "longest_wait_in_department_hours": _waiting(in_dept, now),
        "inpatients": inpatients.count(),
        "inpatients_by_ward": {r["destination_department__title"] or "—": r["n"] for r in inpatients.values("destination_department__title").annotate(n=Count("id")).order_by("-n")},
        "admitted_over_14_days": inpatients.filter(admission_date__lt=now - timedelta(days=14)).count(),
    }
    for key, model in (("laboratory", h.LaboratoryOrders), ("radiology", h.RadiologyOrders), ("physiotherapy", h.PhysiotherapyOrders)):
        pending = model.objects.filter(entity=e).exclude(status__in=("CLOSED", "COMPLETE", "CANCELLED")).exclude(is_closed="true")
        out[f"{key}_orders_pending"] = pending.count()
        out[f"{key}_oldest_pending_hours"] = _waiting(pending, now)
        out[f"{key}_unpaid_kes"] = _f(pending.exclude(is_paid="true").aggregate(v=Sum("order_total_price"))["v"])
    queue = h.HospitalPrescription.objects.filter(entity=e, status="QUEUING", is_dispensed="false").exclude(is_closed="true")
    out["prescriptions_waiting_at_pharmacy"] = queue.count()
    out["oldest_prescription_wait_hours"] = _waiting(queue, now)
    missed = h.HospitalPrescriptionItemAdministrations.objects.filter(entity=e, administration_date__lt=today,
                                                                      administration_date__gte=today - timedelta(days=3)).exclude(is_administered="true")
    out["ward_doses_not_recorded_last_3_days"] = missed.count()
    out["ward_doses_due_today_not_recorded"] = h.HospitalPrescriptionItemAdministrations.objects.filter(
        entity=e, administration_date=today, administration_time__lte=timezone.localtime(now).time()).exclude(is_administered="true").count()
    out["note"] = "Counts only. Open the Hospital console (Queues, Lab & imaging, Pharmacy, Wards) to act."
    return out


def hospital_activity(user, e, inp):
    from hospitals import models as h

    frm, to = _range(inp)
    rng = {"created__date__range": (frm, to)}
    visits = h.DepartmentalVisit.objects.filter(entity=e, **rng)
    out = {
        "from": frm.isoformat(), "to": to.isoformat(),
        "department_visits": visits.count(),
        "visits_by_department": {r["department__title"] or "—": r["n"] for r in visits.values("department__title").annotate(n=Count("id")).order_by("-n")[:15]},
        "appointments": {r["attendance_status"] or "UNSET": r["n"] for r in h.Appointments.objects.filter(entity=e, slot__start_time__date__range=(frm, to)).values("attendance_status").annotate(n=Count("id"))},
        "admissions": h.Admission.objects.filter(entity=e, admission_date__date__range=(frm, to)).count(),
        "discharges": h.Admission.objects.filter(entity=e, discharge_date__date__range=(frm, to)).count(),
    }
    for key, model in (("laboratory", h.LaboratoryOrders), ("radiology", h.RadiologyOrders), ("physiotherapy", h.PhysiotherapyOrders),
                       ("pharmacy", h.PrescriptionOrders)):
        qs = model.objects.filter(entity=e, **rng).exclude(status="CANCELLED")
        agg = qs.aggregate(n=Count("id"), kes=Sum("order_total_price"), paid=Sum("order_total_price", filter=Q(is_paid="true")))
        out[key] = {"orders": agg["n"], "value_kes": _f(agg["kes"]), "paid_kes": _f(agg["paid"])}
    out["note"] = "Hospital orders created in the period (not cancelled)."
    return out


# ---------------------------------------------------------------- farms

def _farm_call(fn, user, data=None):
    from farms.services import FarmError

    try:
        return fn(user, data or {})
    except FarmError as ex:
        raise ToolError(ex.message)


def farm_today(user, e, inp):
    from farms import insights, services

    ov = _farm_call(services.overview, user)
    return {"alerts": _farm_call(insights.get_alerts, user), "overview": ov}


def flocks(user, e, inp):
    from farms import livestock

    return {"flocks": _farm_call(livestock.get_flocks, user)}


def dairy(user, e, inp):
    from farms import livestock

    herd = _farm_call(livestock.get_animals, user)
    herd = herd.get("animals", herd) if isinstance(herd, dict) else herd
    keep = ("tag", "name", "breed", "status", "breeding_status", "in_milk", "expected_calving_on", "milk_withdrawal_until")
    return {"milk": _farm_call(livestock.milk_summary, user, {"days": inp.get("days") or 14}),
            "herd": [{k: a.get(k) for k in keep} for a in (herd or [])[:80] if isinstance(a, dict)]}


def crops(user, e, inp):
    from farms import crops as c

    return {"plantings": _farm_call(c.get_plantings, user)}


def monthly_customers(user, e, inp):
    from farms import accounts

    d = _farm_call(accounts.get_customers, user, {"owing": bool(inp.get("owing_only"))})
    return {"total_owed_kes": d["total_owed"], "total_overdue_kes": d["total_overdue"], "defaulters": d["defaulters"],
            "customers": [{"customer": _first(c["name"]), "phone": _mask(c["phone"]), "route": c["route"], "status": c["status"],
                           "standing_order": [f"{l['quantity']} {l['produce']['unit']} {l['produce']['title']} ({l['days']})" for l in c["lines"]],
                           "owes_kes": c["owes"], "overdue_kes": c["overdue"], "days_overdue": c["days_overdue"], "on_hold": c["held"]}
                          for c in d["customers"][:60]]}


def delivery_round(user, e, inp):
    from farms import accounts

    d = _farm_call(accounts.get_round, user, {"day": inp.get("day")} if inp.get("day") else {})
    return {"day": d["day"], "summary": d["summary"], "to_load": d["to_load"],
            "not_delivered": [{"customer": _first(s["customer"]["name"]),
                               "why": [f"{m['reason_label']}{(': ' + m['note']) if m['note'] else ''}" for m in s["missed"]]}
                              for s in d["stops"] if s["state"] == "MISSED"]}


def projects(user, e, inp):
    from farms import books

    return {"projects": _farm_call(books.get_projects, user, {"status": inp.get("status")} if inp.get("status") else {})}


def balance_sheet(user, e, inp):
    from farms import books

    return _farm_call(books.get_balance_sheet, user, {"as_of": inp.get("as_of")} if inp.get("as_of") else {})


# ---------------------------------------------------------------- registry

def _tool(name, description, props=None, required=None):
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": props or {}, "required": required or [], "additionalProperties": False}}


COMMON = [
    (business_overview, _tool("business_overview", "The business's name, type, staff count, WaziPOS token balance and this month's sales. Use first when unsure.")),
    (sales_summary, _tool("sales_summary", "Paid orders / bills and their value over a period, by day, week or kind of order. Works for every business.",
                          {**DATES, "group_by": {"type": "string", "enum": ["day", "week", "kind"]}})),
    (expenses_summary, _tool("expenses_summary", "Expenses recorded in WaziPOS over a period: total, by category and the largest ones.", DATES)),
    (token_usage, _tool("token_usage", "WaziPOS token balance and what used tokens this month (orders, services, this assistant).")),
]
SHOP = [
    (stock_status, _tool("stock_status", "Stock on hand per product: low, out of stock, or expiring soon.",
                         {"show": {"type": "string", "enum": ["low", "out", "expiring", "all"]},
                          "low_at": {"type": "integer", "description": "Count as low at or below this many units (default 5)."},
                          "within_days": {"type": "integer", "description": "For expiring: within this many days (default 60)."},
                          "limit": {"type": "integer"}})),
    (top_products, _tool("top_products", "Best (and optionally slowest) selling products over a period, by sales value or quantity.",
                         {**DATES, "by": {"type": "string", "enum": ["value", "quantity"]}, "limit": {"type": "integer"},
                          "include_slow": {"type": "boolean"}})),
    (credit_owed, _tool("credit_owed", "Customers who bought on credit and haven't paid: amounts, due dates, days overdue.")),
]
SUPPLY_PACK = [
    (supply_stock, _tool("supply_stock", "Stock on hand per product (all batches): low, out of stock, or expiring soon.",
                         {"show": {"type": "string", "enum": ["low", "out", "expiring", "all"]},
                          "low_at": {"type": "integer", "description": "Count as low at or below this many units (default 20)."},
                          "within_days": {"type": "integer", "description": "For expiring: within this many days (default 90)."},
                          "limit": {"type": "integer"}})),
    (supply_top_products, _tool("supply_top_products", "Best-selling products in the orders this business received over a period, by value or quantity.",
                                {**DATES, "by": {"type": "string", "enum": ["value", "quantity"]}, "limit": {"type": "integer"}})),
    (supply_buyers, _tool("supply_buyers", "The businesses that buy from this one: top buyers by value, who owes on credit and for how long, and regular buyers who have gone quiet. Default: last 90 days.",
                          {**DATES, "limit": {"type": "integer"}})),
    (supply_open_orders, _tool("supply_open_orders", "Orders received and not finished yet, by status, with the ones waiting longest.")),
]
FORECAST = [
    (reorder_plan, _tool("reorder_plan", "What to buy now: products that run out within the supplier lead time, how many to buy and what it costs, from WaziPOS demand forecasts; plus slow stock.",
                         {"limit": {"type": "integer"}})),
]
FORECAST_TYPES = ("GeneralRetailer", "PharmaceuticalRetailer", "AgrovetRetailer", "Boutique", "Grocery", "Dispensary") + WHOLESALERS
HOSPITAL_PACK = [
    (hospital_today, _tool("hospital_today", "Right now: appointments today, patients waiting in each department and the longest wait, inpatients by ward, pending lab / radiology / physiotherapy orders, prescriptions waiting at the pharmacy, ward doses not recorded as given. Counts only.")),
    (hospital_activity, _tool("hospital_activity", "Activity over a period: visits by department, appointments by outcome, admissions and discharges, and lab, radiology, physiotherapy and pharmacy orders with their value and how much is paid.", DATES)),
]
FARM = [
    (farm_today, _tool("farm_today", "Today on the farm: alerts (tasks, vaccinations, temperatures, egg / milk drops, withdrawals, restocking) and the month's money.")),
    (flocks, _tool("flocks", "Poultry flocks: birds alive, mortality, feed, eggs and lay rate, age, withdrawal periods.")),
    (dairy, _tool("dairy", "Milk per day and per cow, drops, and the herd's breeding states and withdrawals.",
                  {"days": {"type": "integer", "description": "Days of milk records (default 14)."}})),
    (crops, _tool("crops", "Plantings: crop, stage, inputs used, sprays and safe-harvest dates, harvests and money.")),
    (monthly_customers, _tool("monthly_customers", "Customers on standing orders who pay monthly: what each takes, owes, overdue days, on hold.",
                              {"owing_only": {"type": "boolean"}})),
    (delivery_round, _tool("delivery_round", "A day's delivery round: stops delivered / not delivered (with reasons) and what to load.",
                           {"day": {"type": "string", "description": "YYYY-MM-DD, default today."}})),
    (projects, _tool("projects", "Farm projects (flocks, herds, seasons) with their profit and loss.",
                     {"status": {"type": "string", "enum": ["ACTIVE", "CLOSED", "PLANNED"]}})),
    (balance_sheet, _tool("balance_sheet", "The farm's balance sheet and the year's profit.",
                          {"as_of": {"type": "string", "description": "YYYY-MM-DD, default today."}})),
]


def packs_for(entity_type):
    out = list(COMMON)
    if entity_type in SHOP_LIKE:
        out += SHOP
    if entity_type in SUPPLY:
        out += SUPPLY_PACK
    if entity_type in HOSPITALS:
        out += HOSPITAL_PACK
    if entity_type in FORECAST_TYPES:
        out += FORECAST
    if entity_type == "Farm":
        out += FARM
    return out


def definitions(entity_type):
    """Tool definitions for the API, in a fixed order (keeps the prompt cache warm)."""
    return [d for _, d in packs_for(entity_type)]


def run(user, e, name, inp):
    """(result text, is_error) for one tool call."""
    fns = {d["name"]: fn for fn, d in packs_for(e.entity_type)}
    fn = fns.get(name)
    if fn is None:
        return json.dumps({"error": f"{name} isn't available for this business"}), True
    if not isinstance(inp, dict):
        return json.dumps({"error": "Tool input must be an object"}), True
    try:
        out = json.dumps(fn(user, e, inp), default=str, ensure_ascii=False)
    except ToolError as ex:
        return json.dumps({"error": str(ex)}), True
    except Exception as ex:  # noqa: BLE001 - a tool failing is told to the model, not the user
        import logging

        logging.getLogger(__name__).exception("Assistant tool %s failed", name)
        return json.dumps({"error": f"Couldn't read that just now ({type(ex).__name__})"}), True
    if len(out) > MAX_CHARS:
        out = out[:MAX_CHARS] + ' …[cut: ask for a shorter period or fewer items]'
    return out, False
