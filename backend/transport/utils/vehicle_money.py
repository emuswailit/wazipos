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

SCHEDULE_DAYS = {"DAILY": 1, "WEEKLY": 7, "MONTHLY": 30, "BIANNUALLY": 182, "ANNUALLY": 365, "ONCE": 36500}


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
    from transport.utils.collection_accounts import rider_of, rider_paid

    if rider_paid(vehicle):
        # A boda's money is in its rider's own wallet: only the rider uses it.
        from payments.models import UserWallets

        rider = rider_of(vehicle)
        if rider is None or rider.pk != user.pk:
            return None, f"{vehicle.registration}'s fares go to its rider's own wallet: only the rider can use it"
        wallet = UserWallets.objects.filter(user=user, status=UserWallets.Status.ACTIVE).exclude(account_number=None).first()
        if not wallet:
            return None, "Open your WaziPOS wallet first"
        return wallet.account_number, None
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
    from payments.utils.payout_core import new_order_id

    reference = new_order_id(vehicle.entity, user, fallback_prefix="WZVP")
    narration = str(data.get("narration") or f"{vehicle.registration} collections")[:60]
    try:
        psp_ref = uw.send_from_account(account_from, amount, kind, number, ref, reference, narration)
        uw.authorize_send(kind, psp_ref, pin)
    except uw.WalletError as e:
        create_log("warning", f"Vehicle payout {reference} for {vehicle.registration} failed: {e.errors}")
        return list(e.errors), None
    create_log("info", f"Vehicle payout {reference}: KES {amount} {kind} from {account_from} ({vehicle.registration})")
    return [], {"ref": psp_ref, "reference_number": reference, "amount": str(amount), "account_from": account_from, "status": "PENDING"}


def subscription_amount(subscription, vehicle):
    """What one period costs: the repayment amount (else principal + interest), per crew member if set."""
    base = Decimal(str(subscription.repayment_amount or 0))
    if base <= 0:
        base = Decimal(str(subscription.principal_amount or 0)) + Decimal(str(subscription.interest_amount or 0))
    per_crew = str(subscription.per_crew).lower() == "true"
    return (base * (Decimal(vehicle.crew_members.count() or 1) if per_crew else 1)).quantize(Decimal("1"))


def _subscriptions_for(vehicle):
    """The vehicle's sacco subscriptions: the ones it is on, else every active one of its sacco."""
    own = vehicle.sacco_subscriptions.filter(is_active="true")
    return own if own.exists() else models.SaccoSubscription.objects.filter(entity=vehicle.entity, is_active="true")


def _paid_until(vehicle, subscription):
    """The last day already paid for (a successful / settled payment, or one still going through)."""
    row = (
        models.SaccoSubscriptionPayment.objects.filter(vehicle=vehicle, sacco_subscription=subscription)
        .exclude(status="FAILED").order_by("-valid_to").first()
    )
    return row.valid_to if row else None


