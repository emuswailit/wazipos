# logistics/utils/recruit.py
#
# A vendor's delivery people (user rule, 2026-12-30): every vendor delivers with its own team,
# recruited from the riders and transporters near it, and pays them itself
# (payments/utils/delivery_pay.py).
#
#   pool(entity, data)    who can be recruited: active riders / drivers of bodaboda saccos and
#                         delivery companies on WaziPOS near the business, nearest first; or, with
#                         "phone", anyone on WaziPOS with that number. Only VERIFIED people are
#                         shown: ID checked (IPRS), phone confirmed, own WaziPOS wallet open.
#   invite(...)           the vendor asks; the person is told by SMS + email + push.
#   respond(...)          they accept (-> an active DeliveryAgent of the vendor) or decline.
#   leave(...)            they leave a vendor's team (not while they have an open job for it).
#
# A person can work for several vendors. Demo businesses recruit demo riders only.

import math
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from logistics.models import DeliveryAgent, DeliveryInvitation, DeliveryMode, LegStatus, PlatformDeliveryProvider, ShipmentLeg
from logistics.utils.deliveries import FINAL_LEG_STATES, LOCAL_MODES, entity_point, km_between

DEFAULT_RADIUS_KM = 15
MAX_RADIUS_KM = 100
SEEN_DAYS = 7           # older locations don't say where someone works
POOL_LIMIT = 60
MAX_OPEN_INVITATIONS = 20
ASK_AGAIN_DAYS = 7      # after someone declines
Status = DeliveryInvitation.Status


class RecruitError(Exception):
    pass


def _name(user):
    return " ".join(x for x in (user.first_name, user.last_name) if x) or "Rider"


def _wallet_holders(user_ids):
    from payments.models import JambopayAccounts

    return set(
        JambopayAccounts.objects.filter(kind="PERSONAL", holder_id__in=list(user_ids), status=JambopayAccounts.Status.ACTIVE)
        .exclude(account_number=None).exclude(account_number="").values_list("holder_id", flat=True)
    )


def missing(user, has_wallet=None):
    """What still stops this person from delivering for vendors ([] when verified)."""
    from authentication.utils.iprs import is_verified

    if has_wallet is None:
        has_wallet = user.pk in _wallet_holders([user.pk])
    out = []
    if not is_verified(user):
        out.append("National ID not checked yet")
    if getattr(user, "phone_verified_at", None) is None:
        out.append("Phone number not confirmed yet")
    if not has_wallet:
        out.append("No open WaziPOS wallet yet")
    return out


def _team_user_ids(entity):
    return set(DeliveryAgent.objects.filter(entity=entity, is_active=True).values_list("user_id", flat=True))


def _radius(data):
    try:
        r = float(data.get("radius_km") or DEFAULT_RADIUS_KM)
    except (TypeError, ValueError):
        r = DEFAULT_RADIUS_KM
    return min(max(r, 1), MAX_RADIUS_KM) if math.isfinite(r) else DEFAULT_RADIUS_KM


def _row(user, *, mode, vehicle, company, km, invited, jobs, rating=None):
    return {
        "user": str(user.pk), "name": _name(user), "mode": mode,
        "mode_label": DeliveryMode(mode).label if mode else None,
        "vehicle_registration": vehicle, "company": company,
        "km_away": str(km) if km is not None else None,
        "deliveries_done": jobs, "rating": str(rating) if rating is not None else None, "invited": invited,
    }


def _jobs_done(user_ids):
    return dict(
        ShipmentLeg.objects.filter(agent__user_id__in=list(user_ids), status__in=list(FINAL_LEG_STATES))
        .values_list("agent__user_id").annotate(n=Count("id"))
    )


def _invited_ids(entity):
    return set(DeliveryInvitation.objects.filter(entity=entity, status=Status.PENDING).values_list("user_id", flat=True))


