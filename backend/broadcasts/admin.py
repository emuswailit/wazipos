from django.contrib import admin

from broadcasts.models import Broadcast, Delivery, Follow


@admin.register(Broadcast)
class BroadcastAdmin(admin.ModelAdmin):
    list_display = ("title", "entity", "status", "audience", "send_push", "send_sms", "send_email", "recipients_count", "sent_at", "scheduled_for")
    list_filter = ("status", "audience", "send_sms", "send_email")
    search_fields = ("title", "entity__title")
    readonly_fields = ("recipients_count", "push_count", "sms_count", "email_count", "sms_parts", "tokens_charged", "sent_at", "sent_by")


@admin.register(Follow)
class FollowAdmin(admin.ModelAdmin):
    list_display = ("entity", "user", "allow_push", "allow_sms", "allow_email", "consented_at", "stopped_at")
    list_filter = ("allow_push", "allow_sms", "allow_email")
    search_fields = ("entity__title",)
    raw_id_fields = ("user", "entity")


@admin.register(Delivery)
class DeliveryAdmin(admin.ModelAdmin):
    list_display = ("broadcast", "user", "reason", "pushed", "sms_sent", "emailed", "read_at", "reported_at")
    list_filter = ("reason", "pushed", "sms_sent", "emailed")
    raw_id_fields = ("broadcast", "user")
