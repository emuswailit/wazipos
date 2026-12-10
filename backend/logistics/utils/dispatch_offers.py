# logistics/utils/dispatch_offers.py
#
# The platform finds the delivery person. Once the seller confirms a paid delivery
# order is READY, the in-town leg (to the buyer, or to the long-haul courier's
# dispatch office) is offered to people who can carry it:
#
#   - who: the seller's own delivery persons first, then on-duty, not-busy riders /
#     drivers of whitelisted platform delivery companies within their service radius
#     of the pickup point, nearest first (allocatable_agents);
#   - how: the mode fits the order — chargeable weight is the greater of actual and
#     packaging-volume weight — foot <= 8 kg / 3 km, bicycle, motorbike, car, van,
#     lorry by MODE_LIMITS, a fleet vehicle's capacity, the person's own limit and
#     the provider's rate limits; the mode the buyer paid for is offered first;
#   - pay: the leg's quote exactly (partners whose own rate is higher are skipped),
#     paid from escrow to their WaziPOS wallet on delivery.
#
# OFFER_FAN_OUT people are asked at once by SMS + email + push; the first to accept
# is dispatched (confirm_dispatch) and the others are withdrawn. Offers expire after
# OFFER_MINUTES and the next people are asked, up to MAX_ROUNDS; then the seller is
# told to dispatch by hand. A person the seller named when the order was made is
# dispatched straight away.

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from logistics.models import DeliveryOffer, LegStatus, Shipment, ShipmentLeg, ShipmentStatus
from utils.logging import create_log

OFFER_MINUTES = 5
OFFER_FAN_OUT = 3
MAX_ROUNDS = 4


def _order_link(kind):
    from logistics.utils.deliveries import ORDER_LINK

    return ORDER_LINK.get(kind)


def _first_leg(shipment):
    return shipment.legs.exclude(kind=ShipmentLeg.Kind.TRANSIT).order_by("sequence").first()


def on_ready(order, kind, user=None):
    """Hook for every "order ready" path: start finding a delivery person after the save commits."""
    from logistics.utils.deliveries import delivery_requested

    if order is None or not delivery_requested(order):
        return
    order_pk, user_id = order.pk, getattr(user, "pk", None)
    transaction.on_commit(lambda: _start_safely(kind, order_pk, user_id))


def _start_safely(kind, order_pk, user_id):
    try:
        start(kind, order_pk, user_id)
    except Exception as e:  # never break the seller's "ready" step
        create_log("error", f"Auto-dispatch for {kind} order {order_pk}: {e}")


def _load(kind, order_pk):
    from django.apps import apps

    model = {
        "customer": "retailers.CustomerOrders", "food": "restaurants.FoodOrder", "retailer": "wholesalers.RetailerOrders",
        "wholesaler": "distributors.WholesalerOrders", "manufacturer": "manufacturers.DistributorPurchaseOrders",
    }.get(kind)
    return apps.get_model(model).objects.filter(pk=order_pk).first() if model else None


def start(kind, order_pk, user_id=None):
    """Dispatch to a pre-named person, or offer the job to the pool. Returns a short outcome."""
    from authentication.models import Users
    from logistics.utils.deliveries import confirm_dispatch, dispatch_checks

    order = _load(kind, order_pk)
    if order is None:
        return "no order"
    errors, shipment = dispatch_checks(order, kind)
    if errors:
        return errors[0]
    leg = _first_leg(shipment)
    if leg is None:
        return "no in-town leg"
    user = Users.objects.filter(pk=user_id).first() if user_id else None
    if leg.agent_id:
        errors, _ = confirm_dispatch(shipment, order, kind, leg, leg.agent_id, leg.vehicle_id, user)
        if not errors:
            return "dispatched to the named person"
        create_log("warning", f"Named delivery person couldn't take {kind} order {order_pk}: {errors[0]}; offering to the pool")
        leg.agent = None
        leg.save(update_fields=["agent"])
    return offer_round(leg, user)


def _candidates(leg):
    """People who can carry the leg now, not asked before, the paid-for mode first, one row per person."""
    from logistics.utils.deliveries import allocatable_agents

    asked = set(DeliveryOffer.objects.filter(leg=leg).values_list("agent_id", flat=True))
    rows = [r for r in allocatable_agents(leg) if r["ok"] and r["agent"].id not in asked]
    rows.sort(key=lambda r: (not r["own"], r["agent"].mode != leg.mode))  # stable: keeps nearest / cheapest order
    seen, out = set(), []
    for r in rows:
        if r["agent"].id in seen:
            continue
        seen.add(r["agent"].id)
        out.append(r)
    return out


