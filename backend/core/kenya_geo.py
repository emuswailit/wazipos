# core/kenya_geo.py — rough distances between offices, for APPROXIMATE prices only.
#
# Long-haul couriers and bus companies price every pair of their offices (carriage /
# passenger fares). To give demos and new operators a starting point, prices can be
# filled in from distance: an office's own map pin, or else its county's headquarters
# (the table below, approximate). Road distance ≈ straight line × ROAD_FACTOR.
# Never used for a real quote's distance: operators replace these prices with their own.

import math
import re

ROAD_FACTOR = 1.15
SAME_PLACE_KM = 15.0  # two offices with no pin in the same county

# County headquarters (lat, lng), approximate. Keys: county names lower-cased, letters only.
COUNTY_HQ = {
    "mombasa": (-4.043, 39.668), "kwale": (-4.174, 39.452), "kilifi": (-3.630, 39.849),
    "tanariver": (-1.500, 40.030), "lamu": (-2.271, 40.902), "taitataveta": (-3.396, 38.556),
    "garissa": (-0.453, 39.646), "wajir": (1.747, 40.057), "mandera": (3.937, 41.856),
    "marsabit": (2.335, 37.990), "isiolo": (0.354, 37.582), "meru": (0.047, 37.649),
    "tharakanithi": (-0.333, 37.646), "embu": (-0.531, 37.450), "kitui": (-1.367, 38.011),
    "machakos": (-1.517, 37.263), "makueni": (-1.783, 37.633), "nyandarua": (-0.270, 36.380),
    "nyeri": (-0.420, 36.947), "kirinyaga": (-0.499, 37.280), "muranga": (-0.721, 37.152),
    "kiambu": (-1.171, 36.835), "turkana": (3.119, 35.597), "westpokot": (1.239, 35.112),
    "samburu": (1.097, 36.698), "transnzoia": (1.016, 35.006), "uasingishu": (0.514, 35.270),
    "elgeyomarakwet": (0.670, 35.508), "nandi": (0.204, 35.105), "baringo": (0.492, 35.743),
    "laikipia": (0.016, 37.073), "nakuru": (-0.303, 36.080), "narok": (-1.078, 35.860),
    "kajiado": (-1.852, 36.776), "kericho": (-0.368, 35.284), "bomet": (-0.782, 35.342),
    "kakamega": (0.283, 34.752), "vihiga": (0.064, 34.723), "bungoma": (0.564, 34.561),
    "busia": (0.461, 34.111), "siaya": (0.061, 34.288), "kisumu": (-0.092, 34.768),
    "homabay": (-0.527, 34.457), "migori": (-1.063, 34.473), "kisii": (-0.682, 34.767),
    "nyamira": (-0.567, 34.935), "nairobi": (-1.286, 36.817),
}


def _county_key(title):
    s = re.sub(r"[^a-z]", "", str(title or "").lower())
    for junk in ("countygovernment", "county", "city"):
        s = s.replace(junk, "")
    return s


def county_point(county):
    """(lat, lng) of a county's headquarters, or None if the name isn't recognised."""
    return COUNTY_HQ.get(_county_key(getattr(county, "title", county)))


def office_point(office):
    """(lat, lng): the office's pin, else its county's headquarters, else None."""
    loc = getattr(office, "location", None)
    if loc is not None:
        return (loc.y, loc.x)
    return county_point(getattr(office, "county", None))


def km_between(a, b):
    """Great-circle km between two (lat, lng) points."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def road_km(office_a, office_b):
    """Approximate road km between two offices, or None when either can't be placed."""
    a, b = office_point(office_a), office_point(office_b)
    if a is None or b is None:
        return None
    km = km_between(a, b) * ROAD_FACTOR
    if km < 1 and getattr(office_a, "location", None) is None:
        return SAME_PLACE_KM  # both fell back to the same county headquarters
    return km


def round_to(value, step):
    return int(math.ceil(float(value) / step) * step)
