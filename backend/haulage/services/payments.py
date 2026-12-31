# haulage/services/payments.py: paying for a delivered job.
#
#   CASH    the owner taps "Cash received"; only recorded
#   WALLET  the customer's WaziPOS wallet, released by the OTP JamboPay SMSes them
#   MOBILE  an M-Pesa / Airtel prompt
# The money goes to the owner's own wallet, or to the wallet of the business they keep their vehicles
# in; never to the default entity or a WaziPOS account (Omaria, 2026-12-31). Without a wallet that
# can take it, it is cash. The steps are those of a boda ride (rides/services/payments.py).

import datetime

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulPayment, HaulReport, HaulRequest
from haulage.services import market, orders
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from rides.services.common import limited, text
from rides.services.payments import DONE, NOT_DONE, _mask, _unclear
from utils.logging import create_log

RETRY_AFTER = datetime.timedelta(minutes=3)
FOLLOW_FOR = datetime.timedelta(hours=48)
P, S = HaulPayment.Status, HaulRequest.Status
CASH_ONLY = "The owner's wallet can't take payments right now. Pay in cash."


def wallet_for(request):
    """(account number, the business or None) this job's money goes to, or (None, None)."""
    from payments.utils.entity_wallets import collection_wallet
    from payments.utils.user_wallets import USABLE, wallet_of

    if request.owner is None or request.is_demo:
        return None, None
    home = request.vehicle.vehicle.entity if request.vehicle_id and request.owner.business_id else None
    if home is not None and home.pk == request.owner.business_id:
        row = collection_wallet(home)
        return (row.account_number, home) if row else (None, None)
    row = wallet_of(request.owner.user)
    return (row.account_number, None) if row and row.status in USABLE and row.account_number else (None, None)


def _due(user, data):
    request = HaulRequest.objects.filter(pk=as_id(data.get("request")), customer=user).select_related("owner__user", "owner__business", "vehicle__vehicle__entity", "customer").first()
    if request is None:
        raise HaulError("That request was not found", code="GONE")
    if request.status == S.COMPLETED:
        raise HaulError("This job is already paid", code="PAID")
    if request.status != S.DELIVERED:
        raise HaulError("You pay when it is delivered")
    return request


def _account(request):
    from payments.utils.collection import collect_all_on

    if request.shipment_id:  # the business owes it, not the staff member who asked
        raise HaulError("Pay from the business wallet under Delivery team, Pay riders. Or pay in cash.", code="CASH_ONLY")
    number, business = wallet_for(request)
    if number is None or collect_all_on():  # that old mode would send it to the WaziPOS account
        raise HaulError(CASH_ONLY, code="CASH_ONLY")
    return number, business


def _begin(request, method, **fields):
    """Saved before JamboPay is asked for anything; refused while an earlier attempt may still go through."""
    from payments.models import UserWalletTransactions
    from payments.utils.payout_core import new_order_id

    last = request.payments.filter(status=P.PENDING).exclude(method="CASH").first()
    if last is not None:
        refresh(last)
    with transaction.atomic():
        request = market.locked(request.pk)
        if request.status != S.DELIVERED:
            raise HaulError("This job is already paid", code="PAID")
        if request.payments.filter(status=P.PENDING, created__gt=timezone.now() - RETRY_AFTER).exists():
            raise HaulError("We're still checking your last payment. Wait a moment before you try again.", code="CHECKING")
        old = request.payments.filter(status=P.AWAITING_OTP)  # an OTP never entered moves no money
        UserWalletTransactions.objects.filter(pk__in=[p.wallet_transaction_id for p in old if p.wallet_transaction_id], status="AWAITING_PIN").update(
            status="FAILED", note="Replaced by a new payment")
        old.update(status=P.FAILED, message="Replaced by a new attempt")
        payment = HaulPayment.objects.create(request=request, method=method, amount=request.price, reference=new_order_id(None, request.customer, fallback_prefix="WZHL"), **fields)
        HaulRequest.objects.filter(pk=request.pk).update(method=method)
    return payment


def _fail(payment, why):
    HaulPayment.objects.filter(pk=payment.pk).exclude(status=P.SUCCESS).update(status=P.FAILED, message=text(why, 300), settled_at=timezone.now())


