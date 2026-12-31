# rides/services/payments.py: paying for a ride, asked for at the destination.
#
#   WALLET  the passenger's WaziPOS wallet to the rider's own wallet, released by the OTP
#           JamboPay SMSes the passenger (two steps, payments/utils/user_wallets.py).
#   MOBILE  an M-Pesa / Airtel prompt that lands in the rider's own wallet.
#   CASH    the rider taps "Cash received". No money moves here; the payment is only recorded.
#
# The money goes to the rider's own wallet and nowhere else: when that wallet can't be used, the
# payment is refused (cash still works). It never falls back to a WaziPOS account, and WaziPOS
# takes no cut at launch.
#
# One attempt at a time: a new one waits until the last is known to have failed, or is
# RETRY_AFTER old. If an old attempt then goes through as well, it is marked as extra money and a
# problem is opened for WaziPOS admins, so nobody pays twice unnoticed.

from django.db import transaction
from django.utils import timezone

from rides.models import Ride, RidePayment, RideReport
from rides.services.common import RideError, changed, limited, log, notice, tell_admins, text
from rides.services.matching import _uuid
from rides.services.riders import wallet_for
from utils.logging import create_log

RETRY_AFTER = timezone.timedelta(minutes=3)
FOLLOW_FOR = timezone.timedelta(hours=48)
DONE = {"SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID", "SETTLED"}
NOT_DONE = {"FAILED", "FAILURE", "CANCELLED", "CANCELED", "EXPIRED", "REVERSED", "DECLINED", "REJECTED"}
Status = RidePayment.Status


def _due(user, data):
    ride = Ride.objects.filter(pk=_uuid(data.get("ride")), passenger=user).select_related("rider__user", "vehicle__entity", "passenger").first()
    if ride is None:
        raise RideError("Ride not found", "GONE")
    if ride.status == Ride.Status.COMPLETED:
        raise RideError("This ride is already paid", "PAID")
    if ride.status != Ride.Status.ENDED:
        raise RideError("You pay when you arrive")
    return ride


def _rider_wallet(ride):
    row = wallet_for(ride.rider.user, ride.vehicle) if ride.rider_id else None
    if row is None:
        raise RideError("The rider's wallet can't take payments right now. Pay in cash.", "CASH_ONLY")
    return row


def _begin(ride, method, **fields):
    """Save the attempt before anything is asked of JamboPay; refuse it while another may still go through."""
    from payments.utils.payout_core import new_order_id

    last = ride.payments.filter(status=Status.PENDING).exclude(method="CASH").first()
    if last is not None:
        refresh(last)
        last.refresh_from_db()
        ride.refresh_from_db()
        if ride.status == Ride.Status.COMPLETED:
            raise RideError("This ride is already paid", "PAID")
    with transaction.atomic():
        ride = Ride.objects.select_for_update().get(pk=ride.pk)
        if ride.status != Ride.Status.ENDED:
            raise RideError("This ride is already paid", "PAID")
        if ride.payments.filter(status=Status.PENDING, created__gt=timezone.now() - RETRY_AFTER).exists():
            raise RideError("We're still checking your last payment. Wait a moment before you try again.", "CHECKING")
        # An OTP that was never entered moves no money: the new attempt replaces it.
        old = ride.payments.filter(status=Status.AWAITING_OTP)
        _close_transfers(old)
        old.update(status=Status.FAILED, message="Replaced by a new attempt")
        payment = RidePayment.objects.create(
            ride=ride, method=method, amount=ride.fare, reference=new_order_id(None, ride.passenger, fallback_prefix="WZBR"), **fields)
        if ride.method != method:
            ride.method = method
            ride.save(update_fields=["method", "updated"])
    return payment


def _close_transfers(payments):
    """Their OTPs can no longer be used, here or on the wallet screen."""
    from payments.models import UserWalletTransactions

    UserWalletTransactions.objects.filter(
        pk__in=[p.wallet_transaction_id for p in payments if p.wallet_transaction_id], status=UserWalletTransactions.Status.AWAITING_PIN,
    ).update(status=UserWalletTransactions.Status.FAILED, note="Replaced by a new ride payment")


def _fail(payment, message):
    RidePayment.objects.filter(pk=payment.pk).exclude(status=Status.SUCCESS).update(status=Status.FAILED, message=text(message, 300), settled_at=timezone.now())
    changed(payment.ride)


