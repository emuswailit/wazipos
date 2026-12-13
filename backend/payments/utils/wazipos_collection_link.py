# payments/utils/wazipos_collection_link.py
#
# The WaziPOS collection account (WAZIPOS_SYSTEM_TILL, payments/utils/collection.py) and the
# platform business (entity_type "Default", authentication/utils/platform_entity.py) are LINKED
# through the platform business's own collection-account row (payments.EntityPSPCollectionAccount
# whose entity_account_number is the till), held by the platform owner: the owner-only rule
# (2026-12-11) — a business and its collection account have the same owner.
#
#   LINKED    such a row exists and is held by the platform owner (linked automatically: made
#             active, owner/administrator set, note recorded).
#   MISSING   no row for the till, or only rows held by someone else (those are disconnected):
#             the system super user is asked, when they sign in, to create it
#             (SuperuserCreateWaziposCollectionAccount) — it is recorded on their name.
#   NO_TILL / NO_PLATFORM / NO_OWNER  setup problems to fix first.
#
# Money routing does not change. The till is the ESCROW account: every pay-in lands in it
# (collection_account(), the env key) and the payout ledger pays businesses and users out of it to
# their JamboPay accounts once they fulfil. The link only records who holds it, on the platform
# business. The row is deliberately NOT is_collection_wallet: entity_wallets.collection_target()
# must never treat the escrow as a business's own wallet (that would record WalletCollections and
# make the ledger skip those payouts).

import logging

log = logging.getLogger(__name__)

LINK_NOTE = "Linked: the WaziPOS collection account (WAZIPOS_SYSTEM_TILL)"


class LinkError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message
        self.errors = [message]


def _require_superuser(user):
    if not (user and getattr(user, "is_authenticated", False) and user.is_superuser):
        raise LinkError("Only the system super admin can manage the WaziPOS collection account")


def _person(u):
    if u is None:
        return None
    name = " ".join(x for x in (u.first_name, getattr(u, "middle_name", None), u.last_name) if x) or u.email or str(u.pk)
    return {"id": str(u.pk), "name": name}


def _rows(entity, till):
    from payments.models import EntityPSPCollectionAccount

    return EntityPSPCollectionAccount.objects.filter(entity=entity, entity_account_number=till).select_related(
        "entity", "owner", "administrator").order_by("-created")


def _holder_id(row):
    return row.administrator_id or row.owner_id


def link_status(user=None, apply=True):
    """
    {status, till, entity, owner, account, message, can_create}. With `apply`, links an
    owner-held row and disconnects rows for the till held by anyone else.
    """
    from authentication.utils.platform_entity import is_platform_owner, platform_entity
    from payments.utils.collection import collection_account_or_none
    from payments.utils.entity_wallets import SETUP_DISCONNECTED, SETUP_OPEN

    till = collection_account_or_none()
    entity = platform_entity()
    out = {"status": None, "till": till, "entity": None, "owner": None, "account": None, "message": "", "can_create": False}
    if not till:
        # Messages are shown to the super user: plain words, no commands or setting names.
        # (Fix on the server: set WAZIPOS_SYSTEM_TILL in backend/.env.)
        out.update(status="NO_TILL", message="The WaziPOS collection account number is not set on the server yet. Ask the system administrator to set it.")
        return out
    if entity is None:
        # (Fix on the server: python manage.py platform_entity --owner <email>.)
        out.update(status="NO_PLATFORM", message="The WaziPOS business has not been created yet. Ask the system administrator to create it and make you its owner.")
        return out
    out["entity"] = {"id": str(entity.id), "title": entity.title}
    if not entity.owner_id:
        # (Fix on the server: python manage.py platform_entity --owner <email>.)
        out.update(status="NO_OWNER", message=f"{entity.title} has no owner yet. Ask the system administrator to make you its owner.")
        return out
    out["owner"] = _person(entity.owner)

    rows = list(_rows(entity, till))
    mine = [r for r in rows if _holder_id(r) == entity.owner_id and r.setup_status != SETUP_DISCONNECTED]
    if apply:
        for r in rows:
            if _holder_id(r) != entity.owner_id and r.setup_status != SETUP_DISCONNECTED:
                r.is_active, r.setup_status = "false", SETUP_DISCONNECTED
                r.setup_note = f"Disconnected: not held by {entity.title}'s owner (owner-only rule)"[:300]
                r.save(update_fields=["is_active", "setup_status", "setup_note", "updated"])
                log.warning("WaziPOS collection account row %s disconnected: holder %s is not the platform owner", r.pk, _holder_id(r))
    if mine:
        row = mine[0]
        if apply and (str(row.is_active) != "true" or row.administrator_id != entity.owner_id or row.owner_id != entity.owner_id
                      or row.setup_status != SETUP_OPEN or row.setup_note != LINK_NOTE):
            row.is_active, row.setup_status, row.setup_note = "true", SETUP_OPEN, LINK_NOTE
            row.owner_id = row.administrator_id = entity.owner_id
            row.save(update_fields=["is_active", "setup_status", "setup_note", "owner", "administrator", "updated"])
            log.info("WaziPOS collection account %s linked to %s (owner %s)", till, entity.pk, entity.owner_id)
        out.update(status="LINKED", message=f"{till} is {entity.title}'s collection account, held by its owner",
                   account={"id": str(row.id), "account_number": row.entity_account_number, "account_name": row.entity_account_name,
                            "account_type": row.account_type})
        return out
    out.update(status="MISSING", can_create=bool(user is not None and is_platform_owner(user, entity)),
               message=(f"{entity.title} has no collection account record for the WaziPOS collection account {till} held by its owner. "
                        "The owner (system super admin) creates it."))
    return out


def get_link(user, data=None):
    _require_superuser(user)
    return link_status(user)


def create_link(user, data=None):
    """SuperuserCreateWaziposCollectionAccount {account_name?}: the platform owner records the till on the platform business."""
    from authentication.utils.platform_entity import is_platform_owner
    from payments.models import EntityPSPCollectionAccount, PaymentServicesProvider

    _require_superuser(user)
    data = data or {}
    state = link_status(user)
    if state["status"] == "LINKED":
        return state
    if state["status"] != "MISSING":
        raise LinkError(state["message"])
    from authentication.utils.platform_entity import platform_entity

    entity = platform_entity()
    if not is_platform_owner(user, entity):
        raise LinkError(f"Only {entity.title}'s owner can create its collection account: the account and the business must have the same owner")
    psp = PaymentServicesProvider.objects.filter(psp_title="JAMBOPAY").first()
    if psp is None:
        raise LinkError("JamboPay is not set up as a payment provider")
    name = str(data.get("account_name") or "").strip()[:200] or f"{entity.title} - collection account"
    EntityPSPCollectionAccount.objects.create(
        entity=entity, psp=psp, currency="KES", entity_account_number=state["till"], entity_account_name=name,
        entity_account_phone=user.phone or None, account_type="WALLET", owner=user, administrator=user,
        is_active="true", is_collection_wallet=False, setup_status="OPEN", setup_note=LINK_NOTE,
    )
    log.info("WaziPOS collection account %s created on %s by its owner %s", state["till"], entity.pk, user.pk)
    return link_status(user)
