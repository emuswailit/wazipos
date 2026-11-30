# products/skus.py — a business's SKUs (products.StockKeepingUnit), phase 1: identity.
#
#   sku_for(entity, product, variant, pack, tier)  the SKU, created the first time it is needed
#   link(line, tier)                               sets line.sku from the line itself (called in save())
#   backfill(tier, dry_run)                        links existing lines (manage.py backfill_skus)
#
# Identity: business + product + size / colour (+ pack for manufacturers). Every delivery of
# the same thing is a stock line under one SKU.

import re
import zlib

from django.db import IntegrityError, transaction

TIER_MODELS = {
    "RETAILER": "retailers.RetailerReceipts",
    "WHOLESALER": "wholesalers.WholesalerReceipts",
    "DISTRIBUTOR": "distributors.DistributorReceipts",
    "MANUFACTURER": "manufacturers.ManufacturerBatches",
}


def _initials(title):
    clean = re.sub(r"['’]", "", str(title or "").upper())  # MEN'S -> MENS
    words = [w for w in re.split(r"[^A-Z0-9]+", clean) if w]
    stem = "".join(w[0] for w in words)[:6] if len(words) > 1 else (words[0][:6] if words else "ITEM")
    return stem or "ITEM"


def make_code(product, variant=None, pack=""):
    """Readable and stable: MSFC-7Q2-32-NAV (initials, a short product checksum, size, colour, pack)."""
    check = format(zlib.crc32(str(product.pk).encode()) % 4096, "03X")
    bits = [_initials(product.title), check]
    if variant is not None:
        if variant.size:
            bits.append(re.sub(r"[^A-Z0-9]", "", variant.size.upper())[:6])
        if variant.color:
            bits.append(re.sub(r"[^A-Z0-9]", "", variant.color.upper())[:3])
    if pack:
        bits.append(re.sub(r"[^A-Z0-9]", "", pack.upper())[:10])
    return "-".join(b for b in bits if b)[:36]


def pack_of(line):
    """Manufacturer batches: the unit of issue and how many packs it holds; '' elsewhere."""
    if hasattr(line, "packs_per_unit") and hasattr(line, "unit_of_issue"):
        return f"{line.unit_of_issue or 'UNIT'}x{int(line.packs_per_unit or 1)}".upper()
    return ""


def sku_for(entity, product, variant=None, pack="", tier="RETAILER", user=None):
    from products.models import StockKeepingUnit

    qs = StockKeepingUnit.objects.filter(entity=entity, product=product, pack=pack or "")
    qs = qs.filter(variant=variant) if variant is not None else qs.filter(variant__isnull=True)
    found = qs.first()
    if found:
        return found
    base = make_code(product, variant, pack)
    for n in range(50):
        code = base if n == 0 else f"{base[:33]}-{n + 1}"
        try:
            with transaction.atomic():
                return StockKeepingUnit.objects.create(
                    entity=entity, owner=user, product=product, variant=variant, pack=pack or "", tier=tier, code=code,
                )
        except IntegrityError:
            found = qs.first()  # made meanwhile by another receipt
            if found:
                return found
            # otherwise the code belongs to another SKU: try the next suffix
    raise IntegrityError(f"Could not give {product} a SKU code")


def link(line, tier):
    """Point a stock line at its SKU (no save). Safe to call on every save()."""
    if getattr(line, "sku_id", None) or not getattr(line, "product_id", None) or not getattr(line, "entity_id", None):
        return
    variant = line.variant if getattr(line, "variant_id", None) else None
    owner = line.owner if getattr(line, "owner_id", None) else None
    line.sku = sku_for(line.entity, line.product, variant, pack_of(line), tier, owner)


