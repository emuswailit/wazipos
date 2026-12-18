from django.contrib import admin

from socialauth.models import SocialAccount


@admin.register(SocialAccount)
class SocialAccountAdmin(admin.ModelAdmin):
    list_display = ("provider", "uid", "user", "created", "last_login_at")
    list_filter = ("provider",)
    readonly_fields = ("provider", "uid", "user", "created", "last_login_at")
