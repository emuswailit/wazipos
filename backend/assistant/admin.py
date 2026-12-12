from django.contrib import admin

from assistant.models import AssistantChat, AssistantTurn, AssistantWatch


@admin.register(AssistantTurn)
class AssistantTurnAdmin(admin.ModelAdmin):
    list_display = ("created", "entity", "tier", "status", "model", "cost_usd", "tokens_charged", "free")
    list_filter = ("status", "tier", "free")
    readonly_fields = [f.name for f in AssistantTurn._meta.fields]


@admin.register(AssistantChat)
class AssistantChatAdmin(admin.ModelAdmin):
    list_display = ("updated", "entity", "kind", "title", "turns", "tokens_charged")
    exclude = ("transcript",)


@admin.register(AssistantWatch)
class AssistantWatchAdmin(admin.ModelAdmin):
    list_display = ("entity", "daily_check", "tier", "sms_urgent", "last_check_on", "last_result")
