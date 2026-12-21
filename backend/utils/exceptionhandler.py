import logging
import uuid

from django.db import IntegrityError, InterfaceError, OperationalError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler, set_rollback

logger = logging.getLogger("wazipos.api")


def custom_exception_handler(exc, context):
    # Let DRF build its response first for the exceptions it understands
    # (ValidationError, NotAuthenticated, PermissionDenied, Http404, ...).
    response = exception_handler(exc, context)

    if response is None:
        # A model-level rule refused the save (Django's ValidationError, e.g. the demo
        # fence in core/demo.py or a shop closed for the day in core/shop_status.py):
        # a plain 400 with the rule's words, like any other validation error.
        from django.core.exceptions import ValidationError as DjangoValidationError

        if isinstance(exc, DjangoValidationError):
            set_rollback()
            return Response({"errors": [str(m) for m in exc.messages]}, status=status.HTTP_400_BAD_REQUEST)
    if response is None:
        # Anything DRF doesn't know about (IntegrityError, KeyError, AttributeError,
        # ...) used to escape as Django's 500 page — with a full traceback when
        # DEBUG is on. Answer with the app's usual JSON error shape instead and keep
        # the details in the server log.
        return _handle_unexpected_error(exc, context)

    handlers = {
        "ValidationError": _handle_generic_error,
        "Http404": _handle_generic_error,
        "PermissionDenied": _handle_generic_error,
        "Unauthorized": _handle_authentication_error,
    }
    exception_class = exc.__class__.__name__
    if exception_class in handlers:
        return handlers[exception_class](exc, context, response)

    return response


def _handle_generic_error(exc, context, response):
    # A refusal that already speaks the app's shape (response_message, e.g. the token
    # sign-in gate in authentication/utils/sessions.py) goes out as it is, with its message
    # as a plain `errors` list, so the app shows the words and not "CLIENT_ERROR".
    data = response.data
    if isinstance(data, dict) and data.get("response_message"):
        message = str(data["response_message"])
        response.data = {**{k: (str(v) if not isinstance(v, (list, dict)) else v) for k, v in data.items()}, "errors": [message]}
        return response
    # Otherwise wrap DRF's response body in the `errors` key.
    response.data = {"errors": data}
    return response


def _handle_authentication_error(exc, context, response):
    response.data = {"error": "Please log in to proceed"}
    return response


def _describe_request(context):
    request = context.get("request")
    view = context.get("view")
    action = None
    try:
        data = getattr(request, "data", None)
        if hasattr(data, "get"):
            action = data.get("action")
    except Exception:  # unreadable body — never fail while reporting a failure
        action = None
    user = getattr(request, "user", None)
    return {
        "path": getattr(request, "path", None),
        "method": getattr(request, "method", None),
        "action": action,
        "user": getattr(user, "pk", None) or "anonymous",
        "view": type(view).__name__ if view is not None else None,
    }


def _upstream_failure(exc):
    """(message, error_code) when `exc` is a timeout / connection failure talking to another
    service (JamboPay, SMS, ...), else None. Those are not our bugs: answer 503, not 500."""
    try:
        import requests
    except ImportError:
        return None
    if not isinstance(exc, requests.RequestException):
        return None
    url = str(getattr(getattr(exc, "request", None), "url", "") or "")
    if "jambopay" in url:
        return "Payments are temporarily unavailable. Please try again in a few minutes.", "PAYMENTS_UNAVAILABLE"
    return "A service we rely on isn't responding. Please try again shortly.", "UPSTREAM_UNAVAILABLE"


def _handle_unexpected_error(exc, context):
    """JSON error for unhandled exceptions; details go to the log, not the client."""
    # Short reference the user can quote and support can grep for in the logs.
    error_ref = uuid.uuid4().hex[:8].upper()
    info = _describe_request(context)

    # Same as DRF does for the errors it handles: roll back the request's
    # transaction (ATOMIC_REQUESTS) instead of committing half a change.
    set_rollback()

    error_code = None
    upstream = _upstream_failure(exc)
    if upstream:
        http_status = status.HTTP_503_SERVICE_UNAVAILABLE
        message, error_code = upstream
    elif isinstance(exc, IntegrityError):
        # A unique / foreign-key / not-null constraint failed: usually a clash with
        # an existing record, or two requests racing each other.
        http_status = status.HTTP_409_CONFLICT
        message = "This couldn't be saved because it clashes with an existing record. Please try again."
    elif isinstance(exc, (OperationalError, InterfaceError)):
        # Connection-type failures only. Schema errors (e.g. a column whose
        # migration hasn't run: ProgrammingError) are bugs, reported below as 500.
        http_status = status.HTTP_503_SERVICE_UNAVAILABLE
        message = "The database is temporarily unavailable. Please try again shortly."
    else:
        http_status = status.HTTP_500_INTERNAL_SERVER_ERROR
        message = "Something went wrong on our side. Please try again."

    logger.exception(
        "Unhandled %s [ref %s] %s %s action=%s user=%s view=%s",
        type(exc).__name__, error_ref, info["method"], info["path"],
        info["action"], info["user"], info["view"],
    )

    body = {
        "response_code": 1,
        "response_message": message,
        "errors": [f"{message} (ref {error_ref})"],
        "error_ref": error_ref,
    }
    if error_code:
        body["error_code"] = error_code
    return Response(body, status=http_status)