def _mask(phone):
    digits = "".join(c for c in str(phone or "") if c.isdigit())
    return f"{digits[:4]}•••{digits[-3:]}" if len(digits) > 7 else ""


# ---------------------------------------------------------------- wallet

def pay_wallet(user, data):
    """PayWallet {ride}: step 1, JamboPay SMSes the passenger an OTP."""
    from payments.utils import user_wallets

    ride = _due(user, data)
    _real_money(ride, user)
    wallet = _rider_wallet(ride)
    payment = _begin(ride, "WALLET", status=Status.AWAITING_OTP, account_to=wallet.account_number)
    try:
        tx = user_wallets.start_payout(
            user, payment.amount, "WALLET", wallet.account_number, None, f"Boda {ride.plate}",
            narration=f"Boda ride {ride.code}", note=f"Enter the OTP sent to your phone to pay for ride {ride.code}")
    except user_wallets.WalletError as e:
        why = (e.errors or [str(e)])[0]
        _fail(payment, why)
        raise RideError(str(why), "NO_WALLET" if "wallet" in str(why).lower() and "open" in str(why).lower() else "")
    RidePayment.objects.filter(pk=payment.pk).update(wallet_transaction=tx, reference=tx.reference_number, psp_reference=tx.psp_reference or "")
    log(ride, "WALLET_OTP", by=user)
    changed(ride)
    return RidePayment.objects.get(pk=payment.pk)


def confirm_wallet(user, data):
    """ConfirmWallet {payment, otp}: step 2, the OTP releases the money to the rider."""
    from payments.models import UserWalletTransactions
    from payments.utils import user_wallets

    payment = RidePayment.objects.filter(pk=_uuid(data.get("payment")), ride__passenger=user, method="WALLET").select_related("ride", "wallet_transaction").first()
    if payment is None:
        raise RideError("Start the payment again", "GONE")
    otp = str(data.get("otp") or "").strip()
    if not otp:
        raise RideError("Enter the OTP sent to your phone")
    # Claimed by one request: a double tap can't release it twice.
    with transaction.atomic():
        ride = Ride.objects.select_for_update().get(pk=payment.ride_id)
        if ride.status != Ride.Status.ENDED:
            raise RideError("This ride is already paid", "PAID")
        if not RidePayment.objects.filter(pk=payment.pk, status=Status.AWAITING_OTP).update(status=Status.PENDING, created=timezone.now()):
            return RidePayment.objects.get(pk=payment.pk)
    tx = payment.wallet_transaction
    try:
        user_wallets.authorize_payout({"transaction": str(tx.id), "otp": otp}, user)
    except user_wallets.WalletError as e:
        if _unclear(e):
            # JamboPay didn't say whether the money moved: follow it, never send it again.
            UserWalletTransactions.objects.filter(pk=tx.pk, status=UserWalletTransactions.Status.AWAITING_PIN).update(
                status=UserWalletTransactions.Status.PENDING, note="Checking with JamboPay")
            create_log("warning", f"Ride payment {payment.reference}: no clear answer, following it")
        else:
            RidePayment.objects.filter(pk=payment.pk, status=Status.PENDING).update(status=Status.AWAITING_OTP)
            raise RideError(str((e.errors or [str(e)])[0]), "OTP")
    log(payment.ride, "WALLET_SENT", by=user)
    payment.refresh_from_db()
    refresh(payment, max_age=0)
    changed(payment.ride)
    return RidePayment.objects.get(pk=payment.pk)


def resend_otp(user, data):
    """ResendOtp {payment}: a fresh OTP for the same payment."""
    from payments.utils import user_wallets

    payment = RidePayment.objects.filter(pk=_uuid(data.get("payment")), ride__passenger=user, method="WALLET", status=Status.AWAITING_OTP).select_related("ride").first()
    if payment is None or not payment.wallet_transaction_id:
        raise RideError("Start the payment again", "GONE")
    try:
        tx = user_wallets.resend_payout_otp({"transaction": str(payment.wallet_transaction_id)}, user)
    except user_wallets.WalletError as e:
        raise RideError(str((e.errors or [str(e)])[0]))
    # The new OTP is for a new orderId: that is the one to follow.
    RidePayment.objects.filter(pk=payment.pk).update(reference=tx.reference_number, psp_reference=tx.psp_reference or "")
    return RidePayment.objects.get(pk=payment.pk)


