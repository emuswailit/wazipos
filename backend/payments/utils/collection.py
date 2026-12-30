# payments/utils/collection.py
#
# THE rule for money on WaziPOS (user, 2026-12-30): a buyer pays the seller, straight into the
# seller's own collection wallet (goods + freight). WaziPOS holds nothing: no escrow, no commission,
# no automatic payouts. The seller then pays its riders and couriers from that wallet
# (payments/utils/delivery_pay.py). Routing: payments/utils/entity_wallets.route_for.
#
# WaziPOS's own account (platform_collection_wallet) takes only WaziPOS's own charges (tokens,
# subscriptions, stock-take fees), demo pay-ins, and the few things that pass through it: staff
# commission funding, lending float and cover premiums. What it owes onward (and what it collected
# before 2026-12-30) is paid by the super admin with an OTP (order_payouts.py).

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


# ---------------------------------------------------------------- collect-all mode (retired)
#
# From 2026-12-17 to 2026-12-30 every pay-in terminated in the WaziPOS collection account and was
# paid out by PIN. Off by default since: buyers pay sellers directly. COLLECT_ALL_PAYMENTS=True in
# backend/.env brings it back.

def collect_all_on():
    """Collect-all mode is on AND the WaziPOS collection account is recorded."""
    if not config("COLLECT_ALL_PAYMENTS", default=False, cast=bool):
        return False
    return bool(platform_collection_wallet())


def pays_from_collection():
    """WaziPOS pays from its collection account (always, once one is recorded: the escrow is retired)."""
    return bool(platform_collection_wallet())


def till_pin_key():
    """The .env key holding the PIN of the account automatic payouts leave from."""
    return "WAZIPOS_COLLECTION_PIN" if pays_from_collection() else "WAZIPOS_SYSTEM_TILL_PIN"


def till_phone_key():
    """The .env key holding that account holder's phone."""
    return "WAZIPOS_COLLECTION_PHONE" if pays_from_collection() else "WAZIPOS_SYSTEM_TILL_PHONE"


def till_pin_raw():
    """That PIN as written in .env (callers strip it). Never logged or stored."""
    return config(till_pin_key(), default="")


def till_phone_raw():
    return config(till_phone_key(), default="")


def collection_account_or_none():
    """
    WaziPOS's account: its collection account. Only when none is recorded, the retired escrow
    (recorded on the WaziPOS business, WAZIPOS_SYSTEM_TILL, or an ESCROW row); None when none.
    """
    own = platform_collection_wallet() or platform_escrow_wallet()
    if own:
        return own
    account = str(config(COLLECTION_ACCOUNT_KEY, default="") or "").strip()
    return account or _recorded("ESCROW")


def collection_account():
    """WaziPOS's own account (see collection_account_or_none). Raises when none is set up."""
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