def pool(entity, data):
    """GetRiderPool {radius_km?, mode?, phone?} -> {radius_km, riders}."""
    demo = bool(getattr(entity, "is_demo", False))
    phone = str(data.get("phone") or "").strip()
    if phone:
        return {"radius_km": None, "riders": _by_phone(entity, phone, demo)}
    origin = entity_point(entity)
    if origin is None:
        raise RecruitError("Set your business location first, so riders near you can be found")
    radius = _radius(data)
    listed = {
        p.provider_id: p for p in PlatformDeliveryProvider.objects.filter(
            kind=PlatformDeliveryProvider.Kind.DELIVERY_COMPANY, provider__is_demo=demo,
        ).exclude(status=PlatformDeliveryProvider.Status.SUSPENDED).exclude(provider=entity).select_related("provider")
    }
    if not listed:
        return {"radius_km": radius, "riders": []}
    fresh = timezone.now() - timedelta(days=SEEN_DAYS)
    base_km = {pk: (km_between(entity_point(p.provider), origin) if entity_point(p.provider) else None) for pk, p in listed.items()}
    near = [pk for pk, km in base_km.items() if km is not None and km <= radius]
    # Degrees, a little wide; the exact distance is worked out below.
    degrees = radius / 111.0 / max(math.cos(math.radians(origin.y)), 0.2)
    qs = (
        DeliveryAgent.objects.filter(entity_id__in=listed.keys(), is_active=True, user__is_active=True, mode__in=list(LOCAL_MODES))
        .filter(Q(last_seen_at__gte=fresh, last_point__dwithin=(origin, degrees))
                | (Q(entity_id__in=near) & (Q(last_seen_at__isnull=True) | Q(last_seen_at__lt=fresh) | Q(last_point__isnull=True))))
        .exclude(user_id__in=_team_user_ids(entity)).exclude(user_id=getattr(entity, "owner_id", None))
        .select_related("user")
    )
    mode = str(data.get("mode") or "").upper()
    if mode in {str(m.value) for m in LOCAL_MODES}:
        qs = qs.filter(mode=mode)
    best = {}
    for a in qs.order_by("-last_seen_at")[:1000]:
        seen = a.last_point is not None and a.last_seen_at is not None and a.last_seen_at >= fresh
        km = km_between(a.last_point, origin) if seen else base_km.get(a.entity_id)
        if km is None or km > Decimal(str(radius)):
            continue
        if a.user_id not in best or km < best[a.user_id][0]:
            best[a.user_id] = (km, a)
    wallets = _wallet_holders(best) if not demo else set()
    ok = [(km, a) for km, a in best.values() if demo or not missing(a.user, a.user_id in wallets)]
    ok.sort(key=lambda r: r[0])
    ok = ok[:POOL_LIMIT]
    invited, done = _invited_ids(entity), _jobs_done([a.user_id for _, a in ok])
    return {"radius_km": radius, "riders": [
        _row(a.user, mode=a.mode, vehicle=a.vehicle_registration, company=listed[a.entity_id].provider.title, km=km,
             invited=a.user_id in invited, jobs=done.get(a.user_id, 0), rating=listed[a.entity_id].rating)
        for km, a in ok
    ]}


def _by_phone(entity, phone, demo):
    """Someone the vendor already knows, by their exact WaziPOS phone number."""
    from authentication.models import Users
    from authentication.pii import phone_hash

    if demo:
        raise RecruitError("Demo businesses recruit demo riders only")
    h = phone_hash(phone)
    user = Users.objects.filter(phone_hash=h, is_active=True).first() if h else None
    # One answer for "nobody" and "not verified": the number's owner isn't revealed to strangers.
    if user is None or missing(user):
        raise RecruitError("No verified rider has that number. They need a WaziPOS account with their ID checked, "
                           "their phone confirmed and their wallet open.")
    if user.pk in _team_user_ids(entity):
        raise RecruitError(f"{_name(user)} is already on your delivery team")
    a = DeliveryAgent.objects.filter(user=user, is_active=True, mode__in=list(LOCAL_MODES)).order_by("-last_seen_at").first()
    return [_row(user, mode=a.mode if a else None, vehicle=a.vehicle_registration if a else None, company=None, km=None,
                 invited=user.pk in _invited_ids(entity), jobs=_jobs_done([user.pk]).get(user.pk, 0))]


# ---------------------------------------------------------------- inviting

