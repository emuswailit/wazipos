# transport/utils/collection_accounts.py
#
# Every vehicle gets its own JamboPay wallet, the Vehicle Collection Account
# (transport.models.VehicleCollectionAccount), named "<REG> - collection account".
#
#   - Created with the vehicle (create_vehicle / create_vehicle_by_agent call
#     schedule_collection_account): a FAILED row is saved at once and the wallet is
#     opened right after the commit, so a JamboPay outage never blocks adding a vehicle.
#   - Held on the JamboPay profile of the vehicle's administrator (else its owner):
#     their wallet PIN releases payouts from it.
#   - Retried with OpenVehicleCollectionAccount (transport API) or
#     `python manage.py transport_open_collection_accounts` (all vehicles without one).
#
# Only INTRACITY vehicles must have one. INTERCITY vehicles may skip it: their fares then
# go to the sacco's own collection wallet (payments.EntityPSPCollectionAccount, type
# WALLET, "<SACCO> - collection account"), opened on the sacco owner's JamboPay profile
# the first time an intercity vehicle without its own wallet is added.

import logging

from django.db import transaction

from transport import models

log = logging.getLogger(__name__)


class CollectionAccountError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def account_name(vehicle):
    return f"{(vehicle.registration or vehicle.title or 'Vehicle').upper()} - collection account"


def holder_of(vehicle):
    admin = getattr(vehicle, "administrator", None)
    return getattr(admin, "user", None) or vehicle.owner


def collection_account_of(vehicle, active_only=True):
    qs = models.VehicleCollectionAccount.objects.filter(vehicle=vehicle)
    if active_only:
        qs = qs.filter(status=models.VehicleCollectionAccount.Status.ACTIVE).exclude(account_number=None)
    return qs.first()


def _psp():
    try:
        from payments.models import PaymentServicesProvider

        return PaymentServicesProvider.objects.filter(psp_title="JAMBOPAY").first()
    except Exception:  # noqa: BLE001
        return None


def open_collection_account(vehicle):
    """Open (or re-open) the vehicle's JamboPay wallet. Returns the account row."""
    from payments.models import UserWallets
    from payments.utils import user_wallets

    row, _ = models.VehicleCollectionAccount.objects.get_or_create(
        vehicle=vehicle, defaults={"entity": vehicle.entity, "account_name": account_name(vehicle), "currency": "KES", "owner": vehicle.owner},
    )
    if row.status == models.VehicleCollectionAccount.Status.ACTIVE and row.account_number:
        return row
    holder = holder_of(vehicle)
    if not holder:
        row.note = "The vehicle has no administrator or owner to hold its wallet"
        row.save(update_fields=["note", "updated"])
        raise CollectionAccountError(row.note)
    try:
        msisdn, _profile, accounts = user_wallets.ensure_profile(holder)
        number = user_wallets.open_account(msisdn, account_name(vehicle), "WaziPOS vehicle collection account", accounts)
    except user_wallets.WalletError as e:
        row.holder, row.status, row.note = holder, models.VehicleCollectionAccount.Status.FAILED, "; ".join(e.errors)[:300]
        row.save()
        raise CollectionAccountError("The collection account could not be opened", e.errors)
    # It must be the vehicle's own wallet: never a personal wallet or another vehicle's.
    clash = UserWallets.objects.filter(account_number=number).exists() or models.VehicleCollectionAccount.objects.filter(account_number=number).exclude(pk=row.pk).exists()
    if clash:
        row.holder, row.status = holder, models.VehicleCollectionAccount.Status.FAILED
        row.note = "JamboPay returned a wallet that is already in use; check the registration and retry"
        row.save()
        raise CollectionAccountError(row.note)
    row.account_number, row.holder, row.status, row.note = number, holder, models.VehicleCollectionAccount.Status.ACTIVE, None
    row.account_name, row.currency, row.psp = account_name(vehicle), "KES", row.psp or _psp()
    row.save()
    return row


def needs_collection_account(vehicle, requested=False):
    """Intracity vehicles always have one; intercity vehicles only when asked for."""
    scope = str(getattr(vehicle, "service_scope", "") or models.ServiceScope.INTRACITY).upper()
    return scope == models.ServiceScope.INTRACITY or bool(requested)


def wants(details):
    """entity / vehicle details flag: {"collection_account": true}."""
    return str((details or {}).get("collection_account", "")).lower() in ("true", "1", "yes", "on")


