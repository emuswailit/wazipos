# saccos/community.py
#
# The member side of saccos on WaziPOS (Community -> Saccos) and the officials'
# Sacco console. Models: the "Member contributions" block in saccos/models.py.
#
#   Membership  a sacco is an Entities row of type "Sacco". Its members are
#               saccos.Members rows (one per sacco), so one WaziPOS user can be a
#               member of many saccos. People ask to join from "Find a sacco"; the
#               officials approve, or add members by phone.
#   Plans       shares, savings, welfare, subscription, loan repayment...: daily,
#               weekly, fortnightly or monthly (cycle n due on cycle_start + (n-1)
#               periods), or FLEXIBLE (no schedule). Mandatory plans include every
#               active member; others are joined by choice.
#   Rotation    optional per plan (merry-go-round / table banking): cycle n's pot
#               goes to the enrolled member at place ((n-1) mod count) + 1, by join
#               order unless officials reorder. The treasurer pays the recipient from
#               the sacco's account and records it.
#   Paying      from the member's WaziPOS wallet straight to the sacco's active payout
#               account (payments/utils/user_wallets.start_payout), released with the
#               wallet PIN: SCHEDULED (what a cycle still needs) or IMPROMPTU (any
#               amount, e.g. extra savings, welfare, a fee). "Scheduled payments"
#               prepares the due payment on each due date and texts the member.
#   Officials   the sacco's owner, holders of its SaccoSuperAdmin role and active
#               SaccoOfficers (chair, treasurer, secretary, officer).
#
# WaziPOS never holds sacco money.

from authentication.pii import pii_q
import calendar
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Max, Q, Sum
from django.utils import timezone

from authentication.models import Entities, Users
from saccos import bills
from saccos.whitelabel import brand_of
from saccos.models import (
    ContributionFrequency,
    ContributionKind,
    ContributionPlans,
    Members,
    PlanCycles,
    PlanEnrollments,
    SaccoContributions,
    SaccoJoinRequests,
    SaccoLoans,
    SaccoOfficers,
    SaccoProfiles,
    narrative_of,
)

SACCO_TYPE = "Sacco"
SACCO_ADMIN_ROLE = "SaccoSuperAdmin"
MIN_AMOUNT = Decimal("10")
PAYABLE_TYPES = {"MOBILE", "TILL", "PAYBILL", "BANK"}
PERIOD_DAYS = {ContributionFrequency.DAILY: 1, ContributionFrequency.WEEKLY: 7, ContributionFrequency.FORTNIGHTLY: 14}


class SaccoError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- small helpers

