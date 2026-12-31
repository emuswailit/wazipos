from django.contrib import admin
from saccos.models import (
    PlanLineChanges, SaccoBillLines, SaccoBills, SaccoBrands, SaccoRefunds,
    SaccoCommittees, SaccoCommitteeSeats, SaccoLoanPayouts, SaccoLoanRules,
    ContributionPlans, PlanCycles, PlanEnrollments, SaccoContributions, SaccoJoinRequests, SaccoLoanApprovals, SaccoLoanGuarantors,
    SaccoLoanProducts, SaccoLoans, SaccoOfficers, SaccoOfficerTenures, SaccoProfiles,
)

for _m in (ContributionPlans, PlanCycles, PlanEnrollments, SaccoContributions, SaccoJoinRequests, SaccoOfficers, SaccoOfficerTenures, SaccoProfiles, SaccoBrands,
           PlanLineChanges, SaccoBills, SaccoBillLines, SaccoRefunds,
           SaccoLoanProducts, SaccoLoans, SaccoLoanGuarantors, SaccoLoanApprovals,
           SaccoCommittees, SaccoCommitteeSeats, SaccoLoanPayouts, SaccoLoanRules):
    try:
        admin.site.register(_m)
    except admin.sites.AlreadyRegistered:
        pass
from . import models

# Register your models here.
@admin.register(models.Members)
class MembersAdmin(admin.ModelAdmin):
    list_display = (
        "isActive",
        "branch",
        "user",
        "user_details",
        "updated",
        "created",
    )
    def user_details(self,obj):
        # Members imported from the register may have no account yet.
        return obj.display_name()
    

    
@admin.register(models.MemberAccounts)
class MemberAccountsAdmin(admin.ModelAdmin):
    list_display = (
        "isActive",
        "branch",
        "accountAdministrator",
        "accountNature",
        "accountType",
        "accountNumber",
        "accountName",
        "accountPhone",
        "updated",
        "created",
    )

    
@admin.register(models.SaccoMsisdns)
class SaccoMsisdnsAdmin(admin.ModelAdmin):
    list_display = (
        "isActive",
        "branch",
        "msisdn",
        "updated",
        "created",
    )