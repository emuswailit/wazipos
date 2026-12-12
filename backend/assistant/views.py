# assistant/views.py — WaziPOS AI
#
# POST /api/v1/assistant/   (signed in; business admins)   {action, ...}
# Actions are in assistant/services.py. Questions are answered in the background: AskAssistant
# returns the pending turn, then poll GetAssistantChat until it is DONE or FAILED.

import logging

from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from assistant import services as sv
from assistant.engine import AssistantError
from core.responses import custom_errors_response, custom_success_message

log = logging.getLogger(__name__)


class AssistantThrottle(UserRateThrottle):
    rate = "120/min"  # mostly polling; one question at a time per chat is enforced in AskAssistant


ROUTES = {
    "GetAssistantHome": (sv.get_home, "WaziPOS AI", "result"),
    "GetAssistantChat": (sv.get_chat, "Chat", "result"),
    "AskAssistant": (sv.ask, "Working on it", "result"),
    "DeleteAssistantChat": (sv.delete_chat, "Chat removed", "result"),
    "SaveAssistantWatch": (sv.save_watch, "Daily check saved", "result"),
    "RunAssistantCheck": (sv.check_now, "Checking your business", "result"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([AssistantThrottle])
def assistantAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        return custom_success_message(0, message, fn(request.user, data), key)
    except AssistantError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        log.exception("Assistant %s failed", action)
        return custom_errors_response(1, "Something went wrong", [str(e)[:200]])
