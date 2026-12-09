from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
from decouple import config

from transport.models import Vehicles, SaccoPersonnelAccount,TicketPayment, SaccoPersonnel
from authentication.utils.utils import generate_reference_number
from core.phone_number_utils import get_telco_by_phone_number
import json
# from intergrations.jambopay.jambopay_mobile_checkout import jambopay_mobile_checkout
from payments.models import PaymentMethods, UserAccounts

def get_matatu_details(splitted):
    registration = splitted[1]
    formatted_registration = registration.replace(" ","").strip().upper()
    if Vehicles.objects.filter(registration=formatted_registration).exists():
        vehicle=Vehicles.objects.filter(registration=formatted_registration).first()
        return vehicle
    else:
        return None

def pay_boda_fare_1(splitted,msisdn):
    # response = "CON Enter motocycle/tuktuk registration \n"
    response = "CON Enter the motorcycle / tuktuk pay number\nor its registration:"
    return response

def _boda(splitted):
    from transport.utils.fare_payments import vehicle_for_code

    return vehicle_for_code(splitted[1]) if len(splitted) > 1 else None


def _boda_amount(raw):
    try:
        amount = round(float(raw), 2)
    except (TypeError, ValueError):
        return None
    return amount if amount >= 1 else None


def pay_boda_fare_2(splitted, msisdn):
    vehicle = _boda(splitted)
    if not vehicle:
        return "END No motorcycle / tuktuk with this number"
    return f"CON Pay {vehicle.registration}\nEnter amount to pay:"


def pay_boda_fare_3(splitted, msisdn):
    """Wallet holders: JamboPay SMSes an OTP, asked for next. Others: paybill to the vehicle wallet (or an M-Pesa prompt)."""
    from transport.utils.fare_payments import FareError, payer_wallet, paybill_instructions, remember_ussd_fare, start_wallet_fare
    from transport.utils.fares import charge_fare, record_fare

    vehicle = _boda(splitted)
    amount = _boda_amount(splitted[2])
    if not vehicle:
        return "END No motorcycle / tuktuk with this number"
    if not amount:
        return "END Enter a valid amount"
    payer, wallet = payer_wallet(msisdn)
    if wallet:
        try:
            remember_ussd_fare(msisdn, start_wallet_fare(payer, vehicle, amount))
        except FareError as e:
            return f"END Not started: {e.errors[0]}"
        return f"CON Pay KES {amount:,.0f} to {vehicle.registration} from your WaziPOS wallet\nEnter the OTP sent to you by SMS:"
    instructions = paybill_instructions(vehicle, amount)
    if instructions:
        return instructions
    # The vehicle has no wallet: M-Pesa prompt (collected for it by WaziPOS).
    payment_method = PaymentMethods.objects.filter(title="MOBILE MONEY").first()
    if not payment_method:
        return "END Mobile money is not available right now"
    reference_number = generate_reference_number(vehicle.entity, vehicle.owner)
    telco, formatted_phone_number = get_telco_by_phone_number(msisdn)
    errors, result_json, row, telco = charge_fare(vehicle, amount, formatted_phone_number, reference_number)
    if errors:
        return f"END Payment not started: {errors[0]}"
    record_fare(vehicle=vehicle, trip=None, amount=amount, reference=reference_number, payment_method=payment_method,
                status="PENDING", owner=vehicle.owner, entity=vehicle.entity, row=row, psp_result=result_json, telco=telco,
                msisdn=formatted_phone_number)
    return f"END Pay KES {amount:,.0f} to {vehicle.registration}: enter your M-Pesa PIN when prompted."


def pay_boda_fare_4(splitted, msisdn):
    """3*code*amount*otp: the passenger's wallet pays the vehicle wallet."""
    from transport.utils.fare_payments import FareError, pay_from_wallet, payer_wallet, ussd_fare_transaction

    vehicle = _boda(splitted)
    amount = _boda_amount(splitted[2])
    payer, wallet = payer_wallet(msisdn)
    if not vehicle or not amount or not wallet:
        return "END Invalid choice"
    reference_number = generate_reference_number(vehicle.entity, vehicle.owner)
    try:
        pay_from_wallet(payer, vehicle, amount, splitted[3], reference_number, transaction=ussd_fare_transaction(msisdn))
    except FareError as e:
        return f"END Not paid: {e.errors[0]}"
    return f"END KES {amount:,.0f} paid to {vehicle.registration}. Thank you!"