def seed_prices(tier, unify=False):
    """SKUs without a price take their newest priced line's; with unify, all lines then get it."""
    from django.apps import apps

    from products.models import StockKeepingUnit

    Model = apps.get_model(TIER_MODELS[tier])
    field = PRICE_FIELD[tier]
    n = 0
    for sku in StockKeepingUnit.objects.filter(tier=tier, selling_price__isnull=True).iterator(chunk_size=500):
        line = Model.objects.filter(sku=sku, **{f"{field}__gt": 0}).order_by("-created").first()
        if not line:
            continue
        sku.selling_price = getattr(line, field)
        sku.save(update_fields=["selling_price", "updated"])
        if unify:
            push_price(sku, sku.selling_price)
        if hasattr(Model, "part_selling_price") and sku.part_price is None:
            part_line = Model.objects.filter(sku=sku, part_selling_price__gt=0).order_by("-created").first()
            if part_line:
                if unify:
                    set_part_price(sku, part_line.part_selling_price)
                else:
                    sku.part_price = part_line.part_selling_price
                    sku.save(update_fields=["part_price", "updated"])
        n += 1
    return n


def backfill(tier, dry_run=False, chunk=2000):
    """Link a tier's existing lines to SKUs, group by group. Returns (lines linked, SKUs created)."""
    from django.apps import apps

    from authentication.models import Entities
    from products.models import Products, ProductVariant, StockKeepingUnit

    Model = apps.get_model(TIER_MODELS[tier])
    pack_fields = ("unit_of_issue", "packs_per_unit") if tier == "MANUFACTURER" else ()
    groups = Model.objects.filter(sku__isnull=True).values("entity_id", "product_id", "variant_id", *pack_fields).distinct()
    linked = created = 0
    for g in groups.iterator(chunk_size=chunk):
        pack = f"{g['unit_of_issue'] or 'UNIT'}x{int(g['packs_per_unit'] or 1)}".upper() if pack_fields else ""
        lines = Model.objects.filter(sku__isnull=True, entity_id=g["entity_id"], product_id=g["product_id"])
        lines = lines.filter(variant_id=g["variant_id"]) if g["variant_id"] else lines.filter(variant__isnull=True)
        if pack_fields:
            lines = lines.filter(unit_of_issue=g["unit_of_issue"], packs_per_unit=g["packs_per_unit"])
        if dry_run:
            linked += lines.count()
            continue
        before = StockKeepingUnit.objects.filter(entity_id=g["entity_id"]).count()
        sku = sku_for(
            Entities.objects.get(pk=g["entity_id"]), Products.objects.get(pk=g["product_id"]),
            ProductVariant.objects.get(pk=g["variant_id"]) if g["variant_id"] else None, pack, tier,
        )
        created += StockKeepingUnit.objects.filter(entity_id=g["entity_id"]).count() - before
        linked += lines.update(sku=sku)  # .update(): no save() side effects on old lines
    return linked, created


# ================================================================ phase 2: one price per SKU

PRICE_FIELD = {"RETAILER": "unit_selling_price", "WHOLESALER": "unit_selling_price",
               "DISTRIBUTOR": "unit_selling_price", "MANUFACTURER": "unit_price"}
MODEL_TIER = {v.split(".")[1]: k for k, v in TIER_MODELS.items()}


def tier_of_line(line):
    return MODEL_TIER.get(type(line).__name__)


def line_price(line):
    from decimal import Decimal

    v = getattr(line, PRICE_FIELD.get(tier_of_line(line) or "", "unit_selling_price"), None)
    try:
        return Decimal(str(v)) if v not in (None, "") else Decimal("0")
    except Exception:
        return Decimal("0")


def set_line_price(line, price):
    """Give one line the price (its own save rules + discounts), without re-syncing the SKU."""
    from decimal import Decimal

    tier = tier_of_line(line)
    price = Decimal(str(price))
    setattr(line, PRICE_FIELD[tier], price)
    if tier == "DISTRIBUTOR":
        line.pack_selling_price = price
    if tier == "WHOLESALER":
        line.final_unit_selling_price = price - Decimal(str(getattr(line, "discount_unit_selling_price", 0) or 0))
    line._skip_sku_sync = True
    line.save()
    if hasattr(line, "sync_price_from_discounts"):
        line.sync_price_from_discounts()


