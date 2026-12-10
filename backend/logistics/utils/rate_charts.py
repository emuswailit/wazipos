# logistics/utils/rate_charts.py
#
# Couriers publish rate charts (logistics.CourierRateCard / CourierRateCardLine):
# "cargo from this office (or county, or anywhere) to that office / county /
# anywhere, weighing min..max kg, costs X (+ Y per extra kg on an open band)",
# plus a value percent (insurance), plus each office's charges: dispatch fee
# (taking parcels in from sellers) and pickup fee (handing them to buyers).
# A courier leg is quoted as dispatch fee + route line + pickup fee + insurance
# (deliveries.courier_quote). The price list must be COMPLETE for a route —
# line and both office charges — or the courier isn't offered on it; there is no
# fallback rate. gaps() lists what is still missing.

from datetime import date
from decimal import Decimal

from django.db import transaction

from authentication.models import CollectionPoints, Counties
from logistics.models import CourierOfficeCharge, CourierRateCard, CourierRateCardLine


def _dec(v, label, errors, required=False, minimum=Decimal("0")):
    if v in (None, ""):
        if required:
            errors.append(f"Enter the {label}")
        return None
    try:
        d = Decimal(str(v))
    except Exception:
        errors.append(f"Enter the {label} as a number")
        return None
    if d < minimum:
        errors.append(f"The {label} can't be below {minimum}")
        return None
    return d


def line_out(l):
    return {
        "id": str(l.id),
        "origin_office": str(l.origin_office_id) if l.origin_office_id else None,
        "origin_office_title": l.origin_office.title if l.origin_office_id else None,
        "origin_county": str(l.origin_county_id) if l.origin_county_id else None,
        "origin_county_title": getattr(l.origin_county, "title", None) if l.origin_county_id else None,
        "destination_office": str(l.destination_office_id) if l.destination_office_id else None,
        "destination_office_title": l.destination_office.title if l.destination_office_id else None,
        "destination_county": str(l.destination_county_id) if l.destination_county_id else None,
        "destination_county_title": getattr(l.destination_county, "title", None) if l.destination_county_id else None,
        "min_kg": str(l.min_kg),
        "max_kg": str(l.max_kg) if l.max_kg is not None else None,
        "price": str(l.price),
        "extra_per_kg": str(l.extra_per_kg),
        "lead_time_days": l.lead_time_days,
    }


def card_out(c):
    return {
        "id": str(c.id),
        "title": c.title,
        "is_active": c.is_active,
        "effective_from": c.effective_from.isoformat() if c.effective_from else None,
        "value_percent": str(c.value_percent),
        "notes": c.notes,
        "lines": [line_out(l) for l in c.lines.select_related("origin_office", "origin_county", "destination_office", "destination_county")],
        "office_charges": [charge_out(x) for x in c.office_charges.select_related("office").order_by("office__title")],
    }


def charge_out(x):
    return {
        "id": str(x.id), "office": str(x.office_id), "office_title": x.office.title,
        "dispatch_fee": str(x.dispatch_fee), "pickup_fee": str(x.pickup_fee),
    }


def save_office_charge(courier, data):
    """SaveOfficeCharge {card, office, dispatch_fee, pickup_fee}: both required (0 allowed)."""
    errors = []
    card = CourierRateCard.objects.filter(id=data.get("card") or None, entity=courier).first() if data.get("card") else None
    if not card:
        return ["Rate card not found"], None
    office = CollectionPoints.objects.filter(id=data.get("office") or None, entity=courier).first() if data.get("office") else None
    if not office:
        errors.append("Pick one of your offices")
    dispatch = _dec(data.get("dispatch_fee"), "dispatch charge", errors, required=True)
    pickup = _dec(data.get("pickup_fee"), "pickup charge", errors, required=True)
    if errors:
        return errors, None
    charge, _ = CourierOfficeCharge.objects.update_or_create(card=card, office=office, defaults={"dispatch_fee": dispatch, "pickup_fee": pickup})
    return [], charge


def delete_office_charge(courier, data):
    n, _ = CourierOfficeCharge.objects.filter(id=data.get("charge") or None, card__entity=courier).delete()
    return [] if n else ["Office charge not found"]


def _covers(line, o, d):
    """The line prices parcels from office o to office d (any weight band)."""
    if line.origin_office_id and line.origin_office_id != o.id:
        return False
    if line.origin_county_id and line.origin_county_id != getattr(o, "county_id", None):
        return False
    if line.destination_office_id and line.destination_office_id != d.id:
        return False
    if line.destination_county_id and line.destination_county_id != getattr(d, "county_id", None):
        return False
    return True


