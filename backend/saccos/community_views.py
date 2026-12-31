# saccos/community_views.py
#
# POST /api/v1/saccos/community   (signed in; services in saccos/community.py)
#   Everyone (Community -> Saccos):
#     MySaccos · FindSaccos {q?} · RequestToJoin {sacco, note?} · MyJoinRequests
#     WithdrawJoinRequest {request}
#   Everyone in a sacco, member or not: riders, vehicle owners and crew too (saccos/member_home.py; own records only):
#     MemberHome {brief?} · MemberSacco {sacco} · MyStatement {sacco, from?, to?} · MyNotices {sacco}
#     MyVehicles {sacco} · MyVehicleTakings {sacco, vehicle, from_date?, to_date?}
#   Members (every action takes {sacco}):
#     SaccoPage {sacco}                     plans with what is due, arrears, rotation ahead, my payments
#     JoinPlan / LeavePlan {sacco, plan}    optional plans (mandatory ones include everyone)
#     SetPlanAutoRequest {sacco, plan, on}  scheduled payments: prepared on each due date, approved by PIN
#     PaySacco {sacco, kind: SCHEDULED, plan, cycle?, amount?} | {sacco, kind: IMPROMPTU, plan? | narrative, amount, purpose?}
#               narrative (every payment has one): REGISTRATION | SHARES | WELFARE | LOAN_REPAYMENT | OTHER
#               or {plan, until: <period>} (all up to it) · {bill, amount?}: any amount works, see saccos/billing.py
#     QuoteBills / PayBills {sacco, phone?, items: [...]}   several bills in one phone prompt
#     SetPlanReminder {sacco, plan, every: OFF | DUE | WEEKLY | DAILY, amount?}
#     AuthorizeSaccoPayment {contribution, otp} · ResendSaccoPaymentOtp {contribution} · CancelSaccoPayment {contribution}
#     RefreshSaccoPayment {contribution}
#   Officials (owner, SaccoSuperAdmin, sacco officers), every action takes {sacco}:
#     MySaccoConsoles · SaccoConsole · SaveSaccoProfile {about?, registration_number?, is_listed?, accepts_join_requests?,
#                       sacco_type?: BOSA | FOSA, registration_fee?, approvals_required?, membership_number_prefix?,
#                       bank_name?, bank_account_number?, paybill_number?, paybill_account?}
#     SaccoMembers {q?, status?: ACTIVE | INACTIVE | ALL} · MemberStatement {member}
#     AddSaccoMember {phone} · SetSaccoMemberActive {member, active} · SetMembershipNumber {member, membership_number}
#     SaccoJoinRequests {status?} · DecideJoinRequest {request, decision: APPROVE | REJECT, note?}
#     SavePlan {plan?, title, kind, frequency, amount?, cycle_start?, is_mandatory?, rotation_enabled?, is_active?, description?}
#     PlanDetail {plan, cycle?} · EnrollMember {plan, member} · ReorderPlan {plan, order: [enrollment ids]}
#     RecordPlanPayout {plan, cycle, amount, reference?} · SaccoCollections {plan?, status?, kind?}
#     Officials (saccos/officials.py): SaccoOfficers · OfficerTenures {officer?}
#     · SaveSaccoOfficer {phone, role, term_from?, term_to?, note?} · UpdateOfficerTenure {tenure, term_from?, term_to?, note?, end_reason?}
#     · RemoveSaccoOfficer {officer, term_to?, reason?}
#   Loans (saccos/loans.py, BOSA and FOSA): members LoanProducts · LoanQuote {product, amount, months, gross_salary?, net_salary?}
#     · ApplyLoan {product, amount, months, purpose, monthly_income, payout: {type: WALLET | MOBILE | BANK | TILL | PAYBILL, ...},
#       guarantors?: [{member, amount}], employer?, gross_salary?, net_salary?, repay_by?} · SubmitLoan {loan} · ChangeLoanPayout {loan, payout}
#     loans committee CommitteeLoans {status?} · DecideLoan {loan, decision, note?} (one vote each)
#     treasurer PayLoan {loan}, from the SACCO's wallet (saccos/loan_payouts.py)
#     · MyLoans · LoanDetail {loan} · CancelLoan {loan} · FindGuarantor {q} · AddLoanGuarantor {loan, member, amount}
#     · RemoveLoanGuarantor {loan, guarantor} · RespondGuarantee {loan, accept, note?}; repaid with PaySacco {sacco, loan, amount?};
#     officials SaccoLoans {status?} · DisburseLoan {loan, reference, paid_on?} (sent outside the app)
#     · LoanRules · SaveLoanRules {weights?, pass_mark?, keep_back?} (saccos/scoring.py)
#     · RecordLoanRepayment {loan, amount, reference, paid_on?, note?} · SaveLoanProduct {product?, ...}
#   Onboarding (saccos/onboarding.py), officials: RecordMemberSavings {member, amount, reference?, paid_on?, note?}
#     · AddExistingLoan {member, product, amount, months, disbursed_on, interest_rate?, balance? | already_paid?, reference?, purpose?}
#     · ReverseRecordedPayment {contribution}
#   Committees (saccos/committees.py): SaccoCommittees · CommitteeHistory {committee}
#     administrator SaveSaccoCommittee {committee?, title, kind?, is_active?} · AddCommitteeMember {committee, member, note, started_on?}
#     · RemoveCommitteeMember {seat, reason}
#   Welfare (saccos/welfare.py): members WelfareCases {sacco}, paid with PaySacco {sacco, welfare_case, method?, phone?};
#     officials RaiseWelfareCase {member, event_type? (BEREAVEMENT|ILLNESS|ACCIDENT|DISASTER|OTHER), title?, relation?, deceased_name?, date_of_death?, amount_per_member, due_on, description?}
#     · SaccoWelfareCases {status?} · WelfareCaseDetail {case} · CloseWelfareCase {case, paid_out_amount?, reference?}
#     · SetupCollections {savings_amount?, welfare_amount?} (monthly, mandatory savings — the amount is the minimum — and monthly welfare, KES 500)
#   One-off bills and one member's amount (saccos/member_bills.py): SaccoBills · SaccoBillDetail · CreateSaccoBill
#     · AddBillMembers · ChangeBillLine · EndSaccoBill · ChangePlanLine
#   The SACCO's own wallet (what to set up first is in SaccoWallet's `setup`): SaccoWallet · RequestSaccoPayout {amount, fund, payout_account} · ApproveSaccoPayout
#     · SendSaccoPayoutOtp · AuthorizeSaccoPayout · RejectSaccoPayout · CancelSaccoPayout (saccos/payouts.py)
#     · SaccoRefundsDue · RequestSaccoRefund {member, fund} (saccos/refunds.py)
#     · SetSaccoWalletNumber · StartWalletHandover · ConfirmWalletHandover (saccos/wallet_handover.py)
#   White-label sites (saccos/whitelabel.py): SaccoSession {} (who I am at this SACCO: member, role, permissions)
#     · SaveSaccoBrand {tagline?, logo_url?, primary_color?, secondary_color?, support_email?, support_phone?, terms_url?, privacy_url?}
#     On a SACCO's own site `sacco` may be left out of every action: it is that SACCO. Its public look: GET /api/v1/saccos/brand
#   PaySacco also takes method: MY_WALLET (the member's wallet -> the SACCO's own wallet, OTP) | WALLET (default, OTP) | MOBILE {phone?} (M-Pesa / Airtel prompt into the
#     collection account, settled to the sacco's payout account; follow it with RefreshSaccoPayment).

