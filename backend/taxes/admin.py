from django.contrib import admin

from taxes.models import EntityTaxProfile, TaxInvoices


@admin.register(EntityTaxProfile)
class EntityTaxProfileAdmin(admin.ModelAdmin):
    list_display = ("entity", "legal_form", "kra_pin", "vat_status", "vat_registered_from", "etims_mode", "updated")
    list_filter = ("legal_form", "vat_status", "etims_mode")
    search_fields = ("entity__title", "kra_pin", "registration_number")
    raw_id_fields = ("entity", "vat_checked_by", "documents_checked_by")


@admin.register(TaxInvoices)
class TaxInvoicesAdmin(admin.ModelAdmin):
    list_display = ("invoice_number", "kind", "seller", "order_kind", "gross_total", "tax_total", "issued_at", "etims_status")
    list_filter = ("kind", "order_kind", "etims_status", "seller_vat_registered")
    search_fields = ("invoice_number", "order_reference", "seller__title", "seller_kra_pin", "buyer_kra_pin")
    raw_id_fields = ("seller", "buyer", "original")