def pay_vehicle_subscription(data, user):
    """
    {subscription, vehicle, pin}: the sacco subscription for one period, paid into the sacco's
    collection wallet (a JamboPay wallet transfer released with the payer's PIN) from
      - a boda: its RIDER's own WaziPOS wallet (only the rider can pay);
      - other vehicles: the vehicle's collection wallet (only its holder can pay).
    The period starts the day after the last one paid (else today). Paid straight to the
    sacco, so the payout ledger never pays it again; JamboPay's confirmation marks it SETTLED
    (transport/tasks.check_sacco_subscription_payment_status).
    """
    from transport.utils.collection_accounts import entity_collection_account, schedule_entity_collection_account

    uw = _uw()
    vehicle = models.Vehicles.objects.select_related("entity", "driver__user", "administrator__user", "owner", "collector").filter(
        id=str(data.get("vehicle") or "")
    ).first() if data.get("vehicle") else None
    if not vehicle:
        return ["Pick the vehicle"], None
    subscription = models.SaccoSubscription.objects.filter(
        id=str(data.get("subscription") or ""), entity=vehicle.entity, is_active="true"
    ).first() if data.get("subscription") else None
    if not subscription:
        return [f"That isn't one of {vehicle.entity.title}'s subscriptions"], None
    days = SCHEDULE_DAYS.get(str(subscription.schedule or "").upper())
    if not days:
        return [f"Subscription schedule {subscription.schedule} is not supported"], None
    amount = subscription_amount(subscription, vehicle)
    if amount <= 0:
        return [f"{subscription.title} has no amount set"], None
    today = timezone.localdate()
    paid_to = _paid_until(vehicle, subscription)
    if paid_to and paid_to - today >= timedelta(days=days):
        return [f"{vehicle.registration}'s {subscription.title} is already paid up to {paid_to:%d %b %Y}"], None
    sacco_wallet = entity_collection_account(vehicle.entity)
    if not sacco_wallet:
        schedule_entity_collection_account(vehicle.entity)
        return [f"{vehicle.entity.title}'s collection wallet isn't open yet. Try again shortly."], None
    account_from, problem = vehicle_wallet(vehicle, user)
    if problem:
        return [problem], None
    pin = data.get("pin") or data.get("wallet_pin")
    if not pin:
        return ["Enter the wallet PIN"], None
    balance = uw.account_balance(account_from)
    if balance is not None and balance < amount:
        return [f"Insufficient balance to pay KES {amount:,.0f}. Your wallet has KES {balance:,.0f}"], None
    from payments.utils.payout_core import new_order_id

    reference = new_order_id(vehicle.entity, user, fallback_prefix="WZVS")
    try:
        psp_ref = uw.send_from_account(account_from, amount, "WALLET", sacco_wallet.entity_account_number, None, reference,
                                       f"{vehicle.registration} {subscription.title}"[:60])
        uw.authorize_send("WALLET", psp_ref, pin)
    except uw.WalletError as e:
        return list(e.errors), None
    valid_from = (paid_to + timedelta(days=1)) if paid_to and paid_to >= today else today
    payment = models.SaccoSubscriptionPayment.objects.create(
        vehicle=vehicle, sacco_subscription=subscription, amount=amount, owner=user,
        reference_number=reference, psp_reference_number=str(psp_ref)[:50], currency="KES", status="PENDING",
        narrative=f"From {account_from} to {vehicle.entity.title}'s collection wallet",
        validity_days=days, valid_from=valid_from, valid_to=valid_from + timedelta(days=days - 1), entity=vehicle.entity,
        # Paid straight into the sacco's wallet: the payout ledger must not pay it again.
        is_settled=True,
    )
    create_log("info", f"Sacco subscription {reference}: KES {amount} from {account_from} for {vehicle.registration}")
    return [], payment


def rider_dues(user):
    """
    GetMyBodaDues: for each bike the rider rides, its sacco's subscriptions — what one
    period costs, how often, paid up to when, and whether one is due now.
    """
    from payments.models import UserWallets

    today = timezone.localdate()
    bikes = models.Vehicles.objects.filter(vehicle_type="Bodaboda", is_active="true", driver__user=user).select_related("entity")
    wallet = UserWallets.objects.filter(user=user, status=UserWallets.Status.ACTIVE).exclude(account_number=None).first()
    out = []
    for v in bikes:
        for sub in _subscriptions_for(v):
            paid_to = _paid_until(v, sub)
            out.append({
                "vehicle": str(v.id), "registration": v.registration, "sacco": v.entity.title,
                "subscription": str(sub.id), "title": sub.title, "schedule": sub.schedule,
                "amount": str(subscription_amount(sub, v)),
                "paid_to": paid_to.isoformat() if paid_to else None,
                "due": paid_to is None or paid_to < today,
            })
    return {"wallet": wallet.account_number if wallet else None, "dues": out}
