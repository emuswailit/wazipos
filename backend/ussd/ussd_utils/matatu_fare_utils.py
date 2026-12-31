from transport.models import Vehicles, Trip, Destinations
from payments.models import PaymentMethods,JambopayAccounts
from transport.transport_utils import create_batched_tickets
from transport.utils.freelance import label

def get_matatu_details_by_registration(splitted):
    registration = splitted[1]
    formatted_registration = registration.replace(" ","").strip().upper()
    if Vehicles.objects.filter(registration=formatted_registration).exists():
        vehicle=Vehicles.objects.filter(registration=formatted_registration).first()
        return vehicle
    else:
        return None
    
def get_matatu_details_by_till(splitted):
    till = splitted[1]
    formatted_till = till.replace(" ","").strip().upper()
    print("fortill", formatted_till)
    if JambopayAccounts.objects.filter(account_number=formatted_till).exists():
        account=JambopayAccounts.objects.filter(account_number=formatted_till).first()
        print("account", account)
        if  Vehicles.objects.filter(collector=account.holder).exists():
            vehicle=Vehicles.objects.filter(collector=account.holder).first()
        return vehicle, account
    else:
        return None, None
    
def get_current_vehicle_trip(vehicle):
    trip = None
    if Trip.objects.filter(vehicle=vehicle, is_active="true").exists():
        trip = Trip.objects.filter(vehicle=vehicle, is_active="true").first()
        return trip
    else:
        return None
    
def get_route_destinations(route):
    if Destinations.objects.filter(route=route).exists():
        destinations = Destinations.objects.filter(route=route).all()
        return destinations
    else:
        return None
    
    # Pay matatu fare using number plate
# def pay_matatu_fare_1(splitted,msisdn):
#     response = "CON Enter vehicle plate number \n"
#     return response


# def pay_matatu_fare_2(splitted,msisdn):
#     vehicle = get_matatu_details(splitted)
#     if vehicle:
#         current_trip = get_current_vehicle_trip(vehicle)
#         if current_trip:
#             destinations = get_route_destinations(current_trip.route)
#             response = f"CON {vehicle.registration}: {vehicle.entity.title} \n"
#             response += f"{current_trip.route.title} \n"
#             response += f"Select origin/destination \n"
#             if len(destinations)>0:
#                 for index, val in enumerate(destinations):             
#                     response +=f"{str(index+1)}. {val.title}\n"
#         else:
#             response +="Vehicle has no active trip"
#     else:
#         response = "No such vehicle"
#     return response

# def pay_matatu_fare_3(splitted,msisdn):
#     vehicle = get_matatu_details(splitted)
#     response = f"CON {vehicle.registration}: {vehicle.entity.title} \n"
#     response +="Enter commuter first name, last name and ID/Passport separated by comma"
#     return response



def get_passenger_details(splitted,):
    passenger_details_str = splitted[3]
    passenger_details = passenger_details_str.split(",")
    return passenger_details


# def pay_matatu_fare_3(splitted,msisdn):
#     selected_destination_index = int(splitted[2])-1
#     destinations= None
#     vehicle = get_matatu_details(splitted)
#     current_trip = get_current_vehicle_trip(vehicle)
#     if current_trip:
#             destinations = get_route_destinations(current_trip.route)
#     selected_destination = destinations[selected_destination_index]
#     print("selected_destination",selected_destination)
#     response = f"CON {vehicle.registration}: {vehicle.entity.title} \n"
#     response += f"Important for insurance purposes \n"
#     response +="Enter commuter first name, last name and ID/Passport separated by comma"
#     return response