def schedule_collection_account(vehicle):
    """Called when a vehicle needs its account: record it, open it after the commit."""
    models.VehicleCollectionAccount.objects.get_or_create(
        vehicle=vehicle, defaults={"entity": vehicle.entity, "account_name": account_name(vehicle), "currency": "KES", "owner": vehicle.owner, "holder": holder_of(vehicle)},
    )
    vehicle_id = vehicle.pk

    def _open():
        try:
            v = models.Vehicles.objects.select_related("administrator__user", "owner").get(pk=vehicle_id)
            open_collection_account(v)
        except Exception as e:  # noqa: BLE001 - recorded on the row; retried later
            log.warning("Vehicle %s collection account not opened: %s", vehicle_id, e)

    transaction.on_commit(_open)


def account_json(row):
    if not row:
        return None
    return {
        "id": str(row.id), "vehicle": str(row.vehicle_id) if row.vehicle_id else None,
        "account_number": row.account_number, "account_name": row.account_name, "status": row.status,
        "note": row.note, "holder": str(row.holder_id) if row.holder_id else None,
    }


def open_for_user(data, user):
    """API: OpenVehicleCollectionAccount {vehicle} — the vehicle's owner, administrator or entity staff."""
    vehicle = models.Vehicles.objects.select_related("administrator__user", "owner").filter(id=str(data.get("vehicle") or "")).first()
    if not vehicle:
        return ["Vehicle not found"], None
    allowed = user.is_staff or vehicle.owner_id == user.pk or getattr(getattr(vehicle.administrator, "user", None), "pk", None) == user.pk or vehicle.entity_id == getattr(user, "entity_id", None)
    if not allowed:
        return ["You can't manage this vehicle"], None
    try:
        return [], account_json(open_collection_account(vehicle))
    except CollectionAccountError as e:
        return e.errors, None


# ---------------------------------------------------------------- the sacco's collection wallet

def entity_collection_account(entity):
    """The sacco's active collection wallet (payments.EntityPSPCollectionAccount, WALLET), or None."""
    if not entity:
        return None
    from payments.models import EntityPSPCollectionAccount

    return (
        EntityPSPCollectionAccount.objects.filter(entity=entity, account_type="WALLET", is_active="true")
        .exclude(entity_account_number="").order_by("-created").first()
    )


def open_entity_collection_account(entity):
    """Open the sacco's own JamboPay wallet on its owner's profile (idempotent)."""
    from payments.models import EntityPSPCollectionAccount, UserWallets
    from payments.utils import user_wallets

    existing = entity_collection_account(entity)
    if existing:
        return existing
    holder = entity.owner
    if not holder:
        raise CollectionAccountError(f"{entity.title} has no owner to hold its collection wallet")
    psp = _psp()
    if not psp:
        raise CollectionAccountError("JamboPay is not set up as a payment provider")
    name = f"{entity.title} - collection account"
    try:
        msisdn, _profile, accounts = user_wallets.ensure_profile(holder)
        number = user_wallets.open_account(msisdn, name, "WaziPOS sacco collection account", accounts)
    except user_wallets.WalletError as e:
        raise CollectionAccountError(f"{entity.title}'s collection wallet could not be opened", e.errors)
    clash = UserWallets.objects.filter(account_number=number).exists() or models.VehicleCollectionAccount.objects.filter(account_number=number).exists()
    if clash:
        raise CollectionAccountError("JamboPay returned a wallet already in use; check the sacco name and retry")
    return EntityPSPCollectionAccount.objects.create(
        entity=entity, psp=psp, currency="KES", entity_account_number=number, entity_account_name=name,
        entity_account_phone=msisdn, account_type="WALLET", owner=holder, is_active="true",
    )


def schedule_entity_collection_account(entity):
    """Open the sacco wallet after the commit, unless it already has one."""
    if entity_collection_account(entity):
        return
    entity_id = entity.pk

    def _open():
        from authentication.models import Entities

        try:
            open_entity_collection_account(Entities.objects.get(pk=entity_id))
        except Exception as e:  # noqa: BLE001 - retried from OpenEntityCollectionAccount
            log.warning("Sacco %s collection wallet not opened: %s", entity_id, e)

    transaction.on_commit(_open)


def open_entity_for_user(data, user):
    """API: OpenEntityCollectionAccount — the signed-in sacco's own collection wallet (owner / staff)."""
    from authentication.models import Entities

    entity = Entities.objects.filter(id=str(data.get("entity") or "")).first() if (user.is_staff and data.get("entity")) else user.entity
    if not entity:
        return ["No sacco"], None
    if not (user.is_staff or entity.owner_id == user.pk):
        return ["Only the sacco's owner can open its collection wallet"], None
    try:
        row = open_entity_collection_account(entity)
    except CollectionAccountError as e:
        return e.errors, None
    return [], {"entity": str(entity.id), "account_number": row.entity_account_number, "account_name": row.entity_account_name}
