# payments/utils/jambopay_registry.py
#
# payments.JambopayAccounts is the one table for every JamboPay account (user rules, 2026-12-15):
# BUSINESS / VEHICLE / PERSONAL wallets, plus WaziPOS's own accounts (ESCROW, PLATFORM_*).
#
#   sync_env_accounts()  WaziPOS's own accounts from backend/.env (the source of truth). Only
#                        account numbers (and the till's phone) — never PINs or credentials. A
#                        changed number keeps the old row, DISCONNECTED. Run by
#                        `python manage.py sync_jambopay_accounts` and at start-up (payments/apps.py).
#   platform_account()   WaziPOS's account of a kind (ESCROW, PLATFORM_COLLECTION...).
#   by_number()          the account WaziPOS knows by its number.
#   connect_signals()    pay-in routes, escrow entries, wallet collections and account payouts
#                        get their JambopayAccounts link from the account number they record.

import logging

from decouple import config
from django.db import IntegrityError, transaction

log = logging.getLogger(__name__)

# .env key -> kind.
ENV_ACCOUNTS = (
    ("WAZIPOS_SYSTEM_TILL", "ESCROW", "WaziPOS escrow", "WAZIPOS_SYSTEM_TILL_PHONE"),
    ("WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT", "PLATFORM_COLLECTION", "WaziPOS collection", None),
    ("WAZIPOS_JAMBOPAY_PAYOUT_ACCOUNT", "PLATFORM_PAYOUT", "WaziPOS payout", None),
    ("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT", "PLATFORM_WHITELABEL", "WaziPOS white-label", None),
    ("WAZIPOS_JAMBOPAY_IPRS_ACCOUNT", "PLATFORM_IPRS", "WaziPOS IPRS", None),
    ("WAZIPOS_JAMBOPAY_DEFAULT_ACCOUNT", "PLATFORM_DEFAULT", "WaziPOS default", None),
)


def _A():
    from payments.models import JambopayAccounts

    return JambopayAccounts


def _num(value):
    v = str(value or "").strip()
    return v[:64] or None


def _env(key):
    return str(config(key, default="") or "").strip()


def by_number(number):
    """The JambopayAccounts row for an account number, or None."""
    n = _num(number)
    return _A().objects.filter(account_number=n).first() if n else None


def platform_account(kind):
    """WaziPOS's active account of a kind (the first ESCROW one for ESCROW), or None."""
    return _A().objects.filter(kind=kind, status="ACTIVE").order_by("created").first()


def sync_env_accounts():
    """WaziPOS's own accounts from backend/.env. Returns the keys saved."""
    from authentication.utils.platform_entity import platform_entity

    A = _A()
    try:
        platform = platform_entity()
    except Exception:  # noqa: BLE001
        platform = None
    done = []
    for key, kind, name, phone_key in ENV_ACCOUNTS:
        number = _num(_env(key))
        if not number:
            continue
        row = A.objects.filter(env_key=key).first()
        if row is not None and row.account_number != number:
            row.env_key, row.status = None, "DISCONNECTED"
            row.note = f"Was {key} until it changed in .env"[:300]
            row.save()
            row = None
        row = row or A.objects.filter(account_number=number).first() or A()
        row.env_key, row.kind, row.account_number, row.account_name, row.status = key, kind, number, name, "ACTIVE"
        if platform is not None:
            row.entity = platform
            row.holder_id = getattr(platform, "owner_id", None) or row.holder_id
        if phone_key and _env(phone_key):
            row.phone = _env(phone_key)
        if kind != "ESCROW":  # one active per PLATFORM kind: .env wins over one created in the app
            A.objects.filter(kind=kind, status="ACTIVE").exclude(account_number=number).update(
                status="DISCONNECTED", note=f"Replaced by {key} in .env")
        try:
            with transaction.atomic():
                row.save()
            done.append(key)
        except IntegrityError as ex:
            log.warning("JamboPay accounts: %s not saved: %s", key, ex)
    from payments.utils.collection import forget_recorded

    forget_recorded()
    return done


# ---------------------------------------------------------------- links from recorded account numbers

def _id_for_number(number):
    n = _num(number)
    return _A().objects.filter(account_number=n).values_list("pk", flat=True).first() if n else None


def link_instance(instance):
    """Fill the JambopayAccounts link of a row that records an account number (before it is saved)."""
    name = type(instance).__name__
    if name in ("JambopayAccountPayouts", "WalletCollections"):
        if instance.account_id is None:
            instance.account_id = _id_for_number(instance.account_number)
    elif name == "PayInRoutes":
        if instance.to_account_id is None:
            instance.to_account_id = _id_for_number(instance.account_to)
        if instance.from_account_id is None and instance.origin_account:
            instance.from_account_id = _id_for_number(instance.origin_account)
    elif name == "EscrowEntries":
        if instance.origin_id is None and instance.origin_account:
            instance.origin_id = _id_for_number(instance.origin_account)
        if instance.destination_id is None and instance.destination_account and instance.destination_kind in ("ENTITY_WALLET", "USER_WALLET"):
            instance.destination_id = _id_for_number(instance.destination_account)


LINKED_MODELS = ("JambopayAccountPayouts", "WalletCollections", "PayInRoutes", "EscrowEntries")
_HANDLERS = []


def connect_signals():
    from django.db.models.signals import pre_save

    from payments import models as m

    def on_linked(sender, instance, raw=False, **kw):
        if raw:
            return
        try:
            link_instance(instance)
        except Exception as ex:  # noqa: BLE001 — never block the save
            log.warning("JamboPay accounts: link on %s not set: %s", sender.__name__, ex)

    for name in LINKED_MODELS:
        pre_save.connect(on_linked, sender=getattr(m, name), dispatch_uid=f"jp-accounts-link-{name}")
    _HANDLERS.append(on_linked)