def released_elsewhere(payment):
    """The OTP was entered on the wallet screen instead: follow the transfer from here."""
    tx = payment.wallet_transaction
    if payment.status == Status.AWAITING_OTP and tx is not None and tx.status in ("PENDING", "SUCCESS"):
        RidePayment.objects.filter(pk=payment.pk, status=Status.AWAITING_OTP).update(status=Status.PENDING, reference=tx.reference_number)
        payment.refresh_from_db()
        refresh(payment)


def _unclear(e):
    from payments.utils.payout_core import PayoutUnreachable

    seen = 0
    while e is not None and seen < 6:
        if isinstance(e, PayoutUnreachable):
            return True
        e, seen = e.__cause__ or e.__context__, seen + 1
    return False


# ---------------------------------------------------------------- M-Pesa / Airtel

def pay_mobile(user, data):
    """PayMobile {ride, phone}: a prompt on the phone; the money lands in the rider's wallet."""
    from payments.utils.collection import collect_all_on
    from transport.utils.app_fares import AppFareError, _mobile_phone
    from transport.utils.fares import charge_fare
    from intergrations.jambopay import client as jambopay

    ride = _due(user, data)
    _real_money(ride, user)
    if limited(user, "prompt", 10, 3600):
        raise RideError("Too many payment prompts. Wait a few minutes, or pay in cash.")
    wallet = _rider_wallet(ride)
    if collect_all_on():  # that old mode would send it to the WaziPOS account
        raise RideError("M-Pesa and Airtel aren't available for rides right now. Pay from your wallet or in cash.", "CASH_ONLY")
    try:
        phone = _mobile_phone(data, user)
    except AppFareError as e:
        raise RideError(str(e))
    payment = _begin(ride, "MOBILE", status=Status.PENDING, account_to=wallet.account_number, paid_from=_mask(phone))
    try:
        errors, result, row, _telco = charge_fare(ride.vehicle, payment.amount, phone, payment.reference, f"Boda ride {ride.code}")
    except Exception as e:  # noqa: BLE001 - it may have reached the phone: follow it
        create_log("error", f"Ride prompt {payment.reference}: {type(e).__name__}")
        errors, result, row = [], None, wallet
    if errors and errors[0] == jambopay.CHECKOUT_UNCONFIRMED:
        errors, row = [], wallet  # the prompt may have reached the phone: follow it, never send another blindly
    if errors:
        # The provider's own words can come as a list turned into text: "['Not available']".
        why = str(errors[0]).strip("[]'\" ") or "Try again, or pay another way."
        _fail(payment, why)
        raise RideError(why)
    if row is None or row.pk != wallet.pk:
        create_log("error", f"Ride prompt {payment.reference} went to an unexpected account")
    RidePayment.objects.filter(pk=payment.pk).update(psp_reference=str((result or {}).get("ref") or "")[:120])
    log(ride, "PROMPT_SENT", by=user, note=payment.paid_from)
    changed(ride)
    return RidePayment.objects.get(pk=payment.pk)


def _real_money(ride, user):
    if ride.is_demo:
        raise RideError("This is a demo ride: use cash.", "CASH_ONLY")
    if ride.rider_id and ride.rider.user_id == user.pk:
        raise RideError("You can't pay yourself")


# ---------------------------------------------------------------- cash

def choose_cash(user, data):
    """The passenger says they'll pay cash: the rider sees it and confirms once they have it."""
    ride = _due(user, data)
    if ride.method != "CASH":
        Ride.objects.filter(pk=ride.pk).update(method="CASH")
        ride.method = "CASH"
        log(ride, "WILL_PAY_CASH", by=user)
    notice(ride.rider.user, "Paying in cash", f"Collect KES {ride.fare:,.0f}, then tap Cash received.", "/rideDesk")
    changed(ride)
    return ride


def cash_received(user, data):
    """CashReceived {ride}: only the ride's own rider can say so."""
    ride = Ride.objects.filter(pk=_uuid(data.get("ride")), rider__user=user).select_related("rider__user", "passenger").first()
    if ride is None:
        raise RideError("Ride not found", "GONE")
    if ride.status == Ride.Status.COMPLETED:
        return ride
    if ride.status != Ride.Status.ENDED:
        raise RideError("End the trip first")
    payment = _begin(ride, "CASH", status=Status.PENDING)
    _settle(payment.pk, True, "Cash, confirmed by the rider", by=user)
    return Ride.objects.get(pk=ride.pk)


