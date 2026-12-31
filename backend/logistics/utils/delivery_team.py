# logistics/utils/delivery_team.py
#
# A seller's Delivery team page (Deliveries → Delivery team): its own delivery persons
# and the delivery jobs from its pending orders, so the entity admin or any staff member
# can assign each job to one of them.
#
#   board(entity)  {team, jobs, counts}
#     team  own DeliveryAgent rows (courier_console.rider_out) + open jobs each: employees and
#           recruited riders (recruit.py). invitations: riders asked, not answered yet / declined
#     jobs  shipments of our orders the buyer chose delivery for:
#           TO_ASSIGN  not dispatched yet (QUOTED). "blocked" says what is still missing
#                      (payment, packing...); assign = DispatchOrder with the order link.
#           ASSIGNED / PICKED_UP  out with a person; reassign = AssignShipmentLeg (not started only).
#           DONE      delivered in the last 3 days.
#
# Assigning goes through the existing dispatch code (deliveries.dispatch_order /
# assign_leg): prices never change, the buyer gets the delivery code, every step is
# emailed + SMSed (leg_notices). No delivery persons = pickup only (core/shop_status.py).

from datetime import timedelta

from django.utils import timezone

from logistics.models import DeliveryAgent, LegStatus, Shipment, ShipmentLeg, ShipmentStatus
from logistics.utils.deliveries import ORDER_LINK, dispatch_checks

KIND_OF_LINK = {v: k for k, v in ORDER_LINK.items()}
KIND_LABEL = {
    "customer": "Customer order", "retailer": "Retailer order", "food": "Food order",
    "wholesaler": "Wholesaler order", "manufacturer": "Distributor order",
}
LIMIT = 150


def _order_of(shipment):
    for link, kind in KIND_OF_LINK.items():
        if getattr(shipment, f"{link}_id", None):
            return getattr(shipment, link, None), kind, link
    return None, None, None


def _reference(order):
    for name in ("reference_number", "document_number"):
        v = getattr(order, name, None)
        if v:
            # REPLACED 2026-12-31 (vendors hiring pickups and lorries): a plain text number has a
            # .title method, which was printed instead of the number. Earlier code, kept for reference:
            # return str(getattr(v, "title", None) or getattr(v, "number", None) or v)
            if isinstance(v, str):
                return v
            return str(getattr(v, "title", None) or getattr(v, "number", None) or v)
    return str(order.pk)[:8].upper()


def _buyer(order, shipment):
    for name in ("retailer", "wholesaler", "distributor", "customer"):
        who = getattr(order, name, None)
        if who is not None and getattr(who, "pk", None) != shipment.entity_id:
            title = getattr(who, "title", None)
            if title:
                return title
            full = " ".join(x for x in (getattr(who, "first_name", ""), getattr(who, "last_name", "")) if x)
            if full:
                return full
    return shipment.recipient_name or None


def _person(agent):
    if agent is None:
        return None
    u = agent.user
    return {
        "id": str(agent.id),
        "name": " ".join(x for x in (u.first_name, u.last_name) if x) or getattr(u, "phone", "") or str(u),
        "phone": agent.phone or getattr(u, "phone", None),
        "own": True,
    }


# REPLACED 2026-12-31 (vendors hiring pickups and lorries): earlier code, kept for reference
# def _job(shipment):
def _job(shipment, viewer=None):
    order, kind, link = _order_of(shipment)
    if order is None:
        return None
    if str(getattr(order, "status", "")).upper() == "CANCELLED":
        return None
    leg = next((l for l in shipment.legs.all() if l.kind != ShipmentLeg.Kind.TRANSIT), None)
    blocked = None
    if shipment.status == ShipmentStatus.QUOTED:
        stage = "TO_ASSIGN"
        errors, _ = dispatch_checks(order, kind)
        blocked = errors[0] if errors else None
    elif shipment.status == ShipmentStatus.DELIVERED:
        stage = "DONE"
    elif leg is not None and leg.status in (LegStatus.PICKED_UP, LegStatus.HANDED_OVER, LegStatus.DELIVERED):
        stage = "PICKED_UP"
    else:
        stage = "ASSIGNED"
    agent = leg.agent if leg is not None else None
    carrier = None
    # A pickup or lorry hired for this order only (haulage/services/orders.py).
    from haulage.services import orders as hiring

    hire = hiring.on_board(shipment, viewer)
    carried = hire is not None and hire["status"] != "OPEN"
    if agent is not None and agent.entity_id != shipment.entity_id:
        carrier = {**_person(agent), "own": False, "company": leg.provider.title if leg.provider_id else None}
    return {
        "shipment": str(shipment.id),
        "stage": stage,
        "blocked": blocked,
        "kind": kind,
        "kind_label": KIND_LABEL.get(kind, "Order"),
        "link": {link: str(order.pk)},
        "reference": _reference(order),
        "buyer": _buyer(order, shipment),
        "recipient_name": shipment.recipient_name,
        "recipient_phone": shipment.recipient_phone,
        "method": shipment.method,
        "destination": shipment.destination_collection_point.title if shipment.destination_collection_point_id else None,
        "distance_km": str(shipment.distance_km or 0),
        "weight_kg": str(shipment.chargeable_weight_kg or 0),
        "delivery_fee": str(shipment.total_cost or 0),
        "tracking_number": shipment.tracking_number,
        "leg": str(leg.id) if leg is not None else None,
        "leg_status": leg.status if leg is not None else None,
        "leg_pay": str(leg.quoted_cost if leg is not None and leg.quoted_cost is not None else (leg.cost if leg is not None else 0)),
        # May still change hands: not dispatched, or assigned but not yet picked up.
        "can_assign": not carried and (stage == "TO_ASSIGN" and not blocked or (stage == "ASSIGNED" and leg is not None and leg.status in (LegStatus.PENDING, LegStatus.ASSIGNED))),
        "hire": hire,
        "can_hire": hire is None and stage in ("TO_ASSIGN", "ASSIGNED") and hiring.can_hire(shipment),
        "person": (_person(agent) if carrier is None else carrier) if agent is not None else None,
        "created": shipment.created.isoformat() if shipment.created else None,
        "since": (leg.picked_up_at or leg.assigned_at).isoformat() if leg is not None and (leg.picked_up_at or leg.assigned_at) else None,
        "delivered_at": shipment.delivered_at.isoformat() if shipment.delivered_at else None,
    }