def gaps(courier, limit=200):
    """
    What the courier's in-use price lists still miss — routes on them aren't offered to buyers:
      offices without dispatch / pickup charges, office pairs with no route line, and
      routes with no open weight band (heavier parcels can't be priced).
    """
    from django.db.models import Q

    today = date.today()
    cards = list(
        CourierRateCard.objects.filter(entity=courier, is_active=True)
        .filter(Q(effective_from__isnull=True) | Q(effective_from__lte=today))
        .prefetch_related("lines", "office_charges")
    )
    offices = list(CollectionPoints.objects.filter(entity=courier, is_active=True, location__isnull=False).order_by("title"))
    if not cards:
        return {"complete": False, "summary": "No rate card in use: buyers can't be offered your service yet.",
                "offices_without_charges": [o.title for o in offices], "missing_routes": [], "missing_routes_count": 0, "no_open_band": []}
    charged = {x.office_id for c in cards for x in c.office_charges.all()}
    lines = [l for c in cards for l in c.lines.all()]
    no_charge = [o.title for o in offices if o.id not in charged]
    missing, count, open_band = [], 0, set()
    for o in offices:
        for d in offices:
            if o.id == d.id:
                continue
            covering = [l for l in lines if _covers(l, o, d)]
            if not covering:
                count += 1
                if len(missing) < limit:
                    missing.append({"from": o.title, "to": d.title})
            elif not any(l.max_kg is None for l in covering):
                open_band.add(f"{o.title} → {d.title}")
    complete = not no_charge and count == 0
    summary = "Your price list is complete." if complete else (
        f"{len(no_charge)} office(s) without charges, {count} route(s) without a price. Buyers aren't offered those routes."
    )
    return {
        "complete": complete, "summary": summary, "offices_without_charges": no_charge,
        "missing_routes": missing, "missing_routes_count": count, "no_open_band": sorted(open_band)[:limit],
    }


def list_cards(courier):
    return [card_out(c) for c in CourierRateCard.objects.filter(entity=courier)]


def save_card(courier, user, data):
    """SaveRateCard {card?, title, is_active?, effective_from?, value_percent?, notes?}."""
    errors = []
    card = None
    if data.get("card"):
        card = CourierRateCard.objects.filter(id=data["card"], entity=courier).first()
        if not card:
            return ["Rate card not found"], None
    title = str(data.get("title") or (card.title if card else "")).strip()
    if not title:
        errors.append("Give the rate card a title")
    value_percent = _dec(data.get("value_percent"), "value percent", errors)
    if value_percent is not None and value_percent > 100:
        errors.append("The value percent can't be above 100")
    eff = None
    if data.get("effective_from"):
        try:
            eff = date.fromisoformat(str(data["effective_from"])[:10])
        except Exception:
            errors.append("Pick a valid start date")
    if errors:
        return errors, None
    card = card or CourierRateCard(entity=courier, owner=user)
    card.title = title[:120]
    if value_percent is not None:
        card.value_percent = value_percent
    if "effective_from" in data:
        card.effective_from = eff
    if "is_active" in data:
        card.is_active = str(data.get("is_active")).lower() in ("true", "1", "yes")
    if "notes" in data:
        card.notes = str(data.get("notes") or "")[:300]
    card.save()
    return [], card


def save_line(courier, data):
    """
    SaveRateCardLine {card, line?, origin_office? | origin_county?, destination_office? | destination_county?,
    min_kg, max_kg?, price, extra_per_kg?, lead_time_days?}. Blank origin / destination = anywhere.
    """
    errors = []
    card = CourierRateCard.objects.filter(id=data.get("card") or None, entity=courier).first() if data.get("card") else None
    if not card:
        return ["Rate card not found"], None
    line = None
    if data.get("line"):
        line = CourierRateCardLine.objects.filter(id=data["line"], card=card).first()
        if not line:
            return ["Line not found"], None

    def office(key):
        if not data.get(key):
            return None
        o = CollectionPoints.objects.filter(id=data[key], entity=courier).first()
        if not o:
            errors.append("Pick one of your offices")
        return o

    def county(key):
        if not data.get(key):
            return None
        c = Counties.objects.filter(id=data[key]).first()
        if not c:
            errors.append("Pick a valid county")
        return c

    o_off, o_cty, d_off, d_cty = office("origin_office"), county("origin_county"), office("destination_office"), county("destination_county")
    min_kg = _dec(data.get("min_kg") or 0, "minimum weight", errors)
    max_kg = _dec(data.get("max_kg"), "maximum weight", errors)
    if min_kg is not None and max_kg is not None and max_kg < min_kg:
        errors.append("The maximum weight must be at least the minimum")
    price = _dec(data.get("price"), "price", errors, required=True)
    extra = _dec(data.get("extra_per_kg") or 0, "price per extra kg", errors)
    lead = None
    if data.get("lead_time_days") not in (None, ""):
        try:
            lead = max(0, int(str(data["lead_time_days"])))
        except Exception:
            errors.append("Enter the delivery time in whole days")
    if errors:
        return errors, None
    line = line or CourierRateCardLine(card=card)
    line.origin_office, line.origin_county = o_off, o_cty
    line.destination_office, line.destination_county = d_off, d_cty
    line.min_kg, line.max_kg, line.price, line.extra_per_kg, line.lead_time_days = min_kg, max_kg, price, extra, lead
    line.save()
    return [], line


def delete_line(courier, data):
    n, _ = CourierRateCardLine.objects.filter(id=data.get("line") or None, card__entity=courier).delete()
    return [] if n else ["Line not found"]