def lines_of(sku):
    from django.apps import apps

    return apps.get_model(TIER_MODELS[sku.tier]).objects.filter(sku=sku)


def push_price(sku, price, exclude_pk=None):
    """The SKU's price onto all its lines. Returns how many changed."""
    n = 0
    for line in lines_of(sku).exclude(pk=exclude_pk):
        if line_price(line) != price:
            set_line_price(line, price)
            n += 1
    return n


def set_part_price(sku, price):
    """The one price of a part (tot, kg…) onto the SKU and all its lines. Returns lines changed."""
    from decimal import Decimal

    sku.part_price = Decimal(str(price)).quantize(Decimal("0.01"))
    sku.save(update_fields=["part_price", "updated"])
    _after_part_price(sku)
    n = 0
    for line in lines_of(sku):
        if hasattr(line, "part_selling_price") and Decimal(str(line.part_selling_price or 0)) != sku.part_price:
            line.part_selling_price = sku.part_price
            line._skip_sku_sync = True
            line.save(update_fields=["part_selling_price"])
            n += 1
    return n


def _after_part_price(sku):
    from products.unify import prices_to_domain

    prices_to_domain(sku)


def open_line(sku):
    """The line whose unit is already open (a started bottle / bag): parts come from it first."""
    qs = lines_of(sku)
    if not hasattr(qs.model, "open_content"):
        return None
    return qs.filter(open_content__gt=0).order_by("created").first()


def set_price(sku, price):
    from decimal import Decimal

    sku.selling_price = Decimal(str(price)).quantize(Decimal("0.01"))
    sku.save(update_fields=["selling_price", "updated"])
    n = push_price(sku, sku.selling_price)
    # Unified inventory: bar drinks / salon products on this SKU follow (products/unify.py).
    from products.unify import prices_to_domain

    prices_to_domain(sku)
    return n


def remember_price(sender, instance, **kwargs):
    """pre_save: the stored price, to see whether this save changes it."""
    instance._old_line_price = None
    instance._old_part_price = None
    if instance.pk:
        field = PRICE_FIELD[tier_of_line(instance)]
        fields = [field] + (["part_selling_price"] if hasattr(instance, "part_selling_price") else [])
        old = sender.objects.filter(pk=instance.pk).values(*fields).first() or {}
        instance._old_line_price = old.get(field)
        instance._old_part_price = old.get("part_selling_price")


def on_line_saved(sender, instance, created, **kwargs):
    """post_save: keep one price per SKU."""
    from decimal import Decimal

    if getattr(instance, "_skip_sku_sync", False) or not getattr(instance, "sku_id", None):
        return
    sku = instance.sku
    price = line_price(instance)
    old = instance._old_line_price if hasattr(instance, "_old_line_price") else None
    changed = created or (old is not None and Decimal(str(old)) != price)
    if price > 0 and changed and sku.selling_price != price:
        # A new delivery (or an edit) at a new price: that is now the item's price.
        set_price(sku, price)
    elif price <= 0 and sku.selling_price and sku.selling_price > 0:
        # A line without a price takes the item's.
        set_line_price(instance, sku.selling_price)

    # Sold in parts (tots, kg): one part price per item, the same way.
    if hasattr(instance, "part_selling_price"):
        sku.refresh_from_db(fields=["part_price"])
        part = Decimal(str(instance.part_selling_price or 0))
        old_part = getattr(instance, "_old_part_price", None)
        part_changed = created or (old_part is not None and Decimal(str(old_part)) != part)
        if part > 0 and part_changed and sku.part_price != part:
            set_part_price(sku, part)
        elif part <= 0 and sku.part_price and sku.part_price > 0:
            instance.part_selling_price = sku.part_price
            instance._skip_sku_sync = True
            instance.save(update_fields=["part_selling_price"])
    instance._skip_sku_sync = False


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import post_save, pre_save

    for tier, label in TIER_MODELS.items():
        try:
            M = apps.get_model(label)
        except LookupError:
            continue
        pre_save.connect(remember_price, sender=M, dispatch_uid=f"sku-price-pre-{label}")
        post_save.connect(on_line_saved, sender=M, dispatch_uid=f"sku-price-post-{label}")


