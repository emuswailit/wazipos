# logistics/utils/leg_notices.py
#
# Every confirmed delivery step sets off the next one: whoever acts next (and the
# buyer and seller, who follow the order) is told by EMAIL and SMS (and push).
#
#   DISPATCHED         carrier accepted / assigned -> seller (hand over only to them), carrier (job details)
#   PICKED_UP          goods left the vendor       -> buyer, seller (goods payment released),
#                                                     courier office (parcel on its way to receive)
#   HANDED_TO_COURIER  rider left it at the office -> courier (receive it), rider (paid)
#   COURIER_RECEIVED   courier took it in          -> seller, buyer (in transit, waybill), rider (paid)
#   ARRIVED            at the destination office   -> buyer (collect with code), seller
#   DELIVERED          rider handed it to the buyer -> buyer, seller, rider (paid)
#   COLLECTED          buyer collected at an office -> buyer, seller
#   FAILED             a leg failed                -> seller, buyer
#
# Pay notices say what escrow releases (the leg's quote, to the rider's wallet or the
# courier's collection wallet; payments/utils/escrow.py).

from logistics.models import LegStatus, Shipment, ShipmentLeg
from utils.logging import create_log

BUYER_FIELD = {"retailer": "retailer", "wholesaler": "wholesaler", "manufacturer": "distributor"}


def _ref(order):
    for f in ("reference_number", "order_number", "document_number"):
        v = getattr(order, f, None)
        v = getattr(v, "document_number", v)
        if v:
            return str(v)
    return str(order.pk)[:8].upper()


def _map_link(point):
    return f"https://maps.google.com/?q={point.y:.6f},{point.x:.6f}" if point is not None else ""


def _carrier_name(leg):
    if leg is None:
        return "the courier"
    if leg.kind == ShipmentLeg.Kind.TRANSIT:
        return leg.provider.title if leg.provider_id else "the courier"
    if leg.agent_id:
        u = leg.agent.user
        name = " ".join(x for x in (u.first_name, u.last_name) if x) or str(u)
        phone = leg.agent.phone or getattr(u, "phone", None)
        return f"{name}{f' ({phone})' if phone else ''}"
    from haulage.services.orders import hired_for

    job = hired_for(leg)
    if job is not None:
        return f"the hired vehicle {job.plate}"
    return "the delivery person"


def _amount(leg):
    from haulage.services.orders import hired_for
    from payments.utils.escrow import leg_quote

    job = hired_for(leg)
    if job is not None:
        return f"KES {job.price:,.2f}"

    return f"KES {leg_quote(leg):,.2f}"


class _Out:
    """Collects messages, then sends them all (email + SMS + push)."""

    def __init__(self, shipment, kind, order):
        self.shipment, self.kind, self.order = shipment, kind, order

    def seller(self, subject, text):
        from core.notify import deliver_to_entity

        if self.shipment.entity_id:
            deliver_to_entity(self.shipment.entity, subject, [text], email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300])

    def entity(self, entity, subject, text):
        from core.notify import deliver_to_entity

        if entity is not None:
            deliver_to_entity(entity, subject, [text], email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300])

    def person(self, user, subject, text, data=None):
        from core.notify import deliver_to_users

        if user is not None:
            deliver_to_users([user], subject, [text], email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300], data=data)

    def buyer(self, subject, text):
        from core.notify import deliver_to_entity, deliver_to_users
        from core.utils import send_sms

        sms = f"WaziPOS: {text}"[:300]
        field = BUYER_FIELD.get(self.kind)
        if field:
            entity = getattr(self.order, field, None)
            if entity is not None:
                deliver_to_entity(entity, subject, [text], email=True, sms=True, push=True, sms_text=sms)
                return
        customer = getattr(self.order, "customer", None) if self.kind in ("customer", "food") else None
        if customer is not None:
            deliver_to_users([customer], subject, [text], email=True, sms=True, push=True, sms_text=sms)
            if self.shipment.recipient_phone and self.shipment.recipient_phone != getattr(customer, "phone", None):
                send_sms(self.shipment.recipient_phone, sms)  # someone else receives it
        elif self.shipment.recipient_phone:
            send_sms(self.shipment.recipient_phone, sms)


def notify_step(shipment, event, leg=None):
    """Tell the next party (and buyer / seller) by email + SMS once the transaction commits."""
    from core.notify import later

    shipment_id, leg_id = shipment.pk, getattr(leg, "pk", None)

    def build():
        sh = Shipment.objects.select_related("entity", "destination_collection_point").filter(pk=shipment_id).first()
        if sh is None:
            return
        lg = ShipmentLeg.objects.select_related("agent__user", "provider", "destination_collection_point", "origin_collection_point").filter(pk=leg_id).first() if leg_id else None
        try:
            _send(sh, event, lg)
        except Exception as e:
            create_log("error", f"Delivery step notice {event} for shipment {shipment_id}: {e}")

    later(build)


def notify_leg(leg):
    """A leg was moved on (update_leg): work out the step and tell the next party."""
    transit = leg.kind == ShipmentLeg.Kind.TRANSIT
    event = {
        (LegStatus.PICKED_UP, False): "PICKED_UP",
        (LegStatus.PICKED_UP, True): "COURIER_RECEIVED",
        (LegStatus.HANDED_OVER, False): "HANDED_TO_COURIER",
        (LegStatus.HANDED_OVER, True): "ARRIVED",
        (LegStatus.DELIVERED, False): "DELIVERED",
        (LegStatus.DELIVERED, True): "ARRIVED",
        (LegStatus.FAILED, False): "FAILED",
        (LegStatus.FAILED, True): "FAILED",
    }.get((leg.status, transit))
    if event:
        notify_step(leg.shipment, event, leg)