def offer_round(leg, user=None):
    """Offer the leg to the next OFFER_FAN_OUT people; tell the seller if nobody is left."""
    from payments.utils.escrow import leg_quote

    shipment = leg.shipment
    rnd = (DeliveryOffer.objects.filter(leg=leg).order_by("-round").values_list("round", flat=True).first() or 0) + 1
    rows = _candidates(leg) if rnd <= MAX_ROUNDS else []
    if not rows:
        _tell_seller_no_one(shipment, leg)
        return "no delivery person available"
    expires = timezone.now() + timedelta(minutes=OFFER_MINUTES)
    amount = leg_quote(leg)
    offers = [
        DeliveryOffer.objects.create(
            leg=leg, agent=r["agent"], vehicle=r.get("vehicle"), offered_by=user, amount=amount,
            km_away=r.get("km_away"), round=rnd, expires_at=expires,
        )
        for r in rows[:OFFER_FAN_OUT]
    ]
    for offer in offers:
        _tell_agent(offer)
    return f"offered to {len(offers)}"


def accept(data, user):
    """AcceptDeliveryOffer {offer}: the first to accept is dispatched. Returns (errors, shipment)."""
    from logistics.utils.deliveries import confirm_dispatch, dispatch_checks

    offer = DeliveryOffer.objects.select_related("leg__shipment", "agent").filter(id=data.get("offer") or None, agent__user=user).first()
    if not offer:
        return ["Offer not found"], None
    if offer.status != DeliveryOffer.Status.OFFERED:
        return [f"This offer is {offer.get_status_display().lower()}"], None
    if offer.expires_at < timezone.now():
        DeliveryOffer.objects.filter(id=offer.id).update(status=DeliveryOffer.Status.EXPIRED, responded_at=timezone.now())
        return ["This offer has expired"], None
    with transaction.atomic():
        leg = ShipmentLeg.objects.select_for_update().get(id=offer.leg_id)
        shipment = leg.shipment
        if shipment.status != ShipmentStatus.QUOTED or leg.status not in (LegStatus.PENDING,):
            DeliveryOffer.objects.filter(id=offer.id).update(status=DeliveryOffer.Status.WITHDRAWN, responded_at=timezone.now())
            return ["Someone else has taken this delivery"], None
        kind, order = _order_of(shipment)
        errors, _ = dispatch_checks(order, kind)
        if errors:
            return errors, None
        errors, shipment = confirm_dispatch(shipment, order, kind, leg, offer.agent_id, offer.vehicle_id, offer.offered_by)
        if errors:
            return errors, None
        now = timezone.now()
        DeliveryOffer.objects.filter(id=offer.id).update(status=DeliveryOffer.Status.ACCEPTED, responded_at=now)
        DeliveryOffer.objects.filter(leg=leg, status=DeliveryOffer.Status.OFFERED).exclude(id=offer.id).update(
            status=DeliveryOffer.Status.WITHDRAWN, responded_at=now,
        )
    return [], shipment


def decline(data, user):
    """DeclineDeliveryOffer {offer}: when nobody asked is left, the next people are asked."""
    offer = DeliveryOffer.objects.select_related("leg__shipment").filter(id=data.get("offer") or None, agent__user=user, status=DeliveryOffer.Status.OFFERED).first()
    if not offer:
        return ["Offer not found"], None
    offer.status, offer.responded_at = DeliveryOffer.Status.DECLINED, timezone.now()
    offer.save(update_fields=["status", "responded_at"])
    _next_if_none_open(offer.leg)
    return [], offer


def _next_if_none_open(leg):
    if DeliveryOffer.objects.filter(leg=leg, status=DeliveryOffer.Status.OFFERED).exists():
        return
    if leg.shipment.status == ShipmentStatus.QUOTED and leg.status == LegStatus.PENDING and not leg.agent_id:
        first = DeliveryOffer.objects.select_related("offered_by").filter(leg=leg).order_by("created").first()
        offer_round(leg, first.offered_by if first else None)