# ================================================================ phase 3: sell by SKU

QTY_FIELD = {"RETAILER": "current_unit_quantity", "WHOLESALER": "current_unit_quantity",
             "DISTRIBUTOR": "current_unit_quantity", "MANUFACTURER": "current_quantity"}


def _available(line, tier):
    q = int(getattr(line, QTY_FIELD[tier], 0) or 0)
    reserved = int(getattr(line, "reserved_unit_quantity", 0) or 0)
    return max(q - reserved, 0)


def selling_lines(sku):
    """The SKU's lines with stock, in the order stock leaves: expiring first, then oldest."""
    from django.db.models import F
    from django.utils import timezone

    tier = sku.tier
    qs = lines_of(sku).filter(**{f"{QTY_FIELD[tier]}__gt": 0})
    if tier == "RETAILER":
        qs = qs.exclude(is_active="false")
    if hasattr(qs.model, "expiry_date"):
        qs = qs.exclude(expiry_date__lt=timezone.localdate())
        return qs.order_by(F("expiry_date").asc(nulls_last=True), "created")
    return qs.order_by("created")


def allocate(sku, quantity):
    """
    [(line, qty)] covering `quantity` from the SKU's lines (expiring first, then oldest),
    or raise ValueError when there isn't enough.
    """
    need = int(quantity)
    if need <= 0:
        raise ValueError("Quantity must be more than zero")
    out = []
    for line in selling_lines(sku):
        take = min(_available(line, sku.tier), need)
        if take > 0:
            out.append((line, take))
            need -= take
        if need == 0:
            return out
    have = int(quantity) - need
    raise ValueError(f"Only {have} of {sku.label} in stock")


def expand_order_data(data, seller, tier, line_key, qty_key="quantity", items_key="items"):
    """A copy of an order request with SKU lines split across stock lines. Returns (errors, data)."""
    items = (data or {}).get(items_key) or []
    if not any((it or {}).get("sku") for it in items):
        return [], data
    try:
        expanded = expand_items(seller, items, line_key, qty_key, tier)
    except ValueError as e:
        return [str(e)], data
    out = dict(data.items()) if hasattr(data, "items") else dict(data)
    out[items_key] = expanded
    return [], out


def expand_items(entity, items, line_key, qty_key, tier="RETAILER"):
    """
    Order lines that name a SKU ({"sku": id, qty_key: n, ...}) become one line per stock line
    used ({line_key: line id, qty_key: part, ...}); others pass through. Raises ValueError.
    """
    from products.models import StockKeepingUnit

    out = []
    for it in items or []:
        sku_id = (it or {}).get("sku")
        if not sku_id or (it.get(line_key) and not it.get("split_by_sku")):
            out.append(it)
            continue
        if str(it.get("sale_unit") or "FULL").upper() == "PART":
            # Parts (tots, kg) come from the unit already open, so a second one isn't started.
            sku_obj = StockKeepingUnit.objects.filter(id=sku_id, tier=tier).first()
            opened = open_line(sku_obj) if sku_obj else None
            row = dict(it)
            row.pop("sku", None)
            row.pop("split_by_sku", None)
            if opened is not None:
                row[line_key] = str(opened.pk)
            elif not row.get(line_key) and sku_obj:
                first = selling_lines(sku_obj).first()
                if first is None:
                    raise ValueError(f"{sku_obj.label} is out of stock")
                row[line_key] = str(first.pk)
            out.append(row)
            continue
        sku = StockKeepingUnit.objects.filter(id=sku_id, tier=tier)
        sku = (sku.filter(entity=entity) if entity is not None else sku).first()
        if not sku:
            raise ValueError("That item isn't sold here")
        if not sku.is_active:
            raise ValueError(f"{sku.label} is not on sale")
        for line, part in allocate(sku, int(it.get(qty_key) or 0)):
            row = dict(it)
            row.pop("sku", None)
            row[line_key] = str(line.pk)
            row[qty_key] = part
            out.append(row)
    return out


