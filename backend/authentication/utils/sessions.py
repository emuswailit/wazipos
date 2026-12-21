# authentication/utils/sessions.py
#
# One device at a time. Every sign-in creates an authentication.UserSessions
# row; its id rides in every token as the "sid" claim.
#
#   - Users.tokens() calls session_for_tokens():
#       * a request already signed in to this account (its bearer token names an
#         active session) keeps that session: refreshing tokens after a profile
#         change or a business switch is the same device;
#       * otherwise (a fresh sign-in: password, OTP, Google, Facebook, sign-up)
#         a new session starts and every other active session of the account
#         ends (REPLACED). The account holder is emailed, with a signed
#         "this wasn't me" link that signs the new device out.
#   - authentication.session_auth.SessionJWTAuthentication refuses tokens whose
#     session has ended (401, code "session_ended"), so the replaced device is
#     signed out on its next request; chats.middleware does the same for sockets.
#   - Users see their sign-ins under Profile -> Devices & sign-ins and can sign
#     out any active session (authentication/sessions_api.py).

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.utils import timezone

REPORT_SALT = "wazipos.session-report"
REPORT_MAX_AGE = 7 * 24 * 3600
TOUCH_EVERY = 300  # seconds between last_seen_at writes per session
HISTORY = 30

SOURCE_LABELS = {
    "WEB": "Web browser",
    "DESKTOP": "Desktop app",
    "ANDROID": "Android app",
    "IOS": "iPhone app",
    "SCRIPT": "Script / API client",
    "UNKNOWN": "Unknown device",
}


def _model():
    from authentication.models import UserSessions

    return UserSessions


def _signing_key():
    return (getattr(settings, "SIMPLE_JWT", {}) or {}).get("SIGNING_KEY") or settings.SECRET_KEY


def _bearer_payload(request):
    """The decoded bearer token of a Django request, or None."""
    header = str(request.META.get("HTTP_AUTHORIZATION") or "")
    if not header.lower().startswith("bearer "):
        return None
    try:
        import jwt

        return jwt.decode(header[7:].strip(), _signing_key(), algorithms=["HS256"])
    except Exception:
        return None


def _client(request):
    """(source, device, user_agent, ip) for a request."""
    from authentication.utils.my_entities import _device
    from core.access_log import _source

    try:
        source = _source(request)
    except Exception:
        source = "UNKNOWN"
    ip, device = _device(request)
    ua = str(request.META.get("HTTP_USER_AGENT") or "")[:300]
    label = SOURCE_LABELS.get(source, "")
    if source in ("ANDROID", "IOS") and (not device or "WaziPOS app" in device or device == ua[:80]):
        device = label  # the app's HTTP client says little more than okhttp / CFNetwork
    return source, (device or label or "Unknown device")[:120], ua, (ip or None)


def device_id_of(request) -> str:
    """The WaziPOS desktop app's id for this computer (X-Device-Id), or ""."""
    import re

    raw = str(getattr(request, "META", {}).get("HTTP_X_DEVICE_ID") or "")
    if not raw and getattr(request, "_request", None) is not None:
        raw = str(request._request.META.get("HTTP_X_DEVICE_ID") or "")
    return raw if re.fullmatch(r"[A-Za-z0-9_-]{8,64}", raw or "") else ""


def describe(s) -> str:
    return s.device or SOURCE_LABELS.get(s.source, "") or "Unknown device"


# ---------------------------------------------------------------- start / reuse

