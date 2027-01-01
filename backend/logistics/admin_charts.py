# logistics/admin_charts.py
#
# POST /api/v1/logistics/charts-admin {action}: WaziPOS system admins only
# (is_staff / is_superuser: authentication.utils.admin_users.is_platform_admin). READ ONLY:
# no action here changes anything; operators keep editing their own charts.
#
#   ChartOperators {kind: "courier" | "transport", q?}
#       operators that have published a chart, with counts
#   CourierRateChartsOf {entity}
#       a courier's rate charts: lines (from -> to, weight bands, price, extra per kg,
#       lead time) and office charges (logistics.CourierRateCard, rate_charts.card_out)
#   FareChartOf {entity}
#       a transport operator's fare chart: its routes, each with from -> to, fare,
#       peak fare and extra charges (transport.OperationRoutes / Destinations / Charges),
#       plus office_fares: how many of its office pairs have a fare (transport/utils/office_fares.gaps)
#   IntracityCourierOf {entity}
#       an intracity courier (delivery company, bodaboda sacco): platform status, rating,
#       its delivery rates per mode (logistics.DeliveryRate) and its riders with their
#       status: Inactive / Off duty / On duty (available) / On duty (not taking jobs) /
#       On a delivery (an ASSIGNED or PICKED_UP leg), last seen, verification.
#   ChartOperators {kind: "intracity"} lists the delivery companies on the platform.

from django.db.models import Count
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes

from authentication.models import Entities
from authentication.utils.admin_users import is_platform_admin
from authentication.utils.iprs import is_verified
from core.responses import custom_errors_response, custom_success_message

ACTIONS = {"ChartOperators", "CourierRateChartsOf", "FareChartOf", "IntracityCourierOf"}


def _money(v):
    return str(v) if v is not None else None


def _operator(e, **counts):
    return {
        "id": str(e.id),
        "title": e.title,
        "entity_type": e.entity_type,
        "town": getattr(e, "town", None),
        **counts,
    }


def _counts(model, field="entity_id", **filters):
    """{entity_id: count} of rows of `model` (optionally filtered)."""
    rows = model.objects.filter(**filters).values(field).annotate(n=Count("id"))
    return {r[field]: r["n"] for r in rows}


def operators(data):
    kind = str(data.get("kind") or "courier").lower()
    q = str(data.get("q") or "").strip()
    if kind == "intracity":
        return {"kind": "intracity", "operators": _intracity_list(q)}
    if kind == "transport":
        from transport.models import Destinations, OperationRoutes

        fares = _counts(Destinations)
        routes = _counts(OperationRoutes)
        extra = lambda eid: {"routes": routes.get(eid, 0), "fares": fares.get(eid, 0)}  # noqa: E731
        ids = list(fares)
    else:
        from logistics.models import CourierRateCard

        cards = _counts(CourierRateCard)
        active = _counts(CourierRateCard, is_active=True)
        extra = lambda eid: {"cards": cards.get(eid, 0), "active_cards": active.get(eid, 0)}  # noqa: E731
        ids = list(cards)
    qs = Entities.objects.filter(id__in=ids)
    if q:
        qs = qs.filter(title__icontains=q)
    return {
        "kind": "transport" if kind == "transport" else "courier",
        "operators": [_operator(e, **extra(e.id)) for e in qs.order_by("title")[:300]],
    }


def _intracity_list(q=""):
    from django.utils import timezone

    from logistics.models import DeliveryAgent, DutyShift, PlatformDeliveryProvider

    qs = PlatformDeliveryProvider.objects.filter(kind=PlatformDeliveryProvider.Kind.DELIVERY_COMPANY).select_related("provider")
    if q:
        qs = qs.filter(provider__title__icontains=q)
    riders = _counts(DeliveryAgent)
    active = _counts(DeliveryAgent, is_active=True)
    on_duty = {
        r["agent__entity_id"]: r["n"]
        for r in DutyShift.objects.filter(day=timezone.localdate(), checked_out_at__isnull=True)
        .values("agent__entity_id").annotate(n=Count("agent", distinct=True))
    }
    out = []
    for p in qs.order_by("provider__title")[:300]:
        eid = p.provider_id
        out.append(_operator(
            p.provider, platform_status=p.status, platform_status_label=p.get_status_display(),
            rating=str(p.rating), riders=riders.get(eid, 0), active_riders=active.get(eid, 0), on_duty=on_duty.get(eid, 0),
        ))
    return out


def _rider_name(user):
    parts = [str(getattr(user, a, "") or "").strip() for a in ("first_name", "last_name")]
    return " ".join(x for x in parts if x and x != "None").title() or "—"


