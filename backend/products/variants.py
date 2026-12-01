# products/variants.py — sizes and colours, the same way at every tier.
#
#   The product stays generic           products.Products         "Men's slim-fit chinos"
#   Each size / colour is a variant     products.ProductVariant   32 / Navy, 34 / Navy, …
#                                       (shared catalogue: no price, no stock)
#   Every business stocks and prices    retailer      retailers.RetailerReceipts.variant
#   each variant as its own line        wholesaler    wholesalers.WholesalerReceipts.variant
#                                       distributor   distributors.DistributorReceipts.variant
#                                       manufacturer  manufacturers.ManufacturerBatches.variant
#
# Lines received from a supplier's order inherit the supplier line's variant (model save());
# lines entered directly must name the variant when the product has variants (resolve()).
#
# POST /api/v1/products/variants {action} — any business staff, for its own tier:
#   GetSizeScales · GetVariantProducts {q} · CreateVariantProduct {title, size_scale, sizes?, colors?}
#   SaveProductVariants {product, sizes[], colors[{name, hex}]} · UpdateVariant {variant, sku?, bar_code?, color_hex?, is_active?}
#   GetVariantStock {product} · ReceiveVariantStock {product, draft_id, unit_buying_price, unit_selling_price,
#       batch?, lines[{variant, quantity, unit_selling_price?}]} · SetVariantPrices {product, price?, prices{variant: price}}

from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q

from products.models import SIZE_SCALE_VALUES, Products, ProductVariant

RETAIL_TYPES = ("GeneralRetailer", "PharmaceuticalRetailer", "Grocery", "Dispensary", "AgrovetRetailer", "Boutique")
WHOLESALE_TYPES = ("GeneralWholesaler", "PharmaceuticalWholesaler", "AgrovetWholesaler")
DISTRIBUTOR_TYPES = ("GeneralDistributor", "PharmaceuticalDistributor", "AgrovetDistributor")
MANUFACTURER_TYPES = ("GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer", "Publisher")


class VariantError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def _s(d, k, n=120):
    return str((d or {}).get(k) or "").strip()[:n]


def _money(v):
    try:
        d = Decimal(str(v)).quantize(Decimal("0.01"))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return d if d >= 0 else None


# ---------------------------------------------------------------- shared rules

def resolve(product, variant_id):
    """(error | None, variant | None) for a stock line being entered directly."""
    if variant_id and str(variant_id).strip():
        v = ProductVariant.objects.filter(id=variant_id, product=product).first()
        if not v:
            return "That size / colour isn't one of this product's", None
        if not v.is_active:
            return f"{product.title} {v.label} is no longer made / sold", None
        return None, v
    if product is not None and product.has_variants:
        return f"Pick the size / colour of {product.title} (Sizes & colours)", None
    return None, None


def title(product, variant=None):
    return f"{product.title} — {variant.label}" if variant is not None else product.title


def variant_fields(obj):
    """The size / colour fields for any stock line's API output."""
    v = obj.variant if getattr(obj, "variant_id", None) else None
    sku = obj.sku if getattr(obj, "sku_id", None) else None
    return {
        "sku": str(sku.id) if sku else None,
        "sku_code": sku.code if sku else None,
        "variant": str(v.id) if v else None,
        "variant_label": v.label if v else None,
        "size": v.size if v else None,
        "color": v.color if v else None,
        "color_hex": v.color_hex if v else None,
    }


def tier_of(entity):
    t = str(getattr(entity, "entity_type", "") or "")
    if t in RETAIL_TYPES:
        return "RETAILER"
    if t in WHOLESALE_TYPES:
        return "WHOLESALER"
    if t in DISTRIBUTOR_TYPES:
        return "DISTRIBUTOR"
    if t in MANUFACTURER_TYPES:
        return "MANUFACTURER"
    return None


def staff_entity(user):
    from distributors.services.access import works_at

    entity = getattr(user, "entity", None)
    if not entity or not tier_of(entity):
        raise VariantError("Sizes and colours are for shops, wholesalers, distributors and manufacturers")
    if entity.owner_id != user.id and not works_at(user, entity):
        raise VariantError(f"You don't work at {entity.title}")
    return entity


