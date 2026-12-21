# authentication/sessions_api.py
#
# Devices & sign-ins (one device at a time; authentication/utils/sessions.py).
#
#   POST /api/v1/authentication/sessions          (signed in)
#     GetMySessions                      -> {sessions: {current, active[], history[], one_device_rule}}
#     SignOutSession      {session}      -> {sessions, signed_out_this_device}
#     SignOutOtherDevices                -> {sessions, ended}
#     Logout                             -> {ended}   (this device; the app calls it when signing out)
#     GetTeamPresence                    -> {team: {counts, people[]}}  business admins: who is online,
#                                           idle, working elsewhere or offline, and why (+ unsent work)
#     ReportUnsentWork    {items: [{key, label, count}]} -> {total, kept}  what this device holds
#                                           unsent; staff devices alert the admins (utils/unsent_alerts.py)
#     ApproveShopDevice   {session}      -> {team}  admins: the computer behind that desktop-app
#                                           sign-in becomes the shop desktop (works offline, cash
#                                           sales kept when tokens run out; billing.can_work_offline)
#     RemoveShopDevice    {device}       -> {team}
#
#   GET/POST /api/v1/authentication/sessions/report?t=<signed>
#     "This wasn't me" from the new-sign-in email. GET shows a confirmation page
#     (email scanners open links); POST signs that device out.

from django.http import HttpResponse, HttpResponseNotAllowed
from django.utils.html import escape
from django.views.decorators.csrf import csrf_exempt
from rest_framework import exceptions, permissions
from rest_framework.decorators import api_view, permission_classes

from authentication.utils import sessions
from core.responses import custom_success_message


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def sessionsAPIView(request):
    data = request.data
    action = data.get("action")
    user = request.user

    if action == "GetMySessions":
        return custom_success_message(0, "Devices & sign-ins", sessions.my_sessions(user, request), "sessions")

    if action == "SignOutSession":
        errors, current = sessions.sign_out(user, data.get("session"), request)
        if errors:
            raise exceptions.ValidationError(errors)
        out = {"sessions": sessions.my_sessions(user, request) if not current else None, "signed_out_this_device": current}
        return custom_success_message(0, "Signed out", out, "data")

    if action == "SignOutOtherDevices":
        n = sessions.sign_out_others(user, request)
        return custom_success_message(
            0, f"Signed out {n} other device(s)" if n else "No other device was signed in",
            {"sessions": sessions.my_sessions(user, request), "ended": n}, "data",
        )

    if action == "GetTeamPresence":
        entity = getattr(user, "entity", None)
        if not sessions.can_see_team(user, entity):
            raise exceptions.PermissionDenied("Only the business's owner and admins can see who is signed in.")
        return custom_success_message(0, "Team presence", sessions.team_presence(entity), "team")

    if action == "ReportUnsentWork":
        from authentication.utils.unsent_alerts import record

        return custom_success_message(0, "Noted", record(user, request, data), "data")

    if action in ("ApproveShopDevice", "RemoveShopDevice"):
        entity = getattr(user, "entity", None)
        if action == "ApproveShopDevice":
            errors, _d = sessions.approve_shop_device(user, entity, data.get("session"))
            msg = "This desktop is now the shop desktop"
        else:
            errors = sessions.remove_shop_device(user, entity, data.get("device"))
            msg = "Shop desktop removed"
        if errors:
            raise exceptions.ValidationError(errors)
        return custom_success_message(0, msg, sessions.team_presence(entity), "team")

    if action == "Logout":
        return custom_success_message(0, "Signed out", {"ended": sessions.logout(user, request)}, "data")

    raise exceptions.ValidationError(["Unknown action"])


