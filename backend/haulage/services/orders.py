# haulage/services/orders.py: a business hires a pickup or lorry to deliver one of its orders.
#
# It is an ordinary request (HaulRequest) tied to the order's shipment. The staff member who asked
# compares the quotes and picks; the chosen owner pays the same tokens as for any other job.
#   posted     the order is paid, packed and has no delivery person yet
#   picked     the order is dispatched: the buyer gets their delivery code, as with any rider
#   loaded     the goods left the shop
#   delivered  needs the buyer's delivery code; the business then owes the agreed price
#   cancelled  before loading: the order waits for another delivery person
# The business pays from its wallet (Delivery team -> Pay riders, payments/utils/delivery_pay.py) or
# in cash. The owner never joins its delivery team this way; for that see services/vendors.py.

from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulRequest, HaulSettings
from haulage.services import market
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from logistics.models import DeliveryMode, LegStatus, Shipment, ShipmentLeg, ShipmentStatus
from rides.services.common import latlng, limited, name_of

S = HaulRequest.Status
ACTIVE = (S.OPEN, *HaulRequest.WITH_OWNER, S.DELIVERED)
VAN_KINDS = ("Pickup", "Van")
TAKEN = "This order already has a delivery person"


def mode_of(vehicle):
    return DeliveryMode.VAN if vehicle.vehicle_type in VAN_KINDS else DeliveryMode.TRUCK


def _parts(shipment):
    """(order, its kind, the one leg to the buyer or None)."""
    from logistics.utils.delivery_team import _order_of

    order, kind, _link = _order_of(shipment)
    legs = list(shipment.legs.all())
    leg = legs[0] if shipment.method == Shipment.Method.LOCAL and len(legs) == 1 and legs[0].kind != ShipmentLeg.Kind.TRANSIT else None
    return order, kind, leg


def _ready(shipment):
    """(why it can't be handed to a hired vehicle or None, order, kind, leg)."""
    from logistics.utils.deliveries import dispatch_checks

    order, kind, leg = _parts(shipment)
    if order is None or leg is None:
        return "A pickup or lorry can only be hired for deliveries straight to the buyer", order, kind, leg
    if shipment.status == ShipmentStatus.QUOTED:
        errors, _ = dispatch_checks(order, kind)
        return (errors[0] if errors else None), order, kind, leg
    if str(getattr(order, "status", "")).upper() == "CANCELLED":
        return "This order was cancelled", order, kind, leg
    # Dispatched before, and that vehicle or rider is gone: free again.
    free = shipment.status == ShipmentStatus.CONFIRMED and leg.status == LegStatus.PENDING and leg.agent_id is None
    return (None if free else TAKEN), order, kind, leg


def shipment_of(user, value, lock=False):
    """A shipment of the business this person is signed in to."""
    rows = Shipment.objects.select_for_update(of=("self",)) if lock else Shipment.objects
    row = rows.select_related("entity").filter(pk=as_id(value), entity_id=getattr(user, "entity_id", None)).first() if getattr(user, "entity_id", None) else None
    if row is None:
        raise HaulError("That order was not found", code="GONE")
    return row


def _size_for(settings, kg):
    return market.size_of(settings, Decimal(str(kg or 0)) / 1000)["key"]


def _start(shipment, leg):
    from logistics.utils.deliveries import entity_point

    return (leg.origin_point if leg else None) or shipment.origin_point or entity_point(shipment.entity)


def _end(shipment, leg):
    return (leg.destination_point if leg else None) or shipment.destination_point


def _town(order):
    for name in ("retailer", "wholesaler", "distributor"):
        town = getattr(getattr(order, name, None), "town", None)
        if town:
            return str(town)
    return str(getattr(order, "city_name", None) or "").strip()


def load(user, data):
    """OrderLoad {shipment}: the request, filled in from the order."""
    from logistics.utils.delivery_team import _reference

    shipment = shipment_of(user, data.get("shipment"))
    live = shipment.haul_requests.filter(status__in=ACTIVE).first()
    if live is not None:
        raise HaulError("Prices were already asked for this order" if live.customer_id == user.pk else f"{name_of(live.customer)} already asked for prices for this order", code="ASKED")
    why, order, _kind, leg = _ready(shipment)
    if why:
        raise HaulError(why, code="NOT_READY")
    start, end, kg = _start(shipment, leg), _end(shipment, leg), shipment.chargeable_weight_kg or 0
    town = _town(order)
    return {
        "shipment": str(shipment.pk), "reference": _reference(order), "weight_kg": float(kg), "size": _size_for(HaulSettings.load(), kg),
        "origin": {**latlng(start), "name": shipment.entity.title} if start else None,
        "destination": {**latlng(end), "name": f"The buyer, {town}" if town else "The buyer's place"} if end else None,
        "delivery_fee": int(shipment.total_cost or 0),
    }