def _tell(users, subject, text, data=None):
    from core.notify import deliver_to_users, later

    later(lambda: deliver_to_users(users, subject, [text], email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300], data=data))


# REPLACED 2026-12-31 (vendors hiring pickups and lorries): earlier code, kept for reference
# def invite(entity, by, data):
def invite(entity, by, data, vehicle=None):
    """InviteRider {user, mode?, message?}: ask a verified person to deliver for this business.
    vehicle: their approved pickup or lorry (haulage/services/vendors.py)."""
    from authentication.models import Users

    demo = bool(getattr(entity, "is_demo", False))
    user = Users.objects.filter(pk=data.get("user") or None, is_active=True).first()
    if user is None:
        raise RecruitError("Pick the rider to invite")
    source = (DeliveryAgent.objects.filter(user=user, is_active=True, mode__in=list(LOCAL_MODES), entity__is_demo=demo)
              .exclude(entity=entity).order_by("-last_seen_at").first())
    # REPLACED 2026-12-31 (vendors hiring pickups and lorries): earlier code, kept for reference
    # if demo and source is None:
    #     raise RecruitError("Demo businesses recruit demo riders only")
    # if not demo and missing
    if demo and source is None and vehicle is None:
        raise RecruitError("Demo businesses recruit demo riders only")
    if not demo and missing(user):
        raise RecruitError("Only verified riders can be invited: ID checked, phone confirmed and wallet open")
    if user.pk in _team_user_ids(entity):
        raise RecruitError(f"{_name(user)} is already on your delivery team")
    mode = str(data.get("mode") or (source.mode if source else "") or "").upper()
    if mode not in {str(m.value) for m in LOCAL_MODES}:
        raise RecruitError("Choose how they deliver: on foot, bicycle, motorbike, car, van or truck")
    mine = DeliveryInvitation.objects.filter(entity=entity)
    if mine.filter(user=user, status=Status.PENDING).exists():
        raise RecruitError(f"{_name(user)} already has your invitation")
    if mine.filter(user=user, status=Status.DECLINED, responded_at__gte=timezone.now() - timedelta(days=ASK_AGAIN_DAYS)).exists():
        raise RecruitError(f"{_name(user)} declined recently. You can ask again {ASK_AGAIN_DAYS} days after they declined.")
    if mine.filter(status=Status.PENDING).count() >= MAX_OPEN_INVITATIONS:
        raise RecruitError(f"You have {MAX_OPEN_INVITATIONS} invitations waiting. Withdraw some, or wait for answers.")
    row = DeliveryInvitation.objects.create(
        entity=entity, owner=by, user=user, mode=mode, message=str(data.get("message") or "").strip()[:200],
        vehicle_registration=source.vehicle_registration if source and source.mode == mode else None,
        max_weight_kg=source.max_weight_kg if source and source.mode == mode else None,
    )
    if vehicle is not None:
        row.vehicle, row.vehicle_registration, row.max_weight_kg = vehicle, vehicle.registration[:20], vehicle.tonnage * 1000 if vehicle.tonnage is not None else None
        row.save(update_fields=["vehicle", "vehicle_registration", "max_weight_kg", "updated"])
    _tell([user], f"{entity.title} wants you on its delivery team",
          f"{entity.title} invites you to deliver its orders ({DeliveryMode(mode).label.lower()}). It pays each delivery into "
          "your WaziPOS wallet. Accept or decline in WaziPOS under My deliveries.",
          data={"type": "delivery_invitation", "invitation": str(row.pk)})
    return row


def withdraw(entity, data):
    n = DeliveryInvitation.objects.filter(id=data.get("invitation") or None, entity=entity, status=Status.PENDING).update(
        status=Status.WITHDRAWN, responded_at=timezone.now(), updated=timezone.now())
    if not n:
        raise RecruitError("That invitation is no longer waiting")


