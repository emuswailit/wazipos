from django.contrib import admin

from network import models as nm


@admin.register(nm.SuperAgentProfile)
class SuperAgentProfileAdmin(admin.ModelAdmin):
    list_display = ("entity", "status", "registration_kind", "registration_number", "is_house", "submitted_at")
    list_filter = ("status", "registration_kind", "is_house")
    readonly_fields = ("certificate", "cr12")


@admin.register(nm.NetworkMembership)
class NetworkMembershipAdmin(admin.ModelAdmin):
    list_display = ("user", "role", "super_agent", "status", "grace_until", "created")
    list_filter = ("role", "status")


@admin.register(nm.EntityNetwork)
class EntityNetworkAdmin(admin.ModelAdmin):
    list_display = ("entity", "agent", "super_agent", "status", "onboarded_at", "activated_at")
    list_filter = ("status", "source")


@admin.register(nm.Earnings)
class EarningsAdmin(admin.ModelAdmin):
    list_display = ("kind", "amount", "status", "user", "super_agent", "entity", "created")
    list_filter = ("kind", "status")
    readonly_fields = [f.name for f in nm.Earnings._meta.fields]


admin.site.register(nm.PayoutCycles)
admin.site.register(nm.CyclePayouts)
admin.site.register(nm.Leads)
admin.site.register(nm.SupportVisits)
