# core/shop_status.py
#
# A vendor's own switches (authentication.Entities):
#   delivery_enabled  take delivery orders or not. Off: buyers are offered pickup only
#                     (logistics/utils/deliveries.py delivery_location_errors).
#   closed_on         closed for that day. Buyers can't place orders with the business
#                     that day (shop, B2B, food); it opens again by itself the next day.
#                     The vendor's own staff can still record sales and orders.
# Set by the business's staff (SetShopStatus, authentication/views.py usersAPIView).

from django.core.exceptions import ValidationError
from django.utils import timezone

CLOSED_MESSAGE = "{name} is closed today{note}. Try again tomorrow."
DELIVERY_OFF_MESSAGE = "{name} isn't taking delivery orders right now. Choose pickup instead."


class ShopClosedError(ValidationError):
    pass


def is_open(entity) -> bool:
    return entity is None or getattr(entity, "closed_on", None) != timezone.localdate()


def takes_delivery(entity) -> bool:
    return entity is not None and bool(getattr(entity, "delivery_enabled", True)) and is_open(entity)


def closed_message(entity):
    note = f" ({entity.closed_note})" if getattr(entity, "closed_note", "") else ""
    return CLOSED_MESSAGE.format(name=entity.title, note=note)


def delivery_off_message(entity):
    if not is_open(entity):
        return closed_message(entity)
    return DELIVERY_OFF_MESSAGE.format(name=entity.title)


def status(entity):
    return {
        "open_today": is_open(entity),
        "delivery_enabled": bool(getattr(entity, "delivery_enabled", True)),
        "takes_delivery": takes_delivery(entity),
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