def pay_wallet(user, data):
    """PayWallet {request}: JamboPay SMSes the customer an OTP."""
    from payments.utils import user_wallets

    request = _due(user, data)
    number, _business = _account(request)
    payment = _begin(request, "WALLET", status=P.AWAITING_OTP, account_to=number)
    try:
        tx = user_wallets.start_payout(user, payment.amount, "WALLET", number, None, f"Job {request.plate}", narration=f"WaziPOS job {request.code}",
                                       note=f"Enter the OTP sent to your phone to pay for job {request.code}")
    except user_wallets.WalletError as e:
        why = str((e.errors or [str(e)])[0])
        _fail(payment, why)
        raise HaulError(why)
    HaulPayment.objects.filter(pk=payment.pk).update(wallet_transaction=tx, reference=tx.reference_number)
    market.log(request, "WALLET_OTP", by=user)
    return request


def _mine(user, data):
    payment = HaulPayment.objects.filter(pk=as_id(data.get("payment")), request__customer=user, method="WALLET").select_related("request", "wallet_transaction").first()
    if payment is None or payment.wallet_transaction_id is None:
        raise HaulError("Start the payment again", code="GONE")
    return payment


def confirm_wallet(user, data):
    """ConfirmWallet {payment, otp}"""
    from payments.models import UserWalletTransactions
    from payments.utils import user_wallets

    payment, otp = _mine(user, data), str(data.get("otp") or "").strip()
    if not otp:
        raise HaulError("Enter the OTP sent to your phone")
    with transaction.atomic():  # claimed by one tap
        if market.locked(payment.request_id).status != S.DELIVERED:
            raise HaulError("This job is already paid", code="PAID")
        if not HaulPayment.objects.filter(pk=payment.pk, status=P.AWAITING_OTP).update(status=P.PENDING, created=timezone.now()):
            return payment.request
    tx = payment.wallet_transaction
    try:
        user_wallets.authorize_payout({"transaction": str(tx.id), "otp": otp}, user)
    except user_wallets.WalletError as e:
        if not _unclear(e):
            HaulPayment.objects.filter(pk=payment.pk, status=P.PENDING).update(status=P.AWAITING_OTP)
            raise HaulError(str((e.errors or [str(e)])[0]), code="OTP")
        # JamboPay didn't say whether the money moved: follow it, never send it again.
        UserWalletTransactions.objects.filter(pk=tx.pk, status="AWAITING_PIN").update(status="PENDING", note="Checking with JamboPay")
    market.log(payment.request, "WALLET_SENT", by=user)
    payment.refresh_from_db()
    refresh(payment, max_age=0)
    return payment.request


def resend_otp(user, data):
    """ResendOtp {payment}"""
    from payments.utils import user_wallets

    payment = _mine(user, data)
    if payment.status != P.AWAITING_OTP:
        raise HaulError("Start the payment again", code="GONE")
    try:
        tx = user_wallets.resend_payout_otp({"transaction": str(payment.wallet_transaction_id)}, user)
    except user_wallets.WalletError as e:
        raise HaulError(str((e.errors or [str(e)])[0]))
    HaulPayment.objects.filter(pk=payment.pk).update(reference=tx.reference_number)
    return payment.request


def pay_mobile(user, data):
    """PayMobile {request, phone}"""
    from intergrations.jambopay import client as jambopay
    from payments.utils.entity_wallets import pay_in_target
    from payments.utils.system_till import push_to_account
    from transport.utils.app_fares import AppFareError, _mobile_phone

    request = _due(user, data)
    if limited(user, "haul-prompt", 10, 3600):
        raise HaulError("Too many payment prompts. Wait a few minutes, or pay in cash.")
    number, business = _account(request)
    try:
        phone = _mobile_phone(data, user)
    except AppFareError as e:
        raise HaulError(str(e))
    payment = _begin(request, "MOBILE", status=P.PENDING, account_to=number, paid_from=_mask(phone))
    try:
        # A business's pay-ins are recorded like its other ones; a person's own wallet is simply loaded.
        to = pay_in_target(business, payment.reference, number, "DIRECT", amount=payment.amount, payer=phone, order_kind="haulage", order_id=str(request.pk)) if business else number
        errors, _result, _telco = push_to_account(to, payment.reference, payment.amount, phone, f"Job {request.code}", top_up=business is None)
    except Exception as e:  # noqa: BLE001 - it may have reached the phone: follow it
        create_log("error", f"Haul prompt {payment.reference}: {type(e).__name__}")
        errors = []
    if errors and errors[0] != jambopay.CHECKOUT_UNCONFIRMED:
        why = str(errors[0]).strip("[]'\" ") or "Try again, or pay another way."
        _fail(payment, why)
        raise HaulError(why)
    market.log(request, "PROMPT_SENT", by=user, note=payment.paid_from)
    return request


