# transport/utils/fare_payments.py
#
# How passengers pay matatu and boda fares into a vehicle's one account (its Vehicle
# Collection Account):
#
#   Has a WaziPOS wallet   -> pay_from_wallet(): wallet-to-wallet transfer from the
#                             passenger's wallet straight into the vehicle wallet, in
#                             two steps: start_wallet_fare() (JamboPay SMSes the
#                             passenger an OTP), then pay_from_wallet(..., otp,
#                             transaction=...) releases it and records the fare.
#   No wallet              -> paybill_instructions(): pay by Lipa na M-Pesa to the WaziPOS
#                             paybill (.env WAZIPOS_MPESA_PAYBILL) with the vehicle wallet
#                             account number as the account number.
#                             capture_paybill_payment() records it when M-Pesa confirms it
#                             (payments/views.py C2B confirmation): an offline fare payment
#                             mapped to the vehicle, its current trip and its wallet.
#   Vehicle without a wallet (intercity that opted out) -> STK push as before.
#
# Every fare is a transport.TicketPayment tied to the vehicle and its collection account.

from transport.utils.fare_wallet_fields import fare_kwargs  # wallet links only once the fields exist
from decimal import Decimal, InvalidOperation

from decouple import config
from django.db import transaction

from transport import models
from transport.utils.collection_accounts import collection_account_of
from transport.utils.fares import fare_destination, record_fare
from utils.logging import create_log

WALLET_METHOD = "JAMBOPAY WALLET"
PAYBILL_METHOD = "LIPA NA MPESA"


class FareError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def paybill_number():
    return str(config("WAZIPOS_MPESA_PAYBILL", default="") or "").strip()


def _payment_method(title, offline):
    """The PaymentMethods row by title, created on first use."""
    from payments.models import PaymentMethods

    method = PaymentMethods.objects.filter(title=title).first()
    if method:
        return method
    from authentication.models import Entities, Users

    owner = Users.objects.filter(is_superuser=True).order_by("date_joined").first() or Users.objects.filter(is_staff=True).first()
    entity = Entities.objects.filter(entity_type__iexact="Default").first()
    if not owner or not entity:
        return None
    return PaymentMethods.objects.create(
        title=title, description=f"{title.title()} fares", is_offline="true" if offline else "false",
        is_active="true", owner=owner, entity=entity,
    )


def _phone_candidates(phone):
    from core.utils import normalize_phone

    n = normalize_phone(phone)
    return [n, "0" + n[3:], "+" + n, n[3:]] if n else []


def payer_wallet(msisdn):
    """(user, wallet) when the phone belongs to a user with an open WaziPOS wallet, else (None, None)."""
    from payments.models import UserWallets
    from authentication.models import Users

    user = Users.objects.filter(phone__in=_phone_candidates(msisdn)).first()
    if not user:
        return None, None
    wallet = UserWallets.objects.filter(user=user, status=UserWallets.Status.ACTIVE).exclude(account_number=None).first()
    return (user, wallet) if wallet else (user, None)


def vehicle_for_code(code):
    """
    The vehicle a passenger names on USSD: its collection account number (preferred),
    an older collector / driver account number, or its registration.
    """
    from payments.models import UserAccounts

    code = str(code or "").replace(" ", "").strip().upper()
    if not code:
        return None
    row = models.VehicleCollectionAccount.objects.filter(account_number__iexact=code, status=models.VehicleCollectionAccount.Status.ACTIVE).select_related("vehicle").first()
    if row and row.vehicle_id:
        return row.vehicle
    # A boda rider's own wallet number: the bike they ride.
    from payments.models import UserWallets

    wallet = UserWallets.objects.filter(account_number__iexact=code).first()
    if wallet:
        v = models.Vehicles.objects.filter(driver__user=wallet.user, vehicle_type="Bodaboda").first() or models.Vehicles.objects.filter(collector=wallet.user, vehicle_type="Bodaboda").first()
        if v:
            return v
    account = UserAccounts.objects.filter(account_number=code).first()
    if account:
        v = models.Vehicles.objects.filter(collector=account.owner).first()
        if v:
            return v
        person = models.SaccoPersonnel.objects.filter(user=account.owner).first()
        if person:
            v = models.Vehicles.objects.filter(driver=person).first()
            if v:
                return v
    return models.Vehicles.objects.filter(registration=code).first()


