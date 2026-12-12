# retailers/models.py

# ---------- Standard library ----------
from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
import logging
import uuid
from datetime import date, time as dt_time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO

# ---------- Third-party ----------
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django_advance_thumbnail import AdvanceThumbnailField
from PIL import Image

# ---------- Django core ----------
from django.contrib.auth import get_user_model
from django.contrib.gis.db import models as geomodel
from django.core.exceptions import ValidationError
from django.core.files import File
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import IntegrityError, models, transaction
from django.db.models import Q, Sum
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone
from django.utils.text import slugify
from django.utils.translation import gettext_lazy as _

# ---------- Local apps ----------
from authentication.models import (
    Constituencies,
    Counties,
    Countries,
    Dependants,
    DocumentNumbers,
    Entities,
)
from core.constants import TRUE_FALSE_OPTIONS, UNITS_OF_ISSUE_CHOICES
from core.models import EntityRelatedModel
from drugs.models import Frequency, Preparation, Routes, Users
from employees.models import Employees
from entitylocations.models import BodaLocations
from wholesalers.models import (
    RetailerOrderItems,
    RetailerOrders,
    WholesalerPriceDiscounts,
    WholesalerQuantityDiscounts,
    WholesalerReceipts,
)

User = get_user_model()

logger = logging.getLogger(__name__)


# ===========================================================================
# Constants / helpers
# ===========================================================================

TWO_PLACES = Decimal("0.01")


def _q(value) -> Decimal:
    """Quantize to 2 dp, half-up. `None` → 0.00."""
    if value is None:
        return Decimal("0.00")
    return Decimal(str(value)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def prescription_image_upload_to(instance, filename):
    # `prescription` is nullable — guard against AttributeError at upload time.
    # `instance.id` is None on the first save, so use a UUID fragment to
    # guarantee uniqueness instead.
    if instance.prescription_id and instance.prescription.patient_name:
        slug = slugify(instance.prescription.patient_name)
    else:
        slug = "prescription"

    if "." in filename:
        _basename, file_extension = filename.rsplit(".", 1)
    else:
        file_extension = "jpg"

    return f"{slug}-{uuid.uuid4().hex[:12]}.{file_extension}"


def compress_image(image):
    im = Image.open(image)
    if im.mode != "RGB":
        im = im.convert("RGB")
    im_io = BytesIO()
    im.save(im_io, "jpeg", quality=70, optimize=True)
    return File(im_io, name=image.name)


def convert_time(time_str):
    if time_str.startswith("24:"):
        return "00:" + time_str[3:]
    return time_str


# ===========================================================================
# Enums / choices
# ===========================================================================

class UnitsOfReceipt(models.TextChoices):
    Gram = "Gram", _("Gram")
    Kilogram = "Kilogram", _("Kilogram")
    Litre = "Litre", _("Litre")
    Millilitre = "Millilitre", _("Millilitre")
    Piece = "Piece", _("Piece")
    Pack = "Pack", _("Pack")


class UnitOfIssue(models.TextChoices):
    Gram = "Gram", _("Gram")
    Kilogram = "Kilogram", _("Kilogram")
    Litre = "Litre", _("Litre")
    Millilitre = "Millilitre", _("Millilitre")
    Piece = "Piece", _("Piece")
    Pack = "Pack", _("Pack")
    
    # 🌟 New additions
    Box = "Box", _("Box")
    Carton = "Carton", _("Carton")
    Bottle = "Bottle", _("Bottle")
    Tube = "Tube", _("Tube")
    Sachet = "Sachet", _("Sachet")
    Ampoule = "Ampoule", _("Ampoule")
    Vial = "Vial", _("Vial")
    Roll = "Roll", _("Roll")
    Dozen = "Dozen", _("Dozen")


class IndentItemSource(models.TextChoices):
    MANUAL = "MANUAL", "Manually added by the retailer"
    PREDICTION = "PREDICTION", "Auto-suggested by the prediction engine"
    PREDICTION_EDITED = "PREDICTION_EDITED", "Auto-suggested, then adjusted by the retailer"
    USER_ADDED = "USER_ADDED", "Manually added by the retailer"
    WHOLESALER_ADDED = "WHOLESALER_ADDED", "Added from a wholesaler's catalogue"
    IMPORTED = "IMPORTED", "Imported from an external source"
    PRODUCT_REQUEST = "PRODUCT_REQUEST", "Confirmed from a retailer product request"


class NarrationOptions(models.TextChoices):
    REGISTRATION = "REGISTRATION", _("REGISTRATION")
    SUBSCRIPTION = "SUBSCRIPTION", _("SUBSCRIPTION")
    CUSTOMER_TO_RETAILER = "CUSTOMER_TO_RETAILER", _("CUSTOMER_TO_RETAILER")
    RETAILER_TO_WHOLESALER = "RETAILER_TO_WHOLESALER", _("RETAILER_TO_WHOLESALER")
    WHOLESALER_TO_DISTRIBUTOR = "WHOLESALER_TO_DISTRIBUTOR", _("WHOLESALER_TO_DISTRIBUTOR")


class StatusOptions(models.TextChoices):
    DEFERRED = "DEFERRED", _("DEFERRED")
    SUCCESS = "SUCCESS", _("SUCCESS")
    FAILED = "FAILED", _("FAILED")
    PENDING = "PENDING", _("PENDING")


class DirectionOptions(models.TextChoices):
    ISSUE = "ISSUE", _("ISSUE")
    RECEIPT = "RECEIPT", _("RECEIPT")


STOCK_ADJUSTMENT_DIRECTION_OPTIONS = (
    ("DECREMENT", "DECREMENT"),
    ("INCREMENT", "INCREMENT"),
)

PRODUCT_MOVEMENT_OPTIONS = (
    ("ISSUE", "ISSUE"),
    ("RECEIPT", "RECEIPT"),
)


# ===========================================================================
# Retailer catalogue / reviews
# ===========================================================================

class RetailerCoupon(models.Model):
    code = models.CharField(max_length=50, unique=True)
    valid_from = models.DateTimeField()
    valid_to = models.DateTimeField()
    discount = models.IntegerField(
        validators=[MinValueValidator(0), MaxValueValidator(100)]
    )
    active = models.BooleanField()

    def __str__(self):
        return self.code


class RetailerVariations(EntityRelatedModel):
    product = models.ForeignKey(
        "products.Products",
        related_name="retailer_variation_product",
        on_delete=models.CASCADE,
    )
    description = models.TextField(blank=True, null=True)
    pack_quantity = models.IntegerField(null=True, blank=True, default=0)
    unit_quantity = models.IntegerField(null=True, blank=True, default=0)
    minimum_stock = models.IntegerField(null=True, blank=True, default=0)
    maximum_stock = models.IntegerField(null=True, blank=True, default=0)
    reorder_level = models.IntegerField(null=True, blank=True, default=0)
    lead_time = models.IntegerField(null=True, blank=True, default=0)
    safety_stock = models.IntegerField(null=True, blank=True, default=0)
    danger_stock = models.IntegerField(null=True, blank=True, default=0)
    running_total_receipts = models.IntegerField(null=True, blank=True, default=0)
    running_total_issues = models.IntegerField(null=True, blank=True, default=0)
    current_stock_balance = models.IntegerField(null=True, blank=True, default=0)
    economic_order_quantity = models.IntegerField(null=True, blank=True, default=0)
    rating = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    num_reviews = models.IntegerField(null=True, blank=True, default=0)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    def __str__(self):
        return f"{self.product.title}"


class RetailerReviews(EntityRelatedModel):
    variation = models.ForeignKey(RetailerVariations, on_delete=models.CASCADE)
    rating = models.IntegerField(null=True, blank=True, default=0)
    comment = models.TextField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        User, related_name="review_owner", on_delete=models.CASCADE
    )

    def __str__(self):
        return f"{self.variation_id} · {self.rating}/5"


# ===========================================================================
# Wholesaler invoices
# ===========================================================================

class WholesalerInvoices(EntityRelatedModel):
    source_entity = models.ForeignKey(
        Entities,
        related_name="wholesaler_invoice_source_entity",
        on_delete=models.CASCADE,
    )
    invoice_number = models.CharField(max_length=50, null=True, blank=True)
    total_amount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    outstanding_amount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    paid_amount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    delivered_by = models.ForeignKey(
        User,
        related_name="invoice_delivered_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    received_by = models.ForeignKey(
        User,
        related_name="invoice_received_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        User,
        related_name="invoice_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    class Meta:
        verbose_name_plural = "Wholesaler Invoices"

    def __str__(self):
        return self.invoice_number or f"Invoice {self.pk}"


class WholesalerInvoiceItems(EntityRelatedModel):
    wholesaler_invoice = models.ForeignKey(WholesalerInvoices, on_delete=models.CASCADE)
    product = models.ForeignKey("products.Products", on_delete=models.CASCADE)
    purchased_unit_quantity = models.IntegerField()
    bonus_unit_quantity = models.IntegerField()
    batch = models.CharField(max_length=50, null=True, blank=True)
    manufacture_date = models.DateField(default=None, null=True, blank=True)
    expiry_date = models.DateField(default=None, null=True, blank=True)
    pack_buying_price = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    pack_selling_price = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    percent_discount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        User, related_name="wholesaler_invoice_owner", on_delete=models.CASCADE
    )

    def __str__(self):
        return f"{self.product.title} × {self.purchased_unit_quantity}"


# ===========================================================================
# Retailer inventory
# ===========================================================================

