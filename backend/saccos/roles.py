# saccos/roles.py
#
# What each official may do in the SACCO console. Members' own screens (their plans, payments,
# loans, welfare) are open to every member and are not listed here. Every official can open
# the console and see its pages (console.view); acting needs the permission for that action.
# The SACCO's owner, its super admins and WaziPOS staff may do everything, except that a
# SACCO's treasurer, once it collects into its own wallet, has only the treasurer's powers (_bound_by_office). The Administrator
# role (an official) assigns and removes other people's roles.
#
# One table to change when the SACCO's by-laws split duties differently (NIF SACCO, 2026-12-21).
# The app reads each official's permissions from MySaccoConsoles and shows only what they may use.

from saccos.models import SaccoOfficers

R = SaccoOfficers.Role

PERMISSIONS = {
    "console.view": "See the console: dashboard, members, applications, loans, collections, welfare, officials",
    "members.manage": "Add, deactivate and reactivate members; set membership numbers",
    "members.decide": "Approve or reject membership applications and requests to join",
    # Loans are decided by the loans committee's vote, whoever its members are (saccos/committees.py). This
    # permission no longer lets anyone decide one; kept because apps in use still read it.
    "loans.decide": "Follow loan applications",
    "money.record": "Record payouts, repayments and savings; close welfare collections; reverse recorded payments",
    "welfare.raise": "Raise welfare collections",
    "plans.manage": "Create and change collection plans and who is in them",
    "settings.manage": "Change the SACCO profile and loan products",
    "officials.manage": "Appoint officials, set and end their terms",
    # Never the chairperson, nor a treasurer who holds the wallet (committees.cannot_change).
    "committees.manage": "Add and remove committee members after an election",
}

ROLE_PERMISSIONS = {
    R.PATRON: {"console.view"},
    R.ADMIN: {"console.view", "officials.manage", "committees.manage"},
    R.CHAIR: {"console.view", "members.manage", "members.decide", "loans.decide", "money.record", "welfare.raise", "plans.manage", "settings.manage", "officials.manage"},
    R.VICE_CHAIR: {"console.view", "members.manage", "members.decide", "loans.decide", "welfare.raise"},
    R.SECRETARY: {"console.view", "members.manage", "members.decide", "loans.decide", "welfare.raise"},
    R.ASSISTANT_SECRETARY: {"console.view", "members.manage"},
    R.TREASURER: {"console.view", "members.decide", "loans.decide", "money.record", "welfare.raise", "plans.manage"},
    R.ASSISTANT_TREASURER: {"console.view", "money.record"},
    R.ORGANISING_SECRETARY: {"console.view", "welfare.raise"},
    R.OFFICER: {"console.view"},
}
ALL = set(PERMISSIONS)