import logging

from django.http import JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, authentication_classes, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from saccos import community as sc
from saccos import billing, bills, committees, loan_payouts, loans, member_bills, member_home, officials, onboarding, payouts, refunds, scoring, wallet_handover, welfare, whitelabel
from saccos.roles import check_action

log = logging.getLogger(__name__)


class SaccoCommunityThrottle(UserRateThrottle):
    rate = "240/min"


ROUTES = {
    # "My sacco": every sacco the person belongs to, as a member, rider, vehicle owner or crew (saccos/member_home.py)
    "MemberHome": (member_home.home, "My saccos", "result"),
    "MemberSacco": (member_home.page, "My sacco", "page"),
    "MyStatement": (member_home.statement, "Your statement", "statement"),
    "MyVehicles": (member_home.vehicles, "Your vehicles", "result"),
    "MyVehicleTakings": (member_home.takings, "Takings", "takings"),
    "MyNotices": (member_home.notices, "Notices", "result"),
    "MySaccos": (sc.my_saccos, "My saccos", "result"),
    "FindSaccos": (sc.find_saccos, "Saccos", "result"),
    "RequestToJoin": (sc.request_to_join, "Request sent to the sacco", "request"),
    "MyJoinRequests": (sc.my_join_requests, "My requests", "result"),
    "WithdrawJoinRequest": (sc.withdraw_request, "Request withdrawn", "request"),
    "SaccoPage": (sc.sacco_page, "Sacco", "page"),
    "JoinPlan": (sc.join_plan, "You joined the plan", "enrollment"),
    "LeavePlan": (sc.leave_plan, "You left the plan", "result"),
    "SetPlanAutoRequest": (sc.set_auto_request, "Scheduled payments updated", "enrollment"),
    "MyBills": (bills.my_bills, "Your bills", "result"),
    "PaymentQuote": (bills.quote, "Fee", "quote"),
    # Several bills, small parts and months ahead in one prompt (saccos/billing.py)
    "QuoteBills": (billing.quote_bills, "What you will pay", "quote"),
    "PayBills": (billing.pay_bills, "Check your phone and enter your mobile money PIN", "payment"),
    "SetPlanReminder": (billing.set_reminder, "Reminder saved", "enrollment"),
    # One-off bills for chosen members, and one member's amount (saccos/member_bills.py)
    "SaccoBills": (member_bills.sacco_bills, "Bills", "result"),
    "SaccoBillDetail": (member_bills.detail, "Bill", "bill"),
    "CreateSaccoBill": (member_bills.create, "Bill sent to the members", "bill"),
    "AddBillMembers": (member_bills.add_members, "Members added to the bill", "bill"),
    "ChangeBillLine": (member_bills.change_line, "Amount changed", "bill"),
    "EndSaccoBill": (member_bills.end, "Bill updated", "bill"),
    "ChangePlanLine": (member_bills.change_plan_line, "Amount changed", "line"),
    # Money owed back to members (saccos/refunds.py) and a new treasurer (saccos/wallet_handover.py)
    "SaccoRefundsDue": (refunds.refunds_due, "Refunds due", "result"),
    "RequestSaccoRefund": (refunds.request, "Refund requested. The chairperson and the secretary have been told.", "payout"),
    "SetSaccoWalletNumber": (wallet_handover.set_number, "Saved", "handover"),
    "StartWalletHandover": (wallet_handover.start, "Code sent to the sacco's number", "handover"),
    "ConfirmWalletHandover": (wallet_handover.confirm, "You now hold the sacco's wallet", "handover"),
    # The SACCO's wallet: treasurer asks, chairperson and secretary authorise, treasurer releases (saccos/payouts.py)
    "SaccoWallet": (payouts.wallet, "Wallet", "wallet"),
    "RequestSaccoPayout": (payouts.request, "Payout requested. The chairperson and the secretary have been told.", "payout"),
    "ApproveSaccoPayout": (payouts.approve, "Payout authorised", "payout"),
    "SendSaccoPayoutOtp": (payouts.send_otp, "OTP sent", "payout"),
    "AuthorizeSaccoPayout": (payouts.authorize, "Payout sent to the bank", "payout"),
    "RejectSaccoPayout": (payouts.reject, "Payout rejected", "payout"),
    "CancelSaccoPayout": (payouts.cancel, "Payout cancelled", "payout"),
    "RefreshSaccoPayout": (payouts.refresh, "Payout", "payout"),
    "PaySacco": (sc.pay, "Enter the OTP sent to your phone to pay", "contribution"),
    "AuthorizeSaccoPayment": (sc.authorize, "Payment sent", "contribution"),
    "CancelSaccoPayment": (sc.cancel, "Payment cancelled", "contribution"),
    "ResendSaccoPaymentOtp": (sc.resend_otp, "OTP sent", "contribution"),
    "RefreshSaccoPayment": (sc.refresh, "Payment", "contribution"),
    "MySaccoConsoles": (sc.my_consoles, "Saccos you run", "result"),
    "SaccoConsole": (sc.console, "Sacco", "console"),
    "SaccoSession": (whitelabel.session, "Session", "session"),
    "SaveSaccoBrand": (whitelabel.save_brand, "Look saved", "brand"),
    "SaveSaccoProfile": (sc.save_profile, "Sacco details saved", "sacco"),
    "SaccoMembers": (sc.members, "Members", "result"),
    "MemberStatement": (sc.member_statement, "Statement", "statement"),
    "AddSaccoMember": (sc.add_member, "Member added", "member"),
    "SetSaccoMemberActive": (sc.set_member_active, "Member updated", "member"),
    "SetMembershipNumber": (sc.set_member_number, "Membership number saved", "member"),
    "SaccoJoinRequests": (sc.join_requests, "Requests to join", "result"),
    "DecideJoinRequest": (sc.decide_request, "Request decided", "request"),
    "SavePlan": (sc.save_plan, "Plan saved", "plan"),
    "PlanDetail": (sc.plan_detail, "Plan", "plan"),
    "EnrollMember": (sc.enroll_member, "Member added to the plan", "enrollment"),
    "ReorderPlan": (sc.reorder, "Rotation order saved", "result"),
    "RecordPlanPayout": (sc.record_payout, "Payout recorded", "cycle"),
    "SaccoCollections": (sc.collections, "Payments", "result"),
    "SaccoOfficers": (officials.officers, "Officers", "result"),
    "OfficerTenures": (officials.tenures, "Terms in office", "result"),
    "UpdateOfficerTenure": (officials.update_tenure, "Term updated", "tenure"),
    "SaveSaccoOfficer": (officials.save_officer, "Officer saved. They see the Sacco console after signing in again.", "officer"),
    "RemoveSaccoOfficer": (officials.remove_officer, "Officer removed", "result"),
    # Loans, BOSA and FOSA (saccos/loans.py)
    "LoanProducts": (lambda u, d: loans.products(u, d), "Loans", "result"),
    "LoanQuote": (lambda u, d: loans.quote(u, d), "Loan quote", "quote"),
    "ApplyLoan": (lambda u, d: loans.apply(u, d), "Loan application sent", "loan"),
    "MyLoans": (lambda u, d: loans.mine(u, d), "My loans", "result"),
    "LoanDetail": (lambda u, d: loans.detail(u, d), "Loan", "loan"),
    "CancelLoan": (lambda u, d: loans.cancel(u, d), "Loan application cancelled", "loan"),
    "FindGuarantor": (lambda u, d: loans.find_guarantor(u, d), "Members", "result"),
    "AddLoanGuarantor": (lambda u, d: loans.add_guarantor(u, d), "Guarantor asked", "loan"),
    "RemoveLoanGuarantor": (lambda u, d: loans.remove_guarantor(u, d), "Guarantor removed", "loan"),
    "RespondGuarantee": (lambda u, d: loans.respond(u, d), "Thank you, your answer was sent", "loan"),
    "SaccoLoans": (lambda u, d: loans.sacco_loans(u, d), "Loans", "result"),
    "DecideLoan": (lambda u, d: loans.decide(u, d), "Vote saved", "loan"),
    "CommitteeLoans": (loans.committee_loans, "Loans to vote on", "result"),
    "SubmitLoan": (loans.submit, "Sent to the loans committee", "loan"),
    "ChangeLoanPayout": (loans.change_payout, "Payout details saved", "loan"),
    "LoanBanks": (loan_payouts.banks, "Banks", "result"),
    "PayLoan": (loan_payouts.pay, "Payment started. The officials who authorise it have been told.", "payout"),
    "LoanRules": (scoring.loan_rules, "Loan rules", "rules"),
    "SaveLoanRules": (scoring.save_rules, "Loan rules saved", "rules"),
    # Committees drawn from the members (saccos/committees.py)
    "SaccoCommittees": (committees.committees, "Committees", "result"),
    "CommitteeHistory": (committees.history, "Committee history", "result"),
    "SaveSaccoCommittee": (committees.save, "Committee saved", "committee"),
    "AddCommitteeMember": (committees.add_member, "Added to the committee", "committee"),
    "RemoveCommitteeMember": (committees.remove_member, "Removed from the committee", "committee"),
    "DisburseLoan": (lambda u, d: loans.disburse(u, d), "Payout recorded", "loan"),
    "RecordLoanRepayment": (lambda u, d: loans.record_repayment(u, d), "Repayment recorded", "loan"),
    "SaveLoanProduct": (lambda u, d: loans.save_product(u, d), "Loan product saved", "product"),
    # Onboarding: existing savings and loans from before the app (saccos/onboarding.py)
    "RecordMemberSavings": (lambda u, d: onboarding.record_savings(u, d), "Savings recorded", "result"),
    "AddExistingLoan": (lambda u, d: onboarding.add_existing_loan(u, d), "Existing loan added", "loan"),
    "ReverseRecordedPayment": (lambda u, d: onboarding.reverse_recorded(u, d), "Payment reversed", "result"),
    # Welfare collections and standard plans (saccos/welfare.py)
    "WelfareCases": (lambda u, d: welfare.my_cases(u, d), "Welfare", "result"),
    "RaiseWelfareCase": (lambda u, d: welfare.raise_case(u, d), "Welfare collection raised. Members have been told.", "case"),
    "SaccoWelfareCases": (lambda u, d: welfare.cases(u, d), "Welfare collections", "result"),
    "WelfareCaseDetail": (lambda u, d: welfare.case_detail(u, d), "Welfare collection", "case"),
    "CloseWelfareCase": (lambda u, d: welfare.close_case(u, d), "Welfare collection closed", "case"),
    "SetupCollections": (lambda u, d: welfare.setup_collections(u, d), "Monthly savings set up", "plan"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([SaccoCommunityThrottle])
def saccoCommunityAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        data = whitelabel.pin(request, data)  # on a SACCO's own site: that SACCO only
        check_action(request.user, data, action)  # officials' permissions by role (saccos/roles.py)
        return custom_success_message(0, message, whitelabel.only_site(request, action, fn(request.user, data)), key)
    except sc.SaccoError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001 - last line of defence
        log.exception("sacco community %s failed for %s", action, getattr(request.user, "pk", None))
        try:
            from utils.logging import create_log

            create_log("error", f"Sacco community {action} failed: {e}")
        except Exception:
            pass
        return JsonResponse({"response_code": 1, "response_message": "Server problem", "errors": ["Something went wrong on our side. Please try again shortly."]}, status=500)


class SaccoBrandThrottle(AnonRateThrottle):
    rate = "60/min"


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
@renderer_classes([JSONRenderer])
@throttle_classes([SaccoBrandThrottle])
def saccoBrandAPIView(request):
    """GET /api/v1/saccos/brand (no sign-in): the name, colours, logo and contacts of the SACCO whose
    site is calling, or of ?sacco=<code or id>. White-label SACCOs only (saccos/whitelabel.py)."""
    wanted = request.query_params.get("sacco")
    sacco = whitelabel.by_code(wanted) if wanted else whitelabel.site_sacco(request)
    if sacco is None:
        return JsonResponse({"response_code": 1, "response_message": "Sacco not found", "errors": ["Sacco not found"]}, status=404)
    return custom_success_message(0, "Sacco", whitelabel.public_json(sacco), "brand")
