# rides/services/riders.py: who may take rides, going online, and where they are.
#
# A rider for rides is an active BODABODA of a registered sacco, riding a Bodaboda registered to
# them there, with their ID (or passport: services/passports.py) checked, phone confirmed and own wallet open, whose licence, insurance
# and photo a WaziPOS admin has approved. Checked again every time they go online or are asked.

import datetime

from django.db import transaction
from django.utils import timezone

from core.demo import is_demo_entity
from rides.models import Ride, RideOffer, RidePoint, Rider, RideSettings
from rides.services.common import (
    RideError, changed, latlng, log, metres, minutes_for, notice, point_from, road_km, tell_admins, text, user_group, _send,
)
from utils.logging import create_log

MAX_FILE = 8 * 1024 * 1024
NEAR_PICKUP_M = 350
NEAR_END_M = 250
OFFLINE_AFTER_MINUTES = 15     # no position for this long: taken offline
MAX_JUMP_KMH = 160             # a faster "move" is a bad GPS fix


def sacco_place(user):
    """(SaccoPersonnel, Vehicles) of an active boda rider with their own registered boda, else (row | None, None)."""
    from transport.models import SaccoPersonnel, Vehicles

    person = None
    for p in SaccoPersonnel.objects.filter(user=user, personnel_type="BODABODA", is_active="true").select_related("entity").order_by("-created"):
        person = person or p
        v = Vehicles.objects.filter(driver=p, vehicle_type="Bodaboda").select_related("entity").first()
        if v:
            return p, v
    return person, None


def wallet_for(user, vehicle):
    """The rider's own open wallet that this boda's fares go to, or None. Never another account."""
    from transport.utils.fares import fare_destination

    if vehicle is None:
        return None
    try:
        _number, row = fare_destination(vehicle)
    except Exception as e:  # noqa: BLE001 - no wallet and no fallback account
        create_log("warning", f"Ride wallet lookup: {type(e).__name__}")
        return None
    if row is None or getattr(row, "kind", None) != "PERSONAL" or row.holder_id != user.pk or not row.account_number:
        return None
    return row


def paper_problems(rider):
    today, out = timezone.localdate(), []
    if not rider or not (rider.licence_number and rider.licence_photo and rider.licence_expiry):
        out.append(("LICENCE", "Add your riding licence, its number and expiry date"))
    elif rider.licence_expiry < today:
        out.append(("LICENCE", "Your riding licence has expired"))
    if not rider or not (rider.insurance_photo and rider.insurance_expiry):
        out.append(("INSURANCE", "Add your insurance certificate and its expiry date"))
    elif rider.insurance_expiry < today:
        out.append(("INSURANCE", "Your insurance has expired"))
    if not rider or not rider.photo:
        out.append(("PHOTO", "Add a clear photo of your face: passengers see it"))
    return out


def problems(user, rider=None):
    """[(code, text)] of what still stops this person from taking rides, approval aside."""
    from authentication.utils.iprs import is_verified
    from rides.services import passports

    person, vehicle = sacco_place(user)
    out = []
    if person is None:
        out.append(("SACCO", "Your bodaboda sacco has to add you as a rider on WaziPOS first"))
    elif vehicle is None:
        out.append(("BODA", "Your sacco has to register your boda under your name first"))
    # A passport can't be looked up in the national register: its own check (services/passports.py).
    national = is_verified(user) and getattr(user, "identifier_type", None) != "Passport"
    if not national and not passports.is_checked(user, rider):
        if passports.registration(user) is not None:
            out.append(("PASSPORT", passports.WAITING))
        else:
            out.append(("ID", "Your national ID isn't checked yet"))
    if getattr(user, "phone_verified_at", None) is None:
        out.append(("PHONE", "Your phone number isn't confirmed yet"))
    if vehicle is not None and wallet_for(user, vehicle) is None:
        out.append(("WALLET", "Open your WaziPOS wallet: your fares are paid into it"))
    return out + paper_problems(rider)


def rider_of(user):
    return Rider.objects.filter(user=user).first()


