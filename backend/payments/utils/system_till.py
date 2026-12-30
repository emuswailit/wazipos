from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
# payments/utils/system_till.py
#
# Collect mobile money into the WaziPOS JamboPay collection account
# (WAZIPOS_SYSTEM_TILL, payments/utils/collection.py) — every
# pay-in on the platform lands there:
#   1. STK push with accountTo = the collection account, orderId = our reference;
#   2. a PENDING payment row is stored and the client follows it on a
#      status WebSocket that polls JamboPay every few seconds;
#   3. a Celery task reconciles anything the socket missed and expires stale
#      PENDING payments.
# Money owed to anyone (sellers, riders, couriers, agents, staff...) is then paid
# out from the collection account to their payout account through the payout
# ledger (payments/utils/order_payouts.py) — never transferred wallet to wallet.

import json

from decouple import config

from core.phone_number_utils import get_telco_by_phone_number
from utils.logging import create_log

# Payments left PENDING longer than this are treated as abandoned.
PENDING_TIMEOUT_MINUTES = 30

_CALLBACK_URLS = {
    "MPESA": jambopay_callback_url(),
    "AIRTELMONEY": jambopay_callback_url(),
}


# ---------------------------------------------------------------- JamboPay token (cached)
#
# One JamboPay sign-in serves every caller until shortly before it expires, instead
# of a sign-in per request / poll / payout. Shared by all processes (gunicorn,
# Daphne, Celery) through Redis; an in-process copy covers Redis being down.
# A 401 is handled inside intergrations/jambopay/client.py (only the rejected token is retired).

from intergrations.jambopay import client as jambopay  # the one door to JamboPay


def invalidate_jambopay_token(rejected_token=None):
    """JamboPay answered 401 to `rejected_token`: retire that token (only that one)."""
    jambopay.invalidate_token(rejected_token)


def get_jambopay_token():
    """Returns (error, token): the one shared JamboPay token, renewed only after it expires."""
    return jambopay.get_token()

def jambopay_token_or_none(context=""):
    """The cached token, or None (logged) — for code that only needs the token."""
    error, token = get_jambopay_token()
    if error:
        create_log("error", f"{context + ': ' if context else ''}{error}")
    return token


def push_to_system_till(order_id, amount, phone, description="TOPUP"):
    """
    STK push of `amount` from `phone` into the WaziPOS collection account.
    Returns (errors, result_json, telco); result_json carries JamboPay's "ref".
    """
    from payments.utils.collection import collection_account

    try:
        system_till = collection_account()
    except Exception as e:
        return [str(e)], None, None
    return push_to_account(system_till, order_id, amount, phone, description)


def push_to_seller(entity, order_id, amount, phone, description="TOPUP", order=None):
    """
    STK push for a payment TO a business: into its own collection wallet when it has one
    (payments/utils/entity_wallets.py), else into the WaziPOS collection account (always, for
    a demo business).
    Same return shape as push_to_system_till.
    """
    from payments.utils.entity_wallets import collection_target

    # Demo businesses: collection_target sends the money to the WaziPOS collection account.
    try:
        account_to = collection_target(entity, order_id, order=order, amount=amount, payer=phone)
    except Exception as e:  # noqa: BLE001 - e.g. the collection account is not configured
        return [str(e)], None, None
    return push_to_account(account_to, order_id, amount, phone, description)


def push_to_account(account_to, order_id, amount, phone, description="TOPUP", top_up=False):
    """
    STK push of `amount` from `phone` straight into `account_to` (a JamboPay wallet).
    Used where money must not pass through WaziPOS, e.g. loan repayments that go
    directly to the lender's own wallet. Same return shape as push_to_system_till.
    `top_up`: the money loads a wallet (JamboPay's serviceType TOPUP). Everything else is a
    payment into a collection account (MERCHANTPAYMENT).
    """
    system_till = str(account_to or "").strip()
    if not system_till:
        return ["No account to pay into"], None, None

    try:
        telco, formatted_phone = get_telco_by_phone_number(phone)
    except Exception as e:
        return [f"Invalid phone number: {e}"], None, None

    base = {
        "orderId": order_id,
        "callBackUrl": _CALLBACK_URLS.get(telco, _CALLBACK_URLS["MPESA"]),
        "accountTo": system_till,
        "description": description,
        "modeOfPayment": "MOBILE_MONEY",
        "data": {"phoneNumber": formatted_phone, "serviceType": "TOPUP" if top_up else "MERCHANTPAYMENT"},
    }
    if telco == "MPESA":
        payload = {**base, "amount": int(amount), "provider": "Mpesa"}
    elif telco == "AIRTELMONEY":
        payload = {**base, "amount": str(int(amount)), "provider": "AIRTELMONEY", "currency": "KES"}
    else:
        return [f"Unsupported mobile network: {telco}"], None, telco

    try:
        res = jambopay.post(
            "/checkout/express",
            data=json.dumps(payload),
            headers={"Content-Type": "application/json", "Accept": "*/*"},
            timeout=30,
        )
        result_json = res.json()
        create_log("info", f"System till push {order_id}: {result_json}")
    except Exception as e:
        create_log("error", f"System till push {order_id} failed ({type(e).__name__}): {e}")
        return [jambopay.CHECKOUT_UNCONFIRMED], None, telco

    if not result_json or "ref" not in result_json:
        message = (result_json or {}).get("message") if isinstance(result_json, dict) else None
        return [message or "Payment request was not accepted by JamboPay"], None, telco
    return [], result_json, telco


def fetch_transaction(order_id, token=None, max_age=15):
    """
    Current JamboPay state of a payment pushed with `order_id`: a dict with at least
    "status" (upper-case), or None. Shared, cached lookup (`token` is ignored, kept for callers).
    """
    return jambopay.transaction_status(order_id, max_age=max_age)
