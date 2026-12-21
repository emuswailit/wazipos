# aiconsole/views.py — WaziPOS AI console (every signed-in user). Actions: aiconsole/services.py.
#
#   POST /api/v1/ai-console/           {action, …}
#   POST /api/v1/ai-console/upload/    multipart "file" -> {file: {id, name, kind, …}}
#   GET  /api/v1/ai-console/files/<id>/  a file the AI made (attachment)

import logging

from django.http import HttpResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes, renderer_classes, throttle_classes
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from aiconsole import services as sv
from aiconsole.engine import ConsoleError
from core.responses import custom_errors_response, custom_success_message

log = logging.getLogger(__name__)


class ConsoleThrottle(UserRateThrottle):
    rate = "180/min"  # mostly polling a running answer


class UploadThrottle(UserRateThrottle):
    rate = "60/hour"


ROUTES = {
    "GetConsoleHome": (sv.get_home, "WaziPOS AI", "result"),
    "GetConsoleChat": (sv.get_chat, "Chat", "result"),
    "AskConsole": (sv.ask, "Working on it", "result"),
    "DeleteConsoleChat": (sv.delete_chat, "Chat removed", "result"),
    "RenameConsoleChat": (sv.rename_chat, "Chat renamed", "result"),
    "DeleteConsoleFile": (sv.delete_file, "File removed", "result"),
    "GetUserTokens": (sv.ledger, "Token history", "result"),
    "BuyUserTokens": (sv.buy, "Payment started", "result"),
    "ConfirmWalletTokens": (sv.confirm_wallet, "Paid from your wallet", "result"),
    "ResendWalletTokensOtp": (sv.resend_wallet_otp, "A new OTP is on its way", "result"),
    "RefreshUserTopUp": (sv.refresh_topup, "Top-up", "result"),
    "ResolveConsoleUpgrade": (sv.resolve_upgrade, "Got it", "result"),
    "CancelConsoleTurn": (sv.cancel_turn, "Stopping", "result"),
}


def _errors(e):
    return custom_errors_response(1, e.message, e.errors)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([ConsoleThrottle])
def consoleAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        return custom_success_message(0, message, fn(request.user, data), key)
    except ConsoleError as e:
        return _errors(e)
    except Exception as e:  # noqa: BLE001
        log.exception("AI console %s failed", action)
        return custom_errors_response(1, "Something went wrong", [f"Something went wrong on our side ({type(e).__name__}). Try again shortly."])


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@parser_classes([MultiPartParser, FormParser])
@throttle_classes([UploadThrottle])
def consoleUploadView(request):
    try:
        return custom_success_message(0, "File ready", sv.upload(request.user, request.FILES.get("file")), "file")
    except ConsoleError as e:
        return _errors(e)
    except Exception as e:  # noqa: BLE001
        log.exception("AI console upload failed")
        return custom_errors_response(1, "Upload failed", [f"The file couldn't be uploaded ({type(e).__name__}). Try again."])


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated])
def consoleFileView(request, file_id):
    try:
        body, name, mime = sv.download(request.user, file_id)
    except ConsoleError as e:
        return _errors(e)
    resp = HttpResponse(body, content_type=mime)
    safe = name.replace('"', "").replace("\n", " ")
    resp["Content-Disposition"] = f'attachment; filename="{safe}"'
    resp["Cache-Control"] = "private, max-age=3600"
    return resp