def sweep():
    """Celery (every minute): expire unanswered offers and ask the next people."""
    now = timezone.now()
    legs = set(DeliveryOffer.objects.filter(status=DeliveryOffer.Status.OFFERED, expires_at__lt=now).values_list("leg_id", flat=True))
    DeliveryOffer.objects.filter(status=DeliveryOffer.Status.OFFERED, expires_at__lt=now).update(status=DeliveryOffer.Status.EXPIRED, responded_at=now)
    asked = 0
    for leg in ShipmentLeg.objects.select_related("shipment").filter(id__in=legs):
        try:
            _next_if_none_open(leg)
            asked += 1
        except Exception as e:
            create_log("error", f"Delivery offers for leg {leg.id}: {e}")
    return asked


def my_offers(user):
    """The caller's open offers as a delivery person."""
    from logistics.utils.leg_notices import _map_link, _ref

    qs = DeliveryOffer.objects.select_related("leg__shipment__entity", "leg__destination_collection_point", "vehicle").filter(
        agent__user=user, status=DeliveryOffer.Status.OFFERED, expires_at__gte=timezone.now(),
    )
    out = []
    for o in qs:
        leg, sh = o.leg, o.leg.shipment
        _, order = _order_of(sh)
        out.append({
            "id": str(o.id), "leg": str(leg.id), "order_reference": _ref(order) if order is not None else "",
            "seller": sh.entity.title if sh.entity_id else None,
            "pickup_map": _map_link(leg.origin_point or sh.origin_point),
            "drop_off": leg.destination_collection_point.title if leg.destination_collection_point_id else (sh.recipient_name or "Buyer"),
            "drop_off_map": _map_link(leg.destination_point or sh.destination_point),
            "distance_km": str(leg.distance_km), "km_away": str(o.km_away) if o.km_away is not None else None,
            "weight_kg": str(sh.chargeable_weight_kg), "mode": leg.mode,
            "vehicle": o.vehicle.registration if o.vehicle_id and hasattr(o.vehicle, "registration") else None,
            "amount": str(o.amount), "expires_at": o.expires_at.isoformat(),
        })
    return out


# ---------------------------------------------------------------- helpers

def _order_of(shipment):
    from payments.utils.order_payouts import order_of

    return order_of(shipment)


def _tell_agent(offer):
    from core.notify import deliver_to_users, later
    from logistics.utils.leg_notices import _map_link, _ref

    offer_id = offer.pk

    def build():
        o = DeliveryOffer.objects.select_related("agent__user", "leg__shipment__entity", "leg__destination_collection_point").filter(pk=offer_id).first()
        if o is None or o.status != DeliveryOffer.Status.OFFERED:
            return
        leg, sh = o.leg, o.leg.shipment
        _, order = _order_of(sh)
        ref = _ref(order) if order is not None else str(sh.pk)[:8]
        drop = leg.destination_collection_point.title if leg.destination_collection_point_id else "the buyer"
        away = f", {o.km_away} km from you" if o.km_away is not None else ""
        text = (f"Delivery job {ref}: collect at {sh.entity.title}{away} {_map_link(leg.origin_point or sh.origin_point)}, "
                f"deliver to {drop} ({leg.distance_km} km, {sh.chargeable_weight_kg} kg). Pay KES {o.amount:,.2f} to your wallet on delivery. "
                f"Accept in WaziPOS within {OFFER_MINUTES} minutes.")
        deliver_to_users([o.agent.user], f"Delivery job {ref}", [text], email=True, sms=True, push=True,
                         sms_text=f"WaziPOS: {text}"[:300], data={"type": "delivery_offer", "offer": str(o.id)})

    later(build)


def _tell_seller_no_one(shipment, leg):
    from core.notify import deliver_to_entity, later

    shipment_id = shipment.pk

    def build():
        sh = Shipment.objects.select_related("entity").filter(pk=shipment_id).first()
        if sh is None or sh.status != ShipmentStatus.QUOTED:
            return
        _, order = _order_of(sh)
        from logistics.utils.leg_notices import _ref

        ref = _ref(order) if order is not None else str(sh.pk)[:8]
        text = (f"No delivery person has taken order {ref} yet. Open the order and dispatch it with one of your own "
                "people or a WaziPOS rider; the buyer has already paid for the delivery.")
        deliver_to_entity(sh.entity, f"Order {ref}: dispatch it yourself", [text], email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300])

    later(build)
