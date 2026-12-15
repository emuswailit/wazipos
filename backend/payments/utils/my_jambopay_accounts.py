# payments/utils/my_jambopay_accounts.py
#
# Profile → "My accounts": shortcuts to the signed-in person's accounts AS WAZIPOS KNOWS THEM
# (payments.JambopayAccounts), never a JamboPay listing (user rule, 2026-12-15). JamboPay answers
# a phone-number listing with every wallet on that number, including wallets opened through other
# partners (alien tenancies); WaziPOS no longer asks.
#
#   PERSONAL  the person's own WaziPOS wallet
#   VEHICLE   vehicle tills they hold
#   BUSINESS  the collection wallet of every business they own or administer
#   ESCROW / PLATFORM_*  WaziPOS's own accounts, for the owner of the platform business
#
# No balances here (each account's page reads its own balance, from WaziPOS's tenancy only).
# The admin JamboPay accounts screen and its websocket (payments/utils/jambopay_accounts_live.py)
# are separate and unchanged.
#
# Called by payments/views (GetMyJambopayAccounts) and payments/utils/my_jambopay_account.py (ownership).

from django.db.models import Q
from django.utils import timezone

KIND_LABELS = {
    "PERSONAL": "Your WaziPOS wallet",
    "VEHICLE": "Vehicle till",
    "BUSINESS": "Business collection account",
    "ESCROW": "WaziPOS escrow",
    "PLATFORM_COLLECTION": "WaziPOS wallet",
    "PLATFORM_PAYOUT": "WaziPOS payout account",
    "PLATFORM_WHITELABEL": "WaziPOS white-label account",
    "PLATFORM_IPRS": "WaziPOS IPRS account",
    "PLATFORM_DEFAULT": "WaziPOS default account",
}
ORDER = {"PERSONAL": 0, "BUSINESS": 1, "VEHICLE": 2, "PLATFORM_COLLECTION": 3, "ESCROW": 4}
STATUS_LABELS = {
    "ACTIVE": "Open", "REOPEN": "Open (reopen suggested)", "PENDING": "Being opened", "AWAITING_CODE": "Waiting for the SMS code",
    "FAILED": "Not opened yet", "SUSPENDED": "Suspended",
}


def _managed_entities(user):
    from authentication.models import Entities

    return Entities.objects.filter(Q(owner=user) | Q(administrator=user))


def my_rows(user):
    """The person's accounts in WaziPOS (any status but DISCONNECTED)."""
    from payments.models import JambopayAccounts

    if user is None or not getattr(user, "is_authenticated", False):
        return []
    entity_kinds = ("BUSINESS", "ESCROW", "PLATFORM_COLLECTION", "PLATFORM_PAYOUT", "PLATFORM_WHITELABEL",
                    "PLATFORM_IPRS", "PLATFORM_DEFAULT")
    rows = (
        JambopayAccounts.objects.filter(
            Q(kind__in=("PERSONAL", "VEHICLE"), holder=user)
            | Q(kind__in=entity_kinds, entity_id__in=_managed_entities(user).values("id"))
        )
        .exclude(status="DISCONNECTED")
        .select_related("entity", "vehicle", "holder")
    )
    return sorted(rows, key=lambda r: (ORDER.get(r.kind, 9), str(getattr(r.entity, "title", "") or ""), r.created))


def role_of(row, user):
    if row.holder_id == user.pk:
        return "HOLDER"
    if row.entity_id and row.entity.owner_id == user.pk:
        return "OWNER"
    return "ADMINISTRATOR"


def account_json(row, user):
    from payments.models import JambopayAccounts

    entity = row.entity if row.entity_id else None
    title = KIND_LABELS.get(row.kind, row.kind)
    if row.kind == "BUSINESS" and entity is not None:
        title = entity.title
    elif row.kind == "VEHICLE":
        title = getattr(row.vehicle, "registration", None) or title
    return {
        "id": str(row.id),
        "kind": row.kind,
        "kind_label": KIND_LABELS.get(row.kind, row.kind),
        "title": title,
        "account_number": row.account_number or None,
        "name": row.account_name or None,
        "status": row.status,
        "status_label": STATUS_LABELS.get(row.status, row.status.title()),
        "usable": row.status in JambopayAccounts.USABLE and bool(row.account_number),
        "entity": {"id": str(entity.id), "title": entity.title} if entity is not None else None,
        "role": role_of(row, user),
    }


def my_jambopay_accounts(user):
    """{accounts: [...], count, has_wallet, checked_at} — from WaziPOS's records only."""
    accounts = [account_json(r, user) for r in my_rows(user)]
    return {
        "accounts": accounts,
        "count": len(accounts),
        "has_wallet": any(a["kind"] == "PERSONAL" and a["usable"] for a in accounts),
        "checked_at": timezone.localtime().isoformat(),
    }