def save_grid(product, sizes, colors, user=None):
    """Add the missing size x colour variants. Returns how many were added."""
    sizes = [str(x).strip().upper()[:30] for x in (sizes or []) if str(x).strip()]
    cols = []
    for c in colors or []:
        if isinstance(c, dict):
            name, hexv = str(c.get("name") or "").strip().title()[:40], str(c.get("hex") or "").strip()[:9]
        else:
            name, hexv = str(c).strip().title()[:40], ""
        if name:
            cols.append((name, hexv))
    if not sizes and not cols:
        raise VariantError("Pick at least one size or colour")
    sizes, cols = sizes or [""], cols or [("", "")]
    if len(sizes) * len(cols) > 300:
        raise VariantError("That's too many combinations at once (300 at most)")
    made = 0
    with transaction.atomic():
        for i, size in enumerate(sizes):
            for name, hexv in cols:
                v, created = ProductVariant.objects.get_or_create(
                    product=product, size=size, color=name, defaults={"color_hex": hexv, "sort_order": i, "owner": user},
                )
                if created:
                    made += 1
                elif hexv and not v.color_hex:
                    v.color_hex = hexv
                    v.save(update_fields=["color_hex", "updated"])
        Products.objects.filter(pk=product.pk, has_variants=False).update(has_variants=True)
    return made


def apply_grid_from_details(product, details, user=None):
    """Product forms (admin, manufacturers): optional sizes / colours sent with the product."""
    sizes, colors = details.get("sizes"), details.get("colors")
    if isinstance(sizes, str):
        sizes = [x for x in sizes.split(",") if x.strip()]
    if isinstance(colors, str):
        colors = [x for x in colors.split(",") if x.strip()]
    if sizes or colors:
        save_grid(product, sizes or [], colors or [], user)


# ---------------------------------------------------------------- per-tier stock lines

def _lines(entity, product):
    tier = tier_of(entity)
    if tier == "RETAILER":
        from retailers.models import RetailerReceipts as M

        return M.objects.filter(entity=entity, product=product, variant__isnull=False).exclude(is_active="false")
    if tier == "WHOLESALER":
        from wholesalers.models import WholesalerReceipts as M

        return M.objects.filter(entity=entity, product=product, variant__isnull=False)
    if tier == "DISTRIBUTOR":
        from distributors.models import DistributorReceipts as M

        return M.objects.filter(entity=entity, product=product, variant__isnull=False)
    from manufacturers.models import ManufacturerBatches as M

    return M.objects.filter(entity=entity, product=product, variant__isnull=False)


def _qty(line):
    return int(getattr(line, "current_unit_quantity", None) if hasattr(line, "current_unit_quantity") else getattr(line, "current_quantity", 0) or 0)


def _price(line):
    for f in ("final_unit_selling_price", "unit_selling_price", "final_unit_price", "unit_price"):
        v = getattr(line, f, None)
        if v not in (None, "") and Decimal(str(v)) > 0:
            return str(v)
    return None


def stock_by_variant(entity, product):
    out = {}
    for line in _lines(entity, product).order_by("-created"):
        cur = out.setdefault(line.variant_id, {"in_stock": 0, "price": None, "lines": 0})
        cur["in_stock"] += _qty(line)
        cur["lines"] += 1
        if cur["price"] is None:
            cur["price"] = _price(line)
    return out


def variant_out(v, stock=None):
    out = {"id": str(v.id), "size": v.size, "color": v.color, "color_hex": v.color_hex, "label": v.label,
           "sku": v.sku, "bar_code": v.bar_code, "is_active": v.is_active}
    if stock is not None:
        out.update(stock)
    return out


def _size_key(scale, size):
    order = SIZE_SCALE_VALUES.get(scale or "", [])
    if size in order:
        return (0, order.index(size), size)
    try:
        return (1, float(size), size)
    except ValueError:
        return (2, 0, size)


def product_out(product, entity=None):
    variants = list(product.variants.all())
    stock = stock_by_variant(entity, product) if entity else {}
    empty = {"in_stock": 0, "price": None, "lines": 0}
    return {
        "id": str(product.id), "title": product.title, "description": product.description,
        "size_scale": product.size_scale, "category": str(product.category_id) if product.category_id else None,
        "manufacturer": str(product.manufacturer_id) if product.manufacturer_id else None,
        "sizes": sorted({v.size for v in variants if v.size}, key=lambda x: _size_key(product.size_scale, x)),
        "colors": sorted({v.color for v in variants if v.color}),
        "variants": [variant_out(v, stock.get(v.id, empty) if entity else None) for v in variants],
        "in_stock": sum(int(x["in_stock"]) for x in stock.values()),
    }


def _can_edit_variants(entity, product):
    """Manufacturers own their products' variants; anyone may add to products without a manufacturer."""
    if product.manufacturer_id:
        return product.manufacturer_id == entity.id
    return True


# ---------------------------------------------------------------- actions

