# events/views.py
#
# POST /api/v1/events/   (signed in; services in events/services.py)
#   Everyone at the organiser (owner, EventOrganizerSuperAdmin, active employees):
#     Events {when?: UPCOMING | PAST} · EventDetail {event, q?, state?: IN | OUT | NOT_IN | STIPEND_WAITING}
#     CheckIn {query (ID / passport / phone), event?, participant?} -> participant + QR coupon
#     CheckOut {code} (the scanned coupon) -> check-out time; files the stipend
#   Organiser admins:
#     SaveEvent {event?, title, starts_at, ends_at, venue?, description?, stipend_amount?, is_active?}
#     SaveParticipant {event, participant?, first_name, middle_name?, last_name, gender?, id_type?, id_number?, phone?, email?}
#     RemoveParticipant {event, participant}
#     ImportParticipants {event, rows: [{heading: value}]} (Excel / CSV read in the app)
#     RetryStipends {event}

import logging

from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, renderer_classes, throttle_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.throttling import UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from events import services as ev

log = logging.getLogger(__name__)


class EventsThrottle(UserRateThrottle):
    # A busy check-in desk scans a lot.
    rate = "600/min"


ROUTES = {
    "Events": (ev.events, "Events", "result"),
    "EventDetail": (ev.event_detail, "Event", "result"),
    "SaveEvent": (ev.save_event, "Event saved", "event"),
    "SetEventLocation": (ev.set_location, "Venue location saved", "event"),
    "SaveParticipant": (ev.save_participant, "Participant saved", "participant"),
    "RemoveParticipant": (ev.remove_participant, "Participant removed", "result"),
    "ImportParticipants": (ev.import_participants, "Participants imported", "result"),
    "CheckIn": (ev.check_in, "Checked in", "result"),
    "CheckOut": (ev.check_out, "Checked out", "result"),
    "RetryStipends": (ev.retry_stipends, "Stipends retried", "result"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@renderer_classes([JSONRenderer])
@throttle_classes([EventsThrottle])
def eventsAPIView(request):
    data = request.data if hasattr(request.data, "get") else {}
    action = data.get("action")
    if action not in ROUTES:
        return custom_errors_response(1, "Check the details", [f"Action {action or ''} is unknown".strip()])
    fn, message, key = ROUTES[action]
    try:
        return custom_success_message(0, message, fn(request.user, data), key)
    except ev.EventError as e:
        return custom_errors_response(1, e.message, e.errors)
    except Exception as e:  # noqa: BLE001
        log.exception("Events %s failed", action)
        return custom_errors_response(1, "Something went wrong", [str(e)[:200]])
