# farms/agrovets.py — farmers and agrovets: find the inputs, buy them, and book them into the store.
#
# Buying is the shop's: a farm's people order from an agrovet's shop front like any shopper
# (retailers.CustomerOrders: mobile money, delivery through logistics, escrow, payouts). The farm
# side adds:
#
#   NearbyAgrovets {q?, radius_km?}        agrovets around the farm, nearest first; with q, only those
#                                           stocking it, with what matched and the price
#   WhereToBuy {item}                        agrovets stocking a farm input (by its catalogue product,
#                                           else by its name), cheapest and nearest
#   RestockList                              inputs at or below their reorder level, each with offers
#   SearchInputProducts {q}                  the catalogue's farm products (vet, agrochemical, seed,
#                                           feed, fertiliser) to link an input to
#   LinkInputProduct {item, product}         link: withdrawal days come from the product
#   GetAgrovetOrders                         my orders from agrovets, and whether booked into the store
#   ReceiveAgrovetOrder {order, lines?: [{item_id, input?}]}
#                                           book a delivered / collected order into the farm's inputs
#                                           (quantity, cost paid, supplier, receipt = order) once;
#                                           the purchase becomes an expense automatically

from decimal import Decimal

from django.contrib.gis.db.models.functions import Distance
from django.contrib.gis.measure import D
from django.db import transaction
from django.db.models import Q

from farms.models import FarmInput, FarmInputMove
from farms.services import FarmError, _farm, _get, _q2, _q3, _str, input_out, receive_input

AGROVET_TYPES = ("AgrovetRetailer",)
FARM_DOMAINS = ("VETERINARY", "AGROCHEMICAL")
CATEGORY_WORDS = {  # catalogue category / name → farm input category
    "FERTILISER": ("fertili", "manure", "dap", "can ", "npk", "urea", "foliar"),
    "SEED": ("seed", "seedling", "hybrid"),
    "FEED": ("feed", "meal", "mash", "pellet", "lick", "mineral", "supplement"),
    "VET": ("vaccine", "dewormer", "antibiotic", "acaricide", "veterinary", "injection"),
    "AGROCHEMICAL": ("pesticide", "herbicide", "fungicide", "insecticide", "spray"),
}


def _farm_point(e):
    from logistics.utils.deliveries import entity_point

    return entity_point(e)


def _agrovets(e, user, q="", radius_km=50):
    from core.demo import is_demo_entity
    from core.market_search import matching_entities
    from authentication.models import Entities

    from core.market_search import on_market_q

    qs = Entities.objects.filter(on_market_q(), is_active=True, entity_type__in=AGROVET_TYPES, is_demo=bool(is_demo_entity(e)))
    if q:
        qs = qs.filter(Q(id__in=list(matching_entities(q, types=AGROVET_TYPES))) | Q(title__icontains=q))
    here = _farm_point(e)
    if here is not None:
        qs = (qs.filter(locations__point__isnull=False)
              .annotate(distance=Distance("locations__point", here))
              .filter(distance__lte=D(km=radius_km)).order_by("distance"))
    else:
        qs = qs.order_by("title")
    return qs.distinct()[:40], here is not None


def _agrovet_out(a, matches=None):
    dist = getattr(a, "distance", None)
    return {
        "id": str(a.pk), "title": a.title, "entity_type": a.entity_type, "phone": getattr(a, "phone", None),
        "town": getattr(a, "town", None) or "",
        "distance_km": round(dist.km, 1) if dist is not None else None,
        "matches": matches or {"count": 0, "items": []},
    }


def nearby_agrovets(user, data):
    from core.market_search import matches_for

    e = _farm(user)
    q = _str(data.get("q"), 80)
    try:
        radius = min(max(float(data.get("radius_km") or 50), 2), 300)
    except (TypeError, ValueError):
        radius = 50
    rows, located = _agrovets(e, user, q, radius)
    found = matches_for([a.pk for a in rows], q) if q else {}
    return {"located": located,
            "note": None if located else "Set the farm's location to see agrovets nearest you first.",
            "agrovets": [_agrovet_out(a, found.get(str(a.pk))) for a in rows]}


def _query_for(i):
    return (i.product.title if i.product_id else i.title) or ""


def where_to_buy(user, data):
    e = _farm(user)
    i = _get(FarmInput, e, data.get("item"), "Input")
    out = nearby_agrovets(user, {"q": _query_for(i), "radius_km": data.get("radius_km") or 80})
    out["agrovets"] = [a for a in out["agrovets"] if a["matches"]["count"] > 0] or out["agrovets"]
    out["input"] = input_out(i)
    return out


def restock_list(user, data):
    e = _farm(user, admin=True)
    low = [i for i in FarmInput.objects.filter(entity=e).select_related("product") if Decimal(i.quantity) <= Decimal(i.reorder_level)]
    rows = []
    for i in low[:15]:
        offers = where_to_buy(user, {"item": str(i.pk)})["agrovets"][:3]
        rows.append({"input": input_out(i), "offers": offers})
    return {"items": rows}


# ---------------------------------------------------------------- catalogue link

def _guess_category(p):
    text = f" {getattr(getattr(p, 'category', None), 'title', '') or ''} {p.title} ".lower()
    for cat, words in CATEGORY_WORDS.items():
        if any(w in text for w in words):
            return cat
    return "VET" if getattr(p, "use_domain", None) == "VETERINARY" else "OTHER"