# ================================================================ SKU listing (staff + buyers)

def _sells_in_parts(product):
    try:
        from products.units import sells_in_parts

        return bool(sells_in_parts(product))
    except Exception:
        return False


def _part_label(product):
    try:
        from products.units import part_label

        return part_label(product) if _sells_in_parts(product) else None
    except Exception:
        return None


def _priced_units(sku, price):
    try:
        from products.ladder import priced_ladder

        return priced_ladder(sku.product, price, sku.part_price, sku.unit_prices)
    except Exception:
        return []


def sku_row(sku, staff=True):
    from decimal import Decimal

    lines = list(selling_lines(sku)) if sku.is_active else []
    qty = sum(_available(l, sku.tier) for l in lines)
    first = lines[0] if lines else None
    price = sku.selling_price if sku.selling_price is not None else (line_price(first) if first else None)
    expiry = getattr(first, "expiry_date", None) if first else None
    row = {
        "sku": str(sku.id), "code": sku.code, "title": sku.label, "product": str(sku.product_id),
        "product_title": sku.product.title, "variant": str(sku.variant_id) if sku.variant_id else None,
        "variant_label": sku.variant.label if sku.variant_id else None, "pack": sku.pack,
        "price": str(price) if price is not None else None, "in_stock": qty,
        "next_expiry": expiry.isoformat() if expiry else None,
        "line": str(first.pk) if first else None,  # where the next sale is taken from
        "is_listed": sku.is_listed, "is_active": sku.is_active,
        "supply_class": sku.product.effective_supply_class,
        "sells_in_parts": _sells_in_parts(sku.product),
        "part_label": _part_label(sku.product),
        "part_price": str(sku.part_price) if sku.part_price is not None else None,
        "units": _priced_units(sku, price),
        "bar_code": (sku.variant.bar_code if sku.variant_id and sku.variant.bar_code else sku.product.bar_code) or "",
    }
    if staff:
        row.update(
            reorder_level=sku.reorder_level, below_reorder=bool(sku.reorder_level and qty <= sku.reorder_level),
            lines=len(lines), tier=sku.tier,
        )
    return row


def list_skus(entity, data, staff=True):
    from django.db.models import Q

    from products.models import StockKeepingUnit

    qs = StockKeepingUnit.objects.filter(entity=entity).select_related("product", "variant")
    if not staff:
        qs = qs.filter(is_active=True, is_listed=True)
    q = str((data or {}).get("q") or "").strip()
    if q:
        qs = qs.filter(Q(code__icontains=q) | Q(product__title__icontains=q) | Q(variant__color__icontains=q)
                       | Q(variant__size__iexact=q) | Q(product__bar_code=q) | Q(variant__bar_code=q))
    rows = [sku_row(s, staff) for s in qs.order_by("product__title", "code")[:1000]]
    scope = str((data or {}).get("scope") or "").upper()
    if scope == "IN_STOCK":
        rows = [r for r in rows if r["in_stock"] > 0]
    elif scope == "REORDER":
        rows = [r for r in rows if r.get("below_reorder")]
    elif not staff:
        rows = [r for r in rows if r["in_stock"] > 0]
    return rows