def session_for_tokens(user):
    """
    The session id to put in tokens being issued to `user` on the current request
    (see the header). None when there's no request (scripts) or the request is
    signed in as someone else (an agent registering a user): those tokens are not
    a sign-in on this device.
    """
    from core.current_request import get_current_request

    request = get_current_request()
    if request is None:
        return None
    cached = getattr(request, "_wazipos_sid", None)
    if cached:
        return cached

    payload = _bearer_payload(request)
    if payload:
        if str(payload.get("user_id") or "") != str(user.pk):
            return None
        sid = payload.get("sid")
        if sid and _active(sid, user.pk):
            request._wazipos_sid = str(sid)
            return str(sid)

    # A fresh sign-in: a business with no tokens lets in only its owner / admins
    # (to buy tokens). Business switches and token refreshes reuse the session above.
    from billing.services import sign_in_problem

    problem = sign_in_problem(user)
    if problem:
        from rest_framework.exceptions import PermissionDenied

        raise PermissionDenied(detail={"response_code": 1, "response_message": problem, "message": problem,
                                       "detail": problem, "code": "tokens_required"})
    sid = start(user, request)
    request._wazipos_sid = sid
    return sid


def start(user, request):
    """A new sign-in on this device: create its session and end every other one."""
    from authentication.models import Users

    UserSessions = _model()
    source, device, ua, ip = _client(request)
    with transaction.atomic():
        Users.objects.select_for_update().filter(pk=user.pk).first()  # one sign-in at a time per account
        new = UserSessions.objects.create(
            user=user, source=source, device=device, user_agent=ua, ip=ip, device_id=device_id_of(request),
            via=str(getattr(request, "path", "") or "")[:120], last_seen_at=timezone.now(),
        )
        others = list(UserSessions.objects.filter(user=user, ended_at__isnull=True).exclude(pk=new.pk))
        if others:
            UserSessions.objects.filter(pk__in=[o.pk for o in others]).update(
                ended_at=timezone.now(), end_reason=UserSessions.EndReason.REPLACED, replaced_by=new, ended_ip=ip,
            )
    # Same browser/app and network signing in again (e.g. a stale session on this
    # very device): not worth alarming anyone.
    elsewhere = [o for o in others if not (o.user_agent == new.user_agent and str(o.ip or "") == str(new.ip or ""))]
    if elsewhere:
        try:
            _email_replaced(user, new, elsewhere)
        except Exception:
            pass  # a notice must never block signing in
    return str(new.pk)


def _active(sid, user_id) -> bool:
    try:
        return _model().objects.filter(pk=sid, user_id=user_id, ended_at__isnull=True).exists()
    except Exception:  # not a UUID
        return False


# ---------------------------------------------------------------- checks (every request)

def check(sid, user_id):
    """None when the session is active, else the reason it ended (a message for the user)."""
    UserSessions = _model()
    if not sid:
        return "Your sign-in has expired. Please sign in again."
    try:
        row = UserSessions.objects.filter(pk=sid, user_id=user_id).values("ended_at", "end_reason", "last_seen_at").first()
    except Exception:
        row = None
    if row is None:
        return "Your sign-in has expired. Please sign in again."
    if row["ended_at"] is not None:
        return {
            UserSessions.EndReason.REPLACED: "You were signed out because your account was signed in on another device.",
            UserSessions.EndReason.REVOKED: "This device was signed out from another device.",
            UserSessions.EndReason.REPORTED: "This device was signed out after a sign-in was reported as not the account holder.",
            UserSessions.EndReason.ADMIN: "This device was signed out by WaziPOS.",
        }.get(row["end_reason"], "You have signed out. Please sign in again.")
    seen = row["last_seen_at"]
    now = timezone.now()
    if seen is None or (now - seen).total_seconds() > TOUCH_EVERY:
        UserSessions.objects.filter(pk=sid).update(last_seen_at=now)
    return None


# ---------------------------------------------------------------- ending sessions

def end(sessions, reason, request=None):
    """End active sessions (rows or a queryset). Returns how many ended."""
    UserSessions = _model()
    ids = [s.pk for s in sessions]
    ip = None
    if request is not None:
        ip = _client(request)[3]
    return UserSessions.objects.filter(pk__in=ids, ended_at__isnull=True).update(
        ended_at=timezone.now(), end_reason=reason, ended_ip=ip,
    )


