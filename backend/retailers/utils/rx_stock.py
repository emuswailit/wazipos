# retailers/utils/rx_stock.py — stock and cost while digitizing (user, 2026-12-12: "look into
# pharmacy inventory … cost on the fly; if not exact give adjacent options or say not in stock;
# advise wholesalers with stock and add to orders immediately").
#
#   GetPrescriptionStockAdvice   for every medicine on the prescription (or one being typed in:
#                                product / preparation + quantity), from the pharmacy's own
#                                unexpired stock:
#       exact         what matches (product, or any product of the preparation): units, the
#                     soonest-expiring batch's price, the cost of the prescribed quantity;
#       alternatives  close options in stock when the exact one is short: another brand of the
#                     same preparation, or the same generic in another strength / form — for
#                     the pharmacist to judge (never swapped automatically);
#       wholesalers   pharmaceutical wholesalers with it in stock, cheapest first;
#       status        IN_STOCK | PARTLY | ALTERNATIVE | OUT; plus the prescription's total.
#   OrderPrescriptionItemFromWholesaler  puts the shortfall (or a chosen quantity) of a wholesaler's
#                                batch on the pharmacy's open indent (source PRESCRIPTION), which
#                                becomes a retailer order to that wholesaler as usual.
# Pharmacy staff of the pharmacy handling the prescription only; demo pharmacies see demo
# wholesalers (core/demo.py).

import logging
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from core.constants import EntityType

from .. import models
from .prescription_flow import _get_prescription, _present, _unit_price, pharmacy_has_access, pharmacy_of

log = logging.getLogger(__name__)

MAX_ALTERNATIVES = 5
MAX_WHOLESALERS = 6


def _money(v):
    return str(Decimal(v or 0).quantize(Decimal("0.01")))


def _unexpired():
    today = timezone.localdate()
    return Q(expiry_date__isnull=True) | Q(expiry_date__gte=today)


def _own(pharmacy):
    return (models.RetailerReceipts.objects.filter(_unexpired(), entity=pharmacy, current_unit_quantity__gte=1)
            .exclude(is_active="false").select_related("product", "product__preparation"))


def _summarise(batches, required):
    batches = sorted(batches, key=lambda b: (b.expiry_date is None, b.expiry_date or timezone.localdate(), b.created))
    units = sum(int(b.current_unit_quantity) for b in batches)
    first = batches[0] if batches else None
    price = _unit_price(first) if first else Decimal("0")
    return {
        "in_stock": units,
        "covers": bool(units) and (required < 1 or units >= required),
        "unit_price": _money(price) if first else None,
        "cost": _money(price * max(required, 1)) if first else None,
        "batch": str(first.pk) if first else None,
        "product": str(first.product_id) if first else None,
        "product_title": first.product.title if first else None,
        "expiry_date": first.expiry_date.isoformat() if first and first.expiry_date else None,
    }


def _alternatives(pharmacy, product, preparation, required):
    """In-stock products close to what was prescribed: same preparation (other brand), or the same
    generic(s) in another strength / form."""
    out, seen = [], set()
    own = _own(pharmacy)
    groups = []
    if product is not None and preparation is not None:
        groups.append(("Another brand, same preparation", own.filter(product__preparation=preparation).exclude(product=product)))
    if preparation is not None:
        generics = list(preparation.generics.all()[:5])
        if generics:
            groups.append(("Same medicine, different strength or form",
                           own.filter(product__preparation__generics__in=generics).exclude(product__preparation=preparation).distinct()))
    for why, qs in groups:
        by_product = {}
        for b in qs[:200]:
            by_product.setdefault(b.product_id, []).append(b)
        for pid, batches in by_product.items():
            if pid in seen:
                continue
            seen.add(pid)
            s = _summarise(batches, required)
            prep = batches[0].product.preparation if batches[0].product.preparation_id else None
            s.update({"why": why, "preparation": str(prep.pk) if prep else None, "preparation_title": prep.title if prep else None})
            out.append(s)
    out.sort(key=lambda a: (not a["covers"], Decimal(a["unit_price"] or 0)))
    return out[:MAX_ALTERNATIVES]


def _wholesalers(user, product, preparation, short):
    from core.demo import acting_is_demo
    from wholesalers.models import WholesalerReceipts

    offers = (WholesalerReceipts.objects.filter(
        _unexpired(), entity__entity_type=EntityType.PHARMACEUTICAL_WHOLESALER.value,
        entity__is_demo=acting_is_demo(user), current_unit_quantity__gte=1)
        .exclude(in_placement="false").select_related("entity", "product"))
    if product is not None:
        offers = offers.filter(product=product)
    elif preparation is not None:
        offers = offers.filter(product__preparation=preparation)
    else:
        return []
    best = {}
    for r in offers[:300]:
        price = _unit_price(r)
        if price <= 0:
            continue
        cur = best.setdefault(r.entity_id, {"wholesaler": str(r.entity_id), "wholesaler_title": r.entity.title, "available": 0, "unit_price": None})
        cur["available"] += int(r.current_unit_quantity)
        if cur["unit_price"] is None or price < Decimal(cur["unit_price"]):
            cur.update({"unit_price": _money(price), "wholesaler_receipt": str(r.pk), "product": str(r.product_id),
                        "product_title": r.product.title, "expiry_date": r.expiry_date.isoformat() if r.expiry_date else None})
    rows = sorted(best.values(), key=lambda o: Decimal(o["unit_price"]))[:MAX_WHOLESALERS]
    for o in rows:
        o["suggested_quantity"] = max(1, min(short, o["available"])) if short else 1
        o["cost"] = _money(Decimal(o["unit_price"]) * o["suggested_quantity"])
    return rows


