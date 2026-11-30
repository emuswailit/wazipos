# products/movements.py — the stock movement log for shops, wholesalers, distributors and
# manufacturers (products.StockMovement), like bars / kitchens / salons already have.
#
# Written automatically: every save of a stock line (RetailerReceipts, WholesalerReceipts,
# DistributorReceipts, ManufacturerBatches) that changes its quantity — whole units or the
# open unit (tots, kg…) — records one movement, in BASE units of the product's ladder
# (products/ladder.py: tots, kg, tablets, pieces), with the balance after it.
#
# Why automatic: stock changes in many places (sales, B2B orders, receipts, counts, returns,
# adjustments, cancellations); hooking the save means none can be missed. Callers say WHY:
#
#   with stock_reason("ISSUE", reference=order.order_number, ref=order): ... save lines ...
#   @moves("COUNT", "Stock count")                      def update_...(data, user): ...
#
# Unlabelled saves: a new line = RECEIPT, a change = EDIT. Bulk .update() bypasses saves —
# stock code must save lines (the two B2B payment paths were changed to).

import contextvars
from contextlib import contextmanager
from decimal import Decimal
from functools import wraps

TIER_MODELS = {
    "RetailerReceipts": ("RETAILER", "current_unit_quantity"),
    "WholesalerReceipts": ("WHOLESALER", "current_unit_quantity"),
    "DistributorReceipts": ("DISTRIBUTOR", "current_unit_quantity"),
    "ManufacturerBatches": ("MANUFACTURER", "current_quantity"),
}
KINDS = (
    ("OPENING", "Opening balance"),
    ("RECEIPT", "Received"),
    ("ISSUE", "Sold / issued"),
    ("RESTORE", "Put back (cancelled)"),
    ("RETURN", "Returned"),
    ("COUNT", "Stock count"),
    ("ADJUST", "Adjustment"),
    ("WASTE", "Waste / damage"),
    ("TRANSFER", "Transfer"),
    ("EDIT", "Edited"),
    ("USE", "Used (kitchen / service)"),
)

_reason = contextvars.ContextVar("stock_reason", default=None)


@contextmanager
def stock_reason(kind, reference="", note="", ref=None, user=None):
    """Label the stock changes made inside this block."""
    token = _reason.set({
        "kind": kind, "reference": str(reference or "")[:80], "note": str(note or "")[:200],
        "ref_model": f"{ref._meta.app_label}.{type(ref).__name__}" if ref is not None and hasattr(ref, "_meta") else "",
        "ref_id": str(getattr(ref, "pk", "") or "") if ref is not None else "", "user": user,
    })
    try:
        yield
    finally:
        _reason.reset(token)


def moves(kind, note=""):
    """Decorator: label the stock changes a function makes (its `user` arg is recorded)."""
    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = kwargs.get("user") or (args[1] if len(args) > 1 else None)
            with stock_reason(kind, note=note, user=user if hasattr(user, "pk") else None):
                return fn(*args, **kwargs)
        return wrapper
    return deco


# ---------------------------------------------------------------- base units

def _units_of(line):
    """(whole stock units, open content) of a line."""
    tier, qty_field = TIER_MODELS[type(line).__name__]
    whole = Decimal(str(getattr(line, qty_field, 0) or 0))
    if tier == "MANUFACTURER":
        whole *= Decimal(int(getattr(line, "packs_per_unit", 1) or 1))
    return whole, Decimal(str(getattr(line, "open_content", 0) or 0))


def base_total(product, whole, open_content):
    """Stock in base units: whole x parts per unit + the open unit's content / part size."""
    from products.units import part_size, parts_per_unit, sells_in_parts

    if not sells_in_parts(product):
        return whole
    total = whole * Decimal(parts_per_unit(product))
    if open_content:
        total += Decimal(open_content) / Decimal(part_size(product))
    return total.quantize(Decimal("0.001"))


# ---------------------------------------------------------------- signal handlers

def remember(sender, instance, **kwargs):
    instance._mv_old = None
    if instance.pk:
        tier, qty_field = TIER_MODELS[sender.__name__]
        fields = [qty_field] + (["open_content"] if hasattr(instance, "open_content") else []) + (["packs_per_unit"] if tier == "MANUFACTURER" else [])
        instance._mv_old = sender.objects.filter(pk=instance.pk).values(*fields).first()


