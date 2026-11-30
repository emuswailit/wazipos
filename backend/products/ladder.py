# products/ladder.py — a product's unit ladder: the one universal definition of how it is
# counted, bought and sold, at every tier (shops, wholesalers, distributors, manufacturers,
# bars / restaurants / hotels).
#
#   Every product has a BASE unit (the smallest it is ever sold in) and rungs that hold a
#   whole number of base units. One rung is the STOCK unit: what a stock line counts as
#   "1" (current_unit_quantity), the unit that is sealed / opened.
#
#     sugar       kg (1)    -> BAG (50) [stock]
#     whisky      tot (1)   -> BOTTLE (30) [stock] -> carton (360)
#     tablets     tablet (1) -> strip (10) -> BOX (100) [stock]
#     a TV        PIECE (1) [stock]
#
#   unit of receipt = the rung stock arrives in; unit of issue = the rung it leaves in.
#   Either can be any rung allowed to be bought / sold. Everything converts through base
#   units, and stock lines keep their simple form: whole stock units + what's left in the
#   open one (products/units.py), so a carton received adds 12 bottles, a tot sold pours
#   from the open bottle, a strip sold takes 10 tablets from the open box.
#
# Stored as products.ProductUnit rows; products without rows get a ladder made from their
# older "sold in parts" fields, and saving a ladder keeps those fields in step, so every
# existing screen keeps working.

import re
from decimal import Decimal

FULL, PART = "FULL", "PART"


class LadderError(ValueError):
    pass


def _code(name):
    return (re.sub(r"[^A-Z0-9]+", "_", str(name or "").upper()).strip("_") or "UNIT")[:20]


class Rung:
    __slots__ = ("code", "name", "plural", "base_qty", "is_stock_unit", "can_sell", "can_buy", "bar_code", "id")

    def __init__(self, code, name, base_qty, is_stock_unit=False, can_sell=True, can_buy=True, plural=None, bar_code="", id=None):
        self.code, self.name, self.base_qty = code, name, int(base_qty)
        self.is_stock_unit, self.can_sell, self.can_buy = is_stock_unit, can_sell, can_buy
        self.plural, self.bar_code, self.id = plural or f"{name}s", bar_code or "", id

    def out(self):
        return {"id": str(self.id) if self.id else None, "code": self.code, "name": self.name, "plural": self.plural,
                "base_qty": self.base_qty, "is_stock_unit": self.is_stock_unit, "can_sell": self.can_sell,
                "can_buy": self.can_buy, "bar_code": self.bar_code}


def _legacy(product):
    """A ladder from the older fields (sold_in_parts, part_label, content / part size, packaging)."""
    from products.units import part_label, parts_per_unit, sells_in_parts, unit_label

    stock_name = unit_label(product)
    if sells_in_parts(product):
        n = int(round(parts_per_unit(product)))
        base_name = part_label(product)
        return [Rung(_code(base_name), base_name, 1, can_buy=False), Rung(_code(stock_name) if _code(stock_name) != _code(base_name) else "UNIT", stock_name, max(n, 1), is_stock_unit=True)]
    return [Rung(_code(stock_name), stock_name, 1, is_stock_unit=True)]


def ladder(product):
    """The product's rungs, smallest first."""
    if product is None:
        return []
    cached = getattr(product, "_ladder_cache", None)
    if cached is not None:
        return cached
    rows = list(product.unit_rungs.all().order_by("base_qty")) if getattr(product, "pk", None) else []
    if not rows:
        return _legacy(product)
    return [Rung(r.code, r.name, r.base_qty, r.is_stock_unit, r.can_sell, r.can_buy, r.plural, r.bar_code, r.id) for r in rows]


def stock_rung(product):
    rungs = ladder(product)
    return next((r for r in rungs if r.is_stock_unit), rungs[0] if rungs else Rung("UNIT", "unit", 1, True))


def rung(product, code):
    """A rung by code; FULL = the stock unit, PART = the base unit (the older names)."""
    rungs = ladder(product)
    c = str(code or FULL).upper()
    if c == FULL:
        return stock_rung(product)
    if c == PART:
        return rungs[0]
    for r in rungs:
        if r.code == c:
            return r
    raise LadderError(f"{product.title} isn't counted in '{code}' — use {', '.join(r.name for r in rungs)}")