def current_sid(request):
    """The session id of an authenticated DRF/Django request."""
    sid = getattr(request, "wazipos_sid", None) or getattr(getattr(request, "_request", None), "wazipos_sid", None)
    if sid:
        return str(sid)
    payload = _bearer_payload(getattr(request, "_request", request))
    return str(payload.get("sid")) if payload and payload.get("sid") else None


def logout(user, request):
    UserSessions = _model()
    sid = current_sid(request)
    if not sid:
        return 0
    return end(UserSessions.objects.filter(pk=sid, user=user), UserSessions.EndReason.LOGOUT, request)


def sign_out(user, session_id, request):
    """Sign out one of the user's sessions. Returns (errors, ended_current)."""
    UserSessions = _model()
    try:
        row = UserSessions.objects.filter(pk=session_id, user=user).first()
    except Exception:
        row = None
    if row is None:
        return ["Session not found"], False
    if not row.is_active:
        return ["That device is already signed out"], False
    current = str(row.pk) == str(current_sid(request) or "")
    reason = UserSessions.EndReason.LOGOUT if current else UserSessions.EndReason.REVOKED
    end([row], reason, request)
    return [], current


def sign_out_others(user, request):
    UserSessions = _model()
    sid = current_sid(request)
    qs = UserSessions.objects.filter(user=user, ended_at__isnull=True)
    if sid:
        qs = qs.exclude(pk=sid)
    return end(list(qs), UserSessions.EndReason.REVOKED, request)


# ---------------------------------------------------------------- listing

def session_out(s, current=None) -> dict:
    return {
        "id": str(s.pk),
        "source": s.source,
        "source_label": SOURCE_LABELS.get(s.source, s.source or "Unknown"),
        "device": describe(s),
        "ip": s.ip,
        "signed_in_at": s.created.isoformat() if s.created else None,
        "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
        "signed_out_at": s.ended_at.isoformat() if s.ended_at else None,
        "end_reason": s.end_reason or None,
        "end_reason_label": s.get_end_reason_display() if s.end_reason else None,
        "is_active": s.is_active,
        "is_current": bool(current) and str(s.pk) == str(current),
    }


def my_sessions(user, request) -> dict:
    UserSessions = _model()
    current = current_sid(request)
    rows = list(UserSessions.objects.filter(user=user).order_by("-created")[:HISTORY])
    active = [r for r in rows if r.is_active]
    return {
        "current": current,
        "active": [session_out(r, current) for r in active],
        "history": [session_out(r, current) for r in rows],
        "one_device_rule": "You can be signed in on one device at a time. Signing in elsewhere signs this device out.",
    }


# ---------------------------------------------------------------- email + "this wasn't me"

def report_link(user, session) -> str:
    from authentication.utils.admin_users import API_URL

    token = signing.dumps({"u": str(user.pk), "s": str(session.pk)}, salt=REPORT_SALT, compress=True)
    return f"{API_URL}/api/v1/authentication/sessions/report?t={token}"


def read_report(token):
    """(payload, error)."""
    try:
        return signing.loads(token or "", salt=REPORT_SALT, max_age=REPORT_MAX_AGE), None
    except signing.SignatureExpired:
        return None, "This link has expired. Sign in to WaziPOS and check Profile -> Devices & sign-ins."
    except signing.BadSignature:
        return None, "This link is not valid."


def file_report(token, request):
    """POST from the report page: sign the reported device out. Returns (ok, message)."""
    UserSessions = _model()
    payload, error = read_report(token)
    if error:
        return False, error
    row = UserSessions.objects.filter(pk=payload.get("s"), user_id=payload.get("u")).first()
    if row is None:
        return False, "That sign-in was not found."
    if row.is_active:
        end([row], UserSessions.EndReason.REPORTED, request)
        message = "That device has been signed out. Change your password now so it can't sign in again."
    else:
        message = "That device is already signed out. Change your password to be safe."
    try:
        from utils.logging import create_log

        create_log("warning", f"Session reported as not the account holder: user {row.user_id}, session {row.pk}, ip {row.ip}")
    except Exception:
        pass
    return True, message


