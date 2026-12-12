from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from core.demo import acting_is_demo, can_see, viewer_is_demo
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
# retailers/utils/retailer_utils.py
#
# Retailer utilities: receipts, orders, indents, out-of-stocks,
# payments, sales returns, and stock adjustments.

# ---------- Standard library ----------
from products.movements import moves as _moves
import datetime
import json
import math
from decimal import Decimal, InvalidOperation

import pytz
import requests
from decouple import config
from channels.layers import get_channel_layer
from asgiref.sync import async_to_sync
# ---------- Django ----------
from django.contrib.gis.geos import Point, fromstr
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.dateparse import parse_datetime

# ---------- DRF ----------
from rest_framework import exceptions, status
from rest_framework.response import Response

# ---------- Local apps ----------
from authentication.models import Entities, Users,CollectionPoints
from authentication.serializers import EntityMiniSerializer
from authentication.utils.utils import (
    generate_document_number,
    generate_reference_number,
    get_telco_by_phone_number,
    use_reference_number,
)
from authentication.validators.authentication_models_validators import (
    validate_entity,
    validate_user,
)
from core.date_utils import (
    get_formatted_from_date,
    get_formatted_to_date,
    get_today,
    get_tommorow,
    get_yesterday,
)
from core.utils import titlecase
from drugs.models import Formulations, Frequency, Routes
from employees.models import Employees
from employees.validators import employees_models_validators
from intergrations.jambopay.get_jp_token import get_auth_token
from intergrations.jambopay.jp_mobile_money_checkout import (
    jambopay_mobile_checkout,
)
from intergrations.jambopay.jambopay_wallet import (
    customer_order_payment,
    get_account_by_phone,
    jambopay_wallet_checkout,
)
from payments.models import (
    EntityPSPCollectionAccount,
    PaymentMethods,
    UserAccounts,
)
from payments.validators import payments_models_validators
from payments.validators.payments_models_validators import (
    validate_payment_method_exists,
)
from products.models import Preparation, ProductImages, Products
from products.serializers import ProductImageSerializer
from products.validators import product_models_validator
from retailers.models import CustomerOrderPayment
from retailers.validators.model_validators import (
    validate_retailer_price_discount,
    validate_retailer_quantity_discount,
)
from utils.logging import create_log
from wazi.utils import raise_custom_exception
from wholesalers.models import (
    RetailerOrderItems,
    RetailerOrderPayments,
    RetailerOrders,
    WholesalerPriceDiscountBanners,
    WholesalerPriceDiscounts,
    WholesalerQuantityDiscountBanners,
    WholesalerQuantityDiscounts,
    WholesalerReceipts,
)
from wholesalers.serializers import (
    WholesalerPriceDiscountBannersSerializer,
    WholesalerQuantityDiscountBannersSerializer,
)
from wholesalers.validators.wholesalers_models_validators import (
    validate_wholesaler_receipt,
)

# ---------- App-local ----------
from .. import models
from ..models import (
    BodaLocations,
    CustomerOrderItems,
    CustomerOrders,
    OrderEstimate,
    OutOfStock,
    ProductMovement,
    RetailerIndent,
    RetailerIndentItem,
    RetailerReceipts,
    RetailerVariations,
    ShippingAddress,
)
from ..serializers import RetailerIndentItemsSerializer
from ..validators import model_validators
from .inventory_utils import update_stock
from payments.utils.system_till import get_jambopay_token  # cached JamboPay token


# ===========================================================================
# Small numeric helpers
# ===========================================================================

def _q(value):
    """Quantize to 2 dp, half-up. None → Decimal('0.00')."""
    return Decimal(str(value or 0)).quantize(Decimal("0.01"))


def _to_decimal(value, default="0.00"):
    if value in (None, ""):
        return Decimal(default)
    try:
        return Decimal(str(value))
    except (TypeError, ValueError, InvalidOperation):
        return Decimal(default)


def _to_int(value, default=0):
    if value in (None, ""):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


# ===========================================================================
# Utility class + validators
# ===========================================================================

class Util:
    def is_product_drug(product):
        """Admin user can only create manufacturing entities."""
        return bool(product.preparation)


def product_and_entity_share_category(user, product):
    if user.entity.category != product.category:
        raise exceptions.ValidationError(
            "Product is not for this entity category"
        )


def verify_order_data(data):
    errors = []
    if "payment_method" not in data:
        errors.append("Payment method is required")

    if errors:
        raise exceptions.ValidationError(errors)
    return data


def check_order_has_items(order):
    order_items = CustomerOrderItems.objects.filter(customer_order=order)
    if order_items.count() < 1:
        order.delete()
        raise exceptions.ValidationError(
            "Order has no items. Please create a new order"
        )


def check_order_item_details(item):
    if not item["purchased_quantity"]:
        raise exceptions.ValidationError("Purchased quantity is required")
    if item["purchased_quantity"] < 1:
        raise exceptions.ValidationError(
            "Purchased quantity cannot be less than 1"
        )
    if not item["total_quantity"]:
        raise exceptions.ValidationError("Total quantity is required")
    if item["total_quantity"] < item["purchased_quantity"]:
        raise exceptions.ValidationError(
            "Total quantity cannot be less than purchased quantity"
        )
    if item["net_price"] == 0:
        raise exceptions.ValidationError("Net price cannot be zero")

    if not item["retailer_receipt"]:
        raise exceptions.ValidationError("Item ID is required")

    receipt = RetailerReceipts.objects.filter(
        id=item["retailer_receipt"],
        current_unit_quantity__gte=0,
    ).first()
    if not receipt:
        raise exceptions.ValidationError("Item not available")
    if receipt.current_unit_quantity < item["total_quantity"]:
        raise exceptions.ValidationError(
            f"Insufficient quantity, quantity "
            f"{receipt.current_unit_quantity} available"
        )

    if not item["item_price"]:
        raise exceptions.ValidationError("Item price is required")
    if not item["net_price"]:
        raise exceptions.ValidationError("Net price is required")


def custom_error_message(message):
    return Response(
        data={
            "response_code": 1,
            "response_message": f"{message}",
            "errors": ["An error occurred!"],
        },
        status=status.HTTP_200_OK,
    )


# ===========================================================================
# Receipts — create from an order
# ===========================================================================

@transaction.atomic
def create_retailer_receipts(item, retailer_order_obj, user):
    errors = []
    try:
        if str(getattr(item, "sale_unit", "FULL") or "FULL").upper() == "PART":
            return _create_part_receipt(item, retailer_order_obj, user)
        receipt = RetailerReceipts.objects.create(
            product=item.wholesaler_receipt.product,
            received_from=retailer_order_obj.wholesaler,
            entity=user.entity,
            owner=user,
            retailer_order=retailer_order_obj,
            retailer_order_item=item,
            wholesaler_receipt=item.wholesaler_receipt,
            unit_buying_price=item.item_final_price or item.item_net_price,
            unit_selling_price=(
                item.intended_retail_unit_price
                or item.item_final_price
                or item.item_net_price
            ),
            received_unit_quantity=item.total_quantity,
            current_unit_quantity=item.total_quantity,
            units_per_pack=item.wholesaler_receipt.product.units_per_pack,
            unit_of_receipt=item.unit_of_issue or "Pack",
            batch=item.wholesaler_receipt.batch,
            manufacture_date=item.wholesaler_receipt.manufacture_date,
            expiry_date=item.wholesaler_receipt.expiry_date,
            in_placement=False,
        )

        if item.is_received != "true":
            item.is_received = "true"
            item.save(update_fields=["is_received", "updated"])

        return receipt
    except IntegrityError as e:
        errors.append(str(e))
        raise_custom_exception(errors)