class RetailerReceipts(EntityRelatedModel):
    """Retailer's own inventory lot."""

    draft_id = models.CharField(max_length=256, null=True, blank=True)
    product = models.ForeignKey("products.Products", on_delete=models.CASCADE)
    # Boutiques: the size / colour this line is (products.ProductVariant). Each variant is
    # its own stock line with its own price; blank for products without variants.
    variant = models.ForeignKey("products.ProductVariant", related_name="retailer_receipts",
                                on_delete=models.PROTECT, null=True, blank=True)
    # The business's SKU this line belongs to (products.StockKeepingUnit): every delivery of
    # the same product + size / colour is one SKU. Set on save (products/skus.py).
    sku = models.ForeignKey("products.StockKeepingUnit", related_name="retailer_lines", on_delete=models.PROTECT, null=True, blank=True)
    # Unified inventory (products/unify.py): the line holding a bar drink / kitchen supply /
    # salon product's stock — source BAR / KITCHEN / SALON + that item's id; blank for shop stock.
    source = models.CharField(max_length=10, null=True, blank=True, db_index=True)
    source_id = models.CharField(max_length=64, null=True, blank=True, db_index=True)
    received_from = models.ForeignKey(
        Entities,
        related_name="retailerVariationReceiptSupplier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    bar_code = models.CharField(max_length=256, default="", null=True, blank=True)

    retailer_order = models.ForeignKey(
        "wholesalers.RetailerOrders",
        related_name="retailer_receipts_from_order",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        help_text=(
            "The order this receipt came from. Null for direct/manual "
            "receipts (onboarding, opening stock, adjustments)."
        ),
    )
    retailer_order_item = models.ForeignKey(
        "wholesalers.RetailerOrderItems",
        related_name="retailer_receipts_from_order_item",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        help_text=(
            "The order line this receipt was created from. Null when "
            "the retailer created the receipt directly."
        ),
    )
    wholesaler_receipt = models.ForeignKey(
        "wholesalers.WholesalerReceipts",
        related_name="retailer_placements",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        help_text=(
            "The wholesaler's lot this stock came from. Set for both "
            "outright and placement receipts. Critical for placement "
            "because the wholesaler retains ownership until sale."
        ),
    )

    batch = models.CharField(max_length=50, null=True, blank=True)
    supplier_invoice = models.CharField(max_length=50, null=True, blank=True)
    manufacture_date = models.DateField(default=None, null=True, blank=True)
    expiry_date = models.DateField(default=None, null=True, blank=True)

    unit_buying_price = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        help_text=(
            "Goods-only price per unit. For in_placement=True this is "
            "the base price owed to the wholesaler on sale, not paid "
            "at receipt time. Shipping is tracked separately in "
            "allocated_shipping_per_unit."
        ),
    )
    unit_price_discount = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=0.00,
        help_text="Retail-side markdown off unit_selling_price.",
    )
    unit_selling_price = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00,
    )
    final_unit_selling_price = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=0.00,
        help_text="unit_selling_price − unit_price_discount.",
    )

    allocated_shipping_total = models.DecimalField(
        max_digits=12, decimal_places=2, default=0.00,
        help_text=(
            "This receipt's share of the parent order's shipping_amount, "
            "allocated by value across all receipts from that order."
        ),
    )
    allocated_shipping_per_unit = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00,
        help_text=(
            "allocated_shipping_total / received_unit_quantity. "
            "Added to unit_buying_price to obtain landed cost."
        ),
    )

    units_per_pack = models.IntegerField(default=1)
    unit_of_receipt = models.CharField(
        verbose_name=_("Unit of Receipt"),
        choices=UnitsOfReceipt.choices,
        default="Piece",
        max_length=20,
    )

    received_unit_quantity = models.IntegerField()
    current_unit_quantity = models.IntegerField()
    reserved_unit_quantity = models.IntegerField(
        default=0,
        help_text=(
            "Units committed to unpaid/undelivered customer orders. "
            "Reduced when the order is delivered or cancelled."
        ),
    )

    placement_sold_quantity = models.IntegerField(
        default=0,
        help_text="Cumulative units sold through delivered customer orders.",
    )
    placement_owed_total = models.DecimalField(
        max_digits=14, decimal_places=2, default=0.00,
        help_text="Total owed to the wholesaler for delivered placement units.",
    )
    placement_margin_total = models.DecimalField(
        max_digits=14, decimal_places=2, default=0.00,
        help_text="Total margin retained on delivered placement units.",
    )

    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true",
    )
    in_placement = models.BooleanField(default=False)
    created = models.DateTimeField(default=timezone.now)
    updated = models.DateTimeField(auto_now=True)
    # Who entered the lot: a staff member (employee), or — while a new shop is
    # onboarded — one of its agent's onboarders (authentication.AgentOnboarders,
    # create-only, during the dates the agent set). Exactly one is set.
    employee = models.ForeignKey(
        Employees,
        related_name="employee_creating_receipt",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    onboarder = models.ForeignKey(
        "authentication.AgentOnboarders",
        related_name="retailer_receipts",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        User,
        related_name="retailerVariationReceiptOwner",
        on_delete=models.CASCADE,
    )

    # ---- sold in parts (products/units.py): content left in the opened unit
    # (ml / g / pieces) and the price of one part.
    open_content = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    part_selling_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    class Meta:
        verbose_name_plural = "Retailer Inventory"

    def __str__(self):
        return self.product.title

    def title(self):
        return self.product.title

    def clean(self):
        super().clean()
        if (
            self.retailer_order_id
            and self.retailer_order_item_id
            and self.retailer_order_item.retailer_order_id
            != self.retailer_order_id
        ):
            raise ValidationError(
                "retailer_order and retailer_order_item must belong "
                "to the same order."
            )

    def save(self, *args, **kwargs):
        # Sizes / colours: inherit the supplier line's variant (received from an order).
        if not self.variant_id:
            src = self.wholesaler_receipt if self.wholesaler_receipt_id else None
            if src is None and self.retailer_order_item_id:
                src = getattr(self.retailer_order_item, "wholesaler_receipt", None)
            if src is not None and getattr(src, "variant_id", None):
                self.variant_id = src.variant_id
        if self.variant_id and (self.variant.bar_code or self.variant.sku):
            # Each size / colour scans to its own line.
            self.bar_code = self.variant.bar_code or self.variant.sku
        elif self.product and self.product.bar_code:
            self.bar_code = self.product.bar_code

        if self.unit_selling_price is not None:
            self.final_unit_selling_price = _q(
                (self.unit_selling_price or 0)
                - (self.unit_price_discount or 0)
            )

        # The business's SKU for this line (after the size / colour is known).
        from products.skus import link as link_sku

        link_sku(self, "RETAILER")
        super().save(*args, **kwargs)

    @property
    def landed_unit_buying_price(self) -> Decimal:
        return _q(
            (self.unit_buying_price or 0)
            + (self.allocated_shipping_per_unit or 0)
        )

    @property
    def available_unit_quantity(self) -> int:
        return max(
            0,
            (self.current_unit_quantity or 0)
            - (self.reserved_unit_quantity or 0),
        )

    @property
    def is_consignment_open(self) -> bool:
        return (
            self.in_placement
            and self.is_active == "true"
            and (self.current_unit_quantity or 0) > 0
        )

    def recalculate_placement(self, save=True):
        if not self.in_placement:
            self.placement_sold_quantity = 0
            self.placement_owed_total = Decimal("0.00")
            self.placement_margin_total = Decimal("0.00")
            if save:
                super().save(update_fields=[
                    "placement_sold_quantity",
                    "placement_owed_total",
                    "placement_margin_total",
                ])
            return

        agg = (
            CustomerOrderItems.objects
            .filter(
                retailer_receipt=self,
                is_placement=True,
                customer_order__is_delivered="true",
            )
            .aggregate(
                qty=Sum("total_quantity"),
                owed=Sum("wholesaler_total"),
                margin=Sum("retailer_margin_total"),
            )
        )

        self.placement_sold_quantity = int(agg["qty"] or 0)
        self.placement_owed_total = _q(agg["owed"] or 0)
        self.placement_margin_total = _q(agg["margin"] or 0)

        if save:
            super().save(update_fields=[
                "placement_sold_quantity",
                "placement_owed_total",
                "placement_margin_total",
                "updated",
            ])


class RetailQuantityDiscounts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Retailer Quantity Discounts"

    title = models.CharField(max_length=100)
    retailer_receipt = models.ForeignKey(
        RetailerReceipts,
        related_name="quantity_discount_product",  # fixed typo
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    limit_quantity = models.IntegerField()
    awarded_quantity = models.IntegerField()
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    start_date = models.DateField(default=None, null=True, blank=True)
    end_date = models.DateField(default=None, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users,
        related_name="quantity_discount_owner",
        on_delete=models.CASCADE,
    )

    def __str__(self):
        return self.title


# ===========================================================================
# Indents
# ===========================================================================

class RetailerIndent(EntityRelatedModel):
    """A replenishment plan for a retailer."""

    class Meta:
        verbose_name_plural = "Retailer Indents"
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(
                fields=["entity"],
                condition=Q(is_open="true"),
                name="unique_open_indent_per_entity",
            ),
        ]

    is_open = models.CharField(max_length=10, default="true")
    indent_number = models.CharField(
        max_length=32, unique=True, null=True, blank=True,
    )
    lead_time = models.IntegerField(default=0)
    order_days = models.IntegerField(default=30)

    campaign = models.ForeignKey(
        "wholesalers.WholesalerCampaign",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="indents",
        help_text="Campaign this indent was seeded from, if any.",
    )

    budget_amount = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True,
    )
    budget_enforced = models.CharField(max_length=10, default="true")
    pricing_percentage = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=30.00,
        help_text=(
            "Markup % applied to the supplier's post-discount unit "
            "price when neither the item nor the receipt provides a "
            "recommended retail price."
        ),
    )

    average_lead_time_days = models.DecimalField(
        max_digits=6, decimal_places=2, default=0.00,
    )
    average_variance_days = models.DecimalField(
        max_digits=6, decimal_places=2, default=0.00,
    )
    min_lead_time_days = models.IntegerField(default=0)
    max_lead_time_days = models.IntegerField(default=0)
    lead_time_updated_at = models.DateTimeField(null=True, blank=True)

    total_cost = models.DecimalField(
        max_digits=14, decimal_places=2, default=0.00,
    )
    total_revenue = models.DecimalField(
        max_digits=14, decimal_places=2, default=0.00,
    )
    total_profit = models.DecimalField(
        max_digits=14, decimal_places=2, default=0.00,
    )
    included_item_count = models.IntegerField(default=0)
    excluded_item_count = models.IntegerField(default=0)
    over_budget = models.BooleanField(default=False)

    config_snapshot = models.JSONField(null=True, blank=True)

    owner = models.ForeignKey(
        Users,
        related_name="retailer_indent_owner",
        on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.indent_number or '(unsaved)'} · {self.entity.title}"

    # How many times save() picks the next number when another request took
    # the one it generated (two indents created at the same moment).
    INDENT_NUMBER_RETRIES = 5

    def save(self, *args, **kwargs):
        auto_number = not self.indent_number
        attempts = self.INDENT_NUMBER_RETRIES if auto_number else 1

        for attempt in range(attempts):
            if auto_number:
                self.indent_number = self._generate_indent_number()
            try:
                # Savepoint per attempt, so a unique-number clash can be retried
                # without breaking an outer transaction.
                with transaction.atomic():
                    if self.is_open == "true" and self.entity_id:
                        (
                            RetailerIndent.objects
                            .filter(entity_id=self.entity_id, is_open="true")
                            .exclude(pk=self.pk)
                            .update(is_open="false")
                        )
                    super().save(*args, **kwargs)
                return
            except IntegrityError as exc:
                clash = "indent_number" in str(exc)
                if not (auto_number and clash) or attempt == attempts - 1:
                    raise
                # Someone else took that number: generate the next one and retry.
                self.indent_number = None

    def _indent_number_prefix(self):
        # Entities carry a unique `entity_code` (there is no `code` field, which
        # is why every business used to fall back to "TRA" and collide).
        code = getattr(self.entity, "entity_code", None) or "TRA"
        return "".join(ch for ch in str(code) if ch.isalnum())[:7].upper() or "TRA"

    def _generate_indent_number(self):
        if not self.entity_id:
            return None

        prefix = self._indent_number_prefix()

        # indent_number is unique across ALL businesses, so the next number must
        # come from every indent using this prefix — not just this entity's.
        # The regex keeps e.g. prefix "TR" from matching "TRA0000000007".
        last = (
            RetailerIndent.objects
            .filter(indent_number__regex=rf"^{prefix}[0-9]{{10}}$")
            .order_by("-indent_number")
            .values_list("indent_number", flat=True)
            .first()
        )

        seq = 1
        if last:
            try:
                seq = int(last[len(prefix):]) + 1
            except (ValueError, TypeError):
                seq = 1

        return f"{prefix}{seq:010d}"

    def recalculate(self, save=True):
        items = self.indent_for_item.all()

        total_cost = Decimal("0.00")
        total_revenue = Decimal("0.00")
        total_profit = Decimal("0.00")
        included_count = 0

        for it in items:
            est = it.profit_estimate or {}

            cost = est.get("total_cost")
            if cost is None:
                unit = (
                    getattr(it, "final_unit_price", None)
                    or getattr(it, "cost_per_unit", None)
                    or 0
                )
                try:
                    unit_f = float(unit)
                except (TypeError, ValueError):
                    unit_f = 0.0

                qty = int(it.required_quantity or 0)
                if unit_f <= 0 or qty <= 0:
                    continue
                cost = unit_f * qty

            revenue = est.get("total_revenue")
            if revenue is None:
                sell = (
                    getattr(it, "sell_per_unit", None)
                    or getattr(it, "final_unit_price", None)
                    or cost
                )
                try:
                    sell_f = float(sell)
                except (TypeError, ValueError):
                    sell_f = float(cost)
                revenue = sell_f * int(it.required_quantity or 0)

            profit = est.get("total_profit")
            if profit is None:
                profit = float(revenue) - float(cost)

            total_cost += Decimal(str(cost))
            total_revenue += Decimal(str(revenue))
            total_profit += Decimal(str(profit))
            included_count += 1

        self.total_cost = _q(total_cost)
        self.total_revenue = _q(total_revenue)
        self.total_profit = _q(total_profit)
        self.included_item_count = included_count
        self.excluded_item_count = self.excluded_item_count or 0

        budget = self.budget_amount
        if budget is not None:
            self.over_budget = (self.total_cost > Decimal(str(budget)))
        else:
            self.over_budget = False

        if save:
            super().save(update_fields=[
                "total_cost",
                "total_revenue",
                "total_profit",
                "included_item_count",
                "excluded_item_count",
                "over_budget",
                "updated",
            ])


