# transport/utils/rider_wallets.py - every bodaboda rider gets their own WaziPOS wallet when registered.
#
# The wallet is the rider's personal one (payments.JambopayAccounts kind PERSONAL, under the WaziPOS
# account in backend/.env), on their own confirmed phone; someone who has one already keeps it.
# Opening it calls JamboPay, so it never holds up the registration:
#   start()   on registering (transport/signals.py): a "not opened yet" row, then the task opens it;
#   sweep()   every 5 minutes: tries again those still not open, for the first 3 days;
#   open_now()  the admin's "Try again" (express: RetryExpressWallet).
# state() says where it stands, for the admin's screens.

from datetime import timedelta

from django.core.cache import cache
from django.db.models import Q
from django.utils import timezone

from utils.logging import create_log

RETRY_AFTER = timedelta(minutes=10)
RETRY_FOR = timedelta(days=3)
RIDER = "BODABODA"


def state(user):
    """{"status": OPEN | PENDING | SUSPENDED, "account", "note"}"""
    from payments.utils.user_wallets import USABLE, wallet_of

    wallet = wallet_of(user)
    if wallet is None:
        return {"status": "PENDING", "account": None, "note": None}
    if wallet.status in USABLE and wallet.account_number:
        return {"status": "OPEN", "account": wallet.account_number, "note": None}
    if wallet.status == "SUSPENDED":
        return {"status": "SUSPENDED", "account": wallet.account_number, "note": wallet.note}
    return {"status": "PENDING", "account": None, "note": wallet.note}


def start(user):
    """The rider was just registered: note that a wallet is due and have it opened in the background."""
    from payments.utils.user_wallets import _new_wallet

    if state(user)["status"] != "PENDING":
        return
    _new_wallet(user)
    try:
        from transport.tasks import open_rider_wallet

        open_rider_wallet.apply_async(args=[str(user.pk)], retry=False)
    except Exception as e:  # noqa: BLE001 - no worker or broker: sweep() opens it
        create_log("warning", f"Rider wallet task not queued for {user.pk}: {e}")


def open_now(user):
    """Open it now (or say why not). Never raises for JamboPay's refusals. Returns state()."""
    from payments.utils.user_wallets import WalletError, _new_wallet, open_wallet

    if state(user)["status"] != "PENDING":
        return state(user)
    key = f"rider-wallet:{user.pk}"
    if not cache.add(key, 1, 150):  # being opened already: never two wallets
        return state(user)
    try:
        open_wallet({}, user)
    except Exception as e:  # noqa: BLE001
        reason = "; ".join(str(x) for x in e.errors) if isinstance(e, WalletError) else "The wallet could not be opened"
        if not isinstance(e, WalletError):
            create_log("error", f"Rider wallet for {user.pk}: {e}")
        wallet = _new_wallet(user)
        if wallet is not None and not wallet.account_number:
            wallet.note = reason[:300]
            wallet.save(update_fields=["note", "updated"])
    finally:
        cache.delete(key)
    return state(user)


def sweep(limit=20):
    """Riders whose wallet still isn't open: try again. Returns how many opened."""
    from haulage.models import HaulOwner
    from payments.models import JambopayAccounts
    from transport.models import SaccoPersonnel

    now = timezone.now()
    riders = SaccoPersonnel.objects.filter(personnel_type=RIDER, is_active="true").values("user_id")
    owners = HaulOwner.objects.values("user_id")  # pickup and lorry owners, from when they send their registration
    due = (
        JambopayAccounts.objects.filter(kind="PERSONAL", status="FAILED",
                                        created__gte=now - RETRY_FOR, updated__lte=now - RETRY_AFTER)
        .filter(Q(holder_id__in=riders) | Q(holder_id__in=owners))
        .select_related("holder").order_by("updated")[:limit]
    )
    return sum(open_now(w.holder)["status"] == "OPEN" for w in due)