# Which permission each console action needs (actions not listed are members' own or public).
ACTION_PERMISSIONS = {
    # seeing
    "SaccoConsole": "console.view", "SaccoMembers": "console.view", "MemberStatement": "console.view",
    "SaccoJoinRequests": "console.view", "PlanDetail": "console.view", "SaccoCollections": "console.view",
    "SaccoOfficers": "console.view", "OfficerTenures": "console.view", "SaccoLoans": "console.view",
    # the wallet: seeing it. Who may ask, approve and release is checked in payments/utils/entity_wallets.py
    **{a: "console.view" for a in ("SaccoWallet", "RequestSaccoPayout", "ApproveSaccoPayout", "SendSaccoPayoutOtp",
                                   "AuthorizeSaccoPayout", "RejectSaccoPayout", "CancelSaccoPayout", "RefreshSaccoPayout")},
    **{a: "console.view" for a in ("SaccoRefundsDue", "RequestSaccoRefund", "SetSaccoWalletNumber", "StartWalletHandover", "ConfirmWalletHandover")},
    # one-off bills, and what one member owes for one period
    "SaccoBills": "console.view", "SaccoBillDetail": "console.view",
    **{a: "plans.manage" for a in ("CreateSaccoBill", "AddBillMembers", "ChangeBillLine", "EndSaccoBill", "ChangePlanLine")},
    "SaccoWelfareCases": "console.view", "WelfareCaseDetail": "console.view",
    "MembershipApplications": "console.view", "ApplicationDetail": "console.view",
    # members
    "AddSaccoMember": "members.manage", "SetSaccoMemberActive": "members.manage", "SetMembershipNumber": "members.manage",
    "DecideJoinRequest": "members.decide", "DecideApplication": "members.decide", "CheckApplicantId": "members.decide",
    # loans
    # DecideLoan and CommitteeLoans: the loans committee, checked in saccos/loans.py. PayLoan: the treasurer.
    "PayLoan": "console.view", "LoanRules": "console.view", "SaveLoanRules": "settings.manage",
    # committees (seeing them is open to every member)
    "CommitteeHistory": "console.view", "SaveSaccoCommittee": "committees.manage", "AddCommitteeMember": "committees.manage",
    "RemoveCommitteeMember": "committees.manage",
    # money
    "DisburseLoan": "money.record", "RecordLoanRepayment": "money.record", "RecordMemberSavings": "money.record",
    "AddExistingLoan": "money.record", "ReverseRecordedPayment": "money.record", "RecordPlanPayout": "money.record",
    "CloseWelfareCase": "money.record",
    # welfare
    "RaiseWelfareCase": "welfare.raise",
    # plans and settings
    "SavePlan": "plans.manage", "EnrollMember": "plans.manage", "ReorderPlan": "plans.manage", "SetupCollections": "plans.manage",
    "SaveSaccoProfile": "settings.manage", "SaveSaccoBrand": "settings.manage", "SaveLoanProduct": "settings.manage",
    # officials
    "SaveSaccoOfficer": "officials.manage", "UpdateOfficerTenure": "officials.manage", "RemoveSaccoOfficer": "officials.manage",
}


def role_of(user, sacco):
    """OWNER, SUPER_ADMIN (the SACCO's super admins and WaziPOS staff), an official's current role, or None."""
    from saccos.community import SACCO_ADMIN_ROLE

    if not user or not user.is_authenticated:
        return None
    if not user.is_staff and _bound_by_office(user, sacco):
        return _office(user, sacco)
    if sacco.owner_id == user.pk:
        return "OWNER"
    if user.is_staff or user.roles.filter(value=SACCO_ADMIN_ROLE, entity=sacco).exists():
        return "SUPER_ADMIN"
    return _office(user, sacco)


def _bound_by_office(user, sacco):
    """At a SACCO that collects into its own wallet, whoever is or was its treasurer has only the powers of the office they
    hold now, even as the SACCO's owner (the treasurer holds the wallet). Otherwise the person who
    asks for payouts and releases them could also replace the two people who authorise them."""
    from saccos.models import SaccoOfficerTenures
    from saccos.whitelabel import is_whitelabel, own_wallet

    if not own_wallet(sacco):
        return False
    if not is_whitelabel(sacco) and not SaccoOfficers.objects.filter(sacco=sacco, role=R.CHAIR).exclude(user=user).exists():
        return False  # setting up: somebody has to appoint the first chairperson
    return (SaccoOfficers.objects.filter(sacco=sacco, user=user, role=R.TREASURER).exists()
            or SaccoOfficerTenures.objects.filter(officer__sacco=sacco, officer__user=user, role=R.TREASURER).exists())


def _office(user, sacco):
    o = SaccoOfficers.objects.current().filter(sacco=sacco, user=user).first()
    if not o:
        return None
    t = o.current_tenure()
    return t.role if t else o.role


def permissions_of(user, sacco):
    role = role_of(user, sacco)
    if role in ("OWNER", "SUPER_ADMIN"):
        return set(ALL)
    return set(ROLE_PERMISSIONS.get(role, set()))


def can(user, sacco, permission):
    return permission in permissions_of(user, sacco)


def check_action(user, data, action):
    """Raises SaccoError unless the user may run this console action for the SACCO in data."""
    from saccos.community import SaccoError, _sacco

    permission = ACTION_PERMISSIONS.get(action)
    if not permission:
        return
    sacco = _sacco(data.get("sacco"))
    if can(user, sacco, permission):
        return
    allowed = [R(r).label.lower() for r, perms in ROLE_PERMISSIONS.items() if permission in perms]
    if role_of(user, sacco) is None:
        raise SaccoError("Only the sacco's officials can do this")
    raise SaccoError(f"Only the {_join(allowed)} can do this")


def _join(words):
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " or " + words[-1]
