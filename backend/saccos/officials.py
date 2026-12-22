# saccos/officials.py
#
# The SACCO's officials and their terms in office (models SaccoOfficers, SaccoOfficerTenures).
# An official is a person in the SACCO's leadership; each term is a role held from term_from
# to term_to (empty: until further notice). Officials are "current" on a day when a term
# covers it (SaccoOfficers.objects.current()), so terms end and future terms begin by date.
#
#   SaccoOfficers                     current officials, with their current term
#   OfficerTenures {officer?}         every term, newest first (one official, or all)
#   SaveSaccoOfficer {phone, role, term_from?, term_to?, note?}
#       Appoint someone, or give a current official a new role: their open term ends the day
#       before the new one starts. The same role again just updates the current term's dates.
#   UpdateOfficerTenure {tenure, term_from?, term_to?, note?, end_reason?}   fix a term's dates
#   RemoveSaccoOfficer {officer, term_to?, reason?}   end the current term (default today)
#
# Rules: a person's terms never overlap; every role but patron and committee member has one
# holder at a time; the end of a term is not before its start; you can't remove yourself.

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from authentication.models import Users
from saccos.community import SaccoError, _admin_ctx, _date, _name, _phone_candidates
from saccos.models import SaccoOfficers, SaccoOfficerTenures
from saccos.roles import role_of as _role_of

Tenure = SaccoOfficerTenures


def _tenure_json(t):
    today = timezone.localdate()
    if t.term_from > today:
        state = "UPCOMING"
    elif t.term_to and t.term_to < today:
        state = "ENDED"
    else:
        state = "CURRENT"
    return {
        "id": str(t.id), "officer": str(t.officer_id), "name": _name(t.officer.user), "role": t.role, "role_label": t.get_role_display(),
        "term_from": t.term_from.isoformat(), "term_to": t.term_to.isoformat() if t.term_to else None, "state": state,
        "note": t.note, "end_reason": t.end_reason,
    }


def _officer_json(o):
    t = o.current_tenure()
    return {
        "id": str(o.id), "name": _name(o.user), "phone": o.user.phone, "role": t.role if t else o.role,
        "term_from": t.term_from.isoformat() if t else None, "term_to": t.term_to.isoformat() if t and t.term_to else None,
        "tenure": str(t.id) if t else None,
    }


def officers(user, data):
    """SaccoOfficers {sacco}: the owner, then the officials in office today."""
    sacco = _admin_ctx(user, data)
    rows = [{"id": "owner", "name": _name(sacco.owner), "phone": sacco.owner.phone, "role": "OWNER", "term_from": None, "term_to": None, "tenure": None}] if sacco.owner_id else []
    rows += [_officer_json(o) for o in SaccoOfficers.objects.current().filter(sacco=sacco).select_related("user")]
    return rows


def tenures(user, data):
    """OfficerTenures {sacco, officer?}: every term, newest first."""
    sacco = _admin_ctx(user, data)
    qs = Tenure.objects.filter(officer__sacco=sacco).select_related("officer__user")
    if data.get("officer"):
        qs = qs.filter(officer_id=str(data.get("officer")))
    return [_tenure_json(t) for t in qs.order_by("-term_from", "-created")[:300]]


def _overlaps(qs, start, end):
    """Terms in qs that share a day with [start, end] (end None: open-ended)."""
    qs = qs.filter(Q(term_to__isnull=True) | Q(term_to__gte=start))
    return qs.filter(term_from__lte=end) if end else qs


def _check(sacco, officer, role, start, end, exclude=None):
    if end and end < start:
        raise SaccoError("A term can't end before it starts")
    own = _overlaps(Tenure.objects.filter(officer=officer), start, end)
    if exclude is not None:
        own = own.exclude(pk=exclude.pk)
    if own.exists():
        raise SaccoError(f"{_name(officer.user)} already has a term in office during those dates")
    if role in Tenure.SINGLE_SEAT:
        seat = _overlaps(Tenure.objects.filter(officer__sacco=sacco, role=role, officer__is_active=True), start, end).exclude(officer=officer)
        if exclude is not None:
            seat = seat.exclude(pk=exclude.pk)
        holder = seat.select_related("officer__user").first()
        if holder:
            until = f"until {holder.term_to:%d %b %Y}" if holder.term_to else "with no end date"
            raise SaccoError(
                f"{_name(holder.officer.user)} is {holder.get_role_display().lower()} from {holder.term_from:%d %b %Y} {until}. "
                "End their term first, or start this one after it."
            )


