# transport/utils/matatu.py
#
# The matatu flow, for the crew desk and the sacco console:
#   - the conductor opens a trip with its origin, destination and fare (trip_utils.create_trip);
#   - passengers pay by Lipa na M-Pesa to the JamboPay paybill, account number = the vehicle's
#     wallet (payments/utils/offline_callback.py -> fare_payments.capture_paybill_payment), by
#     WaziPOS wallet, by an M-Pesa prompt, or in cash;
#   - every payment is ONE TicketPayment row carrying both the vehicle and its sacco (entity), so
#     the vehicle's takings and the sacco's takings are two views of the same row and the
#     sacco's total never counts a fare twice. The money itself stays in the vehicle's wallet.
#
#   GetVehicleTakings {vehicle, from_date?, to_date?, trip?}   crew of the vehicle, or the sacco's admins
#   CollectFare {vehicle, method: CASH | MOBILE, passengers?, phone?, amount?}   crew of the vehicle
#   GetVehicleDues {vehicle}                                   crew of the vehicle, or the sacco's admins
#   GetSaccoTakings {from_date?, to_date?}                     the sacco's admins
#   AssignFareVehicle {payment, vehicle}                       the sacco's admins
# Access: transport/access.py, plus on_vehicle() here.

from datetime import date
from decimal import Decimal, InvalidOperation

from django.db.models import Count, Sum
from django.utils import timezone

from transport import models
from transport.utils.freelance import on_platform, owns, run_by
from transport.utils.goods_vehicles import GOODS_TYPES

ACTIONS = ("GetVehicleTakings", "CollectFare", "GetVehicleDues", "GetSaccoTakings", "AssignFareVehicle")
SLOTS = ("driver", "standby_driver", "conductor", "standby_conductor", "administrator")
OFFICE_STAFF = ("BOOKING_ASSISTANT", "TICKET_INSPECTOR")
PAID = ("SUCCESS", "SETTLED")
WAITING = ("PENDING", "INITIATED")
MAX_FARE = Decimal("20000")
MAX_PASSENGERS = 60
LIST_LIMIT = 200
KINDS = {"LIPA NA MPESA": "PAYBILL", "CASH": "CASH", "MOBILE MONEY": "PROMPT", "JAMBOPAY WALLET": "WALLET"}


class MatatuError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = errors or [message]


# ------------------------------------------------------------------ who, which trip, what fare

def on_vehicle(user, vehicle):
    """The user drives, conducts or owns this vehicle, or sells tickets for its business."""
    from transport.access import is_operator
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # if is_operator(user, vehicle.entity):
    from transport.utils.freelance import works_on

    if on_platform(vehicle):  # WaziPOS's default entity is no sacco: only the owner and their crew
        return works_on(user, vehicle)
    if is_operator(user, vehicle.entity) or works_on(user, vehicle):
        return True
    person = models.SaccoPersonnel.objects.filter(user=user, entity_id=vehicle.entity_id, is_active="true").first()
    if person is None:
        return False
    return person.personnel_type in OFFICE_STAFF or any(getattr(vehicle, f"{s}_id") == person.pk for s in SLOTS)


def clean_fare(raw):
    """A trip's fare per passenger in whole shillings, or None when it isn't one."""
    try:
        fare = Decimal(str(raw).replace(",", "").strip())
    except (InvalidOperation, TypeError, ValueError):
        return None
    if not fare.is_finite() or fare != fare.to_integral_value() or not 1 <= fare <= MAX_FARE:
        return None
    return fare.quantize(Decimal("1"))


