# logistics/utils/platform_providers.py
#
# WaziPOS admin manages the platform's delivery companies and long-haul couriers
# centrally: whitelisting (logistics.PlatformDeliveryProvider), their riders /
# drivers (DeliveryAgent, entity = the company) and their vehicles (FleetVehicle).
# Sellers never add these themselves; at dispatch they search the available
# riders / drivers of whitelisted companies near the pickup point
# (deliveries.allocatable_agents), or use their own people and fleet.
#
# Bodaboda saccos are onboarded whole (onboard_sacco): every active BODABODA rider of the
# sacco becomes one of its motorbike delivery people (transport/utils/people_links.py keeps
# them in step as riders join / leave), the sacco gets a motorbike rate and service radius,
# and is whitelisted like a delivery company. Its riders are managed by the sacco itself
# (Sacco personnel), not here; each delivery pays the rider's own payout account.

from datetime import timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from authentication.models import CollectionPoints, Entities
from logistics.models import DeliveryAgent, DeliveryMode, DutyShift, FleetVehicle, PlatformDeliveryProvider
from logistics.utils.deliveries import AGENT_FRESH_MINUTES, LOCAL_MODES, entity_point

PROVIDER_TYPES = {
    "Delivery": PlatformDeliveryProvider.Kind.DELIVERY_COMPANY,
    "Courier": PlatformDeliveryProvider.Kind.COURIER,
}


SACCO_TYPE = "Sacco"


def is_platform_provider(entity):
    """Delivery companies and couriers: their people and vehicles are managed by WaziPOS admin."""
    return bool(entity) and getattr(entity, "entity_type", None) in PROVIDER_TYPES


def listing_for(entity):
    """The provider's whitelist row (created PENDING the first time admin sees it)."""
    kind = PROVIDER_TYPES.get(entity.entity_type, PlatformDeliveryProvider.Kind.DELIVERY_COMPANY)
    row, _ = PlatformDeliveryProvider.objects.get_or_create(provider=entity, defaults={"kind": kind})
    if row.kind != kind:
        row.kind = kind
        row.save(update_fields=["kind", "updated"])
    return row


def _provider(data):
    """A delivery company / courier, or a bodaboda sacco put up for delivery."""
    if not data.get("provider"):
        return None
    return (
        Entities.objects.filter(id=data.get("provider") or None)
        .filter(Q(entity_type__in=PROVIDER_TYPES.keys()) | Q(entity_type=SACCO_TYPE, platform_delivery__isnull=False))
        .first()
    )


def provider_out(entity, row):
    fresh = timezone.now() - timedelta(minutes=AGENT_FRESH_MINUTES)
    agents = DeliveryAgent.objects.filter(entity=entity)
    point = entity_point(entity)
    return {
        "id": str(entity.id),
        "title": entity.title,
        "entity_type": entity.entity_type,
        "kind": row.kind,
        "status": row.status,
        "service_radius_km": str(row.service_radius_km),
        "notes": row.notes,
        "status_changed_at": row.status_changed_at.isoformat() if row.status_changed_at else None,
        "phone": getattr(entity, "phone", None),
        "town": getattr(entity, "town", None),
        "has_location": point is not None,
        "agents": agents.filter(is_active=True).count(),
        "agents_on_duty": agents.filter(is_active=True, is_available=True).count(),
        "agents_live": agents.filter(is_active=True, last_seen_at__gte=fresh).count(),
        "agents_checked_in": DutyShift.objects.filter(agent__entity=entity, checked_out_at__isnull=True, day=timezone.localdate()).values("agent_id").distinct().count(),
        # 0-5 from active, ID- and phone-verified riders, reliability, acceptance (logistics/utils/duty.py).
        "rating": str(row.rating),
        "rating_details": row.rating_details or {},
        "rated_at": row.rated_at.isoformat() if row.rated_at else None,
        "vehicles": FleetVehicle.objects.filter(entity=entity).exclude(status=FleetVehicle.Status.RETIRED).count(),
        "offices": CollectionPoints.objects.filter(entity=entity, is_active=True).count(),
        # Dispatch / collection offices without a location are never offered to senders.
        "offices_without_location": CollectionPoints.objects.filter(entity=entity, is_active=True, location__isnull=True).count(),
        # A bodaboda sacco onboarded whole: its riders come from its Sacco personnel.
        "is_sacco": entity.entity_type == SACCO_TYPE,
        "sacco_riders": _sacco_riders(entity).count() if entity.entity_type == SACCO_TYPE else None,
    }


