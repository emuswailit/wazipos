# core/shop_status.py
#
# A vendor's own switches (authentication.Entities):
#   delivery_enabled  take delivery orders or not. Off: buyers are offered pickup only
#                     (logistics/utils/deliveries.py delivery_location_errors).
#   (no switch)       a business with no active delivery persons of its own
#                     (logistics.DeliveryAgent) takes no delivery orders either: pickup only
#                     until it adds one (user rule, 2026-12-17).
#   closed_on         closed for that day. Buyers can't place orders with the business
#                     that day (shop, B2B, food); it opens again by itself the next day.
#                     The vendor's own staff can still record sales and orders.
# Set by the business's staff (SetShopStatus, authentication/views.py usersAPIView).

from django.core.exceptions import ValidationError
from django.utils import timezone

CLOSED_MESSAGE = "{name} is closed today{note}. Try again tomorrow."
DELIVERY_OFF_MESSAGE = "{name} isn't taking delivery orders right now. Choose pickup instead."
NO_DELIVERY_PERSONS_MESSAGE = "{name} doesn't deliver yet. Choose pickup instead."
_PERSONS_CACHE = "wazipos:has-delivery-persons:{}"


class ShopClosedError(ValidationError):
    pass


def is_open(entity) -> bool:
    return entity is None or getattr(entity, "closed_on", None) != timezone.localdate()


def has_delivery_persons(entity) -> bool:
    """The business has at least one active delivery person of its own. Cached a minute (listings ask per business)."""
    if entity is None or not getattr(entity, "pk", None):
        return False
    from django.core.cache import cache

    key = _PERSONS_CACHE.format(entity.pk)
    try:
        hit = cache.get(key)
    except Exception:  # noqa: BLE001 - no cache: just ask the database
        hit = None
    if hit is not None:
        return bool(hit)
    try:
        from logistics.models import DeliveryAgent

        found = DeliveryAgent.objects.filter(entity_id=entity.pk, is_active=True).exists()
    except Exception:  # noqa: BLE001 - e.g. before migrations
        return False
    try:
        cache.set(key, 1 if found else 0, 60)
    except Exception:  # noqa: BLE001
        pass
    return found


def forget_delivery_persons(entity_id):
    """After the business's delivery persons change."""
    from django.core.cache import cache

    try:
        cache.delete(_PERSONS_CACHE.format(entity_id))
    except Exception:  # noqa: BLE001
        pass


def takes_delivery(entity) -> bool:
    return (entity is not None and bool(getattr(entity, "delivery_enabled", True)) and is_open(entity)
            and has_delivery_persons(entity))


def closed_message(entity):
    note = f" ({entity.closed_note})" if getattr(entity, "closed_note", "") else ""
    return CLOSED_MESSAGE.format(name=entity.title, note=note)


def delivery_off_message(entity):
    if not is_open(entity):
        return closed_message(entity)
    if bool(getattr(entity, "delivery_enabled", True)) and not has_delivery_persons(entity):
        return NO_DELIVERY_PERSONS_MESSAGE.format(name=entity.title)
    return DELIVERY_OFF_MESSAGE.format(name=entity.title)


def takes_mobile_money(entity) -> bool:
    """It has an open business wallet (user rule, 2026-12-30): otherwise mobile money isn't offered."""
    from payments.utils.entity_wallets import takes_payments

    return takes_payments(entity)


def status(entity):
    return {
        # No open business wallet: the app leaves mobile money out of the payment methods.
        "takes_mobile_money": takes_mobile_money(entity),
        "open_today": is_open(entity),
        "delivery_enabled": bool(getattr(entity, "delivery_enabled", True)),
        "takes_delivery": takes_delivery(entity),
        # No delivery persons of its own: pickup only until one is added (Deliveries → Delivery team).
        "has_delivery_persons": has_delivery_persons(entity),
        "closed_note": getattr(entity, "closed_note", "") or "",
    }


def set_status(entity, data):
    """SetShopStatus {open_today?, delivery_enabled?, closed_note?}."""
    fields = []
    if "open_today" in data:
        open_today = str(data.get("open_today")).lower() in ("true", "1", "yes")
        entity.closed_on = None if open_today else timezone.localdate()
        fields.append("closed_on")
        if open_today:
            entity.closed_note = ""
            fields.append("closed_note")
    if "delivery_enabled" in data:
        entity.delivery_enabled = str(data.get("delivery_enabled")).lower() in ("true", "1", "yes")
        fields.append("delivery_enabled")
    if "closed_note" in data and not is_open(entity):
        entity.closed_note = str(data.get("closed_note") or "")[:200]
        fields.append("closed_note")
    if fields:
        entity.save(update_fields=sorted(set(fields)))
    return status(entity)


# ---------------------------------------------------------------- guards

ORDER_SELLERS = (
    # (model, seller field): new orders placed with a business closed today are refused
    ("retailers.CustomerOrders", "entity"),
    ("restaurants.FoodOrder", "entity"),
    ("wholesalers.RetailerOrders", "wholesaler"),
    ("distributors.WholesalerOrders", "distributor"),
    ("manufacturers.DistributorOrders", "manufacturer"),
    ("manufacturers.DistributorPurchaseOrders", "manufacturer"),
)


def _acting_user():
    """The user of the current API request, or None outside a request (Celery, commands)."""
    try:
        from core.current_request import get_current_user

        return get_current_user()
    except Exception:
        return None


def _guard(seller_field):
    def guard(sender, instance, **kwargs):
        if not instance._state.adding:
            return
        seller_id = getattr(instance, f"{seller_field}_id", None)
        if not seller_id:
            return
        seller = sender._meta.get_field(seller_field).related_model._base_manager.filter(pk=seller_id).first()
        if seller is None or is_open(seller):
            return
        user = _acting_user()
        if user is None or getattr(user, "entity_id", None) == seller.id:
            return  # background jobs, or the vendor's own staff
        raise ShopClosedError(closed_message(seller))

    return guard


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import pre_save

    for label, field in ORDER_SELLERS:
        try:
            pre_save.connect(_guard(field), sender=apps.get_model(label), dispatch_uid=f"shop-closed-{label}", weak=False)
        except LookupError:
            pass

    # Delivery persons added / changed / removed: whether the business delivers is asked again.
    from django.db.models.signals import post_delete, post_save

    def _persons_changed(sender, instance, **kwargs):
        if getattr(instance, "entity_id", None):
            forget_delivery_persons(instance.entity_id)

    try:
        agent = apps.get_model("logistics.DeliveryAgent")
        post_save.connect(_persons_changed, sender=agent, dispatch_uid="delivery-persons-changed-save", weak=False)
        post_delete.connect(_persons_changed, sender=agent, dispatch_uid="delivery-persons-changed-delete", weak=False)
    except LookupError:
        pass
