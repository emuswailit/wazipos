# payments/utils/wazipos_collection_link.py
#
# WaziPOS's own two accounts (user rule, 2026-12-15), both JambopayAccounts rows on the platform
# business (entity_type "Default"), held by its owner, the system super user (owner-only rule,
# 2026-12-11):
#
#   WALLET  kind PLATFORM_COLLECTION — the WaziPOS entity account where token payments terminate;
#           network commissions, bonuses and stocktaker pay leave from it.
#   ESCROW  kind ESCROW — where held user and business payments stay until they are paid out to
#           the business's collection wallet or the person's own wallet.
#
# backend/.env stays the source of truth when it names them (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT,
# WAZIPOS_SYSTEM_TILL; copied in by sync_env_accounts). When it doesn't and none was created yet,
# the system super user is prompted after sign-in (WaziposCollectionLinkBanner) to create it:
# CREATE opens a white-label JamboPay wallet on their confirmed phone (JamboPay texts payout OTPs
# there), recorded on the platform business in their name. payments/utils/collection.py then uses it.
#
# Per account: LINKED (recorded on the platform business, held by its owner: fixed automatically),
# MISSING (none yet: the owner creates it). Setup problems first: NO_PLATFORM / NO_OWNER.

import logging

log = logging.getLogger(__name__)

ACCOUNTS = (
    # key, kind, .env key, title, description
    ("WALLET", "PLATFORM_COLLECTION", "WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT", "WaziPOS wallet",
     "Where token payments end; commissions, bonuses and stocktaker pay leave from it"),
    ("ESCROW", "ESCROW", "WAZIPOS_SYSTEM_TILL", "WaziPOS escrow",
     "Holds customers' payments until each business or person is paid into their wallet"),
)
LINK_NOTE = "WaziPOS's own account, on the platform business"


class LinkError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = list(errors or [message])


def _require_superuser(user):
    if not (user and getattr(user, "is_authenticated", False) and user.is_superuser):
        raise LinkError("Only the system super admin can manage WaziPOS's own accounts")


def _person(u):
    if u is None:
        return None
    name = " ".join(x for x in (u.first_name, getattr(u, "middle_name", None), u.last_name) if x) or u.email or str(u.pk)
    return {"id": str(u.pk), "name": name}


def _number(env_key, kind):
    from decouple import config

    from payments.models import JambopayAccounts

    env = str(config(env_key, default="") or "").strip()
    if env:
        return env, True
    row = (JambopayAccounts.objects.filter(kind=kind, status="ACTIVE").exclude(account_number=None)
           .exclude(account_number="").order_by("created").first())
    return (row.account_number if row else None), False


def _account_state(key, kind, env_key, title, description, entity, user, apply):
    """{key, title, description, status, account_number, from_env, can_create}."""
    from authentication.utils.platform_entity import is_platform_owner
    from payments.models import JambopayAccounts

    number, from_env = _number(env_key, kind)
    out = {"key": key, "title": title, "description": description, "status": "MISSING", "account_number": number,
           "from_env": from_env, "can_create": False}
    if not number:
        out["can_create"] = bool(user is not None and is_platform_owner(user, entity))
        return out
    from payments.utils.collection import platform_collection_wallet, platform_escrow_wallet

    own = platform_escrow_wallet() if key == "ESCROW" else platform_collection_wallet()
    if own:
        # Recorded on the WaziPOS business itself (manage.py wazipos_collection_account): used ahead of .env.
        out.update(status="LINKED", account_number=own, from_env=False)
        return out
    row = JambopayAccounts.objects.filter(account_number=number).first()
    if row is None and from_env:
        # .env names it but it isn't recorded yet: copy WaziPOS's own accounts in now.
        from payments.utils.jambopay_registry import sync_env_accounts

        sync_env_accounts()
        row = JambopayAccounts.objects.filter(account_number=number).first()
    if row is not None and row.kind == kind:
        if apply and (row.entity_id != entity.pk or row.holder_id != entity.owner_id or row.status != "ACTIVE"):
            row.entity, row.holder_id, row.status = entity, entity.owner_id, "ACTIVE"
            row.note = row.note or LINK_NOTE
            row.save()
            log.info("WaziPOS %s %s linked to %s (owner %s)", key, number, entity.pk, entity.owner_id)
        out["status"] = "LINKED"
    else:
        out["status"] = "WRONG_KIND"
        out["message"] = f"{number} is recorded as another kind of account. Ask the system administrator to correct it."
    return out


