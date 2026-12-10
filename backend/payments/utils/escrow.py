# payments/utils/escrow.py
#
# WaziPOS escrow: a ledger (payments.EscrowEntries) inside the WaziPOS collection
# account. The buyer pays once — goods + VAT + every shipping leg, all priced before
# the order closes — and the money is split here and held per payee:
#
#   VENDOR           goods + VAT. Released (OrderPayouts VENDOR) only when the goods
#                    leave the vendor's premises (first leg picked up) or the buyer
#                    collects them. WaziPOS keeps the commission on B2B orders.
#   DELIVERY_PERSON  each intracity leg's QUOTE (vendor -> buyer, or vendor -> the
#                    courier's dispatch office). Released when that leg is done.
#   COURIER          the long-haul leg's QUOTE (dispatch office, transit, pickup office:
#                    the courier's price list). Released when the courier receives
#                    the goods at its dispatch office.
#
# Carriers are paid the quote exactly (ShipmentLeg.quoted_cost), whoever carries the
# leg, so each delivery's escrow ends at zero. Only money that reached the WaziPOS
# till is escrowed: cash / credit paid to the seller never is.

from decimal import Decimal

from django.db import transaction
from django.db.models import Count, Min, Sum
from django.utils import timezone

from payments.models import EscrowEntries
from utils.logging import create_log

ZERO = Decimal("0")


def _helpers():
    # order_payouts imports this module lazily; import its helpers the same way.
    from payments.utils import order_payouts

    return order_payouts


def shipment_of(kind, order):
    """The order's live shipment (one per order), or None."""
    from logistics.models import Shipment, ShipmentStatus

    link = _helpers().ORDER_LINK.get(kind)
    if not link or order is None:
        return None
    return Shipment.objects.filter(**{link: order}).exclude(status=ShipmentStatus.CANCELLED).first()


def leg_quote(leg):
    """What the buyer paid for this leg (fixed once priced); legacy legs fall back to their cost."""
    return Decimal(str(leg.quoted_cost if leg.quoted_cost is not None else (leg.cost or 0)))


def _upsert(key, defaults):
    """Create the entry, or update its amount while it is still HELD (never touch a released one)."""
    row, created = EscrowEntries.objects.select_for_update().get_or_create(key=key, defaults=defaults)
    if not created and row.status == EscrowEntries.Status.HELD and row.amount != defaults["amount"]:
        row.amount = defaults["amount"]
        row.save(update_fields=["amount", "updated"])
    return row


def hold(kind, order):
    """
    The buyer's payment reached the WaziPOS till: hold the vendor's share and each leg's
    quote. Idempotent (run again on every payment; HELD amounts follow what was paid).
    """
    oq = _helpers()
    if order is None or kind not in oq.ORDER_LINK:
        return []
    seller = oq.seller_of(kind, order)
    paid = oq.till_paid(kind, order)
    if not seller or paid <= 0:
        return []
    shipment = shipment_of(kind, order)
    shipping = oq._q(shipment.total_cost) if shipment is not None else ZERO
    base = {"order_kind": kind, "order_id": str(order.pk), "order_reference": oq._reference(order), "seller": seller, "shipment": shipment}
    prefix = f"{kind}:{order.pk}"
    rows = []
    with transaction.atomic():
        rows.append(_upsert(f"{prefix}:vendor", {**base, "payee_kind": EscrowEntries.PayeeKind.VENDOR, "amount": oq._q(paid - min(paid, shipping))}))
        if shipment is None or shipping <= 0 or paid < shipping:
            return rows  # no delivery, free delivery, or not yet paid in full
        from logistics.models import LegStatus, ShipmentLeg

        allocated = ZERO
        for leg in shipment.legs.exclude(status=LegStatus.CANCELLED).order_by("sequence"):
            if leg.quoted_cost is None:  # fix the quote now: the buyer has paid it
                leg.quoted_cost = oq._q(leg.cost)
                ShipmentLeg.objects.filter(id=leg.id).update(quoted_cost=leg.quoted_cost)
            quote = oq._q(leg_quote(leg))
            allocated += quote
            courier = leg.kind == ShipmentLeg.Kind.TRANSIT
            rows.append(_upsert(f"{prefix}:leg:{leg.id}", {
                **base, "leg": leg, "amount": quote,
                "payee_kind": EscrowEntries.PayeeKind.COURIER if courier else EscrowEntries.PayeeKind.DELIVERY_PERSON,
            }))
        rest = oq._q(shipping - allocated)
        if rest != 0:
            rows.append(_upsert(f"{prefix}:unallocated", {
                **base, "payee_kind": EscrowEntries.PayeeKind.UNALLOCATED, "amount": rest,
                "note": "Shipping paid that no delivery leg claims; settle by hand",
            }))
            create_log("warning", f"Escrow {prefix}: shipping {shipping} vs leg quotes {allocated} (difference {rest})")
    return rows


def _release(row, payout, released, retained=ZERO, note=""):
    if row is None or row.status != EscrowEntries.Status.HELD:
        return row
    row.status = EscrowEntries.Status.RELEASED
    row.payout = payout
    row.released_amount = released
    row.retained_amount = retained
    row.released_at = timezone.now()
    if note:
        row.note = note[:300]
    row.save(update_fields=["status", "payout", "released_amount", "retained_amount", "released_at", "note", "updated"])
    return row


