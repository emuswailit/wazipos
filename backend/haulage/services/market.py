# haulage/services/market.py: what requests, quotes and jobs share: vehicle sizes, the guide price,
# who fits a job, hiding phone numbers before the pick, the timeline and phone notices.

import math
import re

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulEvent, HaulOwner, HaulReport, HaulRequest, HaulSettings, HaulVehicle, Status
from haulage.services.common import HaulError
from rides.services.common import metres, notice, road_km, text
from transport.utils.goods_vehicles import GOODS_TYPES

CUSTOMER_SCREEN, OWNER_SCREEN, ADMIN_SCREEN = "/hireLorry", "/haulage", "/haulageAdmin"
FAR = 100          # km: beyond this a guide's extra km cost two thirds
NEAR_PICKUP = 5    # km an owner drives to the pickup before the guide counts them
CLOSED_VAN = ("SAND", "STONES")   # never carried in a van


def open_to(user):
    """The admin's switch. While it is off, WaziPOS admins can post requests to try it."""
    from core.access import is_platform_admin

    return HaulSettings.load().enabled or is_platform_admin(user)


# ---------------------------------------------------------------- sizes and the guide price

def size_row(settings, key):
    return next((s for s in settings.sizes if s["key"] == key), None)


def size_of(settings, tonnes):
    """The size a vehicle is: the first one its load fits in."""
    t = float(tonnes or 0)
    return next((s for s in settings.sizes if t <= float(s["up_to"])), settings.sizes[-1])


def rank(settings, key):
    return next((i for i, s in enumerate(settings.sizes) if s["key"] == key), 0)


def fits(settings, vehicle, request):
    """Big enough, and the right kind for the load."""
    if vehicle.vehicle_type == "Van" and request.kind in CLOSED_VAN:
        return False
    return vehicle.tonnage is not None and rank(settings, size_of(settings, vehicle.tonnage)["key"]) >= rank(settings, request.size)


def guide_price(settings, size, km, trips=1, helpers=0, floors=0, to_pickup=0):
    """
    Transport for each trip + the drive to the pickup beyond the first km + helpers + floors, in whole
    shillings to the nearest 10. None without a distance. It helps the customer judge; it limits nobody.
    """
    row = size_row(settings, size)
    if row is None or km is None:
        return None
    km, per = float(km), float(row["per_km"])
    trip = max(float(row["minimum"]), float(row["base"]) + min(km, FAR) * per + max(0, km - FAR) * per * 2 / 3)
    total = trip * trips + max(0, float(to_pickup) - NEAR_PICKUP) * float(row["to_pickup"]) + helpers * settings.helper + floors * settings.floor
    return int(math.floor(total / 10 + 0.5) * 10)


# ---------------------------------------------------------------- phone numbers stay hidden until the pick

HIDDEN = "[hidden]"
_CONTACTS = (
    re.compile(r"\S+@\S+\.\S+"),
    re.compile(r"(?:https?://|www\.|wa\.me/|t\.me/)\S+", re.I),
    re.compile(r"\b[\w-]+\.(?:com|co\.ke|ke|org|net|me|info|app)\b(?:/\S*)?", re.I),
    # Nine digits or more, however they are spaced: 0712 345 678, +254-712-345-678.
    re.compile(r"\+?\d(?:[\s().-]{0,2}\d){8,}"),
)


def hide_contacts(value, limit):
    out = text(value, limit)
    for pattern in _CONTACTS:
        out = pattern.sub(HIDDEN, out)
    return out[:limit]


# ---------------------------------------------------------------- who is where

def meet_point(request):
    """Where the owner is needed first: the pickup, else the destination (sand and stones)."""
    return request.origin or request.destination


def base_of(owner):
    """Where they are when on duty, else where they park."""
    return (owner.last_point if owner.on_duty else None) or owner.point or owner.last_point


def km_between(a, b):
    return road_km(a, b) if a and b else None


