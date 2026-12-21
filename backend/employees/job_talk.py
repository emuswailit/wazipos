# employees/job_talk.py — conversations between a business and a job seeker (user rule, 2026-12-12).
#
# Every talk about an application happens here, and WaziPOS can see it:
#   * one thread per application (JobMessages); the business's admins and the applicant write in it;
#   * status changes (shortlisted, interview, offer, hired, not selected, withdrawn) are logged in it;
#   * phone numbers, emails and chat / social links typed into a message are HIDDEN from the other
#     side (the original is kept for WaziPOS admins), so talks don't move off WaziPOS;
#   * notices about new messages carry no message text: "open WaziPOS to read and reply";
#   * WaziPOS admins read any thread (Admin → Job conversations); each read is logged.
# The same scrub hides contacts in adverts shown to job seekers and in a locked applicant's
# cover note (contacts are what the business pays tokens to open: employees/jobs.unlock_cv).

import re

from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone

HIDDEN = "[contact hidden — keep talks on WaziPOS]"
NOTICE = ("Keep every talk about this job on WaziPOS. WaziPOS can see these messages; phone numbers, "
          "emails and chat links are hidden.")

_PHONE = re.compile(r"(?<!\d)(?:\+?\s?254|0)[\s\-.]?(?:[17]\d{2})[\s\-.]?\d{3}[\s\-.]?\d{3}(?!\d)")
_DIGITS = re.compile(r"(?<!\d)(?:\d[\s\-.]?){9,12}\d(?!\d)")  # long runs of digits written with spaces / dots
_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+\s?(?:@|\(at\)|\[at\])\s?[A-Za-z0-9.\-]+\s?(?:\.|\(dot\)|\[dot\])\s?[A-Za-z]{2,}", re.I)
_CHAT = re.compile(r"(?:https?://)?(?:www\.)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|t\.me|telegram\.me|m\.me|"
                   r"instagram\.com|facebook\.com|fb\.com|tiktok\.com|x\.com|twitter\.com|linkedin\.com/in)\S*", re.I)
_URL = re.compile(r"(?:https?://|www\.)\S+", re.I)


def scrub(text, allow_links=False):
    """(text with contacts hidden, whether anything was hidden). Video-call links pass when allow_links."""
    if not text:
        return text, False
    out = str(text)
    hit = False
    patterns = [_CHAT, _EMAIL, _PHONE, _DIGITS] + ([] if allow_links else [_URL])
    for rx in patterns:
        new = rx.sub(HIDDEN, out)
        if new != out:
            hit, out = True, new
    return out, hit


def clean(text, allow_links=False):
    return scrub(text, allow_links)[0]


# ---------------------------------------------------------------- access

def _is_platform_admin(user):
    from billing.services import is_platform_admin

    return is_platform_admin(user)


def _side_of(user, app):
    """EMPLOYER / APPLICANT for a party to the application, else None."""
    from employees.jobs import is_entity_admin

    if app.applicant_id == getattr(user, "id", None):
        return "APPLICANT"
    try:
        if is_entity_admin(user, app.advert.entity):
            return "EMPLOYER"
    except Exception:  # noqa: BLE001
        pass
    return None


def _application(user, data, *, lock=False):
    from employees.jobs import JobError, _text
    from employees.models import JobApplications

    app_id = _text(data, "application_id", required=True, label="Application")
    qs = JobApplications.objects.select_related("advert", "advert__entity", "applicant")
    if lock:
        qs = qs.select_for_update()
    app = qs.filter(id=app_id).first()
    if app is None:
        raise JobError("Not found", ["That application doesn't exist"])
    side = _side_of(user, app)
    if side is None:
        raise JobError("Not allowed", ["Only the business and the job seeker can see this conversation"])
    return app, side


# ---------------------------------------------------------------- output

def message_out(m, *, admin=False):
    out = {
        "id": str(m.id),
        "side": m.side,
        "sender": _name(m.sender) if m.side != "SYSTEM" else "WaziPOS",
        "body": m.body,
        "contacts_hidden": m.had_contacts,
        "read": bool(m.read_at),
        "created": m.created.isoformat(),
    }
    if admin:
        out["original_body"] = m.original_body or None
    return out


def _name(u):
    if u is None:
        return None
    return " ".join(p for p in [u.first_name, u.last_name] if p).strip() or "WaziPOS user"


def unread_for(app_ids, side):
    """{application id: messages the given side hasn't read yet} (written by the other side)."""
    from employees.models import JobMessages

    other = "APPLICANT" if side == "EMPLOYER" else "EMPLOYER"
    rows = (JobMessages.objects.filter(application_id__in=list(app_ids), side__in=[other, "SYSTEM"] if side == "APPLICANT" else [other], read_at__isnull=True)
            .values("application_id").annotate(n=Count("id")))
    return {str(r["application_id"]): r["n"] for r in rows}


# ---------------------------------------------------------------- parties

def thread(user, data):
    """JobThread {application_id}: the conversation; what the other side wrote is marked read."""
    from employees.models import JobMessages

    app, side = _application(user, data)
    other = ["EMPLOYER", "SYSTEM"] if side == "APPLICANT" else ["APPLICANT"]
    JobMessages.objects.filter(application=app, side__in=other, read_at__isnull=True).update(read_at=timezone.now())
    msgs = list(JobMessages.objects.filter(application=app).select_related("sender").order_by("created")[:500])
    return {
        "application_id": str(app.id),
        "advert": {"id": str(app.advert_id), "title": app.advert.title, "entity": app.advert.entity.title},
        "me": side,
        "can_write": _can_write(app, side),
        "notice": NOTICE,
        "messages": [message_out(m) for m in msgs],
    }


