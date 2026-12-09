from django.contrib import admin

from events.models import Event, EventParticipant


@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    list_display = ("title", "entity", "starts_at", "ends_at", "stipend_amount", "latitude", "longitude", "geofence_m", "is_active")
    search_fields = ("title", "entity__title")
    raw_id_fields = ("entity", "created_by")


@admin.register(EventParticipant)
class EventParticipantAdmin(admin.ModelAdmin):
    list_display = ("first_name", "last_name", "event", "phone", "id_number", "checked_in_at", "checked_out_at", "stipend_status")
    list_filter = ("stipend_status",)
    search_fields = ("first_name", "last_name", "phone", "id_number", "coupon_code", "event__title")
    raw_id_fields = ("event", "checked_in_by", "checked_out_by", "stipend_payout", "added_by")
