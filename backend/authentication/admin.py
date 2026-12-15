from authentication.pii import MaskedUserAdminMixin, PiiAdminSearchMixin
from django.contrib import admin
from . import models

# Register your models here.
from .models import (
    Categories,
    Cadres,
    Constituencies,
    Counties,
    Entities,
    Roles,
    Users,
    UserImages,
    UserDocuments,
    EntityDocuments,
    EntityBranches,
    EntityImages,
    EntityLogos,
    EntityLicences,
    ReferenceNumbers,
    Clusters,
    Plans,
    YearLetters,
    DocumentNumbers,
    Towns,
    Departments,Branches
  
)

# admin.site.register(Entities)
admin.site.register(Clusters)
admin.site.register(models.Agents)
# admin.site.register(Roles)
admin.site.register(Cadres)
admin.site.register(UserImages)

admin.site.register(EntityImages)
admin.site.register(EntityLogos)

admin.site.register(models.DependantImages)
admin.site.register(models.Locations)
admin.site.register(models.SubLocations)
admin.site.register(models.Villages)
admin.site.register(models.EntityDocuments)




@admin.register(Users)
class UsersAdmin(MaskedUserAdminMixin, admin.ModelAdmin):
    # Names, phone and email are encrypted and shown masked (authentication/pii.py).
    list_display = (
        "id",
        "entity",
        "masked_first_name",
        "masked_last_name",
        "masked_phone",
        "masked_email",
        "is_jp_profile_updated",
        "phone_otp_verified",
        "is_verified",
        "is_agent",
        "created_at",
        "updated_at"
      
    )
    list_filter = ("entity",)  # names / phone / email are encrypted: search instead
    search_fields = ("phone","first_name","last_name")
    # list_per_page = 20

    # This will help you to disbale add functionality
    def has_add_permission(self, request):
        return False

    # This will help you to disable delete functionaliyt
    def has_delete_permission(self, request, obj=None):
        return True


@admin.register(Departments)
class DepartmentsAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "entity",
        "title",
        # "department_type",
        "description",
        "owner",
        "created",
        "updated"
    )
    list_filter = (
        "entity",
        "owner",
    )
    search_fields = ("title",)


@admin.register(models.Dependants)
class DependantsAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "county",
        "first_name",
        "last_name",
        "gender",
        "relationship",
        "owner",
        "created",
        "updated"
    )
    list_filter = (
        "gender",
        "owner",
    )
    search_fields = ("first_name","last_name")

@admin.register(models.Organizations)
class OrganizationsAdmin(admin.ModelAdmin):
    list_display = (
        "organization_type",
        "title",
        "description",
        "owner",
        "created",
        "updated"
    )
    list_filter = (
        "organization_type",
        "owner",
    )
    search_fields = ("title",)


@admin.register(models.Divisions)
class DivisionsAdmin(admin.ModelAdmin):
    list_display = ("name", "code", "organization", "is_active", "created")
    list_filter = ("is_active", "organization")
    search_fields = ("name", "code", "organization__title")



@admin.register(EntityLicences)
class EntityLicencesAdmin(admin.ModelAdmin):
    list_display = (
        "entity",
        "owner",
        "created",
        "updated"
    )
    list_filter = (
        "entity",
        "owner",
    )
    search_fields = ("title",)

@admin.register(Roles)
class RolesAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "entity",
        "value",
        "title",
    )
    list_filter = (
        "entity",
        "title",
    )
    search_fields = ("title",)
    # list_per_page = 20

    # This will help you to disbale add functionality
    def has_add_permission(self, request):
        return True

    # This will help you to disable delete functionaliyt
    def has_delete_permission(self, request, obj=None):
        return True


@admin.register(Entities)
class EntitiesAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "owner",
        "entity_code",
        "town",
        "road",
        "country",
        "is_verified",
        "entity_type",
        "entity_ownership",
        "monthly_subscription"
    )
    list_filter = ("title",)
    search_fields = ("title",)
    list_per_page = 20

    # This will help you to disbale add functionality
    def has_add_permission(self, request):
        return True

    # This will help you to disable delete functionaliyt
    def has_delete_permission(self, request, obj=None):
        return True


# @admin.register(EntityCollectionAccounts)
# class EntityCollectionAccountsAdmin(admin.ModelAdmin):
#     list_display = ('entity', "account_number", 'account_provider', "account_type",
#                     "is_verified", "is_active", "consumer_key", "consumer_code", "consumer_secret")
#     list_filter = ('account_number', 'account_type')
#     search_fields = ('account_number', )
#     # list_per_page = 20

#     # This will help you to disbale add functionality
#     def has_add_permission(self, request):
#         return True

#     # This will help you to disable delete functionaliyt
#     def has_delete_permission(self, request, obj=None):
#         return True


@admin.register(Plans)
class PlansAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "registration_fee",
        "subscription",
        "subscription_frequency",
        "duration_in_days",
        "is_active",
        "owner",
        "created",
    )
    list_filter = ("title", "registration_fee", "owner")
    search_fields = ("title",)


@admin.register(EntityBranches)
class EntityBranchesAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "entity",
    
        "created",
    )
    list_filter = ("title",  "entity")
    search_fields = ("title",)
@admin.register(Branches)
class BranchesAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "entity",
    
        "created",
    )
    list_filter = ("title",  "entity")
    search_fields = ("title",)

