from django.contrib import admin

from rides import models

admin.site.register(models.RideSettings)
admin.site.register(models.ServiceArea)


@admin.register(models.Rider)
class RiderAdmin(admin.ModelAdmin):
    list_display = ("user", "status", "online", "licence_expiry", "insurance_expiry")
    list_filter = ("status", "online")
    raw_id_fields = ("user", "reviewed_by", "passport_confirmed_by")


@admin.register(models.Ride)
class RideAdmin(admin.ModelAdmin):
    # Routes are opened from the Boda rides page only, where each look is recorded.
    list_display = ("code", "status", "plate", "fare", "method", "created")
    list_filter = ("status", "method")
    search_fields = ("code", "plate")
    raw_id_fields = ("passenger", "rider", "vehicle", "sacco")