def current_trip(vehicle):
    return models.Trip.objects.filter(vehicle=vehicle, is_active="true").order_by("-created").first() if vehicle else None


def paybill_instructions(vehicle, amount=None):
    """
    END text telling a passenger without a wallet how to pay by paybill, or None.
    Account number: the vehicle's wallet, else (intercity) its sacco's collection wallet.
    """
    from transport.utils.fares import destination_number, fare_destination

    account_to, row = fare_destination(vehicle)
    number = destination_number(row)
    paybill = paybill_number()
    if not number or not paybill:
        return None
    what = f"KES {Decimal(str(amount)):,.0f}" if amount else "the fare"
    from payments.models import UserWallets

    if isinstance(row, UserWallets):
        to = f"the rider of {vehicle.registration}"
    elif isinstance(row, models.VehicleCollectionAccount):
        to = vehicle.registration
    else:
        to = f"{vehicle.entity.title} ({vehicle.registration})"
    return (f"END Pay {what} to {to} by M-Pesa:\n"
            f"Lipa na M-Pesa > Paybill\nBusiness no: {paybill}\nAccount no: {number}\n"
            "Or open a WaziPOS wallet to pay faster.")


def _fare_amount(amount):
    try:
        amount = Decimal(str(amount)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise FareError("Enter a valid amount")
    if amount < 1:
        raise FareError("Enter a valid amount")
    return amount


def start_wallet_fare(payer, vehicle, amount):
    """Step 1: ask JamboPay for the passenger wallet -> vehicle wallet transfer; it SMSes them an OTP. Returns the transaction."""
    from payments.utils import user_wallets

    amount = _fare_amount(amount)
    account_to, row = fare_destination(vehicle)
    if not account_to:
        raise FareError(f"{vehicle.registration} can't take wallet payments yet")
    try:
        return user_wallets.start_payout(payer, amount, "WALLET", account_to, None, vehicle.registration or str(vehicle),
                                         narration=f"Fare {vehicle.registration}", note=f"Enter the OTP sent to your phone to pay {vehicle.registration}")
    except user_wallets.WalletError as e:
        raise FareError(str(e), e.errors)


USSD_FARE_TTL = 10 * 60


def remember_ussd_fare(msisdn, tx):
    """USSD: the fare transaction waiting for the OTP typed in the next step."""
    from django.core.cache import cache

    cache.set(f"wazipos:ussd-fare:{msisdn}", str(tx.id), USSD_FARE_TTL)


def ussd_fare_transaction(msisdn):
    from django.core.cache import cache

    return cache.get(f"wazipos:ussd-fare:{msisdn}")


def pay_from_wallet(payer, vehicle, amount, otp, reference, tickets=(), trip=None, transaction=None):
    """
    Step 2: the OTP releases the fare started by start_wallet_fare (`transaction`), then the fare
    is recorded. Returns the TicketPayment.
    """
    from payments.models import UserWalletTransactions
    from payments.utils import user_wallets

    amount = _fare_amount(amount)
    account_to, row = fare_destination(vehicle)
    method = _payment_method(WALLET_METHOD, offline=False)
    tx = UserWalletTransactions.objects.filter(
        id=str(transaction or "") or None, wallet__user=payer, kind=UserWalletTransactions.Kind.PAYOUT,
        status=UserWalletTransactions.Status.AWAITING_PIN,
    ).first() if transaction else None
    if tx is None:
        raise FareError("Ask for the OTP first, then enter it to pay")
    if tx.amount != amount or str(tx.destination_number) != str(account_to):
        raise FareError("This OTP is for a different fare. Start again.")
    try:
        user_wallets.authorize_payout({"transaction": str(tx.id), "otp": otp}, payer)
    except user_wallets.WalletError as e:
        raise FareError(str(e), e.errors)
    tx.refresh_from_db()
    payment = record_fare(
        vehicle=vehicle, trip=trip if trip is not None else current_trip(vehicle), amount=amount, reference=reference,
        payment_method=method, status="PENDING", owner=vehicle.owner, entity=vehicle.entity, row=row,
        psp_result={"ref": tx.psp_reference, "currency": "KES"}, msisdn=payer.phone, tickets=tickets,
    )
    return payment


def capture_paybill_payment(data):
    """
    M-Pesa C2B confirmation (Daraja shape: TransID, TransAmount, BillRefNumber, MSISDN,
    BusinessShortCode, FirstName…). When BillRefNumber is a vehicle collection account,
    record an offline fare payment mapped to that vehicle. Idempotent on TransID.
    Returns the TicketPayment, or None when the payment is not a vehicle fare.
    """
    trans_id = str(data.get("TransID") or data.get("transId") or "").strip()
    account = str(data.get("BillRefNumber") or data.get("billRefNumber") or "").replace(" ", "").strip()
    shortcode = str(data.get("BusinessShortCode") or "").strip()
    if not trans_id or not account:
        return None
    if paybill_number() and shortcode and shortcode != paybill_number():
        return None
    row = models.VehicleCollectionAccount.objects.filter(account_number__iexact=account).select_related("vehicle").first()
    from payments.models import EntityPSPCollectionAccount

    sacco_row = None if row else EntityPSPCollectionAccount.objects.filter(
        entity_account_number__iexact=account, account_type="WALLET").select_related("entity").first()
    try:
        amount = Decimal(str(data.get("TransAmount") or data.get("transAmount") or "0"))
    except (InvalidOperation, ValueError):
        return None
    if amount <= 0:
        return None
    if sacco_row:
        from transport.access import TRANSPORT_TYPES

        if str(sacco_row.entity.entity_type or "") not in TRANSPORT_TYPES:
            _capture_business(data, trans_id, account, amount, sacco_row)
            return None  # a business's own wallet, not a fare
        return _capture_sacco(data, trans_id, account, shortcode, amount, sacco_row)
    if not row:
        from payments.models import UserWallets

        person = UserWallets.objects.filter(account_number__iexact=account, status=UserWallets.Status.ACTIVE).select_related("user").first()
        if person is not None:
            _capture_user_wallet(data, trans_id, account, amount, person)
            return None  # money for a person's own wallet, not a fare
    if not row:
        rider_vehicle = vehicle_for_code(account)
        if rider_vehicle is not None and str(rider_vehicle.vehicle_type) == "Bodaboda":
            return _capture_rider(data, trans_id, account, shortcode, amount, rider_vehicle)
    if not row or not row.vehicle_id:
        return _capture_unmatched(data, trans_id, account, shortcode, amount)
    with transaction.atomic():
        existing = models.TicketPayment.objects.filter(reference_number=trans_id).first()
        if existing:
            return existing
        vehicle = row.vehicle
        payment = models.TicketPayment.objects.create(
            payment_method=_payment_method(PAYBILL_METHOD, offline=True),
            reference_number=trans_id[:50],
            provider_reference_number=trans_id[:50],
            msisdn=str(data.get("MSISDN") or "")[:50],
            description=f"Paybill {shortcode or paybill_number()} acc {account}"[:256],
            currency="KES",
            amount=amount,
            status="SUCCESS",
            entity=vehicle.entity,
            owner=vehicle.owner,
            trip=current_trip(vehicle),
            vehicle=vehicle,
            **fare_kwargs(collection_account=row),
            # Offline: paid to the paybill for the vehicle wallet; never paid out by the ledger.
            is_settled=True,
        )
    create_log("info", f"Paybill fare {trans_id}: KES {amount} for {vehicle.registration}")
    return payment


def _capture_rider(data, trans_id, account, shortcode, amount, vehicle):
    """A paybill boda fare to the rider's own wallet."""
    from transport.utils.fares import RIDER_WALLET_MARK

    with transaction.atomic():
        existing = models.TicketPayment.objects.filter(reference_number=trans_id).first()
        if existing:
            return existing
        payment = models.TicketPayment.objects.create(
            payment_method=_payment_method(PAYBILL_METHOD, offline=True),
            reference_number=trans_id[:50], provider_reference_number=trans_id[:50],
            msisdn=str(data.get("MSISDN") or "")[:50],
            description=f"{RIDER_WALLET_MARK} {account} (paybill {shortcode or paybill_number()})"[:256],
            currency="KES", amount=amount, status="SUCCESS", entity=vehicle.entity, owner=vehicle.owner,
            trip=current_trip(vehicle), vehicle=vehicle,
            # Paid straight to the rider's wallet: never paid out by the ledger.
            is_settled=True,
        )
    create_log("info", f"Paybill boda fare {trans_id}: KES {amount} to the rider of {vehicle.registration}")
    return payment


def _capture_user_wallet(data, trans_id, account, amount, wallet):
    """
    Lipa na M-Pesa to the paybill with a person's wallet number as the account: the money is
    for their own wallet (user rule, 2026-12-12). Recorded as a top-up and a pay-in route.
    Idempotent on TransID.
    """
    from payments.models import UserWalletTransactions
    from payments.utils.entity_wallets import record_route

    msisdn = str(data.get("MSISDN") or "")[:20] or None
    UserWalletTransactions.objects.get_or_create(reference_number=trans_id[:64], defaults={
        "wallet": wallet, "kind": UserWalletTransactions.Kind.TOPUP, "amount": amount,
        "status": UserWalletTransactions.Status.SUCCESS, "psp_reference": trans_id[:120], "phone": msisdn,
        "note": f"Lipa na M-Pesa paybill {paybill_number()} acc {account}"[:300],
    })
    record_route(trans_id, "USER_WALLET", account, user=wallet.user, amount=amount, payer=msisdn, channel="PAYBILL", order_kind="wallet")
    create_log("info", f"Paybill {trans_id}: KES {amount} into a user wallet")


def _capture_business(data, trans_id, account, amount, wallet_row):
    """Lipa na M-Pesa to the paybill with a business's collection wallet as the account: a direct pay-in."""
    from payments.utils.entity_wallets import record_route

    msisdn = str(data.get("MSISDN") or "")[:20] or None
    record_route(trans_id, "DIRECT", account, entity=wallet_row.entity, amount=amount, payer=msisdn, channel="PAYBILL", order_kind="paybill")
    create_log("info", f"Paybill {trans_id}: KES {amount} into {wallet_row.entity.title}'s collection wallet")


def _capture_sacco(data, trans_id, account, shortcode, amount, sacco_row):
    """A paybill fare to a sacco's collection wallet (intercity vehicles without their own)."""
    with transaction.atomic():
        existing = models.TicketPayment.objects.filter(reference_number=trans_id).first()
        if existing:
            return existing
        payment = models.TicketPayment.objects.create(
            payment_method=_payment_method(PAYBILL_METHOD, offline=True),
            reference_number=trans_id[:50], provider_reference_number=trans_id[:50],
            msisdn=str(data.get("MSISDN") or "")[:50],
            description=f"Paybill {shortcode or paybill_number()} acc {account} (sacco wallet)"[:256],
            currency="KES", amount=amount, status="SUCCESS", entity=sacco_row.entity, owner=sacco_row.owner,
            vehicle=None, is_settled=True, **fare_kwargs(entity_collection_account=sacco_row),
        )
    create_log("info", f"Paybill fare {trans_id}: KES {amount} to {sacco_row.entity.title}'s collection wallet")
    return payment


def _capture_unmatched(data, trans_id, account, shortcode, amount):
    """
    A paybill payment whose account number is no vehicle wallet: kept (vehicle empty) under
    the WaziPOS default entity so admins can map it (Admin Panel -> Offline payments).
    Only when the payment reached the WaziPOS fares paybill.
    """
    from authentication.models import Entities, Users

    if not paybill_number() or (shortcode and shortcode != paybill_number()):
        return None
    if models.TicketPayment.objects.filter(reference_number=trans_id).exists():
        return models.TicketPayment.objects.filter(reference_number=trans_id).first()
    entity = Entities.objects.filter(entity_type__iexact="Default").first()
    owner = Users.objects.filter(is_superuser=True).order_by("date_joined").first()
    if not entity:
        return None
    payment = models.TicketPayment.objects.create(
        payment_method=_payment_method(PAYBILL_METHOD, offline=True),
        reference_number=trans_id[:50], provider_reference_number=trans_id[:50],
        msisdn=str(data.get("MSISDN") or "")[:50],
        description=f"UNMATCHED paybill {shortcode or paybill_number()} acc {account}"[:256],
        currency="KES", amount=amount, status="SUCCESS", entity=entity, owner=owner,
        vehicle=None, is_settled=True, **fare_kwargs(collection_account=None),
    )
    create_log("warning", f"Paybill payment {trans_id}: KES {amount}, account {account} matches no vehicle wallet")
    return payment
