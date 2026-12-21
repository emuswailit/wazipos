# core/market_search.py — one search across every business a shopper can buy from.
#
# The shopper's home page search ("eggs", "shave", "pilau", "double room", "malaria test") lists the
# businesses near them that sell it — shops and farms with it in stock, barbers offering it, a
# restaurant with it on the menu, a hotel with that room — each with what matched, cheapest first.
#
# Each business domain plugs in a SOURCE: the model of what it sells, which fields to match, the
# price, and when it's on offer. Adding a domain = one entry here, nothing else.
#
#   matching_entities(q)            Entities ids that sell something matching (for the nearby list)
#   matches_for(entity_ids, q)      {entity id: {"count", "items": [{id, title, price, kind, unit}]}}
#
# Demo businesses stay with demo shoppers: callers filter the entities (core/demo.py) as before.

import logging
from decimal import Decimal

from django.apps import apps
from django.db.models import Q

log = logging.getLogger(__name__)

SHOP_TYPES = ("GeneralRetailer", "PharmaceuticalRetailer", "Grocery", "Dispensary", "AgrovetRetailer", "Boutique", "Farm")
SALON_TYPES = ("Barbershop", "Salon", "Garage", "CarWash")
FOOD_TYPES = ("Restaurant", "Hotel", "Bar")


def _stock_filter():
    from products.unify import shopper_visible

    return shopper_visible() & Q(current_unit_quantity__gte=1)


# kind: what the shopper sees ("product", "service", "dish", "room", "test")
# model, title (the field shown), fields (matched, any word in any field), price, unit (label or field),
# live (Q: on offer now), types (entity types it counts for; None = any)
SOURCES = [
    {"kind": "product", "model": "retailers.RetailerReceipts", "title": "product__title", "price": "unit_selling_price",
     "fields": ("product__title", "product__category__title", "product__manufacturer__title", "farm_produce__title"),
     "live": _stock_filter, "types": SHOP_TYPES},
    {"kind": "service", "model": "salons.SalonService", "title": "title", "price": "price",
     "fields": ("title", "category", "description"), "live": lambda: Q(is_available=True), "types": SALON_TYPES},
    {"kind": "product", "model": "salons.SalonProduct", "title": "title", "price": "price",
     "fields": ("title",), "live": lambda: Q(stock__gt=0, price__gt=0, sells_retail=True, is_available=True), "types": SALON_TYPES},
    {"kind": "dish", "model": "restaurants.MenuItem", "title": "title", "price": "price",
     "fields": ("title", "category", "description"), "live": lambda: Q(is_available=True), "types": FOOD_TYPES},
    {"kind": "room", "model": "restaurants.Room", "title": "title", "price": "price", "unit": "per night",
     "fields": ("title", "room_type", "about"), "live": lambda: Q(is_available="true"), "types": ("Hotel",)},
    {"kind": "service", "model": "restaurants.HotelService", "title": "title", "price": "price", "unit_field": "unit_label",
     "fields": ("title", "category", "description"), "live": lambda: Q(is_available=True), "types": ("Hotel",)},
    {"kind": "test", "model": "hospitals.EntityLaboratoryServices", "title": "laboratory_service__title", "price": "charge",
     "fields": ("laboratory_service__title",), "live": Q, "types": ("Hospital", "Clinic")},
    {"kind": "test", "model": "hospitals.EntityRadiologyServices", "title": "radiology_service__title", "price": "charge",
     "fields": ("radiology_service__title",), "live": Q, "types": ("Hospital", "Clinic")},
    {"kind": "service", "model": "hospitals.EntityPhysiotherapyServices", "title": "physiotherapy_service__title", "price": "charge",
     "fields": ("physiotherapy_service__title",), "live": Q, "types": ("Hospital", "Clinic")},
]

# Every business type the search can return (the nearby list widens to these while searching).
MARKET_TYPES = tuple(sorted({t for s in SOURCES for t in (s["types"] or ())}))

