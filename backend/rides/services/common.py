# rides/services/common.py: errors, distances, limits and live messages shared by the ride services.

import math
import threading
from decimal import ROUND_UP, Decimal

from django.contrib.gis.geos import Point
from django.core.cache import cache
from django.db import close_old_connections, transaction

from rides.models import RideEvent
from utils.logging import create_log

ROAD_FACTOR = 1.3     # a road is longer than the straight line
TOWN_KMH = 24         # a boda in town, for estimates
CHANNEL = "rides"     # the phone's notification channel (loud), created by the app


class RideError(Exception):
    """Something the person can be told. `code` lets the app react to it."""

    def __init__(self, message, code=""):
        super().__init__(message)
        self.message = message
        self.code = code


def point_from(data, what="location"):
    try:
        lat, lng = float(data.get("latitude")), float(data.get("longitude"))
    except (TypeError, ValueError, AttributeError):
        raise RideError(f"Choose the {what} on the map")
    if not (math.isfinite(lat) and math.isfinite(lng)) or not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
        raise RideError(f"Choose the {what} on the map")
    return Point(lng, lat, srid=4326)


def metres(a, b):
    """Straight-line metres between two Points."""
    if not a or not b:
        return None
    lon1, lat1, lon2, lat2 = map(math.radians, [a.x, a.y, b.x, b.y])
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * math.asin(min(1, math.sqrt(h))) * 6371000


def road_km(a, b):
    return round((metres(a, b) or 0) * ROAD_FACTOR / 1000, 2)


def minutes_for(km):
    return max(1, math.ceil(float(km) / TOWN_KMH * 60))


def latlng(point):
    return {"latitude": point.y, "longitude": point.x} if point else None


def whole_shillings(value):
    return Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_UP)


def text(value, limit):
    return " ".join(str(value or "").split())[:limit]


def _nice(name):
    """Names are kept in capitals: JUMA is shown as Juma."""
    name = " ".join(str(name or "").split())
    return "" if name == "None" else name.title() if name.isupper() else name


def name_of(user):
    return " ".join(x for x in (_nice(getattr(user, "first_name", "")), _nice(getattr(user, "last_name", ""))) if x) or "WaziPOS user"


def first_of(user):
    return _nice(getattr(user, "first_name", "")) or "WaziPOS user"


def limited(user, what, most, seconds):
    """True once this person has done `what` more than `most` times in `seconds`."""
    key = f"rides:limit:{what}:{user.pk}"
    cache.add(key, 0, seconds)
    try:
        return cache.incr(key) > most
    except ValueError:  # expired between the two calls
        cache.set(key, 1, seconds)
        return False


def log(ride, kind, by=None, note=""):
    return RideEvent.objects.create(ride=ride, kind=kind, by=by, note=str(note)[:300])


# ---------------------------------------------------------------- telling people

def user_group(user_id):
    return f"rides_user_{user_id}"


ADMIN_GROUP = "rides_admin"


def _send(groups, payload):
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        layer = get_channel_layer()
        if layer is None:
            return
        for g in groups:
            async_to_sync(layer.group_send)(g, {"type": "ride.message", "payload": payload})
    except Exception as e:  # noqa: BLE001 - the app also asks every few seconds
        create_log("warning", f"Ride live message: {e}")


def changed(ride, *extra_users):
    """Everyone following this ride reads it again (after commit)."""
    users = {ride.passenger_id, *(u for u in extra_users if u)}
    if ride.rider_id:
        users.add(ride.rider.user_id)
    groups = [user_group(u) for u in users] + [ADMIN_GROUP]
    transaction.on_commit(lambda: _send(groups, {"event": "changed", "ride": str(ride.id)}))


def tell_user(user_id, payload):
    transaction.on_commit(lambda: _send([user_group(user_id)], payload))


def tell_admins(payload):
    transaction.on_commit(lambda: _send([ADMIN_GROUP], payload))


def _push(token, title, body, data, ttl):
    import requests

    from core.utils import EXPO_PUSH_URL, PUSH_TIMEOUT_SECONDS

    requests.post(EXPO_PUSH_URL, timeout=PUSH_TIMEOUT_SECONDS, json={
        "to": token, "title": title, "body": body, "data": data, "priority": "high",
        "sound": "default", "channelId": CHANNEL, "ttl": ttl,
    })


def notice(user, title, body, screen="/hailBoda", ttl=300):
    """
    A loud notification on the person's phone, after commit and off the request. source "live":
    shown with the app in front too (hooks/usePushRegistration.ts hides the others there).
    """
    token = getattr(user, "notification_token", None)
    if not token or token == "None":
        return

    def run():
        try:
            _push(token, title, body, {"type": "boda_ride", "screen": screen, "source": "live"}, ttl)
        except Exception as e:  # noqa: BLE001
            create_log("warning", f"Ride notification: {e}")
        finally:
            close_old_connections()

    transaction.on_commit(lambda: threading.Thread(target=run, daemon=True).start())