def _money(value, label="amount", low=MIN_AMOUNT):
    try:
        amount = Decimal(str(value)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise SaccoError("Check the details", [f"Enter the {label}"])
    if amount < low:
        raise SaccoError("Check the details", [f"The {label} must be at least KES {low:,.0f}"])
    return amount


def _date(value, label):
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        raise SaccoError("Check the details", [f"{label} must be a date (YYYY-MM-DD)"])


def _bool(value):
    return str(value).lower() in ("true", "1", "yes", "on")


def _name(user):
    return f"{user.first_name or ''} {user.last_name or ''}".strip() or user.phone or user.email


def _phone_candidates(phone):
    from core.utils import normalize_phone

    n = normalize_phone(phone)
    return [n, "0" + n[3:], "+" + n, n[3:]] if n else []


def _add_months(d, months):
    m = d.month - 1 + months
    year, month = d.year + m // 12, m % 12 + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


# ---------------------------------------------------------------- schedule

def due_date(plan, n):
    """Due date of cycle n (n may be 0: the day before cycle 1's period starts)."""
    k = n - 1
    if plan.frequency == ContributionFrequency.MONTHLY:
        return _add_months(plan.cycle_start, k)
    return plan.cycle_start + timedelta(days=PERIOD_DAYS[plan.frequency] * k)


def current_cycle_number(plan, today=None):
    """The cycle collecting today: the first whose due date is today or later."""
    today = today or timezone.localdate()
    if today <= plan.cycle_start:
        return 1
    if plan.frequency == ContributionFrequency.MONTHLY:
        n = max(1, (today.year - plan.cycle_start.year) * 12 + today.month - plan.cycle_start.month)
    else:
        n = max(1, (today - plan.cycle_start).days // PERIOD_DAYS[plan.frequency])
    while due_date(plan, n) < today:
        n += 1
    while n > 1 and due_date(plan, n - 1) >= today:
        n -= 1
    return n


def enrolled(plan):
    return (
        PlanEnrollments.objects.filter(plan=plan, status=PlanEnrollments.Status.ACTIVE, member__isActive="true")
        .select_related("member__user")
        .order_by("position", "created")
    )


def _recipient(plan, n, people=None):
    people = list(people if people is not None else enrolled(plan))
    return people[(n - 1) % len(people)] if (plan.rotation_enabled and people) else None


def open_cycles(plan, upto):
    """Open every cycle up to `upto` (missed cycles become arrears). Returns cycle `upto`."""
    last = PlanCycles.objects.filter(plan=plan).aggregate(m=Max("number"))["m"] or 0
    people = list(enrolled(plan))
    for k in range(last + 1, min(upto, last + 400) + 1):
        PlanCycles.objects.get_or_create(
            plan=plan, number=k,
            defaults={
                "starts_on": due_date(plan, k - 1) + timedelta(days=1),
                "due_on": due_date(plan, k),
                "amount_per_member": plan.amount or Decimal("0"),
                "recipient": _recipient(plan, k, people),
            },
        )
    if upto > last + 400:
        return open_cycles(plan, upto)
    return PlanCycles.objects.select_related("recipient__member__user").get(plan=plan, number=upto)


def current_cycle(plan):
    return open_cycles(plan, current_cycle_number(plan)) if plan.is_scheduled and plan.cycle_start else None


def _paid(member, cycle):
    return (
        SaccoContributions.objects.filter(member=member, cycle=cycle, kind=SaccoContributions.Kind.SCHEDULED, status=SaccoContributions.Status.SUCCESS)
        .aggregate(s=Sum("amount"))["s"]
        or Decimal("0")
    )


# ---------------------------------------------------------------- who may do what

def _sacco(sacco_id):
    sacco = Entities.objects.filter(id=str(sacco_id or ""), entity_type=SACCO_TYPE).first() if sacco_id else None
    if not sacco:
        raise SaccoError("Sacco not found")
    return sacco


def membership(user, sacco):
    return Members.objects.filter(entity=sacco, user=user, isActive="true").first()


def is_sacco_admin(user, sacco):
    if not user or not user.is_authenticated:
        return False
    if sacco.owner_id == user.pk or user.is_staff:
        return True
    if user.roles.filter(value=SACCO_ADMIN_ROLE, entity=sacco).exists():
        return True
    return SaccoOfficers.objects.current().filter(sacco=sacco, user=user).exists()


def is_official(user):
    """Runs any sacco's contribution side (for the SaccoOfficial role in the login token)."""
    return SaccoOfficers.objects.current().filter(user=user).exists()


def _member_ctx(user, data):
    sacco = _sacco(data.get("sacco"))
    member = membership(user, sacco)
    if not member:
        raise SaccoError("You are not a member of this sacco")
    return sacco, member


def _admin_ctx(user, data):
    sacco = _sacco(data.get("sacco"))
    if not is_sacco_admin(user, sacco):
        raise SaccoError("Only the sacco's officials can do this")
    return sacco


def _plan(sacco, plan_id, *, active_only=False):
    qs = ContributionPlans.objects.filter(sacco=sacco, id=str(plan_id or ""))
    if active_only:
        qs = qs.filter(is_active=True)
    plan = qs.first() if plan_id else None
    if not plan:
        raise SaccoError("Plan not found")
    return plan


def payout_account(sacco, narrative=None):
    """
    The account a payment of this narrative (REGISTRATION, WELFARE, SAVINGS...) goes to:
    its route (SaccoPayoutRoutes) if it has one; otherwise the SACCO's active payout account
    that has no route (routed accounts take only their own narratives), or None.
    """
    from payments.models import PayoutAccounts
    from saccos.models import SaccoPayoutRoutes

    routes = SaccoPayoutRoutes.objects.filter(sacco=sacco)
    if narrative:
        route = routes.filter(narrative=narrative_of(narrative)).select_related("payout_account__account_entity").first()
        if route:
            return route.payout_account
    return (
        PayoutAccounts.objects.filter(entity=sacco, is_active="true")
        .exclude(id__in=routes.values("payout_account_id"))
        .select_related("account_entity").first()
    )


def has_payout_account(sacco):
    from payments.models import PayoutAccounts
    from saccos.models import SaccoPayoutRoutes

    return (
        SaccoPayoutRoutes.objects.filter(sacco=sacco).exists()
        or PayoutAccounts.objects.filter(entity=sacco, is_active="true").exists()
    )


def payout_destination(account):
    if not account:
        return None
    kind = str(account.account_type or "").upper()
    if kind == "PAYBILL":
        return f"Paybill {account.business_number} - Acc {account.account_number}"
    if kind == "BANK":
        return f"{getattr(account.account_entity, 'title', 'Bank')} - {account.account_number}"
    if kind == "TILL":
        return f"Till {account.account_number}"
    network = {"MPESA": "M-Pesa", "AIRTELMONEY": "Airtel Money"}.get(account.account_code or "", "Mobile")
    return f"{network} {account.account_number}"


# ---------------------------------------------------------------- membership plumbing

# Every way into a SACCO (website sign-up, request to join, membership form, an official adding
# or re-activating someone) needs the person's identity proven (user, 2026-12-22): a national ID
# checked against IPRS, photos of both sides of it, and a phone confirmed with the SMS code.
IDENTITY_STEPS = {
    "phone": "add a phone number",
    "phone_confirmed": "confirm the phone number with the SMS code",
    "id_number": "add the national ID number",
    "iprs": "verify the national ID with IPRS",
    "id_photos": "add photos of both sides of the national ID",
}

# No IPRS check for SACCO members for now (user, 2026-12-23): they attach photos of both sides
# of their national ID and a SACCO official checks it before approving the application
# (membership.check_applicant_id). Set True to require IPRS again (iprs.identity_gate).
SACCO_IPRS_REQUIRED = False


def identity_missing(user):
    """What the person still has to do before joining a SACCO ([] = ready)."""
    from authentication.utils.iprs import id_photo, identity_gate

    if SACCO_IPRS_REQUIRED or getattr(user, "is_superuser", False):
        return identity_gate(user, allow_passport=False)
    from core.utils import normalize_phone

    missing = []
    if not normalize_phone(user.phone or ""):
        missing.append("phone")
    elif not getattr(user, "phone_verified_at", None):
        missing.append("phone_confirmed")
    if not (user.identifier_type == "NationalId" and (user.identifier_number or "").strip()):
        missing.append("id_number")
    elif not (id_photo(user, "FRONT") and id_photo(user, "BACK")):
        missing.append("id_photos")
    return missing


def require_identity(user, *, own=True):
    """Raises SaccoError unless the person may join a SACCO. own: the person is the one acting."""
    missing = identity_missing(user)
    if not missing:
        return
    steps = ", ".join(IDENTITY_STEPS.get(m, m) for m in missing)
    if own:
        raise SaccoError(
            "Verify your identity to join a SACCO",
            [f"Still to do: {steps}."],
        )
    raise SaccoError(f"{_name(user)} can't join yet", [f"They still have to {steps} in the WaziPOS app."])


def _make_member(sacco, user, by=None):
    """The user's Members row at this sacco (re-activated if they left); joins mandatory plans.
    Joining (or re-joining) needs a verified identity (require_identity)."""
    member = Members.objects.filter(entity=sacco, user=user).first()
    if not (member and member.isActive == "true"):
        require_identity(user, own=by is None or by == user)
    if member:
        if member.isActive != "true":
            member.isActive = "true"
            member.save()
    else:
        member = Members(entity=sacco, user=user, occupation=getattr(user, "occupation", None) or "")
        member.owner = by or user
        member.save()
    for plan in ContributionPlans.objects.filter(sacco=sacco, is_active=True, is_mandatory=True):
        _enroll(plan, member)
    return member


def _enroll(plan, member):
    e = PlanEnrollments.objects.filter(plan=plan, member=member).first()
    nxt = (enrolled(plan).aggregate(m=Max("position"))["m"] or 0) + 1
    if e:
        if e.status != PlanEnrollments.Status.ACTIVE:
            e.status, e.position = PlanEnrollments.Status.ACTIVE, nxt
            e.save(update_fields=["status", "position", "updated"])
        return e
    return PlanEnrollments.objects.create(plan=plan, member=member, position=nxt)


def _renumber(plan):
    for i, e in enumerate(enrolled(plan), start=1):
        if e.position != i:
            PlanEnrollments.objects.filter(pk=e.pk).update(position=i)


def ensure_profile(sacco):
    profile, _ = SaccoProfiles.objects.get_or_create(sacco=sacco)
    return profile


# ---------------------------------------------------------------- JSON

def _sacco_json(sacco, profile=None):
    profile = profile or ensure_profile(sacco)
    return {
        "id": str(sacco.id), "title": sacco.title, "town": sacco.town, "code": sacco.entity_code,
        "about": profile.about, "registration_number": profile.registration_number,
        "is_listed": profile.is_listed, "accepts_join_requests": profile.accepts_join_requests,
        "sacco_type": profile.sacco_type, "registration_fee": str(profile.registration_fee),
        "approvals_required": profile.approvals_required, "membership_number_prefix": profile.membership_number_prefix,
        "bank_name": profile.bank_name, "bank_account_number": profile.bank_account_number,
        "paybill_number": profile.paybill_number, "paybill_account": profile.paybill_account,
    }


def _plan_json(plan):
    return {
        "id": str(plan.id), "title": plan.title, "kind": narrative_of(plan.kind), "frequency": plan.frequency,
        "amount": str(plan.amount) if plan.amount is not None else None,
        "cycle_start": plan.cycle_start.isoformat() if plan.cycle_start else None,
        "is_mandatory": plan.is_mandatory, "rotation_enabled": plan.rotation_enabled,
        "is_active": plan.is_active, "description": plan.description,
    }


def _member_json(m, *, with_phone=False):
    # A member imported from the register may have no account yet (user is empty).
    u = m.user if m.user_id else None
    joined = m.registered_at or m.created
    out = {
        "id": str(m.id), "user": str(u.pk) if u else None, "name": _name(u) if u else m.display_name(),
        "is_active": m.isActive == "true", "joined": joined.date().isoformat(),
        "membership_number": m.membershipNumber, "gender": m.gender, "location": m.location,
        "registration_fee": str(m.registration_fee) if m.registration_fee is not None else None,
        "source": m.source,
    }
    if with_phone:
        out["phone"] = (u.phone if u else None) or m.phone
    return out


def _enrollment_json(e):
    return {"id": str(e.id), "member": _member_json(e.member), "position": e.position, "auto_request": e.auto_request, "status": e.status}


def _cycle_json(c):
    return {
        "id": str(c.id), "number": c.number, "starts_on": c.starts_on.isoformat(), "due_on": c.due_on.isoformat(),
        "amount_per_member": str(c.amount_per_member),
        "recipient": _enrollment_json(c.recipient) if c.recipient_id else None,
        "paid_out_amount": str(c.paid_out_amount) if c.paid_out_amount is not None else None,
        "paid_out_reference": c.paid_out_reference,
        "paid_out_at": c.paid_out_at.isoformat() if c.paid_out_at else None,
    }


def _contribution_json(c):
    tx = c.wallet_transaction
    return {
        "id": str(c.id), "sacco": str(c.sacco_id), "sacco_title": c.sacco.title,
        "plan": str(c.plan_id) if c.plan_id else None, "plan_title": c.plan.title if c.plan_id else None,
        "plan_kind": narrative_of(c.plan.kind) if c.plan_id else None,
        "narrative": c.narrative, "narrative_label": ContributionKind(c.narrative).label if c.narrative in ContributionKind.values else c.narrative,
        "member_name": _name(c.member.user) if c.member.user_id else c.member.display_name(), "cycle": c.cycle.number if c.cycle_id else None,
        "kind": c.kind, "amount": str(c.amount), "fee": str(c.fee), "total": str(c.amount + c.fee), "purpose": c.purpose, "status": c.status,
        "auto_requested": c.auto_requested, "reference": tx.reference_number if tx else c.reference_number,
        "method": c.method, "welfare_case": str(c.welfare_case_id) if c.welfare_case_id else None,
        "loan": str(c.loan_id) if c.loan_id else None,
        "note": tx.note if tx else None, "created": c.created.isoformat(),
    }


def _my_plan_json(plan, member):
    e = PlanEnrollments.objects.filter(plan=plan, member=member).first()
    joined = bool(e and e.status == PlanEnrollments.Status.ACTIVE)
    out = {**_plan_json(plan), "enrolled": joined, "enrollment": _enrollment_json(e) if joined else None, "current_cycle": None, "arrears": [], "upcoming": []}
    total = SaccoContributions.objects.filter(member=member, plan=plan, status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or Decimal("0")
    out["total_paid"] = str(total)
    if not (joined and plan.is_scheduled and plan.cycle_start):
        return out
    n = current_cycle_number(plan)
    cycle = open_cycles(plan, n)
    paid = _paid(member, cycle)
    out["current_cycle"] = {**_cycle_json(cycle), "my_paid": str(paid), "my_due": str(max(Decimal("0"), cycle.amount_per_member - paid))}
    for c in PlanCycles.objects.filter(plan=plan, number__lt=n, due_on__gte=e.joined_on).order_by("-number")[:24]:
        owed = c.amount_per_member - _paid(member, c)
        if owed > 0:
            out["arrears"].append({"cycle": c.number, "due_on": c.due_on.isoformat(), "owed": str(owed)})
    if plan.rotation_enabled:
        people = list(enrolled(plan))
        opened = {c.number: c for c in PlanCycles.objects.filter(plan=plan, number__gte=n).select_related("recipient__member__user")}
        for k in range(n, n + max(3, min(len(people), 12))):
            r = opened[k].recipient if k in opened else _recipient(plan, k, people)
            out["upcoming"].append({"number": k, "due_on": due_date(plan, k).isoformat(), "recipient": _enrollment_json(r) if r else None, "is_me": bool(r and r.member_id == member.id)})
    return out


# ---------------------------------------------------------------- creating a sacco (entity type "Sacco")

def setup_sacco(entity, details, owner):
    """Profile for a new sacco. Called by create_local_entity (its payout account is required there)."""
    s = (details or {}).get("sacco") or {}
    SaccoProfiles.objects.update_or_create(
        sacco=entity,
        defaults={
            "about": (str(s.get("about") or "").strip() or None),
            "registration_number": (str(s.get("registration_number") or "").strip() or None),
        },
    )


# ---------------------------------------------------------------- members / customers

def my_saccos(user, data):
    """Every sacco the user belongs to, with what is due now across its plans."""
    out = []
    for m in Members.objects.filter(user=user, isActive="true", entity__entity_type=SACCO_TYPE).select_related("entity", "user"):
        sacco = m.entity
        due, next_due = Decimal("0"), None
        plans = ContributionPlans.objects.filter(sacco=sacco, is_active=True)
        for p in plans:
            if not (p.is_scheduled and p.cycle_start and PlanEnrollments.objects.filter(plan=p, member=m, status="ACTIVE").exists()):
                continue
            c = current_cycle(p)
            owed = c.amount_per_member - _paid(m, c)
            if owed > 0:
                due += owed
                next_due = min(next_due, c.due_on) if next_due else c.due_on
        total = SaccoContributions.objects.filter(member=m, status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or Decimal("0")
        out.append({
            **_sacco_json(sacco), "member_since": m.created.date().isoformat(), "due_now": str(due),
            "next_due_on": next_due.isoformat() if next_due else None, "total_paid": str(total),
            "plans_count": plans.count(), "is_admin": is_sacco_admin(user, sacco),
            "membership_number": m.membershipNumber,
        })
    return out


def find_saccos(user, data):
    q = str(data.get("q") or "").strip()
    qs = Entities.objects.filter(entity_type=SACCO_TYPE).filter(Q(sacco_profile__isnull=True) | Q(sacco_profile__is_listed=True))
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(town__icontains=q))
    mine = set(Members.objects.filter(user=user, isActive="true").values_list("entity_id", flat=True))
    pending = set(SaccoJoinRequests.objects.filter(user=user, status=SaccoJoinRequests.Status.PENDING).values_list("sacco_id", flat=True))
    return [
        {**_sacco_json(s), "is_member": s.id in mine, "request_pending": s.id in pending}
        for s in qs.order_by("title")[:50]
    ]


def request_to_join(user, data):
    sacco = _sacco(data.get("sacco"))
    profile = ensure_profile(sacco)
    if membership(user, sacco):
        raise SaccoError("You are already a member")
    require_identity(user)
    if not profile.accepts_join_requests:
        raise SaccoError(f"{sacco.title} is not taking requests to join online. Contact the sacco.")
    if SaccoJoinRequests.objects.filter(sacco=sacco, user=user, status=SaccoJoinRequests.Status.PENDING).exists():
        raise SaccoError("Your request is already with the sacco")
    req = SaccoJoinRequests.objects.create(sacco=sacco, user=user, note=(str(data.get("note") or "").strip()[:300] or None))
    try:
        from core.notify import notify_users

        notify_users(_officials(sacco), f"{sacco.title}: request to join", [f"{_name(user)} ({user.phone or user.email}) asked to join {sacco.title}.", "Approve or decline it in the Sacco console."], brand=brand_of(sacco))
    except Exception:  # noqa: BLE001
        pass
    return {"id": str(req.id), "status": req.status}


def my_join_requests(user, data):
    return [
        {"id": str(r.id), "sacco": _sacco_json(r.sacco), "status": r.status, "note": r.note, "decision_note": r.decision_note, "created": r.created.isoformat()}
        for r in SaccoJoinRequests.objects.filter(user=user).select_related("sacco")[:30]
    ]


def withdraw_request(user, data):
    r = SaccoJoinRequests.objects.filter(user=user, id=str(data.get("request") or ""), status=SaccoJoinRequests.Status.PENDING).first()
    if not r:
        raise SaccoError("Request not found")
    r.status = SaccoJoinRequests.Status.WITHDRAWN
    r.save(update_fields=["status"])
    return {"id": str(r.id), "status": r.status}


def sacco_page(user, data):
    sacco, member = _member_ctx(user, data)
    _sync(SaccoContributions.objects.filter(member=member, status=SaccoContributions.Status.PENDING).select_related("wallet_transaction"))
    plans = [_my_plan_json(p, member) for p in ContributionPlans.objects.filter(sacco=sacco, is_active=True)]
    total = SaccoContributions.objects.filter(member=member, status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or Decimal("0")
    return {
        **_sacco_json(sacco),
        "member": _member_json(member),
        "pays_to": payout_destination(payout_account(sacco)),
        "is_admin": is_sacco_admin(user, sacco),
        "plans": plans,
        "total_paid": str(total),
        "due_now": str(sum((Decimal(p["current_cycle"]["my_due"]) for p in plans if p["current_cycle"]), Decimal("0"))),
        "payments": [_contribution_json(c) for c in SaccoContributions.objects.filter(member=member).select_related("sacco", "plan", "member__user", "cycle", "wallet_transaction")[:50]],
    }


def join_plan(user, data):
    sacco, member = _member_ctx(user, data)
    plan = _plan(sacco, data.get("plan"), active_only=True)
    return _enrollment_json(_enroll(plan, member))


def leave_plan(user, data):
    sacco, member = _member_ctx(user, data)
    plan = _plan(sacco, data.get("plan"))
    if plan.is_mandatory:
        raise SaccoError("Every member is in this plan; it can't be left")
    e = PlanEnrollments.objects.filter(plan=plan, member=member, status=PlanEnrollments.Status.ACTIVE).first()
    if not e:
        raise SaccoError("You are not in this plan")
    e.status, e.auto_request = PlanEnrollments.Status.LEFT, False
    e.save(update_fields=["status", "auto_request", "updated"])
    _renumber(plan)
    return {"left": True}


def set_auto_request(user, data):
    sacco, member = _member_ctx(user, data)
    plan = _plan(sacco, data.get("plan"))
    e = PlanEnrollments.objects.filter(plan=plan, member=member, status=PlanEnrollments.Status.ACTIVE).first()
    if not e:
        raise SaccoError("Join the plan first")
    if not plan.is_scheduled:
        raise SaccoError("Flexible plans have no due dates to schedule")
    on = _bool(data.get("on"))
    if on and not brand_of(sacco):  # a white-label SACCO's members pay by phone: the due day only reminds them
        from payments.models import JambopayAccounts

        if not JambopayAccounts.objects.filter(kind="PERSONAL", holder=user, status=JambopayAccounts.Status.ACTIVE).exists():
            raise SaccoError("Open your WaziPOS wallet first: scheduled payments are paid from it")
    e.auto_request = on
    e.save(update_fields=["auto_request", "updated"])
    return _enrollment_json(e)


# ---------------------------------------------------------------- paying (member wallet -> sacco payout account)

def _start_mobile(sacco, member, amount, kind, phone, *, plan=None, cycle=None, purpose=None, narrative=None, welfare_case=None, loan=None):
    """
    M-Pesa / Airtel prompt to the member's phone. Like every pay-in it goes through
    collection_target: into the collection account, then settled to the SACCO's payout account.
    """
    from payments.utils import user_wallets
    from payments.utils.entity_wallets import EntityWalletError, collection_target
    from payments.utils.system_till import push_to_account

    telco, msisdn = user_wallets._msisdn(str(phone or member.user.phone or ""))
    if not telco:
        raise SaccoError("Pay from a Safaricom or Airtel number")
    fee, total = bills.with_fee(sacco, amount)  # the member's fee, on top of what the sacco gets
    if brand_of(sacco):
        _no_prompt_waiting(member, plan, cycle, welfare_case, loan)
    narrative = narrative_of(narrative or (plan.kind if plan else ContributionKind.OTHER))
    reference = f"SAC{timezone.now():%y%m%d%H%M%S}{str(member.pk)[:4].upper()}"
    try:
        account_to = collection_target(sacco, reference, amount=total, payer=msisdn, channel="STK")
    except EntityWalletError as e:
        raise SaccoError(f"{sacco.title} can't take M-Pesa payments yet.", [str(e)])
    what = f"{plan.title} {cycle.number}" if (plan and cycle) else (plan.title if plan else (purpose or narrative))
    errors, result, _ = push_to_account(account_to, reference, int(total), msisdn, f"{narrative} {what}"[:40])
    if errors:
        raise SaccoError("The payment prompt was not sent", errors)
    return SaccoContributions.objects.create(
        sacco=sacco, plan=plan, member=member, cycle=cycle, kind=kind, narrative=narrative, amount=amount, fee=fee, purpose=purpose,
        status=SaccoContributions.Status.PENDING, method=SaccoContributions.Method.MOBILE, reference_number=reference,
        psp_reference=str((result or {}).get("ref") or "")[:120] or None, phone=msisdn, welfare_case=welfare_case, loan=loan,
    )


def _no_prompt_waiting(member, plan, cycle, welfare_case, loan):
    """One phone prompt at a time for the same bill, so a double tap can't charge a member twice."""
    recent = SaccoContributions.objects.filter(
        member=member, plan=plan, cycle=cycle, welfare_case=welfare_case, loan=loan, method=SaccoContributions.Method.MOBILE,
        status=SaccoContributions.Status.PENDING, created__gt=timezone.now() - timedelta(minutes=2),
    )
    if recent.exists():
        raise SaccoError("A payment prompt was just sent. Check your phone, or try again in two minutes.")


def _start(sacco, member, amount, kind, *, plan=None, cycle=None, purpose=None, auto=False, narrative=None, method=None, phone=None, welfare_case=None, loan=None):
    # A white-label SACCO's members pay only by phone: into its wallet, from which the treasurer
    # pays the bank with the chairperson's approval (saccos/payouts.py).
    if str(method or "").upper() == SaccoContributions.Method.MOBILE or brand_of(sacco):
        return _start_mobile(sacco, member, amount, kind, phone, plan=plan, cycle=cycle, purpose=purpose, narrative=narrative, welfare_case=welfare_case, loan=loan)
    from payments.utils import user_wallets

    narrative = narrative_of(narrative or (plan.kind if plan else ContributionKind.OTHER))
    # Each kind of payment to its own account where the SACCO set one (SaccoPayoutRoutes).
    acct = payout_account(sacco, narrative)
    if not acct:
        raise SaccoError(f"{sacco.title} has no account for {ContributionKind(narrative).label.lower()} payments yet. Ask its officials to add one.")
    kind_ = str(acct.account_type).upper()
    if kind_ not in PAYABLE_TYPES:
        raise SaccoError(f"{sacco.title}'s payout account can't receive wallet payments yet.")
    ref = acct.business_number if kind_ == "PAYBILL" else acct.account_code if kind_ == "BANK" else None
    what = f"{plan.title} cycle {cycle.number}" if (plan and cycle) else (plan.title if plan else (purpose or ""))
    # The narration JamboPay and the sacco see: "SHARES <sacco> <what>".
    narration = " ".join(x for x in (narrative.replace("_", " "), sacco.title, what) if x)[:60]
    try:
        tx = user_wallets.start_payout(
            member.user, amount, kind_, acct.account_number, ref, sacco.title,
            narration=narration, note=f"Enter the OTP sent to your phone to pay {sacco.title} ({ContributionKind(narrative).label})",
        )
    except user_wallets.WalletError as e:
        raise SaccoError(str(e), e.errors)
    return SaccoContributions.objects.create(
        sacco=sacco, plan=plan, member=member, cycle=cycle, kind=kind, narrative=narrative, amount=tx.amount,
        purpose=purpose, status=SaccoContributions.Status.AWAITING_PIN, wallet_transaction=tx, auto_requested=auto,
        welfare_case=welfare_case, loan=loan,
    )


def pay(user, data):
    """
    SCHEDULED {sacco, plan, cycle?, amount?}: what a cycle still needs (default: all of it).
    IMPROMPTU {sacco, plan?, amount, purpose?}: any amount, to a plan or as a general payment.
    Prepares the wallet payout; the member then authorises it with the OTP JamboPay SMSes them.
    """
    sacco, member = _member_ctx(user, data)
    kind = str(data.get("kind") or "SCHEDULED").upper()
    purpose = (str(data.get("purpose") or "").strip()[:140] or None)
    how = {"method": data.get("method"), "phone": data.get("phone")}
    if data.get("welfare_case"):
        from saccos import welfare

        case = welfare.open_case(sacco, data.get("welfare_case"))
        owed = welfare.owed(case, member)
        if owed <= 0:
            raise SaccoError("You have already paid this welfare contribution")
        amount = _money(data.get("amount")) if data.get("amount") else owed
        c = _start(sacco, member, amount, SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.WELFARE,
                   purpose=f"Welfare: {welfare.case_title(case)}"[:140], welfare_case=case, **how)
        return _contribution_json(c)
    if data.get("loan"):
        # A loan repayment (saccos/loans.py): by default what is due now, at most the balance.
        from saccos import loans

        loan = SaccoLoans.objects.filter(sacco=sacco, member=member, id=str(data.get("loan"))).select_related("product").first()
        if not loan or loan.status != SaccoLoans.Status.DISBURSED:
            raise SaccoError("This loan is not being repaid")
        st = loans.state(loan)
        if st["balance"] <= 0:
            raise SaccoError("This loan is fully repaid")
        amount = _money(data.get("amount")) if data.get("amount") else (st["pay_now"] or st["balance"])
        if amount > st["balance"]:
            raise SaccoError(f"Only KES {st['balance']:,.0f} is left to repay on this loan")
        c = _start(sacco, member, amount, SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.LOAN_REPAYMENT,
                   purpose=f"Loan repayment: {loan.product.title}"[:140], loan=loan, **how)
        return _contribution_json(c)
    if kind == SaccoContributions.Kind.IMPROMPTU:
        plan = _plan(sacco, data.get("plan"), active_only=True) if data.get("plan") else None
        raw = str(data.get("narrative") or "").upper().replace(" ", "_")
        if plan:
            narrative = narrative_of(plan.kind)
        elif raw in ContributionKind.values:
            narrative = raw
        else:
            raise SaccoError("Pick what the payment is for: Registration, Savings, Shares, Welfare, Loan repayment or Other")
        if narrative == ContributionKind.OTHER and not plan and not purpose:
            raise SaccoError("Say what the 'Other' payment is for")
        c = _start(sacco, member, _money(data.get("amount")), kind, plan=plan, purpose=purpose, narrative=narrative, **how)
    elif kind == SaccoContributions.Kind.SCHEDULED:
        plan = _plan(sacco, data.get("plan"), active_only=True)
        if not (plan.is_scheduled and plan.cycle_start):
            raise SaccoError("This plan has no schedule: make an impromptu payment to it")
        if not PlanEnrollments.objects.filter(plan=plan, member=member, status="ACTIVE").exists():
            raise SaccoError("Join the plan first")
        now = current_cycle_number(plan)
        n = int(data.get("cycle") or now)
        if n < 1 or n > now + 1:
            raise SaccoError("You can pay this cycle, the next one, or earlier unpaid cycles")
        cycle = open_cycles(plan, n)
        owed = cycle.amount_per_member - _paid(member, cycle)
        if owed <= 0:
            raise SaccoError(f"Cycle {n} is already fully paid")
        amount = _money(data.get("amount")) if data.get("amount") else owed
        # Savings: the plan amount is the monthly minimum; members may save more (NIF SACCO, 2026-12-21).
        if amount > owed and narrative_of(plan.kind) != ContributionKind.SAVINGS:
            raise SaccoError(f"Cycle {n} needs only KES {owed:,.0f} more. Pay extra as an impromptu payment.")
        c = _start(sacco, member, amount, kind, plan=plan, cycle=cycle, **how)
    else:
        raise SaccoError("Pick a scheduled or an impromptu payment")
    return _contribution_json(c)


def _own(user, data):
    c = (
        SaccoContributions.objects.select_related("sacco", "plan", "member__user", "cycle", "wallet_transaction")
        .filter(id=str(data.get("contribution") or ""), member__user=user)
        .first()
    )
    if not c:
        raise SaccoError("Payment not found")
    return c


def authorize(user, data):
    from payments.utils import user_wallets

    c = _own(user, data)
    if c.status != SaccoContributions.Status.AWAITING_PIN or not c.wallet_transaction_id:
        raise SaccoError("This payment is not waiting for your OTP")
    try:
        user_wallets.authorize_payout({"transaction": str(c.wallet_transaction_id), "otp": user_wallets.otp_value(data)}, user)
    except user_wallets.WalletError as e:
        raise SaccoError(str(e), e.errors)
    c.status = SaccoContributions.Status.PENDING
    c.save(update_fields=["status", "updated"])
    return _contribution_json(c)


def resend_otp(user, data):
    """ResendSaccoPaymentOtp {contribution}: a fresh OTP for a payment still waiting for one."""
    from payments.utils import user_wallets

    c = _own(user, data)
    if c.status != SaccoContributions.Status.AWAITING_PIN or not c.wallet_transaction_id:
        raise SaccoError("This payment is not waiting for an OTP")
    try:
        user_wallets.resend_payout_otp({"transaction": str(c.wallet_transaction_id)}, user)
    except user_wallets.WalletError as e:
        raise SaccoError(str(e), e.errors)
    return _contribution_json(c)


def cancel(user, data):
    from payments.utils import user_wallets

    c = _own(user, data)
    if c.status != SaccoContributions.Status.AWAITING_PIN:
        raise SaccoError("Only a payment still waiting for its OTP can be cancelled")
    if c.wallet_transaction_id:
        try:
            user_wallets.cancel_payout({"transaction": str(c.wallet_transaction_id)}, user)
        except user_wallets.WalletError:
            pass
    c.status = SaccoContributions.Status.FAILED
    c.save(update_fields=["status", "updated"])
    return _contribution_json(c)


def refresh(user, data):
    c = _own(user, data)
    _sync([c])
    c.refresh_from_db()
    return _contribution_json(c)


def _sync(contributions):
    """PENDING payments follow their wallet payout to paid / failed; people are told once."""
    from payments.utils import user_wallets

    from payments.utils.system_till import fetch_transaction

    for c in contributions:
        if c.status != SaccoContributions.Status.PENDING:
            continue
        if c.method == SaccoContributions.Method.MOBILE and c.reference_number:
            raw = str((fetch_transaction(c.reference_number) or {}).get("status") or "").upper()
            status = "SUCCESS" if raw in user_wallets.DONE else "FAILED" if raw in user_wallets.FAILED else None
            if not status and c.created < timezone.now() - timedelta(minutes=30):
                status = "FAILED"
            if status:
                c.status = status
                c.save(update_fields=["status", "updated"])
                if status == SaccoContributions.Status.SUCCESS:
                    _notify_paid(c)
            continue
        if not c.wallet_transaction_id:
            continue
        tx = user_wallets.refresh(c.wallet_transaction)
        if tx.status in (SaccoContributions.Status.SUCCESS, SaccoContributions.Status.FAILED):
            c.status = tx.status
            c.save(update_fields=["status", "updated"])
            if c.status == SaccoContributions.Status.SUCCESS:
                _notify_paid(c)


def _officials(sacco):
    people = {}
    if sacco.owner_id:
        people[sacco.owner_id] = sacco.owner
    for o in SaccoOfficers.objects.current().filter(sacco=sacco).select_related("user"):
        people[o.user_id] = o.user
    return list(people.values())


def _notify_paid(c):
    """Notification policy: email every payment to the sacco's officials, a receipt to the member."""
    if c.notified:
        return
    SaccoContributions.objects.filter(pk=c.pk).update(notified=True)
    try:
        from core.notify import deliver_to_users, later, money, parties, party

        sacco, user = c.sacco, c.member.user
        label = ContributionKind(c.narrative).label if c.narrative in ContributionKind.values else "Payment"
        what = f"{label}: " + (f"{c.plan.title} (cycle {c.cycle.number})" if (c.plan_id and c.cycle_id) else (c.plan.title if c.plan_id else (c.purpose or label.lower())))
        ref = c.wallet_transaction.reference_number if c.wallet_transaction_id else (c.reference_number or str(c.pk))
        officials = _officials(sacco)
        brand = brand_of(sacco)
        went = "It is in the sacco's collection wallet." if (brand and c.method == SaccoContributions.Method.MOBILE) else "It went straight to the sacco's payout account."

        both = parties(party(_name(user)), sacco)

        def build():
            deliver_to_users(officials, f"{sacco.title}: {money(c.amount)} received", [f"{_name(user)} paid {sacco.title} {money(c.amount)} for {what}.", *both, f"Reference: {ref}. {went}"], brand=brand)
            deliver_to_users([user], f"Receipt - {sacco.title}", [f"{_name(user)} paid {sacco.title} {money(c.amount)} for {what}.", *both, *([f"Transaction fee: {money(c.fee)}. Total: {money(c.amount + c.fee)}."] if c.fee else []), f"Reference: {ref}"], brand=brand)

        later(build)
    except Exception:  # noqa: BLE001 - a notice never breaks a payment
        pass


# ---------------------------------------------------------------- officials: console

def my_consoles(user, data):
    """Saccos the user runs."""
    ids = set(Entities.objects.filter(owner=user, entity_type=SACCO_TYPE).values_list("id", flat=True))
    ids |= set(SaccoOfficers.objects.current().filter(user=user).values_list("sacco_id", flat=True))
    ids |= set(user.roles.filter(value=SACCO_ADMIN_ROLE).values_list("entity_id", flat=True))
    from saccos.roles import permissions_of, role_of

    return [
        {**_sacco_json(s), "my_role": role_of(user, s), "permissions": sorted(permissions_of(user, s))}
        for s in Entities.objects.filter(id__in=ids, entity_type=SACCO_TYPE).order_by("title")
    ]


def console(user, data):
    sacco = _admin_ctx(user, data)
    _sync(SaccoContributions.objects.filter(sacco=sacco, status=SaccoContributions.Status.PENDING).select_related("wallet_transaction")[:30])
    month_start = timezone.localdate().replace(day=1)
    paid = SaccoContributions.objects.filter(sacco=sacco, status=SaccoContributions.Status.SUCCESS)
    by_kind = {
        row["narrative"]: str(row["s"] or 0)
        for row in paid.filter(created__date__gte=month_start).values("narrative").annotate(s=Sum("amount"))
    }
    plans = []
    for p in ContributionPlans.objects.filter(sacco=sacco).order_by("-is_active", "title"):
        row = {**_plan_json(p), "members": enrolled(p).count()}
        c = current_cycle(p) if p.is_active else None
        if c:
            people = list(enrolled(p))
            got = sum((_paid(e.member, c) for e in people), Decimal("0"))
            row["current_cycle"] = {**_cycle_json(c), "collected": str(got), "expected": str(c.amount_per_member * len(people))}
        plans.append(row)
    return {
        **_sacco_json(sacco),
        "pays_to": payout_destination(payout_account(sacco)),
        "has_payout_account": has_payout_account(sacco),
        "members_count": Members.objects.filter(entity=sacco, isActive="true").count(),
        "pending_requests": SaccoJoinRequests.objects.filter(sacco=sacco, status=SaccoJoinRequests.Status.PENDING).count(),
        "collected_this_month": str(paid.filter(created__date__gte=month_start).aggregate(s=Sum("amount"))["s"] or 0),
        "collected_total": str(paid.aggregate(s=Sum("amount"))["s"] or 0),
        "this_month_by_kind": by_kind,
        "plans": plans,
        "recent": [_contribution_json(c) for c in SaccoContributions.objects.filter(sacco=sacco).select_related("sacco", "plan", "member__user", "cycle", "wallet_transaction")[:10]],
    }


def save_profile(user, data):
    sacco = _admin_ctx(user, data)
    profile = ensure_profile(sacco)
    for field in ("about", "registration_number"):
        if field in data:
            setattr(profile, field, str(data.get(field) or "").strip()[:500] or None)
    for field in ("is_listed", "accepts_join_requests"):
        if field in data:
            setattr(profile, field, _bool(data[field]))
    if "sacco_type" in data:
        kind = str(data.get("sacco_type") or "").upper()
        if kind not in SaccoProfiles.SaccoType.values:
            raise SaccoError("Pick BOSA or FOSA")
        profile.sacco_type = kind
    if "registration_fee" in data:
        profile.registration_fee = _money(data.get("registration_fee"), "registration fee", low=Decimal("0"))
    if "approvals_required" in data:
        try:
            n = int(data.get("approvals_required"))
        except (TypeError, ValueError):
            n = 0
        if not 1 <= n <= 7:
            raise SaccoError("Approvals needed must be between 1 and 7")
        profile.approvals_required = n
    if "membership_number_prefix" in data:
        profile.membership_number_prefix = str(data.get("membership_number_prefix") or "").strip().upper()[:12] or None
    # Where members pay outside the app: bank account, and M-Pesa paybill with its account.
    for field, size in (("bank_name", 80), ("bank_account_number", 40), ("paybill_number", 20), ("paybill_account", 40)):
        if field in data:
            setattr(profile, field, str(data.get(field) or "").strip()[:size] or None)
    profile.save()
    return _sacco_json(sacco, profile)


# -- members

def members(user, data):
    sacco = _admin_ctx(user, data)
    qs = Members.objects.filter(entity=sacco).select_related("user")
    status = str(data.get("status") or "ACTIVE").upper()
    if status == "ACTIVE":
        qs = qs.filter(isActive="true")
    elif status == "INACTIVE":
        qs = qs.exclude(isActive="true")
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(pii_q(Q(user__first_name__icontains=q) | Q(user__last_name__icontains=q) | Q(user__phone__icontains=q), "user"))
    out = []
    for m in sorted(qs.select_related("user")[:300], key=lambda m: (str(m.user.first_name or "").lower(), str(m.user.last_name or "").lower()) if m.user_id else ("", "")):
        total = SaccoContributions.objects.filter(member=m, status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or 0
        out.append({**_member_json(m, with_phone=True), "total_paid": str(total)})
    return out


def member_statement(user, data):
    sacco = _admin_ctx(user, data)
    m = Members.objects.filter(entity=sacco, id=str(data.get("member") or "")).select_related("user").first()
    if not m:
        raise SaccoError("Member not found")
    return {
        "member": _member_json(m, with_phone=True),
        "plans": [_my_plan_json(p, m) for p in ContributionPlans.objects.filter(sacco=sacco, is_active=True)],
        "payments": [_contribution_json(c) for c in SaccoContributions.objects.filter(member=m).select_related("sacco", "plan", "member__user", "cycle", "wallet_transaction")[:100]],
        # Savings and loans (saccos/loans.py), for onboarding and the member's position.
        "savings": str(_loans().savings(m)),
        "loans": [_loans().loan_json(_loans().settle(l)) for l in m.sacco_loans.select_related("product", "member__user")],
    }


def _loans():
    from saccos import loans

    return loans


@transaction.atomic
def add_member(user, data):
    sacco = _admin_ctx(user, data)
    candidates = _phone_candidates(data.get("phone"))
    if not candidates:
        raise SaccoError("Enter a valid phone number")
    person = Users.objects.filter(phone__in=candidates).first()
    if not person:
        raise SaccoError("No WaziPOS account uses that number. Ask them to sign up first, then add them.")
    if membership(person, sacco):
        raise SaccoError(f"{_name(person)} is already a member")
    require_identity(person, own=False)
    m = _make_member(sacco, person, by=user)
    SaccoJoinRequests.objects.filter(sacco=sacco, user=person, status=SaccoJoinRequests.Status.PENDING).update(
        status=SaccoJoinRequests.Status.APPROVED, decided_by=user, decided_at=timezone.now(),
    )
    _welcome(sacco, person, user)
    return _member_json(m, with_phone=True)


def _welcome(sacco, person, by):
    try:
        from core.notify import notify_users

        brand = brand_of(sacco)
        if brand:
            lines = [f"{_name(by)} made you a member of {sacco.title}.", f"Sign in at {brand.where} to see its plans and pay."]
        else:
            lines = [f"{_name(by)} made you a member of {sacco.title} on WaziPOS.", "Open Community -> My saccos to see its plans and pay from your wallet."]
        notify_users([person], f"Welcome to {sacco.title}", lines, brand=brand)
    except Exception:  # noqa: BLE001
        pass


def set_member_active(user, data):
    sacco = _admin_ctx(user, data)
    m = Members.objects.filter(entity=sacco, id=str(data.get("member") or "")).select_related("user").first()
    if not m:
        raise SaccoError("Member not found")
    active = _bool(data.get("active"))
    if active:
        _make_member(sacco, m.user, by=user)
    else:
        m.isActive = "false"
        m.save()
        PlanEnrollments.objects.filter(member=m, status=PlanEnrollments.Status.ACTIVE).update(status=PlanEnrollments.Status.LEFT, auto_request=False)
        for p in ContributionPlans.objects.filter(sacco=sacco):
            _renumber(p)
    m.refresh_from_db()
    return _member_json(m, with_phone=True)


@transaction.atomic
def set_member_number(user, data):
    """SetMembershipNumber {sacco, member, membership_number}: an official sets a member's
    number by hand, e.g. to keep the number they have on the SACCO's register (NIF0012025)."""
    import re

    from saccos.models import SaccoMembershipApplications as App

    sacco = _admin_ctx(user, data)
    m = Members.objects.select_for_update().filter(entity=sacco, id=str(data.get("member") or "")).first()
    if not m:
        raise SaccoError("Member not found")
    number = re.sub(r"\s+", "", str(data.get("membership_number") or "")).upper()
    if not number:
        raise SaccoError("Enter the membership number")
    if len(number) > 30 or not re.fullmatch(r"[A-Z0-9/\-]+", number):
        raise SaccoError("A membership number has up to 30 letters, digits, / or -")
    if Members.objects.filter(entity=sacco, membershipNumber__iexact=number).exclude(id=m.id).exists() or (
        App.objects.filter(sacco=sacco, membership_number__iexact=number).exclude(member=m).exists()
    ):
        raise SaccoError(f"{number} is already another member's number")
    m.membershipNumber = number
    m.save()
    # The approved application shows the number too: keep it in step.
    App.objects.filter(sacco=sacco, member=m).update(membership_number=number)
    return _member_json(m, with_phone=True)


def join_requests(user, data):
    sacco = _admin_ctx(user, data)
    status = str(data.get("status") or "PENDING").upper()
    return [
        {"id": str(r.id), "name": _name(r.user), "phone": r.user.phone, "note": r.note, "status": r.status, "created": r.created.isoformat()}
        for r in SaccoJoinRequests.objects.filter(sacco=sacco, status=status).select_related("user")[:200]
    ]


@transaction.atomic
def decide_request(user, data):
    sacco = _admin_ctx(user, data)
    r = SaccoJoinRequests.objects.filter(sacco=sacco, id=str(data.get("request") or ""), status=SaccoJoinRequests.Status.PENDING).select_related("user").first()
    if not r:
        raise SaccoError("Request not found")
    decision = str(data.get("decision") or "").upper()
    if decision not in ("APPROVE", "REJECT"):
        raise SaccoError("Approve or reject")
    if decision == "APPROVE":
        require_identity(r.user, own=False)  # the request stays pending until they are verified
    r.status = SaccoJoinRequests.Status.APPROVED if decision == "APPROVE" else SaccoJoinRequests.Status.REJECTED
    r.decided_by, r.decided_at = user, timezone.now()
    r.decision_note = str(data.get("note") or "").strip()[:300] or None
    r.save()
    if decision == "APPROVE":
        _make_member(sacco, r.user, by=user)
        _welcome(sacco, r.user, user)
    else:
        try:
            from core.notify import notify_users

            notify_users([r.user], f"{sacco.title}: request to join", [f"{sacco.title} did not accept your request to join.", r.decision_note or ""], brand=brand_of(sacco))
        except Exception:  # noqa: BLE001
            pass
    return {"id": str(r.id), "status": r.status}


# -- plans

@transaction.atomic
def save_plan(user, data):
    """Create, or update with {plan}. How often / first due date change only before anything is collected."""
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan")) if data.get("plan") else ContributionPlans(sacco=sacco, created_by=user)
    creating = plan._state.adding
    if "title" in data or creating:
        title = str(data.get("title") or "").strip()
        if not title:
            raise SaccoError("Give the plan a name, e.g. Monthly shares")
        plan.title = title[:120]
    if "kind" in data or creating:
        kind = narrative_of(data.get("kind") or ContributionKind.SHARES) if str(data.get("kind") or "").upper() not in ContributionKind.values else str(data.get("kind")).upper()
        if kind not in ContributionKind.values:
            raise SaccoError("Pick what the plan is for")
        plan.kind = kind
    freq = str(data.get("frequency") or plan.frequency or ContributionFrequency.MONTHLY).upper()
    if freq not in ContributionFrequency.values:
        raise SaccoError("Pick daily, weekly, fortnightly, monthly or flexible")
    start = _date(data["cycle_start"], "The first due date") if data.get("cycle_start") else (plan.cycle_start or (timezone.localdate() if freq != ContributionFrequency.FLEXIBLE else None))
    if not creating and (freq, start) != (plan.frequency, plan.cycle_start):
        if SaccoContributions.objects.filter(plan=plan, cycle__isnull=False, status=SaccoContributions.Status.SUCCESS).exists() or PlanCycles.objects.filter(plan=plan).exclude(paid_out_at=None).exists():
            raise SaccoError("The schedule can't change once money is collected", ["Keep the schedule, or close this plan and start a new one."])
        SaccoContributions.objects.filter(plan=plan, cycle__isnull=False, status=SaccoContributions.Status.AWAITING_PIN).update(status=SaccoContributions.Status.FAILED)
        PlanCycles.objects.filter(plan=plan).delete()
    plan.frequency, plan.cycle_start = freq, (start if freq != ContributionFrequency.FLEXIBLE else None)
    if freq == ContributionFrequency.FLEXIBLE:
        plan.amount, plan.rotation_enabled = None, False
    else:
        if "amount" in data or creating or plan.amount is None:
            plan.amount = _money(data.get("amount"), "amount per member")
        if "rotation_enabled" in data:
            plan.rotation_enabled = _bool(data["rotation_enabled"])
    for field in ("is_mandatory", "is_active"):
        if field in data:
            setattr(plan, field, _bool(data[field]))
    if "description" in data:
        plan.description = str(data.get("description") or "").strip()[:500] or None
    plan.save()
    if plan.is_scheduled and not creating and "amount" in data:
        # The current, not yet collected cycle follows the new amount.
        PlanCycles.objects.filter(plan=plan, number__gte=current_cycle_number(plan)).exclude(contributions__status="SUCCESS").update(amount_per_member=plan.amount)
    if plan.is_mandatory and plan.is_active:
        for m in Members.objects.filter(entity=sacco, isActive="true"):
            _enroll(plan, m)
    return _plan_json(plan)


def plan_detail(user, data):
    """A plan's members (rotation order), this cycle's report and its cycles."""
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan"))
    people = list(enrolled(plan))
    out = {**_plan_json(plan), "enrollments": [_enrollment_json(e) for e in people], "current_cycle": None, "cycles": []}
    if plan.is_scheduled and plan.cycle_start:
        n = int(data.get("cycle") or current_cycle_number(plan))
        c = open_cycles(plan, n)
        rows, got = [], Decimal("0")
        for e in people:
            p = _paid(e.member, c)
            got += p
            rows.append({"enrollment": _enrollment_json(e), "paid": str(p), "owed": str(max(Decimal("0"), c.amount_per_member - p))})
        out["current_cycle"] = {**_cycle_json(c), "collected": str(got), "expected": str(c.amount_per_member * len(people)), "rows": rows}
        out["cycles"] = [_cycle_json(x) for x in PlanCycles.objects.filter(plan=plan).select_related("recipient__member__user")[:60]]
    else:
        total = SaccoContributions.objects.filter(plan=plan, status="SUCCESS").aggregate(s=Sum("amount"))["s"] or 0
        out["collected_total"] = str(total)
    return out


def enroll_member(user, data):
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan"), active_only=True)
    m = Members.objects.filter(entity=sacco, id=str(data.get("member") or ""), isActive="true").first()
    if not m:
        raise SaccoError("Member not found")
    return _enrollment_json(_enroll(plan, m))


@transaction.atomic
def reorder(user, data):
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan"))
    order = [str(x) for x in (data.get("order") or [])]
    people = {str(e.id): e for e in enrolled(plan)}
    if set(order) != set(people):
        raise SaccoError("Send every member of the plan once, in the new order")
    for i, eid in enumerate(order, start=1):
        PlanEnrollments.objects.filter(pk=eid).update(position=i)
    ordered = list(enrolled(plan))
    if plan.is_scheduled and plan.cycle_start:
        for c in PlanCycles.objects.filter(plan=plan, number__gte=current_cycle_number(plan), paid_out_at=None):
            c.recipient = _recipient(plan, c.number, ordered)
            c.save(update_fields=["recipient"])
    return [_enrollment_json(e) for e in ordered]


def record_payout(user, data):
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan"))
    c = PlanCycles.objects.filter(plan=plan, number=int(data.get("cycle") or 0)).select_related("recipient__member__user").first()
    if not c:
        raise SaccoError("Cycle not found")
    if c.paid_out_at:
        raise SaccoError(f"Cycle {c.number} was already recorded as paid out")
    c.paid_out_amount = _money(data.get("amount"), low=Decimal("1"))
    c.paid_out_reference = str(data.get("reference") or "").strip()[:120] or None
    c.paid_out_at, c.paid_out_by = timezone.now(), user
    c.save(update_fields=["paid_out_amount", "paid_out_reference", "paid_out_at", "paid_out_by"])
    if c.recipient_id:
        try:
            from core.notify import money, notify_users, parties, party

            notify_users([c.recipient.member.user], f"{sacco.title}: your payout", [f"{sacco.title} recorded paying you {money(c.paid_out_amount)} from {plan.title} (cycle {c.number}).", *parties(sacco, party(_name(c.recipient.member.user))), f"Reference: {c.paid_out_reference or '-'}"], brand=brand_of(sacco))
        except Exception:  # noqa: BLE001
            pass
    return _cycle_json(c)


def collections(user, data):
    sacco = _admin_ctx(user, data)
    qs = SaccoContributions.objects.filter(sacco=sacco).select_related("sacco", "plan", "member__user", "cycle", "wallet_transaction")
    if data.get("plan"):
        qs = qs.filter(plan_id=str(data["plan"]))
    if data.get("status"):
        qs = qs.filter(status=str(data["status"]).upper())
    if data.get("kind"):
        qs = qs.filter(kind=str(data["kind"]).upper())
    if data.get("narrative"):
        qs = qs.filter(narrative=str(data["narrative"]).upper())
    _sync(qs.filter(status=SaccoContributions.Status.PENDING)[:20])
    return [_contribution_json(c) for c in qs[:300]]


# -- officers

# Officials and their terms in office: saccos/officials.py.


# ---------------------------------------------------------------- scheduled payments (saccos.tasks)

def send_scheduled_requests(today=None):
    """On each due date: prepare due contributions for members on scheduled payments, and text them."""
    today = today or timezone.localdate()
    made = 0
    for plan in ContributionPlans.objects.filter(is_active=True).exclude(frequency=ContributionFrequency.FLEXIBLE).exclude(cycle_start=None).select_related("sacco"):
        n = current_cycle_number(plan, today)
        if due_date(plan, n) != today:
            continue
        c = open_cycles(plan, n)
        if c.requests_sent_at:
            continue
        PlanCycles.objects.filter(pk=c.pk).update(requests_sent_at=timezone.now())
        for e in enrolled(plan).filter(auto_request=True):
            owed = c.amount_per_member - _paid(e.member, c)
            if owed < MIN_AMOUNT or SaccoContributions.objects.filter(member=e.member, cycle=c, status__in=["AWAITING_PIN", "PENDING"]).exists():
                continue
            brand = brand_of(plan.sacco)
            where = f"at {brand.where}" if brand else "in Community > My saccos"
            if brand:  # paid by phone: remind only, the member starts the prompt
                made += 1
                _sms(e.member.user, f"KES {owed:,.0f} to {plan.sacco.title} ({plan.title}) is due today. Pay {where}.", brand)
                continue
            try:
                _start(plan.sacco, e.member, owed, SaccoContributions.Kind.SCHEDULED, plan=plan, cycle=c, auto=True)
            except SaccoError as err:
                _sms(e.member.user, f"Your {plan.sacco.title} {plan.title} payment of KES {owed:,.0f} could not be prepared ({err.message}). Pay it {where}.", brand)
                continue
            made += 1
            _sms(e.member.user, f"KES {owed:,.0f} to {plan.sacco.title} ({plan.title}) is due today. Pay {where}: ask for the OTP and enter it.", brand)
    return made


def _sms(user, text, brand=None):
    try:
        from core.notify import notify_users

        notify_users([user], "Sacco payment", [text], email=False, sms=True, sms_text=text, brand=brand)
    except Exception:  # noqa: BLE001
        pass


def reconcile_pending():
    _sync(SaccoContributions.objects.filter(status=SaccoContributions.Status.PENDING).select_related("wallet_transaction", "sacco", "plan", "member__user", "cycle")[:200])
    SaccoContributions.objects.filter(status=SaccoContributions.Status.AWAITING_PIN, created__lt=timezone.now() - timedelta(days=3)).update(status=SaccoContributions.Status.FAILED)