def update_sku(entity, data):
    """Staff: {sku, code?, selling_price?, reorder_level?, is_listed?, is_active?}."""
    from decimal import Decimal, InvalidOperation

    from products.models import StockKeepingUnit

    sku = StockKeepingUnit.objects.filter(id=(data or {}).get("sku") or None, entity=entity).first()
    if not sku:
        raise ValueError("Item not found")
    fields = ["updated"]
    if "code" in data:
        code = re.sub(r"[^A-Z0-9\-]", "", str(data.get("code") or "").upper())[:40]
        if len(code) < 2:
            raise ValueError("The code needs at least 2 letters or digits")
        if StockKeepingUnit.objects.filter(entity=entity, code=code).exclude(pk=sku.pk).exists():
            raise ValueError("Another item already has this code")
        sku.code = code
        fields.append("code")
    if "reorder_level" in data:
        try:
            sku.reorder_level = max(int(data.get("reorder_level") or 0), 0)
        except (TypeError, ValueError):
            raise ValueError("Reorder level is a whole number")
        fields.append("reorder_level")
    for key in ("is_listed", "is_active"):
        if key in data:
            setattr(sku, key, str(data.get(key)).lower() in ("true", "1", "yes"))
            fields.append(key)
    sku.save(update_fields=fields)
    if "unit_prices" in data:
        # Own prices for particular units (a carton cheaper than 12 bottles): {code: price | ""}.
        from products.ladder import LadderError, rung

        prices = dict(sku.unit_prices or {})
        for code, value in (data.get("unit_prices") or {}).items():
            try:
                r = rung(sku.product, code)
            except LadderError as e:
                raise ValueError(str(e))
            if value in (None, ""):
                prices.pop(r.code, None)
                continue
            from products.ladder import stock_rung

            if r.base_qty < stock_rung(sku.product).base_qty:
                raise ValueError(f"Price the {r.name} with the part price")
            try:
                v = Decimal(str(value))
            except InvalidOperation:
                raise ValueError(f"Enter a valid price for the {r.name}")
            if v <= 0:
                raise ValueError(f"The {r.name} price must be more than zero")
            prices[r.code] = str(v.quantize(Decimal("0.01")))
        sku.unit_prices = prices
        sku.save(update_fields=["unit_prices", "updated"])
    if data.get("part_price") not in (None, ""):
        try:
            part = Decimal(str(data.get("part_price")))
        except InvalidOperation:
            raise ValueError("Enter a valid part price")
        if part <= 0:
            raise ValueError("The part price must be more than zero")
        if not _sells_in_parts(sku.product):
            raise ValueError(f"{sku.product.title} isn't sold in parts")
        set_part_price(sku, part)
    if data.get("selling_price") not in (None, ""):
        try:
            price = Decimal(str(data.get("selling_price")))
        except InvalidOperation:
            raise ValueError("Enter a valid price")
        if price <= 0:
            raise ValueError("The price must be more than zero")
        set_price(sku, price)
    return sku_row(sku)


def collapse_for_buyers(lines, out_fn, tier, qty_key):
    """
    Buyer catalogues: one row per SKU (its first line to sell, with the SKU's total quantity),
    skipping SKUs the seller unlisted. Lines without a SKU yet are shown as they are.
    `lines` must already be in selling order (expiring first).
    """
    rows, seen = [], {}
    for line in lines:
        if not getattr(line, "sku_id", None):
            rows.append(out_fn(line))
            continue
        sku = line.sku
        if not sku.is_listed or not sku.is_active:
            continue
        qty = int(getattr(line, QTY_FIELD[tier], 0) or 0)
        if sku.pk in seen:
            seen[sku.pk][qty_key] = int(seen[sku.pk].get(qty_key) or 0) + qty
            continue
        row = out_fn(line)
        row["sku"], row["sku_code"] = str(sku.pk), sku.code
        if sku.selling_price is not None:
            for key in ("unit_selling_price", "unit_price"):
                if key in row and not row.get("discount_unit_selling_price") and not row.get("discount_unit_price"):
                    row[key] = str(sku.selling_price)
        seen[sku.pk] = row
        rows.append(row)
    return rows