# def pay_matatu_fare_4(splitted, msisdn):
    payment_method = None
    passenger_details = get_passenger_details(splitted)
    selected_destination_index = int(splitted[2])-1
    vehicle = get_matatu_details_by_registration(splitted)
    current_trip = get_current_vehicle_trip(vehicle)
    if current_trip:
            destinations = get_route_destinations(current_trip.route)
    selected_destination = destinations[selected_destination_index]

    if PaymentMethods.objects.filter(title="MOBILE MONEY").exists():
        payment_method =PaymentMethods.objects.filter(title="MOBILE MONEY").first()

    data = {
        "action": "CreateBatchedTickets",
        "mobile_money_phone": msisdn,
        "jambopay_wallet_phone": "",
        "payment_method": payment_method.id,
        "tickets": [
            {
                "trip": current_trip.id,
                "route": current_trip.route.id,
                "seat": "",
                "first_name": passenger_details[0],
                "last_name": passenger_details[1],
                "destination": selected_destination.id,
                "identifier_type": "NationalId",
                "identifier_number": passenger_details[2],
                "vehicle": vehicle.id,
                "passenger_phone": msisdn
            }
        ]
    }

    result = create_batched_tickets(data, vehicle.owner)
    print("result", result)
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # response = f"END Payment for {vehicle.registration}: {vehicle.entity.title} initiated\n "
    response = f"END Payment for {label(vehicle)} initiated\n "
    response += "Enter pin to complete transaction when propted"
    return response




# Pay matatu fare using user account

def pay_matatu_fare1_1(splitted,msisdn):
    response = "CON Enter till number \n"
    return response

def pay_matatu_fare1_2(splitted,msisdn):
    vehicle, account = get_matatu_details_by_till(splitted)
    if vehicle and account:
        current_trip = get_current_vehicle_trip(vehicle)
        if current_trip:
            destinations = get_route_destinations(current_trip.route)
            # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            # response = f"CON {vehicle.registration}: {vehicle.entity.title} \n"
            response = f"CON {label(vehicle)} \n"
            response += f"{current_trip.route.title} \n"
            response += f"Select origin/destination \n"
            if len(destinations)>0:
                for index, val in enumerate(destinations):             
                    response +=f"{str(index+1)}. {val.title}\n"
        else:
            response ="END Vehicle has no active trip"
    else:
        response = "END No such vehicle"
    return response

def pay_matatu_fare1_3(splitted,msisdn):
    selected_destination_index = int(splitted[2])-1
    destinations= None
    vehicle,account = get_matatu_details_by_till(splitted)
    current_trip = get_current_vehicle_trip(vehicle)
    if current_trip:
            destinations = get_route_destinations(current_trip.route)
    selected_destination = destinations[selected_destination_index]
    print("selected_destination",selected_destination)
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # response = f"CON {vehicle.registration}: {vehicle.entity.title} \n"
    response = f"CON {label(vehicle)} \n"
    response += f"Important for insurance purposes \n"
    response +="Enter commuter first name, last name and ID/Passport separated by comma"
    return response


def pay_matatu_fare1_4(splitted, msisdn):
    payment_method = None
    passenger_details = get_passenger_details(splitted)
    selected_destination_index = int(splitted[2])-1
    vehicle, account = get_matatu_details_by_till(splitted)
    current_trip = get_current_vehicle_trip(vehicle)
    if current_trip:
        destinations = get_route_destinations(current_trip.route)
        selected_destination = destinations[selected_destination_index]

        if PaymentMethods.objects.filter(title="MOBILE MONEY").exists():
            payment_method =PaymentMethods.objects.filter(title="MOBILE MONEY").first()

            data = {
                "action": "CreateBatchedTickets",
                "mobile_money_phone": msisdn,
                "jambopay_wallet_phone": "",
                "payment_method": payment_method.id,
                "tickets": [
                    {
                        "trip": current_trip.id,
                        "route": current_trip.route.id,
                        "seat": "",
                        "first_name": passenger_details[0],
                        "last_name": passenger_details[1],
                        "destination": selected_destination.id,
                        "identifier_type": "NationalId",
                        "identifier_number": passenger_details[2],
                        "vehicle": vehicle.id,
                        "passenger_phone": msisdn
                    }
                ]
            }
            try:
                result = create_batched_tickets(data, vehicle.owner)
                print("result", result)
                if result:
                    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                    # response = f"END Payment for {vehicle.registration}: {vehicle.entity.title} initiated\n "
                    response = f"END Payment for {label(vehicle)} initiated\n "
                    response += "Enter pin to complete transaction when propted"
                    return response
                else:
                    response =  "END An error occurred. Please try again"
                    return response
            except Exception as e:
                response = str(e)
                return response
    else:
        response= "END No trip details"
        return response