def link_status(user=None, apply=True):
    """
    {status, entity, owner, accounts: [...], message, can_create, till, account}. status: LINKED
    (both linked), MISSING (one or both to create, or wrongly recorded), or a setup problem
    (NO_PLATFORM / NO_OWNER). till / account: the escrow (older apps).
    """
    from authentication.utils.platform_entity import platform_entity

    entity = platform_entity()
    out = {"status": None, "entity": None, "owner": None, "accounts": [], "message": "", "can_create": False,
           "till": None, "account": None}
    if entity is None:
        # (Fix on the server: python manage.py platform_entity --owner <email>.)
        out.update(status="NO_PLATFORM", message="The WaziPOS business has not been created yet. Ask the system administrator to create it and make you its owner.")
        return out
    out["entity"] = {"id": str(entity.id), "title": entity.title}
    if not entity.owner_id:
        out.update(status="NO_OWNER", message=f"{entity.title} has no owner yet. Ask the system administrator to make you its owner.")
        return out
    out["owner"] = _person(entity.owner)
    accounts = [_account_state(*spec, entity, user, apply) for spec in ACCOUNTS]
    out["accounts"] = accounts
    escrow = next(a for a in accounts if a["key"] == "ESCROW")
    out["till"] = escrow["account_number"]
    if escrow["status"] == "LINKED":
        out["account"] = {"account_number": escrow["account_number"], "account_type": "ESCROW"}
    not_ready = [a for a in accounts if a["status"] != "LINKED"]
    if not not_ready:
        out.update(status="LINKED", message="WaziPOS's wallet and escrow account are set up")
        return out
    out["can_create"] = any(a["can_create"] for a in not_ready)
    to_create = [a["title"] for a in not_ready if a["status"] == "MISSING"]
    out.update(status="MISSING", message=("Create the " + " and the ".join(to_create)) if to_create else not_ready[0].get("message", ""))
    return out


def get_link(user, data=None):
    _require_superuser(user)
    return link_status(user)


def create_link(user, data=None):
    """
    SuperuserCreateWaziposCollectionAccount {account: "WALLET" | "ESCROW"}: the platform owner opens
    the missing account at JamboPay (a white-label wallet on their confirmed phone, where payout
    OTPs go) and it is recorded on the platform business in their name. Older apps send no
    `account`: the first missing one is created.
    """
    from authentication.utils.platform_entity import is_platform_owner, platform_entity
    from payments.models import JambopayAccounts
    from payments.utils import user_wallets
    from payments.utils.collection import forget_recorded

    _require_superuser(user)
    data = data or {}
    state = link_status(user)
    if state["status"] in ("NO_PLATFORM", "NO_OWNER"):
        raise LinkError(state["message"])
    want = str(data.get("account") or "").strip().upper()
    todo = [a for a in state["accounts"] if a["status"] == "MISSING" and (not want or a["key"] == want)]
    if not todo:
        return state
    entity = platform_entity()
    if not is_platform_owner(user, entity):
        raise LinkError(f"Only {entity.title}'s owner can create its accounts: an account and its business must have the same owner")
    _telco, msisdn = user_wallets._msisdn(getattr(user, "phone", None))
    if not msisdn:
        raise LinkError("Add a valid M-Pesa or Airtel Money number to your profile first: JamboPay texts payout OTPs to it")
    spec = next(s for s in ACCOUNTS if s[0] == todo[0]["key"])
    key, kind, _env, title, description = spec
    try:
        number = user_wallets.open_account(msisdn, title, description)
    except user_wallets.WalletError as e:
        raise LinkError(f"JamboPay did not open the {title}", list(e.errors) or [str(e)])
    if JambopayAccounts.objects.filter(account_number=number).exists():
        raise LinkError(f"JamboPay returned an account number WaziPOS already uses ({number}). Try again.")
    JambopayAccounts.objects.create(
        kind=kind, status="ACTIVE", entity=entity, holder=user, currency="KES", account_number=number,
        account_name=title, phone=msisdn, note=LINK_NOTE,
    )
    forget_recorded()
    log.info("WaziPOS %s %s opened on %s by its owner %s", key, number, entity.pk, user.pk)
    return link_status(user)


# ---------------------------------------------------------------- recording an existing account (2026-12-17)