def _send(sh, event, leg):
    from payments.utils.order_payouts import order_of

    kind, order = order_of(sh)
    if order is None:
        return
    out = _Out(sh, kind, order)
    ref, seller = _ref(order), (sh.entity.title if sh.entity_id else "the seller")
    carrier = _carrier_name(leg)
    legs = list(sh.legs.select_related("provider", "origin_collection_point", "destination_collection_point").order_by("sequence"))
    transit = next((l for l in legs if l.kind == ShipmentLeg.Kind.TRANSIT), None)
    office_to = sh.destination_collection_point.title if sh.destination_collection_point_id else None
    rider = leg.agent.user if (leg is not None and leg.agent_id) else None

    if event == "DISPATCHED" and leg is not None:
        out.seller(f"Order {ref}: delivery person on the way",
                   f"{carrier} is coming to collect order {ref}. Hand the goods over only to them.")
        drop = (f"{leg.destination_collection_point.title} ({transit.provider.title if transit and transit.provider_id else 'courier'} dispatch office)"
                if leg.destination_collection_point_id else (sh.recipient_name or "the buyer"))
        out.person(rider, f"Delivery job {ref}",
                   f"Collect order {ref} at {seller} {_map_link(leg.origin_point or sh.origin_point)} and deliver to {drop} "
                   f"{_map_link(leg.destination_point or sh.destination_point)} ({leg.distance_km} km). "
                   f"{seller} pays you {_amount(leg)} once it is delivered.",
                   data={"type": "delivery_leg", "leg": str(leg.id)})
    elif event == "PICKED_UP" and leg is not None:
        out.seller(f"Order {ref} collected", f"{carrier} collected order {ref}.")
        if transit is not None and leg.destination_collection_point_id:
            out.buyer(f"Order {ref} on its way", f"Order {ref} from {seller} is on its way to {transit.provider.title if transit.provider_id else 'the courier'}, then to {office_to or 'your pickup office'}.")
            out.entity(transit.provider, f"Parcel {ref} coming to {leg.destination_collection_point.title}",
                       f"{carrier} is bringing parcel {ref} from {seller} to your {leg.destination_collection_point.title} office "
                       f"for {office_to or 'onward delivery'}. Receive it in WaziPOS when it arrives.")
        else:
            out.buyer(f"Order {ref} on its way", f"Order {ref} from {seller} is on its way with {carrier}. Give them your delivery code only when you have the goods.")
    elif event == "HANDED_TO_COURIER" and leg is not None:
        if transit is not None:
            out.entity(transit.provider, f"Parcel {ref} at your office",
                       f"Parcel {ref} from {seller} was left at {leg.destination_collection_point.title if leg.destination_collection_point_id else 'your office'}. "
                       "Receive it in WaziPOS and enter the waybill number.")
        out.person(rider, f"Delivery {ref} done", f"You delivered parcel {ref} to the courier. {seller} owes you {_amount(leg)} and pays it into your WaziPOS wallet.")
    elif event == "COURIER_RECEIVED" and leg is not None:
        waybill = f" Waybill {leg.waybill_number}." if leg.waybill_number else ""
        at = leg.origin_collection_point.title if leg.origin_collection_point_id else "its office"
        out.seller(f"Order {ref} with the courier", f"{carrier} received order {ref} at {at}.{waybill}")
        out.buyer(f"Order {ref} in transit", f"{carrier} received order {ref} at {at} and is sending it to {office_to or 'your pickup office'}.{waybill}")
        handover = next((l for l in legs if l.kind != ShipmentLeg.Kind.TRANSIT and l.sequence < leg.sequence and l.agent_id), None)
        if handover is not None:
            out.person(handover.agent.user, f"Delivery {ref} done", f"The courier received parcel {ref}. {seller} owes you {_amount(handover)} and pays it into your WaziPOS wallet.")
    elif event == "ARRIVED":
        out.buyer(f"Order {ref} ready for collection",
                  f"Order {ref} is at {office_to or 'the courier office'}. Collect it with code {sh.delivery_code}; give the code only when you have the goods.")
        out.seller(f"Order {ref} at the pickup office", f"Order {ref} reached {office_to or 'the pickup office'}; the buyer has been told to collect it.")
    elif event == "DELIVERED":
        out.buyer(f"Order {ref} delivered", f"Order {ref} from {seller} was delivered. Thank you for buying on WaziPOS.")
        owed = f" Pay {carrier} {_amount(leg)} under Deliveries → Delivery team → Pay riders." if leg is not None and leg.kind != ShipmentLeg.Kind.TRANSIT else ""
        out.seller(f"Order {ref} delivered", f"Order {ref} was delivered to {sh.recipient_name or 'the buyer'}.{owed}")
        if leg is not None:
            out.person(rider, f"Delivery {ref} done", f"Delivery {ref} confirmed. {seller} owes you {_amount(leg)} and pays it into your WaziPOS wallet.")
    elif event == "COLLECTED":
        out.buyer(f"Order {ref} collected", f"You collected order {ref}. Thank you for buying on WaziPOS.")
        out.seller(f"Order {ref} collected", f"The buyer collected order {ref}{f' at {office_to}' if office_to else ''}.")
    elif event == "FAILED":
        out.seller(f"Order {ref}: delivery failed", f"The delivery of order {ref} failed ({carrier}). Open the order to arrange it again.")
        out.buyer(f"Order {ref}: delivery problem", f"The delivery of order {ref} from {seller} failed. {seller} will arrange it again.")
