# transport/utils/goods_vehicles.py - pickups, vans and lorries: vehicles that carry goods, not passengers.
#
# Kept with the other vehicles (Transport -> Vehicles) with their make, model, type and tonnage.
#   - No routes, conductor, seats, trips or fares: matatu screens and fare payments leave them out.
#   - No vehicle wallet. Whoever hires one pays its owner, never a sacco's fare wallet.
# Make and model are kept for every kind of vehicle.

from decimal import Decimal, InvalidOperation

GOODS_TYPES = ("Pickup", "Van", "Lorry", "Tipper", "Trailer")
# What each can carry at the most, in tonnes: catches a load typed in kilograms.
MOST_TONNES = {"Pickup": 5, "Van": 5, "Lorry": 30, "Tipper": 35, "Trailer": 40}
NOT_FOR_FARES = "{registration} carries goods, not passengers: it has no fares or trips"
NAME_LENGTH = 40


def is_goods_type(vehicle_type):
    return str(vehicle_type or "") in GOODS_TYPES


def is_goods(vehicle):
    return is_goods_type(getattr(vehicle, "vehicle_type", None))


def _name(raw):
    return " ".join(str(raw or "").split())[:NAME_LENGTH]


def tonnage_of(raw, vehicle_type):
    """(error or None, Decimal or None)"""
    try:
        t = Decimal(str(raw).strip().replace(",", ".")).quantize(Decimal("0.01"))
        if not t.is_finite():
            raise InvalidOperation
    except (InvalidOperation, ValueError):
        return "Enter how many tonnes it carries, for example 1.5", None
    most = MOST_TONNES.get(str(vehicle_type or ""), 40)
    if t <= 0:
        return "Enter how many tonnes it carries, for example 1.5", None
    if t > most:
        return f"A {str(vehicle_type).lower()} carries at most {most} tonnes. Enter tonnes, not kilograms.", None
    return None, t


def read(details, vehicle_type, required=True):
    """
    (errors, fields to save) from vehicle_details: vehicle_make, vehicle_model, tonnage.
    A goods vehicle needs all three when it is new; other vehicles may give make and model.
    Left out when editing = unchanged.
    """
    errors, fields, goods = [], {}, is_goods_type(vehicle_type)
    for key, what in (("vehicle_make", "make, for example Isuzu"), ("vehicle_model", "model, for example NQR")):
        if key in details:
            value = _name(details.get(key))
            if value or not goods:
                fields[key] = value or None
        if goods and not fields.get(key) and (required or key in details):
            errors.append(f"Enter its {what}")
    if goods and (required or "tonnage" in details):
        problem, tonnes = tonnage_of(details.get("tonnage"), vehicle_type)
        if problem:
            errors.append(problem)
        else:
            fields["tonnage"] = tonnes
    return errors, fields