# REPLACED 2026-12-31 (vendors hiring pickups and lorries): earlier code, kept for reference
# def jobs(entity):
def jobs(entity, viewer=None):
    recent = timezone.now() - timedelta(days=3)
    qs = (
        Shipment.objects.filter(entity=entity)
        .exclude(method=Shipment.Method.PICKUP)
        .filter(
            status__in=[ShipmentStatus.QUOTED, ShipmentStatus.CONFIRMED, ShipmentStatus.IN_TRANSIT, ShipmentStatus.AWAITING_PICKUP]
        ) | Shipment.objects.filter(entity=entity, status=ShipmentStatus.DELIVERED, delivered_at__gte=recent)
    )
    qs = (
        qs.select_related("destination_collection_point", *ORDER_LINK.values())
        .prefetch_related("legs__agent__user", "legs__provider", "haul_requests__customer", "haul_requests__owner__user")
        .order_by("-created")[:LIMIT]
    )
    out = []
    for s in qs:
        try:
            row = _job(s, viewer)
        except Exception:  # noqa: BLE001 - one odd order never hides the rest
            row = None
        if row is not None:
            out.append(row)
    order = {"TO_ASSIGN": 0, "ASSIGNED": 1, "PICKED_UP": 2, "DONE": 3}
    out.sort(key=lambda r: (order.get(r["stage"], 9), r["blocked"] is not None))
    return out


def team(entity, job_rows):
    from logistics.utils.courier_console import _busy, rider_out
    from logistics.utils.duty import checked_in_ids

    agents = list(DeliveryAgent.objects.filter(entity=entity).select_related("user", "vehicle").order_by("-is_active", "-is_available", "mode"))
    busy = _busy(entity)
    on_duty = checked_in_ids([a.id for a in agents])
    open_jobs = {}
    for r in job_rows:
        p = r.get("person")
        if p and p.get("own") and r["stage"] in ("ASSIGNED", "PICKED_UP"):
            open_jobs[p["id"]] = open_jobs.get(p["id"], 0) + 1
    rows = []
    for a in agents:
        row = rider_out(a, busy, on_duty)
        row["open_jobs"] = open_jobs.get(str(a.id), 0)
        row["recruited"] = a.own_vehicle  # joined by invitation, with their own vehicle
        v = a.vehicle  # a pickup or lorry owner's own record
        row["vehicle"] = " ".join(x for x in (v.vehicle_make, v.vehicle_model) if x) if v is not None else None
        if v is not None:
            row["vehicle_registration"] = v.registration
        rows.append(row)
    return rows


# REPLACED 2026-12-31 (vendors hiring pickups and lorries): earlier code, kept for reference
# def board(entity):
def board(entity, viewer=None):
    from core.shop_status import has_delivery_persons
    from haulage.services import market
    from logistics.utils.recruit import invitations_of

    job_rows = jobs(entity, viewer)
    team_rows = team(entity, job_rows)
    counts = {k: sum(1 for r in job_rows if r["stage"] == k) for k in ("TO_ASSIGN", "ASSIGNED", "PICKED_UP", "DONE")}
    counts["ready_to_assign"] = sum(1 for r in job_rows if r["stage"] == "TO_ASSIGN" and not r["blocked"])
    return {
        "team": team_rows,
        "invitations": invitations_of(entity),
        "jobs": job_rows,
        "hiring_open": market.open_to(viewer) if viewer is not None else False,
        "counts": counts,
        "has_delivery_persons": has_delivery_persons(entity),
        "delivery_enabled": bool(getattr(entity, "delivery_enabled", True)),
    }