def _email_replaced(user, new, old_sessions):
    from core.notify import deliver_to_users, later

    when = timezone.localtime(new.created or timezone.now()).strftime("%d %b %Y, %H:%M")
    name = (user.first_name or "").strip().title() or "there"
    where = describe(new) + (f" (IP {new.ip})" if new.ip else "")
    old = ", ".join(sorted({describe(o) for o in old_sessions}))
    link = report_link(user, new)
    from authentication.utils.admin_users import APP_URL

    lines = [
        f"Hello {name},",
        f"Your WaziPOS account was just signed in on {where} on {when}.",
        f"WaziPOS keeps you signed in on one device at a time, so your session on {old} was signed out.",
        "If this was you, there's nothing to do.",
        f"Wasn't you? Sign that device out now: {link}",
        f"Then change your password: {APP_URL}/passwordReset",
        "You can see every sign-in in the app under Profile -> Devices & sign-ins.",
    ]
    later(lambda: deliver_to_users(
        [user], "New sign-in to your WaziPOS account", lines,
        email=True, data={"type": "session_replaced", "session": str(new.pk)},
    ))


# ---------------------------------------------------------------- password changes

def _password_changed(sender, instance, **kwargs):
    """A new password signs every other device out (the device changing it stays signed in)."""
    if not instance.pk or kwargs.get("raw"):
        return
    try:
        old = sender.objects.filter(pk=instance.pk).values_list("password", flat=True).first()
    except Exception:
        return
    if old is None or old == instance.password:
        return
    user_id = instance.pk

    def _end():
        from core.current_request import get_current_request

        UserSessions = _model()
        keep = None
        request = get_current_request()
        if request is not None:
            payload = _bearer_payload(request)
            if payload and str(payload.get("user_id") or "") == str(user_id):
                keep = payload.get("sid")
        qs = UserSessions.objects.filter(user_id=user_id, ended_at__isnull=True)
        if keep:
            qs = qs.exclude(pk=keep)
        end(list(qs), UserSessions.EndReason.REVOKED, request)

    transaction.on_commit(_end)


def connect_signals():
    from django.db.models.signals import pre_save

    from authentication.models import Users

    pre_save.connect(_password_changed, sender=Users, dispatch_uid="sessions-password-changed")


# ---------------------------------------------------------------- team presence (business admins)

ONLINE_MINUTES = 10  # last request within this = online (last_seen_at is written at most every TOUCH_EVERY)


def can_see_team(user, entity) -> bool:
    if entity is None:
        return False
    if getattr(user, "is_superuser", False):
        return True
    from core.notify import entity_admins

    return any(u.pk == user.pk for u in entity_admins(entity))


def _token_lifetime_seconds() -> float:
    life = (getattr(settings, "SIMPLE_JWT", {}) or {}).get("ACCESS_TOKEN_LIFETIME")
    try:
        return life.total_seconds()
    except Exception:
        return 24 * 3600


def _ago(dt, now) -> str:
    if not dt:
        return ""
    secs = max(0, (now - dt).total_seconds())
    if secs < 90:
        return "just now"
    if secs < 3600:
        return f"{int(secs // 60)} min ago"
    if secs < 86400:
        return f"{int(secs // 3600)} h ago"
    return timezone.localtime(dt).strftime("%d %b, %H:%M")


def _at(dt) -> str:
    return timezone.localtime(dt).strftime("%d %b, %H:%M") if dt else ""


