# rides/services/fares.py: the fare, worked out here and shown before the request.
#
# A quote is signed, so the fare the passenger saw is the fare they are charged, and the app
# can't change it. It holds for 10 minutes. The fare changes only if the destination does.

from decimal import Decimal

from django.core import signing

from rides.models import RideSettings, ServiceArea
from rides.services import maps
from rides.services.common import RideError, latlng, limited, metres, point_from, text, whole_shillings

SALT = "wazipos-ride-quote"
QUOTE_SECONDS = 10 * 60
MIN_TRIP_M = 100


def price(km, rates):
    fare = Decimal(str(rates["base"])) + Decimal(str(km)) * Decimal(str(rates["per_km"]))
    return whole_shillings(max(fare, Decimal(str(rates["minimum"]))))


def rates_of(s):
    return {"base": str(s.base_fare), "per_km": str(s.per_km), "minimum": str(s.minimum_fare)}


def in_service_area(point):
    areas = list(ServiceArea.objects.filter(is_active=True))
    return not areas or any(metres(point, a.centre) <= float(a.radius_km) * 1000 for a in areas)


def _named(data, key):
    place = data.get(key) or {}
    return point_from(place, "pickup" if key == "pickup" else "destination"), text(place.get("name"), 200) or "Pinned place"


def quote(user, data):
    """Quote {pickup: {latitude, longitude, name}, destination: {...}} -> the fare and a signed quote."""
    if limited(user, "quote", 80, 3600):
        raise RideError("Too many fare checks. Wait a few minutes and try again.")
    s = RideSettings.load()
    a, a_name = _named(data, "pickup")
    b, b_name = _named(data, "destination")
    if not in_service_area(a):
        raise RideError("Boda rides aren't available at that pickup yet", "OUT_OF_AREA")
    if metres(a, b) < MIN_TRIP_M:
        raise RideError("The destination is too close to the pickup")
    r = maps.route(a, b)
    if r["km"] > s.max_trip_km:
        raise RideError(f"That trip is about {r['km']:.0f} km. Boda rides go up to {s.max_trip_km} km.")
    rates = rates_of(s)
    fare = price(r["km"], rates)
    body = {
        "u": str(user.pk), "a": [a.y, a.x], "an": a_name, "b": [b.y, b.x], "bn": b_name,
        "km": r["km"], "min": r["minutes"], "est": r["is_estimate"], "fare": str(fare), "rates": rates, "line": r["polyline"],
    }
    return {
        "quote": signing.dumps(body, salt=SALT, compress=True), "fare": str(fare), "km": r["km"], "minutes": r["minutes"],
        "is_estimate": r["is_estimate"], "route": r["polyline"], "rates": rates, "valid_seconds": QUOTE_SECONDS,
        "pickup": {**latlng(a), "name": a_name}, "destination": {**latlng(b), "name": b_name},
    }


def read_quote(user, token, salt=SALT):
    try:
        body = signing.loads(str(token or ""), salt=salt, max_age=QUOTE_SECONDS)
    except signing.SignatureExpired:
        raise RideError("That fare is more than 10 minutes old. Check it again.", "QUOTE_EXPIRED")
    except signing.BadSignature:
        raise RideError("Check the fare first", "QUOTE_EXPIRED")
    if body.get("u") != str(user.pk):
        raise RideError("Check the fare first", "QUOTE_EXPIRED")
    return body


# ---------------------------------------------------------------- a new destination on the way

CHANGE_SALT = "wazipos-ride-change"


def quote_change(user, ride, data):
    """The fare to a new destination: what was ridden so far plus the road from here, at the ride's own rates."""
    if limited(user, "quote", 80, 3600):
        raise RideError("Too many fare checks. Wait a few minutes and try again.")
    s = RideSettings.load()
    b, b_name = _named(data, "destination")
    here, done = ride.pickup, 0.0
    if ride.status == ride.Status.ONGOING and ride.rider_id and ride.rider.last_point:
        here = ride.rider.last_point
        done = max(float(ride.travelled_km), (metres(ride.pickup, here) or 0) / 1000)
    r = maps.route(here, b)
    km = round(done + r["km"], 2)
    if km > s.max_trip_km:
        raise RideError(f"That trip is about {km:.0f} km. Boda rides go up to {s.max_trip_km} km.")
    fare = price(km, ride.rates)
    body = {"u": str(user.pk), "ride": str(ride.pk), "b": [b.y, b.x], "bn": b_name, "km": km, "min": r["minutes"],
            "est": r["is_estimate"], "fare": str(fare), "line": r["polyline"]}
    return {"quote": signing.dumps(body, salt=CHANGE_SALT, compress=True), "fare": str(fare), "old_fare": str(ride.fare),
            "km": km, "minutes": r["minutes"], "is_estimate": r["is_estimate"], "destination": {**latlng(b), "name": b_name}}