def list_providers(data):
    """GetDeliveryProviders {kind?, status?, search?}: every Delivery / Courier entity with its whitelist status."""
    qs = Entities.objects.filter(
        Q(entity_type__in=PROVIDER_TYPES.keys()) | Q(entity_type=SACCO_TYPE, platform_delivery__isnull=False)
    ).order_by("title")
    if data.get("search"):
        qs = qs.filter(title__icontains=str(data["search"]).strip())
    out = []
    for e in qs[:500]:
        row = listing_for(e)
        if data.get("kind") and row.kind != data["kind"]:
            continue
        if data.get("status") and row.status != data["status"]:
            continue
        out.append(provider_out(e, row))
    return out


def set_status(user, data):
    """
    SetDeliveryProvider {provider, status?, service_radius_km?, notes?}.
    Whitelisting needs people (delivery companies) or offices (couriers). The head office's
    own location is NOT required: jobs are matched on each rider's live location and on the
    couriers' dispatch / collection offices, which must have theirs.
    """
    entity = _provider(data)
    if not entity:
        return ["Delivery company or courier not found"], None
    row = listing_for(entity)
    errors = []
    status = data.get("status")
    if status and status not in PlatformDeliveryProvider.Status.values:
        errors.append("Unknown status")
    if status == PlatformDeliveryProvider.Status.WHITELISTED:
        if row.kind == PlatformDeliveryProvider.Kind.DELIVERY_COMPANY and not DeliveryAgent.objects.filter(entity=entity, is_active=True).exists():
            errors.append("Add at least one active rider or driver first")
        if row.kind == PlatformDeliveryProvider.Kind.COURIER and not CollectionPoints.objects.filter(entity=entity, is_active=True, location__isnull=False).exists():
            errors.append("The courier needs at least one active office with a location")
    radius = None
    if data.get("service_radius_km") not in (None, ""):
        try:
            radius = Decimal(str(data["service_radius_km"]))
            if radius <= 0 or radius > 500:
                errors.append("Service radius must be between 0 and 500 km")
        except Exception:
            errors.append("Enter the service radius in km")
    if errors:
        return errors, None
    if status and status != row.status:
        row.status, row.status_changed_by, row.status_changed_at = status, user, timezone.now()
    if radius is not None:
        row.service_radius_km = radius
    if "notes" in data:
        row.notes = str(data.get("notes") or "")[:300]
    row.save()
    return [], provider_out(entity, row)


def agent_out(a):
    u = a.user
    return {
        "id": str(a.id),
        "user": str(a.user_id),
        "name": f"{u.first_name or ''} {u.last_name or ''}".strip() or getattr(u, "phone", "") or str(u),
        "phone": a.phone or getattr(u, "phone", None),
        "mode": a.mode,
        "mode_label": DeliveryMode(a.mode).label,
        "max_weight_kg": str(a.max_weight_kg) if a.max_weight_kg is not None else None,
        "vehicle_registration": a.vehicle_registration,
        "is_active": a.is_active,
        "is_available": a.is_available,
        "last_seen_at": a.last_seen_at.isoformat() if a.last_seen_at else None,
    }


def list_agents(data):
    entity = _provider(data)
    if not entity:
        return ["Delivery company or courier not found"], None
    qs = DeliveryAgent.objects.filter(entity=entity).select_related("user").order_by("-is_active", "mode")
    return [], [agent_out(a) for a in qs]


