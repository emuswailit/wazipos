# rides/services/maps.py: road distance and place search, asked of Google from the server only.
#
# The key is GOOGLE_MAPS_SERVER_KEY in backend/.env: a key of its own, limited to this server's
# address and to the Routes API and Places API (New). Without it everything still works: distances
# are estimated from the straight line, and places are picked on the map instead of searched.
#
# Kept to the cheapest tiers on purpose: DRIVE without traffic (the two-wheeler mode costs far
# more), and only location + address for a place. Nothing about the person is sent.

import hashlib

import requests
from decouple import config
from django.core.cache import cache

from rides.services.common import RideError, limited, minutes_for, road_km, text
from utils.logging import create_log

TIMEOUT = 6
ROUTE_CACHE_SECONDS = 15 * 60


def server_key():
    return str(config("GOOGLE_MAPS_SERVER_KEY", default="") or "").strip()


def route(origin, destination):
    """{"km", "minutes", "polyline", "is_estimate"} from one Point to another."""
    found = _google_route(origin, destination) if server_key() else None
    if found:
        return found
    km = road_km(origin, destination)
    return {"km": km, "minutes": minutes_for(km), "polyline": "", "is_estimate": True}


def _google_route(a, b):
    # About 10 m: the same trip asked twice is one Google call.
    raw = ",".join(f"{v:.4f}" for v in (a.y, a.x, b.y, b.x))
    key = "rides:route:" + hashlib.sha1(raw.encode()).hexdigest()
    kept = cache.get(key)
    if kept:
        return kept

    def place(p):
        return {"location": {"latLng": {"latitude": p.y, "longitude": p.x}}}

    try:
        res = requests.post(
            "https://routes.googleapis.com/directions/v2:computeRoutes", timeout=TIMEOUT,
            headers={"X-Goog-Api-Key": server_key(),
                     "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline"},
            json={"origin": place(a), "destination": place(b), "travelMode": "DRIVE",
                  "routingPreference": "TRAFFIC_UNAWARE", "regionCode": "KE", "units": "METRIC"},
        )
        body = res.json()
        if res.status_code != 200 or not body.get("routes"):
            create_log("warning", f"Ride route: HTTP {res.status_code} {str(body.get('error', {}).get('status', 'no route'))}")
            return None
        r = body["routes"][0]
        out = {
            "km": round(int(r.get("distanceMeters") or 0) / 1000, 2),
            "minutes": max(1, round(float(str(r.get("duration") or "0s").rstrip("s")) / 60)),
            "polyline": (r.get("polyline") or {}).get("encodedPolyline") or "",
            "is_estimate": False,
        }
    except Exception as e:  # noqa: BLE001 - a map outage never stops rides
        create_log("warning", f"Ride route: {type(e).__name__}")
        return None
    if out["km"] <= 0:
        return None
    cache.set(key, out, ROUTE_CACHE_SECONDS)
    return out


def search_places(user, data):
    """PlaceSearch {q, session, latitude?, longitude?} -> suggestions near the person, in Kenya."""
    q = text(data.get("q"), 120)
    if not server_key():
        return {"available": False, "places": []}
    if len(q) < 3:
        return {"available": True, "places": []}
    if limited(user, "places", 400, 3600):
        raise RideError("Too many searches. Pick the place on the map instead.")
    body = {"input": q, "includedRegionCodes": ["ke"], "sessionToken": _session(data)}
    try:
        lat, lng = float(data.get("latitude")), float(data.get("longitude"))
        body["locationBias"] = {"circle": {"center": {"latitude": round(lat, 2), "longitude": round(lng, 2)}, "radius": 30000.0}}
    except (TypeError, ValueError):
        pass
    try:
        res = requests.post("https://places.googleapis.com/v1/places:autocomplete", timeout=TIMEOUT,
                            headers={"X-Goog-Api-Key": server_key()}, json=body)
        found = res.json() if res.status_code == 200 else {}
        if res.status_code != 200:
            create_log("warning", f"Ride place search: HTTP {res.status_code}")
            return {"available": False, "places": []}
    except Exception as e:  # noqa: BLE001
        create_log("warning", f"Ride place search: {type(e).__name__}")
        return {"available": False, "places": []}
    places = []
    for s in found.get("suggestions") or []:
        p = s.get("placePrediction") or {}
        fmt = p.get("structuredFormat") or {}
        if p.get("placeId"):
            places.append({
                "id": p["placeId"],
                "title": (fmt.get("mainText") or {}).get("text") or (p.get("text") or {}).get("text") or "",
                "subtitle": (fmt.get("secondaryText") or {}).get("text") or "",
            })
    return {"available": True, "places": places[:6]}


def place_point(user, data):
    """PlacePoint {place, session} -> where a chosen suggestion is."""
    place = str(data.get("place") or "")
    if not server_key() or not place.replace("-", "").replace("_", "").isalnum() or len(place) > 300:
        raise RideError("Pick the place on the map")
    if limited(user, "place", 120, 3600):
        raise RideError("Too many searches. Pick the place on the map instead.")
    try:
        res = requests.get(f"https://places.googleapis.com/v1/places/{place}", timeout=TIMEOUT,
                           params={"sessionToken": _session(data)},
                           headers={"X-Goog-Api-Key": server_key(), "X-Goog-FieldMask": "location,formattedAddress"})
        loc = res.json().get("location") if res.status_code == 200 else None
    except Exception:  # noqa: BLE001
        loc = None
    if not loc:
        raise RideError("We couldn't find that place. Pick it on the map.")
    return {"latitude": loc["latitude"], "longitude": loc["longitude"]}


def _session(data):
    return "".join(c for c in str(data.get("session") or "") if c.isalnum() or c in "-_")[:36] or "none"
