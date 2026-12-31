# transport/utils/console.py
#
# Read-only summaries for the transport screens (frontend components/transport):
#   GetTransportOverview  operator admins: fleet, routes, fares, crew, today's trips,
#                         tickets and takings, the sacco's collection wallet
#   GetVehicleWallets     operator admins: each vehicle's own wallet (Vehicle Collection Account)
#   GetTowns {q}          towns for transfer points and journeys (first 30 matches)
#   GetCrewDesk           the signed-in crew member: their job, the vehicles they drive,
#                         conduct or own, each vehicle's routes, open trip and wallet
# Access: transport/access.py (GetCrewDesk only ever shows the caller's own rows).

from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from transport import models
from transport.access import is_operator, transport_entity
from transport.utils.goods_vehicles import GOODS_TYPES, is_goods

ACTIONS = ("GetTransportOverview", "GetVehicleWallets", "GetTowns", "GetCrewDesk")


def _money(v):
    return str((v or Decimal("0")).quantize(Decimal("0.01")))


def _wallet(vehicle):
    from transport.utils.collection_accounts import collection_account_of, rider_paid

    if is_goods(vehicle):
        return {"status": "GOODS", "account_number": None, "note": None}
    if rider_paid(vehicle):
        return {"status": "RIDER", "account_number": None, "note": "Fares go to the rider's own WaziPOS wallet"}
    row = collection_account_of(vehicle, active_only=False)
    if not row:
        return {"status": "NONE", "account_number": None, "note": None}
    return {"status": row.status, "account_number": row.account_number, "note": row.note, "holder": str(row.holder_id) if row.holder_id else None}


def overview(user):
    entity = transport_entity(user)
    today = timezone.localdate()
    vehicles = models.Vehicles.objects.filter(entity=entity)
    payments = models.TicketPayment.objects.filter(entity=entity, created__date=today)
    paid = payments.filter(status__in=("SUCCESS", "SETTLED"))
    from transport.utils.collection_accounts import entity_collection_account

    sacco_wallet = entity_collection_account(entity)
    return {
        "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type},
        "counts": {
            "vehicles": vehicles.count(),
            "active_vehicles": vehicles.filter(is_active="true").count(),
            "routes": models.OperationRoutes.objects.filter(entity=entity).count(),
            "fares": models.Destinations.objects.filter(entity=entity).count(),
            "crew": models.SaccoPersonnel.objects.filter(entity=entity, is_active="true").count(),
            "open_trips": models.Trip.objects.filter(entity=entity, is_active="true").count(),
            "journeys_ahead": models.Journies.objects.filter(entity=entity, departure_date__gte=today, is_active="true").count(),
        },
        "today": {
            "date": today.isoformat(),
            "trips": models.Trip.objects.filter(entity=entity, departure_date=today).count(),
            "tickets": models.Tickets.objects.filter(entity=entity, created__date=today).count(),
            "takings": _money(paid.aggregate(s=Sum("amount"))["s"]),
            "payments": paid.count(),
            "pending": payments.filter(status="PENDING").count(),
        },
        "sacco_wallet": {"account_number": sacco_wallet.account_number, "account_name": sacco_wallet.account_name} if sacco_wallet else None,
        "vehicles_without_wallet": sum(1 for v in vehicles.filter(is_active="true") if _wallet(v)["status"] in ("NONE", "FAILED")),
    }


def vehicle_wallets(user):
    entity = transport_entity(user)
    out = []
    for v in models.Vehicles.objects.filter(entity=entity).order_by("registration"):
        out.append({"vehicle": str(v.id), "registration": v.registration, "service_scope": v.service_scope, "vehicle_type": v.vehicle_type, **_wallet(v)})
    return out


def towns(data):
    from authentication.models import Towns

    q = str(data.get("q") or "").strip()
    qs = Towns.objects.all()
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(abbreviation__icontains=q))
    return [{"id": str(t.id), "title": t.title} for t in qs.order_by("title")[:30]]


