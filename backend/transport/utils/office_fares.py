# transport/utils/office_fares.py — bus companies' offices and the fare between every pair.
#
# Long-distance bus companies list ALL their offices nationwide (authentication.CollectionPoints,
# entity = the company, kind BUS_OFFICE) and set a passenger fare for EVERY pair of them
# (transport.OfficeFare, one row per direction). The head office needs no location; every
# office where passengers board or alight does.
#
#   GetFareOffices                       the company's offices, each with how many fares from it
#   SaveFareOffice {details}             add / edit an office (title, county, latitude, longitude, ...)
#   GetOfficeFares {origin}              the fare from one office to every other active office
#   SaveOfficeFares {origin, fares: [{destination, fare, fare_peak?}], both_ways?}
#   GetFareGaps                          pairs still without a fare (they can't be sold)
#   FillApproximateFares {overwrite?}    fill missing pairs from road distance (core/kenya_geo.py),
#                                        marked approximate. DEMO businesses only (Entities.is_demo)
# Reads: operator admins and crew; changes: operator admins (transport/access.py).
# office_fare() is the lookup for selling a seat between two offices.

from decimal import Decimal, InvalidOperation

from django.db import transaction

from authentication.models import CollectionPoints, Counties
from transport.access import transport_entity
from transport.models import OfficeFare

READ_ACTIONS = ("GetFareOffices", "GetOfficeFares", "GetFareGaps")
WRITE_ACTIONS = ("SaveFareOffice", "SaveOfficeFares", "FillApproximateFares")
ACTIONS = READ_ACTIONS + WRITE_ACTIONS


class FareError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = list(errors or [message])


def _money(v):
    return str(Decimal(v).quantize(Decimal("0.01"))) if v is not None else None


def _amount(v, label, errors, required=True):
    if v in (None, ""):
        if required:
            errors.append(f"Enter the {label}")
        return None
    try:
        d = Decimal(str(v))
    except (InvalidOperation, ValueError):
        errors.append(f"Enter the {label} as a number")
        return None
    if d < 0:
        errors.append(f"The {label} can't be negative")
        return None
    return d


def _offices(entity, active=True):
    qs = CollectionPoints.objects.filter(entity=entity).select_related("county")
    return qs.filter(is_active=True) if active else qs


def office_out(o, fares_from=None):
    return {
        "id": str(o.id), "title": o.title, "code": o.code, "point_type": o.point_type,
        "county": str(o.county_id) if o.county_id else None, "county_title": getattr(o.county, "title", None),
        "physical_address": o.physical_address, "phone_number": o.phone_number, "is_active": o.is_active,
        "latitude": o.location.y if o.location else None, "longitude": o.location.x if o.location else None,
        "fares_from": fares_from,
    }


def list_offices(entity):
    counts = {}
    for origin_id in OfficeFare.objects.filter(entity=entity).values_list("origin_office_id", flat=True):
        counts[origin_id] = counts.get(origin_id, 0) + 1
    return [office_out(o, counts.get(o.id, 0)) for o in _offices(entity, active=False).order_by("title")]


def save_office(entity, user, data):
    from django.contrib.gis.geos import Point

    d = dict(data.get("details") or {})
    office = None
    if d.get("id"):
        office = CollectionPoints.objects.filter(id=d["id"], entity=entity).first()
        if not office:
            raise FareError("Office not found")
    errors = []
    title = str(d.get("title") or (office.title if office else "")).strip()
    if not title:
        errors.append("Enter the office name")
    county_id = d.get("county") or (office.county_id if office else None)
    county = Counties.objects.filter(id=county_id).first() if county_id else None
    if not county:
        errors.append("Pick the county")
    location = office.location if office else None
    if d.get("latitude") not in (None, "") and d.get("longitude") not in (None, ""):
        try:
            lat, lng = float(d["latitude"]), float(d["longitude"])
            if not (-90 <= lat <= 90 and -180 <= lng <= 180):
                raise ValueError
            location = Point(lng, lat, srid=4326)
        except (TypeError, ValueError):
            errors.append("Enter a valid latitude and longitude")
    if not location:
        # Offices where passengers board / alight need their place; the head office doesn't
        # (it isn't an office here unless passengers use it).
        errors.append("Set the office's location: passengers board and alight there")
    if errors:
        raise FareError("Office not saved", errors)
    office = office or CollectionPoints(entity=entity, owner=user, point_type=CollectionPoints.PointType.BUS_OFFICE)
    office.title, office.county, office.location = title, county, location
    for f in ("code", "physical_address", "landmark", "phone_number"):
        if f in d:
            setattr(office, f, (str(d[f]).strip() or None) if d[f] is not None else None)
    if "is_active" in d:
        office.is_active = bool(d["is_active"]) and str(d["is_active"]).lower() != "false"
    office.save()
    return office_out(office)


def fares_from(entity, data):
    origin = _offices(entity).filter(id=data.get("origin") or None).first() if data.get("origin") else None
    if not origin:
        raise FareError("Pick one of your offices")
    have = {f.destination_office_id: f for f in OfficeFare.objects.filter(entity=entity, origin_office=origin)}
    rows = []
    for d in _offices(entity).exclude(id=origin.id).order_by("title"):
        f = have.get(d.id)
        rows.append({
            "destination": str(d.id), "destination_title": d.title, "county_title": getattr(d.county, "title", None),
            "fare": _money(f.fare) if f else None, "fare_peak": _money(f.fare_peak) if f and f.fare_peak is not None else None,
            "is_approximate": bool(f and f.is_approximate),
        })
    return {"origin": office_out(origin), "fares": rows, "missing": sum(1 for r in rows if r["fare"] is None)}