class RetailerIndentItem(EntityRelatedModel):
    """One line on a retailer indent."""

    class Meta:
        verbose_name_plural = "Retailer Indent Items"
        constraints = [
            models.UniqueConstraint(
                fields=("wholesale_receipt", "retailer_indent", "entity"),
                name="uniq_retailer_indent_item_receipt_indent_entity",
            ),
            models.UniqueConstraint(
                fields=["product_request_offer"],
                condition=Q(product_request_offer__isnull=False),
                name="uniq_indent_item_per_offer",
            ),
        ]

    source = models.CharField(
        max_length=20,
        choices=IndentItemSource.choices,
        default=IndentItemSource.PREDICTION,
    )

    retailer_indent = models.ForeignKey(
        RetailerIndent,
        on_delete=models.CASCADE,
        related_name="indent_for_item",
        null=True,
        blank=True,
    )
    product_request = models.ForeignKey(
        "RetailerProductRequest",
        on_delete=models.CASCADE,
        related_name="indent_item_source_product_request",
        null=True,
        blank=True,
    )
    product_request_offer = models.ForeignKey(
        "RetailerProductRequestOffer",
        on_delete=models.CASCADE,
        related_name="indent_item_source_product_request_offer",
        null=True,
        blank=True,
    )
    wholesale_receipt = models.ForeignKey(
        WholesalerReceipts,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    wholesaler_price_discount = models.ForeignKey(
        WholesalerPriceDiscounts,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="indent_items_priced_against",
    )
    wholesaler_quantity_discount = models.ForeignKey(
        WholesalerQuantityDiscounts,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="indent_items_priced_against",
    )
    campaign_item = models.ForeignKey(
        "wholesalers.WholesalerCampaignItem",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="indent_items",
        help_text="Set when this line was created by accepting a campaign.",
    )

    required_quantity = models.IntegerField(default=0)
    total_quantity = models.IntegerField(default=0)

    bonus_quantity_earned = models.IntegerField(default=0)
    bonus_blocks_earned = models.IntegerField(default=0)
    bonus_rule_buy_quantity = models.IntegerField(null=True, blank=True)
    bonus_rule_free_quantity = models.IntegerField(null=True, blank=True)

    supplier_unit_selling_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
    )
    final_supplier_unit_selling_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
        help_text=(
            "Post-price-discount unit price. What the retailer pays "
            "per paid unit. Markup is applied to this."
        ),
    )
    recommended_retail_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
    )
    markup_percentage_used = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
    )

    profit_estimate = models.JSONField(null=True, blank=True)

    lead_time_days = models.IntegerField(default=0)
    lead_time_variance_days = models.IntegerField(default=0)
    lead_time_source = models.CharField(max_length=32, default="default")

    manufacture_date = models.DateField(null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users,
        related_name="retailer_indent_item_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    def __str__(self):
        title = self.wholesale_receipt_title or "(no product)"
        return f"{title} × {self.required_quantity}"

    def save(self, *args, **kwargs):
        if kwargs.pop("recalculate", True):
            self.recalculate()
        super().save(*args, **kwargs)

    def _retailer_markup_percentage(self, override: Decimal = None) -> Decimal:
        if override is not None:
            return Decimal(str(override))
        parent = self.retailer_indent
        if parent is not None and parent.pricing_percentage is not None:
            return Decimal(str(parent.pricing_percentage))
        return Decimal("30.00")

    def _resolve_list_price(self) -> Decimal:
        if self.supplier_unit_selling_price is not None:
            return _q(self.supplier_unit_selling_price)
        receipt = self.wholesale_receipt
        if receipt is None:
            return Decimal("0.00")
        return _q(getattr(receipt, "unit_selling_price", 0) or 0)

    def _resolve_final_price(self, list_price: Decimal) -> Decimal:
        pd = self.wholesaler_price_discount
        if pd is not None and pd.offer_price is not None:
            return _q(pd.offer_price)
        return list_price

    def _resolve_recommended_rrp(self):
        if self.recommended_retail_price is not None:
            return _q(self.recommended_retail_price)
        receipt = self.wholesale_receipt
        if receipt is None:
            return None
        raw = getattr(receipt, "recommended_retail_price", None)
        return _q(raw) if raw is not None else None

    def _compute_bonus(self, qty: int):
        qd = self.wholesaler_quantity_discount
        if (
            qd is None
            or (qd.limit_quantity or 0) <= 0
            or (qd.awarded_quantity or 0) <= 0
            or qty <= 0
        ):
            return 0, 0, None, None

        buy_qty = int(qd.limit_quantity)
        free_qty = int(qd.awarded_quantity)
        blocks = qty // buy_qty
        return blocks * free_qty, blocks, buy_qty, free_qty

    def _unclaimable_vat(self, unit_price) -> Decimal:
        """VAT per unit the retailer pays and can't claim back (core/tax.py); 0 when unknown."""
        from core.tax import unclaimable_vat

        receipt = getattr(self, "wholesale_receipt", None)
        product = getattr(receipt, "product", None) if receipt is not None else None
        seller = getattr(receipt, "entity", None) if receipt is not None else None
        buyer = getattr(self, "entity", None)
        if product is None or seller is None or buyer is None:
            return Decimal("0.00")
        try:
            return unclaimable_vat(unit_price, product, seller, buyer)
        except Exception:  # noqa: BLE001 - pricing must never fail on tax lookups
            return Decimal("0.00")

    def recalculate(self, markup_override: Decimal = None):
        qty = int(self.required_quantity or 0)

        list_price = self._resolve_list_price()
        final_price = self._resolve_final_price(list_price)
        self.final_supplier_unit_selling_price = final_price

        bonus_qty, blocks, buy_qty, free_qty = self._compute_bonus(qty)
        self.bonus_quantity_earned = bonus_qty
        self.bonus_blocks_earned = blocks
        self.bonus_rule_buy_quantity = buy_qty
        self.bonus_rule_free_quantity = free_qty
        self.total_quantity = qty + bonus_qty

        markup_pct = self._retailer_markup_percentage(markup_override)
        self.markup_percentage_used = markup_pct

        # A retailer that is not VAT-registered can't claim back the VAT the wholesaler charges:
        # it is part of its cost, so markup and profit are worked out on the price with VAT.
        vat_unit = self._unclaimable_vat(final_price)
        landed = _q(final_price + vat_unit)

        rrp = self._resolve_recommended_rrp()
        if rrp is not None:
            sell_per_unit = rrp
            pricing_source = "rrp"
        else:
            sell_per_unit = _q(
                landed * (Decimal("1") + markup_pct / Decimal("100"))
            )
            pricing_source = "markup"

        total_cost = _q(landed * qty)
        total_revenue = _q(sell_per_unit * self.total_quantity)
        total_profit = _q(total_revenue - total_cost)

        effective_cost = (
            _q(total_cost / self.total_quantity)
            if self.total_quantity else _q(landed)
        )
        profit_per_unit = _q(sell_per_unit - landed)
        margin_percent = (
            _q((total_profit / total_revenue) * Decimal("100"))
            if total_revenue else Decimal("0.00")
        )

        self.profit_estimate = {
            "list_unit_price": str(list_price),
            "cost_per_unit": str(final_price),
            "unclaimable_vat_per_unit": str(vat_unit),
            "landed_cost_per_unit": str(landed),
            "effective_cost_per_unit": str(effective_cost),
            "sell_per_unit": str(sell_per_unit),
            "profit_per_unit": str(profit_per_unit),
            "total_revenue": str(total_revenue),
            "total_cost": str(total_cost),
            "total_profit": str(total_profit),
            "margin_percent": str(margin_percent),
            "markup_percentage": str(markup_pct),
            "pricing_source": pricing_source,
        }

        receipt = self.wholesale_receipt
        if receipt is not None:
            self.lead_time_days = int(getattr(receipt, "lead_time_days", 0) or 0)
            self.lead_time_variance_days = int(
                getattr(receipt, "lead_time_variance_days", 0) or 0
            )
            self.lead_time_source = getattr(
                receipt, "lead_time_source", "receipt",
            )
            self.manufacture_date = getattr(receipt, "manufacture_date", None)
            self.expiry_date = getattr(receipt, "expiry_date", None)
        else:
            self.lead_time_days = 0
            self.lead_time_variance_days = 0
            self.lead_time_source = "default"

    @property
    def final_unit_price(self):
        return (self.profit_estimate or {}).get("cost_per_unit")

    @property
    def item_net_total_amount(self):
        return (self.profit_estimate or {}).get("total_cost")

    @property
    def item_gross_total_amount(self):
        receipt = self.wholesale_receipt
        if receipt is None:
            return None
        list_price = getattr(receipt, "unit_selling_price", None)
        if list_price is None or self.required_quantity is None:
            return None
        return Decimal(str(list_price)) * Decimal(str(self.required_quantity))

    @property
    def wholesale_receipt_title(self):
        if self.wholesale_receipt and self.wholesale_receipt.product:
            return self.wholesale_receipt.product.product_name()
        return ""

    @property
    def wholesaler_title(self):
        # The receipt's owner is the wholesaler (received_from is its distributor).
        r = self.wholesale_receipt
        if r and r.entity:
            return r.entity.title
        return ""

    @property
    def wholesaler(self):
        r = self.wholesale_receipt
        if r and r.entity_id:
            return str(r.entity_id)
        return None

    @property
    def wholesaler_price_discount_title(self):
        return self.wholesaler_price_discount.title if self.wholesaler_price_discount else ""

    @property
    def wholesaler_quantity_discount_title(self):
        return self.wholesaler_quantity_discount.title if self.wholesaler_quantity_discount else ""

    @property
    def source_label(self):
        return self.get_source_display()

    @property
    def cost_per_unit(self):
        return (self.profit_estimate or {}).get("cost_per_unit")

    @property
    def sell_per_unit(self):
        return (self.profit_estimate or {}).get("sell_per_unit")

    @property
    def profit_per_unit(self):
        return (self.profit_estimate or {}).get("profit_per_unit")

    @property
    def total_profit(self):
        return (self.profit_estimate or {}).get("total_profit")

    @property
    def total_revenue(self):
        return (self.profit_estimate or {}).get("total_revenue")

    @property
    def margin_percent(self):
        return (self.profit_estimate or {}).get("margin_percent")

    @property
    def pricing_source(self):
        return (self.profit_estimate or {}).get("pricing_source")


# ===========================================================================
# Out of stock / estimates / shipping rates
# ===========================================================================

class OutOfStock(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Out Of Stock Items"

    draft_id = models.CharField(max_length=256, null=True, blank=True)
    product = models.ForeignKey("products.Products", on_delete=models.CASCADE)
    unit_of_receipt = models.CharField(
        verbose_name=_("Unit of Receipt"),
        choices=UnitsOfReceipt.choices,
        default="Piece",
        max_length=20,
    )
    customer = models.ForeignKey(
        Users,
        on_delete=models.CASCADE,
        related_name="requisitioning_customer",
        null=True,
        blank=True,
    )
    retailer_indent = models.ForeignKey(
        RetailerIndent,
        on_delete=models.CASCADE,
        related_name="requisitioning_indent",
        null=True,
        blank=True,
    )
    customer_name = EncryptedNameField(max_length=100, null=True, blank=True)
    customer_name_tokens = models.TextField(blank=True, default="", editable=False)
    customer_phone = EncryptedPhoneField(max_length=100, null=True, blank=True)
    customer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    required_quantity = models.IntegerField()
    is_special_order = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    is_ordered = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users,
        related_name="os_added_by",
        on_delete=models.CASCADE,
    )

    def __str__(self):
        return f"{self.product.title} × {self.required_quantity}"


class OrderEstimate(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Order Estimates"

    product = models.ForeignKey(
        "products.Products",
        related_name="order_estimate_product",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    retailer_indent = models.ForeignKey(
        RetailerIndent,
        related_name="order_estimate_retailer_indent",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    required_estimate = models.IntegerField(default=0)
    sold_quantity = models.IntegerField(default=0)
    current_quantity = models.IntegerField(default=0)
    average_sold_daily = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00
    )
    owner = models.ForeignKey(
        Users,
        related_name="estimate_added_by",
        on_delete=models.CASCADE,
    )
    is_ordered = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.product_id} · est. {self.required_estimate}"


class RetailersShippingRates(EntityRelatedModel):
    distance_in_km_from = models.FloatField()
    distance_in_km_to = models.FloatField()
    county = models.ForeignKey(
        Counties, on_delete=models.CASCADE, null=True, blank=True
    )
    constituency = models.ForeignKey(
        Constituencies, on_delete=models.CASCADE, null=True, blank=True
    )
    courier = models.ForeignKey(
        Entities,
        related_name="courier_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    collection_point = models.CharField(max_length=100, null=True, blank=True)
    shipping_cost = models.DecimalField(max_digits=7, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="retail_shipping_cost_creator",
        on_delete=models.CASCADE,
    )

    class Meta:
        unique_together = ("entity", "distance_in_km_from", "distance_in_km_to")

    def __str__(self):
        return f"{self.distance_in_km_from}-{self.distance_in_km_to} km · {self.shipping_cost}"


# ===========================================================================
# Prescriptions (must precede CustomerOrders)
# ===========================================================================

class PrescriptionImages(EntityRelatedModel):
    """Prescription image."""

    entity = models.ForeignKey(
        "authentication.Entities",
        related_name="retailers_prescriptionimages_set",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        db_index=True,
    )

    prescription = models.ForeignKey(
        "Prescriptions",
        related_name="prescription_images",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    image = models.ImageField(upload_to=prescription_image_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/retailers/prescriptions",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Retail Prescription Images"

    def save(self, *args, **kwargs):
        if self._state.adding and self.image and self.image.size > 0.1 * 1024 * 1024:
            self.image = compress_image(self.image)
        super().save(*args, **kwargs)

    def __str__(self):
        if self.prescription and self.prescription.patient_name:
            return self.prescription.patient_name
        return f"Prescription image {self.pk}"


class Prescriptions(EntityRelatedModel):
    """Retail prescription header."""

    PRESCRIPTION_STATUS_CHOICES = (
        ("CANCELLED", "CANCELLED"),
        ("CLOSED", "CLOSED"),
        ("DIGITIZED", "DIGITIZED"),
        ("DISPENSED", "DISPENSED"),
        ("QUEUING", "QUEUING"),
    )
    PRESCRIPTION_NATURE_CHOICES = (
        ("ACUTE", "ACUTE"),
        ("REPEAT", "REPEAT"),
    )
    GENDER_CHOICES = (
        ("FEMALE", "FEMALE"),
        ("MALE", "MALE"),
        ("OTHER", "OTHER"),
    )
    RELATIONSHIP_CHOICES = (
        ("CHILD", "CHILD"),
        ("SELF", "SELF"),
        ("SIBLING", "SIBLING"),
        ("SPOUSE", "SPOUSE"),
        ("PARENT", "PARENT"),
        ("OTHER", "OTHER"),
    )

    AI_STATUS_CHOICES = (
        ("PENDING", "PENDING"),
        ("PROCESSING", "PROCESSING"),
        ("COMPLETED", "COMPLETED"),
        ("FAILED", "FAILED"),
    )

    created_by = models.ForeignKey(
        Users,
        related_name="prescription_created_by",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        User,
        related_name="prescriptions_owned",
        on_delete=models.CASCADE,
    )
    interpreted_by = models.ForeignKey(
        Employees,
        related_name="prescription_interpreted_by",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    is_closed = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_dispensed = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    patient_gender = models.CharField(max_length=120, choices=GENDER_CHOICES)
    relationship = models.CharField(max_length=120, choices=RELATIONSHIP_CHOICES)
    patient_name = EncryptedNameField(max_length=256)
    patient_name_tokens = models.TextField(blank=True, default="", editable=False)
    patient_date_of_birth = models.DateField()
    comment = models.CharField(max_length=256, null=True, blank=True, default="")
    status = models.CharField(
        max_length=120, choices=PRESCRIPTION_STATUS_CHOICES, default="QUEUING"
    )
    nature = models.CharField(max_length=120, choices=PRESCRIPTION_NATURE_CHOICES)
    origin_point = geomodel.PointField(null=True, blank=True, srid=4326)
    destination_point = geomodel.PointField(null=True, blank=True, srid=4326)
    patient = models.ForeignKey(
        Dependants,
        related_name="prescriptions",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    # Uploading with a pharmacy is optional: without one, the system / an admin
    # digitizes it and its owner then sends it to one pharmacy.
    entity = models.ForeignKey(
        "authentication.Entities",
        related_name="retailers_prescriptions_set",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        db_index=True,
    )
    # Set when digitizing is marked done (status -> DIGITIZED).
    digitized_at = models.DateTimeField(null=True, blank=True)
    digitized_by = models.ForeignKey(
        User,
        related_name="prescriptions_digitized",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    # The pharmacy whose staff digitized it; empty when an admin / the system did.
    digitized_by_entity = models.ForeignKey(
        "authentication.Entities",
        related_name="prescriptions_digitized_by_entity",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    ai_extraction_status = models.CharField(
        max_length=20,
        choices=AI_STATUS_CHOICES,
        default="PENDING",
        db_index=True,
        help_text="Tracks the status of the DeepRead AI extraction.",
    )
    ai_extraction_error = models.TextField(
        null=True, blank=True,
        help_text="Last error message from the extraction pipeline, if any.",
    )
    ai_extracted_at = models.DateTimeField(
        null=True, blank=True,
        help_text="Timestamp the extraction last completed (success or failure).",
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Retail Prescriptions"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.patient_name} created on {self.created}"


class PrescriptionItems(EntityRelatedModel):
    """Retail prescription item (a medicine on the prescription)."""

    entity = models.ForeignKey(
        "authentication.Entities",
        related_name="retailers_prescriptionitems_set",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        db_index=True,
    )
    # False: the full prescribed quantity must be bought at once, from one pharmacy.
    allow_partial_purchase = models.BooleanField(default=False)

    prescription = models.ForeignKey(
        Prescriptions,
        related_name="prescription_items",
        on_delete=models.CASCADE,
    )
    preparation = models.ForeignKey(
        Preparation,
        related_name="prescription_items",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    product = models.ForeignKey(
        "products.Products",
        related_name="prescription_items",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    prescribed_by = models.ForeignKey(
        Employees,
        related_name="prescription_items_prescribed",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )

    route = models.ForeignKey(
        Routes,
        related_name="prescription_items",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    frequency = models.ForeignKey(
        Frequency,
        related_name="prescription_items",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    dose = models.CharField(max_length=128, null=True, blank=True)
    days = models.PositiveIntegerField(null=True, blank=True)
    is_divisible = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    interpreted_by = models.ForeignKey(
        Employees,
        related_name="prescription_items_interpreted",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    required_unit_quantity = models.IntegerField(default=0)
    issued_unit_quantity = models.IntegerField(default=0)
    balance_unit_quantity = models.IntegerField(default=0)
    current_order_unit_quantity = models.IntegerField(default=0)
    instruction = models.CharField(max_length=256, null=True, blank=True)
    created_by = models.ForeignKey(
        Employees,
        related_name="prescription_items_created",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    retailer_receipt = models.ForeignKey(
        RetailerReceipts,
        related_name="prescription_items",
        on_delete=models.SET_NULL,   # preserve history when receipt is deleted
        null=True,
        blank=True,
    )
    unit_of_issue = models.CharField(
        verbose_name=_("Unit of Issue"),
        choices=UnitOfIssue.choices,
        default="Piece",
        max_length=20,
    )

    is_verified = models.CharField(
        max_length=50,
        choices=TRUE_FALSE_OPTIONS,
        default="false",
        db_index=True,
        help_text="Set to true when a human has verified the AI-extracted data.",
    )
    verified_by = models.ForeignKey(
        Employees,
        related_name="prescription_items_verified",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    verified_at = models.DateTimeField(
        null=True, blank=True,
        help_text="Timestamp of when the item was verified.",
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Retail Prescription Items"
        ordering = ["created"]

    def __str__(self):
        return f"{self.pk}"

    def save(self, *args, **kwargs):
        self.balance_unit_quantity = max(
            0,
            (self.required_unit_quantity or 0)
            - (self.issued_unit_quantity or 0),
        )
        if self.is_verified == "true" and self.verified_at is None:
            self.verified_at = timezone.now()
        super().save(*args, **kwargs)


class PrescriptionItemAdministrations(EntityRelatedModel):
    prescription_item = models.ForeignKey(
        PrescriptionItems,
        related_name="administrations",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    administration_date = models.DateField()
    administration_time = models.TimeField()
    is_administered = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    comment = models.CharField(max_length=120, null=True, blank=True)
    # When the patient confirmed taking this dose.
    administered_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Retail Prescription Item Administrations"
        ordering = ["administration_date", "administration_time"]
        constraints = [
            models.UniqueConstraint(
                fields=["prescription_item", "administration_date", "administration_time"],
                name="uniq_administration_slot",
            ),
        ]


# =====================================================================
# GLOBAL PRICING ENGINE
# =====================================================================
class ShippingConfiguration(models.Model):
    """
    Global pricing engine for dynamic distance-based shipping.
    You only need ONE row in this table.
    """

    base_dispatch_fee = models.DecimalField(
        max_digits=7, decimal_places=2, default=100.00,
        help_text="Flat fee to dispatch the package."
    )

    local_rate_per_km = models.DecimalField(
        max_digits=5, decimal_places=2, default=40.00,
        help_text="Rate per km for intra-town delivery (Boda Boda)."
    )

    intercounty_rate_per_km = models.DecimalField(
        max_digits=5, decimal_places=2, default=10.00,
        help_text="Rate per km for long-distance delivery to a Post Office."
    )

    surcharge_per_kg = models.DecimalField(
        max_digits=5, decimal_places=2, default=20.00,
        help_text="Additional fee per kg for bulky items."
    )

    value_insurance_percentage = models.DecimalField(
        max_digits=5, decimal_places=2, default=0.00,
        help_text="Percentage of the order value charged for insurance/security (e.g., 2.00 for 2%)."
    )

    max_value_insurance_fee = models.DecimalField(
        max_digits=7, decimal_places=2, default=500.00,
        help_text="Maximum cap for the value insurance fee (e.g., never charge more than KES 500 for this)."
    )

    is_active = models.BooleanField(default=True)

    class Meta:
        verbose_name = "Shipping Configuration"
        verbose_name_plural = "Shipping Configuration"

    def __str__(self):
        return f"Global Shipping Config (Active: {self.is_active})"


# =====================================================================
# CUSTOMER ORDERS
# =====================================================================
class CustomerOrders(EntityRelatedModel):
    """End-customer order. Terminal document in the chain."""

    # Stock leaves once per order (products/units.py helpers); set when it did.
    stock_deducted_at = models.DateTimeField(null=True, blank=True)

    class OrderOriginOptions(models.TextChoices):
        CUSTOMER = "CUSTOMER", _("CUSTOMER")
        STAFF = "STAFF", _("STAFF")

    class OrderTypeOptions(models.TextChoices):
        NORMAL = "NORMAL", _("NORMAL")
        PRESCRIPTION = "PRESCRIPTION", _("PRESCRIPTION")

    class OrderChannelOptions(models.TextChoices):
        WEB = "WEB", _("WEB")
        ANDROID = "ANDROID", _("ANDROID")
        IOS = "IOS", _("IOS")
        WINDOWS = "WINDOWS", _("WINDOWS")

    class DeliveryMethodOptions(models.TextChoices):
        COURIER = "COURIER", _("COURIER")
        DELIVERY = "DELIVERY", _("DELIVERY")
        PICKUP = "PICKUP", _("PICKUP")

    class OrderStatusOptions(models.TextChoices):
        ASSIGNED = "ASSIGNED", _("ASSIGNED")
        CANCELLED = "CANCELLED", _("CANCELLED")
        COMPLETED = "COMPLETED", _("COMPLETED")
        DISPATCHED = "DISPATCHED", _("DISPATCHED")
        DELIVERED = "DELIVERED", _("DELIVERED")
        PICKED = "PICKED", _("PICKED")  # legacy; use PACKED / READY / COLLECTED
        PROCESSING = "PROCESSING", _("PROCESSING")
        PACKED = "PACKED", _("PACKED")
        READY = "READY", _("READY")
        COLLECTED = "COLLECTED", _("COLLECTED")
        RECEIVED = "RECEIVED", _("RECEIVED")

    entity = models.ForeignKey(Entities, on_delete=models.CASCADE)
    order_number = models.ForeignKey(
        DocumentNumbers,
        related_name="customer_order_number",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    payment_account_number = models.CharField(max_length=50, null=True, blank=True)
    reference_number = models.CharField(max_length=100, null=True, blank=True)
    prescription = models.ForeignKey("Prescriptions", null=True, blank=True, on_delete=models.SET_NULL)
    # On a prescription purchase order: the pharmacy's open quotation it was
    # bought from. (The purchase's own quotation is `prescription_quotation`.)
    source_quotation = models.ForeignKey(
        "PrescriptionQuotations",
        related_name="purchases",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    # Set once the paid medicines were added to the patient's dosing schedule.
    supply_recorded_at = models.DateTimeField(null=True, blank=True)
    order_type = models.CharField(max_length=100, null=True, blank=True, default="NORMAL", choices=OrderTypeOptions.choices)
    draft_id = models.CharField(max_length=256, null=True, blank=True)
    city_name = models.CharField(max_length=256, null=True, blank=True)
    recipient_name = EncryptedNameField(max_length=256, null=True, blank=True)
    recipient_name_tokens = models.TextField(blank=True, default="", editable=False)
    recipient_phone = EncryptedPhoneField(max_length=256, null=True, blank=True)
    recipient_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    order_origin = models.CharField(verbose_name=_("Order Origin"), choices=OrderOriginOptions.choices, max_length=20)
    status = models.CharField(verbose_name=_("Order Status"), choices=OrderStatusOptions.choices, max_length=20, default=OrderStatusOptions.PROCESSING)
    order_channel = models.CharField(verbose_name=_("Order Source"), choices=OrderChannelOptions.choices, default="WEB", max_length=20)

    origin_point = geomodel.PointField(null=True, blank=True, srid=4326)
    destination_point = geomodel.PointField(null=True, blank=True, srid=4326)

    delivery_method = models.CharField(
        verbose_name=_("Delivery Method"),
        choices=DeliveryMethodOptions.choices,
        max_length=20,
    )

    delivery_county = models.ForeignKey(
        "authentication.Counties", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="customer_delivery_orders",
    )
    delivery_sub_county = models.ForeignKey(
        "authentication.Constituencies", on_delete=models.SET_NULL, null=True, blank=True,
        related_name="customer_delivery_orders",
    )
    delivery_collection_point = models.ForeignKey(
        "authentication.CollectionPoints",
        on_delete=models.SET_NULL, null=True, blank=True,
        related_name="customer_delivery_orders",
        help_text="The specific collection point chosen for pickup."
    )

    courier_entity = models.ForeignKey(
        Entities,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="assigned_courier_orders",
        help_text="The Courier Entity assigned to fulfill this order."
    )

    farness = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    shipping_cost = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True, default=0.00)

    order_tax_total = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True, default=0.00)
    order_price_total = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True, default=0.00)
    order_price_discount_total = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    order_net_price_total = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)

    paid_total = models.DecimalField(max_digits=12, decimal_places=2, default=0.00)
    balance_due = models.DecimalField(max_digits=12, decimal_places=2, default=0.00)

    is_quoted = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    is_settled = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    is_paid = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    is_delivered = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")

    employee = models.ForeignKey(Employees, on_delete=models.CASCADE, related_name="order_employee", null=True, blank=True)
    customer = models.ForeignKey(Users, related_name="customer_user", on_delete=models.CASCADE, null=True, blank=True, default=None)
    delivered_by = models.ForeignKey(Users, related_name="retailerOrderDeliveredBy", on_delete=models.CASCADE, null=True, blank=True)
    bodaboda = models.ForeignKey("entitylocations.BodaLocations", related_name="customer_order_deliverer", on_delete=models.CASCADE, null=True, blank=True)
    selected_payment_method = models.ForeignKey("payments.PaymentMethods", related_name="order_payment", on_delete=models.CASCADE, null=True, blank=True)

    is_processed = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    processed_by = models.ForeignKey(Users, related_name="retailerOrderProcessedBy", on_delete=models.CASCADE, null=True, blank=True)
    is_packed = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    packed_by = models.ForeignKey(Users, related_name="retailerOrderPackedBy", on_delete=models.CASCADE, null=True, blank=True)
    is_received = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="false")
    received_by = models.ForeignKey(Users, related_name="retailerOrderReceivedBy", on_delete=models.CASCADE, null=True, blank=True)

    customer_name = EncryptedNameField(max_length=256, null=True, blank=True)
    customer_name_tokens = models.TextField(blank=True, default="", editable=False)
    customer_phone = EncryptedPhoneField(max_length=20, null=True, blank=True)
    customer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    coupon = models.ForeignKey("RetailerCoupon", related_name="retailerOrderCoupon", null=True, blank=True, on_delete=models.CASCADE)
    user = models.ForeignKey(User, related_name="retailerOrderUser", on_delete=models.CASCADE, null=True, blank=True)

    paid_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
    packed_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    last_payment_reminder_at = models.DateTimeField(
        null=True, blank=True,
        help_text="When the last SMS payment reminder was sent for this credit order.",
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, related_name="retailerOrderOwner", on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Customer Orders"
        ordering = ["-created"]

    def __str__(self):
        number = self.order_number.id if self.order_number else "unsaved"
        return f"{self.entity.title}-{number}"

    def recalculate(self, save=True):
        agg = self.parent_order.aggregate(
            gross=Sum("item_price_total"),
            tax=Sum("item_tax_total"),
            discount=Sum("item_price_discount_total"),
            counter_discount=Sum("item_counter_price_discount_amount_total"),
        )

        self.order_price_total = _q(agg["gross"] or 0)
        self.order_tax_total = _q(agg["tax"] or 0)
        self.order_price_discount_total = _q(agg["discount"] or 0)

        self.order_net_price_total = _q(
            (self.order_price_total or 0)
            + (self.order_tax_total or 0)
            + (self.shipping_cost or 0)
            - (self.order_price_discount_total or 0)
            - _q(agg["counter_discount"] or 0)
        )

        if save:
            super().save(update_fields=[
                "order_price_total",
                "order_tax_total",
                "order_price_discount_total",
                "order_net_price_total",
                "updated",
            ])


class CustomerOrderItems(EntityRelatedModel):
    """One line on a customer order — the actual sale event."""

    # Set on prescription quotation orders: the prescription item this line prices.
    prescription_item = models.ForeignKey(
        "retailers.PrescriptionItems",
        related_name="quote_lines",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )

    customer_order = models.ForeignKey(
        CustomerOrders,
        related_name="parent_order",
        on_delete=models.CASCADE,
    )
    retailer_receipt = models.ForeignKey(
        RetailerReceipts,
        related_name="orderItemRetailerReceipt",
        on_delete=models.SET_NULL,   # preserve history when receipt is deleted
        null=True,
        blank=True,
    )
    unit_of_issue = models.CharField(
        verbose_name=_("Unit of Issue"),
        choices=UnitOfIssue.choices,
        max_length=20,
    )
    purchased_quantity = models.IntegerField(null=True, blank=True, default=0)
    discount_quantity = models.IntegerField(default=0)
    total_quantity = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00,
    )
    quantity = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00,
    )
    item_price = models.DecimalField(max_digits=7, decimal_places=2)
    item_price_total = models.DecimalField(max_digits=7, decimal_places=2)
    item_tax = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_tax_total = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_counter_price_discount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_counter_price_discount_amount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_counter_price_discount_amount_total = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True, default=0.00,
    )
    item_price_discount = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_price_discount_total = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_net_price = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    item_net_price_total = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True,
    )
    is_placement = models.BooleanField(
        default=False,
        help_text="Snapshot of retailer_receipt.in_placement at sale time.",
    )
    wholesaler_base_unit_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
        help_text="Frozen unit_buying_price of the receipt. Placement only.",
    )
    wholesaler_total = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="wholesaler_base_unit_price × total_quantity. Placement only.",
    )
    retailer_margin_total = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="item_net_price_total − wholesaler_total. Placement only.",
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    # ---- whole unit or parts (products/units.py)
    sale_unit = models.CharField(max_length=4, default="FULL")  # FULL / PART
    # eTIMS tax code of the line when sold (core/tax.py): A, B, C, D (seller not VAT-registered) or E.
    tax_code = models.CharField(max_length=1, blank=True, default="")
    part_quantity = models.DecimalField(max_digits=12, decimal_places=3, default=0)

    class Meta:
        verbose_name_plural = "Customer Order Items"

    def __str__(self):
        if self.retailer_receipt:
            return f"{self.retailer_receipt.product.title} × {self.total_quantity}"
        return f"Order item {self.pk}"

    def recalculate(self):
        qty = Decimal(str(self.total_quantity or 0))
        retail_unit = _q(self.item_net_price or self.item_price or 0)

        self.item_price_total = _q(
            Decimal(str(self.item_price or 0))
            * Decimal(str(self.purchased_quantity or 0))
        )

        receipt = self.retailer_receipt
        placement = bool(receipt and receipt.in_placement)
        self.is_placement = placement

        if placement:
            base = _q(receipt.unit_buying_price or 0)
            self.wholesaler_base_unit_price = base
            self.wholesaler_total = _q(base * qty)
            self.retailer_margin_total = _q(
                (retail_unit * qty) - self.wholesaler_total
            )
        else:
            self.wholesaler_base_unit_price = None
            self.wholesaler_total = None
            self.retailer_margin_total = None

    def save(self, *args, **kwargs):
        self.recalculate()
        super().save(*args, **kwargs)
        if self.retailer_receipt_id:
            self.retailer_receipt.recalculate_placement()
        if self.customer_order_id:
            self.customer_order.recalculate()

    def delete(self, *args, **kwargs):
        receipt = self.retailer_receipt
        order = self.customer_order
        super().delete(*args, **kwargs)
        if receipt:
            receipt.recalculate_placement()
        if order:
            order.recalculate()


class CustomerOrderPayments(EntityRelatedModel):
    customer_order = models.OneToOneField(
        CustomerOrders,
        related_name="customer_order_paid",
        on_delete=models.CASCADE,
    )
    user = models.ForeignKey(
        Users,
        related_name="paying_user",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    reference_number = models.CharField(max_length=50, default="")
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    narration = models.CharField(max_length=100)
    description = models.CharField(max_length=100,null=True,blank=True)
    msisdn = EncryptedPhoneField(max_length=50, default="")
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    transfer_status = models.CharField(max_length=50, default="")
    account_number = models.CharField(max_length=50, default="")
    transaction_id = models.CharField(max_length=50, default="")
    created = models.DateTimeField(auto_now_add=True)
    transaction_time = models.DateTimeField(auto_now_add=False)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="payment_owner", on_delete=models.CASCADE
    )

    class Meta:
        verbose_name_plural = "Customer Order Payments"

    def __str__(self):
        return f"{self.customer_order_id} · {self.amount}"


class ShippingAddress(EntityRelatedModel):
    customer_order = models.ForeignKey(
        CustomerOrders,
        related_name="order_shipping_address",
        on_delete=models.CASCADE,
    )
    contact_person_name = models.CharField(max_length=100, null=True, blank=True)
    contact_person_phone = EncryptedPhoneField(max_length=100, null=True, blank=True)
    contact_person_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    estate = models.CharField(max_length=100, null=True, blank=True)
    road = models.CharField(max_length=100, null=True, blank=True)
    city = models.CharField(max_length=100, null=True, blank=True)
    delivery_entity = models.ForeignKey(
        Entities,
        related_name="order_delivery_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    delivery_person = models.ForeignKey(
        Employees, on_delete=models.CASCADE, null=True, blank=True
    )
    country = models.ForeignKey(
        Countries, on_delete=models.CASCADE, null=True, blank=True
    )
    county = models.ForeignKey(
        Counties, on_delete=models.CASCADE, null=True, blank=True
    )
    shipping_rate = models.ForeignKey(
        RetailersShippingRates, on_delete=models.CASCADE, null=True, blank=True
    )
    created = models.DateField(auto_now_add=True)
    updated = models.DateField(auto_now=True)
    owner = models.ForeignKey(
        User, related_name="shipping_address_owner", on_delete=models.CASCADE
    )

    def __str__(self):
        return f"{self.contact_person_name or 'address'} · {self.city or ''}"


class CustomerOrderFailedPayments(EntityRelatedModel):
    customer_order = models.OneToOneField(
        CustomerOrders,
        related_name="customer_order_failed_payment",
        on_delete=models.CASCADE,
    )
    user = models.ForeignKey(
        Users,
        related_name="user_failed_payment",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    reference_number = models.CharField(max_length=50, default="")
    response_message = models.CharField(max_length=100)
    response_code = models.CharField(max_length=50, default="")
    transfer_status = models.CharField(max_length=50, default="")
    msisdn = EncryptedPhoneField(max_length=50, default="")
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    account_number = models.CharField(max_length=50, default="")
    created = models.DateTimeField(auto_now_add=True)
    transaction_time = models.DateTimeField(auto_now_add=False)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="owner_failed_payment", on_delete=models.CASCADE
    )

    class Meta:
        verbose_name_plural = "Customer Order Failed Payments"

    def __str__(self):
        return f"{self.customer_order_id} · {self.response_code}"


class RetailerPayments(EntityRelatedModel):
    PAYMENT_STATUS_CHOICES = (
        ("PENDING", "PENDING"),
        ("SUCCESS", "SUCCESS"),
        ("CANCELLED", "CANCELLED"),
        ("FAILED", "FAILED"),
    )

    customer_order = models.ForeignKey(
        CustomerOrders, related_name="customer_order", on_delete=models.CASCADE
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="payment_method",
        on_delete=models.CASCADE,
    )
    narrative = models.CharField(max_length=300, null=True, blank=True)
    reference = models.CharField(max_length=120, null=False, blank=False)
    status = models.CharField(
        max_length=120, choices=PAYMENT_STATUS_CHOICES, default="PENDING"
    )
    order_set_paid = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="retailer_payment_created_by",
        on_delete=models.CASCADE,
    )

    def __str__(self):
        return f"{self.reference} · {self.amount} ({self.status})"


class CustomerOrderPayment(EntityRelatedModel):
    payment_services_provider = models.ForeignKey(
        "payments.PaymentServicesProvider",
        related_name="paying_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    customer_order = models.ForeignKey(
        CustomerOrders,
        related_name="paying_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    paying_entity = models.ForeignKey(
        Entities,
        related_name="paying_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    receiving_entity = models.ForeignKey(
        Entities,
        related_name="receiving_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="payments_payment_method",
        on_delete=models.CASCADE,
    )
    reference_number = models.CharField(max_length=50, default="")
    description = models.CharField(max_length=256, default="", null=True, blank=True)
    telco = models.CharField(max_length=50, null=True, blank=True)
    psp_reference_number = models.CharField(max_length=50, default="")
    currency = models.CharField(max_length=50, default="")
    provider_reference_number = models.CharField(max_length=50, null=True)
    narration = models.CharField(
        verbose_name=_("Narration"),
        choices=NarrationOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    administrator_account = models.ForeignKey(
        "payments.UserAccounts",
        related_name="payment_administrator_account",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    entity_collection_account = models.ForeignKey(
        "payments.EntityPSPCollectionAccount",
        related_name="payment_destination_account",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    transaction_charge = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00
    )
    is_validated = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="payment_created_by", on_delete=models.CASCADE
    )

    class Meta:
        verbose_name_plural = "Customer Order Payments"

    def __str__(self):
        return f"{self.reference_number or self.pk} · {self.amount}"


class CustomerOrderSettlement(EntityRelatedModel):
    receiving_entity = models.ForeignKey(
        Entities, related_name="settled_entity", on_delete=models.CASCADE
    )
    customer_order_payment = models.OneToOneField(
        CustomerOrderPayment, on_delete=models.CASCADE
    )
    entity_collection_account = models.ForeignKey(
        "payments.EntityPSPCollectionAccount",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    reference_number = models.CharField(max_length=56)
    psp_reference_number = models.CharField(max_length=56)
    account_from = models.CharField(max_length=56)
    account_to = models.CharField(max_length=56)
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.reference_number} · {self.amount}"


# ===========================================================================
# Stock movements / adjustments / returns
# ===========================================================================

class ProductMovement(EntityRelatedModel):
    product = models.ForeignKey(
        "products.Products",
        related_name="product_movement_product",
        on_delete=models.CASCADE,
    )
    retailer_receipt = models.ForeignKey(
        RetailerReceipts,
        related_name="product_movement_receipt",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    customer_order_item = models.ForeignKey(
        CustomerOrderItems,
        related_name="product_movement_order_item",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    quantity = models.IntegerField()
    balance = models.IntegerField(default=0)
    direction = models.CharField(
        verbose_name=_("Direction"),
        choices=DirectionOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        Users,
        related_name="product_movement_owner",
        on_delete=models.PROTECT,   # audit trail must survive employee/user deletion
    )
    transaction_date = models.DateTimeField()
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.product_id} {self.direction or '?'} {self.quantity}"


class SalesReturns(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sales Returns"

    draft_id = models.CharField(max_length=256, null=True, blank=True)
    customer_order = models.ForeignKey(
        CustomerOrders,
        related_name="sales_return_order",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    retailer_receipt = models.ForeignKey(
        RetailerReceipts,
        related_name="sales_return_inventory",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    quantity = models.IntegerField(default=0)
    justification = models.CharField(max_length=256)
    owner = models.ForeignKey(
        Users,
        related_name="sales_returned_by",
        on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.retailer_receipt_id} × {self.quantity}"


class StockAdjustments(EntityRelatedModel):
    """
    Stock adjustment record.

    Handles:
      - Regular manual adjustments (return_intent="NONE")
      - The initiating half of a wholesaler return
        (return_intent="WHOLESALER_RETURN", paired with `linked_return`)
      - Compensating movements tied to a customer/sales return
        (return_intent="CUSTOMER_RETURN", paired with `sales_return`)

    Invariant: a row with return_intent="CUSTOMER_RETURN" must always
    carry a non-null `sales_return`. The application layer enforces
    this by only writing such rows from create_sales_return /
    update_sales_return / delete_sales_return, never from the public
    CreateStockAdjustment action. The CheckConstraint below provides
    a hard guarantee at the DB layer.
    """

    class Meta:
        verbose_name_plural = "Stock Adjustment"
        constraints = [
            models.CheckConstraint(
                check=(
                    ~models.Q(return_intent="CUSTOMER_RETURN")
                    | models.Q(sales_return__isnull=False)
                ),
                name="customer_return_requires_sales_return",
            ),
        ]

    RETURN_INTENTS = (
        ("NONE", "NONE"),
        ("WHOLESALER_RETURN", "WHOLESALER_RETURN"),
        ("CUSTOMER_RETURN", "CUSTOMER_RETURN"),
        ("EXPIRY_WRITE_OFF", "EXPIRY_WRITE_OFF"),
        ("DAMAGE_WRITE_OFF", "DAMAGE_WRITE_OFF"),
        ("INTERNAL_CORRECTION", "INTERNAL_CORRECTION"),
    )

    retailer_receipt = models.ForeignKey(
        "retailers.RetailerReceipts",
        related_name="stock_adjustment_inventory",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    quantity = models.IntegerField(default=0)
    justification = models.CharField(max_length=256)
    direction = models.CharField(
        max_length=50, choices=STOCK_ADJUSTMENT_DIRECTION_OPTIONS,
    )
    return_intent = models.CharField(
        max_length=30,
        choices=RETURN_INTENTS,
        default="NONE",
        help_text=(
            "When 'WHOLESALER_RETURN', this adjustment signals the "
            "wholesaler that goods are inbound and should expect a "
            "return. The paired WholesalerReceiptReturns is created "
            "in the same transaction. When 'CUSTOMER_RETURN', this "
            "adjustment is a stock movement tied to a sales return, "
            "referenced by `sales_return`."
        ),
    )
    linked_return = models.ForeignKey(
        "wholesalers.WholesalerReceiptReturns",
        related_name="initiating_adjustments",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        help_text=(
            "The WholesalerReceiptReturns created alongside this "
            "adjustment. Set for return_intent=WHOLESALER_RETURN."
        ),
    )
    sales_return = models.ForeignKey(
        "retailers.SalesReturns",
        related_name="stock_adjustments",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        help_text=(
            "The sales return this adjustment is paired with. Set "
            "for return_intent=CUSTOMER_RETURN. A single return can "
            "have multiple adjustments over its lifetime (the "
            "original INCREMENT plus each compensating delta when "
            "its quantity is edited, plus the reversal written when "
            "it is deleted)."
        ),
    )
    owner = models.ForeignKey(
        Users, related_name="stock_adjusted_by", on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.direction} {self.quantity} ({self.return_intent})"


# ===========================================================================
# Retailer product requests
# ===========================================================================

class RetailerProductRequest(EntityRelatedModel):
    """A proforma-style request from a retailer to their wholesale network."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", _("Draft — not yet published")
        PUBLISHED = "PUBLISHED", _("Published — accepting offers")
        ACKNOWLEDGED = "ACKNOWLEDGED", _("At least one offer received")
        PARTIALLY_FULFILLED = "PARTIALLY_FULFILLED", _("Some lines fulfilled")
        FULFILLED = "FULFILLED", _("All lines fulfilled")
        CANCELLED = "CANCELLED", _("Cancelled by retailer")
        EXPIRED = "EXPIRED", _("Expired")

    class Urgency(models.TextChoices):
        LOW = "low", _("Low")
        MEDIUM = "medium", _("Medium")
        HIGH = "high", _("High")

    request_number = models.CharField(max_length=32, null=True, blank=True)
    draft_id = models.CharField(
        max_length=256,
        null=True,
        blank=True,
        db_index=True,
        help_text=(
            "Client-side correlation key that ties a local draft to "
            "the server-side RetailerProductRequest."
        ),
    )
    urgency = models.CharField(
        max_length=10,
        choices=Urgency.choices,
        default=Urgency.MEDIUM,
    )
    note = models.CharField(max_length=256, blank=True, default="")

    status = models.CharField(
        max_length=25,
        choices=Status.choices,
        default=Status.PUBLISHED,
    )

    total_line_count = models.IntegerField(default=0)
    fulfilled_line_count = models.IntegerField(default=0)
    partial_line_count = models.IntegerField(default=0)
    pending_line_count = models.IntegerField(default=0)

    expires_at = models.DateTimeField(null=True, blank=True)
    fulfilled_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    owner = models.ForeignKey(
        "authentication.Users",
        on_delete=models.CASCADE,
        related_name="retailer_product_requests",
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Retailer Product Requests"
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(
                fields=["entity", "request_number"],
                condition=Q(request_number__isnull=False),
                name="uniq_request_number_per_entity",
            ),
        ]
        indexes = [
            models.Index(fields=["entity", "status", "-created"]),
            models.Index(fields=["status", "-created"]),
            models.Index(fields=["draft_id"]),
        ]

    def __str__(self):
        return f"{self.request_number or '(unsaved)'} · {self.entity.title}"

    def save(self, *args, **kwargs):
        if self.request_number or not self.entity_id:
            return super().save(*args, **kwargs)

        with transaction.atomic():
            Entities.objects.select_for_update().filter(pk=self.entity_id).first()
            self.request_number = self._generate_number()
            super().save(*args, **kwargs)

    def _generate_number(self):
        if not self.entity_id:
            return None
        last = (
            RetailerProductRequest.objects
            .filter(entity=self.entity)
            .exclude(request_number__isnull=True)
            .order_by("-request_number")
            .values_list("request_number", flat=True)
            .first()
        )
        if last and last.startswith("PR"):
            try:
                seq = int(last[2:]) + 1
            except ValueError:
                seq = 1
        else:
            seq = 1
        return f"PR{seq:010d}"

    def recalculate(self, save=True):
        """Recompute line counts and roll the request status forward."""
        items = self.items.all()

        self.total_line_count = items.count()
        self.fulfilled_line_count = items.filter(
            status=RetailerProductRequestItem.Status.FULFILLED,
        ).count()
        self.partial_line_count = items.filter(
            status=RetailerProductRequestItem.Status.PARTIALLY_FULFILLED,
        ).count()
        self.pending_line_count = (
            self.total_line_count - self.fulfilled_line_count
        )

        if self.status in (
            self.Status.DRAFT,
            self.Status.CANCELLED,
            self.Status.EXPIRED,
        ):
            pass
        elif (
            self.total_line_count > 0
            and self.fulfilled_line_count == self.total_line_count
        ):
            self.status = self.Status.FULFILLED
            if not self.fulfilled_at:
                self.fulfilled_at = timezone.now()
        elif self.fulfilled_line_count > 0 or self.partial_line_count > 0:
            self.status = self.Status.PARTIALLY_FULFILLED
        elif items.filter(offer_count__gt=0).exists():
            self.status = self.Status.ACKNOWLEDGED

        if save:
            super().save(update_fields=[
                "total_line_count",
                "fulfilled_line_count",
                "partial_line_count",
                "pending_line_count",
                "status",
                "fulfilled_at",
                "updated",
            ])

    def target_wholesaler_ids(self):
        return list(
            self.items
            .filter(target_pairs__is_active=True)
            .values_list(
                "target_pairs__wholesaler_id",
                flat=True,
            )
            .distinct()
        )


class RetailerProductRequestItem(EntityRelatedModel):
    """One product line on a request. Demand side only."""

    class Status(models.TextChoices):
        PENDING = "PENDING", _("No offers yet")
        OFFERED = "OFFERED", _("Offers received")
        PARTIALLY_FULFILLED = "PARTIALLY_FULFILLED", _("Partially confirmed")
        FULFILLED = "FULFILLED", _("Fully fulfilled")
        CANCELLED = "CANCELLED", _("Cancelled")

    request = models.ForeignKey(
        RetailerProductRequest,
        on_delete=models.CASCADE,
        related_name="items",
    )
    product = models.ForeignKey(
        "products.Products",
        on_delete=models.CASCADE,
        related_name="request_items",
    )
    draft_id = models.CharField(max_length=256, null=True, blank=True, db_index=True)
    requested_quantity = models.IntegerField(default=0)
    urgency = models.CharField(
        max_length=10,
        choices=RetailerProductRequest.Urgency.choices,
        default=RetailerProductRequest.Urgency.MEDIUM,
    )
    note = models.CharField(max_length=256, blank=True, default="")

    status = models.CharField(
        max_length=25,
        choices=Status.choices,
        default=Status.PENDING,
    )

    offer_count = models.IntegerField(default=0)
    total_offered_quantity = models.IntegerField(default=0)
    confirmed_quantity = models.IntegerField(default=0)

    target_wholesalers = models.ManyToManyField(
        "authentication.Entities",
        through="RetailerProductRequestItemWholesaler",
        through_fields=("request_item", "wholesaler"),
        related_name="targeted_request_items",
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        "authentication.Users",
        on_delete=models.CASCADE,
        related_name="retailer_product_request_items",
    )

    class Meta:
        verbose_name_plural = "Retailer Product Request Items"
        ordering = ["created"]
        constraints = [
            models.CheckConstraint(
                check=Q(requested_quantity__gte=0),
                name="request_item_requested_quantity_non_negative",
            ),
        ]
        indexes = [
            models.Index(fields=["request", "status"]),
            models.Index(fields=["product", "status"]),
            models.Index(fields=["draft_id"]),
        ]

    def __str__(self):
        return f"{self.product.title} × {self.requested_quantity}"

    @property
    def active_target_wholesalers(self):
        return Entities.objects.filter(
            targeted_request_pairs__request_item=self,
            targeted_request_pairs__is_active=True,
        ).distinct()

    def recalculate(self, save=True):
        offers = self.offers.all()
        self.offer_count = offers.count()
        self.total_offered_quantity = int(
            offers.filter(
                status__in=[
                    RetailerProductRequestOffer.Status.OFFERED,
                    RetailerProductRequestOffer.Status.CONFIRMED,
                    RetailerProductRequestOffer.Status.FULFILLED,
                ],
            ).aggregate(total=Sum("offered_quantity"))["total"] or 0
        )
        self.confirmed_quantity = int(
            offers.filter(
                status__in=[
                    RetailerProductRequestOffer.Status.CONFIRMED,
                    RetailerProductRequestOffer.Status.FULFILLED,
                ],
            ).aggregate(total=Sum("offered_quantity"))["total"] or 0
        )

        if self.status == self.Status.CANCELLED:
            pass
        elif (
            self.requested_quantity > 0
            and self.confirmed_quantity >= self.requested_quantity
        ):
            self.status = self.Status.FULFILLED
        elif self.confirmed_quantity > 0:
            self.status = self.Status.PARTIALLY_FULFILLED
        elif self.offer_count > 0:
            self.status = self.Status.OFFERED
        else:
            self.status = self.Status.PENDING

        if save:
            super().save(update_fields=[
                "offer_count",
                "total_offered_quantity",
                "confirmed_quantity",
                "status",
                "updated",
            ])

    def save(self, *args, **kwargs):
        refresh_parent = kwargs.pop("refresh_parent", True)

        if kwargs.pop("recalculate", True):
            self.recalculate(save=False)

        super().save(*args, **kwargs)

        if refresh_parent and self.request_id:
            parent = (
                RetailerProductRequest.objects
                .filter(pk=self.request_id)
                .first()
            )
            if parent is not None:
                parent.recalculate(save=True)

    def delete(self, *args, **kwargs):
        request_id = self.request_id
        result = super().delete(*args, **kwargs)
        if request_id:
            parent = (
                RetailerProductRequest.objects
                .filter(pk=request_id)
                .first()
            )
            if parent is not None:
                parent.recalculate(save=True)
        return result


class RetailerProductRequestItemWholesaler(EntityRelatedModel):
    """One row per (line, wholesaler) target pair."""

    request_item = models.ForeignKey(
        RetailerProductRequestItem,
        on_delete=models.CASCADE,
        related_name="target_pairs",
    )
    wholesaler = models.ForeignKey(
        "authentication.Entities",
        on_delete=models.CASCADE,
        related_name="targeted_request_pairs",
    )

    owner = models.ForeignKey(
        "authentication.Users",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="targeted_request_pairs_created",
        help_text="User who created the targeting row.",
    )

    notified_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When push_new_product_request fired for this pair.",
    )
    seen_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When the wholesaler's client first pulled this line.",
    )
    is_active = models.BooleanField(
        default=True,
        help_text=(
            "Set to False if the retailer later removes this "
            "wholesaler from the line without cancelling the whole line. "
            "Note: the M2M convenience accessor ignores this flag — "
            "use RetailerProductRequestItem.active_target_wholesalers."
        ),
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Retailer Product Request Item Wholesalers"
        constraints = [
            models.UniqueConstraint(
                fields=["request_item", "wholesaler"],
                name="one_target_pair_per_item_and_wholesaler",
            ),
        ]
        indexes = [
            models.Index(fields=["wholesaler", "is_active"]),
            models.Index(fields=["request_item", "is_active"]),
        ]

    def __str__(self):
        return f"{self.wholesaler.title} ← {self.request_item}"


class RetailerProductRequestOffer(EntityRelatedModel):
    """One wholesaler's offer against a request line."""

    class Status(models.TextChoices):
        OFFERED = "OFFERED", _("Awaiting retailer")
        CONFIRMED = "CONFIRMED", _("Confirmed by retailer")
        DECLINED_BY_RETAILER = "DECLINED_BY_RETAILER", _("Declined by retailer")
        WITHDRAWN = "WITHDRAWN", _("Withdrawn — stock consumed")
        FULFILLED = "FULFILLED", _("Order item created")
        CANCELLED = "CANCELLED", _("Cancelled by wholesaler")
        DECLINED_BY_WHOLESALER = "DECLINED_BY_WHOLESALER", _("Declined by wholesaler")

    request_item = models.ForeignKey(
        RetailerProductRequestItem,
        on_delete=models.CASCADE,
        related_name="offers",
    )
    wholesaler = models.ForeignKey(
        "authentication.Entities",
        on_delete=models.CASCADE,
        related_name="product_request_offers",
    )
    wholesaler_receipt = models.ForeignKey(
        "wholesalers.WholesalerReceipts",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="request_offers",
    )

    offered_quantity = models.IntegerField(default=0)
    offered_unit_price = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
    )
    batch = models.CharField(max_length=50, null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    manufacture_date = models.DateField(null=True, blank=True)
    is_placement = models.BooleanField(default=False)

    status = models.CharField(
        max_length=25,
        choices=Status.choices,
        default=Status.OFFERED,
    )

    retailer_confirmed_at = models.DateTimeField(null=True, blank=True)
    retailer_response_note = models.CharField(max_length=256, blank=True, default="")

    responded_by_user = models.ForeignKey(
        "authentication.Users",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="product_request_offers",
    )
    responded_at = models.DateTimeField(null=True, blank=True)
    response_note = models.CharField(max_length=256, blank=True, default="")

    resulting_order_item = models.ForeignKey(
        "wholesalers.RetailerOrderItems",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="source_offer",
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Retailer Product Request Offers"
        constraints = [
            models.UniqueConstraint(
                fields=["request_item", "wholesaler"],
                name="one_offer_per_wholesaler_per_line",
            ),
            models.CheckConstraint(
                check=Q(offered_quantity__gte=0),
                name="offer_offered_quantity_non_negative",
            ),
            models.CheckConstraint(
                check=Q(offered_unit_price__isnull=True)
                | Q(offered_unit_price__gte=0),
                name="offer_offered_unit_price_non_negative",
            ),
        ]
        indexes = [
            models.Index(fields=["request_item", "status"]),
            models.Index(fields=["wholesaler", "status"]),
            models.Index(fields=["wholesaler_receipt"]),
        ]

    def __str__(self):
        return (
            f"{self.wholesaler.title} → {self.offered_quantity} "
            f"@ {self.offered_unit_price}"
        )

    def clean(self):
        super().clean()
        errors = {}

        if self.wholesaler_receipt_id and self.wholesaler_id:
            if self.wholesaler_receipt.entity_id != self.wholesaler_id:
                errors["wholesaler_receipt"] = (
                    "The receipt must belong to the offering wholesaler."
                )

        if (
            self.wholesaler_receipt_id
            and self.request_item_id
            and self.wholesaler_receipt.product_id
            != self.request_item.product_id
        ):
            errors["wholesaler_receipt"] = (
                "The receipt must be for the same product as the "
                "request line."
            )

        if self.wholesaler_id and self.request_item_id:
            is_targeted = (
                RetailerProductRequestItemWholesaler.objects
                .filter(
                    request_item_id=self.request_item_id,
                    wholesaler_id=self.wholesaler_id,
                    is_active=True,
                )
                .exists()
            )
            if not is_targeted:
                errors["wholesaler"] = _(
                    "This wholesaler is not an active target for the "
                    "request line."
                )

        if errors:
            raise ValidationError(errors)

    def save(self, *args, **kwargs):
        refresh_parent = kwargs.pop("refresh_parent", True)
        super().save(*args, **kwargs)

        if refresh_parent and self.request_item_id:
            item = (
                RetailerProductRequestItem.objects
                .filter(pk=self.request_item_id)
                .first()
            )
            if item is not None:
                item.save(refresh_parent=True)

    def delete(self, *args, **kwargs):
        request_item_id = self.request_item_id
        result = super().delete(*args, **kwargs)

        if request_item_id:
            item = (
                RetailerProductRequestItem.objects
                .filter(pk=request_item_id)
                .first()
            )
            if item is not None:
                item.save(refresh_parent=True)

        return result


class RetailerProductRequestResponse(EntityRelatedModel):
    """A lightweight wholesaler response attached to a whole request."""

    request = models.ForeignKey(
        RetailerProductRequest,
        on_delete=models.CASCADE,
        related_name="responses",
    )
    wholesaler = models.ForeignKey(
        "authentication.Entities",
        on_delete=models.CASCADE,
        related_name="product_request_responses",
    )

    owner = models.ForeignKey(
        "authentication.Users",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="product_request_responses_created",
        help_text="User who created the response.",
    )

    note = models.CharField(max_length=256, blank=True, default="")

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Retailer Product Request Responses"
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(
                fields=["request", "wholesaler"],
                name="one_response_per_wholesaler_per_request",
            ),
        ]

    def __str__(self):
        return f"{self.wholesaler.title} → {self.request.request_number}"

    def save(self, *args, **kwargs):
        refresh_parent = kwargs.pop("refresh_parent", True)
        super().save(*args, **kwargs)

        if refresh_parent and self.request_id:
            parent = (
                RetailerProductRequest.objects
                .filter(pk=self.request_id)
                .first()
            )
            if parent is not None:
                parent.recalculate(save=True)

    def delete(self, *args, **kwargs):
        request_id = self.request_id
        result = super().delete(*args, **kwargs)
        if request_id:
            parent = (
                RetailerProductRequest.objects
                .filter(pk=request_id)
                .first()
            )
            if parent is not None:
                parent.recalculate(save=True)
        return result


# ===========================================================================
# Signals
# ===========================================================================

# The dosing (administration) schedule of a prescription item is built when the
# customer pays for it, starting from then: see utils/prescription_schedule.py.

@receiver(post_save, sender=CustomerOrders)
def record_prescription_supply_on_paid(sender, instance, **kwargs):
    """A paid prescription purchase: put the medicines on the patient's schedule."""
    if instance.order_type != "PRESCRIPTION" or instance.is_paid != "true":
        return
    if instance.supply_recorded_at is not None or not instance.prescription_id:
        return
    order_id = instance.pk

    def _go():
        try:
            from .utils.prescription_schedule import record_supply_for_order

            record_supply_for_order(order_id)
        except Exception:
            logger.exception("Recording prescription supply for order %s failed", order_id)

    transaction.on_commit(_go)


@receiver(post_save, sender=CustomerOrders)
def send_notification_on_create(sender, instance, created, **kwargs):
    if not created:
        return

    channel_layer = get_channel_layer()
    group_name = f"user_{instance.owner.id}"
    notification_data = {
        "type": "send_notification",
        "customer_name": instance.customer_name,
        "customer_phone": instance.customer_phone,
        "delivery_method": instance.delivery_method,
        "is_received": instance.is_received,
        "is_delivered": instance.is_delivered,
        "selected_payment_method": (
            str(instance.selected_payment_method.id)
            if instance.selected_payment_method else ""
        ),
        "selected_payment_method_title": (
            instance.selected_payment_method.title
            if instance.selected_payment_method else ""
        ),
        "is_paid": instance.is_paid,
        "shipping_cost": instance.shipping_cost,
        "status": instance.status,
        "order_price_total": instance.order_price_total,
        "entity": str(instance.entity.id),
        "entity_title": instance.entity.title,
        "owner": str(instance.owner.id),
        "id": str(instance.id),
    }
    async_to_sync(channel_layer.group_send)(group_name, notification_data)


class PrescriptionQuotations(models.Model):
    """
    A pharmacy's quotation for a prescription. Each one is backed by its own,
    independent customer order whose lines price the prescription's items.

    A pharmacy has ONE open quotation per prescription (`parent` empty): what it
    offers for the quantities still to be dispensed. Every purchase the customer
    makes from it is a quotation of its own (`parent` = the open one) with its
    own order holding exactly what was bought; when that is paid, the open
    quotation is cut down to what is left to dispense.

    Open: REQUESTED (sent to the pharmacy) · QUOTED (sent to the customer) ·
    FULFILLED (nothing left to buy from it) · DECLINED / CANCELLED.
    Purchase: CHECKOUT (the customer is paying) · PAID.
    """

    STATUS_CHOICES = (
        ("REQUESTED", "REQUESTED"),
        ("QUOTED", "QUOTED"),
        ("CHECKOUT", "CHECKOUT"),
        ("PAID", "PAID"),
        ("FULFILLED", "FULFILLED"),
        ("DECLINED", "DECLINED"),
        ("CANCELLED", "CANCELLED"),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Set on a purchase: the pharmacy's open quotation it was bought from.
    parent = models.ForeignKey(
        "self", related_name="purchase_quotations", on_delete=models.CASCADE, null=True, blank=True
    )
    prescription = models.ForeignKey(Prescriptions, related_name="quotations", on_delete=models.CASCADE)
    entity = models.ForeignKey("authentication.Entities", related_name="prescription_quotations", on_delete=models.CASCADE)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="REQUESTED")
    customer_order = models.OneToOneField(
        CustomerOrders, related_name="prescription_quotation", on_delete=models.SET_NULL, null=True, blank=True
    )
    requested_by = models.ForeignKey(
        User, related_name="prescription_quotations_requested", on_delete=models.SET_NULL, null=True, blank=True
    )
    quoted_by = models.ForeignKey(
        User, related_name="prescription_quotations_quoted", on_delete=models.SET_NULL, null=True, blank=True
    )
    quoted_at = models.DateTimeField(null=True, blank=True)
    # True: the pharmacy insists the patient collects in person (further advice,
    # pharmaceutical care such as guided administration) and no shipping is
    # charged. False: the customer chooses at checkout; delivery adds shipping.
    pickup_required = models.BooleanField(default=False)
    pickup_reason = models.CharField(max_length=256, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Prescription Quotations"
        ordering = ["created"]
        constraints = [
            # One open quotation per pharmacy; any number of purchases under it.
            models.UniqueConstraint(
                fields=["prescription", "entity"],
                condition=Q(parent__isnull=True),
                name="unique_open_prescription_quotation_per_pharmacy",
            ),
        ]

    def __str__(self):
        return f"{self.prescription_id} @ {self.entity_id} ({self.status})"




class DispensingRecord(EntityRelatedModel):
    """
    The dispensing register (retailers/dispensing.py): one row per prescription-only or
    controlled item sold by a pharmacy or agrovet — who bought it, on whose prescription,
    what, how much, who sold it. Kept for inspections (PPB / Veterinary Medicines
    Directorate) and never edited; a returned item adds a row with a negative quantity.
    """

    order = models.ForeignKey("retailers.CustomerOrders", related_name="dispensing_records", on_delete=models.PROTECT)
    retailer_receipt = models.ForeignKey(RetailerReceipts, related_name="dispensing_records", on_delete=models.SET_NULL, null=True, blank=True)
    product = models.ForeignKey("products.Products", related_name="dispensing_records", on_delete=models.PROTECT)
    product_title = models.CharField(max_length=240)
    supply_class = models.CharField(max_length=12)              # POM / CONTROLLED
    use_domain = models.CharField(max_length=14, blank=True, default="")
    batch = models.CharField(max_length=50, null=True, blank=True)
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    # The buyer.
    buyer_name = models.CharField(max_length=120)
    buyer_phone = EncryptedPhoneField(max_length=30, blank=True, default="")
    buyer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    buyer_id_number = models.CharField(max_length=30, blank=True, default="")
    # The prescription (vet / doctor), or permit for controlled agrochemicals.
    prescriber_name = models.CharField(max_length=120, blank=True, default="")
    prescriber_reg_no = models.CharField(max_length=60, blank=True, default="")
    prescription_ref = models.CharField(max_length=80, blank=True, default="")
    # Veterinary: the animals treated and the withdrawal periods told to the buyer.
    species = models.CharField(max_length=120, blank=True, default="")
    withdrawal_note = models.CharField(max_length=200, blank=True, default="")
    purpose = models.CharField(max_length=200, blank=True, default="")
    dispensed_by = models.ForeignKey(Users, related_name="dispensing_records", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["entity", "supply_class", "created"])]

    def __str__(self):
        return f"{self.product_title} x{self.quantity} -> {self.buyer_name}"