def tie(user, data):
    """The shipment a new request is for, locked, or None. Call it inside the transaction."""
    if not data.get("shipment"):
        return None
    shipment = shipment_of(user, data["shipment"], lock=True)
    if shipment.haul_requests.filter(status__in=ACTIVE).exists():
        raise HaulError("Prices were already asked for this order", code="ASKED")
    why = _ready(shipment)[0]
    if why:
        raise HaulError(why, code="NOT_READY")
    return shipment


# ---------------------------------------------------------------- the job moves the order

def hired_for(leg):
    """The hired job carrying this delivery, or None (logistics asks before it moves or pays a leg)."""
    if leg.agent_id or leg.kind == ShipmentLeg.Kind.TRANSIT:
        return None
    return HaulRequest.objects.select_related("owner__user", "owner__business", "vehicle__vehicle__entity").filter(shipment_id=leg.shipment_id, status__in=(*HaulRequest.WITH_OWNER, S.DELIVERED)).first()


def picked(request, user):
    """The quote was picked: dispatch the order with this vehicle."""
    if not request.shipment_id:
        return
    from logistics.utils.deliveries import confirm_dispatch

    shipment = Shipment.objects.select_for_update(of=("self",)).get(pk=request.shipment_id)
    why, order, kind, leg = _ready(shipment)
    if why:
        raise HaulError(why, code="NOT_READY")
    leg.mode = mode_of(request.vehicle.vehicle)
    if shipment.status == ShipmentStatus.QUOTED:
        errors, _ = confirm_dispatch(shipment, order, kind, leg, None, None, user, hired=True)
        if errors:
            raise HaulError(errors[0], code="NOT_READY")
        return
    leg.status, leg.assigned_at = LegStatus.ASSIGNED, timezone.now()
    leg.save()


def _move(request, status, **data):
    """Move the order's delivery on with the job."""
    if not request.shipment_id:
        return
    from logistics.utils.deliveries import FINAL_LEG_STATES, update_leg

    _order, _kind, leg = _parts(Shipment.objects.get(pk=request.shipment_id))
    if leg is None or leg.status in FINAL_LEG_STATES or leg.status == status:
        return
    errors, _ = update_leg({"leg": str(leg.pk), "status": status, **data}, request.customer, hired=True)
    if errors:
        raise HaulError(errors[0], code="WRONG_CODE" if "code" in errors[0].lower() else "")


def loaded(request):
    _move(request, LegStatus.PICKED_UP)


def delivered(request, user, code):
    """The buyer's delivery code proves it, as with any rider."""
    if not request.shipment_id:
        return
    if limited(user, f"haul-order-code:{request.pk}", 8, 900):
        raise HaulError("Too many wrong codes. Wait 15 minutes, or call the customer.")
    _move(request, LegStatus.DELIVERED, delivery_code=code)


def released(request):
    """The hired vehicle won't come after all: the order waits for another delivery person."""
    if request.shipment_id:
        ShipmentLeg.objects.filter(shipment_id=request.shipment_id, shipment__status=ShipmentStatus.CONFIRMED, agent=None, status=LegStatus.ASSIGNED).update(
            status=LegStatus.PENDING, updated=timezone.now())


def team_took_it(shipment, user=None):
    """The business gave the order to its own delivery person: the owners are told not to wait."""
    from haulage.services import requests

    for row in shipment.haul_requests.filter(status=S.OPEN):
        with transaction.atomic():
            request = market.locked(row.pk)
            if request.status == S.OPEN:
                requests.end(request, S.CANCELLED, "CUSTOMER", "Its own delivery person took the order", by=user)


# ---------------------------------------------------------------- paying the owner