def save_fares(entity, user, data):
    """Set fares from one office (and, with both_ways, the same fare back). Hand-set fares aren't approximate."""
    origin = _offices(entity).filter(id=data.get("origin") or None).first() if data.get("origin") else None
    if not origin:
        raise FareError("Pick one of your offices")
    both = str(data.get("both_ways", "true")).lower() != "false"
    offices = {str(o.id): o for o in _offices(entity).exclude(id=origin.id)}
    errors, plan = [], []
    for row in data.get("fares") or []:
        dest = offices.get(str(row.get("destination") or ""))
        if not dest:
            errors.append("A destination isn't one of your active offices")
            continue
        if row.get("fare") in (None, ""):
            continue  # left blank: unchanged
        fare = _amount(row.get("fare"), f"fare to {dest.title}", errors)
        peak = _amount(row.get("fare_peak"), f"peak fare to {dest.title}", errors, required=False)
        if fare is not None:
            plan.append((dest, fare, peak))
    if errors:
        raise FareError("Fares not saved", errors)
    with transaction.atomic():
        for dest, fare, peak in plan:
            pairs = [(origin, dest)] + ([(dest, origin)] if both else [])
            for a, b in pairs:
                OfficeFare.objects.update_or_create(
                    entity=entity, origin_office=a, destination_office=b,
                    defaults={"fare": fare, "fare_peak": peak, "is_approximate": False, "owner": user},
                )
    return {"saved": len(plan), "both_ways": both}


def gaps(entity, limit=100):
    offices = list(_offices(entity).order_by("title"))
    ids = {o.id for o in offices}
    priced, approx = set(), 0
    for a, b, is_approx in OfficeFare.objects.filter(entity=entity).values_list("origin_office_id", "destination_office_id", "is_approximate"):
        if a in ids and b in ids:
            priced.add((a, b))
            approx += bool(is_approx)
    missing, count = [], 0
    for o in offices:
        for d in offices:
            if o.id != d.id and (o.id, d.id) not in priced:
                count += 1
                if len(missing) < limit:
                    missing.append({"from": o.title, "to": d.title})
    pairs = len(offices) * max(len(offices) - 1, 0)
    complete = bool(offices) and count == 0
    return {
        "complete": complete, "offices": len(offices), "pairs": pairs, "priced": len(priced), "approximate": approx,
        "missing_count": count, "missing": missing,
        "summary": ("Every pair of your offices has a fare." if complete else
                    "Add your offices first." if len(offices) < 2 else
                    f"{count} of {pairs} office pairs have no fare: seats between them can't be sold."),
    }


def approximate_fare(km):
    """(fare, peak fare) from road km: rough Kenyan bus fares (Nairobi–Mombasa ≈ KES 1,700)."""
    from core.kenya_geo import round_to

    fare = max(round_to(100 + 3.2 * km, 50), 100)
    return Decimal(fare), Decimal(round_to(fare * 1.2, 50))


def fill_approximate(entity, user=None, overwrite=False):
    """Fill every pair still without a fare (overwrite: also redo approximate ones), marked approximate."""
    from core.demo import is_demo_entity
    from core.kenya_geo import road_km

    # Demo businesses only (core/demo.py): a real operator sets its own fares.
    if not is_demo_entity(entity):
        raise FareError("Approximate fares are for demo businesses only. Enter your real fares.")
    offices = list(_offices(entity))
    if len(offices) < 2:
        raise FareError("Add at least two offices first")
    existing = {(f.origin_office_id, f.destination_office_id): f for f in OfficeFare.objects.filter(entity=entity)}
    new, redo, skipped = [], [], 0
    for o in offices:
        for d in offices:
            if o.id == d.id:
                continue
            have = existing.get((o.id, d.id))
            if have and not (overwrite and have.is_approximate):
                continue
            km = road_km(o, d)
            if km is None:
                skipped += 1
                continue
            fare, peak = approximate_fare(km)
            if have:
                have.fare, have.fare_peak = fare, peak
                redo.append(have)
            else:
                new.append(OfficeFare(entity=entity, origin_office=o, destination_office=d, fare=fare, fare_peak=peak,
                                      is_approximate=True, owner=user))
    with transaction.atomic():
        OfficeFare.objects.bulk_create(new, batch_size=5000)
        if redo:
            OfficeFare.objects.bulk_update(redo, ["fare", "fare_peak"], batch_size=5000)
    return {"added": len(new), "updated": len(redo), "skipped_pairs": skipped,
            "note": "Approximate fares from distance. Review them and set your real fares."}


def office_fare(entity, origin, destination, peak=False):
    """The fare to sell a seat from one office to another, or None when that pair has no fare."""
    f = OfficeFare.objects.filter(entity=entity, origin_office=origin, destination_office=destination).first()
    if not f:
        return None
    return f.fare_peak if peak and f.fare_peak is not None else f.fare


def handle(action, data, user):
    entity = transport_entity(user)
    if entity is None:
        raise FareError("Sign in to your bus company or sacco first")
    if action == "GetFareOffices":
        return "Offices", list_offices(entity)
    if action == "SaveFareOffice":
        return "Office saved", save_office(entity, user, data)
    if action == "GetOfficeFares":
        return "Fares", fares_from(entity, data)
    if action == "SaveOfficeFares":
        return "Fares saved", save_fares(entity, user, data)
    if action == "GetFareGaps":
        return "Fare gaps", gaps(entity)
    if action == "FillApproximateFares":
        return "Approximate fares filled", fill_approximate(entity, user, overwrite=str(data.get("overwrite", "")).lower() == "true")
    raise FareError(f"Unknown action {action}")