def can_be_rider(user):
    return sacco_place(user)[0] is not None


# ---------------------------------------------------------------- papers

def _file(files, key):
    f = files.get(key)
    if f is None:
        return None
    if f.size > MAX_FILE:
        raise RideError("Each photo can be up to 8 MB")
    try:
        from PIL import Image

        kind = Image.open(f).format
        f.seek(0)
    except Exception:  # noqa: BLE001
        kind = None
    if kind not in ("JPEG", "PNG", "WEBP"):
        raise RideError("Use a JPG, PNG or WebP photo")
    f.name = f"photo.{ {'JPEG': 'jpg', 'PNG': 'png', 'WEBP': 'webp'}[kind] }"
    return f


def _date(value, what):
    try:
        d = datetime.date.fromisoformat(str(value or "")[:10])
    except ValueError:
        raise RideError(f"Enter the {what} expiry date")
    if d < timezone.localdate():
        raise RideError(f"That {what} has already expired")
    return d


def save_papers(user, data, files):
    """SavePapers (multipart): any of licence_number, licence_expiry, insurance_number, insurance_expiry and the three photos."""
    if not can_be_rider(user):
        raise RideError("Your bodaboda sacco has to add you as a rider on WaziPOS first")
    rider, _ = Rider.objects.get_or_create(user=user)
    if rider.status == Rider.Status.SUSPENDED:
        raise RideError("You are suspended from rides. Talk to WaziPOS first.")
    new = {}
    for key in ("licence_photo", "insurance_photo", "photo"):
        f = _file(files, key)
        if f is not None:
            new[key] = f
    if data.get("licence_number"):
        new["licence_number"] = text(data["licence_number"], 60)
    if data.get("insurance_number"):
        new["insurance_number"] = text(data["insurance_number"], 60)
    if data.get("licence_expiry"):
        new["licence_expiry"] = _date(data["licence_expiry"], "licence")
    if data.get("insurance_expiry"):
        new["insurance_expiry"] = _date(data["insurance_expiry"], "insurance")
    if not any(getattr(rider, k) != v for k, v in new.items()):
        raise RideError("Nothing to save")
    if rider.online:
        raise RideError("Go offline before you change your papers")
    old = [getattr(rider, k).name for k in new if k in ("licence_photo", "insurance_photo", "photo") and getattr(rider, k)]
    for k, v in new.items():
        setattr(rider, k, v)
    # New papers are looked at again by an admin before the next ride.
    rider.status = Rider.Status.DRAFT if paper_problems(rider) else Rider.Status.PENDING
    rider.status_reason = ""
    with transaction.atomic():
        rider.save()
        transaction.on_commit(lambda: [Rider._meta.get_field("photo").storage.delete(n) for n in old])
        if rider.status == Rider.Status.PENDING:
            tell_admins({"event": "rider", "rider": str(rider.id)})
    return rider


# ---------------------------------------------------------------- online

def go_online(user, data):
    """GoOnline {latitude, longitude, work: RIDES | DELIVERIES | BOTH}"""
    rider = rider_of(user)
    work = str(data.get("work") or "RIDES").upper()
    if work not in ("RIDES", "DELIVERIES", "BOTH"):
        raise RideError("Choose rides, deliveries or both")
    point = point_from(data, "location")
    if work != "DELIVERIES":
        stop = problems(user, rider)
        if stop:
            raise RideError(stop[0][1], stop[0][0])
        if rider.status != Rider.Status.APPROVED:
            raise RideError(
                f"You are suspended from rides: {rider.status_reason or 'talk to WaziPOS'}" if rider.status == Rider.Status.SUSPENDED
                else "WaziPOS is still checking your papers. We'll tell you when you're approved.", rider.status)
        from rides.services.access import hailing_open

        if not hailing_open(user):
            raise RideError("Boda rides haven't started yet. We'll tell you when they do.", "OFF")
        if not rider.rides.filter(status__in=Ride.WITH_RIDER).exists():
            from rides.services import tokens

            vehicle = sacco_place(user)[1]
            tokens.start_work(user, vehicle, side_of(vehicle))
    elif rider is None:
        if not can_be_rider(user):
            raise RideError("Your bodaboda sacco has to add you as a rider on WaziPOS first")
        rider = Rider.objects.create(user=user)
    deliveries = work != "RIDES"
    if deliveries:
        from logistics.utils import duty

        try:
            duty.check_in(user, data)
        except duty.DutyError as e:
            raise RideError(str(e))
    now = timezone.now()
    Rider.objects.filter(pk=rider.pk).update(
        online=True, online_since=now, takes_rides=work != "DELIVERIES", takes_deliveries=deliveries,
        last_point=point, last_seen_at=now, last_heading=None,
    )
    if not deliveries:
        _stop_deliveries(user)
    tell_admins({"event": "rider", "rider": str(rider.id)})
    return Rider.objects.get(pk=rider.pk)