def _create_part_receipt(item, retailer_order_obj, user):
    """
    A line bought in parts (e.g. 30 kg of a 50 kg sack, 5 tots) goes on the
    shelf as whole units + an opened unit: the content is split with
    products/units.py. Prices: part price as bought; the whole-unit price is
    the part price x parts per unit (the shop can change both later).
    """
    from products.units import D, content_per_unit, part_size, parts_per_unit

    product = item.wholesaler_receipt.product
    content = D(item.part_quantity) * part_size(product)
    per_unit = content_per_unit(product)
    full = int(content // per_unit) if per_unit > 0 else 0
    open_content = content - (per_unit * full)
    part_cost = D(item.item_net_price or item.item_price)
    unit_cost = (part_cost * parts_per_unit(product)).quantize(Decimal("0.01"))
    receipt = RetailerReceipts.objects.create(
        product=product,
        received_from=retailer_order_obj.wholesaler,
        entity=user.entity,
        owner=user,
        retailer_order=retailer_order_obj,
        retailer_order_item=item,
        wholesaler_receipt=item.wholesaler_receipt,
        unit_buying_price=unit_cost,
        unit_selling_price=item.intended_retail_unit_price or unit_cost,
        part_selling_price=part_cost,
        received_unit_quantity=full,
        current_unit_quantity=full,
        open_content=open_content,
        units_per_pack=product.units_per_pack,
        unit_of_receipt=item.unit_of_issue or "Pack",
        batch=item.wholesaler_receipt.batch,
        manufacture_date=item.wholesaler_receipt.manufacture_date,
        expiry_date=item.wholesaler_receipt.expiry_date,
        in_placement=False,
    )
    if item.is_received != "true":
        item.is_received = "true"
        item.save(update_fields=["is_received", "updated"])
    return receipt


def retailer_order_is_received(order):
    """
    RetailerOrders.is_received defaults to "true", so it can't be trusted:
    an order counts as received once it has received_at or status RECEIVED.
    """
    return bool(order.received_at) or str(order.status).upper() == "RECEIVED"


def receive_retailer_order(data, user):
    """
    Retailer receives a PAID retailer order into stock: one RetailerReceipts
    row per order item, in the exact invoice quantity (total_quantity =
    purchased + free bonus), priced and batched as invoiced
    (create_retailer_receipts). Items already received (flag set, or a
    receipt exists for them) are skipped, so repeating the call can't
    double the stock. Returns (errors, order).
    """
    from wholesalers.services.retailer_order_payments import broadcast_order, heal_paid_flag

    order_id = str(data.get("retailer_order") or "").strip()
    if not order_id:
        return ["Retailer order ID is required"], None

    with transaction.atomic():
        order = (
            RetailerOrders.objects.select_for_update()
            .filter(id=order_id, retailer=user.entity)
            .first()
        )
        if not order:
            return ["Retailer order for provided ID does not exist"], None
        if str(order.status).upper() == "CANCELLED":
            return ["This order was cancelled"], None
        if retailer_order_is_received(order):
            return ["This order has already been received"], None
        # Paid = successful payments cover it (fixes a lagging is_paid flag).
        if not heal_paid_flag(order):
            return ["Pay for this order before receiving it"], None
        # Delivery orders (the retailer chose a delivery option) must be delivered first:
        # the last delivery leg, or collection at the courier's office with the
        # delivery code, sets delivered_at (logistics/utils/deliveries.py).
        # Pickup orders: the retailer has the goods, so receiving is the collection.
        # (is_delivered defaults to "true" on the model, so it can't be used.)
        from logistics.utils.deliveries import delivery_requested

        if delivery_requested(order) and not order.delivered_at:
            return ["This order hasn't been delivered yet"], None
        if not order.delivered_at:
            order.delivered_at = timezone.now()

        items = list(
            RetailerOrderItems.objects.select_related("wholesaler_receipt__product")
            .filter(retailer_order=order)
        )
        if not items:
            return ["This order has no items"], None

        already = set(
            RetailerReceipts.objects.filter(retailer_order=order)
            .values_list("retailer_order_item_id", flat=True)
        )
        missing = [str(it) for it in items if not it.wholesaler_receipt_id]
        if missing:
            return [f"These items have no wholesaler stock record: {', '.join(missing)}"], None

        for item in items:
            if str(item.is_received).lower() == "true" or item.id in already:
                continue
            if (item.total_quantity or 0) <= 0:
                continue
            create_retailer_receipts(item, order, user)

        order.is_received = "true"
        order.received_at = timezone.now()
        order.status = "RECEIVED"
        order.save()
        # Spread the delivery fee over the new receipts' landed cost.
        order.allocate_shipping_to_receipts(save=True)

    broadcast_order(order)
    return [], order


def confirm_item_in_retailer_order(receipt, retailer_order_obj):
    retailer_order_item_obj = None
    errors = []

    if not receipt["retailer_order_item"]:
        errors.append("Order item ID is required")
    else:
        if RetailerOrderItems.objects.filter(
            id=receipt["retailer_order_item"]
        ).exists():
            retailer_order_item_obj = RetailerOrderItems.objects.filter(
                id=receipt["retailer_order_item"]
            ).first()
            if retailer_order_item_obj.retailer_order != retailer_order_obj:
                errors.append(
                    f"{retailer_order_item_obj} : This item is not in "
                    f"the selected order"
                )
        else:
            errors.append(
                "No item was found in the order for the entered ID"
            )

    if not receipt["unit_selling_price"]:
        errors.append("Pack selling price is required")

    if errors:
        raise exceptions.ValidationError(errors)


# ===========================================================================
# Receipts — queries
# ===========================================================================

def get_retailer_receipts_for_entity(data, user):
    retailer_receipts = None
    entity = None
    entity_id = None

    if "entity" in data:
        entity_id = data["entity"]
    if entity_id:
        entity = validate_entity(entity_id)

    if entity:
        qs = (
            RetailerReceipts.objects
            .filter(entity=entity)
            .select_related(
                "product",
                "product__category",
                "product__manufacturer",
                "product__preparation",
                "product__preparation__formulation",
                "product__origin_country",
                "entity",
                "received_from",
            )
            .order_by("-created")
        )
        if qs.exists():
            return qs
        raise exceptions.ValidationError(
            "No items were retrieved for the selected entity"
        )


def get_retailer_receipts(user):
    retailer_receipts = []
    if RetailerReceipts.objects.filter(
        Q(current_unit_quantity__gte=1),
        entity=user.entity,
    ).exists():
        retailer_receipts = (
            RetailerReceipts.objects
            .filter(
                Q(current_unit_quantity__gte=1),
                entity=user.entity,
            )
            .order_by("expiry_date")
        )
    return retailer_receipts


def get_retailer_receipts_by_catgory(data, user):
    entity_id = None
    entity = None
    retailer_receipts = []

    try:
        entity_id = data["entity"]
        if entity_id == "":
            raise exceptions.ValidationError(
                "Entity ID should be a valid UUID"
            )
        entity = validate_entity(entity_id)
    except KeyError:
        raise exceptions.ValidationError("Entity ID is required")

    try:
        category = data["category"]
        if category == "":
            raise exceptions.ValidationError(
                "Category ID should be a valid UUID"
            )
        retailer_receipts = RetailerReceipts.objects.filter(
            entity=entity, product__category_id=category
        )
    except KeyError:
        raise exceptions.ValidationError("Category ID is required")

    return retailer_receipts


def get_retailer_receipt_details(data, user):
    try:
        retailer_receipt_id = data["retailer_receipt"]
        if RetailerReceipts.objects.filter(id=retailer_receipt_id).exists():
            return RetailerReceipts.objects.get(id=retailer_receipt_id)
    except KeyError:
        raise exceptions.ValidationError("Retailer receipt ID is required")


def search_receipts(data, user):
    search_param = None
    try:
        search_param = data["search_param"]
        if data["search_param"] == "":
            raise exceptions.ValidationError(
                "Search parameter cannot be empty"
            )

        if RetailerReceipts.objects.filter(
            Q(product__title__icontains=search_param)
            | Q(product__manufacturer__title__icontains=search_param)
            | Q(product__preparation__title__icontains=search_param),
            entity=user.entity,
        ).exists():
            return (
                RetailerReceipts.objects
                .filter(
                    Q(product__title__icontains=search_param)
                    | Q(product__manufacturer__title__icontains=search_param)
                    | Q(product__preparation__title__icontains=search_param),
                    entity=user.entity,
                )
                .all()
                .order_by("expiry_date")
            )
        return []

    except KeyError:
        raise exceptions.ValidationError("Search parameter is required")


def search_receipts_by_customer(data, user):
    search_param = None
    try:
        search_param = data["search_param"]
        if data["search_param"] == "":
            raise exceptions.ValidationError(
                "Search parameter cannot be empty"
            )

        if RetailerReceipts.objects.filter(
            Q(product__title__icontains=search_param)
            | Q(product__manufacturer__title__icontains=search_param)
            | Q(product__preparation__title__icontains=search_param),
            current_unit_quantity__gte=1,
        ).exists():
            return (
                RetailerReceipts.objects
                .filter(
                    Q(product__title__icontains=search_param)
                    | Q(product__manufacturer__title__icontains=search_param)
                    | Q(product__preparation__title__icontains=search_param),
                    current_unit_quantity__gte=1,
                )
                .all()
                .order_by("unit_selling_price")[:4]
            )
        return []

    except KeyError:
        raise exceptions.ValidationError("Search parameter is required")


# ===========================================================================
# Receipts — direct create / update (form flow)
# ===========================================================================

def validate_retailer_receipt_data(data, user):
    errors = []
    product = None
    received_from_obj = None

    employee = Employees.objects.filter(
        user=user, entity=user.entity, is_active="true",
    ).first()
    if not employee:
        return custom_error_message(
            f"You are not an active employee at "
            f"{titlecase(user.entity.title)}"
        )

    details = data.get("retailer_receipt_details", {})

    received_unit_quantity = details.get("received_unit_quantity")
    if received_unit_quantity in (None, "", 0, "0"):
        errors.append("Received unit quantity is required")
    else:
        try:
            if int(received_unit_quantity) < 1:
                errors.append("Unit quantity must be at least 1")
        except (TypeError, ValueError):
            errors.append("Unit quantity must be an integer")

    product_id = details.get("product")
    if not product_id:
        errors.append("Product ID is required")
    else:
        product = Products.objects.filter(id=product_id).first()
        if not product:
            raise exceptions.ValidationError(
                "Product with supplied ID does not exist"
            )

    if product and product.preparation:
        if not details.get("manufacture_date"):
            errors.append("Manufacture date is required")
        if not details.get("expiry_date"):
            errors.append("Expiry date is required")

    draft_id = details.get("draft_id")
    if draft_id:
        existing = RetailerReceipts.objects.filter(
            draft_id=draft_id, entity=user.entity,
        ).first()
        if existing:
            return [], existing

    unit_selling_price = details.get("unit_selling_price")
    if unit_selling_price in (None, ""):
        errors.append("Unit selling price is required")

    received_from_id = details.get("received_from")
    if received_from_id:
        received_from_obj = validate_entity(received_from_id)

    if errors:
        raise exceptions.ValidationError(errors)


@transaction.atomic
def create_retailer_receipt_directly(data, user, entity=None, onboarder=None):
    """
    Staff: a lot for their own entity (they must be an active employee there).
    Onboarders (authentication/onboarders.py) pass the shop being onboarded as
    `entity` and their AgentOnboarders row as `onboarder`; access was checked
    by the caller, and onboarders can only create, never update.
    """
    errors = []
    target_entity = entity or user.entity
    
    # 🟢 Wrap the ENTIRE function in a try/except so it NEVER crashes the view
    try:
        draft_id = None
        details = data.get("retailer_receipt_details", {})
        # Received in any unit of the product's ladder (a carton, a bag): in stock units (products/ladder.py).
        if details.get("unit_code"):
            from products.ladder import LadderError, normalize_receipt

            try:
                details = normalize_receipt(details)
            except LadderError as e:
                return [str(e)], None

        if not details.get("draft_id"):
            errors.append("Draft ID is required")
            return errors, None

        draft_id = details.get("draft_id")
        if draft_id:
            existing = RetailerReceipts.objects.filter(
                draft_id=draft_id
            ).first()
            if existing:
                return [], existing

        employee = None
        if onboarder is None:
            employee = Employees.objects.filter(
                user=user, entity=target_entity, is_active="true",
            ).first()
            if not employee:
                errors.append(
                    f"You are not an active employee at "
                    f"{titlecase(target_entity.title)}"
                )
                return errors, None

        manufacture_date = details.get("manufacture_date") or None
        expiry_date = details.get("expiry_date") or None

        received_from = None
        received_from_id = details.get("received_from")
        # 🟢 Check for empty string to prevent UUID validation crash
        if received_from_id and str(received_from_id).strip() != "":
            received_from = validate_entity(received_from_id)

        retailer_order_item = None
        roi_id = details.get("retailer_order_item")
        # 🟢 Check for empty string to prevent UUID validation crash
        if roi_id and str(roi_id).strip() != "":
            retailer_order_item = RetailerOrderItems.objects.filter(
                id=roi_id
            ).first()
            if retailer_order_item:
                if retailer_order_item.is_received == "true":
                    errors.append("Item is already received into inventory")
                    return errors, None
                if retailer_order_item.retailer_order.status != "RECEIVED":
                    errors.append(
                        "Order status for this item is not yet set to RECEIVED"
                    )
                    return errors, None

        received_unit_quantity = _to_int(
            details.get("received_unit_quantity")
        )
        unit_selling_price = _to_decimal(details.get("unit_selling_price"))
        unit_price_discount = _to_decimal(details.get("unit_price_discount"))
        unit_buying_price = _to_decimal(details.get("unit_buying_price"))
        unit_of_receipt = details.get("unit_of_receipt") or "Piece"

        product_id = details.get("product")
        # 🟢 Check for empty string to prevent UUID validation crash
        if not product_id or str(product_id).strip() == "":
            errors.append("Product ID is required")
            return errors, None

        product = Products.objects.filter(id=product_id).first()
        if not product:
            errors.append("Product with supplied ID does not exist")
            return errors, None

        batch = details.get("batch") or None
        bar_code = details.get("bar_code") or ""

        # Boutiques: the size / colour (products.ProductVariant) — its own stock line.
        from products.variants import resolve as resolve_variant

        variant_error, variant = resolve_variant(product, details.get("variant"))
        if variant_error:
            errors.append(variant_error)
            return errors, None
        if variant is not None:
            bar_code = bar_code or variant.bar_code or variant.sku or ""

        a_minute_ago = datetime.datetime.now() - datetime.timedelta(minutes=1)
        if RetailerReceipts.objects.filter(
            product_id=product_id,
            variant=variant,
            received_unit_quantity=received_unit_quantity,
            created__gte=a_minute_ago,
        ).exists():
            errors.append("You added a similar item less than a minute ago")
            return errors, None

        created = RetailerReceipts.objects.create(
            unit_of_receipt=unit_of_receipt,
            product=product,
            variant=variant,
            received_from=received_from,
            entity=target_entity,
            owner=user,
            received_unit_quantity=received_unit_quantity,
            current_unit_quantity=received_unit_quantity,
            manufacture_date=manufacture_date,
            expiry_date=expiry_date,
            batch=batch,
            bar_code=bar_code,
            employee=employee,
            onboarder=onboarder,
            draft_id=draft_id,
            retailer_order_item=retailer_order_item,
            unit_buying_price=unit_buying_price,
            unit_selling_price=unit_selling_price,
            units_per_pack=product.units_per_pack,
            unit_price_discount=unit_price_discount,
            # Sold in parts: price of one part (tot, kg ...) - products/units.py
            part_selling_price=_to_decimal(details.get("part_selling_price") or 0),
        )

        if retailer_order_item:
            retailer_order_item.is_received = "true"
            retailer_order_item.save(
                update_fields=["is_received", "updated"]
            )

        return [], created

    except Exception as e:
        import traceback
        traceback.print_exc() # This will print the exact line causing the crash in your server terminal
        errors.append(str(e))
        return errors, None


def validate_retailer_receipt_update_data(data):
    receipt = None
    errors = []
    try:
        if RetailerReceipts.objects.filter(
            id=data["retailer_receipt"]
        ).exists():
            receipt = RetailerReceipts.objects.filter(
                id=data["retailer_receipt"]
            ).first()
        else:
            errors.append("Retailer receipt for given ID does not exist")
    except KeyError:
        errors.append("Retailer receipt ID is required")

    if errors:
        raise exceptions.ValidationError(errors)


@transaction.atomic
@_moves("EDIT", "Stock line edited")
def update_retailer_receipt_directly(data, user):
    details = data.get("retailer_receipt_details", {})
    receipt = RetailerReceipts.objects.filter(
        id=data["retailer_receipt"]
    ).first()
    if not receipt:
        raise exceptions.ValidationError("Retailer receipt not found")

    changed = []

    if details.get("current_unit_quantity"):
        receipt.current_unit_quantity = _to_int(
            details["current_unit_quantity"]
        )
        changed.append("current_unit_quantity")

    if details.get("unit_of_receipt"):
        receipt.unit_of_receipt = details["unit_of_receipt"]
        changed.append("unit_of_receipt")

    if details.get("received_from"):
        receipt.received_from = validate_entity(details["received_from"])
        changed.append("received_from")

    if details.get("unit_selling_price"):
        receipt.unit_selling_price = _to_decimal(
            details["unit_selling_price"]
        )
        changed.append("unit_selling_price")

    if details.get("unit_buying_price"):
        receipt.unit_buying_price = _to_decimal(
            details["unit_buying_price"]
        )
        changed.append("unit_buying_price")

    # Sold in parts: part price, and a count of what's left in the opened unit.
    if details.get("part_selling_price") not in (None, ""):
        receipt.part_selling_price = _to_decimal(details["part_selling_price"])
        changed.append("part_selling_price")

    if details.get("open_content") not in (None, ""):
        from products.units import content_per_unit

        open_content = _to_decimal(details["open_content"])
        cap = content_per_unit(receipt.product)
        if open_content < 0 or (cap > 0 and open_content >= cap):
            raise exceptions.ValidationError("What's left in the opened unit must be less than a whole unit")
        receipt.open_content = open_content
        changed.append("open_content")

    if details.get("unit_price_discount"):
        receipt.unit_price_discount = _to_decimal(
            details["unit_price_discount"]
        )
        changed.append("unit_price_discount")

    if details.get("batch"):
        receipt.batch = details["batch"]
        changed.append("batch")

    if details.get("bar_code"):
        bar_code = details["bar_code"]
        if not receipt.product.bar_code:
            receipt.product.bar_code = bar_code
            receipt.product.save(update_fields=["bar_code"])
        receipt.bar_code = bar_code
        changed.append("bar_code")

    if details.get("manufacture_date"):
        receipt.manufacture_date = details["manufacture_date"]
        changed.append("manufacture_date")

    if details.get("expiry_date"):
        receipt.expiry_date = details["expiry_date"]
        changed.append("expiry_date")

    if details.get("is_active"):
        receipt.is_active = details["is_active"]
        changed.append("is_active")

    if changed:
        changed.append("final_unit_selling_price")
        changed.append("updated")
        receipt.save(update_fields=changed)

    return receipt


# ===========================================================================
# Out of stock / product movement
# ===========================================================================

def get_products(customerOrderItem):
    return customerOrderItem.retailer_receipt.product


def get_products_from_os(outOfStocks):
    return outOfStocks.product


def get_unique_products(item):
    return item.product


def get_current_balance(product):
    total = (
        RetailerReceipts.objects
        .filter(product=product, current_unit_quantity__gte=0)
        .aggregate(total=Sum("current_unit_quantity"))["total"]
    ) or 0
    return total


def get_product_movement(data, user):
    """
    The product's movements at this shop in the period, from the stock movement log
    (products/movements.py): every receipt, sale (whole or parts), return, count, adjustment
    and cancellation, in base units (tots, kg, tablets, pieces). Balance runs from the stock
    held before the period.
    """
    from django.db.models import Sum

    from products.models import StockMovement

    if not data.get("product"):
        raise exceptions.ValidationError("Product ID is required")

    product = product_models_validator.validate_product(data["product"])
    from_date = get_formatted_from_date(data)
    to_date = get_formatted_to_date(data)

    log = StockMovement.objects.filter(product=product, entity=user.entity, tier="RETAILER")
    opening = log.filter(created__lt=from_date).aggregate(q=Sum("quantity"))["q"] or Decimal("0")

    ProductMovement.objects.filter(product=product, entity=user.entity, owner=user).delete()
    balance = Decimal(opening)
    for m in log.filter(created__gte=from_date, created__lte=to_date).order_by("created"):
        balance += m.quantity
        ProductMovement.objects.create(
            product=product,
            transaction_date=m.created,
            quantity=int(abs(m.quantity).to_integral_value()),
            direction="RECEIPT" if m.quantity > 0 else "ISSUE",
            balance=int(balance.to_integral_value()),
            retailer_receipt_id=m.line_id if m.line_model == "retailers.RetailerReceipts" else None,
            customer_order_item=None,
            owner=user,
            entity=user.entity,
        )
    movements = ProductMovement.objects.filter(product=product, entity=user.entity, owner=user)
    return movements.order_by("-transaction_date")


@transaction.atomic
def create_out_of_stock_item(data, user):
    errors = []
    product = None
    required_quantity = None
    customer = None
    customer_phone = None
    customer_name = None
    unit_of_receipt = "Piece"
    is_special_order = False

    if not "product" in data:
        errors.append("Product ID is required")
    else:
        product = product_models_validator.validate_product(data["product"])

    if not "required_quantity" in data:
        errors.append("Quantity required")
    else:
        required_quantity = int(data["required_quantity"])

    if "customer" in data:
        customer = validate_user(data["customer"])
        customer_name = customer.first_name + " " + customer.last_name
        customer_phone = customer.phone

    if "customer_name" in data:
        customer_name = data["customer_name"]

    if "unit_of_receipt" in data:
        unit_of_receipt = data["unit_of_receipt"]

    if "customer_phone" in data:
        customer_phone = data["customer_phone"]

    if "is_special_order" in data:
        is_special_order = data["is_special_order"]

    if errors:
        return errors, None

    if not is_special_order:
        if RetailerReceipts.objects.filter(
            product=product,
            current_unit_quantity__gte=required_quantity,
            entity=user.entity,
        ).exists():
            item = RetailerReceipts.objects.filter(
                product=product,
                current_unit_quantity__gte=required_quantity,
                entity=user.entity,
            ).first()
            errors.append(
                f"Quantity {item.current_unit_quantity} of "
                f"{item.product.title} is available at "
                f"{user.entity.title.upper()}"
            )
            return errors, None

    two_minutes_ago = datetime.datetime.now() - datetime.timedelta(minutes=2)
    if OutOfStock.objects.filter(
        product=product,
        required_quantity=required_quantity,
        created__gte=two_minutes_ago,
    ).exists():
        errors.append("A similar entry was done in under 2 minutes ago")
        return errors, None

    created = OutOfStock.objects.create(
        product=product,
        owner=user,
        required_quantity=required_quantity,
        is_special_order=is_special_order,
        customer=customer,
        unit_of_receipt=unit_of_receipt,
        customer_name=customer_name,
        customer_phone=customer_phone,
        entity=user.entity,
    )
    return [], created


@transaction.atomic
def update_out_of_stock_item(data, user):
    errors = []
    out_of_stock_item = None

    if not data.get("out_of_stock_item_id"):
        errors.append("Out of stock item ID is required")
        return errors, None

    if OutOfStock.objects.filter(
        id=data["out_of_stock_item_id"]
    ).exists():
        out_of_stock_item = OutOfStock.objects.filter(
            id=data["out_of_stock_item_id"]
        ).first()
    else:
        errors.append("No item with provided ID found")
        return errors, None

    if "product" in data:
        product = product_models_validator.validate_product(data["product"])
        out_of_stock_item.product = product
        out_of_stock_item.save()

    if "required_quantity" in data:
        out_of_stock_item.required_quantity = int(
            data["required_quantity"]
        )
        out_of_stock_item.save()

    if "customer_name" in data:
        out_of_stock_item.customer_name = data["customer_name"]
        out_of_stock_item.save()

    if "unit_of_issue" in data:
        out_of_stock_item.unit_of_issue = data["unit_of_issue"]
        out_of_stock_item.save()

    if "customer_phone" in data:
        out_of_stock_item.customer_phone = data["customer_phone"]
        out_of_stock_item.save()

    if "is_special_order" in data:
        out_of_stock_item.is_special_order = data["is_special_order"]
        out_of_stock_item.save()

    return [], out_of_stock_item


def retrieve_out_of_stock_items(user):
    items = []
    if OutOfStock.objects.filter(entity=user.entity).exists():
        items = OutOfStock.objects.filter(entity=user.entity).all()
    return items


# ===========================================================================
# Wholesale offers
# ===========================================================================

def get_wholesale_offers_for_product(product):
    wholesaler_offerings = []

    receipts = (
        WholesalerReceipts.objects
        .filter(product=product, current_unit_quantity__gte=0)
        .order_by("-unit_selling_price")[:3]
    )

    for receipt in receipts:
        price_discount = {}
        quantity_discount = {}
        price_discount_banners = []
        quantity_discount_banners = []

        wpd = WholesalerPriceDiscounts.objects.filter(
            wholesaler_receipt=receipt, is_active="true",
        ).first()
        if wpd:
            for banner in WholesalerPriceDiscountBanners.objects.filter(
                wholesaler_price_discount=wpd,
            ):
                price_discount_banners.append(
                    {"banner": banner.price_discount_banner.url}
                )
            price_discount = {
                "id": wpd.id,
                "title": wpd.title,
                "percent": wpd.percent,
                "normal_price": wpd.normal_price,
                "offer_price": wpd.offer_price,
                "is_active": wpd.is_active,
                "start": wpd.start,
                "end": wpd.end,
                "banners": price_discount_banners,
            }

        wqd = WholesalerQuantityDiscounts.objects.filter(
            wholesaler_receipt=receipt, is_active="true",
        ).first()
        if wqd:
            for banner in WholesalerQuantityDiscountBanners.objects.filter(
                wholesaler_quantity_discount=wqd,
            ):
                quantity_discount_banners.append(
                    {"banner": banner.quantity_discount_banner.url}
                )
            quantity_discount = {
                "id": wqd.id,
                "title": wqd.title,
                "limit_quantity": wqd.limit_quantity,
                "awarded_quantity": wqd.awarded_quantity,
                "is_active": wqd.is_active,
                "start": wqd.start,
                "end": wqd.end,
                "banners": quantity_discount_banners,
            }

        wholesaler_offerings.append({
            "wholesale_inventory_id": receipt.id,
            "wholesale_id": (
                receipt.received_from.id if receipt.received_from else None
            ),
            "wholesale_title": (
                receipt.received_from.title if receipt.received_from else ""
            ),
            "current_unit_quantity": receipt.current_unit_quantity,
            "unit_selling_price": receipt.unit_selling_price,
            "final_unit_selling_price": receipt.final_unit_selling_price,
            "recommended_retail_price": receipt.recommended_retail_price,
            "price_discount": price_discount,
            "quantity_discount": quantity_discount,
            "manufacture_date": receipt.manufacture_date,
            "expiry_date": receipt.expiry_date,
        })

    return wholesaler_offerings


def retrieve_product_wholesale_offers(data, user):
    product = None
    errors = []

    if not data.get("product"):
        errors.append("Product ID is required")
        return errors, None

    product = product_models_validator.validate_product(data["product"])

    if WholesalerReceipts.objects.filter(
        product=product, pack_quantity__gte=1
    ).exists():
        return (
            [],
            WholesalerReceipts.objects.filter(
                product=product, pack_quantity__gte=1
            ).all(),
        )
    return errors, []


# ===========================================================================
# Order estimates
# ===========================================================================

def generate_order_estimates(data, user, request):
    retailer_indent = None
    lead_time = None
    order_days = None
    products = None

    if data.get("order_days") not in (None, ""):
        order_days = int(data["order_days"])
    else:
        raise exceptions.ValidationError("order days is required")

    if data.get("lead_time_days") not in (None, ""):
        lead_time = int(data["lead_time_days"])
    else:
        raise exceptions.ValidationError("Lead time days is required")

    total_order_days = order_days + lead_time

    if RetailerIndent.objects.filter(
        entity=user.entity, is_open="true", owner=user
    ).exists():
        retailer_indent = RetailerIndent.objects.filter(
            entity=user.entity, is_open="true", owner=user
        ).first()
        retailer_indent.lead_time = lead_time
        retailer_indent.order_days = total_order_days
        retailer_indent.save()
    else:
        # indent_number is generated by RetailerIndent.save() (unique, race-safe)
        retailer_indent = RetailerIndent.objects.create(
            entity=user.entity,
            is_open="true",
            order_days=total_order_days,
            owner=user,
            lead_time=lead_time,
        )

    customer_order_items = []
    out_of_sock_items = []
    todays_date = datetime.datetime.today()
    days_ago = todays_date - datetime.timedelta(
        days=int(data["order_days"])
    )

    order_estimates = []
    products_from_sales = []
    products_from_os = []

    if OutOfStock.objects.filter(
        entity=user.entity, created__gte=days_ago
    ).exists():
        out_of_stocks = OutOfStock.objects.filter(
            entity=user.entity, created__gte=days_ago
        )
        products_from_os = list(
            set(map(get_products_from_os, out_of_stocks))
        )

    if CustomerOrderItems.objects.filter(
        entity=user.entity,
        created__gte=days_ago,
        created__lte=todays_date,
    ).exists():
        customer_order_items = CustomerOrderItems.objects.filter(
            entity=user.entity,
            created__gte=days_ago,
            created__lte=todays_date,
        )
        products_from_sales = list(
            set(map(get_products, customer_order_items))
        )

    products = list(set(products_from_os + products_from_sales))

    if not products or len(products) == 0:
        return []

    for prod in products:
        quantity = 0
        average_sold = 0
        current_balance = get_current_balance(prod)

        for coi in customer_order_items:
            if coi.retailer_receipt.product == prod:
                quantity += coi.purchased_quantity

        average_sold = round(quantity / order_days, 2)
        quantity_estimate = int(average_sold * total_order_days)

        if quantity_estimate < current_balance:
            quantity_estimate = 0
        else:
            quantity_estimate = quantity_estimate - current_balance

        if OrderEstimate.objects.filter(
            product=prod, is_ordered="false"
        ).exists():
            order_estimate = OrderEstimate.objects.filter(
                product=prod, is_ordered="false"
            ).first()
            order_estimate.sold_quantity = quantity
            order_estimate.current_quantity = current_balance
            order_estimate.required_estimate = quantity_estimate
            order_estimate.average_sold_daily = average_sold
            order_estimate.retailer_indent = retailer_indent
            order_estimate.save()
        else:
            OrderEstimate.objects.create(
                entity=user.entity,
                product=prod,
                retailer_indent=retailer_indent,
                sold_quantity=quantity,
                average_sold_daily=average_sold,
                required_estimate=quantity_estimate,
                current_quantity=get_current_balance(prod),
                is_ordered="false",
                owner=user,
            )

        out_of_sock_items = OutOfStock.objects.filter(
            entity=user.entity,
            product=prod,
            is_ordered="false",
            created__gte=days_ago,
        )

        product_os_quantity_collated = 0
        for os in out_of_sock_items:
            product_os_quantity_collated += os.required_quantity

        if product_os_quantity_collated < get_current_balance(prod):
            product_os_quantity_collated = 0
        else:
            product_os_quantity_collated = (
                product_os_quantity_collated - get_current_balance(prod)
            )

        if OrderEstimate.objects.filter(
            product=prod,
            is_ordered="false",
            retailer_indent=retailer_indent,
        ).exists():
            order_estimate = OrderEstimate.objects.filter(
                product=prod,
                is_ordered="false",
                retailer_indent=retailer_indent,
            ).first()
            order_estimate.current_quantity = get_current_balance(prod)
            order_estimate.required_estimate = (
                order_estimate.required_estimate
                + product_os_quantity_collated
            )
            order_estimate.save()
        else:
            OrderEstimate.objects.create(
                entity=user.entity,
                product=prod,
                retailer_indent=retailer_indent,
                current_quantity=get_current_balance(prod),
                required_estimate=product_os_quantity_collated,
                is_ordered="false",
                owner=user,
            )

        unindenteds = OrderEstimate.objects.filter(
            retailer_indent=None
        ).all()
        for unindented in unindenteds:
            unindented.delete()

        all_estimates = OrderEstimate.objects.filter(
            retailer_indent=retailer_indent
        ).all()

        for order_estimate in all_estimates:
            if RetailerIndentItem.objects.filter(
                retailer_indent=retailer_indent,
                wholesale_receipt__product=order_estimate.product,
            ).exists():
                to_update = RetailerIndentItem.objects.filter(
                    retailer_indent=retailer_indent,
                    wholesale_receipt__product=order_estimate.product,
                ).first()
                to_update.required_quantity = (
                    order_estimate.required_estimate
                )
                to_update.save()

        return all_estimates


# ===========================================================================
# Customer orders — queries
# ===========================================================================

# Orders returned by get_user_own_orders / get_entity_orders when no date range is given.
USER_OWN_ORDERS_LIMIT = 50


def get_user_own_orders(user, data):
    if (
        "filters" in data
        and "from_date" in data["filters"]
        and "to_date" in data["filters"]
    ):
        from_date = parse_datetime(
            data["filters"]["from_date"]
        ).strftime("%Y-%m-%d %H:%M:%S")
        to_date = parse_datetime(
            data["filters"]["to_date"] + " 23:59:59"
        ).strftime("%Y-%m-%d %H:%M:%S")

        return (
            CustomerOrders.objects
            .filter(entity=user.entity)
            .filter(created__gte=from_date, created__lte=to_date)
            .order_by("-created")
        )

    # No date range given: the 50 most recent orders, newest first.
    return (
        CustomerOrders.objects
        .filter(entity=user.entity)
        .order_by("-created")[:USER_OWN_ORDERS_LIMIT]
    )


def get_entity_orders(user, data):
    if (
        "filters" in data
        and "from_date" in data["filters"]
        and "to_date" in data["filters"]
    ):
        from_date = parse_datetime(
            data["filters"]["from_date"]
        ).strftime("%Y-%m-%d %H:%M:%S")
        to_date = parse_datetime(
            data["filters"]["to_date"] + " 23:59:59"
        ).strftime("%Y-%m-%d %H:%M:%S")

        return (
            CustomerOrders.objects
            .filter(entity=user.entity)
            .filter(created__gte=from_date, created__lte=to_date)
            .order_by("-created")
        )

    # No date range given: the 50 most recent orders, newest first.
    return (
        CustomerOrders.objects
        .filter(entity=user.entity)
        .order_by("-created")[:USER_OWN_ORDERS_LIMIT]
    )


def get_employee_orders(data, user):
    try:
        if Employees.objects.filter(
            user=user, entity=user.entity
        ).exists():
            employee = Employees.objects.filter(
                user=user,
                entity=user.entity,
                created__gte=get_formatted_from_date(data),
                created__lte=get_formatted_to_date(data),
            ).first()
            return CustomerOrders.objects.filter(
                employee=employee,
                entity=user.entity,
                created__gte=get_formatted_from_date(data),
                created__lte=get_formatted_to_date(data),
            )
        raise exceptions.ValidationError(
            "Employee with given ID does not exist in your entity"
        )
    except KeyError:
        raise exceptions.ValidationError(
            "An error occurred while retrieving employee orders"
        )


def get_own_orders(data, user, entity=None):
    """
    Orders the user created (owner=user), newest first, at most 20.

    Retailer endpoints pass entity=user.entity so only the current entity's orders
    come back. The customer-facing client endpoint passes no entity: a shopper's
    orders belong to the shops they bought from, not to the shopper's own entity.
    """
    try:
        qs = CustomerOrders.objects.filter(user=user)
        if entity is not None:
            qs = qs.filter(entity=entity)
        if qs.exists():
            orders = CustomerOrders.objects.filter(
                owner=user,
                created__gte=get_formatted_from_date(data),
                created__lte=get_formatted_to_date(data),
            )
            if entity is not None:
                orders = orders.filter(entity=entity)
            return orders.order_by("-created")[:20]
        return []
    except KeyError:
        raise exceptions.ValidationError(
            "An error occurred while retrieving employee orders"
        )


def get_user_orders(user):
    return CustomerOrders.objects.filter(entity=user.entity, owner=user)


def get_customer_orders(data, user):
    try:
        customer_id = data["customer"]
        if Users.objects.filter(id=customer_id).exists():
            # Only this customer's orders at the user's current entity, newest first.
            return CustomerOrders.objects.filter(
                customer_id=customer_id, entity=user.entity
            ).order_by("-created")
        raise exceptions.ValidationError(
            "User for provided ID does not exist"
        )
    except KeyError:
        raise exceptions.ValidationError("Customer ID is required")


def get_bodaboda_deliveries(data, user):
    bodaboda = None
    bodaboda_assigned_orders = []
    tommorow = get_tommorow()
    today = get_today()

    if BodaLocations.objects.filter(owner=user).exists():
        bodaboda = BodaLocations.objects.filter(owner=user).first()

    if CustomerOrders.objects.filter(
        bodaboda=bodaboda,
        created__lt=tommorow,
        created__gte=today,
        status="ASSIGNED",
    ).exists():
        bodaboda_assigned_orders = CustomerOrders.objects.filter(
            bodaboda=bodaboda,
            created__lt=tommorow,
            created__gte=today,
            status="ASSIGNED",
        ).all()

    return bodaboda_assigned_orders


def customer_order_payments_for_entity(entity):
    """
    Payments received by an entity (the shop).

    Payments are created with `entity` set to the shop; `receiving_entity` is usually
    empty, so filtering on it alone returns nothing. Match either.
    """
    return CustomerOrderPayment.objects.filter(Q(entity=entity) | Q(receiving_entity=entity))


def get_customer_order_payments(data, user):
    return customer_order_payments_for_entity(user.entity).filter(
        created__gte=get_formatted_from_date(data),
        created__lte=get_formatted_to_date(data),
    ).order_by("-created")


def get_customer_order_settlements(data, user):
    return []


def get_customer_order_items(data, user):
    qs = CustomerOrderItems.objects.filter(entity=user.entity)
    today = timezone.now().date()

    if (
        "filters" in data
        and "from_date" in data["filters"]
        and "to_date" in data["filters"]
    ):
        from_date = parse_datetime(
            data["filters"]["from_date"]
        ).strftime("%Y-%m-%d")
        to_date = parse_datetime(
            data["filters"]["to_date"]
        ).strftime("%Y-%m-%d")
        return qs.filter(created__gte=from_date, created__lte=to_date)

    return qs.filter(created__gte=today)


def get_order_price_total(customer_order):
    total = (
        CustomerOrderItems.objects
        .filter(customer_order=customer_order)
        .aggregate(total=Sum("item_net_price_total"))["total"]
    ) or Decimal("0.00")

    if customer_order.shipping_cost and customer_order.shipping_cost > 0:
        total += Decimal(str(customer_order.shipping_cost))

    return _q(total)


def get_title(self, item):
    return item.title


# ===========================================================================
# Customer orders — search
# ===========================================================================

def search_customer_orders(data, user):
    """
    Server-side order search.

    Required:
        search_param (str) — matches order number, customer name,
                             customer phone, or either reference.
    Optional:
        receipt_id (str)   — restrict to orders that contain this
                             retailer receipt in their items.

    Returns a QuerySet (possibly empty). The view's paginator
    handles the response shape.
    """
    search_param = str(data.get("search_param") or "").strip()

    queryset = CustomerOrders.objects.filter(entity=user.entity)

    if search_param:
        queryset = queryset.filter(
            Q(order_number__document_number__icontains=search_param)
            | Q(customer_name__icontains=search_param)
            | Q(customer_phone__icontains=search_param)
            | Q(reference_number__icontains=search_param)
            | Q(psp_reference_number__icontains=search_param)
        )

    receipt_id = data.get("receipt_id")
    if receipt_id:
        queryset = queryset.filter(
            parent_order__retailer_receipt_id=receipt_id
        )

    return queryset.distinct().order_by("-created")[:100]


# ===========================================================================
# Customer orders — validators
# ===========================================================================

def validate_customer_order_data(data, user):
    errors = []
    retailer_receipt = None
    order_origin = None
    employee = None

    employee = employees_models_validators.validate_employee(user)

    try:
        customer_order = data["customer_order_details"]
        if customer_order == {}:
            errors.append("Customer order details is empty")
    except KeyError:
        errors.append("Customer order details are required")

    try:
        order_origin = data["customer_order_details"]["order_origin"]
        if order_origin == "":
            errors.append("Order origin cannot be empty")
    except KeyError:
        errors.append("Order origin is required")

    try:
        order_items = data["customer_order_details"]["order_items"]
        if order_origin == "STAFF" and len(order_items) < 1:
            errors.append("No order items in the order")

        for item in order_items:
            try:
                retailer_receipt_id = item["retailer_receipt"]
                if RetailerReceipts.objects.filter(
                    id=retailer_receipt_id
                ).exists():
                    retailer_receipt = RetailerReceipts.objects.filter(
                        id=retailer_receipt_id
                    ).first()
                else:
                    raise exceptions.ValidationError(
                        "Retailer receipt for supplied ID does not exist"
                    )
            except KeyError:
                errors.append("Retailer receipt is required.")

    except KeyError:
        errors.append("Order items are required.")

    if errors:
        raise exceptions.ValidationError(errors)


def validate_order_payment_method_data(data):
    errors = []

    try:
        customer_order = data["customer_order"]
        if customer_order == {}:
            errors.append("Customer order ID is required")
    except KeyError:
        errors.append("Customer order details are required")

    try:
        _ = data["payment_method"]
    except KeyError:
        errors.append("Payment method ID is required")

    if errors:
        raise exceptions.ValidationError(errors)


# ===========================================================================
# Retailer indents
# ===========================================================================

@transaction.atomic
def create_estimate_indent(data, user):
    errors = []
    order_days = data.get("order_days")
    lead_time = data.get("lead_time")
    indent_items = data.get("indent_items")

    if not order_days:
        errors.append(
            "Number of days the order inventory is projected to last "
            "is required"
        )
        return errors, None
    if lead_time is None:
        errors.append("Lead time is required")
        return errors, None
    if not indent_items:
        errors.append("Add indent items")
        return errors, None

    header_errors, indent = create_retailer_indent(
        {"order_days": order_days, "lead_time": lead_time},
        user,
    )
    if header_errors:
        return header_errors, None

    for entry in indent_items:
        item_errors, _ = create_retailer_indent_item(
            {
                "retailer_indent": indent.id,
                "wholesale_receipt": entry.get("offer_id"),
                "required_quantity": entry.get("required_estimate"),
            },
            user,
        )
        if item_errors:
            errors.extend(item_errors)

    return errors, indent


@transaction.atomic
def create_retailer_indent(data, user):
    """
    Create or update the retailer's open indent.

    Accepts an optional set of header config values. Fields not
    provided fall back to the model defaults on create, or are
    left untouched on update.
    """
    errors = []

    order_days = data.get("order_days")
    if order_days is None:
        errors.append(
            "Number of days the order inventory is projected "
            "to last is required"
        )
        return errors, None

    try:
        order_days = int(order_days)
    except (TypeError, ValueError):
        errors.append("order_days must be an integer")
        return errors, None

    if order_days <= 0:
        errors.append("order_days must be greater than zero")
        return errors, None

    lead_time = data.get("lead_time")
    if lead_time is None:
        errors.append("Lead time is required")
        return errors, None

    try:
        lead_time = int(lead_time)
    except (TypeError, ValueError):
        errors.append("lead_time must be an integer")
        return errors, None

    if lead_time < 0:
        errors.append("lead_time must be zero or greater")
        return errors, None

    optional_updates = {}

    if "budget_amount" in data:
        raw = data.get("budget_amount")
        if raw in (None, ""):
            optional_updates["budget_amount"] = None
        else:
            try:
                optional_updates["budget_amount"] = Decimal(str(raw))
            except (TypeError, ValueError, InvalidOperation):
                errors.append("budget_amount must be a valid number")
                return errors, None

    if "budget_enforced" in data:
        raw = data.get("budget_enforced")
        if isinstance(raw, bool):
            optional_updates["budget_enforced"] = (
                "true" if raw else "false"
            )
        else:
            s = str(raw).strip().lower()
            if s in ("true", "false"):
                optional_updates["budget_enforced"] = s
            else:
                errors.append("budget_enforced must be true or false")
                return errors, None

    if "pricing_percentage" in data:
        raw = data.get("pricing_percentage")
        if raw in (None, ""):
            optional_updates["pricing_percentage"] = Decimal("0.00")
        else:
            try:
                optional_updates["pricing_percentage"] = Decimal(
                    str(raw)
                )
            except (TypeError, ValueError, InvalidOperation):
                errors.append(
                    "pricing_percentage must be a valid number"
                )
                return errors, None

    if "is_open" in data:
        raw = data.get("is_open")
        if isinstance(raw, bool):
            optional_updates["is_open"] = "true" if raw else "false"
        else:
            s = str(raw).strip().lower()
            if s in ("true", "false"):
                optional_updates["is_open"] = s
            else:
                errors.append("is_open must be true or false")
                return errors, None

    existing = (
        RetailerIndent.objects
        .filter(owner=user, entity=user.entity, is_open="true")
        .order_by("-created")
        .first()
    )

    if existing:
        existing.lead_time = lead_time
        existing.order_days = order_days
        for field, value in optional_updates.items():
            setattr(existing, field, value)

        existing.save(update_fields=[
            "lead_time",
            "order_days",
            *optional_updates.keys(),
        ])
        return [], existing

    created = RetailerIndent.objects.create(
        owner=user,
        entity=user.entity,
        is_open="true",
        order_days=order_days,
        lead_time=lead_time,
        **optional_updates,
    )
    return [], created


def get_wholesaler_from_indent_item(indent_item):
    return indent_item.wholesale_receipt.entity


def get_indent_items_for_wholesaler(wholesale, indent_items):
    return [
        item for item in indent_items
        if item.wholesale_receipt.entity == wholesale
    ]


def create_retail_indent(user):
    # indent_number is generated by RetailerIndent.save() (unique, race-safe)
    return RetailerIndent.objects.create(
        owner=user,
        is_open="true",
        order_days=30,
        lead_time=7,
        entity=user.entity,
    )


def _create_open_indent(user):
    """Reuse an existing open indent or create a new one."""
    existing = (
        RetailerIndent.objects
        .filter(owner=user, entity=user.entity, is_open="true")
        .order_by("-created")
        .first()
    )
    if existing:
        return existing

    return RetailerIndent.objects.create(
        owner=user,
        entity=user.entity,
        is_open="true",
        lead_time=0,
        order_days=getattr(user.entity, "order_days", 30) or 30,
    )


@transaction.atomic
def create_retailer_indent_item(data, user):
    from retailers.models import IndentItemSource
    from wholesalers import models as wholesalers_models

    errors = []
    retailer_indent = None

    raw_indent_id = data.get("retailer_indent")
    if not raw_indent_id:
        errors.append("Indent ID is required")
    else:
        retailer_indent = RetailerIndent.objects.filter(
            id=raw_indent_id
        ).first()
        if retailer_indent is None or retailer_indent.is_open == "false":
            retailer_indent = _create_open_indent(user)

    wholesale_receipt = None
    raw_receipt_id = data.get("wholesale_receipt")
    if not raw_receipt_id:
        errors.append("Wholesale product ID is required")
    else:
        wholesale_receipt = validate_wholesaler_receipt(raw_receipt_id)
        if wholesale_receipt is None:
            errors.append("Wholesale product not found")

    required_quantity = None
    raw_qty = data.get("required_quantity")
    if raw_qty in (None, 0, "0", ""):
        errors.append("Quantity is required")
    else:
        required_quantity = _to_int(raw_qty)
        if required_quantity <= 0:
            errors.append("Quantity must be greater than zero")

    source = IndentItemSource.MANUAL
    raw_source = data.get("source") or data.get("indenting_criteria")
    if raw_source:
        raw_source = str(raw_source).upper()
        valid_sources = {c[0] for c in IndentItemSource.choices}
        if raw_source in valid_sources:
            source = raw_source
        else:
            errors.append(
                f"source must be one of {sorted(valid_sources)}"
            )

    wholesaler_price_discount = None
    raw_pd = data.get("wholesaler_price_discount")
    if raw_pd:
        from wholesalers.validators import wholesalers_models_validators
        wholesaler_price_discount = (
            wholesalers_models_validators
            .validate_wholesaler_price_discount(raw_pd)
        )
        if wholesaler_price_discount is None:
            errors.append("Price discount not found")

    wholesaler_quantity_discount = None
    raw_qd = data.get("wholesaler_quantity_discount")
    if raw_qd:
        from wholesalers.validators import wholesalers_models_validators
        wholesaler_quantity_discount = (
            wholesalers_models_validators
            .validate_wholesaler_quantity_discount(raw_qd)
        )
        if wholesaler_quantity_discount is None:
            errors.append("Quantity discount not found")

    campaign_item = None
    raw_campaign_item = data.get("campaign_item")
    if raw_campaign_item:
        try:
            from wholesalers.models import WholesalerCampaignItem
            campaign_item = WholesalerCampaignItem.objects.filter(
                id=raw_campaign_item
            ).first()
        except ImportError:
            campaign_item = None

    if errors:
        return errors, None

    existing = RetailerIndentItem.objects.filter(
        wholesale_receipt=wholesale_receipt,
        retailer_indent=retailer_indent,
        entity=user.entity,
    ).first()

    if existing:
        existing.required_quantity = required_quantity
        existing.source = source
        existing.wholesaler_price_discount = wholesaler_price_discount
        existing.wholesaler_quantity_discount = (
            wholesaler_quantity_discount
        )
        if campaign_item is not None:
            existing.campaign_item = campaign_item
        existing.save()
        return [], existing

    created = RetailerIndentItem.objects.create(
        owner=user,
        entity=user.entity,
        retailer_indent=retailer_indent,
        wholesale_receipt=wholesale_receipt,
        required_quantity=required_quantity,
        source=source,
        wholesaler_price_discount=wholesaler_price_discount,
        wholesaler_quantity_discount=wholesaler_quantity_discount,
        campaign_item=campaign_item,
    )
    return [], created


def update_retailer_indent_item(data, user):
    """
    Update a single RetailerIndentItem's editable fields.

    `data` shape:
        {
            "indent_id": "<retailer indent id>",
            "item_id":   "<retailer indent item id>",
            "params": {
                "required_quantity":        20,
                "recommended_retail_price": "150.00" | null,
                "markup_percentage_used":   "30.00"  | null,
            }
        }
    """
    errors = []

    indent_id = data.get("indent_id")
    item_id = data.get("item_id")
    params = data.get("params", {}) or {}

    if not indent_id:
        errors.append("indent_id is required")
    if not item_id:
        errors.append("item_id is required")
    if errors:
        return errors, None

    entity = getattr(user, "entity", None)
    if not entity:
        errors.append("User has no entity")
        return errors, None

    item = (
        RetailerIndentItem.objects
        .filter(
            id=item_id,
            retailer_indent_id=indent_id,
            entity=entity,
        )
        .select_related(
            "retailer_indent",
            "wholesale_receipt",
            "wholesaler_price_discount",
            "wholesaler_quantity_discount",
        )
        .first()
    )
    if item is None:
        errors.append("Indent item not found")
        return errors, None

    indent = item.retailer_indent
    if indent is None:
        errors.append("Indent item has no parent indent")
        return errors, None

    if indent.is_open != "true":
        errors.append("Cannot edit items on a closed indent")
        return errors, None

    if "required_quantity" in params:
        try:
            qty = int(params["required_quantity"] or 0)
        except (TypeError, ValueError):
            errors.append("required_quantity must be an integer")
            qty = None

        if qty is not None:
            if qty < 0:
                errors.append("required_quantity must be >= 0")
            else:
                item.required_quantity = qty

    if "recommended_retail_price" in params:
        raw = params["recommended_retail_price"]
        if raw in (None, "", "0.00", "0", 0):
            item.recommended_retail_price = None
        else:
            try:
                item.recommended_retail_price = Decimal(str(raw))
            except (TypeError, ValueError, InvalidOperation):
                errors.append(
                    "recommended_retail_price must be a number"
                )

    markup_override = None
    if "markup_percentage_used" in params:
        raw = params["markup_percentage_used"]
        if raw not in (None, "", "0.00", "0", 0):
            try:
                markup_override = Decimal(str(raw))
            except (TypeError, ValueError, InvalidOperation):
                errors.append(
                    "markup_percentage_used must be a number"
                )

    if errors:
        return errors, None

    try:
        if markup_override is not None:
            item.recalculate(markup_override=markup_override)
            item.save(recalculate=False)
        else:
            item.save()
    except Exception as e:
        errors.append(f"Save failed: {e}")
        return errors, None

    return [], item


@transaction.atomic
def close_retailer_indent(data, user):
    from wholesalers.models import RetailerOrderItems, RetailerOrders

    errors = []

    indent_id = data.get("indent")
    if not indent_id:
        return ["Indent ID is required"], None

    indent = RetailerIndent.objects.filter(id=indent_id).first()
    if not indent:
        return ["Indent with provided ID does not exist"], None

    if indent.is_open == "false":
        return ["Indent is already closed"], None

    indent_items = list(
        RetailerIndentItem.objects
        .filter(retailer_indent=indent)
        .select_related(
            "wholesale_receipt__entity",
            "wholesaler_price_discount",
            "wholesaler_quantity_discount",
        )
    )
    if not indent_items:
        return ["Indent has no items"], None

    by_wholesaler = {}
    for item in indent_items:
        if not item.wholesale_receipt:
            errors.append(f"Item {item.id} has no receipt")
            continue
        wid = item.wholesale_receipt.entity.id
        if wid is None:
            errors.append(
                f"Receipt {item.wholesale_receipt_id} has no wholesaler"
            )
            continue
        by_wholesaler.setdefault(wid, []).append(item)

    if not by_wholesaler:
        if indent.is_open != "true":
            indent.is_open = "true"
            indent.save(update_fields=["is_open", "updated"])
        return errors or ["No valid items to order from"], indent

    orders_created = 0
    items_created = 0

    for wid, group in by_wholesaler.items():
        document_number = generate_document_number(
            user.entity, user, "RETAILERORDER",
        )
        order = RetailerOrders.objects.create(
            document_number=document_number,
            owner=user,
            retailer=indent.entity,
            wholesaler_id=wid,
            entity=user.entity,
            status="SUBMITTED",
            order_origin="RETAILER",
            retailer_indent=indent,
        )

        order_items_created = 0

        for indent_item in group:
            qd = indent_item.wholesaler_quantity_discount
            if (
                qd is not None
                and (qd.limit_quantity or 0) > 0
                and (qd.awarded_quantity or 0) > 0
            ):
                blocks = (
                    indent_item.required_quantity // qd.limit_quantity
                )
                discount_quantity = blocks * qd.awarded_quantity
            else:
                discount_quantity = 0

            est = indent_item.profit_estimate or {}
            cost_unit = _q(est.get("cost_per_unit") or 0)
            sell_unit = _q(est.get("sell_per_unit") or 0)
            purchased_qty = int(indent_item.required_quantity or 0)

            RetailerOrderItems.objects.create(
                retailer_order=order,
                retailer_indent_item=indent_item,
                wholesaler_receipt=indent_item.wholesale_receipt,
                purchased_quantity=purchased_qty,
                discount_quantity=discount_quantity,
                total_quantity=purchased_qty + discount_quantity,
                unit_of_issue=getattr(
                    indent_item.wholesale_receipt,
                    "unit_of_receipt", "Pack",
                ),
                item_price=cost_unit,
                item_price_total=_q(cost_unit * purchased_qty),
                item_final_price=cost_unit,
                item_final_price_total=_q(cost_unit * purchased_qty),
                item_net_price=cost_unit,
                item_net_price_total=_q(cost_unit * purchased_qty),
                intended_retail_unit_price=sell_unit,
                intended_retail_unit_price_source=est.get(
                    "pricing_source", "markup",
                ),
                entity=indent.entity,
                owner=user,
            )
            order_items_created += 1

        if order_items_created == 0:
            order.delete()
            continue

        order.recalculate(save=True)

        orders_created += 1
        items_created += order_items_created

    if orders_created == 0 or items_created == 0:
        if indent.is_open != "true":
            indent.is_open = "true"
            indent.save(update_fields=["is_open", "updated"])
        errors.append(
            "No retailer orders were created — indent remains open."
        )
        return errors, indent

    indent.is_open = "false"
    indent.save(update_fields=["is_open", "updated"])
    return [], indent


@transaction.atomic
def remove_retailer_indent_item(data, user):
    errors = []
    retailer_indent = None
    indent_items = []

    if data.get("retailer_indent"):
        if RetailerIndent.objects.filter(
            id=data["retailer_indent"]
        ).exists():
            retailer_indent = RetailerIndent.objects.filter(
                id=data["retailer_indent"]
            ).first()
    else:
        errors.append("Indent ID is required")

    if data.get("retailer_indent_item"):
        if RetailerIndentItem.objects.filter(
            id=data["retailer_indent_item"],
            retailer_indent=retailer_indent,
        ).exists():
            item_to_delete = RetailerIndentItem.objects.filter(
                id=data["retailer_indent_item"],
                retailer_indent=retailer_indent,
            ).first()
            item_to_delete.delete()
            indent_items = RetailerIndentItem.objects.filter(
                retailer_indent=retailer_indent
            ).all()
    else:
        errors.append("Indent item ID is required")

    return errors, indent_items


def retrieve_open_indent(user):
    errors = []
    if RetailerIndent.objects.filter(
        owner=user, entity=user.entity, is_open="true"
    ).exists():
        indent = RetailerIndent.objects.filter(
            owner=user, entity=user.entity, is_open="true"
        ).first()
        return [], indent

    errors.append("No open indent")
    return errors, None


def retrieve_retailer_indents(user):
    items = []
    if RetailerIndent.objects.filter(
        entity=user.entity, owner=user
    ).exists():
        items = RetailerIndent.objects.filter(
            entity=user.entity, owner=user
        ).order_by("-created").all()[:10]
    return items


def retrieve_retailer_indent_items(data):
    arr = {}
    retailer_indent_id = None

    if not data.get("retailer_indent"):
        raise exceptions.ValidationError("Indent ID is required")

    retailer_indent_id = data["retailer_indent"]
    if not RetailerIndentItem.objects.filter(
        retailer_indent_id=retailer_indent_id
    ).exists():
        return []

    items = RetailerIndentItem.objects.filter(
        retailer_indent_id=retailer_indent_id
    ).all()

    wholesalers = list(set(map(lambda i: i.wholesale_receipt.entity, items)))
    create_log("warning", wholesalers)

    arr = []
    for wholesaler in wholesalers:
        if RetailerIndentItem.objects.filter(
            retailer_indent_id=retailer_indent_id,
            wholesale_receipt__entity=wholesaler,
        ).exists():
            wholesaler_items = RetailerIndentItem.objects.filter(
                retailer_indent_id=retailer_indent_id,
                wholesale_receipt__entity=wholesaler,
            ).all()
            value = 0.00
            for item in wholesaler_items:
                value += float(
                    item.wholesale_receipt.unit_selling_price
                ) * float(item.required_quantity)
            ent = {
                "wholesaler": EntityMiniSerializer(
                    wholesaler, context={"request": None}, many=False
                ).data,
                "items": RetailerIndentItemsSerializer(
                    wholesaler_items,
                    context={"request": None},
                    many=True,
                ).data,
                "value": value,
                "count": len(wholesaler_items),
            }
            arr.append(ent)

    create_log("warning", arr)
    return arr


# ===========================================================================
# Indent — close and generate orders (alternate flow)
# ===========================================================================

@transaction.atomic
def close_indent(data, user):
    from collections import defaultdict

    def _q_local(v):
        return Decimal(str(v or 0)).quantize(Decimal("0.01"))

    errors = []
    created_orders = []

    indent_id = data.get("retailer_indent")
    if not indent_id:
        return ["Retailer Indent is required"], []

    indent = (
        RetailerIndent.objects
        .filter(id=indent_id, owner=user)
        .first()
    )
    if indent is None:
        return ["Indent not found"], []

    if indent.is_open == "false":
        return ["Retailer indent is already closed"], []

    items = list(
        RetailerIndentItem.objects
        .filter(retailer_indent=indent)
        .select_related(
            "wholesale_receipt",
            "wholesale_receipt__product",
            "wholesale_receipt__received_from",
            "wholesale_receipt__entity",
            "wholesaler_price_discount",
            "wholesaler_quantity_discount",
        )
    )
    if not items:
        return ["Indent has no items"], []

    by_wholesaler = defaultdict(list)
    for item in items:
        r = item.wholesale_receipt
        if r is None:
            errors.append(f"Item {item.id} has no receipt")
            continue
        if r.received_from_id is None:
            errors.append(f"Receipt {r.id} has no wholesaler")
            continue
        by_wholesaler[r.received_from_id].append(item)

    if errors:
        return errors, []

    expected_order_count = len(by_wholesaler)
    expected_item_count = len(items)

    try:
        for wholesaler_id, wholesaler_items in by_wholesaler.items():
            order = RetailerOrders.objects.create(
                wholesaler_id=wholesaler_id,
                retailer=user.entity,
                entity=user.entity,
                owner=user,
                reference_number=generate_reference_number(
                    user.entity, user
                ),
                order_origin="RETAILER",
                order_terms="CASH",
                order_type="NORMAL",
                delivery_method="SELF",
            )

            for indent_item in wholesaler_items:
                receipt = indent_item.wholesale_receipt
                purchased_qty = int(
                    indent_item.required_quantity or 0
                )
                if purchased_qty <= 0:
                    raise ValueError(
                        f"Item {indent_item.id} has zero or "
                        f"negative quantity"
                    )

                unit_price = _q_local(
                    receipt.pack_selling_price or 0
                )


                pd = (
                    WholesalerPriceDiscounts.objects
                    .filter(wholesale_receipt=receipt)
                    .first()
                )
                if pd and pd.percent:
                    unit_discount = _q_local(
                        unit_price
                        * Decimal(str(pd.percent))
                        / Decimal("100")
                    )
                else:
                    unit_discount = Decimal("0.00")

                unit_net = _q_local(unit_price - unit_discount)
                # VAT on the price paid after discount, only when the wholesaler's VAT is verified (core/tax.py).
                from core.tax import line_code as _line_code, vat_on as _vat_on

                line_tax_code = _line_code(receipt.product, receipt.entity)
                unit_tax = _vat_on(unit_net, line_tax_code)

                discount_qty = 0
                for qd in (
                    WholesalerQuantityDiscounts.objects
                    .filter(wholesale_receipt=receipt)
                ):
                    limit_q = int(qd.limit_quantity or 0)
                    award_q = int(qd.awarded_quantity or 0)
                    if limit_q > 0 and purchased_qty % limit_q > 1:
                        discount_qty = award_q

                total_qty = purchased_qty + discount_qty

                est = indent_item.profit_estimate or {}
                sell_unit = _q_local(est.get("sell_per_unit") or 0)
                pricing_source = est.get("pricing_source", "markup")

                RetailerOrderItems.objects.create(
                    retailer_order=order,
                    retailer_indent_item=indent_item,
                    wholesaler_receipt=receipt,
                    purchased_quantity=purchased_qty,
                    discount_quantity=discount_qty,
                    total_quantity=total_qty,
                    unit_of_issue=getattr(
                        receipt, "unit_of_receipt", "Pack"
                    ),
                    item_price=unit_price,
                    item_price_total=_q_local(
                        unit_price * purchased_qty
                    ),
                    item_final_price=unit_net,
                    item_final_price_total=_q_local(
                        (unit_net + unit_tax) * total_qty
                    ),
                    item_tax=unit_tax,
                    item_tax_total=_q_local(
                        unit_tax * purchased_qty
                    ),
                    tax_code=line_tax_code,
                    item_price_discount=unit_discount,
                    item_price_discount_total=_q_local(
                        unit_discount * purchased_qty
                    ),
                    item_net_price=unit_net,
                    item_net_price_total=_q_local(
                        unit_net * purchased_qty
                    ),
                    item_counter_price_discount=Decimal("0.00"),
                    item_counter_price_discount_amount=Decimal("0.00"),
                    item_counter_price_discount_amount_total=(
                        Decimal("0.00")
                    ),
                    intended_retail_unit_price=sell_unit,
                    intended_retail_unit_price_source=pricing_source,
                    owner=user,
                    entity=user.entity,
                )

            order.recalculate()
            created_orders.append(order)

    except Exception as e:
        transaction.set_rollback(True)
        return [
            f"Failed to create orders: {type(e).__name__}: {e}"
        ], []

    if len(created_orders) != expected_order_count:
        transaction.set_rollback(True)
        return [
            f"Expected {expected_order_count} orders, created "
            f"{len(created_orders)}. Indent not closed."
        ], []

    actual_item_count = (
        RetailerOrderItems.objects
        .filter(retailer_order__in=created_orders)
        .count()
    )
    if actual_item_count != expected_item_count:
        transaction.set_rollback(True)
        return [
            f"Expected {expected_item_count} order items, "
            f"created {actual_item_count}. Indent not closed."
        ], []

    try:
        indent.is_open = "false"
        indent.save()
    except Exception as e:
        transaction.set_rollback(True)
        return [
            f"Failed to close indent: {type(e).__name__}: {e}"
        ], []

    return [], created_orders


# ===========================================================================
# Retailer orders
# ===========================================================================

def retrieve_retailer_orders(user):
    items = []
    if RetailerOrders.objects.filter(entity=user.entity).exists():
        items = (
            RetailerOrders.objects
            .filter(entity=user.entity)
            .all()
            .order_by("-created")
        )
    return items


def retrieve_retailer_order_items(data):
    if not data.get("order"):
        raise exceptions.ValidationError("Order ID is required")

    order_id = data["order"]
    items = []
    if RetailerOrderItems.objects.filter(
        retailer_order__id=order_id
    ).exists():
        items = RetailerOrderItems.objects.filter(
            retailer_order__id=order_id
        ).all()
    return items


# ===========================================================================
# Wholesaler stock and payments
# ===========================================================================

def update_wholesaler_stock(retailer_order):
    """Take a paid retailer order off the wholesaler's stock — once (products/stock_service.py)."""
    from products.stock_service import deduct_retailer_order

    deduct_retailer_order(retailer_order)


def process_retailer_order_payment(
    retailer_order, payment_method, user, mobile_money_phone
):
    from core.demo import DEMO_PAYMENT_MESSAGE, refuses_money

    # Demo wholesalers take cash only (no real money moves in the demo sandbox).
    if refuses_money(retailer_order.wholesaler) and getattr(payment_method, "title", "") != "CASH":
        return [DEMO_PAYMENT_MESSAGE], None
    retailer_order_payment = None

    if RetailerOrderPayments.objects.filter(
        retailer_order=retailer_order.id
    ).exists():
        retailer_order_payment = RetailerOrderPayments.objects.filter(
            retailer_order=retailer_order.id
        ).first()

    amount = int(
        retailer_order.final_price_total + retailer_order.shipping_amount
    )

    errors = []
    administrator_account = None
    reference_number = generate_reference_number(
        retailer_order.retailer, user
    )

    if payment_method.title == "CASH":
        try:
            retailer_order_payment = RetailerOrderPayments.objects.create(
                payment_method=payment_method,
                pay_in_reference_number=reference_number,
                status="SUCCESS",
                amount=(
                    retailer_order.final_price_total
                    + retailer_order.shipping_amount
                ),
                entity_id=retailer_order.entity.id,
                currency="KES",
                owner=user,
                retailer_order=retailer_order,
            )

            if retailer_order_payment:
                update_wholesaler_stock(retailer_order)
                retailer_order.is_paid = "true"
                retailer_order.save()
                retailer_order.payment = retailer_order_payment
                use_reference_number(reference_number)
                return [], retailer_order

            errors.append("Error while creating customer order payment")
            return errors, None
        except Exception as e:
            errors.append(str(e))
            return errors, None

    elif payment_method.title == "MOBILE MONEY":
        # Collected into the WaziPOS system till (like subscriptions) and owed
        # onward to the wholesaler's active payout account once it succeeds.
        # Shared with wholesaler staff: wholesalers/services/retailer_order_payments.py
        from wholesalers.services.retailer_order_payments import initiate_mobile_money

        errors, retailer_order_payment = initiate_mobile_money(
            retailer_order, payment_method, user, mobile_money_phone
        )
        if errors:
            return errors, None
        retailer_order.payment = retailer_order_payment
        # Returned to the client so it can follow the payment live.
        retailer_order.payment_reference_number = retailer_order_payment.pay_in_reference_number
        return [], retailer_order

    elif payment_method.title == "JAMBOPAY WALLET":
        if not UserAccounts.objects.filter(
            owner=retailer_order.wholesaler.administrator
        ).exists():
            errors.append("Entity administrator has no collection account")
            return errors, None

        administrator_account = UserAccounts.objects.filter(
            owner=retailer_order.wholesaler.administrator
        ).first()

        errors, wallet = get_account_by_phone(mobile_money_phone)
        if wallet:
            data = {
                "orderId": reference_number,
                "amount": int(
                    retailer_order.order_price_total
                    + retailer_order.shipping_amount
                ),
                "callBackUrl": (
                    jambopay_callback_url()
                ),
                "accountTo": collection_account(),
                "description": "Customer order payment",
                "modeOfPayment": "WALLET_AS_SERVICE",
                "provider": "JAMBOPAY",
                "data": {
                    "serviceType": "MERCHANTPAYMENT",
                    "accountNo": wallet,
                },
            }
            response = jambopay_wallet_checkout(data)

            if "statusCode" not in response and "ref" in response:
                retailer_order_payment = RetailerOrderPayments.objects.create(
                    payment_method=payment_method,
                    pay_in_reference_number=reference_number,
                    status="PENDING",
                    amount=float(
                        retailer_order.final_price_total
                        + retailer_order.shipping_amount
                    ),
                    entity=user.entity,
                    currency="KES",
                    owner=user,
                    retailer_order=retailer_order,
                )
                use_reference_number(reference_number)
                if retailer_order_payment:
                    return [], retailer_order

                errors.append("Ticket payment not created")
                return errors, [], None

            return errors, None, None

        errors.append("No wallet for provided mobile phone")
        return errors, None

    errors.append("Unsupported payment method")
    return errors, None, None


@transaction.atomic
def make_retailer_order_payment(data, user):
    errors = []
    retailer_order_id = None
    payment_method_id = None
    retailer_order = None
    payment_method = None
    mobile_money_phone = None

    if not data.get("retailer_order"):
        errors.append("Retailer order ID is required")
        return errors, None

    retailer_order_id = data["retailer_order"]
    if RetailerOrders.objects.filter(id=retailer_order_id).exists():
        retailer_order = RetailerOrders.objects.filter(
            id=retailer_order_id
        ).first()
    else:
        errors.append("Retailer order for provided ID does not exist")
        return errors, None

    if not data.get("payment_method"):
        errors.append("Payment method ID is required")
        return errors, None

    payment_method_id = data["payment_method"]

    if data.get("mobile_money_phone"):
        mobile_money_phone = data["mobile_money_phone"]

    from wholesalers.services.retailer_order_payments import heal_paid_flag

    if heal_paid_flag(retailer_order):
        # Covered by earlier payments (the flag is fixed if it lagged); the
        # client refreshes its list on this message.
        errors.append("Order is already paid")
        return errors, None

    if PaymentMethods.objects.filter(id=payment_method_id).exists():
        payment_method = PaymentMethods.objects.filter(
            id=payment_method_id
        ).first()
    else:
        errors.append(
            "Payment method with provided ID does not exist!"
        )
        return errors, None

    # Retailers pay their orders by mobile money only (collected into the
    # system till, then paid out to the wholesaler).
    if payment_method.title != "MOBILE MONEY":
        errors.append("Retailer orders can only be paid by mobile money")
        return errors, None

    # The buyer picks a delivery option (which sets the delivery fee) or
    # pickup before paying, so the payment covers everything at once
    # (logistics/utils/deliveries.py ChooseRetailerOrderDelivery).
    if not str(retailer_order.delivery_method or "").strip():
        errors.append("Choose delivery or pickup before paying")
        return errors, None

    errors, retailer_order = process_retailer_order_payment(
        retailer_order, payment_method, user, mobile_money_phone
    )
    if retailer_order:
        return [], retailer_order
    return errors, None


def recompute_order_payment_state(customer_order):
    paid_total = (
        CustomerOrderPayment.objects
        .filter(customer_order=customer_order, status="SUCCESS")
        .aggregate(total=Sum("amount"))["total"]
    ) or Decimal("0.00")

    paid_total = _q(paid_total)
    owed = _q(customer_order.order_net_price_total or 0)
    balance = _q(max(Decimal("0.00"), owed - paid_total))

    was_paid = customer_order.is_paid == "true"
    now_paid = balance <= Decimal("0.00")

    customer_order.paid_total = paid_total
    customer_order.balance_due = balance
    customer_order.is_paid = "true" if now_paid else "false"

    if now_paid and customer_order.paid_at is None:
        customer_order.paid_at = timezone.now()
    elif not now_paid:
        customer_order.paid_at = None

    customer_order.save(update_fields=[
        "paid_total", "balance_due", "is_paid", "paid_at", "updated",
    ])

    return now_paid and not was_paid


def customer_orders_group(entity_id):
    """Channels group for one entity's customer-orders WebSocket clients."""
    return f"customer-orders-{entity_id}"


def customer_order_payments_group(entity_id):
    """Channels group for one entity's customer-order-payments WebSocket clients."""
    return f"customer-order-payments-{entity_id}"


def broadcast_customer_order_payments_update(entity_id):
    """Ask ONE entity's CustomerOrderPaymentsConsumer connections to re-send their list."""
    if not entity_id:
        return
    try:
        channel_layer = get_channel_layer()
        async_to_sync(channel_layer.group_send)(
            customer_order_payments_group(entity_id),
            {'type': 'send_customer_order_payments'}
        )
    except Exception as e:
        create_log("error", f"Failed to broadcast customer order payments update for entity {entity_id}: {e}")


def broadcast_customer_orders_update(entity_id):
    """
    Ask the CustomerOrdersConsumer connections of ONE entity to re-fetch their
    orders and push them to their clients. Other entities are not touched.

    Payments change together with their orders (created, paid, failed), so the
    entity's Payments screen is refreshed too.
    """
    if not entity_id:
        return
    try:
        channel_layer = get_channel_layer()
        async_to_sync(channel_layer.group_send)(
            customer_orders_group(entity_id),
            {'type': 'send_customer_orders'}
        )
    except Exception as e:
        create_log("error", f"Failed to broadcast customer orders update for entity {entity_id}: {e}")
    broadcast_customer_order_payments_update(entity_id)


import json
import requests
from decimal import Decimal
from decouple import config
from channels.layers import get_channel_layer
from asgiref.sync import async_to_sync
from django.db import transaction
from django.core.exceptions import ValidationError

# Assuming these are imported from your project
# from .models import CustomerOrderPayment, UserAccounts
# from .utils import generate_reference_number, use_reference_number, get_telco_by_phone_number
# from utils.logging import create_log
# (broadcast_customer_orders_update is defined once, above.)


def process_customer_order_payment(
    entity, customer_order, payment_method, user,
    mobile_money_phone, order_items,
):
    from core.demo import DEMO_PAYMENT_MESSAGE, refuses_money

    # Demo shops take cash only (no real money moves in the demo sandbox).
    if refuses_money(customer_order.entity) and getattr(payment_method, "title", "") != "CASH":
        return [DEMO_PAYMENT_MESSAGE], None
    customer_order.selected_payment_method = payment_method
    customer_order.save(update_fields=[
        "selected_payment_method", "updated",
    ])

    reference_number = generate_reference_number(
        customer_order.entity, user
    )

    errors = []
    administrator_account = None

    # 🟢 FIX: JamboPay requires whole numbers (no decimals). Convert to int.
    raw_amount = customer_order.order_net_price_total or 0
    try:
        amount_int = int(float(raw_amount))
        amount_str = str(amount_int)
        amount_decimal = Decimal(str(raw_amount)).quantize(Decimal('0.01')) # Keep decimals for DB
    except (ValueError, TypeError):
        errors.append("Invalid order amount.")
        return errors, None

    # 🟢 FETCH FROM .ENV
    jambopay_collection_account = collection_account_or_none()

    if payment_method.title == "CASH":
        try:
            CustomerOrderPayment.objects.create(
                payment_method=payment_method,
                reference_number=reference_number,
                status="SUCCESS",
                amount=amount_decimal,
                entity=user.entity,
                currency="KES",
                owner=user,
                customer_order=customer_order,
                is_validated=True,
            )
            recompute_order_payment_state(customer_order)
            customer_order.status = "COMPLETE"
            customer_order.reference_number = reference_number
            customer_order.save()
            use_reference_number(reference_number)
            
            # 🟢 DEDUCT STOCK FOR CASH
            update_stock(customer_order)
            
            broadcast_customer_orders_update(customer_order.entity_id)
            
            return [], customer_order
        except Exception as e:
            errors.append(str(e))
            return errors, None

    elif payment_method.title == "CREDIT":
        customer_order.selected_payment_method = payment_method
        customer_order.reference_number = reference_number
        customer_order.status = "DEFERRED"
        customer_order.save(update_fields=[
            "selected_payment_method", "reference_number", "status", "updated",
        ])
        
        # 🟢 DEDUCT STOCK FOR CREDIT
        update_stock(customer_order)
        
        broadcast_customer_orders_update(customer_order.entity_id)
        
        return [], customer_order

    elif payment_method.title == "MOBILE MONEY":
        from core.demo import DEMO_PAYMENT_MESSAGE, refuses_money

        if refuses_money(customer_order.entity):
            return [DEMO_PAYMENT_MESSAGE], None
        if not mobile_money_phone or str(mobile_money_phone).strip() == "":
            errors.append("Mobile money phone number is required for this payment method.")
            return errors, None

        if not jambopay_collection_account:
            errors.append("WAZIPOS_SYSTEM_TILL is missing in .env")
            return errors, None
        # The shop's own collection wallet when it has one (payments/utils/entity_wallets.py).
        from payments.utils.entity_wallets import collection_target

        jambopay_collection_account = collection_target(customer_order.entity, reference_number, order=customer_order)

        telco, formatted_phone_number = get_telco_by_phone_number(
            mobile_money_phone
        )

        payload = None
        if telco == "MPESA":
            payload = json.dumps({
                "orderId": reference_number,
                "amount": amount_int, # 🟢 Pass integer
                "callBackUrl": (
                    jambopay_callback_url()
                ),
                "accountTo": jambopay_collection_account, 
                "description": "Merchant payment",
                "modeOfPayment": "MOBILE_MONEY",
                "provider": "Mpesa",
                "data": {
                    "phoneNumber": formatted_phone_number,
                    "serviceType": "TOPUP",
                },
            })
        elif telco == "AIRTELMONEY":
            payload = json.dumps({
                "orderId": reference_number,
                "amount": amount_str, # 🟢 Pass integer string
                "callBackUrl": (
                    jambopay_callback_url()
                ),
                "accountTo": jambopay_collection_account,
                "currency": "KES",
                "description": "TOPUP",
                "modeOfPayment": "MOBILE_MONEY",
                "provider": "AIRTELMONEY",
                "data": {
                    "phoneNumber": formatted_phone_number,
                    "serviceType": "TOPUP",
                },
            })
        else:
            errors.append(f"Unsupported telco: {telco}")
            return errors, None

        create_log("info", f"JAMBOPAY CHECKOUT PAYLOAD for {reference_number}: {payload}")

        # 🟢 AUTHENTICATION (cached JamboPay token)
        auth_error, token = get_jambopay_token()
        if not token:
            create_log("error", f"JAMBOPAY AUTH FAILED for {reference_number}: {auth_error}")
            errors.append("Token not generated")
            return errors, None

        headers = {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + (token or ""),
            "Accept": "*/*",
        }
        
        # 🟢 EXPRESS CHECKOUT
        try:
            result = jambopay.post(
                config("JAMBOPAY_BASE_URL") + "/checkout/express", 
                data=payload, 
                headers=headers
            )
            
            create_log("info", f"JAMBOPAY EXPRESS HTTP STATUS: {result.status_code}")
            
            try:
                result_json = result.json()
            except ValueError:
                create_log("error", f"JAMBOPAY NON-JSON RESPONSE. HTTP Status: {result.status_code} | Raw Text: {result.text}")
                errors.append(f"Payment Gateway Error ({result.status_code}). Please contact support.")
                return errors, None

            create_log("info", f"JAMBOPAY EXPRESS RESPONSE JSON: {json.dumps(result_json, indent=2)}")

            if not result_json or "ref" not in result_json:
                # Extract the exact error from JamboPay if it exists
                jp_error = result_json.get("message") or result_json.get("error") or result_json.get("description") or "Unknown rejection"
                create_log("error", f"JAMBOPAY REJECTED PAYMENT for {reference_number}. Reason: {jp_error}")
                errors.append(f"JamboPay Error: {jp_error}")
                return errors, None

            # 🟢 SAVE PAYMENT TO DB
            db_account = UserAccounts.objects.filter(account_number=jambopay_collection_account).first()

            CustomerOrderPayment.objects.create(
                payment_method=payment_method,
                reference_number=reference_number,
                status="PENDING",
                amount=amount_decimal, # Keep decimal for DB
                entity=entity,
                currency="KES",
                owner=user,
                customer_order=customer_order,
                administrator_account=db_account,
                psp_reference_number=result_json["ref"],
                telco=telco,
            )
            
            customer_order.reference_number = reference_number
            customer_order.save()
            use_reference_number(reference_number)
            
            # 🟢 PUSH WEBSOCKET UPDATE
            broadcast_customer_orders_update(customer_order.entity_id)
            
            return [], customer_order

        except Exception as e:
            create_log("error", f"JAMBOPAY EXCEPTION for {reference_number}: {str(e)}")
            errors.append(str(e))
            return errors, None

    elif payment_method.title == "JAMBOPAY WALLET":
        if not jambopay_collection_account:
            errors.append("WAZIPOS_SYSTEM_TILL is missing in .env")
            return errors, None

        errors, wallet = get_account_by_phone(mobile_money_phone)
        if not wallet:
            errors.append("No wallet for provided mobile phone")
            return errors, None

        data = {
            "orderId": reference_number,
            "amount": amount_int, # 🟢 Pass integer
            "callBackUrl": (
                jambopay_callback_url()
            ),
            "accountTo": jambopay_collection_account, 
            "description": "Customer order payment",
            "modeOfPayment": "WALLET_AS_SERVICE",
            "provider": "JAMBOPAY",
            "data": {
                "serviceType": "TOPUP",
                "accountNo": wallet,
            },
        }
        response = jambopay_wallet_checkout(data)

        if "statusCode" in response or "ref" not in response:
            errors.append("Wallet checkout failed")
            return errors, None

        try:
            db_account = UserAccounts.objects.filter(account_number=jambopay_collection_account).first()

            customer_order_payment = CustomerOrderPayment.objects.create(
                payment_method=payment_method,
                reference_number=reference_number,
                status="PENDING",
                amount=amount_decimal, # Keep decimal for DB
                entity=user.entity,
                currency="KES",
                owner=user,
                customer_order=customer_order,
                entity_collection_account=db_account,
                psp_reference_number=response.get("ref"),
            )
            use_reference_number(reference_number)
            
            customer_order.reference_number = reference_number
            customer_order.payment = customer_order_payment
            customer_order.save()
            
            # 🟢 PUSH WEBSOCKET UPDATE
            broadcast_customer_orders_update(customer_order.entity_id)
            
            return [], customer_order
        except Exception as e:
            errors.append(str(e))
            return errors, None

    errors.append("Unsupported payment method")
    return errors, None

@transaction.atomic
def make_customer_order_payment(data, user):
    errors = []
    customer_order = None
    payment_method = None
    mobile_money_phone = None

    customer_order_id = data.get("customer_order")
    if not customer_order_id:
        errors.append("Customer order ID is required")
        return errors, None

    customer_order = CustomerOrders.objects.filter(
        id=customer_order_id, entity=user.entity
    ).first()
    if not customer_order:
        errors.append("Customer order for provided ID does not exist")
        return errors, None

    payment_method_id = data.get("payment_method")
    if not payment_method_id:
        errors.append("Payment method ID is required")
        return errors, None

    payment_method = PaymentMethods.objects.filter(
        id=payment_method_id
    ).first()
    if not payment_method:
        errors.append("Payment method with provided ID does not exist")
        return errors, None

    if data.get("mobile_money_phone"):
        mobile_money_phone = data["mobile_money_phone"]

    if CustomerOrderPayment.objects.filter(
        customer_order=customer_order,
        status="SUCCESS",
        is_validated=True,
    ).exists():
        errors.append("Order is already paid")
        return errors, None

    if not CustomerOrderItems.objects.filter(
        customer_order=customer_order
    ).exists():
        errors.append("Order has no items")
        return errors, None

    order_items = CustomerOrderItems.objects.filter(
        customer_order=customer_order
    )

    errors, customer_order = process_customer_order_payment(
        customer_order.entity,
        customer_order,
        payment_method,
        user,
        mobile_money_phone,
        order_items,
    )

    if customer_order:
        return [], customer_order
    return errors, None


@transaction.atomic
def re_initiate_order_payment(data, user):
    reference_number = None
    customer_order = None

    if not data.get("new_reference_number"):
        raise exceptions.ValidationError(
            "New reference number is required"
        )
    new_reference_number = data["new_reference_number"]

    if not data.get("reference_number"):
        raise exceptions.ValidationError(
            "Order reference number is required"
        )
    reference_number = data["reference_number"]

    if CustomerOrders.objects.filter(
        reference_number=reference_number, entity=user.entity
    ).exists():
        customer_order = CustomerOrders.objects.filter(
            reference_number=reference_number, entity=user.entity
        ).first()

        if not customer_order.payment:
            customer_order.order_number = new_reference_number
            customer_order.save()
        else:
            raise exceptions.ValidationError("Order already paid for")

@transaction.atomic
def create_customer_order(data, user):
    errors = []

    customer = None
    entity = None
    order_number = None
    payment_account_number = None
    payment_method = None
    delivery_method = None
    order_origin = None
    shipping_cost = Decimal("0.00")
    origin_latitude = None
    origin_longitude = None
    destination_latitude = None
    destination_longitude = None
    farness = Decimal("0.00")
    origin_point = None
    destination_point = None
    draft_id = None
    recipient_name = None
    recipient_phone = None
    order_items = []

    if not data.get("customer_order_details"):
        errors.append("No order details")
        return errors, None

    details = data["customer_order_details"]

    order_origin = details.get("order_origin")
    if not order_origin:
        errors.append("Order origin is required")
        return errors, None

    draft_id = details.get("draft_id")
    if not draft_id:
        errors.append("Draft ID is required")

    if details.get("farness") not in (None, ""):
        farness = _to_decimal(details["farness"])

    if details.get("origin_latitude") not in (None, ""):
        origin_latitude = details["origin_latitude"]
    if details.get("origin_longitude") not in (None, ""):
        origin_longitude = details["origin_longitude"]

    if origin_latitude and origin_longitude:
        origin_point = fromstr(
            f"POINT({origin_longitude} {origin_latitude})", srid=4326,
        )

    if details.get("destination_latitude") not in (None, ""):
        destination_latitude = details["destination_latitude"]
    if details.get("destination_longitude") not in (None, ""):
        destination_longitude = details["destination_longitude"]

    if destination_latitude and destination_longitude:
        destination_point = fromstr(
            f"POINT({destination_longitude} {destination_latitude})",
            srid=4326,
        )

    recipient_name = details.get("recipient_name")
    recipient_phone = details.get("recipient_phone")

    entity_id = details.get("entity")
    if entity_id:
        entity = Entities.objects.filter(id=entity_id).first()
        if not entity:
            errors.append("Retailer with provided ID does not exist")
    else:
        entity = user.entity

    # Idempotent by draft_id: apps upload offline orders and retry after network errors,
    # so the same order can arrive more than once (e.g. the first upload succeeded but the
    # response was lost). Return the existing order instead of creating a duplicate,
    # before any stock check, stock deduction or payment runs again.
    if draft_id and entity:
        existing = CustomerOrders.objects.filter(entity=entity, draft_id=draft_id).first()
        if existing:
            create_log("info", f"CreateCustomerOrder: draft {draft_id} already exists as {existing.id}; returning it")
            return [], existing

    # STAFF = the shop's own staff (counter / phone orders); CUSTOMER = a shopper.
    # Decided here, not by the app (older apps sent the platform name).
    order_origin = "STAFF" if (entity and getattr(user, "entity_id", None) == entity.id) else "CUSTOMER"
    if order_origin == "CUSTOMER":
        customer = user

    payment_account_number = details.get("payment_account_number")

    if details.get("shipping_cost") in (None, "") and details.get("shipping_amount") not in (None, ""):
        details["shipping_cost"] = details["shipping_amount"]
    if details.get("shipping_cost") not in (None, ""):
        shipping_cost = _to_decimal(details["shipping_cost"])

    payment_method_id = details.get("payment_method")
    if not payment_method_id:
        errors.append("Payment method is required")
    else:
        payment_method = (
            payments_models_validators.validate_payment_method_exists(
                payment_method_id
            )
        )
        if not payment_method:
            errors.append("Invalid payment method provided")
            return errors, None

        # The retailer's own staff may take any method (POS: cash, credit, ...);
        # anyone else ordering from this retailer is a client (shopper) and
        # pays by mobile money only.
        is_seller_staff = bool(entity) and getattr(user, "entity_id", None) == entity.id
        if not is_seller_staff and payment_method.title != "MOBILE MONEY":
            errors.append("Online orders can only be paid by mobile money")
            return errors, None

    delivery_method = details.get("delivery_method")
    if not delivery_method:
        errors.append("Delivery method is required")

    order_items = details.get("order_items")
    if not order_items:
        errors.append("Order has no items")
        return errors, None

    # Lines sold in any unit of the product's ladder (a tot, a strip, a carton): products/ladder.py.
    if any((it or {}).get("unit_code") for it in order_items):
        from products.ladder import LadderError, normalize_issue_items

        try:
            order_items = normalize_issue_items(order_items, "retailer_receipt", "retailers.RetailerReceipts")
        except LadderError as e:
            errors.append(str(e))
            return errors, None
        details["order_items"] = order_items

    # Lines that name a SKU: split across the SKU's stock lines, expiring first (products/skus.py).
    if any((it or {}).get("sku") for it in order_items):
        from products.skus import expand_items

        try:
            order_items = expand_items(entity or user.entity, order_items, "retailer_receipt", "purchased_quantity", "RETAILER")
        except ValueError as e:
            errors.append(str(e))
            return errors, None
        details["order_items"] = order_items

    create_log("info", f"Data items: {order_items}")

    for item in order_items:
        # Whole units (FULL) or parts (PART: e.g. 2.5 kg, 3 tots) — products/units.py
        sale_unit = str(item.get("sale_unit") or "FULL").upper()
        if sale_unit == "PART":
            part_qty = _to_decimal(item.get("part_quantity") or item.get("purchased_quantity") or 0)
            if part_qty <= 0:
                errors.append("Enter how much to sell")
                return errors, None
            part_receipt = RetailerReceipts.objects.select_related("product").filter(id=item.get("retailer_receipt")).first()
            if not part_receipt:
                errors.append("Item with provided ID does not exist in inventory")
                return errors, None
            from products.stock_service import check_available
            from products.units import sells_in_parts

            if not sells_in_parts(part_receipt.product):
                errors.append(f"{part_receipt.product.title} isn't sold in parts")
                return errors, None
            if (part_receipt.part_selling_price or 0) <= 0:
                errors.append(f"Set a part price for {part_receipt.product.title} before selling it in parts")
                return errors, None
            short = check_available(part_receipt, "PART", part_qty)
            if short:
                errors.append(short)
                return errors, None
            continue
        purchased_quantity = _to_int(item.get("purchased_quantity"))
        if purchased_quantity <= 0:
            errors.append("Purchased quantity must be greater than zero")
            return errors, None

        retailer_receipt_id = item.get("retailer_receipt")
        if not retailer_receipt_id:
            errors.append("Product ID is required")
            return errors, None

        # 🟢 FIX: Changed models.RetailerReceipts to RetailerReceipts
        retailer_receipt = RetailerReceipts.objects.filter(
            id=retailer_receipt_id, current_unit_quantity__gte=0,
        ).first()
        if not retailer_receipt:
            errors.append(
                "Item with provided ID does not exist in inventory"
            )
            return errors, None

        if retailer_receipt.current_unit_quantity < purchased_quantity:
            product_title = (
                getattr(
                    getattr(retailer_receipt, "product", None),
                    "title",
                    None,
                )
                or getattr(retailer_receipt, "product_title", None)
                or "Item"
            )
            errors.append(
                f"Only {retailer_receipt.current_unit_quantity} "
                f"{product_title} available"
            )
            return errors, None

        if item.get("final_unit_selling_price") in (None, ""):
            errors.append("Final unit selling price is required")
            return errors, None

    # Credit sales: the customer owes the money, so we need who they are, how to reach
    # them, and when they've agreed to pay. The app sends the date as credit_due_date.
    due_date = None
    is_credit = (getattr(payment_method, "title", "") or "").strip().upper() == "CREDIT"
    raw_due_date = details.get("credit_due_date") or details.get("due_date")
    if raw_due_date:
        try:
            due_date = datetime.date.fromisoformat(str(raw_due_date).strip()[:10])
        except ValueError:
            errors.append("Due date must be a valid date (YYYY-MM-DD)")
    if is_credit:
        if not due_date and not errors:
            errors.append("Due date is required for credit orders")
        if not (details.get("customer_name") or "").strip():
            errors.append("Customer name is required for credit orders")
        if not (details.get("customer_phone") or "").strip():
            errors.append("Customer phone is required for credit orders")

    if errors:
        return errors, None

    # Prescription-only / controlled items (pharmacies, agrovets): retailers/dispensing.py
    from retailers import dispensing

    dispensing_errors = dispensing.check(
        entity, order_origin, [it.get("retailer_receipt") for it in order_items], details.get("dispensing"),
    )
    if dispensing_errors:
        return dispensing_errors, None

    # Delivery: a shopper picks one of the options priced for their location
    # (logistics GetCustomerDeliveryOptions); it is re-priced here and its total
    # replaces any shipping_cost sent by the app. The shop's own staff (POS)
    # may still set a delivery fee by hand.
    delivery_choice = None
    if str(delivery_method or "").upper() in ("DELIVERY", "COURIER"):
        from logistics.utils.deliveries import delivery_location_errors, plan_customer_checkout_delivery

        # Only shops whose location is set (entitylocations) may deliver.
        location_errors = delivery_location_errors(entity)
        if location_errors:
            return location_errors, None
        option_key = details.get("delivery_option")
        seller_staff = bool(entity) and getattr(user, "entity_id", None) == entity.id
        if not option_key:
            # Staff too: a priced option is what creates the delivery to dispatch.
            errors.append("Choose a delivery option" if not seller_staff else "Set the customer's location and choose a delivery option")
            return errors, None
        plan_errors, chosen, chosen_kg = plan_customer_checkout_delivery(
            entity, destination_point, order_items, option_key
        )
        if plan_errors:
            return plan_errors, None
        shipping_cost = chosen["total"]
        delivery_choice = (chosen, chosen_kg)
        delivery_method = "COURIER" if chosen["method"] == "COURIER" else "DELIVERY"
    else:
        # No priced delivery option: shoppers pay no delivery fee (one sent by the
        # app is ignored — a negative one would cut the total); the shop's staff
        # may charge a fee by hand, never below zero.
        if bool(entity) and getattr(user, "entity_id", None) == entity.id:
            shipping_cost = max(_to_decimal(shipping_cost or 0), Decimal("0.00"))
        else:
            shipping_cost = Decimal("0.00")

    order_number = generate_document_number(
        entity, user, "CUSTOMERORDER",
    )

    # 🟢 FIX: Use the customer details sent by the frontend (for Walk-in customers).
    # Credit orders are validated above, so they never fall back to the cashier's details.
    customer_name = details.get("customer_name") or f"{user.first_name} {user.last_name}"
    customer_phone = details.get("customer_phone") or str(user.phone or "")

    try:
        order_created = CustomerOrders.objects.create(
            order_number=order_number,
            payment_account_number=payment_account_number,
            customer_name=customer_name,
            customer_phone=customer_phone,
            order_origin=order_origin,
            delivery_method=delivery_method,
            shipping_cost=shipping_cost,
            draft_id=draft_id,
            selected_payment_method=payment_method,
            owner=user,
            user=user,
            entity=entity,
            customer=customer,
            origin_point=origin_point,
            destination_point=destination_point,
            recipient_name=recipient_name,
            recipient_phone=recipient_phone,
            farness=farness,
            due_date=due_date,
        )

        create_log("info", f"Customer order: {order_created}")

        if not order_created:
            errors.append("Order could not be created")
            return errors, None

        if delivery_choice:
            from logistics.utils.deliveries import attach_customer_order_shipment

            shipment = attach_customer_order_shipment(order_created, delivery_choice[0], delivery_choice[1], user)
            if seller_staff and details.get("delivery_agent"):
                from logistics.utils.deliveries import preassign_delivery_person

                agent_error = preassign_delivery_person(shipment, details.get("delivery_agent"))
                if agent_error:
                    order_created.delete()
                    return [agent_error], None

        # PRICING IS THE SERVER'S. Prices sent by the app are not trusted:
        #   - shoppers (anyone not staff of the selling shop): the stock record's
        #     price, no discount and no free units from the request;
        #   - the shop's own staff (till): may set a counter price / discount, but
        #     never below the stock's landed cost (buying price + shipping share).
        # Every line must be stock of the selling shop.
        pricing_staff = bool(entity) and getattr(user, "entity_id", None) == entity.id

        def _receipt_price(r):
            return _to_decimal(r.final_unit_selling_price or r.unit_selling_price or 0)

        def _landed_cost(r):
            return _to_decimal(r.unit_buying_price or 0) + _to_decimal(getattr(r, "allocated_shipping_per_unit", 0) or 0)

        def _reject(msg):
            order_created.delete()
            return [msg], None

        for item in order_items:
            sale_unit = str(item.get("sale_unit") or "FULL").upper()
            if sale_unit == "PART":
                # Parts (e.g. 2.5 kg, 3 tots): priced from the receipt's part price, server side.
                part_qty = _to_decimal(item.get("part_quantity") or item.get("purchased_quantity") or 0)
                part_receipt = RetailerReceipts.objects.select_related("product").get(id=item["retailer_receipt"])
                if entity and part_receipt.entity_id != entity.id:
                    return _reject("An item in this order is not sold by this shop")
                part_price = _to_decimal(part_receipt.part_selling_price)
                part_discount = _to_decimal(item.get("item_price_discount") or item.get("item_discount") or 0) if pricing_staff else Decimal("0.00")
                part_discount = min(max(part_discount, Decimal("0.00")), part_price)
                # VAT on the price paid, only when the shop's VAT is verified (core/tax.py).
                from core.tax import line_code as _line_code, vat_on as _vat_on

                part_code = _line_code(part_receipt.product, part_receipt.entity)
                part_tax = _vat_on(part_price - part_discount, part_code)
                CustomerOrderItems.objects.create(
                    customer_order=order_created,
                    retailer_receipt=part_receipt,
                    unit_of_issue=part_receipt.unit_of_receipt,
                    sale_unit="PART",
                    part_quantity=part_qty,
                    purchased_quantity=0,
                    discount_quantity=0,
                    total_quantity=0,
                    quantity=0,
                    item_price=part_price,
                    item_price_total=_q(part_price * part_qty),
                    item_price_discount=part_discount,
                    item_price_discount_total=_q(part_discount * part_qty),
                    item_net_price=_q(part_price - part_discount),
                    item_net_price_total=_q((part_price - part_discount) * part_qty),
                    item_tax=part_tax,
                    item_tax_total=_q(part_tax * part_qty),
                    tax_code=part_code,
                    entity=user.entity,
                    owner=user,
                )
                continue
            purchased_qty = _to_int(item["purchased_quantity"])
            if purchased_qty <= 0:
                return _reject("Quantities must be at least 1")

            # 🟢 FIX: Changed models.RetailerReceipts to RetailerReceipts
            retailer_receipt = RetailerReceipts.objects.filter(
                id=item["retailer_receipt"],
                current_unit_quantity__gte=purchased_qty,
            ).first()
            if not retailer_receipt:
                errors.append(
                    f"Receipt {item['retailer_receipt']} no longer "
                    f"available for the requested quantity"
                )
                order_created.delete()
                return errors, None
            if entity and retailer_receipt.entity_id != entity.id:
                return _reject("An item in this order is not sold by this shop")

            shelf_price = _receipt_price(retailer_receipt)
            if pricing_staff:
                # Till: counter price / discount allowed, within limits.
                final_unit = _to_decimal(item.get("final_unit_selling_price") or shelf_price)
                discount_unit = _to_decimal(item.get("item_price_discount") or item.get("item_discount") or 0)
                discount_quantity = max(_to_int(item.get("discount_quantity", 0)), 0)
                discount_unit = min(max(discount_unit, Decimal("0.00")), final_unit)
                cost = _landed_cost(retailer_receipt)
                if final_unit - discount_unit < cost and cost > 0:
                    return _reject(
                        f"{retailer_receipt.product.title}: price after discount (KES {final_unit - discount_unit}) "
                        f"is below its cost (KES {cost})"
                    )
            else:
                # Shopper: the shop's price, nothing from the request.
                final_unit = shelf_price
                discount_unit = Decimal("0.00")
                discount_quantity = 0
                sent = item.get("final_unit_selling_price")
                if sent not in (None, "") and _to_decimal(sent) != final_unit:
                    create_log("info", f"Order {order_created.id}: price for receipt {retailer_receipt.id} sent as {sent}, charged {final_unit}")
            if final_unit <= 0:
                return _reject(f"{retailer_receipt.product.title} has no price set; the shop must set one before it can be sold")

            item_price_total = _q(final_unit * purchased_qty)
            item_price_discount_total = _q(discount_unit * purchased_qty)
            item_net_price = _q(final_unit - discount_unit)
            item_net_price_total = _q(item_net_price * purchased_qty)

            # VAT on the price paid, only when the shop's VAT is verified (core/tax.py).
            from core.tax import line_code as _line_code, vat_on as _vat_on

            item_tax_code = _line_code(retailer_receipt.product, retailer_receipt.entity)
            item_tax = _vat_on(item_net_price, item_tax_code)
            item_tax_total = _q(item_tax * purchased_qty)

            CustomerOrderItems.objects.create(
                customer_order=order_created,
                retailer_receipt=retailer_receipt,
                unit_of_issue=retailer_receipt.unit_of_receipt,
                purchased_quantity=purchased_qty,
                discount_quantity=discount_quantity,
                total_quantity=purchased_qty + discount_quantity,
                quantity=purchased_qty,
                item_price=final_unit,
                item_price_total=item_price_total,
                item_price_discount=discount_unit,
                item_price_discount_total=item_price_discount_total,
                item_net_price=item_net_price,
                item_net_price_total=item_net_price_total,
                item_tax=item_tax,
                item_tax_total=item_tax_total,
                tax_code=item_tax_code,
                entity=user.entity,
                owner=user,
            )

        order_created.recalculate()
        dispensing.record(order_created, entity, user, details.get("dispensing"))

        errors, order_created = process_customer_order_payment(
            entity,
            order_created,
            payment_method,
            user,
            payment_account_number,
            order_items,
        )
        return errors, order_created

    except Exception as e:
        errors.append(str(e))
        return errors, None



@transaction.atomic
def create_express_customer_order_data(data, user):
    errors = []
    customer_order = None
    customer = None
    payment_method = None
    order_origin = None
    order_channel = None
    payment_account_number = None
    customer_order_items = []
    customer_name = None
    customer_phone = None
    due_date = None

    if not data.get("customer_order_items"):
        errors.append("Customer order items are required")
        return errors, None

    customer_order_items = data["customer_order_items"]
    if any((e or {}).get("sku") for e in customer_order_items):
        from products.skus import expand_items

        try:
            customer_order_items = expand_items(user.entity, customer_order_items, "product", "quantity", "RETAILER")
        except ValueError as e:
            return [str(e)], None
        data["customer_order_items"] = customer_order_items

    for entry in customer_order_items:
        receipt_id = entry.get("product")
        if not RetailerReceipts.objects.filter(id=receipt_id).exists():
            errors.append(
                "Product with provided product ID does not exist"
            )
            return errors, None

        retailer_receipt = RetailerReceipts.objects.filter(
            id=receipt_id
        ).first()
        if int(retailer_receipt.current_unit_quantity) < int(
            entry["quantity"]
        ):
            errors.append(
                f"{retailer_receipt.product.title} has only "
                f"{retailer_receipt.current_unit_quantity} units left "
                f"whereas {entry['quantity']} units are required"
            )
            return errors, None

    if data.get("customer"):
        customer = Users.objects.filter(id=data["customer"]).first()
    if data.get("customer_name"):
        customer_name = data["customer_name"]
    if data.get("customer_phone"):
        customer_phone = data["customer_phone"]
    if data.get("due_date"):
        due_date = data["due_date"]

    if data.get("payment_method"):
        payment_method = PaymentMethods.objects.filter(
            id=data["payment_method"]
        ).first()
        if payment_method.title == "MOBILE MONEY" and not data.get(
            "payment_account_number"
        ):
            errors.append("Mobile money phone number is required")
            return errors, None
        payment_account_number = data.get("payment_account_number")

    if data.get("order_origin"):
        order_origin = data["order_origin"]
    if data.get("order_channel"):
        order_channel = data["order_channel"]

    if not errors:
        from retailers import dispensing

        errors = dispensing.check(
            user.entity, "STAFF", [e.get("product") for e in customer_order_items], data.get("dispensing"),
        )

    if errors:
        return errors, None

    try:
        order_number = generate_document_number(
            user.entity, user, "CUSTOMERORDER",
        )
        customer_order = CustomerOrders.objects.create(
            user=customer,
            owner=user,
            selected_payment_method=payment_method,
            entity=user.entity,
            order_origin=order_origin,
            order_channel=order_channel,
            order_number=order_number,
            customer_name=customer_name,
            customer_phone=customer_phone,
            due_date=due_date,
        )

        if not customer_order or not customer_order_items:
            errors.append("Order could not be created")
            return errors, None

        for entry in customer_order_items:
            retailer_receipt = RetailerReceipts.objects.filter(
                id=entry["product"]
            ).first()
            if not retailer_receipt:
                continue

            purchased_qty = _to_int(entry.get("quantity"))
            discount_quantity = _to_int(entry.get("discount_quantity"))
            final_unit = _to_decimal(
                retailer_receipt.final_unit_selling_price
                or retailer_receipt.unit_selling_price
            )
            discount_unit = _to_decimal(entry.get("discount"))

            item_price_total = _q(final_unit * purchased_qty)
            item_price_discount_total = _q(discount_unit * purchased_qty)
            item_net_price = _q(final_unit - discount_unit)
            item_net_price_total = _q(item_net_price * purchased_qty)

            # VAT on the price paid, only when the shop's VAT is verified (core/tax.py).
            from core.tax import line_code as _line_code, vat_on as _vat_on

            item_tax_code = _line_code(retailer_receipt.product, retailer_receipt.entity)
            item_tax = _vat_on(item_net_price, item_tax_code)
            item_tax_total = _q(item_tax * purchased_qty)

            CustomerOrderItems.objects.create(
                unit_of_issue=retailer_receipt.unit_of_receipt,
                customer_order=customer_order,
                retailer_receipt=retailer_receipt,
                purchased_quantity=purchased_qty,
                discount_quantity=discount_quantity,
                total_quantity=purchased_qty + discount_quantity,
                quantity=purchased_qty,
                item_price=final_unit,
                item_price_total=item_price_total,
                item_price_discount=discount_unit,
                item_price_discount_total=item_price_discount_total,
                item_net_price=item_net_price,
                item_net_price_total=item_net_price_total,
                item_tax=item_tax,
                item_tax_total=item_tax_total,
                tax_code=item_tax_code,
                owner=user,
                entity=user.entity,
            )

        customer_order.recalculate()
        dispensing.record(customer_order, user.entity, user, data.get("dispensing"))

        order_items = CustomerOrderItems.objects.filter(
            customer_order=customer_order
        )

        errors, order_created = process_customer_order_payment(
            user.entity,
            customer_order,
            payment_method,
            user,
            payment_account_number,
            order_items,
        )
        if order_created:
            return [], order_created
        return errors, customer_order

    except Exception as e:
        errors.append(str(e))
        return errors, None


# Roles (Roles.value) allowed to change a customer order's due date, for their own entity.
DUE_DATE_EDITOR_ROLES = ("GeneralRetailerSuperAdmin", "PharmaceuticalRetailerSuperAdmin", "GrocerySuperAdmin", "DispensarySuperAdmin")


def can_edit_customer_order_due_date(user, customer_order):
    """
    True only for users holding a DUE_DATE_EDITOR_ROLES role in the order's own entity.
    Roles are the only rule (no superuser/staff exception). Used by every endpoint that
    can change a due date.
    """
    return user.roles.filter(
        entity_id=customer_order.entity_id, value__in=DUE_DATE_EDITOR_ROLES
    ).exists()


@transaction.atomic
def update_customer_order(data, user):
    errors = []
    customer_order = None
    payment_method = None
    delivery_method = None
    shipping_cost = None
    bodaboda = None
    status = None

    details = data.get("customer_order_details")
    if not details:
        errors.append("Customer order details are required")
        return errors, None

    customer_order_id = details.get("customer_order")
    if not customer_order_id:
        errors.append("Customer order ID is required")
        return errors, None

    customer_order = CustomerOrders.objects.filter(
        id=customer_order_id
    ).select_related("selected_payment_method").first()
    if not customer_order:
        errors.append("Customer order with provided ID does not exist")
        return errors, None

    is_platform_admin = user.is_superuser or user.is_staff
    if not is_platform_admin and customer_order.entity_id != getattr(user, "entity_id", None):
        errors.append("You can only update your own entity's orders")
        return errors, None

    if details.get("payment_method"):
        payment_method = PaymentMethods.objects.filter(
            id=details["payment_method"]
        ).first()
        if not payment_method:
            errors.append(
                "Payment method with provided ID does not exist"
            )
            return errors, None

    if details.get("delivery_method"):
        delivery_method = details["delivery_method"]
        if str(delivery_method).upper() in ("DELIVERY", "COURIER"):
            from logistics.utils.deliveries import delivery_location_errors

            location_errors = delivery_location_errors(customer_order.entity)
            if location_errors:
                return location_errors, None

    if details.get("shipping_cost") not in (None, ""):
        shipping_cost = _to_decimal(details["shipping_cost"])

    if details.get("bodaboda"):
        bodaboda = BodaLocations.objects.filter(
            owner_id=details["bodaboda"]
        ).first()
        if not bodaboda:
            errors.append("Boda boda does not exist")
            return errors, None

    if details.get("status"):
        status = details["status"]

    # Due date of a CREDIT order. Only users with a DUE_DATE_EDITOR_ROLES role in the
    # order's business; past dates are allowed so old orders can be corrected.
    due_date = None
    if "due_date" in details:
        if not can_edit_customer_order_due_date(user, customer_order):
            errors.append("Only the business's super admins can change the due date")
            return errors, None
        try:
            due_date = datetime.date.fromisoformat(str(details.get("due_date") or "").strip()[:10])
        except ValueError:
            errors.append("due_date must be a valid date (YYYY-MM-DD)")
            return errors, None
        effective_method = payment_method or customer_order.selected_payment_method
        if (getattr(effective_method, "title", "") or "").strip().upper() != "CREDIT":
            errors.append("Only CREDIT orders have a due date")
            return errors, None
        if str(customer_order.is_paid).lower() == "true":
            errors.append("This order is already paid")
            return errors, None

    changed = []

    if due_date is not None and due_date != customer_order.due_date:
        create_log(
            "info",
            f"Due date of customer order {customer_order.id} changed from "
            f"{customer_order.due_date} to {due_date} by user {user.id}",
        )
        customer_order.due_date = due_date
        changed.append("due_date")

    if shipping_cost is not None:
        customer_order.shipping_cost = shipping_cost
        changed.append("shipping_cost")

    if payment_method is not None:
        customer_order.selected_payment_method = payment_method
        changed.append("selected_payment_method")

    if delivery_method is not None:
        customer_order.delivery_method = delivery_method
        changed.append("delivery_method")

    if bodaboda is not None and customer_order.delivery_method == "DELIVERY":
        customer_order.bodaboda = bodaboda
        changed.append("bodaboda")

    if status is not None:
        customer_order.status = status
        changed.append("status")

    if changed:
        changed.append("updated")
        customer_order.save(update_fields=changed)

        if "shipping_cost" in changed or "selected_payment_method" in changed:
            customer_order.recalculate()

        # Push the change (e.g. a new due date) to this entity's open order lists once
        # the transaction has committed, so clients re-fetch the saved values.
        entity_id = customer_order.entity_id
        transaction.on_commit(lambda: broadcast_customer_orders_update(entity_id))

    return [], customer_order


# ===========================================================================
# Stock adjustments
# ===========================================================================

@_moves("ADJUST", "Stock adjustment")
def create_stock_adjustment(data, user):
    """
    Create a StockAdjustments row and apply the delta to the
    receipt's current_unit_quantity. Runs inside a transaction so a
    failure during the receipt save doesn't leave a dangling row.

    `return_intent` defaults to "NONE" for direct adjustments that
    aren't the byproduct of a sales return or a wholesaler return.
    """
    errors = []
    retailer_receipt = None

    if not data.get("retailer_receipt"):
        errors.append("Retailer receipt ID is required")
        return errors, None

    retailer_receipt = models.RetailerReceipts.objects.filter(
        id=data["retailer_receipt"]
    ).first()
    if not retailer_receipt:
        errors.append("No product with provided ID")
        return errors, None

    if data.get("quantity") in (None, ""):
        errors.append("Quantity is required")
        return errors, None

    try:
        quantity = int(data["quantity"])
    except (TypeError, ValueError):
        errors.append("Quantity must be a number")
        return errors, None

    if quantity <= 0:
        errors.append("Quantity must be greater than zero")
        return errors, None

    if not data.get("justification"):
        errors.append("Justification is required")
        return errors, None

    if not data.get("direction"):
        errors.append("Adjustment direction is required")
        return errors, None

    if data["direction"] not in ("INCREMENT", "DECREMENT"):
        errors.append("Invalid adjustment direction")
        return errors, None

    if data["direction"] == "DECREMENT":
        if quantity > int(retailer_receipt.current_unit_quantity):
            errors.append(
                f"Only {retailer_receipt.current_unit_quantity} are "
                f"currently in inventory"
            )
            return errors, None

    return_intent = data.get("return_intent") or "NONE"

    try:
        with transaction.atomic():
            created = models.StockAdjustments.objects.create(
                entity=user.entity,
                owner=user,
                retailer_receipt=retailer_receipt,
                quantity=quantity,
                justification=data["justification"],
                direction=data["direction"],
                return_intent=return_intent,
            )

            if created.direction == "INCREMENT":
                retailer_receipt.current_unit_quantity = (
                    int(retailer_receipt.current_unit_quantity) + quantity
                )
                retailer_receipt.save(
                    update_fields=["current_unit_quantity"]
                )
            elif created.direction == "DECREMENT":
                retailer_receipt.current_unit_quantity = (
                    int(retailer_receipt.current_unit_quantity) - quantity
                )
                retailer_receipt.save(
                    update_fields=["current_unit_quantity"]
                )

            return [], created

    except Exception as e:
        errors.append(str(e))
        return errors, None


@_moves("ADJUST", "Stock adjustment changed")
def update_stock_adjustment(data, user):
    """
    Update an existing stock adjustment and reconcile the receipt's
    current_unit_quantity against the change.

    Approach: reverse the old adjustment's effect, apply the new
    one, all inside a single transaction. Handles quantity changes,
    direction flips, and reassigning the adjustment to a different
    receipt.

    Refuses to edit adjustments spawned by a sales return or a
    wholesaler return — those must be edited through their parent
    record so both ledgers stay in sync.

    Returns (errors, stock_adjustment).
    """
    errors = []

    adjustment_id = data.get("stock_adjustment") or data.get("id")
    if not adjustment_id:
        errors.append("stock_adjustment is required")
        return errors, None

    adjustment = models.StockAdjustments.objects.filter(
        id=adjustment_id,
        entity=user.entity,
    ).first()
    if not adjustment:
        errors.append("Stock adjustment not found")
        return errors, None

    # Guard: return-linked adjustments are read-only here.
    if adjustment.return_intent in (
        "CUSTOMER_RETURN",
        "WHOLESALER_RETURN",
    ):
        parent_label = (
            "sales return"
            if adjustment.return_intent == "CUSTOMER_RETURN"
            else "wholesaler return"
        )
        errors.append(
            f"This adjustment was created by a {parent_label}. "
            f"Edit the {parent_label} instead — editing the adjustment "
            f"here would leave the {parent_label} record out of sync."
        )
        return errors, None

    new_receipt_id = (
        data.get("retailer_receipt") or adjustment.retailer_receipt_id
    )
    new_quantity_raw = data.get("quantity", adjustment.quantity)
    new_direction = data.get("direction", adjustment.direction)
    new_justification = data.get(
        "justification", adjustment.justification
    )
    new_return_intent = data.get(
        "return_intent", adjustment.return_intent
    )

    # Guard: don't allow converting a manual adjustment into a
    # return-linked one via this endpoint.
    if new_return_intent in ("CUSTOMER_RETURN", "WHOLESALER_RETURN"):
        errors.append(
            "Cannot edit an adjustment to link it to a return. "
            "Return-linked adjustments are created by their parent "
            "records."
        )
        return errors, None

    retailer_receipt = models.RetailerReceipts.objects.filter(
        id=new_receipt_id
    ).first()
    if not retailer_receipt:
        errors.append("No product with provided ID")
        return errors, None

    try:
        new_quantity = int(new_quantity_raw)
    except (TypeError, ValueError):
        errors.append("Quantity must be a number")
        return errors, None

    if new_quantity <= 0:
        errors.append("Quantity must be greater than zero")
        return errors, None

    if new_direction not in ("INCREMENT", "DECREMENT"):
        errors.append("Invalid adjustment direction")
        return errors, None

    if not str(new_justification or "").strip():
        errors.append("Justification is required")
        return errors, None

    old_receipt = adjustment.retailer_receipt
    old_quantity = int(adjustment.quantity or 0)
    old_direction = adjustment.direction

    if old_receipt and old_receipt.id == retailer_receipt.id:
        base_quantity = int(retailer_receipt.current_unit_quantity or 0)
        if old_direction == "INCREMENT":
            base_quantity -= old_quantity
        elif old_direction == "DECREMENT":
            base_quantity += old_quantity
    else:
        base_quantity = int(retailer_receipt.current_unit_quantity or 0)

    if new_direction == "DECREMENT" and new_quantity > base_quantity:
        errors.append(
            f"Only {base_quantity} would be in inventory after "
            f"reversing the previous adjustment"
        )
        return errors, None

    try:
        with transaction.atomic():
            if old_receipt and old_receipt.id != retailer_receipt.id:
                if old_direction == "INCREMENT":
                    old_receipt.current_unit_quantity = (
                        int(old_receipt.current_unit_quantity)
                        - old_quantity
                    )
                elif old_direction == "DECREMENT":
                    old_receipt.current_unit_quantity = (
                        int(old_receipt.current_unit_quantity)
                        + old_quantity
                    )
                old_receipt.save(
                    update_fields=["current_unit_quantity"]
                )

                if new_direction == "INCREMENT":
                    retailer_receipt.current_unit_quantity = (
                        int(retailer_receipt.current_unit_quantity)
                        + new_quantity
                    )
                elif new_direction == "DECREMENT":
                    retailer_receipt.current_unit_quantity = (
                        int(retailer_receipt.current_unit_quantity)
                        - new_quantity
                    )
                retailer_receipt.save(
                    update_fields=["current_unit_quantity"]
                )
            else:
                old_delta = (
                    old_quantity
                    if old_direction == "INCREMENT"
                    else -old_quantity
                )
                new_delta = (
                    new_quantity
                    if new_direction == "INCREMENT"
                    else -new_quantity
                )
                net_delta = new_delta - old_delta
                retailer_receipt.current_unit_quantity = (
                    int(retailer_receipt.current_unit_quantity)
                    + net_delta
                )
                retailer_receipt.save(
                    update_fields=["current_unit_quantity"]
                )

            adjustment.retailer_receipt = retailer_receipt
            adjustment.quantity = new_quantity
            adjustment.direction = new_direction
            adjustment.justification = new_justification
            adjustment.return_intent = new_return_intent
            adjustment.save()

            return errors, adjustment

    except Exception as e:
        errors.append(str(e))
        return errors, None


@_moves("ADJUST", "Stock adjustment removed")
def delete_stock_adjustment(data, user):
    """
    Delete a stock adjustment and reverse its effect on the receipt's
    current_unit_quantity.

    Refuses to delete adjustments spawned by a sales return or a
    wholesaler return — deleting the adjustment alone would leave
    the parent record in place with no stock effect. Delete the
    parent instead.

    Refuses to reverse an INCREMENT if the receipt no longer holds
    enough units — the balance would go negative.

    Returns (errors, deleted).
    """
    errors = []

    adjustment_id = data.get("stock_adjustment") or data.get("id")
    if not adjustment_id:
        errors.append("stock_adjustment is required")
        return errors, None

    adjustment = models.StockAdjustments.objects.filter(
        id=adjustment_id,
        entity=user.entity,
    ).first()
    if not adjustment:
        errors.append("Stock adjustment not found")
        return errors, None

    # Guard: return-linked adjustments cannot be deleted here.
    if adjustment.return_intent in (
        "CUSTOMER_RETURN",
        "WHOLESALER_RETURN",
    ):
        parent_label = (
            "sales return"
            if adjustment.return_intent == "CUSTOMER_RETURN"
            else "wholesaler return"
        )
        errors.append(
            f"This adjustment was created by a {parent_label}. "
            f"Delete the {parent_label} instead — deleting the "
            f"adjustment here would leave the {parent_label} record "
            f"in place with no stock effect."
        )
        return errors, None

    retailer_receipt = adjustment.retailer_receipt
    quantity = int(adjustment.quantity or 0)
    direction = adjustment.direction

    try:
        with transaction.atomic():
            if retailer_receipt:
                if direction == "INCREMENT":
                    current = int(
                        retailer_receipt.current_unit_quantity or 0
                    )
                    if quantity > current:
                        errors.append(
                            f"Cannot delete: only {current} unit(s) are "
                            f"currently in inventory, but this adjustment "
                            f"added {quantity}. Some of those units have "
                            f"already been removed by later movements."
                        )
                        return errors, None

                    retailer_receipt.current_unit_quantity = (
                        current - quantity
                    )
                elif direction == "DECREMENT":
                    retailer_receipt.current_unit_quantity = (
                        int(retailer_receipt.current_unit_quantity or 0)
                        + quantity
                    )
                retailer_receipt.save(
                    update_fields=["current_unit_quantity"]
                )

            adjustment.delete()
            return errors, adjustment

    except Exception as e:
        errors.append(str(e))
        return errors, None


# ===========================================================================
# Sales returns
# ===========================================================================

@_moves("RETURN", "Customer return")
def create_sales_return(data, user):
    """
    Create a sales return.

    Policy A: each (customer_order, retailer_receipt) pair can be
    returned exactly once. On success, a paired StockAdjustments row
    is created with direction="INCREMENT" and
    return_intent="CUSTOMER_RETURN", and the receipt's
    current_unit_quantity is bumped accordingly.

    Both writes share a transaction — either both succeed or neither
    does.
    """
    errors = []

    if not data.get("retailer_receipt"):
        errors.append("Retailer receipt ID is required")
        return errors, None

    retailer_receipt = models.RetailerReceipts.objects.filter(
        id=data["retailer_receipt"]
    ).first()
    if not retailer_receipt:
        errors.append("No product with provided ID")
        return errors, None

    if not data.get("customer_order"):
        errors.append("Customer order ID is required")
        return errors, None

    customer_order = models.CustomerOrders.objects.filter(
        id=data["customer_order"], entity=user.entity
    ).first()
    if not customer_order:
        errors.append("No order with provided ID")
        return errors, None

    customer_order_item = CustomerOrderItems.objects.filter(
        customer_order=customer_order,
        retailer_receipt=retailer_receipt,
    ).first()
    if not customer_order_item:
        errors.append("This product was not in the selected order")
        return errors, None

    # Already-returned guard (Policy A).
    existing = models.SalesReturns.objects.filter(
        customer_order=customer_order,
        retailer_receipt=retailer_receipt,
    ).first()

    if existing:
        errors.append(
            f"This item was already returned on "
            f"{existing.created.strftime('%Y-%m-%d')} "
            f"({existing.quantity} unit(s)). Each order line can only "
            f"be returned once."
        )
        return errors, None

    if data.get("quantity") in (None, ""):
        errors.append("Quantity is required")
        return errors, None

    try:
        quantity = int(data["quantity"])
    except (TypeError, ValueError):
        errors.append("Quantity must be a number")
        return errors, None

    if quantity <= 0:
        errors.append("Quantity must be greater than zero")
        return errors, None

    purchased = int(customer_order_item.purchased_quantity or 0)
    if quantity > purchased:
        errors.append(
            f"Original order had {purchased} units. "
            f"You are returning {quantity}"
        )
        return errors, None

    if not data.get("justification"):
        errors.append("Justification is required")
        return errors, None

    try:
        with transaction.atomic():
            sales_return = models.SalesReturns.objects.create(
                entity=user.entity,
                owner=user,
                retailer_receipt=retailer_receipt,
                customer_order=customer_order,
                quantity=quantity,
                justification=data["justification"],
            )

            adj_errors, adjustment = create_stock_adjustment(
                {
                    "retailer_receipt": str(retailer_receipt.id),
                    "quantity": quantity,
                    "justification": data["justification"],
                    "direction": "INCREMENT",
                    "return_intent": "CUSTOMER_RETURN",
                },
                user,
            )

            if adj_errors or adjustment is None:
                raise ValueError(
                    "; ".join(adj_errors)
                    or "Stock adjustment could not be created"
                )

            return [], sales_return

    except Exception as e:
        errors.append(str(e))
        return errors, None


@_moves("RETURN", "Customer return changed")
def update_sales_return(data, user):
    """
    Update an existing sales return.

    Policy A still applies. The record being edited is excluded from
    the "already returned" check so an edit doesn't reject itself.

    Reconciles the stock effect: if the quantity changed, writes a
    compensating StockAdjustments row (INCREMENT when the return
    grows, DECREMENT when it shrinks) so the receipt's
    current_unit_quantity tracks the new value.

    Returns (errors, sales_return).
    """
    errors = []

    sales_return_id = data.get("sales_return") or data.get("id")
    if not sales_return_id:
        errors.append("sales_return is required")
        return errors, None

    sales_return = models.SalesReturns.objects.filter(
        id=sales_return_id,
        entity=user.entity,
    ).first()
    if not sales_return:
        errors.append("Sales return not found")
        return errors, None

    new_receipt_id = (
        data.get("retailer_receipt") or sales_return.retailer_receipt_id
    )
    new_order_id = (
        data.get("customer_order") or sales_return.customer_order_id
    )
    new_quantity_raw = data.get("quantity", sales_return.quantity)
    new_justification = data.get(
        "justification", sales_return.justification
    )

    retailer_receipt = models.RetailerReceipts.objects.filter(
        id=new_receipt_id
    ).first()
    if not retailer_receipt:
        errors.append("No product with provided ID")
        return errors, None

    customer_order = models.CustomerOrders.objects.filter(
        id=new_order_id, entity=user.entity
    ).first()
    if not customer_order:
        errors.append("No order with provided ID")
        return errors, None

    customer_order_item = CustomerOrderItems.objects.filter(
        customer_order=customer_order,
        retailer_receipt=retailer_receipt,
    ).first()
    if not customer_order_item:
        errors.append("This product was not in the selected order")
        return errors, None

    conflicting = (
        models.SalesReturns.objects
        .filter(
            customer_order=customer_order,
            retailer_receipt=retailer_receipt,
        )
        .exclude(id=sales_return.id)
        .first()
    )

    if conflicting:
        errors.append(
            f"Another return already exists for this order line "
            f"({conflicting.created.strftime('%Y-%m-%d')}). "
            f"Each order line can only be returned once."
        )
        return errors, None

    try:
        quantity = int(new_quantity_raw)
    except (TypeError, ValueError):
        errors.append("Quantity must be a number")
        return errors, None

    if quantity <= 0:
        errors.append("Quantity must be greater than zero")
        return errors, None

    purchased = int(customer_order_item.purchased_quantity or 0)
    if quantity > purchased:
        errors.append(
            f"Original order had {purchased} units. "
            f"You are returning {quantity}"
        )
        return errors, None

    if not str(new_justification or "").strip():
        errors.append("Justification is required")
        return errors, None

    try:
        with transaction.atomic():
            old_quantity = int(sales_return.quantity or 0)
            delta = quantity - old_quantity

            sales_return.retailer_receipt = retailer_receipt
            sales_return.customer_order = customer_order
            sales_return.quantity = quantity
            sales_return.justification = new_justification
            sales_return.save()

            if delta != 0:
                adj_errors, _ = create_stock_adjustment(
                    {
                        "retailer_receipt": str(retailer_receipt.id),
                        "quantity": abs(delta),
                        "direction": (
                            "INCREMENT" if delta > 0 else "DECREMENT"
                        ),
                        "justification": (
                            f"Sales return quantity adjusted "
                            f"({old_quantity} → {quantity})"
                        ),
                        "return_intent": "CUSTOMER_RETURN",
                    },
                    user,
                )
                if adj_errors:
                    raise ValueError("; ".join(adj_errors))

            return errors, sales_return

    except Exception as e:
        errors.append(str(e))
        return errors, None


@_moves("RETURN", "Customer return removed")
def delete_sales_return(data, user):
    """
    Delete a sales return and reverse its stock effect.

    Writes a compensating DECREMENT adjustment for the return's
    quantity before deleting the row, so the receipt's
    current_unit_quantity rolls back. If the receipt no longer holds
    enough units (some have since been sold or written off), refuses
    rather than pushing the balance negative.

    Returns (errors, deleted).
    """
    errors = []

    sales_return_id = data.get("sales_return") or data.get("id")
    if not sales_return_id:
        errors.append("sales_return is required")
        return errors, None

    sales_return = models.SalesReturns.objects.filter(
        id=sales_return_id,
        entity=user.entity,
    ).first()
    if not sales_return:
        errors.append("Sales return not found")
        return errors, None

    quantity = int(sales_return.quantity or 0)
    retailer_receipt = sales_return.retailer_receipt

    try:
        with transaction.atomic():
            if retailer_receipt and quantity > 0:
                adj_errors, _ = create_stock_adjustment(
                    {
                        "retailer_receipt": str(retailer_receipt.id),
                        "quantity": quantity,
                        "direction": "DECREMENT",
                        "justification": (
                            f"Reversal of sales return {sales_return.id}"
                        ),
                        "return_intent": "CUSTOMER_RETURN",
                    },
                    user,
                )
                if adj_errors:
                    raise ValueError("; ".join(adj_errors))

            sales_return.delete()
            return errors, sales_return

    except Exception as e:
        errors.append(str(e))
        return errors, None


# ===========================================================================
# Prescription Item Verification
# ===========================================================================

def verify_prescription_item(data, user):
    """
    Marks a specific prescription item as verified by the current employee.
    Expects payload: {"prescription_item": <id>}
    """
    errors = []
    item_id = data.get("prescription_item") or data.get("item_id")
    
    if not item_id:
        errors.append("Prescription item ID is required")
        return errors, None

    item = models.PrescriptionItems.objects.filter(id=item_id).first()
    if not item:
        errors.append("Prescription item not found")
        return errors, None

    employee = Employees.objects.filter(
        user=user, 
        entity=item.entity,
        is_active="true"
    ).first()
    
    if not employee:
        errors.append("You are not an active employee of this pharmacy")
        return errors, None

    item.is_verified = "true"
    item.verified_by = employee
    item.verified_at = timezone.now()
    item.save(update_fields=["is_verified", "verified_by", "verified_at", "updated"])

    return [], item


def get_retailers_by_county_and_categories(data, user):
    """
    Retrieves entities (retailers) located in a given county 
    that have inventory (RetailerReceipts) in the specified categories.
    Only includes GeneralRetailer, PharmaceuticalRetailer, and Grocery types.
    """
    county_id = data.get("county")
    category_ids = data.get("categories", [])

    if not county_id:
        return ["County ID is required"], None

    # Define the allowed entity types
    allowed_types = ["GeneralRetailer", "PharmaceuticalRetailer", "Grocery", "Dispensary", "AgrovetRetailer", "Boutique"]

    # Base queryset: active entities in the county with allowed types
    entities = Entities.objects.filter(
        county_id=county_id,
        is_active=True,
        entity_type__in=allowed_types,
        is_demo=viewer_is_demo(user),  # demo shops only in Demo mode (core/demo.py)
    )

    if category_ids and isinstance(category_ids, list):
        # Get unique entity IDs that have receipts for products in the selected categories
        valid_entity_ids = (
            RetailerReceipts.objects
            .filter(product__category_id__in=category_ids)
            .values_list("entity_id", flat=True)
            .distinct()
        )
        
        # Filter the entities to only those with matching inventory
        entities = entities.filter(id__in=valid_entity_ids)

    # Shopper's location known: how far each shop is, nearest first.
    here = _shopper_point(data)
    if here is not None:
        from django.contrib.gis.db.models.functions import Distance as _Distance

        entities = entities.annotate(distance=_Distance("locations__point", here)).order_by("distance")
    return [], entities


def _shopper_point(data):
    """The shopper's location from {location: {latitude, longitude}} (or top-level), else None."""
    loc = data.get("location") or {}
    lat = loc.get("latitude", data.get("latitude"))
    lng = loc.get("longitude", data.get("longitude"))
    try:
        lat, lng = float(lat), float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
        return None
    return Point(lng, lat, srid=4326)


from django.contrib.gis.geos import Point
from django.contrib.gis.db.models.functions import Distance
from django.contrib.gis.measure import D
from django.db.models import Q
from authentication.models import Entities

# Businesses a shopper buys from: shops, supermarkets / groceries and pharmacies.
SHOP_TYPES = ("GeneralRetailer", "PharmaceuticalRetailer", "Grocery", "Dispensary", "AgrovetRetailer", "Boutique")


def get_adjacent_retailer_by_location(data, user):
    """
    Shops and pharmacies near the shopper, nearest first, each annotated with
    `distance` (EntitySerializer shows it as farness, in km).
    {location: {latitude, longitude}, categories?: [ids], radius_km?: 1-100 (default 30)}
    """
    here = _shopper_point(data)
    if here is None:
        return ["Location coordinates (latitude and longitude) are required."], None
    try:
        radius = min(max(float(data.get("radius_km") or 30), 1), 100)
    except (TypeError, ValueError):
        radius = 30

    entities = Entities.objects.filter(is_active=True, entity_type__in=SHOP_TYPES, locations__point__isnull=False, is_demo=viewer_is_demo(user))
    category_ids = data.get("categories", [])
    if category_ids and isinstance(category_ids, list):
        entities = entities.filter(categories__id__in=category_ids)

    entities = (
        entities.annotate(distance=Distance("locations__point", here))
        .filter(distance__lte=D(km=radius))
        .distinct()
        .order_by("distance")
        .select_related("country", "county", "constituency")
        .prefetch_related("categories")
    )
    return [], entities



# utils/retailer_utils.py
from django.db import models

def get_courier_entities(request_data, user):
    """
    Fetches entities of type Courier, these are mainly intra city, short distance.
    """
    query =Entities.objects.filter(
        entity_type__iexact="Courier"  # 🌟 Changed from "COURIER"
    )
    
    return query.order_by('title')

def get_delivery_entities(request_data, user):
    """
    Fetches entities of type Delivery, these are mainly long distance.
    """
    query =Entities.objects.filter(
        entity_type__iexact="Delivery"  # 🌟 Changed from "COURIER"
    )
    
    return query.order_by('title')


# utils/retailer_utils.py

def get_collection_points(request_data, user):
    """
    Fetches collection points filtered by courier.
    """
    courier_id = request_data.get("courier_id")
    
    query = CollectionPoints.objects.filter(is_active=True)
    
    # Filter by the courier
    if courier_id:
        query = query.filter(entity__id=courier_id)
        
    return query.order_by('title')