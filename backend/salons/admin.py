from django.contrib import admin

from salons import models as sm


@admin.register(sm.SalonService)
class SalonServiceAdmin(admin.ModelAdmin):
    list_display = ("title", "entity", "price", "duration_minutes", "is_available")
    search_fields = ("title", "entity__title")


@admin.register(sm.Appointment)
class AppointmentAdmin(admin.ModelAdmin):
    list_display = ("reference", "entity", "customer_name", "starts_at", "status")
    list_filter = ("status",)
    search_fields = ("reference", "customer_name", "customer_phone", "entity__title")


@admin.register(sm.SalonInvoice)
class SalonInvoiceAdmin(admin.ModelAdmin):
    list_display = ("reference", "entity", "customer_name", "total", "status", "created")
    list_filter = ("status",)
    search_fields = ("reference", "customer_name", "entity__title")


@admin.register(sm.SalonPayment)
class SalonPaymentAdmin(admin.ModelAdmin):
    list_display = ("reference_number", "entity", "amount", "status", "is_settled", "created")
    list_filter = ("status", "is_settled")
    search_fields = ("reference_number",)


admin.site.register(sm.SalonSettings)
admin.site.register(sm.SalonStylist)
admin.site.register(sm.SalonProduct)
admin.site.register(sm.SalonStockMovement)