def _page(title, body, tone, token=None, form=False, details=None, code=200):
    from authentication.utils.admin_users import APP_URL

    accent = {"danger": "#dc2626", "ok": "#059669", "warn": "#d97706"}.get(tone, "#2563eb")
    reset_url = escape(f"{APP_URL}/passwordReset")
    app_url = escape(APP_URL)
    box = ""
    if details:
        box = '<div class="box">' + "".join(
            f"<div><span>{escape(k)}</span><b>{escape(v or 'Unknown')}</b></div>" for k, v in details
        ) + "</div>"
    action = (
        f'<form method="post"><input type="hidden" name="t" value="{escape(token or "")}">'
        '<button type="submit" class="btn danger">Sign that device out &mdash; this wasn&rsquo;t me</button></form>'
        f'<a class="btn ghost" href="{app_url}">It was me</a>'
        if form else
        f'<a class="btn" href="{reset_url}">Change my password</a><a class="btn ghost" href="{app_url}">Open WaziPOS</a>'
    )
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{escape(title)} · WaziPOS</title>
<style>
*{{box-sizing:border-box}}html{{font-size:clamp(15px,.85rem + .35vw,18px)}}
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#fff;background:#0b1733;
background-image:radial-gradient(circle at 15% 0%,rgba(42,111,243,.35),transparent 45%)}}
.card{{width:100%;max-width:30rem;background:rgba(18,34,74,.94);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:1.6rem 1.2rem;text-align:center}}
.badge{{width:3.6rem;height:3.6rem;margin:0 auto 1rem;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:1.6rem;background:{accent}22;color:{accent}}}
h1{{font-size:clamp(1.25rem,1rem + 1.4vw,1.7rem);margin:0 0 .5rem}}p{{color:rgba(255,255,255,.78);margin:.3rem 0 .8rem;line-height:1.5}}
.box{{text-align:left;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:.4rem .9rem;margin:1rem 0}}
.box div{{display:flex;justify-content:space-between;gap:1rem;padding:.45rem 0;font-size:.9rem}}.box div+div{{border-top:1px solid rgba(255,255,255,.1)}}
.box span{{color:rgba(255,255,255,.6)}}.box b{{text-align:right;word-break:break-word}}
.btn{{display:block;width:100%;margin-top:.7rem;padding:.9rem 1rem;border-radius:12px;border:0;font:inherit;font-weight:700;color:#fff;text-decoration:none;cursor:pointer;background:linear-gradient(135deg,#2a6ff3,#4f8bff)}}
.btn.danger{{background:linear-gradient(135deg,#dc2626,#ef4444)}}.btn.ghost{{background:transparent;border:1px solid rgba(255,255,255,.25)}}
</style></head><body><div class="card"><div class="badge">{'&#9888;' if tone in ('danger', 'warn') else '&#10003;'}</div>
<h1>{escape(title)}</h1><p>{body}</p>{box}{action}</div></body></html>"""
    return HttpResponse(html, status=code, content_type="text/html; charset=utf-8")


@csrf_exempt
def reportSessionView(request):
    from authentication.models import UserSessions

    if request.method not in ("GET", "POST"):
        return HttpResponseNotAllowed(["GET", "POST"])
    token = request.POST.get("t") if request.method == "POST" else request.GET.get("t")
    payload, error = sessions.read_report(token)
    if error:
        return _page("Link not valid", escape(error), "warn", code=400)
    row = UserSessions.objects.filter(pk=payload.get("s"), user_id=payload.get("u")).first()
    if row is None:
        return _page("Link not valid", "That sign-in was not found.", "warn", code=400)

    if request.method == "GET":
        from django.utils import timezone

        when = timezone.localtime(row.created).strftime("%d %b %Y, %H:%M") if row.created else ""
        status = "Still signed in" if row.is_active else f"Signed out ({row.get_end_reason_display() or 'ended'})"
        return _page(
            "Wasn't you?",
            "Your WaziPOS account was signed in on this device. If it wasn't you, sign it out now, then change your password.",
            "danger", token=token, form=row.is_active,
            details=[("Device", sessions.describe(row)), ("IP", row.ip or ""), ("When", when), ("Status", status)],
        )
    ok, message = sessions.file_report(token, request)
    if not ok:
        return _page("Couldn't sign it out", escape(message), "warn", code=400)
    return _page("Device signed out", escape(message), "ok")
