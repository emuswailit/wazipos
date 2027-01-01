# logistics/utils/duty.py
#
# Delivery people's working day, their live location, and delivery companies' ratings.
#
# Check in / out: every rider / driver CHECKS IN each day (location required) and
# CHECKS OUT when done (not while carrying a parcel). Shifts still open at midnight
# are closed automatically, so each day starts off duty. While checked in the app
# shares their location every couple of minutes; WaziPOS sees everyone on duty
# (live_riders) and the platform offers them deliveries near them — vendor -> buyer,
# or vendor -> a long-haul courier's dispatch office (dispatch_offers.py).
#
# Who must check in: riders / drivers of platform delivery companies, including
# bodaboda saccos onboarded whole. A vendor's OWN delivery employees are offered
# first and stay usable whenever the vendor marks them available (they can check in
# too, so their location is known); they deliver to buyers nearby or to the courier's
# dispatch office within their mode's weight / distance limits.
#
# Ratings (delivery companies, 0-5, hourly): a company without ACTIVE, REAL riders
# rates 0. Real = ID (IPRS) and phone verified; active = checked in during the last
# 14 days. Then: how many such riders (presence), how often they work (consistency),
# delivered vs failed legs (reliability) and offers accepted vs declined / ignored
# (acceptance), over 30 days. Higher-rated companies are offered first.

from datetime import datetime, time, timedelta
from decimal import Decimal

from django.contrib.gis.geos import Point
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from logistics.models import DeliveryAgent, DeliveryOffer, DutyShift, LegStatus, PlatformDeliveryProvider, ShipmentLeg
from utils.logging import create_log

ACTIVE_DAYS = 14
RATING_DAYS = 30
FULL_PRESENCE_RIDERS = 5  # this many active real riders = full marks for presence
NEUTRAL = Decimal("0.6")  # reliability / acceptance before there is any history


class DutyError(Exception):
    pass


def _point(data):
    lat, lng = data.get("latitude"), data.get("longitude")
    if lat in (None, "") or lng in (None, ""):
        return None
    try:
        return Point(float(lng), float(lat), srid=4326)
    except (TypeError, ValueError):
        raise DutyError("Invalid location")


def _profiles(user):
    return DeliveryAgent.objects.filter(user=user, is_active=True)


def open_shifts(user=None, agent_ids=None):
    qs = DutyShift.objects.filter(checked_out_at__isnull=True, day=timezone.localdate())
    if user is not None:
        qs = qs.filter(user=user)
    if agent_ids is not None:
        qs = qs.filter(agent_id__in=agent_ids)
    return qs


def checked_in_ids(agent_ids):
    """Of these delivery profiles, those checked in today."""
    return set(open_shifts(agent_ids=agent_ids).values_list("agent_id", flat=True))