def record(sender, instance, created, **kwargs):
    from products.models import StockMovement

    if getattr(instance, "_mv_skip", False) or not getattr(instance, "product_id", None):
        return
    tier, qty_field = TIER_MODELS[sender.__name__]
    product = instance.product
    whole, open_ = _units_of(instance)
    after = base_total(product, whole, open_)
    old = getattr(instance, "_mv_old", None)
    if created or old is None:
        before = Decimal("0")
    else:
        ow = Decimal(str(old.get(qty_field) or 0))
        if tier == "MANUFACTURER":
            ow *= Decimal(int(old.get("packs_per_unit") or 1))
        before = base_total(product, ow, Decimal(str(old.get("open_content") or 0)))
    delta = after - before
    if delta == 0:
        return
    ctx = _reason.get() or {}
    kind = ctx.get("kind") or ("RECEIPT" if created else "EDIT")
    user = ctx.get("user") or (instance.owner if getattr(instance, "owner_id", None) else None)
    try:
        from products.ladder import describe

        text = ("+" if delta > 0 else "−") + describe(product, int(abs(delta)))
    except Exception:  # noqa: BLE001
        text = f"{delta:+}"
    StockMovement.objects.create(
        entity_id=instance.entity_id, owner=user, tier=tier, product=product,
        variant_id=getattr(instance, "variant_id", None), sku_id=getattr(instance, "sku_id", None),
        line_model=f"{sender._meta.app_label}.{sender.__name__}", line_id=str(instance.pk),
        batch=str(getattr(instance, "batch", "") or "")[:100], kind=kind, quantity=delta, balance=after,
        description=text[:120], reference=ctx.get("reference", ""), note=ctx.get("note", ""),
        ref_model=ctx.get("ref_model", ""), ref_id=ctx.get("ref_id", ""),
    )


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import post_save, pre_save

    for label in ("retailers.RetailerReceipts", "wholesalers.WholesalerReceipts", "distributors.DistributorReceipts", "manufacturers.ManufacturerBatches"):
        try:
            M = apps.get_model(label)
        except LookupError:
            continue
        pre_save.connect(remember, sender=M, dispatch_uid=f"stock-move-pre-{label}")
        post_save.connect(record, sender=M, dispatch_uid=f"stock-move-post-{label}")


# ---------------------------------------------------------------- reading

def movement_out(m):
    return {
        "id": str(m.id), "created": m.created.isoformat(), "kind": m.kind, "kind_label": dict(KINDS).get(m.kind, m.kind),
        "product": str(m.product_id), "product_title": m.product.title if m.product_id else None,
        "sku": str(m.sku_id) if m.sku_id else None, "line": m.line_id, "batch": m.batch,
        "quantity": str(m.quantity), "balance": str(m.balance), "description": m.description,
        "reference": m.reference, "note": m.note,
        "by": " ".join(x for x in (getattr(m.owner, "first_name", ""), getattr(m.owner, "last_name", "")) if x) if m.owner_id else None,
    }


def movements_for(entity, data):
    """{product? | sku? | line?, kind?, from?, to?} newest first; balance = that line's after the move."""
    from datetime import date

    from products.models import StockMovement

    qs = StockMovement.objects.filter(entity=entity).select_related("product", "owner")
    for key, field in (("product", "product_id"), ("sku", "sku_id"), ("line", "line_id")):
        if (data or {}).get(key):
            qs = qs.filter(**{field: data[key]})
    if (data or {}).get("kind"):
        qs = qs.filter(kind=str(data["kind"]).upper())
    for key, op in (("from", "created__date__gte"), ("to", "created__date__lte")):
        v = str((data or {}).get(key) or "")[:10]
        if v:
            try:
                qs = qs.filter(**{op: date.fromisoformat(v)})
            except ValueError:
                pass
    return qs.order_by("-created")[:2000]


def seed_opening(tier_label=None):
    """OPENING rows for lines that have stock and no movement yet (start of the log). Returns count."""
    from django.apps import apps

    from products.models import StockMovement

    n = 0
    for label in ("retailers.RetailerReceipts", "wholesalers.WholesalerReceipts", "distributors.DistributorReceipts", "manufacturers.ManufacturerBatches"):
        M = apps.get_model(label)
        tier, qty_field = TIER_MODELS[M.__name__]
        if tier_label and tier != tier_label:
            continue
        logged = set(StockMovement.objects.filter(line_model=label).values_list("line_id", flat=True).distinct())
        for line in M.objects.select_related("product").filter(**{f"{qty_field}__gt": 0}).iterator(chunk_size=1000):
            if str(line.pk) in logged:
                continue
            whole, open_ = _units_of(line)
            qty = base_total(line.product, whole, open_)
            StockMovement.objects.create(
                entity_id=line.entity_id, owner=None, tier=tier, product=line.product,
                variant_id=getattr(line, "variant_id", None), sku_id=getattr(line, "sku_id", None),
                line_model=label, line_id=str(line.pk), batch=str(getattr(line, "batch", "") or "")[:100],
                kind="OPENING", quantity=qty, balance=qty, description="Opening balance",
            )
            n += 1
    return n
