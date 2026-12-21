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


def _recorded(kind):
    """
    WaziPOS's own account of a kind recorded in payments.JambopayAccounts (created by the system
    super admin when backend/.env has none: payments/utils/wazipos_collection_link.py), or None.
    Cached for a minute: this is read on every pay-in and payout.
    """
    import time

    hit = _RECORDED.get(kind)
    if hit and time.monotonic() - hit[1] < 60:
        return hit[0]
    try:
        from payments.models import JambopayAccounts

        number = (JambopayAccounts.objects.filter(kind=kind, status="ACTIVE").exclude(account_number=None)
                  .exclude(account_number="").order_by("created").values_list("account_number", flat=True).first())
    except Exception:  # noqa: BLE001 - e.g. before migrations
        number = None
    _RECORDED[kind] = (number or None, time.monotonic())
    return number or None


_RECORDED = {}


def forget_recorded():
    """After WaziPOS's own accounts change (created / synced)."""
    _RECORDED.clear()


# WaziPOS's two accounts are recorded on the WaziPOS business itself (user rule, 2026-12-17) and
# read from there, ahead of backend/.env (set with `manage.py wazipos_collection_account`):
#   collection  kind BUSINESS, like any business's collection wallet: WaziPOS's own charges
#               (tokens, subscriptions, stock-take fees); commissions and bonuses leave from it.
#   escrow      kind ESCROW, recorded by that command (env_key empty): customers' held money,
#               paid out to the businesses and people it is owed to.

def _platform_row(cache_key, find):
    import time

    hit = _RECORDED.get(cache_key)
    if hit and time.monotonic() - hit[1] < 60:
        return hit[0]
    number = None
    try:
        from authentication.utils.platform_entity import platform_entity

        entity = platform_entity()
        row = find(entity) if entity is not None and entity.owner_id else None
        number = str(row.account_number).strip() if row is not None and row.account_number else None
    except Exception:  # noqa: BLE001 - e.g. before migrations
        number = None
    _RECORDED[cache_key] = (number or None, time.monotonic())
    return number or None


def platform_collection_wallet():
    """
    The WaziPOS collection account: a BUSINESS row recorded on the platform entity, else (user,
    2026-12-17: 1540338 on the WAZI POS profile) WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT from
    backend/.env / its PLATFORM_COLLECTION record. None when none. Cached a minute.
    """
    from payments.utils.entity_wallets import collection_wallet

    return (_platform_row("PLATFORM_BUSINESS", collection_wallet)
            or str(config(REVENUE_ACCOUNT_KEY, default="") or "").strip() or _recorded("PLATFORM_COLLECTION"))


def platform_escrow_wallet():
    """The WaziPOS escrow account recorded on the platform entity (ESCROW row, held by its owner), or None."""
    def find(entity):
        from payments.models import JambopayAccounts

        return (JambopayAccounts.objects.filter(kind="ESCROW", status="ACTIVE", entity=entity, holder_id=entity.owner_id,
                                                env_key__isnull=True)
                .exclude(account_number=None).exclude(account_number="").order_by("-created").first())

    return _platform_row("PLATFORM_ESCROW", find)


# ---------------------------------------------------------------- collect-all mode
#
# TEMPORARY (user rule, 2026-12-17), COLLECT_ALL_PAYMENTS in backend/.env, default on: every pay-in
# terminates in the WaziPOS collection account (the BUSINESS row on the WaziPOS business), not in
# business / personal / vehicle wallets or the escrow. JamboPay's status is polled as before; once
# a pay-in succeeds the payout to the payee's PAYOUT ACCOUNT (payments.PayoutAccounts /
# UserPayoutAccounts) is created and sent at once, by the collection account's PIN
# (WAZIPOS_COLLECTION_PIN / WAZIPOS_COLLECTION_PHONE). What fails is retried by the payout run.
# COLLECT_ALL_PAYMENTS=False goes back to wallets + escrow.

def collect_all_on():
    """Collect-all mode is on AND the WaziPOS collection account is recorded."""
    if not config("COLLECT_ALL_PAYMENTS", default=True, cast=bool):
        return False
    return bool(platform_collection_wallet())


def till_pin_key():
    """The .env key holding the PIN of the account automatic payouts leave from."""
    return "WAZIPOS_COLLECTION_PIN" if collect_all_on() else "WAZIPOS_SYSTEM_TILL_PIN"


def till_phone_key():
    """The .env key holding that account holder's phone."""
    return "WAZIPOS_COLLECTION_PHONE" if collect_all_on() else "WAZIPOS_SYSTEM_TILL_PHONE"


def till_pin_raw():
    """That PIN as written in .env (callers strip it). Never logged or stored."""
    return config(till_pin_key(), default="")


def till_phone_raw():
    return config(till_phone_key(), default="")


def collection_account_or_none():
    """
    Collect-all mode: the WaziPOS collection account. Otherwise:
    The WaziPOS escrow account every held pay-in goes to: the escrow recorded on the WaziPOS
    business (platform_escrow_wallet), else WAZIPOS_SYSTEM_TILL from backend/.env, else an ESCROW
    account the super admin created, else the WaziPOS business collection account; None when none.
    """
    if collect_all_on():
        return platform_collection_wallet()
    own = platform_escrow_wallet()
    if own:
        return own
    account = str(config(COLLECTION_ACCOUNT_KEY, default="") or "").strip()
    return account or _recorded("ESCROW") or platform_collection_wallet()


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
    """
    WaziPOS's own wallet, where token payments terminate: WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT from
    backend/.env, else the PLATFORM_COLLECTION account the super admin created; None when neither.
    """
    own = platform_collection_wallet()
    if own:
        return own
    account = str(config(REVENUE_ACCOUNT_KEY, default="") or "").strip()
    return account or _recorded("PLATFORM_COLLECTION")


def revenue_account():
    """Where WaziPOS's own charges (tokens…) are paid: its collection account, else the till."""
    return revenue_account_or_none() or collection_account()


def single_account():
    """
    Escrow and WaziPOS's own money share one account (e.g. no separate escrow is set up): a
    settlement then keeps back everything still owed to others (wazipos_settlement._owed).
    """
    escrow, own = collection_account_or_none(), revenue_account_or_none()
    return bool(escrow and escrow == own)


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
