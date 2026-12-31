from django.contrib import admin

from aiconsole.models import ConsoleChat, ConsoleFile, ConsoleTurn, UserTokenLedger, UserTokenLot, UserTokenWallet


@admin.register(UserTokenWallet)
class UserTokenWalletAdmin(admin.ModelAdmin):
    list_display = ("user", "balance", "has_topped_up", "updated")
    search_fields = ("user__email",)
    raw_id_fields = ("user",)


@admin.register(UserTokenLedger)
class UserTokenLedgerAdmin(admin.ModelAdmin):
    list_display = ("created", "user", "kind", "tokens", "balance_after", "note")
    list_filter = ("kind",)
    raw_id_fields = ("user", "wallet", "payment")


@admin.register(UserTokenLot)
class UserTokenLotAdmin(admin.ModelAdmin):
    list_display = ("wallet", "tokens", "left", "created", "expires_at", "expired_tokens")
    readonly_fields = [f.name for f in UserTokenLot._meta.fields]


@admin.register(ConsoleChat)
class ConsoleChatAdmin(admin.ModelAdmin):
    list_display = ("updated", "user", "title", "tier", "turns", "tokens_charged")
    raw_id_fields = ("user",)
    exclude = ("transcript",)


@admin.register(ConsoleTurn)
class ConsoleTurnAdmin(admin.ModelAdmin):
    list_display = ("created", "user", "tier", "payer", "status", "model", "web_searches", "cost_usd", "tokens_charged")
    list_filter = ("status", "tier", "payer")
    raw_id_fields = ("user", "chat", "entity")


@admin.register(ConsoleFile)
class ConsoleFileAdmin(admin.ModelAdmin):
    list_display = ("created", "user", "origin", "kind", "name", "size", "deleted")
    list_filter = ("origin", "kind", "deleted")
    raw_id_fields = ("user", "chat")
