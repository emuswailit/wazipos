# saccos/community_views.py
#
# POST /api/v1/saccos/community   (signed in; services in saccos/community.py)
#   Everyone (Community -> Saccos):
#     MySaccos · FindSaccos {q?} · RequestToJoin {sacco, note?} · MyJoinRequests
#     WithdrawJoinRequest {request}
#   Members (every action takes {sacco}):
#     SaccoPage {sacco}                     plans with what is due, arrears, rotation ahead, my payments
#     JoinPlan / LeavePlan {sacco, plan}    optional plans (mandatory ones include everyone)
#     SetPlanAutoRequest {sacco, plan, on}  scheduled payments: prepared on each due date, approved by PIN
#     PaySacco {sacco, kind: SCHEDULED, plan, cycle?, amount?} | {sacco, kind: IMPROMPTU, plan? | narrative, amount, purpose?}
#               narrative (every payment has one): REGISTRATION | SHARES | WELFARE | LOAN_REPAYMENT | OTHER
#     AuthorizeSaccoPayment {contribution, otp} · ResendSaccoPaymentOtp {contribution} · CancelSaccoPayment {contribution}
#     RefreshSaccoPayment {contribution}
#   Officials (owner, SaccoSuperAdmin, sacco officers), every action takes {sacco}:
#     MySaccoConsoles · SaccoConsole · SaveSaccoProfile {about?, registration_number?, is_listed?, accepts_join_requests?}
#     SaccoMembers {q?, status?: ACTIVE | INACTIVE | ALL} · MemberStatement {member}
#     AddSaccoMember {phone} · SetSaccoMemberActive {member, active}
#     SaccoJoinRequests {status?} · DecideJoinRequest {request, decision: APPROVE | REJECT, note?}
#     SavePlan {plan?, title, kind, frequency, amount?, cycle_start?, is_mandatory?, rotation_enabled?, is_active?, description?}
#     PlanDetail {plan, cycle?} · EnrollMember {plan, member} · ReorderPlan {plan, order: [enrollment ids]}
#     RecordPlanPayout {plan, cycle, amount, reference?} · SaccoCollections {plan?, status?, kind?}
#     SaccoOfficers · SaveSaccoOfficer {phone, role} · RemoveSaccoOfficer {officer}

import logging

from django.http import JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from saccos import community as sc

log = logging.getLogger(__name__)


class SaccoCommunityThrottle(UserRateThrottle):
    rate = "240/min"


ROUTES = {
    "MySaccos": (sc.my_saccos, "My saccos", "result"),
    "FindSaccos": (sc.find_saccos, "Saccos", "result"),
    "RequestToJoin": (sc.request_to_join, "Request sent to the sacco", "request"),
    "MyJoinRequests": (sc.my_join_requests, "My requests", "result"),
    "WithdrawJoinRequest": (sc.withdraw_request, "Request withdrawn", "request"),
    "SaccoPage": (sc.sacco_page, "Sacco", "page"),
    "JoinPlan": (sc.join_plan, "You joined the plan", "enrollment"),
    "LeavePlan": (sc.leave_plan, "You left the plan", "result"),
    "SetPlanAutoRequest": (sc.set_auto_request, "Scheduled payments updated", "enrollment"),
    "PaySacco": (sc.pay, "Enter the OTP sent to your phone to pay", "contribution"),
    "AuthorizeSaccoPayment": (sc.authorize, "Payment sent", "contribution"),
    "CancelSaccoPayment": (sc.cancel, "Payment cancelled", "contribution"),
    "ResendSaccoPaymentOtp": (sc.resend_otp, "OTP sent", "contribution"),
    "RefreshSaccoPayment": (sc.refresh, "Payment", "contribution"),
    "MySaccoConsoles": (sc.my_consoles, "Saccos you run", "result"),
    "SaccoConsole": (sc.console, "Sacco", "console"),
    "SaveSaccoProfile": (sc.save_profile, "Sacco details saved", "sacco"),
    "SaccoMembers": (sc.members, "Members", "result"),
    "MemberStatement": (sc.member_statement, "Statement", "statement"),
    "AddSaccoMember": (sc.add_member, "Member added", "member"),
    "SetSaccoMemberActive": (sc.set_member_active, "Member updated", "member"),
    "SaccoJoinRequests": (sc.join_requests, "Requests to join", "result"),
    "DecideJoinRequest": (sc.decide_request, "Request decided", "request"),
    "SavePlan": (sc.save_plan, "Plan saved", "plan"),
    "PlanDetail": (sc.plan_detail, "Plan", "plan"),
    "EnrollMember": (sc.enroll_member, "Member added to the plan", "enrollment"),
    "ReorderPlan": (sc.reorder, "Rotation order saved", "result"),
    "RecordPlanPayout": (sc.record_payout, "Payout recorded", "cycle"),
    "SaccoCollections": (sc.collections, "Payments", "result"),
    "SaccoOfficers": (sc.officers, "Officers", "result"),
    "SaveSaccoOfficer": (sc.save_officer, "Officer saved. They see the Sacco console after signing in again.", "officer"),
    "RemoveSaccoOfficer": (sc.remove_officer, "Officer removed", "result"),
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
        return custom_success_message(0, message, fn(request.user, data), key)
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