# Common shopper words → what businesses call it (Kenyan English / Sheng / Swahili included).
SYNONYMS = {
    "shave": ("shave", "shaving", "beard"), "haircut": ("haircut", "cut", "kinyozi"), "kinyozi": ("haircut", "shave"),
    "mayai": ("egg",), "eggs": ("egg",), "maziwa": ("milk",), "nyama": ("meat", "beef", "goat"),
    "kuku": ("chicken", "kienyeji"), "sukuma": ("sukuma", "kale"), "unga": ("unga", "flour", "maize meal"),
    "chai": ("tea",), "mboga": ("vegetable", "sukuma", "cabbage", "spinach"), "viazi": ("potato",),
    "nyanya": ("tomato",), "samaki": ("fish", "tilapia"), "mkate": ("bread",), "sabuni": ("soap",),
    "dawa": ("medicine", "tablet", "syrup"), "room": ("room", "single", "double", "suite"),
    "carwash": ("wash",), "car wash": ("wash",), "braids": ("braid",), "nails": ("nail", "manicure", "pedicure"),
}


def _terms(q):
    """Search words: each word must match; a word with synonyms matches any of them."""
    q = " ".join(str(q or "").lower().split())[:80]
    if len(q) < 2:
        return []
    if q in SYNONYMS:
        return [SYNONYMS[q]]
    out = []
    for w in q.split()[:5]:
        if len(w) < 2:
            continue
        stem = w[:-1] if len(w) > 4 and w.endswith("s") else w  # "eggs" → "egg", "braids" → "braid"
        out.append(tuple(dict.fromkeys((stem,) + SYNONYMS.get(w, ()))))
    return out


def on_market_q(prefix=""):
    """
    Q for businesses on the online market (user rule, 2026-12-15): only those with an open
    collection account (JambopayAccounts BUSINESS, ACTIVE, held by the owner) take remote orders.
    Demo businesses stay listed in Demo mode. prefix: the path to Entities, e.g. "entity__".
    """
    from django.db.models import F

    from payments.models import JambopayAccounts
    from payments.utils.collection import collect_all_on

    if collect_all_on():
        return Q()  # collect-all mode: WaziPOS collects for every business, so all are listed

    ids = (JambopayAccounts.objects.filter(kind="BUSINESS", status="ACTIVE", holder_id=F("entity__owner_id"))
           .exclude(account_number=None).exclude(account_number="").values("entity_id"))
    return Q(**{f"{prefix}is_demo": True}) | Q(**{f"{prefix}id__in": ids})


def _cond(src, terms):
    cond = src["live"]()
    for alts in terms:
        any_ = Q()
        for alt in alts:
            for f in src["fields"]:
                any_ |= Q(**{f"{f}__icontains": alt})
        cond &= any_
    return cond


def _sources(types=None):
    for src in SOURCES:
        if types is not None and src["types"] is not None and not set(src["types"]) & set(types):
            continue
        try:
            yield src, apps.get_model(src["model"])
        except LookupError:
            continue


def matching_entities(q, types=None):
    """Ids of the businesses selling something matching q (one id list per domain, unioned)."""
    terms = _terms(q)
    if not terms:
        return set()
    ids = set()
    for src, M in _sources(types):
        try:
            qs = M.objects.filter(_cond(src, terms))
            if src["types"]:
                qs = qs.filter(entity__entity_type__in=src["types"])
            ids.update(qs.values_list("entity_id", flat=True).distinct()[:2000])
        except Exception as e:  # noqa: BLE001 - one domain failing must not break the search
            log.warning("Market search on %s failed: %s", src["model"], e)
    return ids


def matches_for(entity_ids, q, per_business=3):
    """What each business has that matches, cheapest first."""
    terms = _terms(q)
    out = {}
    ids = [str(i) for i in entity_ids or []]
    if not terms or not ids:
        return out
    for src, M in _sources():
        try:
            fields = ["pk", "entity_id", src["title"], src["price"]] + ([src["unit_field"]] if src.get("unit_field") else [])
            rows = M.objects.filter(_cond(src, terms), entity_id__in=ids).distinct().order_by(src["price"]).values(*fields)[:400]
        except Exception as e:  # noqa: BLE001
            log.warning("Market matches on %s failed: %s", src["model"], e)
            continue
        for r in rows:
            row = out.setdefault(str(r["entity_id"]), {"count": 0, "items": []})
            row["count"] += 1
            row["items"].append({
                "id": str(r["pk"]), "title": r[src["title"]] or "", "price": str(r[src["price"]] or Decimal("0")),
                "kind": src["kind"], "unit": (r.get(src.get("unit_field")) if src.get("unit_field") else src.get("unit", "")) or "",
            })
    for row in out.values():
        row["items"] = sorted(row["items"], key=lambda i: Decimal(i["price"] or 0))[:per_business]
    return out