def respond(user, data):
    """RespondDeliveryInvitation {invitation, accept}: accepting puts them on the vendor's team."""
    accept = str(data.get("accept")).lower() in ("true", "1", "yes")
    with transaction.atomic():
        row = (DeliveryInvitation.objects.select_for_update(of=("self",)).select_related("entity")
               .filter(id=data.get("invitation") or None, user=user, status=Status.PENDING).first())
        if row is None:
            raise RecruitError("That invitation is no longer open")
        if accept:
            gaps = [] if getattr(row.entity, "is_demo", False) else missing(user)
            if gaps:
                raise RecruitError("Finish your WaziPOS profile first: " + "; ".join(gaps).lower())
            agent = DeliveryAgent.objects.filter(entity=row.entity, user=user).first() or DeliveryAgent(entity=row.entity, user=user, owner=row.owner)
            agent.mode, agent.is_active, agent.is_available, agent.own_vehicle = row.mode, True, True, True
            agent.vehicle_registration = row.vehicle_registration or agent.vehicle_registration
            agent.vehicle = row.vehicle or agent.vehicle
            agent.max_weight_kg = row.max_weight_kg if row.max_weight_kg is not None else agent.max_weight_kg
            agent.phone = agent.phone or (getattr(user, "phone", None) or "")[:20] or None
            agent.save()
        row.status, row.responded_at = (Status.ACCEPTED if accept else Status.DECLINED), timezone.now()
        row.save(update_fields=["status", "responded_at", "updated"])
    _tell_vendor(row.entity, f"{_name(user)} {'joined your delivery team' if accept else 'declined your invitation'}",
                 f"{_name(user)} accepted your invitation and can now deliver your orders. Assign jobs under Deliveries → Delivery team."
                 if accept else f"{_name(user)} declined your invitation to deliver. Invite another rider under Deliveries → Delivery team.")
    return row


def _tell_vendor(entity, subject, text):
    from core.notify import deliver_to_entity, later

    later(lambda: deliver_to_entity(entity, subject, [text], email=True, sms=False, push=True, data={"type": "delivery_team"}))


def leave(user, data):
    """LeaveDeliveryTeam {agent}: the person stops delivering for a vendor that recruited them."""
    agent = DeliveryAgent.objects.select_related("entity").filter(id=data.get("agent") or None, user=user, is_active=True, own_vehicle=True).first()
    if agent is None:
        raise RecruitError("You are not on that delivery team")
    if ShipmentLeg.objects.filter(agent=agent, status__in=[LegStatus.ASSIGNED, LegStatus.PICKED_UP]).exists():
        raise RecruitError(f"Finish your open deliveries for {agent.entity.title} first")
    agent.is_active, agent.is_available = False, False
    agent.save(update_fields=["is_active", "is_available", "updated"])
    _tell_vendor(agent.entity, f"{_name(user)} left your delivery team", f"{_name(user)} no longer delivers for {agent.entity.title}. What you owe them is still under Pay riders.")


# ---------------------------------------------------------------- reading

def invitations_of(entity):
    """The vendor's invitations: waiting ones, and answers of the last 14 days."""
    since = timezone.now() - timedelta(days=14)
    qs = (DeliveryInvitation.objects.filter(entity=entity).filter(Q(status=Status.PENDING) | Q(responded_at__gte=since, status=Status.DECLINED))
          .select_related("user").order_by("-created")[:50])
    return [{
        "id": str(r.id), "name": _name(r.user), "mode": r.mode, "mode_label": DeliveryMode(r.mode).label, "status": r.status,
        "status_label": r.get_status_display(), "created": r.created.isoformat(),
    } for r in qs]


def mine(user):
    """GetMyDeliveryTeams: invitations waiting for the caller, and the vendors they deliver for."""
    waiting = (DeliveryInvitation.objects.filter(user=user, status=Status.PENDING).select_related("entity").order_by("-created")[:20])
    teams = DeliveryAgent.objects.filter(user=user, is_active=True, own_vehicle=True).select_related("entity").order_by("entity__title")
    return {
        "invitations": [{
            "id": str(r.id), "business": r.entity.title, "town": getattr(r.entity, "town", None), "mode": r.mode,
            "mode_label": DeliveryMode(r.mode).label, "message": r.message, "created": r.created.isoformat(),
        } for r in waiting],
        "teams": [{"agent": str(a.id), "business": a.entity.title, "mode_label": DeliveryMode(a.mode).label} for a in teams],
        # What to finish before accepting.
        "missing": missing(user) if waiting else [],
    }