def to_stock_terms(product, code, quantity):
    """
    A quantity in any rung, in the stock engine's terms (products/units.py):
      ("FULL", whole stock units)  for the stock unit and bigger rungs (carton = 12 bottles)
      ("PART", base units)         for smaller rungs (2 strips = 20 tablets, 3 tots = 3 tots)
    Returns (sale_unit, quantity, ratio) where ratio = stock units per one of `code` (FULL) or
    base units per one of `code` (PART).
    """
    r, s = rung(product, code), stock_rung(product)
    q = Decimal(str(quantity or 0))
    if r.base_qty >= s.base_qty:
        if r.base_qty % s.base_qty:
            raise LadderError(f"A {r.name} isn't a whole number of {s.plural}")
        ratio = r.base_qty // s.base_qty
        return FULL, q * ratio, ratio
    return PART, q * r.base_qty, r.base_qty


def describe(product, base_units):
    """'3 bags 10 kg' — base units in the biggest rungs first (stock unit and below)."""
    rungs = [r for r in ladder(product) if r.base_qty <= stock_rung(product).base_qty][::-1]
    left, bits = int(base_units or 0), []
    for r in rungs:
        n, left = divmod(left, r.base_qty)
        if n:
            bits.append(f"{n} {r.name if n == 1 else r.plural}")
    return " ".join(bits) or f"0 {stock_rung(product).plural}"


def sync_legacy_fields(product):
    """Keep the older 'sold in parts' fields in step with the ladder (no save)."""
    rungs = ladder(product)
    base, stock = rungs[0], stock_rung(product)
    if stock.base_qty > 1:
        product.sold_in_parts = True
        product.part_label = base.name[:32]
        product.parts_in_unit = stock.base_qty
        product.measure = product.measure or "COUNT"
        size = Decimal(str(product.part_size or 0))
        if size <= 0:
            size = Decimal("1")
            product.part_size = size
        product.content_per_unit = size * stock.base_qty
    else:
        product.sold_in_parts = False
        product.parts_in_unit = None


def save_ladder(product, rungs_in, base_content=None, measure=None):
    """
    Replace the product's ladder. rungs_in: [{name, plural?, base_qty, is_stock_unit?, can_sell?,
    can_buy?, bar_code?}] (base_qty = how many base units it holds; the base has 1).
    base_content / measure: what one base unit holds (25 ml a tot, 1000 g a kg) — optional.
    """
    from django.db import transaction

    from products.models import ProductUnit

    clean, seen_q, seen_c = [], set(), set()
    for raw in rungs_in or []:
        name = str((raw or {}).get("name") or "").strip()[:30]
        if not name:
            raise LadderError("Name every unit, e.g. tot, bottle, carton")
        try:
            q = int(str((raw or {}).get("base_qty") or "").strip())
        except ValueError:
            raise LadderError(f"How many base units is one {name}? (a whole number)")
        if q < 1:
            raise LadderError(f"One {name} must hold at least 1")
        code = _code(raw.get("code") or name)
        if q in seen_q:
            raise LadderError("Two units can't hold the same amount")
        if code in seen_c:
            raise LadderError(f"'{name}' is listed twice")
        seen_q.add(q)
        seen_c.add(code)
        clean.append(dict(code=code, name=name, plural=(str(raw.get("plural") or "").strip() or f"{name}s")[:32], base_qty=q,
                          is_stock_unit=str(raw.get("is_stock_unit")).lower() in ("true", "1", "yes"),
                          can_sell=str(raw.get("can_sell", True)).lower() in ("true", "1", "yes"),
                          can_buy=str(raw.get("can_buy", True)).lower() in ("true", "1", "yes"),
                          bar_code=str(raw.get("bar_code") or "").strip()[:64]))
    if not clean:
        raise LadderError("Give the product at least one unit")
    clean.sort(key=lambda r: r["base_qty"])
    if clean[0]["base_qty"] != 1:
        raise LadderError(f"The smallest unit ({clean[0]['name']}) must hold 1 — it is the base unit")
    stocks = [r for r in clean if r["is_stock_unit"]]
    if len(stocks) > 1:
        raise LadderError("Only one unit is the stock unit (what a stock line counts)")
    if not stocks:
        # Default: the smallest unit that is bought sealed (the bottle, the bag), else the base.
        default = next((r for r in clean if r["can_buy"]), clean[0])
        default["is_stock_unit"] = True
        stocks = [default]
    stock = stocks[0]
    bigger = [r for r in clean if r["base_qty"] > stock["base_qty"]]
    for r in bigger:
        if r["base_qty"] % stock["base_qty"]:
            raise LadderError(f"A {r['name']} must hold a whole number of {stock['plural']}")
    if not any(r["can_sell"] for r in clean):
        raise LadderError("At least one unit must be sellable")
    with transaction.atomic():
        ProductUnit.objects.filter(product=product).exclude(code__in=[r["code"] for r in clean]).delete()
        for i, r in enumerate(clean):
            ProductUnit.objects.update_or_create(product=product, code=r["code"], defaults={**r, "sort_order": i})
        if measure:
            product.measure = str(measure).upper()[:10]
        if base_content not in (None, ""):
            product.part_size = Decimal(str(base_content))
        sync_legacy_fields(product)
        product._ladder_saving = True
        product.save()
    return [r.out() for r in ladder(product)]


