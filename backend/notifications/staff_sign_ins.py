# notifications/staff_sign_ins.py — the owner hears when an employee signs in or out (user rule, 2026-12-30).
#
# Sign-in:  a new UserSessions row (post_save), told at once.
# Sign-out: sessions are ended with a queryset update, which sends no signal, so a job looks every
#           minute (told_sign_outs). A sign-in elsewhere ends the old session too: the sign-in
#           notice covers that one.
# Email + push + live alert to the owner; no SMS.

from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from utils.logging import create_log

LOOK_BACK = timedelta(minutes=60)


def _tell(session, signed_in):
    from authentication.utils.sessions import describe
    from billing.outage import is_employee, person
    from billing.services import _name
    from core.notify import deliver_to_users, later

    user = session.user
    entity = getattr(user, "entity", None)
    owner = getattr(entity, "owner", None)
    if owner is None or not is_employee(user, entity):
        return False
    at = timezone.localtime(session.created if signed_in else session.ended_at)
    did = "signed in" if signed_in else ("signed out" if session.end_reason == "LOGOUT" else "was signed out")
    subject = f"{_name(entity)}: {person(user)} {did}"
    line = f"{person(user)} {did} {'on' if signed_in else 'from'} {describe(session)} at {at:%H:%M} on {at:%d %b %Y}."
    later(lambda: deliver_to_users([owner], subject, [line], email=True, push=True,
                                   data={"type": "staff_sign_in" if signed_in else "staff_sign_out", "user": str(user.pk)}))
    return True


def _signed_in(sender, instance, created, **kwargs):
    if not created or kwargs.get("raw"):
        return
    try:
        _tell(instance, True)
    except Exception as e:  # noqa: BLE001 — a notice must never block signing in
        create_log("error", f"Staff sign-in notice failed: {e}")


def tell_sign_outs():
    """Employees' sessions that ended in the last hour, each told once."""
    from authentication.models import UserSessions

    now, told = timezone.now(), 0
    rows = (UserSessions.objects.filter(ended_at__gte=now - LOOK_BACK, ended_at__lte=now)
            .exclude(end_reason=UserSessions.EndReason.REPLACED).select_related("user", "user__entity", "user__entity__owner"))
    for s in rows:
        if not cache.add(f"staff-signed-out:{s.pk}", 1, timeout=int(LOOK_BACK.total_seconds()) * 2):
            continue
        try:
            told += bool(_tell(s, False))
        except Exception as e:  # noqa: BLE001
            create_log("error", f"Staff sign-out notice failed: {e}")
    return told


def connect():
    from django.apps import apps
    from django.db.models.signals import post_save

    post_save.connect(_signed_in, sender=apps.get_model("authentication.UserSessions"), dispatch_uid="staff-signed-in")