def fare_check(amount, fare):
    """
    A payment against the trip's fare when it was paid:
      EXACT  the fare for `passengers` people;  UNDER  less than one fare (`difference` short);
      OVER   `passengers` fares and `difference` more;  NONE  the trip had no fare set.
    Never blocks or changes the payment: the money is already in the wallet.
    """
    if not fare or Decimal(str(fare)) <= 0:
        return {"status": "NONE", "passengers": None, "difference": "0"}
    amount, fare = Decimal(str(amount or 0)), Decimal(str(fare))
    n = int(amount // fare)
    if n < 1:
        return {"status": "UNDER", "passengers": 0, "difference": str((fare - amount).quantize(Decimal("0.01")))}
    extra = amount - n * fare
    return {"status": "OVER" if extra > 0 else "EXACT", "passengers": n, "difference": str(extra.quantize(Decimal("0.01")))}


def trip_out(trip):
    if trip is None:
        return None
    return {
        "id": str(trip.id), "route": str(trip.route_id) if trip.route_id else None, "route_title": trip.label,
        "origin": trip.origin, "destination": trip.destination, "fare": str(trip.fare) if trip.fare else None,
        "departure_date": str(trip.departure_date), "departure_time": str(trip.departure_time)[:5],
    }


# ------------------------------------------------------------------ takings

def _day(raw, default):
    try:
        return date.fromisoformat(str(raw)[:10]) if raw else default
    except ValueError:
        return default


def _period(data):
    today = timezone.localdate()
    start = _day(data.get("from_date"), today)
    end = _day(data.get("to_date"), max(today, start))
    return (start, end) if start <= end else (end, start)


def kind_of(title):
    return KINDS.get(str(title or "").strip().upper(), "OTHER")


def _mask(phone):
    p = str(phone or "").strip()
    return f"{p[:5]}***{p[-3:]}" if len(p) >= 9 else None


def _money(v):
    return str(Decimal(str(v or 0)).quantize(Decimal("0.01")))


def _by_kind(qs):
    out = {k: {"amount": Decimal("0"), "count": 0} for k in ("PAYBILL", "PROMPT", "WALLET", "CASH", "OTHER")}

    for r in qs.order_by().values("payment_method__title").annotate(s=Sum("amount"), n=Count("id")):
        k = out[kind_of(r["payment_method__title"])]
        k["amount"] += r["s"] or 0
        k["count"] += r["n"]
    return out


def _totals(qs):
    """Paid fares by how they were paid: cash is with the crew, the rest is in a wallet."""
    paid = qs.filter(status__in=PAID)
    kinds = _by_kind(paid)
    total = sum((k["amount"] for k in kinds.values()), Decimal("0"))
    cash = kinds["CASH"]["amount"]
    return {
        "total": _money(total), "cash": _money(cash), "cashless": _money(total - cash),
        "count": sum(k["count"] for k in kinds.values()),
        "pending": qs.filter(status__in=WAITING).count(),
        "by_kind": {k: {"amount": _money(v["amount"]), "count": v["count"]} for k, v in kinds.items()},
    }


def payment_out(p):
    return {
        "id": str(p.id), "reference": p.provider_reference_number or p.reference_number, "amount": _money(p.amount),
        "status": p.status or "PENDING", "kind": kind_of(getattr(p.payment_method, "title", "")), "phone": _mask(p.msisdn),
        "created": p.created.isoformat(), "trip": str(p.trip_id) if p.trip_id else None,
        "vehicle": str(p.vehicle_id) if p.vehicle_id else None,
        "registration": p.vehicle.registration if p.vehicle_id else None,
        "trip_label": p.trip.label if p.trip_id else None,
        "fare": str(p.trip_fare) if p.trip_fare else None, "check": fare_check(p.amount, p.trip_fare),
    }


def _rows(qs):
    return qs.select_related("payment_method", "vehicle", "trip", "trip__route").order_by("-created")


def _vehicle(data, user):
    from transport.transport_validators import validate_vehicle

    if not data.get("vehicle"):
        raise MatatuError("Pick the vehicle")
    vehicle = validate_vehicle(data["vehicle"])  # only the signed-in business's own
    if not on_vehicle(user, vehicle):
        raise MatatuError(f"You are not on {vehicle.registration}'s crew")
    return vehicle


def pay_details(vehicle):
    """What a passenger types into Lipa na M-Pesa for this vehicle; account None when there is no wallet to pay into."""
    from payments.models import JambopayAccounts
    from transport.utils.fare_payments import paybill_number
    from transport.utils.fares import fare_destination

    _to, row = fare_destination(vehicle)
    return {
        "paybill": paybill_number() or None,
        "account": getattr(row, "account_number", None),
        "pays": {"VEHICLE": "VEHICLE", "PERSONAL": "RIDER", "BUSINESS": "SACCO"}.get(getattr(row, "kind", None)) if isinstance(row, JambopayAccounts) else None,
    }


def vehicle_takings(data, user):
    from transport.utils.fare_payments import current_trip

    vehicle = _vehicle(data, user)
    start, end = _period(data)
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # qs = models.TicketPayment.objects.filter(vehicle=vehicle, created__date__gte=start, created__date__lte=end)
    # A sacco sees a matatu's fares from the day it took it in; the owner sees all of them.
    fares = models.TicketPayment.objects.filter(vehicle=vehicle)
    if not owns(user, vehicle):
        fares = fares.filter(entity=vehicle.entity)
    qs = fares.filter(created__date__gte=start, created__date__lte=end)
    trip = current_trip(vehicle)
    trip_part = None
    if trip:
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # on_trip = models.TicketPayment.objects.filter(trip=trip, vehicle=vehicle)
        on_trip = fares.filter(trip=trip)
        checks = [fare_check(a, f) for a, f in on_trip.filter(status__in=PAID).values_list("amount", "trip_fare")]
        trip_part = {
            **trip_out(trip), **_totals(on_trip), "seats": vehicle.seats,
            "passengers": sum(c["passengers"] or 0 for c in checks),
            "to_check": sum(1 for c in checks if c["status"] in ("UNDER", "OVER")),
        }
    if data.get("trip"):
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    #     qs = models.TicketPayment.objects.filter(vehicle=vehicle, trip_id=str(data["trip"]))
    # return {
    #     "vehicle": {"id": str(vehicle.id), "registration": vehicle.registration, "sacco": vehicle.entity.title},
        qs = fares.filter(trip_id=str(data["trip"]))
    return {
        "vehicle": {"id": str(vehicle.id), "registration": vehicle.registration, "sacco": run_by(vehicle)},
        "from_date": start.isoformat(), "to_date": end.isoformat(), "pay": pay_details(vehicle),
        "trip": trip_part, "totals": _totals(qs), "payments": [payment_out(p) for p in _rows(qs)[:LIST_LIMIT]],
    }


def sacco_takings(data, user):
    """The sacco's records: each fare once, by vehicle. Vehicle fares are in the vehicles' own wallets."""
    from transport.access import transport_entity

    entity = transport_entity(user)
    start, end = _period(data)
    qs = models.TicketPayment.objects.filter(entity=entity, created__date__gte=start, created__date__lte=end)
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # trips = models.Trip.objects.filter(entity=entity, departure_date__gte=start, departure_date__lte=end)
    trips = models.Trip.objects.filter(entity=entity, departure_date__gte=start, departure_date__lte=end, cancelled_at=None)
    paid = qs.filter(status__in=PAID)
    per = {}

    for r in paid.order_by().values("vehicle_id", "payment_method__title").annotate(s=Sum("amount"), n=Count("id")):
        v = per.setdefault(r["vehicle_id"], {"cash": Decimal("0"), "cashless": Decimal("0"), "paybill": Decimal("0"), "count": 0})
        kind = kind_of(r["payment_method__title"])
        v["cash" if kind == "CASH" else "cashless"] += r["s"] or 0
        if kind == "PAYBILL":
            v["paybill"] += r["s"] or 0
        v["count"] += r["n"]
    trip_counts = dict(trips.order_by().values_list("vehicle_id").annotate(n=Count("id")))
    checks = {}
    for vid, amount, fare in paid.exclude(trip_fare=None).values_list("vehicle_id", "amount", "trip_fare"):
        if fare_check(amount, fare)["status"] in ("UNDER", "OVER"):
            checks[vid] = checks.get(vid, 0) + 1
    vehicles = []
    zero = {"cash": 0, "cashless": 0, "paybill": 0, "count": 0}
    for v in models.Vehicles.objects.filter(entity=entity).exclude(vehicle_type__in=GOODS_TYPES).order_by("registration"):
        row = per.get(v.pk, zero)
        if v.is_active != "true" and not row["count"]:
            continue
        vehicles.append({
            "vehicle": str(v.id), "registration": v.registration, "vehicle_type": v.vehicle_type,
            "trips": trip_counts.get(v.pk, 0), "count": row["count"], "to_check": checks.get(v.pk, 0),
            "cash": _money(row["cash"]), "cashless": _money(row["cashless"]), "paybill": _money(row["paybill"]),
            "total": _money(Decimal(row["cash"]) + Decimal(row["cashless"])),
        })
    vehicles.sort(key=lambda r: -Decimal(r["total"]))
    loose = qs.filter(vehicle=None)
    return {
        "from_date": start.isoformat(), "to_date": end.isoformat(), "totals": _totals(qs), "vehicles": vehicles,
        # Paid to the sacco's own wallet without naming a vehicle: assign them (AssignFareVehicle).
        "unassigned": {"total": _money(loose.filter(status__in=PAID).aggregate(s=Sum("amount"))["s"]), "count": loose.count(),
                       "payments": [payment_out(p) for p in _rows(loose)[:LIST_LIMIT]]},
    }


def assign_vehicle(data, user):
    """A fare paid to the sacco's own wallet: name its vehicle. The money stays in the sacco's wallet."""
    from transport.access import transport_entity
    from transport.transport_validators import validate_vehicle
    from utils.logging import create_log

    payment = models.TicketPayment.objects.filter(id=str(data.get("payment") or "") or None, entity=transport_entity(user)).first() if data.get("payment") else None
    if payment is None:
        raise MatatuError("Payment not found")
    if payment.vehicle_id:
        raise MatatuError(f"This payment is already {payment.vehicle.registration}'s")
    if not data.get("vehicle"):
        raise MatatuError("Pick the vehicle")
    payment.vehicle = validate_vehicle(data["vehicle"])
    payment.save(update_fields=["vehicle", "updated"])
    create_log("info", f"Fare {payment.reference_number} assigned to {payment.vehicle.registration} by {user.pk}")
    return payment_out(payment)


# ------------------------------------------------------------------ the conductor takes a fare

def _passengers(raw):
    try:
        n = int(raw or 1)
    except (TypeError, ValueError):
        n = 0
    if not 1 <= n <= MAX_PASSENGERS:
        raise MatatuError(f"Enter 1 to {MAX_PASSENGERS} passengers")
    return n


def collect_fare(data, user):
    from authentication.utils.utils import generate_reference_number, use_reference_number
    from transport.utils.fare_payments import _payment_method, current_trip
    from transport.utils.fares import charge_fare, record_fare

    vehicle = _vehicle(data, user)
    trip = current_trip(vehicle)
    if trip is None:
        raise MatatuError("Start a trip first")
    n = _passengers(data.get("passengers"))
    if data.get("amount") not in (None, ""):
        amount = clean_fare(data["amount"])
        if amount is None:
            raise MatatuError("Enter the amount in whole shillings")
    elif trip.fare:
        amount = Decimal(trip.fare) * n
    else:
        raise MatatuError("This trip has no fare. Set the fare or enter the amount")
    if amount > 99999:
        raise MatatuError("That amount is too high for one payment")
    method = str(data.get("method") or "").upper()
    if method == "CASH":
        payment = record_fare(vehicle=vehicle, trip=trip, amount=amount, reference=_reference(generate_reference_number, use_reference_number, vehicle, user),
                              payment_method=_need(_payment_method("CASH", offline=True, business=vehicle.entity)), status="SUCCESS", owner=user, entity=vehicle.entity)
        return "Cash recorded", payment_out(payment)
    if method != "MOBILE":
        raise MatatuError("Choose cash or an M-Pesa prompt")
    from core.phone_number_utils import get_telco_by_phone_number

    try:
        _telco, phone = get_telco_by_phone_number(str(data.get("phone") or "").replace(" ", "").replace("+", ""))
    except Exception:  # noqa: BLE001 - not a number
        phone = None
    if not phone:
        raise MatatuError("Enter the passenger's M-Pesa or Airtel number")
    title = _need(_payment_method("MOBILE MONEY", offline=False, business=vehicle.entity))
    reference = _reference(generate_reference_number, use_reference_number, vehicle, user)
    errors, result, row, telco = charge_fare(vehicle, amount, phone, reference)
    if errors:
        raise MatatuError(str(errors[0]), [str(e) for e in errors])
    payment = record_fare(vehicle=vehicle, trip=trip, amount=amount, reference=reference, payment_method=title, status="PENDING",
                          owner=vehicle.owner, entity=vehicle.entity, row=row, psp_result=result, telco=telco, msisdn=phone)
    return "Ask the passenger to enter their PIN", payment_out(payment)


def _need(method):
    if method is None:
        raise MatatuError("That payment method isn't set up on WaziPOS")
    return method


def _reference(generate, use, vehicle, user):
    reference = generate(vehicle.entity, user)
    use(reference)
    return reference


# ------------------------------------------------------------------ dues

def vehicle_dues(data, user):
    from transport.utils.vehicle_money import _paid_until, _subscriptions_for, subscription_amount

    vehicle = _vehicle(data, user)
    if on_platform(vehicle):  # no sacco, no dues
        return []
    today = timezone.localdate()
    out = []
    for sub in _subscriptions_for(vehicle):
        paid_to = _paid_until(vehicle, sub)
        out.append({
            "vehicle": str(vehicle.id), "registration": vehicle.registration, "sacco": vehicle.entity.title,
            "subscription": str(sub.id), "title": sub.title, "schedule": sub.schedule, "amount": str(subscription_amount(sub, vehicle)),
            "paid_to": paid_to.isoformat() if paid_to else None, "due": paid_to is None or paid_to < today,
        })
    return out


def handle(action, data, user):
    if action == "GetVehicleTakings":
        return "Takings", vehicle_takings(data, user)
    if action == "CollectFare":
        return collect_fare(data, user)
    if action == "GetVehicleDues":
        return "Dues", vehicle_dues(data, user)
    if action == "GetSaccoTakings":
        return "Takings", sacco_takings(data, user)
    return "Payment assigned", assign_vehicle(data, user)