def _desk_vehicle(v, roles, user):
    """One matatu on the crew desk."""
    from transport.utils.freelance import approved, on_platform, run_by
    from transport.utils.matatu import pay_details, trip_out
    from transport.utils.trip_tokens import for_desk, may_cancel

    trip = models.Trip.objects.filter(vehicle=v, is_active="true").select_related("route").order_by("-created").first()
    alone = on_platform(v)
    return {
        "id": str(v.id), "registration": v.registration, "title": v.title, "vehicle_type": v.vehicle_type,
        "service_scope": v.service_scope, "seats": v.seats, "is_active": v.is_active == "true",
        "my_roles": roles,
        "routes": [{"id": str(r.id), "title": r.title} for r in v.routes.all()],
        "current_trip": {**trip_out(trip), "can_cancel": may_cancel(trip) is None} if trip else None,
        # The last trip's terms, to start the next one (or the way back) with one tap.
        "last_trip": trip_out(trip or models.Trip.objects.filter(vehicle=v).select_related("route").order_by("-created").first()),
        "wallet": _wallet(v),
        "pay": pay_details(v),
        # The owner works alone under WaziPOS: run_by is the licensed operator they typed. Else the sacco.
        "freelance": alone, "approved": approved(v) if alone else True, "run_by": run_by(v),
        "tokens": for_desk(v, user),
    }


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def crew_desk(user):
#     entity = transport_entity(user)
#     if entity is None:
#         return {"entity": None, "personnel": None, "vehicles": [], "is_operator": False}
#     person = models.SaccoPersonnel.objects.filter(user=user, entity=entity).first()
#     from transport.utils.matatu import pay_details, trip_out
#
#     vehicles = []
#     if person:
#         slots = ("driver", "standby_driver", "conductor", "standby_conductor", "administrator")
#         q = Q()
#         for slot in slots:
#             q |= Q(**{slot: person})
#         # The crew desk is for fares: goods vehicles have none.
#         for v in models.Vehicles.objects.filter(entity=entity).exclude(vehicle_type__in=GOODS_TYPES).filter(q).prefetch_related("routes").distinct():
#             trip = models.Trip.objects.filter(vehicle=v, is_active="true").select_related("route").order_by("-created").first()
#             vehicles.append({
#                 "id": str(v.id), "registration": v.registration, "title": v.title, "vehicle_type": v.vehicle_type,
#                 "service_scope": v.service_scope, "seats": v.seats, "is_active": v.is_active == "true",
#                 "my_roles": [s for s in slots if getattr(v, f"{s}_id") == person.id],
#                 "routes": [{"id": str(r.id), "title": r.title} for r in v.routes.all()],
#                 # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
#                 # "current_trip": {
#                 #     "id": str(trip.id), "route": str(trip.route_id) if trip.route_id else None,
#                 #     "route_title": trip.route.title if trip.route_id else None,
#                 #     "departure_date": trip.departure_date.isoformat(), "departure_time": str(trip.departure_time)[:5],
#                 # } if trip else None,
#                 # "wallet": _wallet(v),
#                 # END REPLACED
#                 "current_trip": trip_out(trip),
#                 # The last trip's terms, to start the next one (or the way back) with one tap.
#                 "last_trip": trip_out(trip or models.Trip.objects.filter(vehicle=v).select_related("route").order_by("-created").first()),
#                 "wallet": _wallet(v),
#                 "pay": pay_details(v),
#             })
#     return {
#         "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type},
#         "is_operator": is_operator(user, entity),
#         "personnel": {
#             "id": str(person.id), "personnel_type": person.personnel_type, "tenure": person.tenure,
#             "is_active": person.is_active == "true",
#         } if person else None,
#         "vehicles": vehicles,
#     }
# END REPLACED

def crew_desk(user):
    from transport.utils.freelance import desk_vehicles, roles_of

    entity = transport_entity(user)
    person = models.SaccoPersonnel.objects.filter(user=user, entity=entity).first() if entity else None
    # Matatus the person registered or was added to by their owner, whichever business they are signed in to.
    vehicles = [_desk_vehicle(v, roles_of(user, v), user) for v in desk_vehicles(user).filter(is_active="true").order_by("registration")]
    seen = {v["id"] for v in vehicles}
    if person:
        slots = ("driver", "standby_driver", "conductor", "standby_conductor", "administrator")
        q = Q()
        for slot in slots:
            q |= Q(**{slot: person})
        # The crew desk is for fares: goods vehicles have none.
        for v in models.Vehicles.objects.filter(entity=entity).exclude(vehicle_type__in=GOODS_TYPES).filter(q).prefetch_related("routes").distinct():
            if str(v.id) not in seen:
                vehicles.append(_desk_vehicle(v, [s for s in slots if getattr(v, f"{s}_id") == person.id], user))
    return {
        "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type} if entity else None,
        "is_operator": is_operator(user, entity) if entity else False,
        "personnel": {
            "id": str(person.id), "personnel_type": person.personnel_type, "tenure": person.tenure,
            "is_active": person.is_active == "true",
        } if person else None,
        "vehicles": vehicles,
    }


def handle(action, data, user):
    if action == "GetTransportOverview":
        return "Overview", overview(user)
    if action == "GetVehicleWallets":
        return "Vehicle wallets", vehicle_wallets(user)
    if action == "GetTowns":
        return "Towns", towns(data)
    return "Your crew desk", crew_desk(user)
