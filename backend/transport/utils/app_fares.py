# transport/utils/app_fares.py
#
# Shopping -> Pay fare: passengers pay a matatu or boda / tuktuk fare in the app, the
# same way as on USSD (*1 matatu, *3 boda), into the vehicle's collection wallet
# (transport/utils/fares.py fare_destination).
#
#   FareLookup  {code}  the pay number shown in the vehicle, or its registration.
#       ROUTE  mode: the vehicle is on an active trip whose route has destinations
#                    -> pick a destination and the number of seats (matatu).
#       TRIP   mode: the conductor set this trip's origin, destination and fare
#                    -> pick the number of seats.
#       AMOUNT mode: anything else -> enter the amount (boda / tuktuk, or no trip).
#   PayFare     {code, method: WALLET | MOBILE, pin? | phone?,
#                destination? + seats? (ROUTE) | seats? + fare? (TRIP) | amount? (AMOUNT)}
#       WALLET: the passenger's WaziPOS wallet pays the vehicle wallet (two steps: OTP SMSed, then entered).
#       MOBILE: an M-Pesa / Airtel prompt to `phone`, straight into the vehicle wallet.
#   MyFares     the passenger's recent fares (by their phone), newest first.

from decimal import Decimal, InvalidOperation

from transport import models
from transport.utils.fare_payments import _payment_method, _phone_candidates, current_trip, vehicle_for_code, WALLET_METHOD
from transport.utils.freelance import run_by
from transport.utils.goods_vehicles import NOT_FOR_FARES, is_goods

MAX_SEATS = 20


class AppFareError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = errors or [message]


def _vehicle(code):
    vehicle = vehicle_for_code(code)
    if not vehicle:
        raise AppFareError("No vehicle with this pay number or registration. Check the number shown in the vehicle.")
    if is_goods(vehicle):
        raise AppFareError(NOT_FOR_FARES.format(registration=vehicle.registration))
    return vehicle


def _destinations(trip):
    # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    # if not trip or not trip.route_id:
    if not trip or not trip.route_id or trip.fare:  # the conductor's own fare for the trip wins
        return []
    return list(models.Destinations.objects.filter(route=trip.route).order_by("id"))


def _fare(destination):
    from core.time_utils import it_is_route_peak

    try:
        peak = it_is_route_peak(destination.route)
    except Exception:  # noqa: BLE001
        peak = False
    return Decimal(str(destination.fare_peak if peak and destination.fare_peak else destination.fare))


def _wallet(user):
    from payments.models import JambopayAccounts

    return JambopayAccounts.objects.filter(kind="PERSONAL", holder=user, status=JambopayAccounts.Status.ACTIVE).exclude(account_number=None).first()


def lookup(user, data):
    vehicle = _vehicle(data.get("code"))
    trip = current_trip(vehicle)
    destinations = _destinations(trip)
    from transport.utils.matatu import pay_details

    trip_fare = trip.fare if trip and trip.fare else None
    pay = pay_details(vehicle)
    return {
        "code": str(data.get("code") or "").replace(" ", "").upper(),
        "vehicle": {
            "id": str(vehicle.id),
            "registration": vehicle.registration,
            "type": getattr(vehicle, "vehicle_type", None),
            # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            # "sacco": getattr(vehicle.entity, "title", None),
            "sacco": run_by(vehicle) or None,
        },
        # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
        # "mode": "ROUTE" if destinations else "AMOUNT",
        # "route": trip.route.title if destinations else None,
        "mode": "TRIP" if trip_fare else "ROUTE" if destinations else "AMOUNT",
        "route": trip.label if trip_fare or destinations else None,
        "fare": str(trip_fare) if trip_fare else None,
        # No wallet to pay into: cash only. The paybill and account number are for paying offline.
        "takes_payments": bool(pay["account"]),
        "pay": pay,
        "destinations": [{"id": str(d.id), "title": d.title, "fare": str(_fare(d))} for d in destinations],
        "has_wallet": bool(_wallet(user)),
        "phone": user.phone,
    }