def release_vendor(kind, order, payout):
    """The goods left the vendor: their escrowed share goes out with the VENDOR payout."""
    if payout is None:
        return None
    hold(kind, order)  # a payment saved without signals is caught here
    row = EscrowEntries.objects.filter(key=f"{kind}:{order.pk}:vendor").first()
    return _release(row, payout, payout.amount, payout.commission_amount, payout.note)


def release_leg(leg, payout):
    """A carrier earned its leg: the escrowed quote goes out with its payout."""
    if payout is None or payout.status == payout.Status.SELLER_PAYS:
        return None
    oq = _helpers()
    kind, order = oq.order_of(leg.shipment)
    if order is not None:
        hold(kind, order)
    row = EscrowEntries.objects.filter(leg=leg).first()
    return _release(row, payout, payout.amount)


def refund(kind, order, note="Refunded to the buyer"):
    """Order cancelled after payment: whatever is still HELD goes back to the buyer (marked, refund paid separately)."""
    return EscrowEntries.objects.filter(order_kind=kind, order_id=str(order.pk), status=EscrowEntries.Status.HELD).update(
        status=EscrowEntries.Status.REFUNDED, released_at=timezone.now(), note=note[:300], updated=timezone.now(),
    )


def sweep():
    """
    Celery (run_payouts): paid delivery orders whose payment was saved without signals
    (bulk updates) get their escrow held before anything is released.
    """
    from logistics.models import Shipment, ShipmentStatus

    oq = _helpers()
    live = Shipment.objects.filter(status__in=[ShipmentStatus.CONFIRMED, ShipmentStatus.IN_TRANSIT, ShipmentStatus.AWAITING_PICKUP])
    done = 0
    for shipment in live.exclude(escrow_entries__isnull=False)[:200]:
        kind, order = oq.order_of(shipment)
        try:
            if order is not None and hold(kind, order):
                done += 1
        except Exception as e:  # one bad order never stops the others
            create_log("error", f"Escrow hold for shipment {shipment.id}: {e}")
    return done


# ---------------------------------------------------------------- signals

PAYMENT_MODELS = (
    # (app label, model, order kind, field pointing at the order)
    ("retailers", "CustomerOrderPayment", "customer", "customer_order"),
    ("restaurants", "FoodOrderPayment", "food", "food_order"),
    ("wholesalers", "RetailerOrderPayments", "retailer", "retailer_order"),
    ("distributors", "DistributorPayments", "wholesaler", "wholesaler_order"),
    ("manufacturers", "ManufacturerOrderPayments", "manufacturer", "order"),
)


def _on_payment_saved(kind, field):
    def handler(sender, instance, **kwargs):
        if str(getattr(instance, "status", "") or "").upper() != "SUCCESS":
            return
        order = getattr(instance, field, None)
        if order is None:
            return
        try:
            transaction.on_commit(lambda: hold(kind, order))
        except Exception as e:
            create_log("error", f"Escrow hold for {kind} order {getattr(order, 'pk', '')}: {e}")

    return handler


_HANDLERS = []


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import post_save

    for app, model, kind, field in PAYMENT_MODELS:
        try:
            sender = apps.get_model(app, model)
        except LookupError:
            continue
        handler = _on_payment_saved(kind, field)
        _HANDLERS.append(handler)  # keep a strong reference
        post_save.connect(handler, sender=sender, dispatch_uid=f"escrow-hold-{kind}")


# ---------------------------------------------------------------- reading

def balance(entity=None):
    """
    What WaziPOS holds in escrow now, by payee kind; with entity, only that seller's orders.
    {"held_total", "by_kind": [{payee_kind, label, amount, entries, oldest}], "released_total", "retained_total"}
    """
    qs = EscrowEntries.objects.all()
    if entity is not None:
        qs = qs.filter(seller=entity)
    held = qs.filter(status=EscrowEntries.Status.HELD)
    labels = dict(EscrowEntries.PayeeKind.choices)
    by_kind = [
        {"payee_kind": r["payee_kind"], "label": str(labels.get(r["payee_kind"], r["payee_kind"])),
         "amount": str(r["amount"] or ZERO), "entries": r["entries"], "oldest": r["oldest"].isoformat() if r["oldest"] else None}
        for r in held.values("payee_kind").annotate(amount=Sum("amount"), entries=Count("id"), oldest=Min("held_at")).order_by("payee_kind")
    ]
    released = qs.filter(status=EscrowEntries.Status.RELEASED).aggregate(r=Sum("released_amount"), k=Sum("retained_amount"))
    return {
        "held_total": str(held.aggregate(t=Sum("amount"))["t"] or ZERO),
        "by_kind": by_kind,
        "released_total": str(released["r"] or ZERO),
        "retained_total": str(released["k"] or ZERO),
    }


def entries(data, entity=None):
    qs = EscrowEntries.objects.select_related("seller")
    if entity is not None:
        qs = qs.filter(seller=entity)
    if data.get("status"):
        qs = qs.filter(status=data["status"])
    if data.get("order"):
        qs = qs.filter(order_id=str(data["order"]))
    return [
        {
            "id": str(r.id), "order_kind": r.order_kind, "order_reference": r.order_reference, "seller": r.seller.title,
            "payee_kind": r.payee_kind, "payee_kind_label": r.get_payee_kind_display(), "amount": str(r.amount),
            "released_amount": str(r.released_amount), "retained_amount": str(r.retained_amount),
            "status": r.status, "status_label": r.get_status_display(), "note": r.note,
            "held_at": r.held_at.isoformat(), "released_at": r.released_at.isoformat() if r.released_at else None,
        }
        for r in qs[:500]
    ]
