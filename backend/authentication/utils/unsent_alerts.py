# authentication/utils/unsent_alerts.py
#
# Work that may be stuck on a staff device. The business admin's device and the shop desktop work
# offline; employees' devices only while the business is out of tokens (billing.services.can_work_offline,
# billing/outage.py, which reminds the admins then). At other times anyone else's device that holds unsent work is a risk
# the admins should know about. Three alerts, by email to the business's admins
# (core.notify.deliver_to_entity; no SMS, notification policy):
#
#   1. refused(user, entity, what)  a staff device tried to send sales made offline and the
#                                   server refused them (they must be made again online).
#                                   At most once per person per day.
#   2. record(user, request, data)  the app reports what this device holds unsent
#                                   (ReportUnsentWork, utils/unsentReporter.ts). Kept on the
#                                   sign-in session; admins are told when a staff device starts
#                                   holding unsent work, then at most once a day while it does.
#   3. sweep()                      every 15 minutes: a staff sign-in that ended (signed out,
#                                   signed in elsewhere, password changed, reported) or lapsed
#                                   while its device still reported unsent work: told once.
#
# The admin's own device is the offline device and never triggers these.

from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from utils.logging import create_log

DAILY = timedelta(hours=24)
MAX_ITEMS = 12


def _name(user):
    n = " ".join(x for x in (getattr(user, "first_name", ""), getattr(user, "last_name", "")) if x).strip().title()
    return n or "A staff member"


def _biz(entity):
    from billing.services import _name as biz_name

    return biz_name(entity) or "your business"


def _admin_name(entity):
    from authentication.models import Users
    from billing.services import offline_holder_id

    u = Users.objects.filter(pk=offline_holder_id(entity)).first()
    return _name(u) if u else "the business admin"


def watched(user, entity, device_id=None):
    """A staff member of a real business, not on one of its offline devices (the admin's device
    or its approved shop desktop). device_id: the device judged (default: the current request's)."""
    from billing.services import can_work_offline

    if entity is None or getattr(entity, "entity_type", "") in ("Default", "Bank"):
        return False
    return not can_work_offline(user, entity, device_id=device_id)


def _what(items):
    parts = [f"{int(i.get('count') or 0)} {str(i.get('label') or i.get('key') or 'items')}" for i in (items or []) if int(i.get("count") or 0) > 0]
    return ", ".join(parts) or "unsent work"


def _tell(entity, subject, lines, kind, user):
    from core.notify import deliver_to_entity, later

    later(lambda: deliver_to_entity(entity, subject, lines, email=True, data={"type": kind, "user": str(user.pk)}))


# ---------------------------------------------------------------- 1. refused offline sales

def refused(user, entity, what="sales made offline"):
    if not watched(user, entity):
        return
    key = f"unsent-refused:{entity.pk}:{user.pk}:{timezone.localdate():%Y%m%d}"
    if not cache.add(key, 1, timeout=int(DAILY.total_seconds())):
        return
    name = _name(user)
    _tell(entity, f"{_biz(entity)}: offline sales from {name} were refused", [
        f"{name}'s device tried to send {what} to {_biz(entity)}, and WaziPOS refused them.",
        f"Only {_admin_name(entity)}'s device and the shop desktop can sell offline; other staff devices can only while "
        "the business is out of tokens. These sales are not recorded: they must be made again online, and the stock and cash checked.",
        "They stay on that device; they are never wiped.",
    ], "unsent_refused", user)


# ---------------------------------------------------------------- 2. the device reports

def _clean(items):
    out = []
    for i in (items or [])[:MAX_ITEMS]:
        if not isinstance(i, dict):
            continue
        try:
            count = max(0, int(i.get("count") or 0))
        except (TypeError, ValueError):
            continue
        out.append({"key": str(i.get("key") or "")[:40], "label": str(i.get("label") or "")[:80], "count": count})
    return out


