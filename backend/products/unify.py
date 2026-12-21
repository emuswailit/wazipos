# products/unify.py — one inventory for every business.
#
# Bars / restaurants / hotels (drinks: restaurants.BarInventory), kitchens (supplies:
# restaurants.RestaurantStock), barbershops / salons / garages / car washes (consumables:
# salons.SalonProduct) and farms (inputs: farms.FarmInput, source FARM; produce:
# farms.FarmProduce, source PRODUCE) keep their own screens, but their stock now lives in the same engine
# as shops: a stock line (retailers.RetailerReceipts, source = BAR / KITCHEN / SALON) for each
# item, under the business's SKU, counted with the product's unit ladder, logged in the stock
# movement log (products/movements.py), priced once on the SKU.
#
#   item -> product (catalogue, or one private to the business) -> SKU -> stock line
#
# Each domain's one stock choke point (bar._move, supplies._apply, salons._move) calls
# mirror(): the domain's quantity (2.6 bottles, 12.5 kg, 3 pieces) becomes whole stock units
# + the open unit on the line, saved with the reason, so the movement is logged in base units
# (tots, g, pieces). Prices flow both ways: a domain price change sets the SKU's price; a SKU
# price change (Items & prices) updates the domain item.
#
# `manage.py unify_inventory` links existing items (an OPENING movement each).

import logging
from decimal import ROUND_FLOOR, Decimal

log = logging.getLogger(__name__)

SOURCES = ("BAR", "KITCHEN", "SALON", "FARM", "PRODUCE")
KIND_MAP = {
    "BAR": {"RECEIVE": "RECEIPT", "SALE": "ISSUE", "VOID": "RESTORE", "ADJUST": "COUNT", "WASTE": "WASTE"},
    "KITCHEN": {"RECEIVE": "RECEIPT", "ISSUE": "USE", "WASTE": "WASTE", "ADJUST": "COUNT"},
    "SALON": {"RECEIVE": "RECEIPT", "SALE": "ISSUE", "USE": "USE", "WASTE": "WASTE", "ADJUST": "COUNT", "VOID": "RESTORE"},
    # Farms (farms/services.py): inputs used on the farm, and produce harvested and sold.
    "FARM": {"RECEIVE": "RECEIPT", "ISSUE": "USE", "RETURN": "RESTORE", "WASTE": "WASTE", "ADJUST": "COUNT"},
    "PRODUCE": {"HARVEST": "RECEIPT", "SALE": "ISSUE", "ORDER": "ISSUE", "RESTORE": "RESTORE", "WASTE": "WASTE", "ADJUST": "COUNT"},
}
CONTINUOUS = {"kg": ("g", 1000, "MASS"), "kilogram": ("g", 1000, "MASS"), "litre": ("ml", 1000, "VOLUME"),
              "liter": ("ml", 1000, "VOLUME"), "l": ("ml", 1000, "VOLUME")}


# ---------------------------------------------------------------- the item's product

def _title(source, item):
    t = getattr(item, "title", None) or (item.product.title if getattr(item, "product_id", None) else "")
    return (t or "Item").strip()[:100]


