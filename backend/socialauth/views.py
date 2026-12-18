# socialauth/views.py
#   GET  /api/v1/social/            -> {"providers": [...]} the sign-ins set up on the server
#   POST /api/v1/social/<provider>/ -> sign up / sign in: {id_token} (google, apple, microsoft),
#        {access_token} or {authentication_token} (facebook); optional first_name / last_name (apple),
#        source (campaign). Same reply as the password sign-in.

from django.http import JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, authentication_classes, permission_classes

from socialauth.providers import configured
from socialauth.services import SocialError, sign_in
from utils.logging import create_log


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def providersView(request):
    return JsonResponse({"response_code": 0, "providers": configured()})


@api_view(["POST"])
@authentication_classes([])  # a stale token in the header never blocks signing in
@permission_classes([permissions.AllowAny])
def socialSignInView(request, provider):
    from core.access_log import client_ip
    from core.rate_limits import hit

    limited = hit("social-signin-ip", client_ip(request), [(600, 30), (86400, 200)])
    if limited:
        return JsonResponse({"response_code": 1, "response_message": limited})
    try:
        return JsonResponse(sign_in(provider, request.data, request))
    except SocialError as e:
        return JsonResponse({"response_code": 1, "response_message": e.message})
    except Exception as e:  # noqa: BLE001 - e.g. the billing sign-in gate answers with PermissionDenied
        detail = getattr(e, "detail", None)
        if isinstance(detail, dict) and detail.get("response_message"):
            return JsonResponse({"response_code": 1, "response_message": str(detail["response_message"])})
        create_log("error", f"Social sign-in ({provider}) failed: {type(e).__name__}: {e}")
        return JsonResponse({"response_code": 1, "response_message": "Sign-in failed. Please try again."})
