# saccos/committees.py
#
# A SACCO's committees, drawn from its own members (Omaria, 2026-12-31). The LOANS committee votes on
# every loan application (saccos/loans.py); it is made by itself and can't be closed.
#
#   SaccoCommittees {sacco}                                every committee and who sits on it
#   CommitteeHistory {sacco, committee}                    officials: every seat, past ones too
#   SaveSaccoCommittee {committee?, title, kind?, is_active?}
#   AddCommitteeMember {committee, member, note, started_on?}   note: the election, or why
#   RemoveCommitteeMember {seat, reason}
#
# WHO CHANGES THEM: the SACCO's Administrator (an official) or its owner / super admin, after an
# election. Not the chairperson, not a treasurer who holds the wallet even as the owner (roles._bound_by_office),
# nobody may add themselves, and whoever borrows or guarantees a loan that is still open can't
# change the loans committee until it is decided. Any number of seats, any active member, officials
# included. A seat is never deleted: it ends.

from django.db import transaction
from django.utils import timezone

from saccos.community import SaccoError, _bool, _date, _sacco, is_sacco_admin, membership
from saccos.models import Members, SaccoCommittees, SaccoCommitteeSeats, SaccoLoanGuarantors, SaccoLoans, SaccoOfficers

Committee, Seat = SaccoCommittees, SaccoCommitteeSeats
LOANS = Committee.Kind.LOANS
UNDECIDED = (SaccoLoans.Status.PENDING_GUARANTORS, SaccoLoans.Status.SUBMITTED)


def loans_committee(sacco, *, lock=False):
    row, _ = Committee.objects.get_or_create(sacco=sacco, kind=LOANS, defaults={"title": "Loans committee"})
    return Committee.objects.select_for_update().get(pk=row.pk) if lock else row


def sitting(committee):
    """Seats held now by members who are still active."""
    return committee.seats.filter(ended_on__isnull=True, member__isActive="true").select_related("member__user").order_by("started_on", "created")


def loan_member_ids(sacco):
    """User ids on the loans committee today."""
    return set(Seat.objects.filter(
        committee__sacco=sacco, committee__kind=LOANS, ended_on__isnull=True, member__isActive="true", member__user__isnull=False,
    ).values_list("member__user_id", flat=True))


def on_loans_committee(user, sacco):
    return user.pk in loan_member_ids(sacco)


# ---------------------------------------------------------------- who may change them

def cannot_change(user, sacco, committee=None):
    """Why this person can't change the committee (any committee when none is given), or None."""
    from saccos.roles import can, role_of

    if not can(user, sacco, "committees.manage"):
        return "Only the sacco's administrator can change committees"
    if not user.is_staff and role_of(user, sacco) != SaccoOfficers.Role.ADMIN:
        # The owner or a super admin who is also the chairperson.
        from saccos.payouts import officer_ids

        if user.pk in officer_ids(sacco, SaccoOfficers.Role.CHAIR):
            return "The chairperson can't change committees. The sacco's administrator does it."
    if committee is not None and committee.kind == LOANS and not user.is_staff:
        borrows = SaccoLoans.objects.filter(sacco=sacco, member__user=user, status__in=UNDECIDED).exists()
        backs = SaccoLoanGuarantors.objects.filter(loan__sacco=sacco, member__user=user, loan__status__in=UNDECIDED).exclude(
            status=SaccoLoanGuarantors.Status.DECLINED).exists()
        if borrows or backs:
            return "You are part of a loan the committee has not decided yet. Another administrator, or WaziPOS, must make this change."
    return None


def _changer(user, data, committee=None):
    sacco = _sacco(data.get("sacco"))
    why = cannot_change(user, sacco, committee)
    if why:
        raise SaccoError(why)
    return sacco


def _committee(sacco, data, *, lock=False):
    qs = Committee.objects.select_for_update() if lock else Committee.objects
    c = qs.filter(sacco=sacco, id=str(data.get("committee") or "") or None).first()
    if not c:
        raise SaccoError("Committee not found")
    return c


# ---------------------------------------------------------------- JSON

def seat_json(s, *, full=False):
    from saccos.community import _name

    out = {"id": str(s.id), "member": str(s.member_id), "name": s.member.display_name(), "membership_number": s.member.membershipNumber,
           "started_on": s.started_on.isoformat()}
    if full:
        out |= {"ended_on": s.ended_on.isoformat() if s.ended_on else None, "note": s.note, "end_reason": s.end_reason or None,
                "added_by": _name(s.added_by) if s.added_by_id else None, "ended_by": _name(s.ended_by) if s.ended_by_id else None}
    return out


def committee_json(c, user, *, full=False):
    seats = list(sitting(c))
    why = cannot_change(user, c.sacco, c)
    return {
        "id": str(c.id), "kind": c.kind, "kind_label": c.get_kind_display(), "title": c.title, "is_active": c.is_active,
        "members": [seat_json(s, full=full) for s in seats], "i_sit_here": any(s.member.user_id == user.pk for s in seats),
        "can_change": why is None, "cannot_change_why": why,
        # Two people must be able to vote before any loan can be decided.
        "problem": "Add at least two members: a loan needs two people who can vote." if c.kind == LOANS and len(seats) < 2 else None,
    }