def state(user):
    profiles = _profiles(user)
    shift = open_shifts(user=user).order_by("checked_in_at").first()
    today = DutyShift.objects.filter(user=user, day=timezone.localdate())
    minutes = 0
    now = timezone.now()
    for s in today.values("agent_id", "checked_in_at", "checked_out_at").order_by("agent_id"):
        minutes = max(minutes, int(((s["checked_out_at"] or now) - s["checked_in_at"]).total_seconds() // 60))
    return {
        "is_delivery_person": profiles.exists(),
        "checked_in": shift is not None,
        "since": shift.checked_in_at.isoformat() if shift else None,
        "minutes_today": minutes,
        "available": profiles.filter(is_available=True).exists(),
        "companies": sorted({p.entity.title for p in profiles.select_related("entity")}),
    }


def check_in(user, data):
    """CheckIn {latitude, longitude}: on duty for today; location required."""
    profiles = list(_profiles(user))
    if not profiles:
        raise DutyError("You aren't registered as a rider or driver")
    point = _point(data)
    if point is None:
        raise DutyError("Turn on location to check in: deliveries are offered by where you are")
    now, today = timezone.now(), timezone.localdate()
    with transaction.atomic():
        have = checked_in_ids([p.id for p in profiles])
        for p in profiles:
            if p.id not in have:
                DutyShift.objects.create(agent=p, user=user, day=today, checked_in_at=now, check_in_point=point, last_point=point, last_seen_at=now, pings=1)
        DeliveryAgent.objects.filter(id__in=[p.id for p in profiles]).update(is_available=True, last_point=point, last_seen_at=now)
    _sync_boda(user, point)
    return state(user)


def check_out(user, data):
    """CheckOut {latitude?, longitude?}: off duty; not while carrying a parcel."""
    profiles = list(_profiles(user))
    if not profiles:
        raise DutyError("You aren't registered as a rider or driver")
    carrying = ShipmentLeg.objects.filter(agent__user=user, status=LegStatus.PICKED_UP).exists()
    if carrying:
        raise DutyError("Deliver the parcel you're carrying (or hand it over) before checking out")
    point = _point(data)
    now = timezone.now()
    with transaction.atomic():
        open_shifts(user=user).update(checked_out_at=now, check_out_point=point)
        DeliveryAgent.objects.filter(id__in=[p.id for p in profiles]).update(is_available=False)
        # Offers they hadn't answered go to others.
        DeliveryOffer.objects.filter(agent__user=user, status=DeliveryOffer.Status.OFFERED).update(
            status=DeliveryOffer.Status.DECLINED, responded_at=now,
        )
    return state(user)


def ping(user, point):
    """The app shares where a checked-in person is (every couple of minutes)."""
    now = timezone.now()
    shifts = open_shifts(user=user)
    for s in shifts:
        s.last_point, s.last_seen_at, s.pings = point, now, s.pings + 1
        s.save(update_fields=["last_point", "last_seen_at", "pings"])
    _profiles(user).update(last_point=point, last_seen_at=now)
    _sync_boda(user, point)


def _sync_boda(user, point):
    try:
        from transport.utils.people_links import sync_location

        sync_location(user, point, from_delivery=True)  # a sacco's boda rider: the boda location follows
    except Exception as e:
        create_log("warning", f"Boda location sync for {user.pk}: {e}")


def close_day():
    """Celery: shifts from earlier days are closed (auto check-out); platform riders not checked in go off duty."""
    today = timezone.localdate()
    stale = DutyShift.objects.filter(checked_out_at__isnull=True, day__lt=today)
    closed = 0
    for s in stale.select_related("agent"):
        # Closed at the last time they were seen that day (else midnight of that day).
        midnight = timezone.make_aware(datetime.combine(s.day + timedelta(days=1), time.min))
        s.checked_out_at = min(s.last_seen_at or midnight, midnight)
        s.auto_closed = True
        s.save(update_fields=["checked_out_at", "auto_closed"])
        closed += 1
    platform = set(PlatformDeliveryProvider.objects.values_list("provider_id", flat=True))
    on = checked_in_ids(list(DeliveryAgent.objects.filter(entity_id__in=platform, is_available=True).values_list("id", flat=True)))
    DeliveryAgent.objects.filter(entity_id__in=platform, is_available=True).exclude(id__in=on).update(is_available=False)
    return closed


# ---------------------------------------------------------------- what WaziPOS sees

def live_riders(provider=None):
    """Everyone checked in now: where they were last seen, for which company, and whether out on a delivery."""
    from logistics.utils.deliveries import AGENT_FRESH_MINUTES, _busy_agent_ids

    qs = open_shifts().select_related("agent__entity", "agent__user")
    if provider is not None:
        qs = qs.filter(agent__entity=provider)
    shifts = list(qs[:2000])
    busy = _busy_agent_ids([s.agent_id for s in shifts])
    fresh = timezone.now() - timedelta(minutes=AGENT_FRESH_MINUTES)
    out = []
    for s in shifts:
        a, u = s.agent, s.agent.user
        point = s.last_point or a.last_point
        out.append({
            "agent": str(a.id), "name": " ".join(x for x in (u.first_name, u.last_name) if x) or str(u),
            "phone": a.phone or getattr(u, "phone", None), "company": a.entity.title, "company_id": str(a.entity_id),
            "mode": a.mode, "checked_in_at": s.checked_in_at.isoformat(),
            "latitude": point.y if point else None, "longitude": point.x if point else None,
            "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
            "live": bool(s.last_seen_at and s.last_seen_at >= fresh), "busy": a.id in busy,
            "verified": _is_real(u),
        })
    return out


# ---------------------------------------------------------------- ratings

def _is_real(user):
    from authentication.utils.iprs import is_verified

    return is_verified(user) and getattr(user, "phone_verified_at", None) is not None


def rate(row):
    """Rate one delivery company (PlatformDeliveryProvider row). Returns (rating, details)."""
    provider = row.provider
    now = timezone.now()
    since_active, since = now - timedelta(days=ACTIVE_DAYS), now - timedelta(days=RATING_DAYS)
    agents = list(DeliveryAgent.objects.filter(entity=provider, is_active=True).select_related("user"))
    real = [a for a in agents if _is_real(a.user)]
    worked = set(DutyShift.objects.filter(agent__in=real, checked_in_at__gte=since_active).values_list("agent_id", flat=True))
    active_real = [a for a in real if a.id in worked]
    duty_days = DutyShift.objects.filter(agent__in=active_real, checked_in_at__gte=since_active).values("agent_id", "day").distinct().count()
    legs = ShipmentLeg.objects.filter(provider=provider, completed_at__gte=since).exclude(kind=ShipmentLeg.Kind.TRANSIT)
    done = legs.filter(status__in=[LegStatus.DELIVERED, LegStatus.HANDED_OVER]).count()
    failed = legs.filter(status=LegStatus.FAILED).count()
    offers = DeliveryOffer.objects.filter(agent__entity=provider, created__gte=since).aggregate(
        accepted=Count("id", filter=Q(status=DeliveryOffer.Status.ACCEPTED)),
        answered=Count("id", filter=Q(status__in=[DeliveryOffer.Status.ACCEPTED, DeliveryOffer.Status.DECLINED, DeliveryOffer.Status.EXPIRED])),
    )
    presence = min(Decimal("1"), Decimal(len(active_real)) / FULL_PRESENCE_RIDERS)
    consistency = min(Decimal("1"), Decimal(duty_days) / Decimal(max(1, len(active_real)) * ACTIVE_DAYS)) if active_real else Decimal("0")
    reliability = Decimal(done) / Decimal(done + failed) if (done + failed) else NEUTRAL
    acceptance = Decimal(offers["accepted"]) / Decimal(offers["answered"]) if offers["answered"] else NEUTRAL
    if not active_real:
        score, note = Decimal("0"), "No active verified riders: riders must be ID- and phone-verified and check in"
    else:
        score = Decimal("5") * (Decimal("0.30") * presence + Decimal("0.15") * consistency + Decimal("0.35") * reliability + Decimal("0.20") * acceptance)
        note = ""
    score = score.quantize(Decimal("0.01"))
    details = {
        "riders": len(agents), "verified_riders": len(real), "active_verified_riders": len(active_real),
        "duty_days_14": duty_days, "delivered_30": done, "failed_30": failed,
        "offers_accepted_30": offers["accepted"], "offers_answered_30": offers["answered"],
        "presence": str(presence.quantize(Decimal("0.01"))), "consistency": str(consistency.quantize(Decimal("0.01"))),
        "reliability": str(reliability.quantize(Decimal("0.01"))), "acceptance": str(acceptance.quantize(Decimal("0.01"))),
        "note": note,
    }
    return score, details


def rate_all():
    """Celery (hourly): re-rate every delivery company, bodaboda saccos included."""
    n = 0
    for row in PlatformDeliveryProvider.objects.filter(kind=PlatformDeliveryProvider.Kind.DELIVERY_COMPANY).select_related("provider"):
        try:
            score, details = rate(row)
            PlatformDeliveryProvider.objects.filter(id=row.id).update(rating=score, rating_details=details, rated_at=timezone.now())
            n += 1
        except Exception as e:
            create_log("error", f"Rating delivery company {row.provider_id}: {e}")
    return n