def _stop_deliveries(user):
    """Rides only: no longer offered deliveries (a parcel already in hand stays theirs)."""
    from logistics.utils import duty

    try:
        if duty.open_shifts(user=user).exists():
            duty.check_out(user, {})
    except duty.DutyError:
        pass


def go_offline(user, forced=False):
    rider = rider_of(user)
    if rider is None:
        raise RideError("You aren't online")
    if not forced and Ride.objects.filter(rider=rider, status__in=Ride.WITH_RIDER).exists():
        raise RideError("Finish your ride before you go offline")
    if rider.takes_deliveries:
        from logistics.utils import duty

        try:
            duty.check_out(user, {})
        except duty.DutyError as e:
            if not forced:
                raise RideError(str(e))
    waiting = list(RideOffer.objects.filter(rider=rider, status=RideOffer.Status.OFFERED))
    Rider.objects.filter(pk=rider.pk).update(online=False, online_since=None, last_point=None, last_heading=None)
    if waiting:
        from rides.services import matching

        for offer in waiting:
            matching.close_offer(offer, RideOffer.Status.DECLINED)
    tell_admins({"event": "rider", "rider": str(rider.id)})
    return Rider.objects.get(pk=rider.pk)


def sweep_silent():
    """Riders whose phone stopped telling us where they are are taken offline."""
    since = timezone.now() - timezone.timedelta(minutes=OFFLINE_AFTER_MINUTES)
    n = 0
    for rider in Rider.objects.filter(online=True, last_seen_at__lt=since).select_related("user")[:200]:
        if rider.rides.filter(status__in=Ride.WITH_RIDER).exists():
            continue
        try:
            go_offline(rider.user, forced=True)
            notice(rider.user, "You're offline", "We lost your location, so you won't get rides. Open WaziPOS to go online again.", "/rideDesk", 3600)
            n += 1
        except Exception as e:  # noqa: BLE001
            create_log("warning", f"Taking a silent rider offline: {e}")
    return n


# ---------------------------------------------------------------- where they are

def save_position(user, data):
    """
    Position {points: [{latitude, longitude, heading?, at?}]} or one point: from the app every few
    seconds on a ride, every 15 or so while waiting. Kept as a route only during a ride.
    """
    rider = rider_of(user)
    if rider is None or not rider.online:
        return {"online": False}
    raw = data.get("points") if isinstance(data.get("points"), list) else [data]
    now, points = timezone.now(), []
    for p in raw[-60:]:
        try:
            point = point_from(p)
        except RideError:
            continue
        points.append((_when(p.get("at"), now), point, _number(p.get("heading"))))
    if not points:
        return {"online": True}
    points.sort(key=lambda x: x[0])
    at, last, heading = points[-1]
    if rider.last_seen_at and rider.last_point and at > rider.last_seen_at:
        hours = max((at - rider.last_seen_at).total_seconds(), 1) / 3600
        if metres(rider.last_point, last) / 1000 / hours > MAX_JUMP_KMH and metres(rider.last_point, last) > 500 and (now - rider.last_seen_at).total_seconds() < 60:
            return {"online": True}
    Rider.objects.filter(pk=rider.pk).update(last_point=last, last_heading=heading, last_seen_at=now)
    rider.last_point, rider.last_heading, rider.last_seen_at = last, heading, now
    if rider.takes_deliveries:
        from logistics.utils import duty

        duty.ping(user, last)
    ride = Ride.objects.filter(rider=rider, status__in=Ride.WITH_RIDER).first()
    if ride is not None:
        _follow(ride, rider, points)
    return {"online": True, "ride": str(ride.id) if ride else None}