def team_presence(entity) -> dict:
    """
    Everyone working in `entity` (its employees, owner and administrator) with:
      status  ONLINE  signed in, used the app in the last ONLINE_MINUTES
              IDLE    signed in, but no activity for a while
              OFFLINE not signed in
      reason  why, in words (signed out at…, signed in on another device, sign-in expired,
              working in another business, deactivated, never signed in…)
    plus the device, last activity and their shop-guard shift (on shift / last shift).
    """
    from authentication.models import Users
    from employees.models import Employees

    UserSessions = _model()
    now = timezone.now()
    life = _token_lifetime_seconds()

    employees = {}
    for e in Employees.objects.filter(entity=entity).select_related("user", "designation"):
        employees.setdefault(e.user_id, e)
    ids = set(employees)
    for attr in ("owner_id", "administrator_id"):
        uid = getattr(entity, attr, None)
        if uid:
            ids.add(uid)
    users = {u.pk: u for u in Users.objects.filter(pk__in=ids).select_related("entity")}

    # Latest session per user (active first, else most recent).
    latest = {}
    for s in UserSessions.objects.filter(user_id__in=ids).order_by("-created"):
        cur = latest.get(s.user_id)
        if cur is None or (s.ended_at is None and cur.ended_at is not None) or (
            (s.ended_at is None) == (cur.ended_at is None) and s.created > cur.created
        ):
            latest[s.user_id] = s

    shifts = {}
    try:
        from shopguard.models import StaffShifts

        for sh in StaffShifts.objects.filter(entity=entity, user_id__in=ids).order_by("user_id", "-clock_in_at"):
            shifts.setdefault(sh.user_id, sh)
    except Exception:
        pass

    from authentication.models import ShopDevices

    shop = list(ShopDevices.objects.filter(entity=entity, revoked_at__isnull=True).select_related("approved_by"))
    shop_ids = {d.device_id for d in shop}

    rows = []
    for uid, u in users.items():
        emp = employees.get(uid)
        s = latest.get(uid)
        role = "Owner" if uid == entity.owner_id else ("Administrator" if uid == getattr(entity, "administrator_id", None) else "")
        if not role and emp is not None and getattr(emp, "designation", None) is not None:
            role = str(getattr(emp.designation, "title", "") or "")
        status, reason = "OFFLINE", "Has never signed in since sign-in tracking started"

        if s is not None and s.ended_at is None:
            seen = s.last_seen_at or s.created
            idle = (now - seen).total_seconds()
            if idle > life:
                reason = f"Sign-in expired — no activity since {_at(seen)}"
            elif idle <= ONLINE_MINUTES * 60:
                status, reason = "ONLINE", f"Active {_ago(seen, now)}"
            else:
                status, reason = "IDLE", f"Signed in, last active {_ago(seen, now)}"
        elif s is not None:
            reason = {
                UserSessions.EndReason.LOGOUT: f"Signed out at {_at(s.ended_at)}",
                UserSessions.EndReason.REPLACED: f"Signed out at {_at(s.ended_at)} when their account signed in on another device",
                UserSessions.EndReason.REVOKED: f"Signed out from another device at {_at(s.ended_at)}",
                UserSessions.EndReason.REPORTED: f"Signed out at {_at(s.ended_at)} — sign-in reported as not them",
                UserSessions.EndReason.ADMIN: f"Signed out by WaziPOS at {_at(s.ended_at)}",
            }.get(s.end_reason, f"Signed out at {_at(s.ended_at)}")

        # Things that override being signed in here.
        if not u.is_active:
            status, reason = "OFFLINE", "Account deactivated"
        elif emp is not None and str(emp.is_active).lower() != "true" and role not in ("Owner", "Administrator"):
            status, reason = "OFFLINE", "Removed from this business (employee deactivated)"
        elif u.entity_id and u.entity_id != entity.pk and status != "OFFLINE":
            title = getattr(u.entity, "title", "") or "another business"
            status, reason = "AWAY", f"Signed in, but working in {title}"

        sh = shifts.get(uid)
        shift = None
        if sh is not None:
            if sh.status == "OPEN":
                shift = {"open": True, "text": f"On shift since {_at(sh.clock_in_at)}"}
            else:
                shift = {"open": False, "text": f"Last shift ended {_at(sh.clock_out_at or sh.updated)}" + (" (closed automatically)" if sh.auto_closed else "")}

        name = " ".join(x for x in (u.first_name, u.last_name) if x).strip().title() or u.phone or u.email or str(u.pk)
        rows.append({
            "user": str(uid),
            "name": name,
            "phone": u.phone or "",
            "role": role,
            "status": status,
            "reason": reason,
            "device": describe(s) if s is not None else None,
            "source_label": SOURCE_LABELS.get(s.source, "") if s is not None else None,
            "last_seen_at": (s.last_seen_at or s.created).isoformat() if s is not None else None,
            "shift": shift,
            # For "Make shop desktop": this sign-in (a desktop app with a device id) and whether
            # its computer already is the business's approved shop desktop.
            "session": str(s.pk) if s is not None and s.ended_at is None else None,
            "source": s.source if s is not None else None,
            "has_device_id": bool(s is not None and s.ended_at is None and getattr(s, "device_id", "")),
            "shop_device": bool(s is not None and getattr(s, "device_id", "") and s.device_id in shop_ids),
            # Work this person's device last reported as not yet sent (utils/unsent_alerts.py).
            "unsent": ({"total": s.unsent_total, "items": s.unsent_items or [],
                        "reported_at": s.unsent_reported_at.isoformat() if s.unsent_reported_at else None,
                        "signed_in": s.ended_at is None}
                       if s is not None and s.unsent_total and getattr(s, "unsent_entity_id", None) == entity.pk else None),
        })

    order = {"ONLINE": 0, "IDLE": 1, "AWAY": 2, "OFFLINE": 3}
    rows.sort(key=lambda r: (order.get(r["status"], 9), r["name"].lower()))
    counts = {k: sum(1 for r in rows if r["status"] == k) for k in order}
    shop_devices = [{
        "id": str(d.pk), "label": d.label or "Shop desktop", "created": d.created.isoformat(),
        "approved_by": (" ".join(x for x in (d.approved_by.first_name, d.approved_by.last_name) if x).strip().title()
                        if d.approved_by else ""),
    } for d in shop]
    return {"entity": str(entity.pk), "entity_title": entity.title, "online_minutes": ONLINE_MINUTES, "counts": counts,
            "people": rows, "shop_devices": shop_devices}