def _can_write(app, side):
    if side == "APPLICANT":
        return app.status not in ("WITHDRAWN", "REJECTED")
    return app.status != "WITHDRAWN"


def send(user, data):
    """SendJobMessage {application_id, body}: a message to the other side (contacts hidden)."""
    from employees.jobs import JobError, _text
    from employees.models import JobMessages

    with transaction.atomic():
        app, side = _application(user, data, lock=True)
        if not _can_write(app, side):
            raise JobError("Conversation closed", ["This application is closed, so the conversation is read-only"])
        body = _text(data, "body", required=True, max_len=2000, label="Message")
        m = post(app, side, body, sender=user)
    _tell_other_side(app, side)
    return {"message": message_out(m), "contacts_hidden": m.had_contacts}


def post(app, side, body, sender=None, allow_links=False):
    """Add a line to the thread (scrubbed). Used for messages and for status changes."""
    from employees.models import JobMessages

    shown, hit = scrub(body, allow_links=allow_links)
    return JobMessages.objects.create(application=app, sender=sender, side=side, body=shown, original_body=body if hit else "", had_contacts=hit)


def log_status(app, status, by=None, extra=""):
    """A SYSTEM line for a status change, so the whole story is in the thread."""
    labels = {"SUBMITTED": "Application sent", "SHORTLISTED": "Shortlisted", "INTERVIEW": "Invited to an interview",
              "OFFERED": "Offered the job", "HIRED": "Hired", "REJECTED": "Not selected", "WITHDRAWN": "Application withdrawn"}
    try:
        from employees.models import JobMessages

        text = labels.get(status, status.title()) + (f": {extra}" if extra else "")
        shown, hit = scrub(text, allow_links=True)
        JobMessages.objects.create(application=app, sender=by, side="SYSTEM", body=shown, original_body=text if hit else "", had_contacts=hit)
    except Exception:  # noqa: BLE001 - the log line never blocks the change
        pass


def _tell_other_side(app, side):
    """A notice with no message text: the reply has to happen on WaziPOS."""
    from core.notify import notify_entity, notify_users

    title = app.advert.title
    if side == "APPLICANT":
        who = _name(app.applicant) or "An applicant"
        notify_entity(app.advert.entity, f"New message: {title}", [f"{who} sent you a message about {title}.", "Open Jobs → Hiring in WaziPOS to read and reply."],
                      email=True, push=True, data={"type": "job_message", "application": str(app.id)})
    else:
        notify_users([app.applicant], f"Message from {app.advert.entity.title}", [f"{app.advert.entity.title} sent you a message about {title}.",
                     "Open Jobs → My applications in WaziPOS to read and reply."], email=True, push=True,
                     data={"type": "job_message", "application": str(app.id)})


# ---------------------------------------------------------------- WaziPOS admins

def admin_threads(admin, data):
    """AdminJobThreads {q?, flagged?}: conversations, latest first; flagged = someone tried to share contacts."""
    from employees.jobs import JobError
    from employees.models import JobApplications

    if not _is_platform_admin(admin):
        raise JobError("Not allowed", ["Only WaziPOS admins can see job conversations"])
    qs = (JobApplications.objects.select_related("advert", "advert__entity", "applicant")
          .annotate(n=Count("messages"), last=Max("messages__created"),
                    flagged=Count("messages", filter=Q(messages__had_contacts=True)))
          .filter(n__gt=0))
    if str((data or {}).get("flagged") or "").lower() in ("1", "true", "yes"):
        qs = qs.filter(flagged__gt=0)
    q = str((data or {}).get("q") or "").strip()
    if q:
        qs = qs.filter(Q(advert__title__icontains=q) | Q(advert__entity__title__icontains=q) | Q(id__icontains=q))
    rows = []
    for a in qs.order_by("-last")[:200]:
        rows.append({
            "application_id": str(a.id), "advert": a.advert.title, "entity": a.advert.entity.title,
            "applicant": _name(a.applicant), "status": a.status, "messages": a.n, "flagged": a.flagged,
            "last": a.last.isoformat() if a.last else None,
        })
    return {"threads": rows}


def admin_thread(admin, data):
    """AdminJobThread {application_id}: the whole conversation with hidden contacts shown; the read is logged."""
    from employees.jobs import JobError, _text
    from employees.models import JobApplications, JobMessages

    if not _is_platform_admin(admin):
        raise JobError("Not allowed", ["Only WaziPOS admins can see job conversations"])
    app_id = _text(data, "application_id", required=True, label="Application")
    app = JobApplications.objects.select_related("advert", "advert__entity", "applicant").filter(id=app_id).first()
    if app is None:
        raise JobError("Not found", ["That application doesn't exist"])
    try:
        from network.services import log_admin_action

        log_admin_action(admin, "ReadJobConversation", {"application_id": str(app.id)})
    except Exception:  # noqa: BLE001
        pass
    msgs = JobMessages.objects.filter(application=app).select_related("sender").order_by("created")
    return {
        "application_id": str(app.id), "advert": app.advert.title, "entity": app.advert.entity.title,
        "applicant": _name(app.applicant), "status": app.status, "cv_unlocked": bool(app.cv_unlocked_at),
        "messages": [message_out(m, admin=True) for m in msgs],
    }
