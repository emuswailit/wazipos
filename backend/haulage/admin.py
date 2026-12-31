from django.contrib import admin

# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# from haulage.models import HaulOwner, HaulVehicle
from haulage.models import HaulCrew, HaulOwner, HaulVehicle, SaccoRequest


@admin.register(HaulOwner)
class HaulOwnerAdmin(admin.ModelAdmin):
    list_display = ("user", "status", "business", "parks_at", "submitted_at")
    list_filter = ("status",)
    raw_id_fields = ("user", "business", "decided_by")


@admin.register(HaulVehicle)
class HaulVehicleAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "owner", "status", "submitted_at", "decided_at")
    list_filter = ("status",)
    raw_id_fields = ("vehicle", "owner", "decided_by")


@admin.register(HaulCrew)
class HaulCrewAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "user", "role", "created")
    raw_id_fields = ("vehicle", "user")


@admin.register(SaccoRequest)
class SaccoRequestAdmin(admin.ModelAdmin):
    list_display = ("vehicle", "sacco", "status", "created", "decided_at")
    list_filter = ("status",)
    raw_id_fields = ("vehicle", "sacco", "decided_by")