def pay_matatu_fare2_1(splitted,msisdn):
    # The pay number shown in the vehicle: its collection wallet account number (or registration).
    response = "CON Enter the vehicle's pay number\n(shown in the vehicle) or its registration:"
    return response

class TripFare:
    """The fare the conductor set for the whole trip, listed like a route's stop."""

    route = None

    def __init__(self, trip):
        self.title, self.fare = trip.label, trip.fare


def _matatu_context(splitted):
    """(vehicle, trip, destinations) for 1*code*... (code: vehicle wallet number, till or registration)."""
    from transport.utils.fare_payments import vehicle_for_code

    vehicle = vehicle_for_code(splitted[1]) if len(splitted) > 1 else None
    trip = get_current_vehicle_trip(vehicle) if vehicle else None
    # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    # destinations = list(get_route_destinations(trip.route)) if trip and trip.route_id else []
    if trip and trip.fare:
        return vehicle, trip, [TripFare(trip)]
    destinations = list(get_route_destinations(trip.route) or []) if trip and trip.route_id else []
    return vehicle, trip, destinations


def _selected(destinations, raw):
    try:
        i = int(raw) - 1
    except (TypeError, ValueError):
        return None
    return destinations[i] if 0 <= i < len(destinations) else None


def _fare(destination):
    from core.time_utils import it_is_route_peak

    if isinstance(destination, TripFare):
        return float(destination.fare)
    try:
        peak = it_is_route_peak(destination.route)
    except Exception:  # noqa: BLE001
        peak = False
    return float(destination.fare_peak if peak and destination.fare_peak else destination.fare)


def pay_matatu_fare2_2(splitted, msisdn):
    vehicle, trip, destinations = _matatu_context(splitted)
    if not vehicle:
        return "END No such vehicle"
    if not trip:
        return "END Vehicle has no active trip"
    if not destinations:
        return "END This route has no destinations set"
    # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    # lines = [f"CON {vehicle.registration}: {vehicle.entity.title}", trip.route.title, "Select destination:"]
    # lines += [f"{i + 1}. {d.title}" for i, d in enumerate(destinations)]
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # lines = [f"CON {vehicle.registration}: {vehicle.entity.title}", trip.label, "Select destination:"]
    lines = [f"CON {label(vehicle)}", trip.label, "Select destination:"]
    lines += [f"{i + 1}. {d.title} KES {_fare(d):,.0f}" for i, d in enumerate(destinations)]
    return "\n".join(lines)


def pay_matatu_fare2_3(splitted, msisdn):
    vehicle, trip, destinations = _matatu_context(splitted)
    if not vehicle or not trip:
        return "END Vehicle has no active trip"
    if not _selected(destinations, splitted[2]):
        return "END Invalid destination"
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # return f"CON {vehicle.registration}: {vehicle.entity.title}\nEnter number of tickets to pay for:"
    return f"CON {label(vehicle)}\nEnter number of tickets to pay for:"


def has_wallet(vehicle):
    from transport.utils.fares import fare_destination

    return bool(fare_destination(vehicle)[0])


def _tickets_for(vehicle, trip, destination, count, msisdn):
    return [
        {
            "trip": trip.id, "route": trip.route.id, "seat": "", "first_name": "N/A", "last_name": "N/A",
            "destination": destination.id, "identifier_type": "NationalId", "identifier_number": "N/A",
            "vehicle": vehicle.id, "passenger_phone": msisdn,
        }
        for _ in range(count)
    ]


def _count(raw):
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return None
    return n if 1 <= n <= 20 else None