def pay_cash(user, data):
    """PayCash {request}: they say so; the owner confirms once they have it."""
    request = _due(user, data)
    HaulRequest.objects.filter(pk=request.pk).update(method="CASH")
    market.tell_owner(request.owner, "Paying in cash", f"Collect KES {request.price:,}, then tap Cash received.", request=request)
    return request


def cash_received(user, data):
    """CashReceived {request}: only the job's own owner."""
    request = HaulRequest.objects.filter(pk=as_id(data.get("request")), owner__user=user).select_related("owner", "customer").first()
    if request is None:
        raise HaulError("That job was not found", code="GONE")
    if request.status == S.COMPLETED:
        return request
    if request.status != S.DELIVERED:
        raise HaulError("Deliver first")
    with transaction.atomic():
        orders.paid_in_cash(request)
        payment = _begin(request, "CASH", status=P.PENDING)
        _settle(payment.pk, True, "Cash, confirmed by the owner", by=user)
    return request


def refresh(payment, max_age=10):
    """Ask JamboPay how it ended."""
    if payment.status != P.PENDING or payment.method == "CASH":
        return
    from intergrations.jambopay import client

    try:
        state = client.transaction_status(payment.reference, max_age=max_age) or {}
    except Exception as e:  # noqa: BLE001
        create_log("warning", f"Haul payment {payment.reference}: {type(e).__name__}")
        return
    status = str(state.get("status") or "").upper()
    if status in DONE or status in NOT_DONE:
        _settle(payment.pk, status in DONE, "" if status in DONE else str(state.get("description") or state.get("message") or "The payment didn't go through"))


def _settle(payment_id, paid, message, by=None):
    with transaction.atomic():
        request = market.locked(HaulPayment.objects.values_list("request_id", flat=True).get(pk=payment_id))
        payment = HaulPayment.objects.select_for_update().get(pk=payment_id)
        if payment.status in (P.SUCCESS, P.FAILED):
            return
        payment.status, payment.settled_at, payment.message = P.SUCCESS if paid else P.FAILED, timezone.now(), text(message, 300)
        payment.is_extra = paid and request.status != S.DELIVERED
        payment.save()
        if payment.wallet_transaction_id:
            type(payment.wallet_transaction).objects.filter(pk=payment.wallet_transaction_id, status="PENDING").update(status="SUCCESS" if paid else "FAILED")
        if not paid:
            market.log(request, "PAYMENT_FAILED", note=payment.message)
            market.tell_customer(request, "Payment didn't go through", f"KES {payment.amount:,} is still due. Try again or pay in cash.")
            return
        if payment.is_extra:
            market.open_report(request, HaulReport.Kind.PAYMENT, f"Paid more than once: KES {payment.amount:,} by {payment.get_method_display()} (reference {payment.reference}) came in after the job was settled. It is in the owner's wallet and may have to go back.")
            return
        HaulRequest.objects.filter(pk=request.pk).update(status=S.COMPLETED, completed_at=timezone.now(), method=payment.method, updated=timezone.now())
        market.log(request, "PAID", by=by, note=f"KES {payment.amount:,} by {payment.get_method_display()}")
        if payment.method != "CASH":
            market.tell_owner(request.owner, "You've been paid", f"KES {payment.amount:,} for job {request.code}.", request=request)
        market.tell_customer(request, "Thank you", f"KES {payment.amount:,} paid. How did it go?")


def released_elsewhere(payment):
    """The OTP was entered on the wallet screen instead: follow it from here."""
    tx = payment.wallet_transaction
    if payment.status == P.AWAITING_OTP and tx is not None and tx.status in ("PENDING", "SUCCESS"):
        HaulPayment.objects.filter(pk=payment.pk, status=P.AWAITING_OTP).update(status=P.PENDING, reference=tx.reference_number)
        payment.refresh_from_db()
        refresh(payment)


def sweep():
    """Celery, every minute: payments nobody is watching."""
    for p in HaulPayment.objects.filter(status=P.AWAITING_OTP, wallet_transaction__status__in=["PENDING", "SUCCESS"]).select_related("wallet_transaction")[:100]:
        released_elsewhere(p)
    for p in HaulPayment.objects.filter(status=P.PENDING, created__gt=timezone.now() - FOLLOW_FOR).exclude(method="CASH").order_by("created")[:100]:
        refresh(p, max_age=30)