@transaction.atomic
def save_officer(user, data):
    """SaveSaccoOfficer {sacco, phone, role, term_from?, term_to?, note?}."""
    sacco = _admin_ctx(user, data)
    candidates = _phone_candidates(data.get("phone"))
    person = Users.objects.filter(phone__in=candidates).first() if candidates else None
    if not person:
        raise SaccoError("No WaziPOS account uses that number")
    role = str(data.get("role") or SaccoOfficers.Role.OFFICER).upper()
    if role not in SaccoOfficers.Role.values:
        raise SaccoError("Pick a role")
    if person.pk == user.pk and _role_of(user, sacco) not in ("OWNER", "SUPER_ADMIN"):
        raise SaccoError("Ask another official to change your own role")
    start = _date(data.get("term_from"), "Start of term") if data.get("term_from") else timezone.localdate()
    end = _date(data.get("term_to"), "End of term") if data.get("term_to") else None
    note = str(data.get("note") or "").strip()[:200] or None

    officer, _ = SaccoOfficers.objects.select_for_update().get_or_create(sacco=sacco, user=person, defaults={"role": role, "appointed_by": user})
    open_term = officer.tenures.filter(Q(term_to__isnull=True) | Q(term_to__gte=start), term_from__lte=start).order_by("-term_from").first()
    if open_term and open_term.role == role and officer.is_active:
        # Same role: adjust the current term rather than starting another.
        _check(sacco, officer, role, open_term.term_from, end, exclude=open_term)
        open_term.term_to = end
        if note:
            open_term.note = note
        open_term.save()
        tenure = open_term
    else:
        if open_term:
            # A new role (or a return after removal): the running term ends the day before.
            if open_term.term_from >= start:
                raise SaccoError("The new term must start after the current one began. Edit the current term instead.")
            open_term.term_to, open_term.ended_by = start - timedelta(days=1), user
            open_term.end_reason = open_term.end_reason or f"Became {SaccoOfficers.Role(role).label.lower()}"
            open_term.save()
        _check(sacco, officer, role, start, end)
        tenure = Tenure.objects.create(officer=officer, role=role, term_from=start, term_to=end, note=note, appointed_by=user)
    officer.role, officer.is_active, officer.appointed_by = role, True, user
    officer.save(update_fields=["role", "is_active", "appointed_by"])
    return {**_officer_json(officer), "saved_tenure": _tenure_json(tenure)}


@transaction.atomic
def update_tenure(user, data):
    """UpdateOfficerTenure {sacco, tenure, term_from?, term_to?, note?, end_reason?}: correct a term."""
    sacco = _admin_ctx(user, data)
    t = Tenure.objects.select_for_update().filter(officer__sacco=sacco, id=str(data.get("tenure") or "")).select_related("officer__user").first()
    if not t:
        raise SaccoError("Term not found")
    start = _date(data.get("term_from"), "Start of term") if data.get("term_from") else t.term_from
    if "term_to" in data:
        end = _date(data.get("term_to"), "End of term") if data.get("term_to") else None
    else:
        end = t.term_to
    _check(sacco, t.officer, t.role, start, end, exclude=t)
    t.term_from, t.term_to = start, end
    if "note" in data:
        t.note = str(data.get("note") or "").strip()[:200] or None
    if "end_reason" in data:
        t.end_reason = str(data.get("end_reason") or "").strip()[:200] or None
    t.save()
    return _tenure_json(t)


@transaction.atomic
def remove_officer(user, data):
    """RemoveSaccoOfficer {sacco, officer, term_to?, reason?}: end their term (default today)."""
    sacco = _admin_ctx(user, data)
    o = SaccoOfficers.objects.select_for_update().filter(sacco=sacco, id=str(data.get("officer") or "")).select_related("user").first()
    if not o:
        raise SaccoError("Officer not found")
    if o.user_id == user.pk and sacco.owner_id != user.pk:
        raise SaccoError("Ask another official to remove you")
    end = _date(data.get("term_to"), "End of term") if data.get("term_to") else timezone.localdate()
    reason = str(data.get("reason") or "").strip()[:200] or None
    running = o.tenures.filter(Q(term_to__isnull=True) | Q(term_to__gt=end)).order_by("-term_from")
    for t in running:
        if t.term_from > end:
            t.delete()  # a term that had not started yet
            continue
        t.term_to, t.ended_by, t.end_reason = end, user, reason or t.end_reason or "Left office"
        t.save()
    if not o.tenures.exists():
        # An official from before terms were kept: record the term they served.
        Tenure.objects.create(officer=o, role=o.role, term_from=min(o.created.date(), end), term_to=end, ended_by=user, end_reason=reason or "Left office")
    if end <= timezone.localdate():
        o.is_active = False
        o.save(update_fields=["is_active"])
    return {"removed": True, "term_to": end.isoformat()}
