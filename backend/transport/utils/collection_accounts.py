# transport/utils/collection_accounts.py
#
# Every vehicle gets its own JamboPay wallet, its till (payments.JambopayAccounts kind VEHICLE,
# one current till per vehicle), named "<REG> - collection account".
#
#   - Created with the vehicle (create_vehicle / create_vehicle_by_agent call
#     schedule_collection_account): a FAILED row is saved at once and the wallet is
#     opened right after the commit, so a JamboPay outage never blocks adding a vehicle.
#   - Held on the JamboPay profile of the vehicle's administrator (else its owner):
#     their wallet PIN releases payouts from it.
#   - Retried with OpenVehicleCollectionAccount (transport API) or
#     `python manage.py transport_open_collection_accounts` (all vehicles without one).
#
# Who has which account:
#   Bodaboda                 NO vehicle wallet: fares go straight to the RIDER's own WaziPOS
#                            wallet (JambopayAccounts kind PERSONAL), see fares.fare_destination.
#   Matatu / Shuttle / Bus   always their own vehicle wallet, within the transport business,
#                            held by the individual who owns the vehicle (its administrator).
#   Other types              as below.
# Only INTRACITY vehicles must have one. INTERCITY vehicles may skip it: their fares then
# go to the sacco's own collection wallet (JambopayAccounts kind BUSINESS,
# "<SACCO> - collection account"), opened on the sacco owner's JamboPay profile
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


RIDER_PAID_TYPES = {"Bodaboda"}
# Always their own vehicle wallet, whatever the route: owned by individuals in a transport business.
OWN_WALLET_TYPES = {"Matatu", "Shuttle", "Bus"}


def rider_paid(vehicle):
    """Bodabodas: fares go to the rider's own wallet, never a vehicle or sacco wallet."""
    return str(getattr(vehicle, "vehicle_type", "") or "") in RIDER_PAID_TYPES


def rider_of(vehicle):
    """The boda's rider (its driver, else whoever collects its fares)."""
    return getattr(getattr(vehicle, "driver", None), "user", None) or getattr(vehicle, "collector", None)


def holder_of(vehicle):
    """
    Who the vehicle's money belongs to: a boda's rider; otherwise the individual who owns
    the vehicle (its administrator), else whoever added it. Their wallet PIN pays out.
    """
    if rider_paid(vehicle):
        return rider_of(vehicle)
    admin = getattr(vehicle, "administrator", None)
    return getattr(admin, "user", None) or vehicle.owner


def collection_account_of(vehicle, active_only=True):
    """The vehicle's till (JambopayAccounts kind VEHICLE): the active one, or (active_only=False) the current row."""
    from payments.models import JambopayAccounts

    if active_only:
        return (JambopayAccounts.objects.filter(kind="VEHICLE", vehicle=vehicle, status=JambopayAccounts.Status.ACTIVE)
                .exclude(account_number=None).first())
    return JambopayAccounts.vehicle_till(vehicle)


def _till_row(vehicle, holder=None):
    """The vehicle's current till row, made (FAILED until JamboPay opens it) if it has none."""
    from django.db import IntegrityError

    from payments.models import JambopayAccounts

    row = JambopayAccounts.vehicle_till(vehicle)
    if row is not None:
        return row
    try:
        with transaction.atomic():
            return JambopayAccounts.objects.create(
                kind="VEHICLE", vehicle=vehicle, entity=vehicle.entity, account_name=account_name(vehicle), currency="KES",
                holder=holder or holder_of(vehicle), status=JambopayAccounts.Status.FAILED)
    except IntegrityError:
        return JambopayAccounts.vehicle_till(vehicle)


def open_collection_account(vehicle):
    """Open (or re-open) the vehicle's JamboPay wallet. Returns the account row."""
    from payments.models import JambopayAccounts
    from payments.utils import user_wallets

    if rider_paid(vehicle):
        raise CollectionAccountError("Bodabodas have no vehicle wallet: fares go straight to the rider's own WaziPOS wallet")

    row = _till_row(vehicle)
    if row.status == JambopayAccounts.Status.ACTIVE and row.account_number:
        return row
    holder = holder_of(vehicle)
    if not holder:
        row.note = "The vehicle has no administrator or owner to hold its wallet"
        row.save(update_fields=["note", "updated"])
        raise CollectionAccountError(row.note)
    try:
        msisdn, _profile, profile_errors = user_wallets.ensure_profile(holder)
        number = user_wallets.open_account(msisdn, account_name(vehicle), "WaziPOS vehicle collection account", profile_errors)
    except user_wallets.WalletError as e:
        row.holder, row.status, row.note = holder, JambopayAccounts.Status.FAILED, "; ".join(e.errors)[:300]
        row.save()
        raise CollectionAccountError("The collection account could not be opened", e.errors)
    # It must be the vehicle's own wallet: never a personal wallet or another vehicle's.
    clash = JambopayAccounts.objects.filter(account_number=number).exclude(pk=row.pk).exists()
    if clash:
        row.holder, row.status = holder, JambopayAccounts.Status.FAILED
        row.note = "JamboPay returned a wallet that is already in use; check the registration and retry"
        row.save()
        raise CollectionAccountError(row.note)
    row.account_number, row.holder, row.status, row.note = number, holder, JambopayAccounts.Status.ACTIVE, None
    row.account_name, row.currency, row.entity_id = account_name(vehicle), "KES", vehicle.entity_id
    row.phone = msisdn
    row.save()
    return row


def needs_collection_account(vehicle, requested=False):
    """
    Bodabodas never (their rider's wallet); matatus, shuttles and buses always; other
    intracity vehicles always; other intercity vehicles only when asked for.
    """
    if rider_paid(vehicle):
        return False
    if str(getattr(vehicle, "vehicle_type", "") or "") in OWN_WALLET_TYPES:
        return True
    scope = str(getattr(vehicle, "service_scope", "") or models.ServiceScope.INTRACITY).upper()
    return scope == models.ServiceScope.INTRACITY or bool(requested)


def wants(details):
    """entity / vehicle details flag: {"collection_account": true}."""
    return str((details or {}).get("collection_account", "")).lower() in ("true", "1", "yes", "on")


def schedule_collection_account(vehicle):
    """Called when a vehicle needs its account: record it, open it after the commit."""
    _till_row(vehicle)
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
    """The sacco / transport company's collection wallet (payments/utils/entity_wallets.py), or None."""
    from payments.utils.entity_wallets import collection_wallet

    return collection_wallet(entity)


def open_entity_collection_account(entity):
    """Open the sacco / company collection wallet (payments/utils/entity_wallets.py)."""
    from payments.utils.entity_wallets import EntityWalletError, open_collection_wallet

    try:
        return open_collection_wallet(entity)
    except EntityWalletError as e:
        raise CollectionAccountError(e.message, e.errors)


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
    return [], {"entity": str(entity.id), "account_number": row.account_number, "account_name": row.account_name}
