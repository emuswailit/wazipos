# payments/utils/collection.py
#
# THE rule for money on WaziPOS: every pay-in (STK push, wallet checkout, card)
# lands in ONE JamboPay account — the WaziPOS system till, WAZIPOS_SYSTEM_TILL in
# backend/.env — and leaves it only as a JamboPay payout to the payee's verified
# payout account (payments.PayoutAccounts for businesses, payments.UserPayoutAccounts
# for people), through the payout ledger (payments/utils/order_payouts.py).
# Never send a buyer's money to a seller's wallet, a till of their own, or any
# other account directly.
#
# Every pay-in and payout reads the account through collection_account(); nothing
# reads the env key directly. (Until 2026-12-02 this was WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT,
# which is no longer used for routing money.)

from decouple import config
from django.core.exceptions import ImproperlyConfigured

COLLECTION_ACCOUNT_KEY = "WAZIPOS_SYSTEM_TILL"


def collection_account_or_none():
    """The WaziPOS account every pay-in goes to (WAZIPOS_SYSTEM_TILL), or None when it isn't set."""
    account = str(config(COLLECTION_ACCOUNT_KEY, default="") or "").strip()
    return account or None


def collection_account():
    """The WaziPOS account every pay-in goes to and every payout leaves from (WAZIPOS_SYSTEM_TILL)."""
    account = collection_account_or_none()
    if not account:
        raise ImproperlyConfigured(f"{COLLECTION_ACCOUNT_KEY} is not set")
    return account


def jambopay_callback_url():
    """
    Where JamboPay posts payment / payout results: our own endpoint
    (payments/views.py jambopayCallbackAPIView), never a third-party test site.
    Override with JAMBOPAY_CALLBACK_URL; otherwise built from API_URL.
    Payment status is still confirmed by asking JamboPay (fetch_transaction).
    """
    explicit = str(config("JAMBOPAY_CALLBACK_URL", default="") or "").strip()
    if explicit:
        return explicit
    base = str(config("API_URL", default="https://api.wazipos.co.ke") or "").rstrip("/")
    return f"{base}/api/v1/payments/jambopay/callback"