# ---------------------------------------------------------------- actions

def committees(user, data):
    """SaccoCommittees {sacco}: members and officials."""
    sacco = _sacco(data.get("sacco"))
    official = is_sacco_admin(user, sacco)
    if not official and not membership(user, sacco):
        raise SaccoError("You are not a member of this sacco")
    loans_committee(sacco)
    rows = Committee.objects.filter(sacco=sacco).select_related("sacco")
    if not official:
        rows = rows.filter(is_active=True)
    out = [committee_json(c, user, full=official) for c in rows]
    out.sort(key=lambda c: (c["kind"] != LOANS, not c["is_active"]))
    return {"committees": out, "can_manage": cannot_change(user, sacco) is None}


def history(user, data):
    """CommitteeHistory {sacco, committee}: every seat, newest first."""
    sacco = _sacco(data.get("sacco"))
    c = _committee(sacco, data)
    return [seat_json(s, full=True) for s in c.seats.select_related("member__user", "added_by", "ended_by")[:300]]


@transaction.atomic
def save(user, data):
    """SaveSaccoCommittee {sacco, committee?, title, kind?, is_active?}. The loans committee is never closed."""
    sacco = _changer(user, data)
    c = _committee(sacco, data, lock=True) if data.get("committee") else Committee(sacco=sacco)
    title = " ".join(str(data.get("title", c.title) or "").split())[:80]
    if not title:
        raise SaccoError("Give the committee a name")
    if c._state.adding:
        kind = str(data.get("kind") or "OTHER").upper()
        if kind == LOANS or kind not in Committee.Kind.values:
            raise SaccoError("Pick the kind of committee")
        c.kind = kind
    c.title = title
    if "is_active" in data:
        c.is_active = _bool(data.get("is_active"))
        if not c.is_active and c.kind == LOANS:
            raise SaccoError("The loans committee can't be closed: it decides every loan")
    c.save()
    return committee_json(c, user, full=True)


@transaction.atomic
def add_member(user, data):
    """AddCommitteeMember {sacco, committee, member, note, started_on?}: today, or since an election already held."""
    sacco = _changer(user, data)
    c = _committee(sacco, data, lock=True)
    _changer(user, data, c)
    if not c.is_active:
        raise SaccoError("This committee is closed")
    m = Members.objects.filter(entity=sacco, id=str(data.get("member") or "") or None, isActive="true").select_related("user").first()
    if not m:
        raise SaccoError("Pick an active member of the sacco")
    if m.user_id is None:
        raise SaccoError(f"{m.display_name()} has no account yet, so they couldn't vote. Ask them to sign up first.")
    if m.user_id == user.pk:
        raise SaccoError("You can't add yourself. Another administrator, or WaziPOS, must do it.")
    note = " ".join(str(data.get("note") or "").split())[:200]
    if not note:
        raise SaccoError("Say which election or decision put them on the committee")
    start = _date(data.get("started_on"), "Start date") if data.get("started_on") else timezone.localdate()
    if start > timezone.localdate():
        raise SaccoError("The start date can't be in the future: add them when their term begins")
    if c.seats.filter(member=m, ended_on__isnull=True).exists():
        raise SaccoError(f"{m.display_name()} is already on this committee")
    seat = Seat.objects.create(committee=c, member=m, started_on=start, note=note, added_by=user)
    from saccos.loans import _tell

    _tell(sacco, [m.user], f"{sacco.title}: you are on the {c.title.lower()}", [f"You were added to the {c.title.lower()} of {sacco.title}. {note}."])
    return {**committee_json(c, user, full=True), "saved_seat": seat_json(seat, full=True)}


@transaction.atomic
def remove_member(user, data):
    """RemoveCommitteeMember {sacco, seat, reason}: from today. Their votes stay on record but no longer
    count on loans still open; a loan is only ever decided by a vote, never by a removal."""
    sacco = _changer(user, data)
    found = Seat.objects.filter(committee__sacco=sacco, id=str(data.get("seat") or "") or None).first()
    if not found:
        raise SaccoError("Committee member not found")
    c = Committee.objects.select_for_update().get(pk=found.committee_id)
    _changer(user, data, c)
    seat = Seat.objects.select_for_update().get(pk=found.pk)
    if seat.ended_on:
        raise SaccoError("They already left this committee")
    reason = " ".join(str(data.get("reason") or "").split())[:200]
    if not reason:
        raise SaccoError("Say why they are leaving the committee")
    seat.ended_on, seat.end_reason, seat.ended_by = max(timezone.localdate(), seat.started_on), reason, user
    seat.save()
    from saccos.loans import _tell

    _tell(sacco, [seat.member.user], f"{sacco.title}: you left the {c.title.lower()}", [f"You are no longer on the {c.title.lower()} of {sacco.title}. {reason}."])
    return committee_json(c, user, full=True)
