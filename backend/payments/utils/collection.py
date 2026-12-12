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


# WaziPOS's OWN money (user rule, 2026-12-12): token payments (and the other WaziPOS charges
# taken by subscriptions/views.start_subscription_payment: subscriptions, stock-take fees) go to
# the WaziPOS collection account, WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT, not to the escrow till.
# Commissions and bonuses to super agents, agents and field assistants (and stocktaker pay)
# are paid out of it. When the key is not set, both fall back to the till (as before).
REVENUE_ACCOUNT_KEY = "WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT"
REVENUE_PAYOUT_KINDS = {"network_earnings", "agent_commission", "stocktaker_pay"}


def revenue_account_or_none():
    """WaziPOS's own collection account (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT), or None when it isn't set."""
    account = str(config(REVENUE_ACCOUNT_KEY, default="") or "").strip()
    return account or None


def revenue_account():
    """Where WaziPOS's own charges (tokens…) are paid: its collection account, else the till."""
    return revenue_account_or_none() or collection_account()


def payout_source_for(order_kind):
    """The account a new payout of this kind leaves from: commissions / bonuses / stocktaker pay
    from WaziPOS's collection account; everything else (escrow, order money) from the till."""
    if str(order_kind or "") in REVENUE_PAYOUT_KINDS:
        return revenue_account_or_none() or ""
    return ""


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
