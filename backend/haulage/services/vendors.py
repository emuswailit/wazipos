# haulage/services/vendors.py: a business finds approved pickup and lorry owners and asks them to join
# its delivery team. Joining costs no tokens. The invitation and the team are the ones riders already
# use (logistics/utils/recruit.py); the vehicle stays one record under Transport -> Vehicles.
# Nobody's phone number, plate or position is shown: only the market centre and about how far.

from haulage.models import HaulVehicle, Status
from haulage.services import market
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from rides.services.common import first_of, metres, text
from transport.utils.goods_vehicles import GOODS_TYPES

MOST = 60
FARTHEST_KM = 200


def business_of(user):
    """The business, for its admins only: the same people who recruit riders."""
    from authentication.utils.admin_users import can_add_employees

    entity = getattr(user, "entity", None)
    if entity is None:
        raise HaulError("Sign in to a business first")
    if not (can_add_employees(user, entity) or user.pk in (entity.owner_id, getattr(entity, "administrator_id", None))):
        raise HaulError("Only the business's admins can invite owners")
    return entity


def _vehicles(entity):
    from core.demo import is_demo_entity

    demo = is_demo_entity(entity)
    rows = (HaulVehicle.objects.filter(status=Status.APPROVED, owner__status=Status.APPROVED, owner__blocked=False, owner__user__is_active=True, vehicle__is_active="true", vehicle__vehicle_type__in=GOODS_TYPES)
            .exclude(owner__user_id=entity.owner_id).select_related("owner__user", "vehicle__entity"))
    return rows, demo, lambda haul: is_demo_entity(haul.vehicle.entity) == demo


def find(user, data, http=None):
    """Owners {radius_km?, vehicle_type?, tonnes?, market?} -> {has_place, vehicles}, nearest first."""
    from haulage.services.present import _done, _vehicle
    from logistics.utils import recruit
    from logistics.utils.deliveries import entity_point

    entity = business_of(user)
    here, place = entity_point(entity), text(data.get("market"), 60)
    radius = market.number(data.get("radius_km") or 30, 1, FARTHEST_KM, "Choose how far to look")
    rows, demo, same_world = _vehicles(entity)
    if data.get("vehicle_type") in GOODS_TYPES:
        rows = rows.filter(vehicle__vehicle_type=data["vehicle_type"])
    if data.get("tonnes"):
        rows = rows.filter(vehicle__tonnage__gte=market.number(data["tonnes"], 1, 100, "Choose the tonnes"))
    if place:
        rows = rows.filter(owner__parks_at__icontains=place)
    elif here is None:
        return {"has_place": False, "vehicles": []}
    else:
        from django.db.models import Q

        box = radius / 90
        rows = rows.filter(Q(owner__point__dwithin=(here, box)) | Q(owner__last_point__dwithin=(here, box)))
    team, found = recruit._team_user_ids(entity), []
    for haul in rows[:500]:
        base = market.base_of(haul.owner)
        m = metres(base, here) if here and base else None
        if (not place and (m is None or m > radius * 1000)) or not same_world(haul):
            continue
        found.append((haul, market.km_between(base, here) if m is not None else None))
    found.sort(key=lambda x: (x[1] is None, x[1] or 0))
    wallets = recruit._wallet_holders({h.owner.user_id for h, _ in found}) if not demo else set()
    found = [(h, km) for h, km in found if demo or not recruit.missing(h.owner.user, h.owner.user_id in wallets)][:MOST]
    invited = recruit._invited_ids(entity)
    return {"has_place": here is not None, "vehicles": [{
        **_vehicle(h, http), "name": first_of(h.owner.user), "parks_at": h.owner.parks_at, "km_away": round(km, 1) if km is not None else None, "on_duty": h.owner.on_duty,
        "rating": h.owner.rating, "ratings": h.owner.rating_count, "jobs": _done(h.owner), "invited": h.owner.user_id in invited, "on_team": h.owner.user_id in team,
    } for h, km in found]}


def invite(user, data):
    """Invite {vehicle, message?}: the owner answers under My deliveries."""
    from haulage.services.orders import mode_of
    from logistics.utils import recruit

    entity = business_of(user)
    rows, _demo, same_world = _vehicles(entity)
    haul = rows.filter(vehicle_id=as_id(data.get("vehicle"))).first()
    if haul is None or not same_world(haul):
        raise HaulError("That vehicle is no longer available", code="GONE")
    try:
        recruit.invite(entity, user, {"user": str(haul.owner.user_id), "mode": mode_of(haul.vehicle), "message": market.hide_contacts(data.get("message"), 200)}, vehicle=haul.vehicle)
    except recruit.RecruitError as e:
        raise HaulError(str(e))
    return {"invited": True}
