# transport/utils/vehicle_money.py
#
# Money out of a vehicle's own JamboPay wallet (its Vehicle Collection Account):
#   vehicle_payout()            the VehicleCollectionTo{Airtel,Mpesa,Bank,Till,Paybill}
#                               API actions (same request fields as before)
#   pay_vehicle_subscription()  CreateVehicleSubscriptionPayment: the vehicle wallet pays
#                               the sacco's subscription account
# Both go through payments/utils/user_wallets.send_from_account + authorize_send and
# need the wallet holder's PIN ("pin"). A vehicle has ONE account for collecting and
# paying out (its Vehicle Collection Account); only its holder can move money. PINs are
# never logged.

import uuid
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.utils import timezone

from transport import models
from transport.utils.collection_accounts import collection_account_of
from utils.logging import create_log

SCHEDULE_DAYS = {"DAILY": 1, "WEEKLY": 7, "MONTHLY": 30, "BIANNUALLY": 182, "ANNUALLY": 365}


def _uw():
    from payments.utils import user_wallets

    return user_wallets


def _amount(raw):
    try:
        amount = Decimal(str(raw)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return amount if amount >= 10 else None


def _vehicle_by_registration(data):
    reg = str(data.get("vehicle_registration") or "").replace(" ", "").upper()
    return models.Vehicles.objects.select_related("administrator__user").filter(registration=reg, is_active="true").first() if reg else None


def vehicle_wallet(vehicle, user):
    """
    (account_number, error). A vehicle has ONE account for collecting and paying out:
    its Vehicle Collection Account. The caller must hold it (their PIN releases it).
    """
    own = collection_account_of(vehicle)
    if not own:
        if str(getattr(vehicle, "service_scope", "")).upper() == "INTERCITY":
            return None, f"{vehicle.registration}'s fares go to {vehicle.entity.title}'s collection wallet; the sacco pays out from it."
        return None, f"{vehicle.registration} has no collection account yet. Open it first (OpenVehicleCollectionAccount)."
    holder_id = own.holder_id or getattr(getattr(vehicle.administrator, "user", None), "pk", None)
    if holder_id != user.pk:
        return None, f"Only the holder of {vehicle.registration}'s collection account can pay out from it"
    return own.account_number, None


# action -> (kind, number field, extra field)
PAYOUT_FIELDS = {
    "AIRTEL": ("MOBILE", "airtel_account_number", None),
    "MPESA": ("MOBILE", "mpesa_account_number", None),
    "BANK": ("BANK", "bank_account", "bank_code"),
    "TILL": ("TILL", "till_number", None),
    "PAYBILL": ("PAYBILL", "account_number", "paybill_number"),
}


def vehicle_payout(data, user, channel):
    """Returns (errors, result) like the old vehicle_collection_to_* helpers."""
    uw = _uw()
    vehicle = _vehicle_by_registration(data)
    if not vehicle:
        return ["No vehicle exists with this registration number"], None
    account_from, problem = vehicle_wallet(vehicle, user)
    if problem:
        return [problem], None
    amount = _amount(data.get("amount"))
    if amount is None:
        return ["Enter an amount of at least KES 10"], None
    kind, number_field, extra_field = PAYOUT_FIELDS[channel]
    number = str(data.get(number_field) or "").strip()
    ref = str(data.get(extra_field) or "").strip() if extra_field else None
    if kind == "MOBILE":
        telco, number = uw._msisdn(number)
        expected = "AIRTELMONEY" if channel == "AIRTEL" else "MPESA"
        if telco != expected:
            return [f"Enter a valid {'Airtel Money' if channel == 'AIRTEL' else 'M-Pesa'} number"], None
    elif not number or (kind in ("TILL", "PAYBILL") and not (ref or number).isdigit()):
        return ["Check the account details"], None
    pin = data.get("pin") or data.get("wallet_pin")
    if not pin:
        return ["Enter the wallet PIN"], None
    balance = uw.account_balance(account_from)
    if balance is not None and balance < amount:
        return [f"Insufficient balance: KES {balance:,.0f}"], None
    reference = f"WZVP{uuid.uuid4().hex[:16].upper()}"
    narration = str(data.get("narration") or f"{vehicle.registration} collections")[:60]
    try:
        psp_ref = uw.send_from_account(account_from, amount, kind, number, ref, reference, narration)
        uw.authorize_send(kind, psp_ref, pin)
    except uw.WalletError as e:
        create_log("warning", f"Vehicle payout {reference} for {vehicle.registration} failed: {e.errors}")
        return list(e.errors), None
    create_log("info", f"Vehicle payout {reference}: KES {amount} {kind} from {account_from} ({vehicle.registration})")
    return [], {"ref": psp_ref, "reference_number": reference, "amount": str(amount), "account_from": account_from, "status": "PENDING"}


def pay_vehicle_subscription(data, user):
    """
    {subscription, vehicle, pin}: the vehicle wallet pays the sacco subscription account
    (a JamboPay wallet transfer). One valid payment per vehicle and subscription at a time.
    """
    from transport.transport_validators import validate_sacco_subscription, validate_vehicle

    uw = _uw()
    if not data.get("subscription"):
        return ["Subscription ID is required"], None
    if not data.get("vehicle"):
        return ["Vehicle ID is required"], None
    subscription = validate_sacco_subscription(data["subscription"], user)
    vehicle = validate_vehicle(data["vehicle"])
    days = SCHEDULE_DAYS.get(str(subscription.schedule or "").upper())
    if not days:
        return [f"Subscription schedule {subscription.schedule} is not supported"], None
    now = timezone.now()
    # Checked BEFORE any money moves, and per vehicle + subscription (it was global).
    if models.SaccoSubscriptionPayment.objects.filter(vehicle=vehicle, sacco_subscription=subscription, validity_expiry_date__gte=now).exclude(status="FAILED").exists():
        return [f"{vehicle.registration} already has a valid {subscription} payment"], None
    per_crew = str(subscription.per_crew).lower() == "true"
    amount = Decimal(str(subscription.amount)) * (Decimal(vehicle.crew_members.count() or 1) if per_crew else 1)
    if not subscription.account_number:
        return ["The sacco has no account set for this subscription"], None
    account_from, problem = vehicle_wallet(vehicle, user)
    if problem:
        return [problem], None
    pin = data.get("pin") or data.get("wallet_pin")
    if not pin:
        return ["Enter the wallet PIN"], None
    balance = uw.account_balance(account_from)
    if balance is not None and balance < amount:
        return [f"Insufficient balance to pay {amount:,.0f} for {vehicle.registration}. Account {account_from} has {balance:,.0f}"], None
    reference = f"WZVS{uuid.uuid4().hex[:16].upper()}"
    try:
        psp_ref = uw.send_from_account(account_from, amount, "WALLET", subscription.account_number, None, reference, f"{vehicle.registration} {subscription}"[:60])
        uw.authorize_send("WALLET", psp_ref, pin)
    except uw.WalletError as e:
        return list(e.errors), None
    payment = models.SaccoSubscriptionPayment.objects.create(
        vehicle=vehicle, sacco_subscription=subscription, amount=amount,
        account_from=account_from, account_to=subscription.account_number,
        reference_number=reference, psp_reference_number=psp_ref[:50], status="PENDING",
        validity_days=days, validity_expiry_date=now + timedelta(days=days), entity=subscription.entity,
        # Paid straight into the sacco's account: the payout ledger must not pay it again.
        is_settled=True,
    )
    return [], payment