def ensure_rows(product):
    """Products saved through the older 'sold in parts' form: keep base and stock rungs in step."""
    from products.models import ProductUnit

    if getattr(product, "_ladder_saving", False) or not getattr(product, "pk", None):
        return
    legacy = _legacy(product)
    existing = list(ProductUnit.objects.filter(product=product))
    if not existing:
        for i, r in enumerate(legacy):
            ProductUnit.objects.create(product=product, code=r.code, name=r.name, plural=r.plural, base_qty=r.base_qty,
                                       is_stock_unit=r.is_stock_unit, can_sell=r.can_sell, can_buy=r.can_buy, sort_order=i)
        return
    # Keep the stock rung's size in step with the parts fields; extra rungs (cartons…) stay.
    stock = next((u for u in existing if u.is_stock_unit), None)
    legacy_stock = next(r for r in legacy if r.is_stock_unit)
    if stock and stock.base_qty != legacy_stock.base_qty:
        others = {u.base_qty for u in existing if u.pk != stock.pk}
        if legacy_stock.base_qty not in others:
            stock.base_qty = legacy_stock.base_qty
            stock.save(update_fields=["base_qty"])


# ---------------------------------------------------------------- receipts and issues

def receipt_quantity(product, code, quantity, unit_price=None):
    """
    Stock received in any rung that can be bought, as whole stock units.
    Returns (stock units, price per stock unit | None, rung). Smaller rungs are refused:
    stock arrives sealed (a bag, a bottle, a box) — opened stock is counted, not received.
    """
    r = rung(product, code)
    if not r.can_buy:
        raise LadderError(f"{product.title} isn't bought by the {r.name}")
    unit, qty, ratio = to_stock_terms(product, r.code, quantity)
    if unit != FULL:
        s = stock_rung(product)
        raise LadderError(f"Receive {product.title} in whole {s.plural} or bigger, not by the {r.name}")
    if qty != int(qty):
        raise LadderError("Enter whole units")
    price = None
    if unit_price not in (None, ""):
        price = (Decimal(str(unit_price)) / ratio).quantize(Decimal("0.01"))
    return int(qty), price, r


def issue_line(product, item, qty_key="purchased_quantity", price_key="final_unit_selling_price"):
    """
    A sale / order line given in any rung ({unit_code: code, quantity, price per that unit}) in the
    stock engine's terms: FULL lines in stock units (price per stock unit), PART lines in base
    units (priced by the server from the part price). Returns a new dict.
    """
    code = item.get("unit_code")
    if not code:
        return item
    r = rung(product, code)
    if not r.can_sell:
        raise LadderError(f"{product.title} isn't sold by the {r.name}")
    qty = item.get("quantity") if item.get("quantity") not in (None, "") else (item.get(qty_key) or item.get("part_quantity") or 0)
    unit, q, ratio = to_stock_terms(product, r.code, qty)
    out = dict(item)
    out.pop("unit_code", None)
    if unit == FULL:
        out["sale_unit"], out[qty_key], out["part_quantity"] = FULL, int(q), 0
        for key in (price_key, "unit_selling_price", "item_price"):
            if out.get(key) not in (None, ""):
                out[key] = str((Decimal(str(out[key])) / ratio).quantize(Decimal("0.01")))
    else:
        out["sale_unit"], out["part_quantity"], out[qty_key] = PART, str(q), 0
    out["issued_unit"], out["issued_quantity"] = r.code, str(qty)
    return out