def record_platform_account(number, escrow=False, phone="", dry_run=False):
    """
    Record an EXISTING JamboPay account as WaziPOS's collection account (kind BUSINESS, like any
    business's collection wallet) or, with escrow=True, its escrow account (kind ESCROW), on the
    WaziPOS business and held by its owner. payments/utils/collection.py then reads it from there,
    ahead of backend/.env. The one it replaces is disconnected (its money stays at JamboPay).
    Used by `manage.py wazipos_collection_account` and the Entity accounts screen. Returns a message.
    """
    from django.db import transaction

    from authentication.utils.platform_entity import platform_entity
    from payments.models import JambopayAccounts
    from payments.utils.collection import collection_account_or_none, forget_recorded, revenue_account_or_none
    from payments.utils.entity_wallets import SETUP_DISCONNECTED, SETUP_OPEN, wallet_name

    entity = platform_entity()
    if entity is None or not entity.owner_id:
        raise LinkError("The WaziPOS business or its owner is missing")
    number = "".join(ch for ch in str(number or "") if ch.isdigit())
    if not number:
        raise LinkError("Enter the JamboPay account number")
    kind, label = ("ESCROW", "escrow account") if escrow else ("BUSINESS", "collection account")
    mine = JambopayAccounts.objects.filter(kind=kind, entity=entity, status=SETUP_OPEN)
    if escrow:
        mine = mine.filter(env_key__isnull=True)
    current = mine.exclude(account_number=number)
    other = JambopayAccounts.objects.filter(account_number=number).first()
    if other is not None and other.kind == kind and other.entity_id == entity.pk and other.status == SETUP_OPEN \
            and other.holder_id == entity.owner_id and not current.exists() and (not escrow or other.env_key is None):
        return f"{number} is already {entity.title}'s {label}"
    if other is not None and not (other.entity_id in (None, entity.pk) and other.kind != "PERSONAL"):
        raise LinkError(f"{number} is already recorded as someone else's account ({other.get_kind_display()})")
    if dry_run:
        old = ", ".join(current.values_list("account_number", flat=True)) or "none"
        return f"Would make {number} {entity.title}'s {label} (replacing {old})"
    with transaction.atomic():
        current.update(status=SETUP_DISCONNECTED, note=f"Replaced by {number} as the WaziPOS {label}")
        row = other or JambopayAccounts(currency="KES")
        row.kind, row.entity, row.holder_id = kind, entity, entity.owner_id
        row.account_number = number
        row.account_name = ("WaziPOS escrow" if escrow else wallet_name(entity))[:256]
        row.env_key = None
        phone = str(phone or "").strip() or str(getattr(entity.owner, "phone", "") or "").strip()
        if phone:
            row.phone = phone
        row.status = SETUP_OPEN
        row.note = "WaziPOS escrow: customers' held money" if escrow else "WaziPOS collection account: WaziPOS's own charges"
        row.save()
    forget_recorded()
    log.info("WaziPOS %s set to %s on %s", label, number, entity.pk)
    return (f"{number} is now {entity.title}'s {label}. In use: escrow {collection_account_or_none()}, "
            f"WaziPOS charges {revenue_account_or_none()}.")


def remove_platform_account(number, dry_run=False):
    """
    Delete WaziPOS's record of one of its OWN accounts that is no longer used (e.g. an old till
    under a previous JamboPay tenancy). Refused while backend/.env still names it (it would be
    copied straight back) or while it holds wallet history that would be deleted with it. Links
    from pay-in / escrow records are only cleared. Nothing changes at JamboPay. Returns a message.
    """
    from decouple import config

    from payments.models import JambopayAccounts
    from payments.utils.collection import forget_recorded
    from payments.utils.jambopay_registry import ENV_ACCOUNTS

    number = "".join(ch for ch in str(number or "") if ch.isdigit())
    row = JambopayAccounts.objects.filter(account_number=number).first() if number else None
    if row is None:
        raise LinkError(f"WaziPOS has no record of account {number or '-'}")
    if row.kind not in JambopayAccounts.PLATFORM_KINDS and not (row.kind == "BUSINESS" and row.entity_id and str(row.entity.entity_type or "").lower() == "default"):
        raise LinkError(f"{number} is a {row.get_kind_display()}, not one of WaziPOS's own accounts: not removed")
    named = [key for key, *_ in ENV_ACCOUNTS if str(config(key, default="") or "").strip() == number]
    if named:
        raise LinkError(f"backend/.env still names {number} ({', '.join(named)}). Remove that line, restart, then remove the account.")
    history = row.transactions.count() + row.wallet_payouts.count() + row.wallet_purchases.count()
    if history:
        raise LinkError(f"{number} has {history} wallet record(s) that would be deleted with it: not removed")
    if dry_run:
        return f"Would remove WaziPOS's record of {number} ({row.get_kind_display()}, {row.status})"
    row.delete()
    forget_recorded()
    log.info("WaziPOS account %s (%s) removed", number, row.kind)
    return f"Removed WaziPOS's record of {number}. Nothing was changed at JamboPay."