def busy(owner):
    """On a job, or promised to one that starts now."""
    from django.db.models import Q

    return owner.jobs.filter(Q(status__in=HaulRequest.MOVING) | Q(status=HaulRequest.Status.CONFIRMED, move_date=None)).exists()


def workable(owner):
    return owner is not None and owner.status == Status.APPROVED and not owner.blocked


def vehicles_for(owner, request, settings):
    """The owner's approved vehicles on the road that can do it, the smallest first."""
    rows = HaulVehicle.objects.filter(owner=owner, status=Status.APPROVED, vehicle__is_active="true", vehicle__vehicle_type__in=GOODS_TYPES).select_related("vehicle__entity")
    from core.demo import is_demo_entity

    rows = [v for v in rows if fits(settings, v.vehicle, request) and is_demo_entity(v.vehicle.entity) == request.is_demo]
    if request.move_date is None and owner.duty_vehicle_id:  # now: only the one they came to work with
        rows = [v for v in rows if v.pk == owner.duty_vehicle_id]
    return sorted(rows, key=lambda v: v.vehicle.tonnage)


def owners_near(request, settings, limit=40):
    """[(owner, km)]: checked in near it for a job now; approved in the area for a later day."""
    from django.db.models import Q

    here, now = meet_point(request), request.move_date is None
    reach = settings.search_km if now else settings.later_km
    degrees = reach / 90  # a box a little wider than needed; the exact distance decides below
    rows = HaulOwner.objects.filter(status=Status.APPROVED, blocked=False).exclude(user=request.customer).exclude(quotes__in=request.quotes.filter(status="DROPPED")).select_related("user")
    if now:
        rows = rows.filter(on_duty=True, last_point__dwithin=(here, degrees))
    else:
        rows = rows.filter(Q(point__dwithin=(here, degrees)) | Q(last_point__dwithin=(here, degrees)))
    out = []
    for owner in rows[:400]:
        m = metres(base_of(owner), here)
        if m is None or m > reach * 1000 or (now and busy(owner)) or not vehicles_for(owner, request, settings):
            continue
        out.append((owner, round(km_between(base_of(owner), here), 1)))  # what both sides are shown: about the distance by road
    return sorted(out, key=lambda x: x[1])[:limit]


# ---------------------------------------------------------------- the timeline and telling people

def log(request, kind, by=None, note=""):
    return HaulEvent.objects.create(request=request, kind=kind, by=by, note=str(note)[:300])


def tell_customer(request, title, body, ttl=3600):
    notice(request.customer, title, body, f"{CUSTOMER_SCREEN}?request={request.pk}", ttl)


def tell_owner(owner, title, body, ttl=3600, request=None):
    notice(owner.user, title, body, f"{OWNER_SCREEN}?request={request.pk}" if request else OWNER_SCREEN, ttl)


def sms(user, message):
    """Only for what they can't miss: a quote picked, a job cancelled."""
    from core.notify import deliver_to_users, later

    transaction.on_commit(lambda: later(lambda: deliver_to_users([user], "WaziPOS", [message], sms=True, sms_text=f"WaziPOS: {message}")))


def open_report(request, kind, details, by=None):
    row = HaulReport.objects.create(request=request, raised_by=by, kind=kind, details=details[:2000])
    log(request, "REPORTED", by=by, note=row.get_kind_display())
    return row


def locked(pk, **where):
    """A request, locked. Raises when it isn't there or isn't theirs."""
    from haulage.services.vehicles import as_id

    row = HaulRequest.objects.select_for_update(of=("self",)).select_related("customer", "owner__user", "vehicle__vehicle").filter(pk=as_id(pk), **where).first()
    if row is None:
        raise HaulError("That request was not found", code="GONE")
    return row


def number(value, low, high, message):
    try:
        n = int(str(value).replace(",", "").strip())
    except ValueError:
        raise HaulError(message)
    if not low <= n <= high:
        raise HaulError(message)
    return n


def today():
    return timezone.localdate()