def pay_matatu_fare2_4(splitted, msisdn):
    """Wallet holders: JamboPay SMSes an OTP, asked for next. Others: paybill to the vehicle wallet (or an M-Pesa prompt)."""
    from transport.utils.fare_payments import FareError, payer_wallet, paybill_instructions, remember_ussd_fare, start_wallet_fare

    vehicle, trip, destinations = _matatu_context(splitted)
    if not vehicle or not trip:
        return "END Vehicle has no active trip"
    destination = _selected(destinations, splitted[2])
    count = _count(splitted[3])
    if not destination or not count:
        return "END Invalid choice"
    total = _fare(destination) * count
    payer, wallet = payer_wallet(msisdn)
    if wallet:
        try:
            remember_ussd_fare(msisdn, start_wallet_fare(payer, vehicle, total))
        except FareError as e:
            return f"END Not started: {e.errors[0]}"
        return f"CON Pay KES {total:,.0f} to {vehicle.registration} from your WaziPOS wallet\nEnter the OTP sent to you by SMS:"
    instructions = paybill_instructions(vehicle, total)
    if instructions:
        return instructions
    if not has_wallet(vehicle):
        return f"END {vehicle.registration} can't take M-Pesa through WaziPOS yet. Pay the fare in cash."
    # The paybill number isn't set: an M-Pesa prompt into the vehicle's wallet.
    method = PaymentMethods.objects.filter(title="MOBILE MONEY").first()
    if not method:
        return "END Mobile money is not available right now"
    if isinstance(destination, TripFare):
        from authentication.utils.utils import generate_reference_number, use_reference_number
        from transport.utils.fares import charge_fare, record_fare

        reference = generate_reference_number(vehicle.entity, vehicle.owner)
        use_reference_number(reference)
        errors, result, row, telco = charge_fare(vehicle, total, msisdn, reference)
        if errors:
            return f"END Payment not started: {errors[0]}"
        record_fare(vehicle=vehicle, trip=trip, amount=total, reference=reference, payment_method=method, status="PENDING",
                    owner=vehicle.owner, entity=vehicle.entity, row=row, psp_result=result, telco=telco, msisdn=msisdn)
        return f"END Pay KES {total:,.0f} for {vehicle.registration}: enter your M-Pesa PIN when prompted."
    errors, tickets, ref = create_batched_tickets(
        {"mobile_money_phone": msisdn, "payment_method": method.id, "tickets": _tickets_for(vehicle, trip, destination, count, msisdn)},
        vehicle.owner,
    )
    if errors:
        return f"END Payment not started: {errors[0]}"
    return f"END Pay KES {total:,.0f} for {vehicle.registration}: enter your M-Pesa PIN when prompted."


def pay_matatu_fare2_5(splitted, msisdn):
    """1*code*destination*tickets*otp: the passenger's wallet pays the vehicle wallet."""
    from transport.utils.fare_payments import WALLET_METHOD, _payment_method, payer_wallet, ussd_fare_transaction

    vehicle, trip, destinations = _matatu_context(splitted)
    if not vehicle or not trip:
        return "END Vehicle has no active trip"
    destination = _selected(destinations, splitted[2])
    count = _count(splitted[3])
    payer, wallet = payer_wallet(msisdn)
    if not destination or not count or not wallet:
        return "END Invalid choice"
    if isinstance(destination, TripFare):
        from authentication.utils.utils import generate_reference_number, use_reference_number
        from transport.utils.fare_payments import FareError, pay_from_wallet

        total = _fare(destination) * count
        reference = generate_reference_number(vehicle.entity, vehicle.owner)
        use_reference_number(reference)
        try:
            pay_from_wallet(payer, vehicle, total, splitted[4], reference, trip=trip, transaction=ussd_fare_transaction(msisdn) or "")
        except FareError as e:
            return f"END Not paid: {e.errors[0]}"
        return f"END KES {total:,.0f} sent to {vehicle.registration}. Safe journey!"
    method = _payment_method(WALLET_METHOD, offline=False)
    errors, tickets, ref = create_batched_tickets(
        {"payment_method": method.id, "payer": payer, "otp": splitted[4], "wallet_transaction": ussd_fare_transaction(msisdn) or "",
         "mobile_money_phone": "",
         "tickets": _tickets_for(vehicle, trip, destination, count, msisdn)},
        vehicle.owner,
    )
    if errors:
        return f"END Not paid: {errors[0]}"
    return f"END KES {_fare(destination) * count:,.0f} paid to {vehicle.registration}. {count} ticket{'s' if count > 1 else ''}. Safe journey!"