def _ladder_for(source, item):
    """(rungs, base_content, measure) for a private product made from a domain item."""
    if source == "BAR":
        if str(getattr(item, "kind", "DRINK")) == "ITEM":
            return [{"name": "piece", "base_qty": 1, "is_stock_unit": True}], None, "COUNT"
        volume = int(item.volume_ml or 750)
        if item.sells_tots and item.tot_ml:
            tots = max(int(volume // int(item.tot_ml)), 2)
            return ([{"name": "tot", "base_qty": 1, "can_buy": False},
                     {"name": "bottle", "base_qty": tots, "is_stock_unit": True}], Decimal(volume) / tots, "VOLUME")
        # Bottles only: counted to the ml so an open bottle (a count of 2.5) is kept exactly.
        return ([{"name": "ml", "base_qty": 1, "can_sell": False, "can_buy": False},
                 {"name": "bottle", "base_qty": volume, "is_stock_unit": True}], Decimal(1), "VOLUME")
    if source == "KITCHEN":
        unit = str(item.unit or "unit").strip().lower()
        if item.measure and Decimal(item.content_per_unit or 0) > 0 and Decimal(item.part_size or 0) > 0:
            parts = max(int(Decimal(item.content_per_unit) / Decimal(item.part_size)), 2)
            return ([{"name": item.part_label or "part", "base_qty": 1, "can_buy": False},
                     {"name": unit, "base_qty": parts, "is_stock_unit": True}], Decimal(item.part_size), item.measure)
        if unit in CONTINUOUS:
            small, n, measure = CONTINUOUS[unit]
            return ([{"name": small, "base_qty": 1, "can_buy": False},
                     {"name": unit, "base_qty": n, "is_stock_unit": True}], Decimal(1), measure)
        return [{"name": unit, "base_qty": 1, "is_stock_unit": True}], None, "COUNT"
    unit = str(getattr(item, "unit", "piece") or "piece").strip().lower()
    if source in ("FARM", "PRODUCE") and unit in CONTINUOUS:
        small, n, measure = CONTINUOUS[unit]
        return ([{"name": small, "base_qty": 1, "can_buy": False},
                 {"name": unit, "base_qty": n, "is_stock_unit": True}], Decimal(1), measure)
    return [{"name": unit, "base_qty": 1, "is_stock_unit": True}], None, "COUNT"


def ensure_product(source, item, user=None):
    """The item's product: its catalogue product, else one private to the business (made now)."""
    from products.ladder import save_ladder
    from products.models import Products

    if getattr(item, "product_id", None):
        return item.product
    name = _title(source, item)
    p = Products.objects.filter(private_to_id=item.entity_id, title__iexact=name).first()
    if p is None:
        p = Products(
            title=name, private_to_id=item.entity_id, entity_id=item.entity_id, owner=user or item.entity.owner,
            is_pom=False, supply_class="OTC", use_domain="GENERAL", units_per_pack=1,
            allowed_entities=[item.entity.entity_type], bar_code=getattr(item, "bar_code", None) or "",
        )
        p.save()
        rungs, content, measure = _ladder_for(source, item)
        save_ladder(p, rungs, content, measure)
    type(item).objects.filter(pk=item.pk).update(product=p)
    item.product = p
    return p


# ---------------------------------------------------------------- the stock line

def _split(product, quantity):
    """Domain quantity (2.6 bottles) -> (whole stock units, open content) on the product's ladder."""
    from products.units import content_per_unit, sells_in_parts

    q = Decimal(str(quantity or 0))
    if q <= 0:
        return 0, Decimal("0")
    whole = int(q.to_integral_value(rounding=ROUND_FLOOR))
    rest = q - whole
    if rest and sells_in_parts(product):
        return whole, (rest * content_per_unit(product)).quantize(Decimal("0.001"))
    return whole, Decimal("0")


def _domain_prices(source, item):
    """(selling price per stock unit, part price, cost) of a domain item."""
    if source == "BAR":
        return item.bottle_price, (item.tot_price if item.sells_tots else None), item.bottle_cost
    if source == "SALON":
        return item.price, None, item.cost
    if source == "PRODUCE":
        return item.unit_price, None, item.unit_cost
    return None, None, item.unit_cost


def mirror(source, item, kind="ADJUST", user=None, reference="", note=""):
    """
    Put the domain item's current quantity and prices on its stock line (made the first time),
    labelled with the reason; the movement log records the change. Never breaks the caller.
    """
    from django.db import transaction

    from products.movements import stock_reason
    from retailers.models import RetailerReceipts

    try:
        with transaction.atomic():
            item = type(item).objects.select_related("entity").get(pk=item.pk)
            product = ensure_product(source, item, user)
            line = RetailerReceipts.objects.select_for_update().filter(pk=item.stock_line_id).first() if item.stock_line_id else None
            qty_field = {"BAR": "stock_bottles", "KITCHEN": "quantity", "SALON": "stock", "FARM": "quantity", "PRODUCE": "quantity"}[source]
            whole, open_ = _split(product, getattr(item, qty_field))
            price, part_price, cost = _domain_prices(source, item)
            if line is None:
                line = RetailerReceipts(
                    entity=item.entity, owner=user, product=product, source=source, source_id=str(item.pk),
                    received_unit_quantity=whole, current_unit_quantity=0, unit_of_receipt="Piece",
                    units_per_pack=1, unit_buying_price=cost or 0, unit_selling_price=price or 0,
                    draft_id=f"{source}:{item.pk}", batch=getattr(item, "batch", None),
                    expiry_date=getattr(item, "expiry_date", None),
                )
            line.current_unit_quantity = whole
            if hasattr(line, "open_content"):
                line.open_content = open_
            if price is not None and Decimal(str(price or 0)) > 0:
                line.unit_selling_price = price
            if part_price is not None and Decimal(str(part_price or 0)) > 0 and hasattr(line, "part_selling_price"):
                line.part_selling_price = part_price
            if cost is not None and Decimal(str(cost or 0)) > 0:
                line.unit_buying_price = cost
            line._from_domain = True
            with stock_reason(KIND_MAP[source].get(kind, kind if kind in ("OPENING", "COUNT", "ADJUST") else "ADJUST"),
                              reference=reference, note=note or f"{source.title()} stock", user=user):
                line.save()
            if not item.stock_line_id:
                type(item).objects.filter(pk=item.pk).update(stock_line=line)
            return line
    except Exception as e:  # noqa: BLE001 — the domain's own stock change has already happened
        log.warning("Unified stock for %s %s not updated: %s", source, getattr(item, "pk", None), e)
        return None


# ---------------------------------------------------------------- what shoppers may see

# Stock a business keeps for its own use, never sold to shoppers: a farm's inputs (FARM) and a
# kitchen's supplies (KITCHEN). A farm's produce (PRODUCE) shows only once the farm lists it.
INTERNAL_SOURCES = ("FARM", "KITCHEN")


def shopper_visible():
    """Q for stock lines a shopper may see and order."""
    from django.db.models import Q

    return (Q(source__isnull=True) | ~Q(source__in=INTERNAL_SOURCES)) & ~Q(source="PRODUCE", farm_produce__is_listed=False)


def for_shoppers(qs):
    return qs.filter(shopper_visible()).distinct()


def sellable_to_shoppers(line):
    src = getattr(line, "source", None)
    if src in INTERNAL_SOURCES:
        return False
    if src == "PRODUCE":
        from farms.models import FarmProduce

        return FarmProduce.objects.filter(stock_line=line, is_listed=True).exists()
    return True


# ---------------------------------------------------------------- the line changed elsewhere

def follow_line(sender, instance, created=False, **kwargs):
    """
    A farm's produce line changed outside the farm (a shop order or the POS sold it, a cancelled
    order put it back): the farm's own produce count follows, with a SALE / RESTORE move.
    """
    if created or getattr(instance, "_from_domain", False) or getattr(instance, "source", None) != "PRODUCE":
        return
    try:
        from farms.models import FarmProduce, FarmProduceMove
        from products.movements import _reason
        from products.units import content_per_unit, sells_in_parts

        produce = FarmProduce.objects.filter(stock_line=instance).first()
        if not produce:
            return
        qty = Decimal(str(instance.current_unit_quantity or 0))
        open_ = Decimal(str(getattr(instance, "open_content", 0) or 0))
        if open_ and sells_in_parts(instance.product):
            qty += (open_ / Decimal(content_per_unit(instance.product))).quantize(Decimal("0.001"))
        delta = qty - Decimal(str(produce.quantity))
        if delta == 0:
            return
        ctx = _reason.get() or {}
        FarmProduce.objects.filter(pk=produce.pk).update(quantity=qty)
        FarmProduceMove.objects.create(
            produce=produce, kind="SALE" if delta < 0 else "RESTORE", quantity=delta,
            reference=str(ctx.get("reference", ""))[:64], note="Shop order / point of sale", by=ctx.get("user"),
        )
    except Exception as e:  # noqa: BLE001 - the sale already stands
        log.warning("Farm produce not updated from stock line %s: %s", getattr(instance, "pk", None), e)


def connect_signals():
    from django.db.models.signals import post_save

    from retailers.models import RetailerReceipts

    post_save.connect(follow_line, sender=RetailerReceipts, dispatch_uid="unify-follow-line")


def prices_to_domain(sku):
    """Items & prices changed the SKU's price: the bar / salon items on it follow."""
    from retailers.models import RetailerReceipts

    for line in RetailerReceipts.objects.filter(sku=sku, source__in=("BAR", "SALON", "PRODUCE")):
        try:
            if line.source == "BAR":
                from restaurants.models import BarInventory

                fields = {}
                if sku.selling_price is not None:
                    fields["bottle_price"] = sku.selling_price
                if sku.part_price is not None:
                    fields["tot_price"] = sku.part_price
                if fields:
                    BarInventory.objects.filter(stock_line=line).update(**fields)
            elif line.source == "PRODUCE" and sku.selling_price is not None:
                from farms.models import FarmProduce

                FarmProduce.objects.filter(stock_line=line).update(unit_price=sku.selling_price)
            elif sku.selling_price is not None:
                from salons.models import SalonProduct

                SalonProduct.objects.filter(stock_line=line).update(price=sku.selling_price)
        except Exception as e:  # noqa: BLE001
            log.warning("Price to %s item failed: %s", line.source, e)


def unify_existing():
    """Link every bar drink, kitchen supply and salon product to the unified inventory. Returns counts."""
    from restaurants.models import BarInventory, RestaurantStock
    from salons.models import SalonProduct

    counts = {}
    for source, Model in (("BAR", BarInventory), ("KITCHEN", RestaurantStock), ("SALON", SalonProduct)):
        n = 0
        for item in Model.objects.filter(stock_line__isnull=True).iterator(chunk_size=500):
            if mirror(source, item, kind="OPENING", note="Joined the unified inventory") is not None:
                n += 1
        counts[source] = n
    return counts
