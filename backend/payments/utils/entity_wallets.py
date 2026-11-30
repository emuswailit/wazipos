# payments/utils/entity_wallets.py
#
# A business's own collection wallet (payments.EntityPSPCollectionAccount, type WALLET,
# is_collection_wallet=True, "<BUSINESS> - collection account"), opened on the owner's
# JamboPay profile. Which businesses get one depends on the entity type:
#
#   OPTIONAL   shops, pharmacies, wholesalers, groceries, restaurants, hotels: asked for
#              when the business is created (entity_details.collection_wallet = true) or
#              later (OpenMyCollectionWallet). With it, their customers' mobile-money
#              payments land in their own wallet; without it, WaziPOS collects them in
#              the main collection account and the payout ledger pays the business's
#              payout account.
#   REQUIRED   transport companies (intercity operators: buses, shuttles, ticketing and
#              bookings): every payment terminates in the company wallet; each ticket
#              still records its vehicle.
#   (Charities have their own wallet (charities app); intracity vehicles and bodabodas
#    have Vehicle Collection Accounts (transport app).)
#
# Routing: collection_target(entity, reference) is the account a pay-in goes to. When it
# is the business's own wallet the reference is recorded in WalletCollections, and the
# payout ledger leaves those payments out: they are already with the business.

import logging

from django.db import transaction

log = logging.getLogger(__name__)

WALLET_OPTIONAL_TYPES = {
    "GeneralRetailer", "PharmaceuticalRetailer", "GeneralWholesaler", "PharmaceuticalWholesaler",
    "Grocery", "Restaurant", "Hotel", "AgrovetRetailer", "AgrovetWholesaler", "Boutique",
}
WALLET_REQUIRED_TYPES = {"TransportCompany"}


class EntityWalletError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def wallet_rule(entity_type):
    """'REQUIRED' | 'OPTIONAL' | None for an entity type."""
    t = str(entity_type or "")
    if t in WALLET_REQUIRED_TYPES:
        return "REQUIRED"
    if t in WALLET_OPTIONAL_TYPES:
        return "OPTIONAL"
    return None


def collection_wallet(entity):
    """The business's own collection wallet opened through this flow, or None."""
    if not entity:
        return None
    from payments.models import EntityPSPCollectionAccount

    return (
        EntityPSPCollectionAccount.objects.filter(entity=entity, account_type="WALLET", is_active="true", is_collection_wallet=True)
        .exclude(entity_account_number="").order_by("-created").first()
    )


def _psp():
    from payments.models import PaymentServicesProvider

    return PaymentServicesProvider.objects.filter(psp_title="JAMBOPAY").first()


def open_collection_wallet(entity):
    """Open the business's own JamboPay collection wallet on its owner's profile (idempotent)."""
    from payments.models import EntityPSPCollectionAccount, UserWallets
    from payments.utils import user_wallets

    existing = collection_wallet(entity)
    if existing:
        return existing
    holder = entity.owner
    if not holder:
        raise EntityWalletError(f"{entity.title} has no owner to hold its collection wallet")
    psp = _psp()
    if not psp:
        raise EntityWalletError("JamboPay is not set up as a payment provider")
    name = f"{entity.title} - collection account"
    try:
        msisdn, _profile, accounts = user_wallets.ensure_profile(holder)
        number = user_wallets.open_account(msisdn, name, "WaziPOS business collection account", accounts)
    except user_wallets.WalletError as e:
        raise EntityWalletError(f"{entity.title}'s collection wallet could not be opened", e.errors)
    try:
        from transport.models import VehicleCollectionAccount

        vehicle_clash = VehicleCollectionAccount.objects.filter(account_number=number).exists()
    except Exception:  # noqa: BLE001
        vehicle_clash = False
    if UserWallets.objects.filter(account_number=number).exists() or vehicle_clash:
        raise EntityWalletError("JamboPay returned a wallet already in use; check the business name and retry")
    return EntityPSPCollectionAccount.objects.create(
        entity=entity, psp=psp, currency="KES", entity_account_number=number, entity_account_name=name,
        entity_account_phone=msisdn, account_type="WALLET", owner=holder, is_active="true", is_collection_wallet=True,
    )


def schedule_collection_wallet(entity):
    """Open the wallet after the commit (a JamboPay outage never blocks creating the business)."""
    if collection_wallet(entity):
        return
    entity_id = entity.pk

    def _open():
        from authentication.models import Entities

        try:
            open_collection_wallet(Entities.objects.get(pk=entity_id))
        except Exception as e:  # noqa: BLE001 - retried with OpenMyCollectionWallet
            log.warning("Entity %s collection wallet not opened: %s", entity_id, e)

    transaction.on_commit(_open)


def on_entity_created(entity, details):
    """Called by create_local_entity: open the collection wallet the type requires or the owner asked for."""
    rule = wallet_rule(entity.entity_type)
    asked = str((details or {}).get("collection_wallet", "")).lower() in ("true", "1", "yes", "on")
    if rule == "REQUIRED" or (rule == "OPTIONAL" and asked):
        schedule_collection_wallet(entity)


def _has_shipment(order):
    """The order is being delivered (riders are paid from the WaziPOS collection account)."""
    if order is None:
        return False
    try:
        rel = getattr(order, "shipment")
    except Exception:  # noqa: BLE001 - reverse one-to-one with no shipment
        return False
    if rel is None:
        return False
    exists = getattr(rel, "exists", None)
    return bool(exists()) if callable(exists) else True


def collection_target(entity, reference=None, order=None):
    """
    The account a customer pay-in for this business goes to: its own collection wallet if
    it has one (the reference is recorded so the payout ledger skips it), else the WaziPOS
    main collection account. Orders being delivered always go to WaziPOS: the buyer pays
    goods and shipping at once, and riders / couriers are paid from that account.
    """
    from payments.utils.collection import collection_account

    wallet = collection_wallet(entity)
    if not wallet or _has_shipment(order):
        return collection_account()
    if reference:
        from payments.models import WalletCollections

        WalletCollections.objects.get_or_create(reference=str(reference)[:64], defaults={"entity": entity, "account_number": wallet.entity_account_number})
    return wallet.entity_account_number


def wallet_collected_refs():
    """Queryset of references paid into businesses' own wallets (for the payout ledger)."""
    from payments.models import WalletCollections

    return WalletCollections.objects.values("reference")


def status_for(entity):
    """For the business screens: the rule for this type and the wallet, if any."""
    w = collection_wallet(entity)
    return {
        "rule": wallet_rule(entity.entity_type),
        "wallet": {"account_number": w.entity_account_number, "account_name": w.entity_account_name} if w else None,
    }


def open_for_user(data, user):
    """API: OpenMyCollectionWallet {entity?} — the business owner (or WaziPOS staff)."""
    from authentication.models import Entities

    entity = Entities.objects.filter(id=str(data.get("entity") or "")).first() if data.get("entity") else user.entity
    if not entity:
        raise EntityWalletError("No business")
    if not (user.is_staff or entity.owner_id == user.pk):
        raise EntityWalletError("Only the business owner can open its collection wallet")
    if not wallet_rule(entity.entity_type):
        raise EntityWalletError(f"{entity.title} collects through WaziPOS: no collection wallet for this type of business")
    open_collection_wallet(entity)
    return status_for(entity)