# ---------------------------------------------------------------- how a payment ended

def refresh(payment, max_age=10):
    """Ask JamboPay how a pending payment ended, and settle the ride with the answer."""
    if payment.status != Status.PENDING or payment.method == "CASH":
        return payment
    from intergrations.jambopay import client

    try:
        state = client.transaction_status(payment.reference, max_age=max_age) or {}
    except Exception as e:  # noqa: BLE001
        create_log("warning", f"Ride payment {payment.reference}: {type(e).__name__}")
        return payment
    status = str(state.get("status") or "").upper()
    if status in DONE:
        _settle(payment.pk, True, "")
    elif status in NOT_DONE:
        _settle(payment.pk, False, str(state.get("description") or state.get("message") or "The payment didn't go through"))
    return payment


def _settle(payment_id, paid, message, by=None):
    with transaction.atomic():
        ride_id = RidePayment.objects.values_list("ride_id", flat=True).get(pk=payment_id)
        ride = Ride.objects.select_for_update().get(pk=ride_id)
        payment = RidePayment.objects.select_for_update().get(pk=payment_id)
        if payment.status in (Status.SUCCESS, Status.FAILED):
            return
        now = timezone.now()
        payment.status, payment.settled_at, payment.message = Status.SUCCESS if paid else Status.FAILED, now, text(message, 300)
        if payment.wallet_transaction_id:
            type(payment.wallet_transaction).objects.filter(pk=payment.wallet_transaction_id, status="PENDING").update(
                status="SUCCESS" if paid else "FAILED")
        if not paid:
            payment.save()
            log(ride, "PAYMENT_FAILED", note=payment.message)
            notice(ride.passenger, "Payment didn't go through", f"KES {payment.amount:,.0f} is still due. Try again or pay in cash.", ttl=3600)
            changed(ride)
            return
        if ride.status != Ride.Status.ENDED:
            payment.is_extra = True
            payment.save()
            log(ride, "PAID_TWICE", note=f"KES {payment.amount} by {payment.get_method_display()}")
            report = RideReport.objects.create(
                ride=ride, kind=RideReport.Kind.PAYMENT,
                details=f"Paid more than once: KES {payment.amount} by {payment.get_method_display()} (reference {payment.reference}) came in after the ride was already settled. The money is in the rider's wallet and may have to go back to the passenger.")
            tell_admins({"event": "report", "report": str(report.id)})
            return
        payment.save()
        ride.status, ride.completed_at, ride.method = Ride.Status.COMPLETED, now, payment.method
        ride.save(update_fields=["status", "completed_at", "method", "updated"])
        log(ride, "PAID", by=by, note=f"KES {payment.amount} by {payment.get_method_display()}")
        if payment.method != "CASH":
            notice(ride.rider.user, "You've been paid", f"KES {payment.amount:,.0f} is in your wallet for ride {ride.code}.", "/rideDesk", 3600)
        notice(ride.passenger, "Thanks for riding", f"KES {payment.amount:,.0f} paid. How was your trip?", ttl=3600)
        changed(ride)


def sweep():
    """Celery: follow payments nobody is watching."""
    n = 0
    for p in RidePayment.objects.filter(status=Status.AWAITING_OTP, wallet_transaction__status__in=["PENDING", "SUCCESS"]).select_related("wallet_transaction")[:100]:
        released_elsewhere(p)
    since = timezone.now() - FOLLOW_FOR
    for p in RidePayment.objects.filter(status=Status.PENDING, created__gt=since).exclude(method="CASH").order_by("created")[:100]:
        refresh(p, max_age=30)
        n += 1
    return n


def clear(admin, data):
    """ClearPayment {ride, reason}: an admin lets an unpaid fare go, so the passenger can ride again."""
    reason = text(data.get("reason"), 300)
    if not reason:
        raise RideError("Say why you're clearing this fare")
    with transaction.atomic():
        ride = Ride.objects.select_for_update().filter(pk=_uuid(data.get("ride"))).first()
        if ride is None or ride.status != Ride.Status.ENDED:
            raise RideError("This ride has no fare waiting")
        ride.status, ride.completed_at, ride.cleared_reason = Ride.Status.COMPLETED, timezone.now(), reason
        ride.save(update_fields=["status", "completed_at", "cleared_reason", "updated"])
        log(ride, "FARE_CLEARED", by=admin, note=reason)
        changed(ride)
    return ride