def save_agent(admin, data):
    """SaveProviderAgent {provider, agent?, user (new), mode, max_weight_kg?, vehicle_registration?, phone?, is_active?, is_available?}."""
    from django.contrib.auth import get_user_model

    entity = _provider(data)
    if not entity:
        return ["Delivery company or courier not found"], None
    agent = None
    if data.get("agent"):
        agent = DeliveryAgent.objects.filter(id=data["agent"], entity=entity).first()
        if not agent:
            return ["Rider / driver not found"], None
    errors = []
    user = None
    if not agent:
        user = get_user_model().objects.filter(id=data.get("user") or None).first() if data.get("user") else None
        if not user:
            errors.append("Pick the rider / driver (a registered user)")
        elif DeliveryAgent.objects.filter(entity=entity, user=user).exists():
            errors.append("This person is already one of the company's riders / drivers")
    mode = data.get("mode") or (agent.mode if agent else None)
    if mode not in {m.value if hasattr(m, "value") else m for m in LOCAL_MODES}:
        errors.append("Pick how they deliver (on foot, bicycle, motorbike, car, van or lorry)")
    max_kg = None
    if data.get("max_weight_kg") not in (None, ""):
        try:
            max_kg = Decimal(str(data["max_weight_kg"]))
            if max_kg <= 0:
                errors.append("The load limit must be above 0 kg")
        except Exception:
            errors.append("Enter the load limit in kg")
    if errors:
        return errors, None
    agent = agent or DeliveryAgent(entity=entity, owner=admin, user=user)
    agent.mode = mode
    if "max_weight_kg" in data:
        agent.max_weight_kg = max_kg
    for f in ("vehicle_registration", "phone"):
        if f in data:
            setattr(agent, f, (str(data[f] or "").strip() or None))
    for f in ("is_active", "is_available"):
        if f in data:
            setattr(agent, f, str(data[f]).lower() in ("true", "1", "yes"))
    agent.save()
    return [], agent_out(agent)


def search_users(data, limit=20):
    """SearchUsers {q}: registered users to add as riders / drivers."""
    from django.contrib.auth import get_user_model

    q = str(data.get("q") or "").strip()
    if len(q) < 2:
        return []
    qs = get_user_model().objects.filter(
        Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(phone__icontains=q) | Q(email__icontains=q)
    )[:limit]
    from authentication.pii import users_sorted_by_name

    qs = users_sorted_by_name(qs)
    return [
        {"id": str(u.id), "title": f"{u.first_name or ''} {u.last_name or ''}".strip() or u.email, "phone": getattr(u, "phone", None), "email": u.email}
        for u in qs
    ]


# ---------------------------------------------------------------- bodaboda saccos, onboarded whole

def _sacco_riders(sacco):
    from transport.models import SaccoPersonnel

    return SaccoPersonnel.objects.filter(entity=sacco, personnel_type="BODABODA", is_active="true").exclude(user=None)


def search_saccos(data, limit=20):
    """SearchSaccos {q}: saccos to onboard for delivery, with their riders and delivery status."""
    q = str(data.get("q") or "").strip()
    qs = Entities.objects.filter(entity_type=SACCO_TYPE)
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(town__icontains=q))
    out = []
    for e in qs.order_by("title")[:limit]:
        row = PlatformDeliveryProvider.objects.filter(provider=e).first()
        riders = _sacco_riders(e).count()
        out.append({
            "id": str(e.id), "title": f"{e.title} · {riders} rider{'' if riders == 1 else 's'}" + (f" · {row.get_status_display().lower()}" if row else ""),
            "riders": riders, "status": row.status if row else None, "town": getattr(e, "town", None),
        })
    return out


def _money(value, label, errors):
    if value in (None, ""):
        return None
    try:
        v = Decimal(str(value))
    except Exception:
        errors.append(f"Enter the {label} as a number")
        return None
    if v < 0:
        errors.append(f"The {label} can't be negative")
    return v