def record(user, request, data):
    """ReportUnsentWork {items: [{key, label, count}]} for the signed-in device. Returns what was kept."""
    from authentication.models import UserSessions
    from authentication.utils.sessions import current_sid

    sid = current_sid(request)
    s = UserSessions.objects.filter(pk=sid, user=user, ended_at__isnull=True).first() if sid else None
    if s is None:
        return {"total": 0, "kept": False}
    items = _clean(data.get("items"))
    total = sum(i["count"] for i in items)
    entity = getattr(user, "entity", None)
    before = s.unsent_total or 0
    now = timezone.now()
    s.unsent_items, s.unsent_total, s.unsent_reported_at = items, total, now
    s.unsent_entity = entity if total else s.unsent_entity
    fields = ["unsent_items", "unsent_total", "unsent_reported_at", "unsent_entity"]
    alert = (total > 0 and watched(user, entity)
             and (before == 0 or not s.unsent_alerted_at or now - s.unsent_alerted_at >= DAILY))
    if alert:
        s.unsent_alerted_at = now
        fields.append("unsent_alerted_at")
    s.save(update_fields=fields)
    if alert:
        from authentication.utils.sessions import describe

        name = _name(user)
        _tell(entity, f"{_biz(entity)}: unsent work on {name}'s device", [
            f"{name}'s {describe(s)} holds work not yet sent to WaziPOS: {_what(items)}.",
            f"Cash sales kept there while {_biz(entity)} was out of tokens, or up to a day after, are sent by themselves. "
            "Other sales made offline there are refused and must be made again online.",
            f"Other work (stock received, orders to suppliers, requests) is sent once {name} is online on that device.",
        ], "unsent_reported", user)
    return {"total": total, "kept": True}


# ---------------------------------------------------------------- 3. sign-ins that ended or lapsed

def sweep():
    """Staff sign-ins that ended or lapsed while their device held unsent work: tell the admins once."""
    from authentication.models import UserSessions
    from authentication.utils.sessions import _token_lifetime_seconds, describe

    now = timezone.now()
    lapsed_before = now - timedelta(seconds=_token_lifetime_seconds())
    from django.db.models import Q

    rows = (UserSessions.objects.select_related("user", "unsent_entity")
            .filter(unsent_total__gt=0, unsent_gone_alerted_at__isnull=True, unsent_entity__isnull=False)
            .filter(Q(ended_at__isnull=False) | Q(last_seen_at__lt=lapsed_before)))[:200]
    told = 0
    for s in rows:
        UserSessions.objects.filter(pk=s.pk).update(unsent_gone_alerted_at=now)
        entity, user = s.unsent_entity, s.user
        if not watched(user, entity, device_id=s.device_id or ""):
            continue
        name = _name(user)
        how = ({
            UserSessions.EndReason.LOGOUT: "signed out",
            UserSessions.EndReason.REPLACED: "signed in on another device",
            UserSessions.EndReason.REVOKED: "was signed out from another device",
            UserSessions.EndReason.REPORTED: "was signed out (sign-in reported as not them)",
            UserSessions.EndReason.ADMIN: "was signed out by WaziPOS",
        }.get(s.end_reason, "signed out") if s.ended_at else "has not used the app for a while (sign-in expired)")
        try:
            _tell(entity, f"{_biz(entity)}: {name} left work unsent on a device", [
                f"{name} {how}, and their {describe(s)} still held work not sent to WaziPOS: {_what(s.unsent_items)}.",
                f"Only {name}, signing in again on that same device, can send it. It is kept there, never wiped.",
                f"Sales kept there while {_biz(entity)} was out of tokens, or up to a day after, are then recorded. Other sales made "
                "offline on a staff device are refused: make them again online and check the stock and cash.",
            ], "unsent_left", user)
            told += 1
        except Exception as e:
            create_log("error", f"Unsent-work alert for session {s.pk} failed: {e}")
    return told