def _advise(user, pharmacy, product, preparation, required):
    if product is None and preparation is None:
        return {"status": "UNMATCHED", "exact": None, "alternatives": [], "wholesalers": []}
    own = _own(pharmacy)
    exact_qs = own.filter(product=product) if product is not None else own.filter(product__preparation=preparation)
    exact = _summarise(list(exact_qs[:200]), required)
    alternatives, wholesalers = [], []
    if not exact["covers"]:
        alternatives = _alternatives(pharmacy, product, preparation, required)
        short = max(required - exact["in_stock"], 0) if required else (0 if exact["in_stock"] else 1)
        wholesalers = _wholesalers(user, product, preparation, short or 1)
    status = ("IN_STOCK" if exact["covers"] else "PARTLY" if exact["in_stock"]
              else "ALTERNATIVE" if alternatives else "OUT")
    return {"status": status, "exact": exact, "alternatives": alternatives, "wholesalers": wholesalers}


def stock_advice(data, user):
    from products.models import Preparation, Products

    pharmacy = pharmacy_of(user)
    if not pharmacy:
        return ["Only pharmacy staff can check stock"], None
    # One medicine being typed in (before it is saved).
    if not _present(data, "prescription") and (_present(data, "product") or _present(data, "preparation")):
        product = Products.objects.filter(pk=data.get("product")).select_related("preparation").first() if _present(data, "product") else None
        preparation = Preparation.objects.filter(pk=data.get("preparation")).first() if _present(data, "preparation") else None
        if product is not None and preparation is None:
            preparation = product.preparation
        try:
            required = max(int(data.get("quantity") or 0), 0)
        except (TypeError, ValueError):
            required = 0
        return [], _advise(user, pharmacy, product, preparation, required)

    errors, p = _get_prescription(data)
    if errors:
        return errors, None
    if not pharmacy_has_access(user, p):
        return ["Only the pharmacy handling this prescription can see its stock"], None
    rows, total, quotable = [], Decimal("0"), 0
    for item in models.PrescriptionItems.objects.filter(prescription=p).select_related("product", "preparation", "product__preparation"):
        required = item.required_unit_quantity or 0
        a = _advise(user, pharmacy, item.product, item.preparation, required)
        a.update({
            "prescription_item": str(item.pk),
            "title": item.product.title if item.product_id else item.preparation.title if item.preparation_id else (item.ai_written or "Unmatched medicine"),
            "required": required,
        })
        if a["exact"] and a["exact"]["covers"] and a["exact"]["cost"]:
            total += Decimal(a["exact"]["cost"])
            quotable += 1
        rows.append(a)
    return [], {"items": rows, "total": _money(total), "in_stock": quotable, "count": len(rows)}


def order_from_wholesaler(data, user):
    """Put a wholesaler's batch on the pharmacy's open indent for this prescription's medicine."""
    from wholesalers.models import WholesalerReceipts

    from .retailer_utils import _create_open_indent, create_retailer_indent_item

    pharmacy = pharmacy_of(user)
    if not pharmacy:
        return ["Only pharmacy staff can order"], None
    item = models.PrescriptionItems.objects.filter(pk=data.get("prescription_item")).select_related("prescription").first() if _present(data, "prescription_item") else None
    if item is not None and not pharmacy_has_access(user, item.prescription):
        return ["This prescription isn't at your pharmacy"], None
    receipt = WholesalerReceipts.objects.filter(pk=data.get("wholesaler_receipt")).select_related("entity").first() if _present(data, "wholesaler_receipt") else None
    if receipt is None:
        return ["Choose a wholesaler's stock to order from"], None
    if item is not None and not ((item.product_id and receipt.product_id == item.product_id)
                                 or (not item.product_id and item.preparation_id and receipt.product.preparation_id == item.preparation_id)):
        return ["That wholesaler's product doesn't match this medicine"], None
    try:
        qty = int(data.get("quantity") or 0)
    except (TypeError, ValueError):
        qty = 0
    if qty < 1:
        return ["Enter how many units to order"], None
    if qty > receipt.current_unit_quantity:
        return [f"{receipt.entity.title} has only {receipt.current_unit_quantity} in stock"], None
    indent = _create_open_indent(user)
    errors, row = create_retailer_indent_item(
        {"retailer_indent": str(indent.pk), "wholesale_receipt": str(receipt.pk), "required_quantity": qty, "source": "PRESCRIPTION"}, user)
    if errors:
        return errors, None
    return [], {"indent": str(indent.pk), "indent_item": str(row.pk), "wholesaler_title": receipt.entity.title,
                "product_title": receipt.product.title, "quantity": qty,
                "cost": _money(_unit_price(receipt) * qty)}
