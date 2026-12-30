# saccos/membership_views.py  (services in saccos/membership.py)
#
# POST /api/v1/saccos/membership   (signed in)
#   Applicant: MyApplication {sacco} · SaveApplicationSection {sacco, section, data}
#     sections: personal | location (all optional) | employment | next_of_kin {people: [...]} |
#               beneficiaries {spouse?, children: [...], parents: [...]} | declaration {full_name, accepts_rules, takes_oath}
#     DeleteApplicationDocument {sacco, document} · PayRegistrationFee {sacco, phone?}
#     RefreshRegistrationFee {sacco} · SubmitApplication {sacco}
#   Officials: MembershipApplications {sacco, status?: SUBMITTED | DRAFT | APPROVED | REJECTED | ALL}
#     ApplicationDetail {sacco, application} · DecideApplication {sacco, application, decision: APPROVE | REJECT, note?}
# POST /api/v1/saccos/membership/documents          multipart {sacco, kind, label?, file}
# GET  /api/v1/saccos/membership/documents/<id>     the file (its applicant or the SACCO's officials)

import logging

from django.http import FileResponse, JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes, renderer_classes, throttle_classes
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from saccos import membership as ms
from saccos import whitelabel
from saccos.community import SaccoError
from saccos.roles import check_action

log = logging.getLogger(__name__)


class MembershipThrottle(UserRateThrottle):
    rate = "120/min"


ROUTES = {
    "MyApplication": (ms.my_application, "Membership", "result"),
    "SaveApplicationSection": (ms.save_section, "Saved", "application"),
    "DeleteApplicationDocument": (ms.delete_document, "Document removed", "application"),
    "PayRegistrationFee": (ms.pay_fee, "Check your phone and enter your M-Pesa PIN to pay", "application"),
    "RefreshRegistrationFee": (ms.refresh_fee, "Application", "application"),
    "SubmitApplication": (ms.submit, "Application sent to the SACCO", "application"),
    "MembershipApplications": (ms.applications, "Applications", "result"),
    "ApplicationDetail": (ms.application_detail, "Application", "application"),
    "DecideApplication": (ms.decide, "Decision saved", "application"),
    "CheckApplicantId": (ms.check_applicant_id, "ID marked as checked", "application"),
}


def _server_error(action, request, e):
    log.exception("sacco membership %s failed for %s", action, getattr(request.user, "pk", None))
    return JsonResponse({"response_code": 1, "response_message": "Server problem", "errors": ["Something went wrong on our side. Please try again shortly."]}, status=500)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([MembershipThrottle])
def membershipAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        data = whitelabel.pin(request, data)  # on a SACCO's own site: that SACCO only
        check_action(request.user, data, action)  # officials' permissions by role (saccos/roles.py)
        return custom_success_message(0, message, fn(request.user, data), key)
    except SaccoError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        return _server_error(action, request, e)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
@renderer_classes([JSONRenderer])
@throttle_classes([MembershipThrottle])
def membershipDocumentsAPIView(request):
    try:
        sacco = whitelabel.pin(request, {"sacco": request.data.get("sacco")}).get("sacco")
        doc = ms.add_document(request.user, sacco, request.data.get("kind"), request.data.get("label"), request.FILES.get("file"))
        return custom_success_message(0, "Document added", doc, "document")
    except SaccoError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        return _server_error("UploadDocument", request, e)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
@renderer_classes([JSONRenderer])
@throttle_classes([MembershipThrottle])
def membershipIdentityAPIView(request):
    """POST membership/identity (multipart) {id_number, id_front?, id_back?}: my national ID."""
    try:
        return custom_success_message(0, "ID saved", ms.save_my_id(request.user, request.data, request.FILES), "identity")
    except SaccoError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        return _server_error("SaveMyId", request, e)


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def membershipIdPhotoView(request, pk, side):
    """GET membership/applications/<id>/id-photo/<front|back>: for the applicant and the SACCO's officials."""
    d = ms.id_photo_for(request.user, pk, side)
    if not d or not d.document:
        return JsonResponse({"response_code": 1, "response_message": "Not found"}, status=404)
    import mimetypes

    return FileResponse(d.document.open("rb"), content_type=mimetypes.guess_type(d.document.name)[0] or "application/octet-stream")


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def membershipDocumentFileView(request, pk):
    d = ms.document_for(request.user, pk)
    if not d:
        return JsonResponse({"response_code": 1, "response_message": "Not found"}, status=404)
    return FileResponse(d.file.open("rb"), content_type=d.content_type or "application/octet-stream")
