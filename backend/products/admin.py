from django.contrib import admin
from django import forms
from .models import Products, ProductImages
# 🌟 Import your EntityType Enum (adjust the import path if it's located elsewhere)
from authentication.models import EntityType 

admin.site.register(ProductImages)


# 🌟 Custom Form to override the allowed_entities field
class ProductsAdminForm(forms.ModelForm):
    allowed_entities = forms.MultipleChoiceField(
        choices=EntityType.choices(),
        widget=forms.SelectMultiple(attrs={'size': '12'}),
        required=False,
        help_text="Select the entities allowed to sell this product."
    )

    class Meta:
        model = Products
        fields = "__all__"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Pre-select the current values when editing an existing product
        if self.instance and self.instance.pk and self.instance.allowed_entities:
            self.initial['allowed_entities'] = self.instance.allowed_entities


@admin.register(Products)
class ProductsAdmin(admin.ModelAdmin):
    # 🌟 Attach the custom form
    form = ProductsAdminForm

    list_display = (
        "title",
        "category",
        "sub_category",
        "preparation",
        "packaging",
        "manufacturer",
        "units_per_pack",
        "is_pom"
    )
    list_filter = ("title", "is_pom")
    search_fields = ("title", "bar_code")
    list_per_page = 50

    # This will help you to disable add functionality (set to False to disable)
    def has_add_permission(self, request):
        return True

    # This will help you to disable delete functionality (set to False to disable)
    def has_delete_permission(self, request, obj=None):
        return True

from .models import ProductVariant


@admin.register(ProductVariant)
class ProductVariantAdmin(admin.ModelAdmin):
    list_display = ("product", "size", "color", "sku", "bar_code", "is_active")
    search_fields = ("product__title", "sku", "bar_code", "color", "size")
    list_filter = ("is_active",)


from .models import StockKeepingUnit


@admin.register(StockKeepingUnit)
class StockKeepingUnitAdmin(admin.ModelAdmin):
    list_display = ("code", "entity", "product", "variant", "pack", "tier", "created")
    list_filter = ("tier",)
    search_fields = ("code", "product__title", "entity__title")
    raw_id_fields = ("product", "variant", "entity")


from .models import StockMovement


@admin.register(StockMovement)
class StockMovementAdmin(admin.ModelAdmin):
    list_display = ("created", "entity", "product", "kind", "quantity", "balance", "description", "reference")
    list_filter = ("tier", "kind")
    search_fields = ("product__title", "reference", "line_id", "batch")
    raw_id_fields = ("product", "variant", "sku", "entity")

    def has_change_permission(self, request, obj=None):
        return False