@admin.register(ReferenceNumbers)
class ReferenceNumbersAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "reference_number",
        "is_used",
        "owner",
        "created",
    )
    list_filter = ("reference_number", "is_used", "owner")
    search_fields = ("reference_number",)


@admin.register(UserDocuments)
class UserDocumentsAdmin(admin.ModelAdmin):
    list_display = (
        "document_number",
        "document_type",
        "owner",
        "is_verified",
        "created",
    )
    list_filter = ("document_number", "is_verified")
    search_fields = ("document_number",)


@admin.register(Towns)
class TownsAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "county",
        "abbreviation",
        "is_city",
        "created",
        "updated",
    )
    search_fields = ("title",)

@admin.register(Counties)
class CountiesAdmin(admin.ModelAdmin):
    list_display = (
        "county_code",
        "country",
        "title",
        "description",
        "created",
        "updated",
    )
    search_fields = ("title",)

@admin.register(models.SubCounties)
class SubCountiesAdmin(admin.ModelAdmin):
    list_display = (
        "sub_county_code",
        "county",
        "title",
        "description",
        "created",
        "updated",
    )
    search_fields = ("title",)

@admin.register(Constituencies)
class ConstituenciesAdmin(admin.ModelAdmin):
    list_display = (
        "constituency_code",
        "county",
        "title",
        "description",
        "created",
        "updated",
    )
    search_fields = ("title",)
@admin.register(YearLetters)
class YearLettersAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "year",
        "letter",
        "created",
        "updated",
    )
    search_fields = ("year",)


@admin.register(DocumentNumbers)
class DocumentNumbersAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "document",
        "document_number",
        "reference_number",
        "created",
        "updated",
    )
    search_fields = ("year",)

@admin.register(Categories)
class CategoriesAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "icon",
        "category_class",
        "icon_category",
        "description",
        "created",
        "updated",
    )
    search_fields = ("title",)

@admin.register(models.AccessLogs)
class AccessLogsAdmin(admin.ModelAdmin):
    list_display = ("created", "ip", "method", "endpoint", "app", "action", "source", "status_code", "duration_ms", "user_label", "entity_title")
    list_filter = ("source", "app", "method", "status_code")
    search_fields = ("ip", "endpoint", "action", "app", "user_label", "entity_title", "client_route")
    date_hierarchy = "created"
    readonly_fields = [f.name for f in models.AccessLogs._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(models.UserSessions)
class UserSessionsAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    list_display = ("created", "user", "source", "device", "ip", "last_seen_at", "ended_at", "end_reason")
    list_filter = ("source", "end_reason")
    search_fields = ("user__email", "user__phone", "ip", "device")
    date_hierarchy = "created"
    readonly_fields = [f.name for f in models.UserSessions._meta.fields]

    def has_add_permission(self, request):
        return False


@admin.register(models.AgentCommissions)
class AgentCommissionsAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    list_display = ("created", "agent", "entity", "payment_amount", "percentage", "amount", "platform_amount", "status", "paid_at")
    list_filter = ("status",)
    search_fields = ("agent__user__email", "agent__user__phone", "entity__title", "subscription_payment__reference_number")
    date_hierarchy = "created"
    readonly_fields = ("agent", "entity", "subscription_payment", "payment_amount", "percentage", "amount", "platform_amount", "created", "updated")


@admin.register(models.AgentOnboarders)
class AgentOnboardersAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    """View only: agents manage their own onboarders (authentication/agents.py, agents/me)."""

    list_display = ("user", "agent", "is_active", "is_blacklisted", "created")
    list_filter = ("is_active", "is_blacklisted")
    search_fields = ("user__email", "user__phone", "user__first_name", "user__last_name")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(models.EntityOnboardings)
class EntityOnboardingsAdmin(admin.ModelAdmin):
    list_display = ("entity", "agent", "monthly_subscription", "subscription_start", "stock_take_help", "stock_take_persons", "stock_take_daily_rate", "stock_take_days", "stock_take_status", "created")
    list_filter = ("subscription_start", "stock_take_help", "stock_take_status")
    search_fields = ("entity__title",)
    filter_horizontal = ("onboarders",)


@admin.register(models.UserPhones)
class UserPhonesAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    """Additional phone numbers (authentication/utils/extra_phones.py)."""
    list_display = ("user", "label", "verified_at", "created")
    list_filter = ("verified_at",)
    readonly_fields = ("code_hash", "attempts", "sms_sent_at", "verified_at", "code_expires_at")
    raw_id_fields = ("user",)


@admin.register(models.UserPhoneOtpLogs)
class UserPhoneOtpLogsAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    """Every OTP event for additional phones: read-only audit trail."""
    list_display = ("created", "user", "event", "detail", "ip")
    list_filter = ("event",)
    raw_id_fields = ("user", "user_phone")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(models.ShopDevices)
class ShopDevicesAdmin(admin.ModelAdmin):
    # Desktops a business's admin approved as its shop desktop (works offline; billing.can_work_offline).
    list_display = ("entity", "label", "device_id", "approved_by", "created", "revoked_at")
    list_filter = ("revoked_at",)
    raw_id_fields = ("entity", "approved_by", "revoked_by")
    search_fields = ("device_id", "label", "entity__title")
