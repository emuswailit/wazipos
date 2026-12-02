# authentication/utils/platform_entity.py
#
# The platform business: the ONE Entities row of entity_type "Default" (WaziPOS itself;
# historically titled "WAZIPOS", but the title can change, so it is never found by title).
#
#   * There is only one: authentication/models.py refuses to save a second "Default" entity.
#   * Its owner must be the system super user (Users.is_superuser); the same guard refuses
#     any other owner.
#   * Only that owner may add or change its payout accounts (where token payments and other
#     WaziPOS money are settled): platform_payout_errors() is checked on every path that
#     writes PayoutAccounts (payments/utils/wazipos_settlement.py, admin_payout_accounts.py,
#     payment_utils.py).

DEFAULT_TYPE = "Default"


def platform_entity_qs():
    from authentication.models import Entities

    return Entities.objects.filter(entity_type__iexact=DEFAULT_TYPE).order_by("created")


def platform_entity():
    """The platform business (entity_type "Default"), or None if it hasn't been created yet."""
    return platform_entity_qs().first()


def is_platform_entity(entity):
    return entity is not None and str(getattr(entity, "entity_type", "") or "").strip().lower() == DEFAULT_TYPE.lower()


def is_platform_owner(user, entity=None):
    """The system super user who owns the platform business."""
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "is_superuser", False):
        return False
    entity = entity if entity is not None else platform_entity()
    return entity is not None and entity.owner_id == user.pk


def platform_payout_errors(user, entity):
    """[] when `user` may add / change payout accounts of `entity`; a reason otherwise."""
    if not is_platform_entity(entity):
        return []
    if is_platform_owner(user, entity):
        return []
    if entity.owner_id is None:
        return [
            f"{entity.title} has no owner yet. Its owner must be the system super admin "
            "(python manage.py platform_entity --owner <email>), and only they can change its payout accounts."
        ]
    return [f"Only the owner of {entity.title} (the system super admin) can change its payout accounts"]