def search_input_products(user, data):
    from products.models import Products

    _farm(user)
    q = _str(data.get("q"), 80)
    if len(q) < 2:
        return []
    qs = Products.objects.filter(Q(title__icontains=q) | Q(category__title__icontains=q))
    farmish = qs.filter(Q(use_domain__in=FARM_DOMAINS) | Q(category__title__iregex=r"agro|vet|seed|feed|fertili|animal"))
    qs = farmish if farmish.exists() else qs
    return [{"id": str(p.pk), "title": p.title, "category": getattr(p.category, "title", None),
             "suggested_category": _guess_category(p), "use_domain": p.use_domain,
             "withdrawal_milk_days": p.withdrawal_milk_days, "withdrawal_meat_days": p.withdrawal_meat_days,
             "withdrawal_eggs_days": p.withdrawal_eggs_days} for p in qs.select_related("category")[:30]]


def _apply_product(i, p):
    i.product = p
    for f in ("withdrawal_milk_days", "withdrawal_meat_days", "withdrawal_eggs_days"):
        v = getattr(p, f, None)
        if v is not None:
            setattr(i, f, int(v))


def link_input_product(user, data):
    from products.models import Products

    e = _farm(user, admin=True)
    i = _get(FarmInput, e, data.get("item"), "Input")
    p = Products.objects.filter(pk=str(data.get("product") or "") or None).first()
    if p is None:
        raise FarmError("Product not found")
    _apply_product(i, p)
    i.save()
    return input_out(i)


# ---------------------------------------------------------------- orders from agrovets

def _order_ref(o):
    num = getattr(getattr(o, "order_number", None), "document_number", None)
    return (num or f"ORD-{str(o.pk)[:8]}").upper()[:60]


def _orders(e, user):
    from retailers.models import CustomerOrders

    return (CustomerOrders.objects.filter(customer=user, entity__entity_type__in=AGROVET_TYPES)
            .exclude(status="CANCELLED").select_related("entity", "order_number").order_by("-created"))


def _received(e, o):
    return FarmInputMove.objects.filter(item__entity=e, kind="RECEIVE", note__startswith=f"order:{o.pk}").exists()


def get_agrovet_orders(user, data):
    from retailers.models import CustomerOrderItems

    e = _farm(user)
    out = []
    for o in _orders(e, user)[:60]:
        items = CustomerOrderItems.objects.filter(customer_order=o).select_related("retailer_receipt__product")
        out.append({
            "id": str(o.pk), "reference": _order_ref(o), "agrovet": o.entity.title, "status": o.status,
            "is_paid": o.is_paid == "true", "total": _q2(o.order_net_price_total or o.order_price_total or 0),
            "created": o.created.isoformat(), "booked_into_store": _received(e, o),
            "can_book": o.is_paid == "true" and o.status in ("DELIVERED", "COLLECTED", "COMPLETED", "RECEIVED") and not _received(e, o),
            "items": [{"id": str(it.pk), "title": getattr(getattr(it.retailer_receipt, "product", None), "title", "Item"),
                       "quantity": _q3(it.total_quantity or it.quantity or 0),
                       "suggested_input": _match_input(e, it)} for it in items],
        })
    return out


def _match_input(e, it):
    p = getattr(it.retailer_receipt, "product", None)
    if p is None:
        return None
    i = FarmInput.objects.filter(entity=e, product=p).first() or FarmInput.objects.filter(entity=e, title__iexact=p.title).first()
    return {"id": str(i.pk), "title": i.title} if i else None


def receive_agrovet_order(user, data):
    from retailers.models import CustomerOrderItems

    e = _farm(user, admin=True)
    o = _orders(e, user).filter(pk=str(data.get("order") or "") or None).first()
    if o is None:
        raise FarmError("Order not found among your agrovet orders")
    if o.is_paid != "true":
        raise FarmError("Pay for the order first")
    if _received(e, o):
        raise FarmError("This order is already in the farm store")
    chosen = {str(r.get("item_id")): str(r.get("input") or "") for r in (data.get("lines") or []) if isinstance(r, dict)}
    ref = _order_ref(o)
    booked = []
    with transaction.atomic():
        for it in CustomerOrderItems.objects.filter(customer_order=o).select_related("retailer_receipt__product__category"):
            qty = Decimal(str(it.total_quantity or it.quantity or 0))
            if qty <= 0:
                continue
            p = getattr(it.retailer_receipt, "product", None)
            pick = chosen.get(str(it.pk))
            i = FarmInput.objects.filter(entity=e, pk=pick).first() if pick else None
            if i is None and p is not None:
                i = FarmInput.objects.filter(entity=e, product=p).first() or FarmInput.objects.filter(entity=e, title__iexact=p.title).first()
            if i is None:  # first time: the input is made from the product bought
                i = FarmInput(entity=e, owner=user, title=(p.title if p else "Agrovet item")[:120],
                              category=_guess_category(p) if p else "OTHER", unit="piece")
                if p is not None:
                    _apply_product(i, p)
                i.save()
            total = Decimal(str(it.item_net_price_total if it.item_net_price_total is not None else it.item_price_total or 0))
            receive_input(user, {
                "item": str(i.pk), "quantity": str(qty), "unit_cost": str((total / qty).quantize(Decimal("0.01"))),
                "supplier": o.entity.title, "receipt_number": ref, "note": f"order:{o.pk}", "record_expense": True,
            })
            i.refresh_from_db()
            booked.append(input_out(i))
    return {"order": ref, "booked": booked}