def rung_price(product, code, selling_price=None, part_price=None, unit_prices=None):
    """
    Price of one of `code`: the business's own price for that rung (SKU unit_prices), else the
    stock unit's price x stock units (carton = 12 x bottle), else the part price x base units
    (strip = 10 x tablet). None when nothing is priced.
    """
    r, s = rung(product, code), stock_rung(product)
    own = (unit_prices or {}).get(r.code)
    # Own prices are for whole units and bigger (a carton below 12 bottles); smaller units
    # are priced from the part price (the server prices parts that way).
    if own not in (None, "") and r.base_qty >= s.base_qty:
        return Decimal(str(own))
    if r.base_qty >= s.base_qty and selling_price not in (None, ""):
        return (Decimal(str(selling_price)) * (r.base_qty // s.base_qty)).quantize(Decimal("0.01"))
    if r.base_qty < s.base_qty and part_price not in (None, "") and Decimal(str(part_price)) > 0:
        return (Decimal(str(part_price)) * r.base_qty).quantize(Decimal("0.01"))
    return None


def priced_ladder(product, selling_price=None, part_price=None, unit_prices=None):
    """The ladder with each rung's price, for tills and listings."""
    out = []
    for r in ladder(product):
        row = r.out()
        p = rung_price(product, r.code, selling_price, part_price, unit_prices)
        row["price"] = str(p) if p is not None else None
        out.append(row)
    return out


# ---------------------------------------------------------------- entry-point normalisers

def normalize_receipt(details, qty_key="received_unit_quantity", price_keys=("unit_buying_price", "unit_selling_price"), product_key="product"):
    """
    Receipt details that name a rung ({unit_code: "CARTON", received_unit_quantity: 2, prices per
    carton}) in the stock unit the line counts (24 bottles, prices per bottle). Others pass
    through. Raises LadderError.
    """
    from products.models import Products

    code = (details or {}).get("unit_code")
    if not code:
        return details
    product = Products.objects.filter(id=details.get(product_key) or None).first()
    if product is None:
        return details
    r = rung(product, code)
    if not r.can_buy:
        raise LadderError(f"{product.title} isn't bought by the {r.name}")
    unit, qty, ratio = to_stock_terms(product, r.code, details.get(qty_key) or 0)
    if unit != FULL:
        raise LadderError(f"Receive {product.title} in whole {stock_rung(product).plural} or bigger, not by the {r.name}")
    out = dict(details)
    out[qty_key] = int(qty)
    for k in price_keys:
        if out.get(k) not in (None, ""):
            out[k] = str((Decimal(str(out[k])) / ratio).quantize(Decimal("0.01")))
    out.pop("unit_code", None)
    out["received_unit"] = r.code
    return out


def normalize_batch(details, allowed_units):
    """Manufacturer batches made in a rung: the batch's unit of issue = that rung (packs = stock units in it)."""
    from products.models import Products

    code = (details or {}).get("unit_code")
    if not code:
        return details
    product = Products.objects.filter(id=details.get("product") or None).first()
    if product is None:
        return details
    r, s = rung(product, code), stock_rung(product)
    if r.base_qty < s.base_qty or r.base_qty % s.base_qty:
        raise LadderError(f"Batches are made in whole {s.plural} or bigger units")
    out = dict(details)
    out["packs_per_unit"] = r.base_qty // s.base_qty
    title = r.name.strip().title()
    out["unit_of_issue"] = title if title in allowed_units else ("Carton" if out["packs_per_unit"] > 1 else "Pack")
    out.pop("unit_code", None)
    return out


def normalize_issue_items(items, line_key, line_model_label, qty_key="purchased_quantity", price_key="final_unit_selling_price"):
    """
    Sale / order lines that name a rung ({line_key | sku, unit_code, quantity, price per that unit})
    in stock-engine terms (issue_line). Others pass through. Raises LadderError.
    """
    from django.apps import apps

    from products.models import StockKeepingUnit

    if not any((it or {}).get("unit_code") for it in items or []):
        return items
    Model = apps.get_model(line_model_label)
    out = []
    for it in items:
        if not (it or {}).get("unit_code"):
            out.append(it)
            continue
        product = None
        if it.get(line_key):
            line = Model.objects.filter(pk=it.get(line_key)).select_related("product").first()
            product = line.product if line else None
        if product is None and it.get("sku"):
            sku = StockKeepingUnit.objects.filter(pk=it.get("sku")).select_related("product").first()
            product = sku.product if sku else None
        if product is None:
            raise LadderError("An item in this order isn't in stock")
        out.append(issue_line(product, it, qty_key, price_key))
    return out