def owe(leg, request):
    """The order arrived: the business owes the agreed price (it shows under Pay riders)."""
    from payments.models import OrderPayouts
    from payments.utils.order_payouts import SELLER_PAYS_NOTE, order_of
    from logistics.utils.delivery_team import _reference

    kind, order = order_of(leg.shipment)
    owner = request.owner
    business = owner.business if owner.business_id and request.vehicle_id and request.vehicle.vehicle.entity_id == owner.business_id else None
    leg.payout_amount, leg.is_payable = Decimal(request.price), True
    OrderPayouts.objects.get_or_create(leg=leg, defaults=dict(
        payee_kind=OrderPayouts.PayeeKind.DELIVERY_PERSON, order_kind=kind, order_id=str(order.pk), order_reference=_reference(order),
        seller=leg.shipment.entity, shipment=leg.shipment, payee_entity=business, payee_user=None if business else owner.user,
        gross_amount=request.price, amount=request.price, status=OrderPayouts.Status.SELLER_PAYS, note=SELLER_PAYS_NOTE, due_at=timezone.now()))


def _debt(request):
    from payments.models import OrderPayouts

    return OrderPayouts.objects.filter(shipment_id=request.shipment_id, payee_kind=OrderPayouts.PayeeKind.DELIVERY_PERSON).order_by("-created")


def paid_in_cash(request):
    """The owner has the cash: nothing is owed from the wallet. Refused while a wallet payment is on its way."""
    from payments.models import OrderPayouts

    if not request.shipment_id:
        return
    row = _debt(request).select_for_update(of=("self",)).filter(status=OrderPayouts.Status.SELLER_PAYS).first()
    if row is None:
        return
    if row.wallet_payout_id:
        raise HaulError("The business is paying you from its wallet now. Wait for it to finish.", code="CHECKING")
    now = timezone.now()
    OrderPayouts.objects.filter(pk=row.pk).update(status=OrderPayouts.Status.PAID, paid_at=now, note="Paid in cash", updated=now)
    ShipmentLeg.objects.filter(pk=row.leg_id).update(is_settled=True, settled_at=now)


def paid_from_wallet(row):
    """payments/utils/order_payouts._on_paid: the business's wallet payment arrived."""
    from haulage.models import HaulPayment

    with transaction.atomic():
        found = HaulRequest.objects.filter(shipment_id=row.shipment_id, status=S.DELIVERED).values_list("pk", flat=True).first() if row.shipment_id else None
        if found is None:
            return
        request, now = market.locked(found), timezone.now()
        if request.status != S.DELIVERED:
            return
        HaulPayment.objects.create(request=request, method="WALLET", status=HaulPayment.Status.SUCCESS, amount=int(row.amount), account_to=str(row.wallet_number or "")[:40],
                                   reference=f"{row.reference_number or 'WZHL'}-{request.code}"[:60], settled_at=now, message="From the business wallet")
        HaulRequest.objects.filter(pk=request.pk).update(status=S.COMPLETED, completed_at=now, method="WALLET", updated=now)
        market.log(request, "PAID", note=f"KES {int(row.amount):,} from the business wallet")
        market.tell_customer(request, "Thank you", f"KES {int(row.amount):,} paid. How did it go?")


# ---------------------------------------------------------------- what the screens show

def card(request, side, picked_side=False):
    """The order this request is for, or None. Owners see who it is for only once picked."""
    if not request.shipment_id:
        return None
    from logistics.utils.delivery_team import _reference

    shipment = request.shipment
    order, _kind, leg = _parts(shipment)
    out = {"reference": _reference(order) if order is not None else "", "weight_kg": float(shipment.chargeable_weight_kg or 0)}
    if side == "OWNER":
        if picked_side:
            out.update(business=shipment.entity.title, recipient=shipment.recipient_name or "", recipient_phone=shipment.recipient_phone or "")
        return out
    debt = _debt(request).first() if request.status == S.DELIVERED else None
    return {**out, "business": shipment.entity.title, "recipient": shipment.recipient_name or "", "delivery_fee": int(shipment.total_cost or 0), "paying": bool(debt and debt.wallet_payout_id)}


def on_board(shipment, viewer=None):
    """Delivery team -> Jobs: the prices asked for this order, or None."""
    rows = [r for r in shipment.haul_requests.all() if r.status in ACTIVE]
    if not rows:
        return None
    r = rows[0]
    return {"id": str(r.pk), "status": r.status, "status_label": r.get_status_display(), "quotes": r.quotes.filter(status="SENT").count() if r.status == S.OPEN else 0,
            "mine": viewer is not None and r.customer_id == viewer.pk, "by": name_of(r.customer),
            "driver": name_of(r.owner.user) if r.owner_id else None, "phone": r.owner.user.phone if r.owner_id else None, "plate": r.plate or None, "price": r.price}


def can_hire(shipment):
    """May prices be asked for this order now?"""
    return _ready(shipment)[0] is None