def approve_shop_device(user, entity, session_id):
    """The business's admin makes the computer behind a desktop-app sign-in its shop desktop.
    Returns (errors, device)."""
    from authentication.models import ShopDevices, Users
    from billing.services import is_entity_admin
    from employees.models import Employees

    if entity is None or not is_entity_admin(user, entity):
        return ["Only the business's owner and admins can choose its shop desktop."], None
    UserSessions = _model()
    s = UserSessions.objects.filter(pk=session_id, ended_at__isnull=True).select_related("user").first() if session_id else None
    if s is None:
        return ["That sign-in has ended. Ask them to sign in on the desktop again."], None
    if s.source != "DESKTOP" or not getattr(s, "device_id", ""):
        return ["Only the WaziPOS desktop app can be the shop desktop. Update the desktop app and sign in again."], None
    works_here = s.user_id in (entity.owner_id, getattr(entity, "administrator_id", None)) or \
        Employees.objects.filter(entity=entity, user_id=s.user_id).exists()
    if not works_here:
        return ["That person doesn't work in this business."], None
    d = ShopDevices.objects.filter(entity=entity, device_id=s.device_id, revoked_at__isnull=True).first()
    if d is None:
        d = ShopDevices.objects.create(entity=entity, device_id=s.device_id, label=describe(s)[:120], approved_by=user)
    return [], d


def remove_shop_device(user, entity, device_pk):
    """Stop a computer being the business's shop desktop. Returns errors."""
    from authentication.models import ShopDevices
    from billing.services import is_entity_admin

    if entity is None or not is_entity_admin(user, entity):
        return ["Only the business's owner and admins can change its shop desktop."]
    n = ShopDevices.objects.filter(entity=entity, pk=device_pk, revoked_at__isnull=True).update(
        revoked_at=timezone.now(), revoked_by=user)
    return [] if n else ["That shop desktop was already removed."]
