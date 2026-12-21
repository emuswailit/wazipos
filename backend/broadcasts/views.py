# broadcasts/views.py
#
# POST /api/v1/broadcasts/ {action, ...}   (signed in; logic and the action list in broadcasts/services.py)
# GET  /api/v1/broadcasts/stop?t=...       "Stop messages" link in a broadcast email (no sign-in)

from django.http import HttpResponse
from django.utils.html import escape
from django.views.decorators.csrf import csrf_exempt
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.throttling import UserRateThrottle

from broadcasts import services as sv
from core.responses import custom_errors_response, custom_success_message


class BroadcastThrottle(UserRateThrottle):
    rate = "240/min"


def ok(msg, data, key):
    return custom_success_message(0, msg, data, key)


def fail(msg, errors):
    return custom_errors_response(1, msg, errors)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@throttle_classes([BroadcastThrottle])
def broadcastsAPIView(request):
    action = request.data.get("action")
    user, data = request.user, request.data

    # ---- everyone: following businesses, the inbox
    if action == "FindBusinesses":
        return ok("Businesses", sv.find_businesses(data, user), "businesses")
    if action == "Follow":
        errors, f = sv.follow(data, user)
        return fail("Not followed", errors) if errors else ok("Following", sv.follow_out(f), "follow")
    if action == "Unfollow":
        errors, f = sv.unfollow(data, user)
        return fail("Not changed", errors) if errors else ok("You won't get messages from this business", sv.follow_out(f), "follow")
    if action == "FollowStatus":
        errors, out = sv.follow_status(data, user)
        return fail("Not found", errors) if errors else ok("Follow", out, "follow")
    if action == "MyFollows":
        return ok("Following", sv.my_follows(user), "follows")
    if action == "Inbox":
        return ok("Inbox", sv.inbox(data, user), "inbox")
    if action == "UnreadCount":
        return ok("Unread", {"unread": sv.unread_count(user)}, "inbox")
    if action == "InboxMessage":
        errors, out = sv.inbox_message(data, user)
        return fail("Not found", errors) if errors else ok("Message", out, "message")
    if action == "MarkRead":
        return ok("Marked read", {"unread": sv.mark_read(data, user)}, "inbox")
    if action == "HideMessage":
        errors = sv.hide_message(data, user)
        return fail("Not found", errors) if errors else ok("Removed", {"unread": sv.unread_count(user)}, "inbox")
    if action == "ReportMessage":
        errors, _ = sv.report_message(data, user)
        return fail("Not reported", errors) if errors else ok("Reported. Thank you.", {"unread": sv.unread_count(user)}, "inbox")

    # ---- the business's admins
    errors, entity = sv.sender_business(user)
    if errors:
        return fail("Not allowed", errors)
    if action == "BroadcastHome":
        return ok("Broadcasts", sv.home(user, entity), "home")
    if action == "Broadcasts":
        return ok("Broadcasts", sv.list_broadcasts(data, entity), "broadcasts")
    if action == "BroadcastDetail":
        errors, out = sv.detail(data, entity)
        return fail("Not found", errors) if errors else ok("Broadcast", out, "broadcast")
    if action == "AudiencePeople":
        return ok("People", sv.audience_people(data, user, entity), "people")
    if action == "BroadcastProducts":
        return ok("Products", sv.products(data, entity), "products")
    if action == "EstimateBroadcast":
        errors, out = sv.estimate(data, request.FILES, user, entity)
        return fail("Not estimated", errors) if errors else ok("Estimate", out, "estimate")
    if action == "SaveBroadcast":
        errors, b = sv.save(data, request.FILES, user, entity)
        return fail("Not saved", errors) if errors else ok("Draft saved", sv.broadcast_out(b, full=True), "broadcast")
    writes = {
        "SendBroadcast": (lambda: sv.send(data, user, entity), "Sent"),
        "UnscheduleBroadcast": (lambda: sv.unschedule(data, user, entity), "Taken off the schedule"),
        "CopyBroadcast": (lambda: sv.copy(data, user, entity), "Copied to a new draft"),
    }
    if action in writes:
        run, msg = writes[action]
        errors, b = run()
        if errors:
            return fail("Not done", errors)
        if action == "SendBroadcast" and b.status == b.Status.SCHEDULED:
            msg = "Scheduled"
        return ok(msg, sv.broadcast_out(b, full=True), "broadcast")
    if action == "DeleteBroadcast":
        errors = sv.delete(data, entity)
        return fail("Not deleted", errors) if errors else ok("Draft deleted", {"id": data.get("id")}, "broadcast")
    return fail("Unknown action", [f"Action {action} is unknown"])


def _page(text, form=""):
    return (
        "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><title>WaziPOS</title>"
        "<div style='font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:60px auto;padding:24px;"
        "border:1px solid #e1e8f5;border-radius:14px;color:#0b1733'>"
        f"<h2 style='margin:0 0 10px;color:#2a6ff3'>WaziPOS</h2><p>{text}</p>{form}</div>"
    )


@csrf_exempt  # opened from an email: no session; the signed token is the proof
def stopFromEmailView(request):
    """GET shows a button; only the POST stops messages, so mail scanners that open
    links can't unfollow anyone."""
    token = request.POST.get("t") or request.GET.get("t", "")
    if request.method != "POST":
        title = sv.stop_link_business(token)
        if not title:
            return HttpResponse(_page("This link is not valid any more. Open the WaziPOS app → Following to stop messages."), status=400)
        form = (
            "<form method='post'>"
            f"<input type='hidden' name='t' value='{escape(token)}'>"
            "<button type='submit' style='background:#2a6ff3;color:#fff;border:0;padding:10px 18px;border-radius:10px;"
            f"font-weight:600;cursor:pointer'>Stop messages from {escape(title)}</button></form>"
        )
        return HttpResponse(_page(f"Stop getting messages from {escape(title)}? You can follow it again in the WaziPOS app.", form))
    done, title = sv.stop_from_email(token)
    if done:
        return HttpResponse(_page(f"Done. You won't get any more messages from {escape(title)}. You can follow it again in the WaziPOS app."))
    return HttpResponse(_page("This link is not valid any more. Open the WaziPOS app → Following to stop messages."), status=400)