def onboard_sacco(admin, data):
    """
    OnboardSacco {sacco, service_radius_km?, whitelist?, base_fee?, rate_per_km?, rate_per_kg?, min_fee?}:
    the whole sacco and its bodabodas onto deliveries. Links every active rider (a motorbike
    delivery person of the sacco, plate from the bike they ride), sets the sacco's motorbike
    rate when given, the service radius, and whitelists it when asked (needs the sacco's
    location and at least one rider). Returns (errors, {provider, linked, not_ready, rate}).
    """
    from logistics.models import DeliveryRate
    from payments.models import UserPayoutAccounts, UserWallets
    from transport.utils.people_links import link_rider

    sacco = Entities.objects.filter(id=data.get("sacco") or None, entity_type=SACCO_TYPE).first() if data.get("sacco") else None
    if not sacco:
        return ["Pick the sacco"], None
    errors = []
    rate_in = {k: _money(data.get(k), label, errors) for k, label in (
        ("base_fee", "base fee"), ("rate_per_km", "rate per km"), ("rate_per_kg", "rate per kg"), ("min_fee", "minimum fee"))}
    radius = None
    if data.get("service_radius_km") not in (None, ""):
        try:
            radius = Decimal(str(data["service_radius_km"]))
            if radius <= 0 or radius > 500:
                errors.append("Service radius must be between 0 and 500 km")
        except Exception:
            errors.append("Enter the service radius in km")
    riders = list(_sacco_riders(sacco).select_related("user", "entity", "owner"))
    if not riders:
        errors.append(f"{sacco.title} has no active bodaboda riders yet. Add them as Sacco personnel (Add staff → Bodaboda rider) first.")
    if errors:
        return errors, None

    linked, not_ready = 0, []
    for person in riders:
        agent = link_rider(person)
        if agent is None:
            continue
        linked += 1
        issues = []
        if not agent.vehicle_registration:
            issues.append("not riding a bike of the sacco")
        # The rider's own wallet receives fares and delivery pay, and pays the sacco.
        if not UserWallets.objects.filter(user_id=person.user_id, status=UserWallets.Status.ACTIVE).exclude(account_number=None).exists():
            issues.append("no WaziPOS wallet yet: they can't receive fares or delivery pay, or pay the sacco")
        elif not UserPayoutAccounts.objects.filter(user_id=person.user_id, is_active="true").exists():
            issues.append("no payout account")
        if issues:
            u = person.user
            not_ready.append({"name": f"{u.first_name or ''} {u.last_name or ''}".strip() or u.phone, "phone": u.phone, "issues": issues})

    row = listing_for(sacco)
    if radius is not None:
        row.service_radius_km = radius
    note = str(data.get("notes") or "").strip()
    row.notes = (note or row.notes or f"Bodaboda sacco onboarded whole by {admin.first_name or admin.email}")[:300]
    row.save()

    rate = DeliveryRate.objects.filter(entity=sacco, mode=DeliveryMode.MOTORBIKE).first()
    if any(v is not None for v in rate_in.values()):
        rate = rate or DeliveryRate(entity=sacco, owner=admin, mode=DeliveryMode.MOTORBIKE)
        for k, v in rate_in.items():
            if v is not None:
                setattr(rate, k, v)
        rate.is_active = True
        rate.save()

    warnings = []
    if str(data.get("whitelist")).lower() in ("true", "1", "yes"):
        problems, _ = set_status(admin, {"provider": str(sacco.id), "status": PlatformDeliveryProvider.Status.WHITELISTED})
        if problems:
            warnings = [f"Not whitelisted yet: {p}" for p in problems]
        row.refresh_from_db()
    return [], {
        "provider": provider_out(sacco, row),
        "linked": linked,
        "not_ready": not_ready,
        "warnings": warnings,
        "rate": {k: str(getattr(rate, k)) for k in ("base_fee", "rate_per_km", "rate_per_kg", "min_fee")} if rate else None,
    }