def catalogue(user, data):
    entity = staff_entity(user)
    qs = Products.objects.filter(active=True).filter(Q(private_to__isnull=True) | Q(private_to=entity))
    if tier_of(entity) == "MANUFACTURER":
        qs = qs.filter(manufacturer=entity)
    else:
        qs = qs.filter(Q(allowed_entities__overlap=[entity.entity_type]) | Q(manufacturer__isnull=True, has_variants=True))
    qs = qs.filter(Q(has_variants=True) | Q(size_scale__isnull=False))
    q = _s(data, "q")
    if q:
        qs = qs.filter(title__icontains=q)
    return [product_out(p, entity) for p in qs.prefetch_related("variants").order_by("title")[:200]]


def create_product(user, data):
    entity = staff_entity(user)
    name = _s(data, "title", 100)
    if len(name) < 3:
        raise VariantError("Name the item, e.g. Men's slim-fit chinos")
    scale = _s(data, "size_scale", 12).upper() or "CUSTOM"
    if scale not in SIZE_SCALE_VALUES:
        raise VariantError("Pick how it is sized")
    manufacturer = entity if tier_of(entity) == "MANUFACTURER" else None
    existing = Products.objects.filter(title__iexact=name, manufacturer=manufacturer).first()
    if existing:
        p = existing
        if not p.size_scale:
            p.size_scale = scale
            p.save(update_fields=["size_scale", "updated"])
    else:
        allowed = ["Boutique", "GeneralRetailer", "GeneralWholesaler", "GeneralDistributor"]
        if entity.entity_type not in allowed:
            allowed.append(entity.entity_type)
        p = Products(
            title=name, description=_s(data, "description", 1000) or None, category_id=_s(data, "category") or None,
            is_pom=False, supply_class="OTC", use_domain="GENERAL", size_scale=scale, has_variants=True,
            units_per_pack=1, owner=user, entity=entity, manufacturer=manufacturer, allowed_entities=allowed,
            weight_kg=Decimal(str(data.get("weight_kg") or "0.5")),
        )
        p.save()
    if data.get("sizes") or data.get("colors"):
        save_grid(p, data.get("sizes") or [], data.get("colors") or [], user)
    p.refresh_from_db()
    return product_out(p, entity)


def _product(entity, data):
    p = Products.objects.filter(id=_s(data, "product")).prefetch_related("variants").first()
    if not p:
        raise VariantError("Product not found")
    return p


def save_variants(user, data):
    entity = staff_entity(user)
    p = _product(entity, data)
    if not _can_edit_variants(entity, p):
        raise VariantError("Only the manufacturer adds sizes and colours to its own products")
    made = save_grid(p, data.get("sizes") or [], data.get("colors") or [], user)
    p.refresh_from_db()
    out = product_out(p, entity)
    out["added"] = made
    return out


def update_variant(user, data):
    entity = staff_entity(user)
    v = ProductVariant.objects.filter(id=_s(data, "variant")).select_related("product").first()
    if not v:
        raise VariantError("Size / colour not found")
    if not _can_edit_variants(entity, v.product):
        raise VariantError("Only the manufacturer edits its products' sizes and colours")
    for key, n in (("sku", 64), ("bar_code", 64), ("color_hex", 9)):
        if key in data:
            setattr(v, key, _s(data, key, n))
    if v.bar_code and ProductVariant.objects.filter(bar_code=v.bar_code).exclude(id=v.id).exists():
        raise VariantError("Another size / colour already has this barcode")
    if "is_active" in data:
        v.is_active = str(data.get("is_active")).lower() in ("true", "1", "yes")
    v.save()
    return variant_out(v, stock_by_variant(entity, v.product).get(v.id))


def variant_stock(user, data):
    entity = staff_entity(user)
    return product_out(_product(entity, data), entity)


