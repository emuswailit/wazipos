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

ACTIONS = ("GetTransportOverview", "GetVehicleWallets", "GetTowns", "GetCrewDesk")


def _money(v):
    return str((v or Decimal("0")).quantize(Decimal("0.01")))


def _wallet(vehicle):
    from transport.utils.collection_accounts import collection_account_of, rider_paid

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
        "sacco_wallet": {"account_number": sacco_wallet.entity_account_number, "account_name": sacco_wallet.entity_account_name} if sacco_wallet else None,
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


def crew_desk(user):
    entity = transport_entity(user)
    if entity is None:
        return {"entity": None, "personnel": None, "vehicles": [], "is_operator": False}
    person = models.SaccoPersonnel.objects.filter(user=user, entity=entity).first()
    vehicles = []
    if person:
        slots = ("driver", "standby_driver", "conductor", "standby_conductor", "administrator")
        q = Q()
        for slot in slots:
            q |= Q(**{slot: person})
        for v in models.Vehicles.objects.filter(entity=entity).filter(q).prefetch_related("routes").distinct():
            trip = models.Trip.objects.filter(vehicle=v, is_active="true").select_related("route").order_by("-created").first()
            vehicles.append({
                "id": str(v.id), "registration": v.registration, "title": v.title, "vehicle_type": v.vehicle_type,
                "service_scope": v.service_scope, "seats": v.seats, "is_active": v.is_active == "true",
                "my_roles": [s for s in slots if getattr(v, f"{s}_id") == person.id],
                "routes": [{"id": str(r.id), "title": r.title} for r in v.routes.all()],
                "current_trip": {
                    "id": str(trip.id), "route": str(trip.route_id) if trip.route_id else None,
                    "route_title": trip.route.title if trip.route_id else None,
                    "departure_date": trip.departure_date.isoformat(), "departure_time": str(trip.departure_time)[:5],
                } if trip else None,
                "wallet": _wallet(v),
            })
    return {
        "entity": {"id": str(entity.id), "title": entity.title, "entity_type": entity.entity_type},
        "is_operator": is_operator(user, entity),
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