def intracity_courier(entity):
    from django.utils import timezone

    from logistics.models import DeliveryAgent, DeliveryRate, DutyShift, LegStatus, PlatformDeliveryProvider, ShipmentLeg

    p = PlatformDeliveryProvider.objects.filter(provider=entity).first()
    today = timezone.localdate()
    open_shifts = {
        s.agent_id: s for s in DutyShift.objects.filter(agent__entity=entity, day=today, checked_out_at__isnull=True)
    }
    busy = set(
        ShipmentLeg.objects.filter(agent__entity=entity, status__in=[LegStatus.ASSIGNED, LegStatus.PICKED_UP])
        .values_list("agent_id", flat=True)
    )
    riders = []
    for a in DeliveryAgent.objects.filter(entity=entity).select_related("user"):
        shift = open_shifts.get(a.id)
        if not a.is_active:
            status, label = "INACTIVE", "Inactive"
        elif a.id in busy:
            status, label = "ON_DELIVERY", "On a delivery"
        elif shift and a.is_available:
            status, label = "ON_DUTY", "On duty (available)"
        elif shift:
            status, label = "ON_DUTY_UNAVAILABLE", "On duty (not taking jobs)"
        else:
            status, label = "OFF_DUTY", "Off duty"
        u = a.user
        riders.append({
            "id": str(a.id),
            "name": _rider_name(u),
            "phone": a.phone or getattr(u, "phone", None),
            "mode": a.mode,
            "mode_label": a.get_mode_display(),
            "vehicle_registration": a.vehicle_registration,
            "max_weight_kg": _money(a.max_weight_kg),
            "status": status,
            "status_label": label,
            "is_active": a.is_active,
            "checked_in_at": shift.checked_in_at.isoformat() if shift else None,
            "last_seen_at": a.last_seen_at.isoformat() if a.last_seen_at else None,
            "phone_verified": bool(getattr(u, "phone_verified_at", None)),
            "id_verified": bool(getattr(u, "iprs_verified_at", None) or is_verified(u)),
        })
    order = {"ON_DELIVERY": 0, "ON_DUTY": 1, "ON_DUTY_UNAVAILABLE": 2, "OFF_DUTY": 3, "INACTIVE": 4}
    riders.sort(key=lambda r: (order.get(r["status"], 9), r["name"]))
    rates = [
        {
            "mode": r.mode, "mode_label": r.get_mode_display(), "base_fee": _money(r.base_fee),
            "rate_per_km": _money(r.rate_per_km), "rate_per_kg": _money(r.rate_per_kg), "min_fee": _money(r.min_fee),
            "value_percent": _money(r.value_percent), "max_distance_km": _money(r.max_distance_km),
            "max_weight_kg": _money(r.max_weight_kg), "is_active": r.is_active,
            "updated": r.updated.isoformat() if r.updated else None,
        }
        for r in DeliveryRate.objects.filter(entity=entity).order_by("mode")
    ]
    counts = {}
    for r in riders:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {
        "operator": _operator(
            entity,
            platform_status=p.status if p else None,
            platform_status_label=p.get_status_display() if p else "Not on the platform",
            rating=str(p.rating) if p else None,
            service_radius_km=_money(p.service_radius_km) if p else None,
        ),
        "rates": rates,
        "riders": riders,
        "rider_counts": counts,
    }


def _entity(data):
    eid = data.get("entity")
    return Entities.objects.filter(id=eid).first() if eid else None


def courier_charts(entity):
    from logistics.utils.rate_charts import list_cards

    return {"operator": _operator(entity), "cards": list_cards(entity)}


def fare_chart(entity):
    from transport.models import Destinations, OperationRoutes

    def fare_out(d):
        return {
            "id": str(d.id),
            "from": d.destination_from,
            "to": d.destination_to,
            "fare": _money(d.fare),
            "fare_peak": _money(d.fare_peak),
            "is_route_start": d.is_route_start,
            "is_route_end": d.is_route_end,
            "description": d.description,
            "charges": [
                {"title": c.title, "price": _money(c.price), "description": c.description}
                for c in d.destination_charge.all()
            ],
            "updated": d.updated.isoformat() if d.updated else None,
        }

    peak = lambda r: {  # noqa: E731
        "morning": [r.morning_peak_start.isoformat() if r.morning_peak_start else None,
                    r.morning_peak_end.isoformat() if r.morning_peak_end else None],
        "evening": [r.evening_peak_start.isoformat() if r.evening_peak_start else None,
                    r.evening_peak_end.isoformat() if r.evening_peak_end else None],
    }
    routes = []
    for r in OperationRoutes.objects.filter(entity=entity).order_by("title"):
        fares = Destinations.objects.filter(entity=entity, route=r).prefetch_related("destination_charge").order_by("destination_from", "destination_to")
        routes.append({"id": str(r.id), "title": r.title, "description": r.description, "peak_hours": peak(r),
                       "fares": [fare_out(d) for d in fares]})
    loose = Destinations.objects.filter(entity=entity, route__isnull=True).prefetch_related("destination_charge").order_by("destination_from", "destination_to")
    if loose.exists():
        routes.append({"id": None, "title": "No route", "description": None, "peak_hours": None,
                       "fares": [fare_out(d) for d in loose]})
    # Long-distance operators: the fare between every pair of their offices (transport.OfficeFare).
    from transport.utils.office_fares import gaps as office_fare_gaps

    return {"operator": _operator(entity), "routes": routes, "office_fares": office_fare_gaps(entity, limit=20)}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def chartsAdminAPIView(request):
    if not is_platform_admin(request.user):
        return custom_errors_response(1, "Not allowed", ["Only WaziPOS system admins can view operators' charts"])
    action = request.data.get("action")
    if action not in ACTIONS:
        return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown (this screen is read only)"])
    if action == "ChartOperators":
        return custom_success_message(0, "Operators", operators(request.data), "charts")
    entity = _entity(request.data)
    if entity is None:
        return custom_errors_response(1, "Not found", ["Operator not found"])
    if action == "CourierRateChartsOf":
        return custom_success_message(0, "Rate charts", courier_charts(entity), "charts")
    if action == "IntracityCourierOf":
        return custom_success_message(0, "Intracity courier", intracity_courier(entity), "charts")
    return custom_success_message(0, "Fare chart", fare_chart(entity), "charts")
