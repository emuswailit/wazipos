# core/demo.py — the demo sandbox fence.
#
# Demo data (manage.py load_demo_data) lives in the normal tables so every screen works for
# demos, but it is fenced off from real data:
#
#   Entities.is_demo   a demo business (set by WaziPOS admins / the demo loader).
#   Products.is_demo   a demo catalogue item: only demo businesses can see or stock it.
#   Users.demo_mode    the user browses in Demo mode: they see demo businesses and ONLY demo
#                      businesses; everyone else never sees them.
#   DemoRecord         everything the loader created, so --purge removes exactly that.
#
# Rules (enforced here and called from discovery, catalogue, order and payment code):
#   1. Discovery: a viewer sees businesses whose is_demo equals their own demo side
#      (viewer_is_demo). Real users never see demo businesses; Demo mode shows only them.
#   2. Trade: a buyer business and a seller business must be on the same side (check_trade).
#   3. Stock: a real business can't stock a demo product (check_stock — every stock line).
#   4. Money (user rule, 2026-12-12): every pay-in to a demo business terminates in the WaziPOS
#      collection account (payments/utils/entity_wallets: route_for / pay_in_target, route DEMO),
#      recorded in PayInRoutes against the business, order and payer, and kept off the payout
#      ledger and escrow (till_paid is 0 for a demo seller), so a demo business is never paid out.

from django.core.exceptions import ValidationError

DEMO_PAYMENT_MESSAGE = "This is a demo business: it can't take real payments. Pay with cash to try the order flow."
DEMO_TRADE_MESSAGE = "Demo businesses only trade with other demo businesses."
DEMO_STOCK_MESSAGE = "This is a demo product: only demo businesses can stock it."


class DemoFenceError(ValidationError):
    pass


def is_demo_entity(entity) -> bool:
    return bool(entity is not None and getattr(entity, "is_demo", False))


def viewer_is_demo(user) -> bool:
    """Which side the viewer is on: Demo mode, or working in a demo business."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "demo_mode", False):
        return True
    entity = getattr(user, "entity", None) if getattr(user, "entity_id", None) else None
    return is_demo_entity(entity)


def side(user=None, entity=None) -> bool:
    """The demo side for a query: the acting business when given, else the user."""
    if entity is not None:
        return is_demo_entity(entity)
    return viewer_is_demo(user)


def fence(qs, user=None, entity=None, prefix=""):
    """Only businesses on the viewer's side. prefix: the path to the Entities row, e.g. "entity__"."""
    return qs.filter(**{f"{prefix}is_demo": side(user, entity)})


def can_see(entity, user=None, acting=None) -> bool:
    """One business looked up by id (shop front, menu, booking): same side only."""
    return entity is not None and is_demo_entity(entity) == side(user, acting)


def fence_products(qs, entity=None, user=None, prefix=""):
    """Real businesses (and real users) never see demo catalogue items."""
    if side(user, entity):
        return qs
    return qs.exclude(**{f"{prefix}is_demo": True})


def check_trade(buyer, seller):
    if is_demo_entity(buyer) != is_demo_entity(seller):
        raise DemoFenceError(DEMO_TRADE_MESSAGE)


def check_stock(entity, product):
    if product is not None and getattr(product, "is_demo", False) and not is_demo_entity(entity):
        raise DemoFenceError(DEMO_STOCK_MESSAGE)


def refuses_money(entity) -> bool:
    """Kept for old callers. Demo payments are no longer refused: they go to WaziPOS (rule 4)."""
    return False


def record(obj, entity=None):
    """Remember a row the demo loader made (for --purge)."""
    from django.contrib.contenttypes.models import ContentType

    from products.models import DemoRecord

    DemoRecord.objects.get_or_create(
        content_type=ContentType.objects.get_for_model(type(obj)), object_id=str(obj.pk),
        defaults={"entity": entity},
    )
    return obj


# ---------------------------------------------------------------- hard guards (pre_save)

STOCK_LINE_MODELS = (
    "retailers.RetailerReceipts", "wholesalers.WholesalerReceipts",
    "distributors.DistributorReceipts", "manufacturers.ManufacturerBatches",
)
# (model, buyer field, seller field): B2B orders must stay on one side.
ORDER_MODELS = (
    ("wholesalers.RetailerOrders", "retailer", "wholesaler"),
    ("distributors.WholesalerOrders", "wholesaler", "distributor"),
    ("manufacturers.DistributorOrders", "entity", "manufacturer"),
    ("manufacturers.DistributorPurchaseOrders", "distributor", "manufacturer"),
)


def _related(instance, field):
    if not getattr(instance, f"{field}_id", None):
        return None
    return getattr(instance, field, None)


def _guard_stock_line(sender, instance, **kwargs):
    if not instance._state.adding and not getattr(instance, "_demo_check", False):
        # Existing lines: only when the product changes.
        old = sender.objects.filter(pk=instance.pk).values_list("product_id", flat=True).first()
        if old == instance.product_id:
            return
    check_stock(_related(instance, "entity"), _related(instance, "product"))


def _guard_order(buyer_field, seller_field):
    def guard(sender, instance, **kwargs):
        if not instance._state.adding:
            return
        buyer, seller = _related(instance, buyer_field), _related(instance, seller_field)
        if buyer is not None and seller is not None:
            check_trade(buyer, seller)
    return guard


def _guard_customer_order(sender, instance, **kwargs):
    """A shop order from a real shopper can't go to a demo shop, nor a Demo-mode shopper's to a real one."""
    if not instance._state.adding:
        return
    shop = _related(instance, "entity")
    customer = _related(instance, "customer")
    if shop is not None and customer is not None and is_demo_entity(shop) != viewer_is_demo(customer):
        raise DemoFenceError(DEMO_TRADE_MESSAGE)


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import pre_save

    for label in STOCK_LINE_MODELS:
        try:
            pre_save.connect(_guard_stock_line, sender=apps.get_model(label), dispatch_uid=f"demo-stock-{label}")
        except LookupError:
            pass
    for label, buyer, seller in ORDER_MODELS:
        try:
            pre_save.connect(_guard_order(buyer, seller), sender=apps.get_model(label), dispatch_uid=f"demo-order-{label}", weak=False)
        except LookupError:
            pass
    try:
        pre_save.connect(_guard_customer_order, sender=apps.get_model("retailers.CustomerOrders"), dispatch_uid="demo-customer-order")
    except LookupError:
        pass


def acting_is_demo(user) -> bool:
    """B2B: the side of the business the user is working in (Demo mode doesn't change it)."""
    entity = getattr(user, "entity", None) if getattr(user, "entity_id", None) else None
    return is_demo_entity(entity)


def hide_demo_products() -> bool:
    """
    Products.objects (the default manager) hides demo catalogue items from everyone outside
    the demo side during a request. Outside a request (management commands, Celery) nothing
    is hidden. Related lookups (line.product) use the base manager, so demo stock still works.
    WaziPOS staff see everything.
    """
    from core.current_request import get_current_request

    request = get_current_request()
    if request is None:
        return False
    user = getattr(request, "user", None)
    if user is None or not getattr(user, "is_authenticated", False):
        return True
    if getattr(user, "is_staff", False) or getattr(user, "is_superuser", False):
        return False
    return not viewer_is_demo(user)