def _create_line(entity, user, product, v, qty, buy, sell, draft, batch, data):
    """One stock line for one variant, through the tier's own entry path. Returns errors."""
    tier = tier_of(entity)
    if tier == "RETAILER":
        from retailers.utils.retailer_utils import create_retailer_receipt_directly

        errs, _ = create_retailer_receipt_directly({"retailer_receipt_details": {
            "draft_id": draft, "product": str(product.id), "variant": str(v.id), "received_unit_quantity": qty,
            "unit_buying_price": str(buy or 0), "unit_selling_price": str(sell), "unit_price_discount": "0",
            "unit_of_receipt": "Piece", "received_from": _s(data, "received_from") or None, "batch": batch or None,
        }}, user)
        return errs
    if tier == "WHOLESALER":
        from rest_framework import exceptions

        from wholesalers.utils.wholesaler_receipt_utils import create_wholesaler_receipt

        try:
            create_wholesaler_receipt({"wholesaler_receipt_details": {
                "draft_id": draft, "product": str(product.id), "variant": str(v.id), "received_unit_quantity": qty,
                "unit_buying_price": str(buy or 0), "unit_selling_price": str(sell), "unit_of_receipt": "Piece",
                "batch": batch or None,
            }}, user)
            return []
        except exceptions.ValidationError as e:
            d = e.detail
            return [str(x) for x in d] if isinstance(d, list) else [str(d)]
    if tier == "DISTRIBUTOR":
        from distributors.services.catalogue import save_lot

        errs, _ = save_lot(entity, user, {
            "draft_id": draft, "product": str(product.id), "variant": str(v.id), "received_unit_quantity": qty,
            "unit_of_receipt": "Piece", "unit_buying_price": str(buy or 0), "unit_selling_price": str(sell),
            "batch": batch or None, "is_listed": True,
        })
        return errs
    from manufacturers.services.catalogue import save_batch

    errs, _ = save_batch(entity, user, {
        "draft_id": draft, "product": str(product.id), "variant": str(v.id), "produced_quantity": qty,
        "unit_of_issue": "Piece", "packs_per_unit": 1, "unit_cost": str(buy or 0), "unit_price": str(sell),
        "batch": batch or f"B{draft[-6:].upper()}", "is_listed": True,
    })
    return errs


def receive(user, data):
    """Receive / make several sizes and colours at once: one stock line per variant."""
    entity = staff_entity(user)
    p = _product(entity, data)
    draft = _s(data, "draft_id", 200)
    if not draft:
        raise VariantError("Draft ID is required")
    buy = _money(data.get("unit_buying_price") or 0)
    sell = _money(data.get("unit_selling_price") or 0)
    batch = _s(data, "batch", 100)
    lines = [l for l in (data.get("lines") or []) if int(l.get("quantity") or 0) > 0]
    if not lines:
        raise VariantError("Enter how many of each size / colour")
    variants = {str(v.id): v for v in ProductVariant.objects.filter(product=p, id__in=[l.get("variant") for l in lines])}
    errors, made = [], 0
    with transaction.atomic():
        for l in lines:
            v = variants.get(str(l.get("variant")))
            if not v:
                errors.append("A size / colour isn't this product's")
                continue
            line_sell = _money(l.get("unit_selling_price")) if l.get("unit_selling_price") not in (None, "") else sell
            if not line_sell or line_sell <= 0:
                errors.append(f"Set a selling price for {v.label}")
                continue
            errs = _create_line(entity, user, p, v, int(l.get("quantity")), buy, line_sell, f"{draft}:{v.id}", batch, data)
            if errs:
                errors += [f"{v.label}: {e}" for e in errs]
            else:
                made += 1
        if errors:
            transaction.set_rollback(True)
            raise VariantError("Stock not saved", errors)
    p.refresh_from_db()
    out = product_out(p, entity)
    out["received_lines"] = made
    return out


def set_prices(user, data):
    """Price this business's lines: one price for every size / colour, or per variant."""
    entity = staff_entity(user)
    p = _product(entity, data)
    every = _money(data.get("price")) if data.get("price") not in (None, "") else None
    per = {str(k): _money(v) for k, v in (data.get("prices") or {}).items() if v not in (None, "")}
    if every is None and not per:
        raise VariantError("Enter a price")
    if (every is not None and every <= 0) or any(v is None or v <= 0 for v in per.values()):
        raise VariantError("Prices must be more than zero")
    tier = tier_of(entity)
    n = 0
    with transaction.atomic():
        # The price belongs to the SKU (products/skus.py): set once, copied to its lines.
        from products.models import StockKeepingUnit
        from products.skus import set_price as set_sku_price

        for sku in StockKeepingUnit.objects.filter(entity=entity, product=p, variant__isnull=False):
            price = per.get(str(sku.variant_id), every)
            if price is not None:
                n += set_sku_price(sku, price)
        # Lines not linked to a SKU yet (before backfill_skus): priced one by one.
        for line in _lines(entity, p).filter(sku__isnull=True).select_for_update():
            price = per.get(str(line.variant_id), every)
            if price is None:
                continue
            if tier == "MANUFACTURER":
                line.unit_price = price
            else:
                line.unit_selling_price = price
                if tier == "DISTRIBUTOR":
                    line.pack_selling_price = price
                if tier == "WHOLESALER":
                    line.final_unit_selling_price = price
            line.save()
            if hasattr(line, "sync_price_from_discounts"):
                line.sync_price_from_discounts()
            n += 1
    out = product_out(p, entity)
    out["updated_lines"] = n
    return out


def size_scales():
    return [{"value": k, "label": dict(Products.SIZE_SCALES)[k], "sizes": v} for k, v in SIZE_SCALE_VALUES.items()]
