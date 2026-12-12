import uuid as _uuid

from django.db import models
from django.contrib.auth import get_user_model
from authentication.models import Categories, Countries, Entities, SubCategories
from django.utils.text import slugify
from core.models import EntityRelatedModel
from drugs.models import Preparation
from django_advance_thumbnail import AdvanceThumbnailField
from django.core.files import File
from io import BytesIO
from PIL import Image
from authentication.models import Departments,Users
from django.contrib.postgres.fields import ArrayField
from enum import Enum

User = get_user_model()



TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)


def product_image_upload_to(instance, filename):
    title = instance.product.title
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename


def compress_image(image):
    im = Image.open(image)
    if im.mode != 'RGB':
        im = im.convert('RGB')
    im_io = BytesIO()
    im.save(im_io, 'jpeg', quality=70,optimize=True)
    new_image = File(im_io, name=image.name)
    return new_image

class ProductImages(EntityRelatedModel):
    """ Product image"""
    """Model for uploading profile product image as we create"""

    product = models.ForeignKey(
        "Products", related_name="product_images", on_delete=models.CASCADE
    )
    image = models.ImageField(upload_to=product_image_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/products/",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Product Images"

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.image:
            image = self.image
            if (
                image.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress image function
                self.image = compress_image(image)
        super(ProductImages, self).save(*args, **kwargs)

    def __str__(self):
        if self.product.preparation:
            return f"{self.product.title} - {self.product.preparation.title}"
        else:
            return self.product.title


class ProductsQuerySet(models.query.QuerySet):
    def active(self):
        return self.filter(active=True)

    def featured(self):
        return self.filter(featured=True, active=True)


class ProductsManager(models.Manager):
    def get_queryset(self):
        qs = ProductsQuerySet(self.model, using=self._db)
        # Demo catalogue items stay inside the demo sandbox (core/demo.py).
        from core.demo import hide_demo_products

        return qs.exclude(is_demo=True) if hide_demo_products() else qs

    def all(self):
        return self.get_queryset().filter(active=True)

    def featured(self):  # Products.objects.featured()
        return self.get_queryset().featured()

    def get_by_id(self, id):
        # Products.objects == self.get_queryset()
        qs = self.get_queryset().filter(id=id, active=True)
        if qs.count() == 1:
            return qs.first()
        return None

    # def get_by_category(self, category_id):
    #     # Products.objects == self.get_queryset()
    #     qs = self.get_queryset().filter(category_id=category_id)
    #     if qs.count() > 0:
    #         return qs
    #     return None

    def search(self, query):
        return self.get_queryset().active().search(query)

class DrinksCategory(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Drinks Categories"
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=48, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="drink_category_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
  
        super(DrinksCategory, self).save(*args, **kwargs)




# products/models.py

from django.contrib.postgres.fields import ArrayField
from django.db import models

from authentication.models import Entities, Users
from core.constants import EntityType
from core.models import EntityRelatedModel





# =====================================================================
# Products
# =====================================================================
# products/models.py (or wherever this model lives)

from django.contrib.gis.db import models as geomodel
from django.db import models
from django.utils.translation import gettext_lazy as _
from decimal import Decimal
# ... (keep your other imports: Preparation, Categories, Entities, etc.) ...

class Products(EntityRelatedModel):
    """
    Model for all products in the system.

    - If `preparation` is set, the product is a drug.
    - Creation is admin-level to prevent duplication.

    FK safety:
    Every read of `self.preparation` / `self.manufacturer` in this
    class goes through `_safe_fk`, which reads the raw `_id` column
    and resolves it with `.filter(...).first()`. This means a
    foreign key that points at a deleted row (possible if the row
    was removed via raw SQL or a migration that bypassed CASCADE)
    will not raise `DoesNotExist` from inside `__str__`,
    `product_name`, `check_is_drug`, or `save`. Those methods are
    called by DRF during serialization and by ORM during writes —
    an unhandled `DoesNotExist` there 500s the whole request.
    """

    IS_VATABLE_OPTIONS = (
        ("true", "true"),
        ("false", "false"),
    )

    preparation = models.ForeignKey(
        Preparation,
        related_name="product_preparation",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=100)
    packaging = models.CharField(max_length=100, default="")
    bar_code = models.CharField(
        max_length=256, default="", null=True, blank=True
    )
    category = models.ForeignKey(
        Categories,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    sub_category = models.ForeignKey(
        SubCategories,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    description = models.TextField(null=True, blank=True)
    is_pom = models.BooleanField(default=True)

    # ---- how it may be sold (pharmacies, agrovets: retailers/dispensing.py) ----
    # OTC         over the counter;
    # POM         prescription only (a vet's prescription at agrovets);
    # CONTROLLED  controlled: buyer's ID + prescription / permit, written to the
    #             dispensing register, never sold online.
    # Blank = worked out: a drug (preparation) follows is_pom, anything else is OTC.
    # Setting it keeps is_pom in step (POM / CONTROLLED -> is_pom; OTC -> not), so
    # the online shop keeps hiding prescription items.
    SUPPLY_CLASSES = (("OTC", "Over the counter"), ("POM", "Prescription only"), ("CONTROLLED", "Controlled"))
    supply_class = models.CharField(max_length=12, choices=SUPPLY_CLASSES, null=True, blank=True, db_index=True)
    # Who it is for: HUMAN medicines, VETERINARY medicines, AGROCHEMICAL (pesticides,
    # herbicides, acaricides), GENERAL goods. Blank = HUMAN for drugs, else GENERAL.
    USE_DOMAINS = (("HUMAN", "Human medicine"), ("VETERINARY", "Veterinary medicine"),
                   ("AGROCHEMICAL", "Agrochemical"), ("GENERAL", "General goods"))
    use_domain = models.CharField(max_length=14, choices=USE_DOMAINS, null=True, blank=True, db_index=True)
    # Veterinary: the animals it is for, and how long produce must not be sold after treatment.
    target_species = models.CharField(max_length=120, null=True, blank=True)
    withdrawal_meat_days = models.PositiveSmallIntegerField(null=True, blank=True)
    withdrawal_milk_days = models.PositiveSmallIntegerField(null=True, blank=True)
    withdrawal_eggs_days = models.PositiveSmallIntegerField(null=True, blank=True)

    # ---- sizes and colours (boutiques: products.ProductVariant) ----
    # The product stays generic ("Men's slim-fit chinos"); each size / colour is a
    # ProductVariant (no price, no stock). Shops price and stock each variant as its own
    # stock line (retailers.RetailerReceipts.variant).
    has_variants = models.BooleanField(default=False)
    # Which sizes it comes in: CLOTHING (XS..XXXL), SHOES_EU (35..47), WAIST (28..42),
    # KIDS (0-3M..13Y), ONE_SIZE, or CUSTOM (any labels).
    SIZE_SCALES = (("CLOTHING", "Clothing XS–XXXL"), ("SHOES_EU", "Shoes EU 35–47"), ("WAIST", "Waist 28–42"),
                   ("KIDS", "Kids"), ("ONE_SIZE", "One size"), ("CUSTOM", "Custom"))
    size_scale = models.CharField(max_length=12, choices=SIZE_SCALES, null=True, blank=True)
    # A product one business added for itself (a bar's drink typed by name, a kitchen's
    # ingredient): in the unified inventory like any product, hidden from others' catalogues.
    private_to = models.ForeignKey(Entities, related_name="private_products", on_delete=models.CASCADE, null=True, blank=True)
    is_vatable = models.CharField(
        max_length=50,
        choices=IS_VATABLE_OPTIONS,
        default="false",
    )
    # VAT class as KRA eTIMS codes it (core/tax.py): B standard 16%, E reduced 8%, C zero-rated,
    # A exempt. "" = not classified yet (then B when is_vatable is "true", else A). Setting it keeps
    # is_vatable in step for older code. etims_item_class_code: KRA's item classification (eTIMS).
    tax_code = models.CharField(max_length=1, blank=True, default="", choices=(
        ("B", "Standard rate (16%)"), ("E", "Reduced rate (8%)"), ("C", "Zero-rated (0%)"), ("A", "Exempt")))
    etims_item_class_code = models.CharField(max_length=20, blank=True, default="")
    manufacturer = models.ForeignKey(
        Entities,
        related_name="product_manufacturer",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    origin_country = models.ForeignKey(
        Countries,
        related_name="product_origin_country",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    units_per_pack = models.BigIntegerField(
        null=True, blank=True, default=None
    )

    # --- NEW: Weight & Dimensions for Dynamic Shipping ---
    # Captured when the product is created (products/product_utils.py
    # validate_weights): orders are weighed from these to plan deliveries
    # (logistics/utils/deliveries.py: walking, riders, vehicles, couriers).
    weight_kg = models.DecimalField(
        max_digits=8,
        decimal_places=3,
        default=Decimal('0.50'),
        help_text="Weight of ONE unit in kilograms, as sold loose (e.g. 0.250 for 250 g)."
    )
    pack_weight_kg = models.DecimalField(
        max_digits=9,
        decimal_places=3,
        null=True,
        blank=True,
        help_text="Weight of one full pack incl. packaging; blank = unit weight x units per pack."
    )
    # False = still the old 0.5 kg default: shown for correction, weights are estimates.
    weight_captured = models.BooleanField(default=False, db_index=True)
    length_cm = models.DecimalField(
        max_digits=6, 
        decimal_places=2, 
        null=True, 
        blank=True,
        help_text="Length in centimeters for volumetric weight calculation."
    )
    width_cm = models.DecimalField(
        max_digits=6, 
        decimal_places=2, 
        null=True, 
        blank=True,
        help_text="Width in centimeters for volumetric weight calculation."
    )
    height_cm = models.DecimalField(
        max_digits=6, 
        decimal_places=2, 
        null=True, 
        blank=True,
        help_text="Height in centimeters for volumetric weight calculation."
    )
    # ------------------------------------------------------

    # NOTE: `related_name="images"` on this M2M creates a reverse
    # accessor `ProductImages.images` that returns products — 
    images = models.ManyToManyField(
        ProductImages,
        related_name="images",
        blank=True,
    )

    owner = models.ForeignKey(User, on_delete=models.CASCADE)
    active = models.BooleanField(default=True)
    # Demo catalogue item (core/demo.py): only demo businesses can see or stock it.
    is_demo = models.BooleanField(default=False, db_index=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    allowed_entities = ArrayField(
        models.CharField(
            max_length=50, choices=EntityType.choices()
        ),
        blank=True,
        default=EntityType.default_entities,
    )

    # ---- sold in parts (see products/units.py) ----
    # e.g. a 750 ml bottle sold by the 25 ml tot, a 50 kg bag sold by the kg,
    # a tray of 30 eggs sold per egg. Stock stays in whole units plus the
    # content left in the opened unit.
    sold_in_parts = models.BooleanField(default=False)
    measure = models.CharField(max_length=10, choices=(("VOLUME", "Volume (ml)"), ("MASS", "Mass (g)"), ("COUNT", "Count (pieces)")), null=True, blank=True)
    content_per_unit = models.DecimalField(max_digits=14, decimal_places=3, default=0, help_text="What one whole unit holds, in ml / g / pieces")
    part_size = models.DecimalField(max_digits=14, decimal_places=3, default=0, help_text="One part, in ml / g / pieces")
    part_label = models.CharField(max_length=32, null=True, blank=True, help_text="e.g. tot, kg, egg, glass")
    # How many parts one unit gives, set on the product (e.g. 30 tots in a 750 ml bottle). The
    # rule everywhere it is sold — shops, wholesalers, bars, restaurants, hotels; part_size is
    # worked out from it (content_per_unit / parts_in_unit).
    parts_in_unit = models.PositiveSmallIntegerField(null=True, blank=True, help_text="e.g. 30 tots per bottle")

    class Meta:
        verbose_name_plural = "products"
        constraints = [
            models.UniqueConstraint(
                fields=["manufacturer", "title", "units_per_pack"],
                name="Unique names for products by a manufacturer",
            ),
        ]

    # ---------------------------------------------------------
    # FK helpers
    # ---------------------------------------------------------

    @staticmethod
    def _safe_fk(model, pk):
        if not pk:
            return None
        try:
            return model.objects.filter(pk=pk).first()
        except Exception:
            return None

    def _safe_preparation(self):
        return self._safe_fk(
            Preparation, self.preparation_id
        )

    def _safe_manufacturer(self):
        return self._safe_fk(
            Entities, self.manufacturer_id
        )

    # ---------------------------------------------------------
    # Display helpers
    # ---------------------------------------------------------

    def __str__(self):
        prep = self._safe_preparation()
        if prep is None:
            return self.title or ""
        return f"{prep.title} - {self.title}"

    def product_name(self):
        prep = self._safe_preparation()
        if prep is None:
            return self.title or ""
        return f"{prep.title} - {self.title}"

    @property
    def check_is_drug(self):
        return self.preparation_id is not None

    @property
    def effective_supply_class(self):
        if self.supply_class:
            return self.supply_class
        return "POM" if (self.preparation_id and self.is_pom) else "OTC"

    @property
    def effective_use_domain(self):
        if self.use_domain:
            return self.use_domain
        return "HUMAN" if self.preparation_id else "GENERAL"

    # ---------------------------------------------------------
    # Save override
    # ---------------------------------------------------------

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()

        manufacturer = self._safe_manufacturer()
        if manufacturer is not None and manufacturer.country_id:
            self.origin_country_id = manufacturer.country_id

        if self.supply_class:
            self.is_pom = self.supply_class in ("POM", "CONTROLLED")

        if self.tax_code:
            self.tax_code = self.tax_code.strip().upper()[:1]
            self.is_vatable = "true" if self.tax_code in ("B", "E") else "false"

        super().save(*args, **kwargs)

    objects = ProductsManager()


# Ready-made size lists for Products.size_scale.
SIZE_SCALE_VALUES = {
    "CLOTHING": ["XS", "S", "M", "L", "XL", "XXL", "XXXL"],
    "SHOES_EU": [str(n) for n in range(35, 48)],
    "WAIST": [str(n) for n in range(28, 44, 2)],
    "KIDS": ["0-3M", "3-6M", "6-12M", "1-2Y", "3-4Y", "5-6Y", "7-8Y", "9-10Y", "11-12Y", "13Y"],
    "ONE_SIZE": ["One size"],
    "CUSTOM": [],
}


class ProductVariant(models.Model):
    """
    One size / colour of a generic product (boutiques: clothes, shoes, bags).

    Shared by every shop, like the product itself: no price and no stock here.
    A shop prices and stocks each variant as its own stock line
    (retailers.RetailerReceipts.variant), so a size can sell for more (XXL) and runs
    out on its own. The variant's barcode / SKU scans straight to it at the till.
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    product = models.ForeignKey(Products, related_name="variants", on_delete=models.CASCADE)
    size = models.CharField(max_length=30, blank=True, default="")
    color = models.CharField(max_length=40, blank=True, default="")
    color_hex = models.CharField(max_length=9, blank=True, default="")
    sku = models.CharField(max_length=64, blank=True, default="", db_index=True)
    bar_code = models.CharField(max_length=64, blank=True, default="", db_index=True)
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    owner = models.ForeignKey(Users, related_name="product_variants_created", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["product", "color", "sort_order", "size"]
        constraints = [
            models.UniqueConstraint(fields=["product", "size", "color"], name="one_variant_per_size_colour"),
        ]

    @property
    def label(self):
        return " / ".join(x for x in (self.size, self.color) if x) or "Standard"

    def save(self, *args, **kwargs):
        self.size = (self.size or "").strip().upper()
        self.color = (self.color or "").strip().title()
        super().save(*args, **kwargs)
        if not self.product.has_variants:
            Products.objects.filter(pk=self.product_id).update(has_variants=True)

    def __str__(self):
        return f"{self.product.title} — {self.label}"


class StockKeepingUnit(EntityRelatedModel):
    """
    A business's SKU: one thing it sells (product + size / colour, + pack for manufacturers),
    whatever deliveries it came in. It sits between the shared catalogue and the stock lines
    (deliveries: batch, expiry, cost, quantity):

        Product -> ProductVariant -> StockKeepingUnit (this business) -> stock lines
                                     RetailerReceipts / WholesalerReceipts /
                                     DistributorReceipts / ManufacturerBatches (.sku)

    Every stock line is linked to its SKU on save (products/skus.py); `manage.py backfill_skus`
    links old lines. The SKU holds what belongs to the item, not to a delivery:
      selling_price  the one shelf price. Copied to every line of the SKU (lines keep working
                     for the till / orders); a delivery or edit with a new price updates it.
      part_price     sold in parts (a tot of a 750 ml bottle, a kg of a 50 kg bag): the one
                     price of a part, kept the same way. Parts are always poured / weighed
                     from the line with the open unit (products/skus.open_line).
      reorder_level  restock alert when the SKU's total stock falls to it.
      is_listed      offered to buyers (online shop / B2B marketplaces); is_active = sold at all.
    Buyers order a SKU and the server takes stock from its lines, the one expiring first
    (else the oldest) first: products/skus.allocate.
    """

    TIERS = (("RETAILER", "Shop"), ("WHOLESALER", "Wholesaler"), ("DISTRIBUTOR", "Distributor"), ("MANUFACTURER", "Manufacturer"))

    product = models.ForeignKey(Products, related_name="skus", on_delete=models.PROTECT)
    variant = models.ForeignKey(ProductVariant, related_name="skus", on_delete=models.PROTECT, null=True, blank=True)
    # Manufacturers sell by the unit of issue: a carton of 24 and a carton of 12 are different
    # SKUs ("CARTONX24"). Blank at the other tiers (they count single units).
    pack = models.CharField(max_length=30, blank=True, default="")
    tier = models.CharField(max_length=12, choices=TIERS, db_index=True)
    # The business's own code, e.g. MSFC-7Q2-32-NAV: generated, editable.
    code = models.CharField(max_length=40)
    selling_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    part_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    # A price for a particular unit of the product's ladder, when it isn't simply a multiple
    # (a carton cheaper than 12 bottles): {"CARTON": "1150.00"} (products/ladder.rung_price).
    unit_prices = models.JSONField(default=dict, blank=True)
    reorder_level = models.PositiveIntegerField(default=0)
    is_listed = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["entity", "code"]
        constraints = [
            models.UniqueConstraint(fields=["entity", "product", "pack"], condition=models.Q(variant__isnull=True), name="uniq_sku_product"),
            models.UniqueConstraint(fields=["entity", "product", "variant", "pack"], condition=models.Q(variant__isnull=False), name="uniq_sku_variant"),
            models.UniqueConstraint(fields=["entity", "code"], name="uniq_sku_code"),
        ]

    @property
    def label(self):
        bits = [self.product.title]
        if self.variant_id:
            bits.append(self.variant.label)
        if self.pack:
            bits.append(self.pack)
        return " — ".join(bits)

    def __str__(self):
        return f"{self.code} ({self.entity_id})"


class ProductUnit(models.Model):
    """
    One rung of a product's unit ladder (products/ladder.py): the base unit (base_qty 1: a tot,
    a kg, a tablet, a piece) and the units that hold whole numbers of it (bottle = 30 tots,
    bag = 50 kg, carton = 360 tots). One rung is the stock unit (what a stock line counts).
    Unit of receipt / unit of issue anywhere = one of these rungs.
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    product = models.ForeignKey(Products, related_name="unit_rungs", on_delete=models.CASCADE)
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=30)
    plural = models.CharField(max_length=32, blank=True, default="")
    base_qty = models.PositiveIntegerField(default=1)
    is_stock_unit = models.BooleanField(default=False)
    can_sell = models.BooleanField(default=True)
    can_buy = models.BooleanField(default=True)
    # Each packaging level can carry its own barcode (the carton's, the bottle's).
    bar_code = models.CharField(max_length=64, blank=True, default="", db_index=True)
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["product", "base_qty"]
        constraints = [
            models.UniqueConstraint(fields=["product", "code"], name="uniq_product_unit_code"),
            models.UniqueConstraint(fields=["product", "base_qty"], name="uniq_product_unit_size"),
        ]

    def __str__(self):
        return f"{self.product_id} {self.name} = {self.base_qty}"


class StockMovement(EntityRelatedModel):
    """
    One change to a stock line (products/movements.py), for shops, wholesalers, distributors
    and manufacturers: quantity in BASE units of the product's ladder (tots, kg, tablets,
    pieces; + in, − out) and the line's balance after it. Written on every save that changes
    a line's quantity; never edited.
    """

    TIERS = (("RETAILER", "Shop"), ("WHOLESALER", "Wholesaler"), ("DISTRIBUTOR", "Distributor"), ("MANUFACTURER", "Manufacturer"))
    KINDS = (
        ("OPENING", "Opening balance"), ("RECEIPT", "Received"), ("ISSUE", "Sold / issued"),
        ("RESTORE", "Put back (cancelled)"), ("RETURN", "Returned"), ("COUNT", "Stock count"),
        ("ADJUST", "Adjustment"), ("WASTE", "Waste / damage"), ("TRANSFER", "Transfer"), ("EDIT", "Edited"),
        ("USE", "Used (kitchen / service)"),
    )

    tier = models.CharField(max_length=12, choices=TIERS, db_index=True)
    product = models.ForeignKey(Products, related_name="stock_movements", on_delete=models.PROTECT)
    variant = models.ForeignKey(ProductVariant, related_name="stock_movements", on_delete=models.SET_NULL, null=True, blank=True)
    sku = models.ForeignKey(StockKeepingUnit, related_name="stock_movements", on_delete=models.SET_NULL, null=True, blank=True)
    # The stock line (delivery) that moved: "retailers.RetailerReceipts" + its id.
    line_model = models.CharField(max_length=60)
    line_id = models.CharField(max_length=64, db_index=True)
    batch = models.CharField(max_length=100, blank=True, default="")
    kind = models.CharField(max_length=10, choices=KINDS, db_index=True)
    quantity = models.DecimalField(max_digits=16, decimal_places=3)  # base units, signed
    balance = models.DecimalField(max_digits=16, decimal_places=3)   # the line's base units after
    description = models.CharField(max_length=120, blank=True, default="")  # "+2 bottles", "−3 tots"
    reference = models.CharField(max_length=80, blank=True, default="")      # order / count number
    note = models.CharField(max_length=200, blank=True, default="")
    ref_model = models.CharField(max_length=60, blank=True, default="")
    ref_id = models.CharField(max_length=64, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["entity", "product", "created"]), models.Index(fields=["entity", "sku", "created"])]

    def __str__(self):
        return f"{self.kind} {self.quantity} {self.product_id}"


class DemoRecord(models.Model):
    """
    Everything `manage.py load_demo_data` created, so `load_demo_data --purge` removes the
    demo data exactly (core/demo.py) and nothing real.
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE)
    object_id = models.CharField(max_length=64, db_index=True)
    entity = models.ForeignKey("authentication.Entities", related_name="demo_records", on_delete=models.CASCADE, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Demo records"
        constraints = [models.UniqueConstraint(fields=["content_type", "object_id"], name="uniq_demo_record")]

    def __str__(self):
        return f"{self.content_type.model} {self.object_id}"