def _when(value, now):
    try:
        at = datetime.datetime.fromtimestamp(float(value) / 1000, tz=datetime.timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return now
    return at if now - datetime.timedelta(minutes=30) < at <= now else now


def _number(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    return v % 360 if v >= 0 else None


def _follow(ride, rider, points):
    """The route so far, the "almost there" notices, and the live position for the passenger."""
    on_trip = ride.status == Ride.Status.ONGOING
    prev = ride.points.filter(on_trip=on_trip).order_by("-at", "-id").first()
    add, moved = [], 0.0
    last_at, last = (prev.at, prev.point) if prev else (None, ride.pickup if on_trip else None)
    for at, point, _h in points:
        step = metres(last, point) if last else None
        if last_at and (at <= last_at or (step is not None and step < 12 and (at - last_at).total_seconds() < 60)):
            continue
        add.append(RidePoint(ride=ride, point=point, at=at, on_trip=on_trip))
        moved += (step or 0) / 1000
        last_at, last = at, point
    if add:
        RidePoint.objects.bulk_create(add)
        if on_trip and moved:
            from django.db.models import F

            Ride.objects.filter(pk=ride.pk).update(travelled_km=F("travelled_km") + round(moved, 2))
    target = ride.destination if on_trip else ride.pickup
    left = metres(rider.last_point, target)
    if ride.status == Ride.Status.ACCEPTED and left < NEAR_PICKUP_M:
        _tell_once(ride, "near_pickup", "Your rider is almost there", f"{ride.plate}. Meet them at {ride.pickup_name}.")
    elif on_trip and left < NEAR_END_M:
        _tell_once(ride, "near_end", "You're almost there", f"Arriving at {ride.destination_name}. Fare KES {ride.fare:,.0f}.")
    payload = {"event": "position", "ride": str(ride.id), **progress(ride, rider)}
    from rides.services.common import ADMIN_GROUP

    _send([user_group(ride.passenger_id), ADMIN_GROUP], payload)


def _tell_once(ride, key, title, body):
    with transaction.atomic():
        row = Ride.objects.select_for_update().get(pk=ride.pk)
        if row.told.get(key):
            return
        row.told = {**row.told, key: True}
        row.save(update_fields=["told", "updated"])
        log(row, key.upper())
        notice(row.passenger, title, body)
        changed(row)


def progress(ride, rider):
    """Where the rider is and how long is left (an estimate from the distance, not another Google call)."""
    if rider is None or rider.last_point is None or ride.status not in Ride.WITH_RIDER:
        return {"position": None}
    target = ride.destination if ride.status == Ride.Status.ONGOING else ride.pickup
    km = road_km(rider.last_point, target)
    return {
        "position": {**latlng(rider.last_point), "heading": rider.last_heading},
        "seen_seconds": int((timezone.now() - rider.last_seen_at).total_seconds()) if rider.last_seen_at else None,
        "km_left": km, "minutes_left": 0 if ride.status == Ride.Status.ARRIVED else minutes_for(km),
    }


def side_of(vehicle):
    return is_demo_entity(getattr(vehicle, "entity", None))


def nearby(user, data):
    """Bikes around a pickup before a ride: rounded to about 100 m, no names, no ids."""
    from core.demo import viewer_is_demo

    here = point_from(data, "pickup")
    s = RideSettings.load()
    from rides.services.matching import free_riders

    found = free_riders(here, float(s.max_search_km), viewer_is_demo(user), s, exclude_user=user, limit=12)
    return {
        "bikes": [{"latitude": round(r.last_point.y, 3), "longitude": round(r.last_point.x, 3)} for r, _km in found],
        "minutes": minutes_for(found[0][1]) if found else None,
    }

