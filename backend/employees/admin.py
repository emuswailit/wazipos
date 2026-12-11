from authentication.pii import PiiAdminSearchMixin
from django.contrib import admin

from .models import Employees


class EmployeesAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "entity",
        "owner",
        "created",
        "updated",
    )


admin.site.register(Employees, EmployeesAdmin)


from .models import Adverts, JobApplications


@admin.register(Adverts)
class AdvertsAdmin(admin.ModelAdmin):
    list_display = ("title", "entity", "employment_type", "status", "vacancies", "filled", "closes", "applications_count", "created")
    list_filter = ("status", "employment_type")
    search_fields = ("title", "entity__title", "share_code")


@admin.register(JobApplications)
class JobApplicationsAdmin(PiiAdminSearchMixin, admin.ModelAdmin):
    list_display = ("applicant", "advert", "status", "years_experience", "created")
    list_filter = ("status",)
    search_fields = ("applicant__email", "advert__title", "phone")


from .models import StaffOnboarding


@admin.register(StaffOnboarding)
class StaffOnboardingAdmin(admin.ModelAdmin):
    list_display = ("first_name", "last_name", "identifier_number", "entity", "category", "status", "iprs_checked", "created")
    list_filter = ("status", "category", "iprs_checked")
    search_fields = ("first_name", "last_name", "identifier_number", "phone", "email")
    readonly_fields = ("code_hash", "iprs")