def _amount(raw):
    try:
        amount = Decimal(str(raw)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise AppFareError("Enter a valid amount")
    if amount < 1:
        raise AppFareError("Enter a valid amount")
    return amount


def _seats(raw):
    try:
        n = int(raw or 1)
    except (TypeError, ValueError):
        raise AppFareError("Enter the number of seats")
    if not 1 <= n <= MAX_SEATS:
        raise AppFareError(f"Pay for 1 to {MAX_SEATS} seats at a time")
    return n


def _mobile_phone(data, user):
    from core.phone_number_utils import get_telco_by_phone_number

    raw = str(data.get("phone") or user.phone or "").replace(" ", "").replace("+", "")
    telco, formatted = get_telco_by_phone_number(raw)
    if not formatted:
        raise AppFareError("Enter the M-Pesa / Airtel number to pay from")
    return formatted


def fare_out(p):
    return {
        "id": str(p.id),
        "reference": p.reference_number,
        "amount": str(p.amount),
        "status": p.status or "PENDING",
        "registration": p.vehicle.registration if p.vehicle_id else None,
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # "sacco": p.vehicle.entity.title if p.vehicle_id and p.vehicle.entity_id else None,
        "sacco": (run_by(p.vehicle) or None) if p.vehicle_id and p.vehicle.entity_id else None,
        "method": "WALLET" if p.payment_method and p.payment_method.title == WALLET_METHOD else "MOBILE",
        "seats": p.tickets.count(),
        "created": p.created.isoformat() if p.created else None,
    }


def _latest(vehicle, msisdns):
    return (models.TicketPayment.objects.filter(vehicle=vehicle, msisdn__in=[m for m in msisdns if m])
            .select_related("vehicle", "vehicle__entity", "payment_method").order_by("-created").first())


def _awaiting_otp(vehicle, wallet_transaction):
    """Wallet fare, step 1 done: JamboPay SMSed an OTP. The app sends the same request with it."""
    return {"status": "AWAITING_OTP", "wallet_transaction": wallet_transaction, "registration": vehicle.registration,
            "method": "WALLET", "message": f"Enter the OTP sent to your phone to pay {vehicle.registration}."}


def pay(user, data):
    from payments.models import PaymentMethods

    method = str(data.get("method") or "").upper()
    if method not in ("WALLET", "MOBILE"):
        raise AppFareError("Choose how to pay: your WaziPOS wallet or M-Pesa / Airtel")
    vehicle = _vehicle(data.get("code"))
    trip = current_trip(vehicle)
    destinations = _destinations(trip)
    # The passenger saw a fare; the conductor may have changed it since.
    if trip and trip.fare and data.get("fare") not in (None, "") and _amount(data["fare"]) != trip.fare:
        raise AppFareError(f"The fare is now KES {trip.fare:,.0f}. Find the vehicle again to pay.")

    # Wallet: step 1 (no wallet_transaction) -> JamboPay SMSes an OTP, reply status AWAITING_OTP;
    # step 2: the same request with {wallet_transaction, otp}.
    otp = str(data.get("otp") or "").strip()
    wallet_tx = str(data.get("wallet_transaction") or "").strip()
    if method == "WALLET":
        if not _wallet(user):
            raise AppFareError("Open your WaziPOS wallet first, or pay with M-Pesa / Airtel", ["NO_WALLET"])
        if wallet_tx and not otp:
            raise AppFareError("Enter the OTP sent to your phone")
        msisdn = None
    else:
        msisdn = _mobile_phone(data, user)
    mobile_method = None
    if method == "MOBILE":
        mobile_method = PaymentMethods.objects.filter(title="MOBILE MONEY").first()
        if not mobile_method:
            raise AppFareError("Mobile money is not available right now. Pay from your wallet.")

    if destinations:
        # Matatu on a route: tickets for the chosen destination (transport_utils.create_batched_tickets).
        from transport.transport_utils import create_batched_tickets

        destination = next((d for d in destinations if str(d.id) == str(data.get("destination") or "")), None)
        if not destination:
            raise AppFareError("Choose where you're going")
        seats = _seats(data.get("seats"))
        tickets = [
            {"trip": trip.id, "route": trip.route.id, "seat": "", "first_name": user.first_name or "N/A", "last_name": user.last_name or "N/A",
             "destination": destination.id, "identifier_type": "NationalId", "identifier_number": "N/A",
             "vehicle": vehicle.id, "passenger_phone": msisdn or user.phone or ""}
            for _ in range(seats)
        ]
        if method == "WALLET":
            payload = {"payment_method": _payment_method(WALLET_METHOD, offline=False).id, "payer": user,
                       "wallet_transaction": wallet_tx, "otp": otp, "mobile_money_phone": "", "tickets": tickets}
        else:
            payload = {"payment_method": mobile_method.id, "mobile_money_phone": msisdn, "tickets": tickets}
        errors, created, _ref = create_batched_tickets(payload, vehicle.owner)
        if errors and "OTP_REQUIRED" in errors:
            return _awaiting_otp(vehicle, _ref)
        if errors:
            raise AppFareError(str(errors[0]), [str(e) for e in errors])
    else:
        # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
        # # Boda / tuktuk (or a vehicle without a route): the amount the rider asks for.
        # from authentication.utils.utils import generate_reference_number
        #
        # amount = _amount(data.get("amount"))
        # END REPLACED
        # A trip with the conductor's own fare; else boda / tuktuk or no trip: the amount asked for.
        from authentication.utils.utils import generate_reference_number

        amount = (trip.fare * _seats(data.get("seats"))).quantize(Decimal("1")) if trip and trip.fare else _amount(data.get("amount"))
        reference = generate_reference_number(vehicle.entity, vehicle.owner)
        if method == "WALLET":
            from transport.utils.fare_payments import FareError, pay_from_wallet, start_wallet_fare

            try:
                if not wallet_tx:
                    return _awaiting_otp(vehicle, str(start_wallet_fare(user, vehicle, amount).id))
                pay_from_wallet(user, vehicle, amount, otp, reference, transaction=wallet_tx)
            except FareError as e:
                raise AppFareError(e.errors[0], e.errors)
        else:
            from transport.utils.fares import charge_fare, record_fare

            errors, result, row, telco = charge_fare(vehicle, amount, msisdn, reference)
            if errors:
                raise AppFareError(f"Payment not started: {errors[0]}", errors)
            # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            # record_fare(vehicle=vehicle, trip=None, amount=amount, reference=reference, payment_method=mobile_method,
            record_fare(vehicle=vehicle, trip=trip, amount=amount, reference=reference, payment_method=mobile_method,
                        status="PENDING", owner=vehicle.owner, entity=vehicle.entity, row=row, psp_result=result, telco=telco,
                        msisdn=msisdn)

    payment = _latest(vehicle, [msisdn] if msisdn else [user.phone] + _phone_candidates(user.phone or ""))
    out = fare_out(payment) if payment else {"status": "PENDING", "registration": vehicle.registration, "method": method}
    out["message"] = (
        f"Check your phone and enter your M-Pesa / Airtel PIN to pay {vehicle.registration}."
        if method == "MOBILE" else f"Paid to {vehicle.registration} from your wallet. Safe journey!"
    )
    return out


def my_fares(user, limit=20):
    phones = [p for p in {user.phone, *_phone_candidates(user.phone or "")} if p]
    if not phones:
        return []
    rows = (models.TicketPayment.objects.filter(msisdn__in=phones)
            .select_related("vehicle", "vehicle__entity", "payment_method").order_by("-created")[:limit])
    return [fare_out(p) for p in rows]
