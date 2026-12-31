# saccos/welfare.py
#
# Welfare (BBF). Members pay a monthly, mandatory welfare contribution (NIF SACCO: KES 500 a
# month, setup_welfare; narrative WELFARE, paid to the SACCO's welfare account).
# Welfare cases (model SaccoWelfareCases) are raised by officials for a member's bereavement
# (the member, or their spouse, child or parent) or another welfare event (illness, accident,
# disaster...), whenever they decide (discretionary). Every active member sees it and owes
# amount_per_member by due_on, paid with PaySacco {welfare_case}. The treasurer records the
# hand-over and closes the case.
#
# Also: SetupCollections, the SACCO's standard plans (NIF SACCO, 2026-12-21): a monthly,
# mandatory SAVINGS plan whose amount is the minimum (members may save more). The registration
# fee is paid with the membership application (saccos/membership.py).

from datetime import date
from decimal import Decimal

from django.db.models import Sum
from django.utils import timezone

from saccos.community import SaccoError, _admin_ctx, _member_ctx, _money, _name
from saccos.models import ContributionFrequency, ContributionKind, ContributionPlans, Members, SaccoContributions, SaccoWelfareCases

Case = SaccoWelfareCases


def _paid(case, member):
    from saccos.billing import counted

    return counted(SaccoContributions.objects.filter(welfare_case=case, member=member)).aggregate(s=Sum("amount"))["s"] or Decimal("0")


def owed(case, member):
    if case.status != Case.Status.OPEN or member.created > case.created:
        return Decimal("0")  # people who joined after the case was raised owe nothing
    return max(case.amount_per_member - _paid(case, member), Decimal("0"))


def case_title(case):
    if case.event_type == Case.EventType.BEREAVEMENT:
        who = case.deceased_name or ""
        if case.relation != Case.Relation.MEMBER:
            who = f"{who}, {case.get_relation_display().lower()} of {_name(case.member.user)}"
        return f"Bereavement: {who}"
    return case.title or f"{case.get_event_type_display()}: {_name(case.member.user)}"


def open_case(sacco, case_id):
    case = Case.objects.filter(sacco=sacco, id=str(case_id or ""), status=Case.Status.OPEN).first()
    if not case:
        raise SaccoError("This welfare collection is closed or was not found")
    return case


def _collected(case):
    return SaccoContributions.objects.filter(welfare_case=case, status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or Decimal("0")


def case_json(case, member=None):
    out = {
        "id": str(case.id), "member": str(case.member_id), "member_name": _name(case.member.user),
        "event_type": case.event_type, "event_type_label": case.get_event_type_display(), "title": case_title(case),
        "relation": case.relation,
        "relation_label": case.get_relation_display(), "deceased_name": case.deceased_name,
        "date_of_death": case.date_of_death.isoformat() if case.date_of_death else None,
        "amount_per_member": str(case.amount_per_member), "due_on": case.due_on.isoformat(), "description": case.description,
        "status": case.status, "paid_out_amount": str(case.paid_out_amount) if case.paid_out_amount is not None else None,
        "paid_out_reference": case.paid_out_reference, "paid_out_at": case.paid_out_at.isoformat() if case.paid_out_at else None,
        "created": case.created.isoformat(),
    }
    if member is not None:
        out["my_paid"] = str(_paid(case, member))
        out["my_owed"] = str(owed(case, member))
    return out


# ---------------------------------------------------------------- members

def my_cases(user, data):
    """WelfareCases {sacco}: open cases and the last closed ones, with what I owe."""
    sacco, member = _member_ctx(user, data)
    qs = Case.objects.filter(sacco=sacco).select_related("member__user")
    return [case_json(c, member) for c in list(qs.filter(status=Case.Status.OPEN)) + list(qs.filter(status=Case.Status.CLOSED)[:20])]


# ---------------------------------------------------------------- officials

def raise_case(user, data):
    """
    RaiseWelfareCase {sacco, member, event_type?, title?, relation?, deceased_name?, date_of_death?,
    amount_per_member?, due_on, description?}.
    event_type: BEREAVEMENT (default; relation + deceased_name) or ILLNESS / ACCIDENT / DISASTER /
    OTHER (title). amount_per_member: what each member pays (required).
    """
    sacco = _admin_ctx(user, data)
    member = Members.objects.filter(entity=sacco, id=str(data.get("member") or "")).select_related("user").first()
    if not member:
        raise SaccoError("Pick the member")
    event_type = str(data.get("event_type") or Case.EventType.BEREAVEMENT).upper()
    if event_type not in Case.EventType.values:
        raise SaccoError("Pick the event: bereavement, illness, accident, disaster or other")
    bereavement = event_type == Case.EventType.BEREAVEMENT
    title = str(data.get("title") or "").strip()[:160] or None
    relation, name = Case.Relation.MEMBER, None
    if bereavement:
        relation = str(data.get("relation") or "MEMBER").upper()
        if relation not in Case.Relation.values:
            raise SaccoError("Pick who passed away: the member, or their spouse, child or parent")
        name = str(data.get("deceased_name") or "").strip()[:160] or (_name(member.user) if relation == Case.Relation.MEMBER else "")
        if not name:
            raise SaccoError("Enter the name of the person who passed away")
    elif not title:
        raise SaccoError("Say what the collection is for, e.g. Hospital bill for Jane")
    amount = _money(data.get("amount_per_member"), "amount per member")

    def day(key, label, required):
        raw = str(data.get(key) or "").strip()[:10]
        if not raw:
            if required:
                raise SaccoError(f"Enter the {label}")
            return None
        try:
            return date.fromisoformat(raw)
        except ValueError:
            raise SaccoError(f"Write the {label} as YYYY-MM-DD")

    due_on = day("due_on", "date members should pay by", True)
    if due_on < timezone.localdate():
        raise SaccoError("The pay-by date can't be in the past")
    case = Case.objects.create(
        sacco=sacco, member=member, event_type=event_type, title=title, relation=relation, deceased_name=name,
        date_of_death=day("date_of_death", "date of death", False) if bereavement else None,
        amount_per_member=amount, due_on=due_on,
        description=(str(data.get("description") or "").strip()[:500] or None), raised_by=user,
    )
    try:
        from core.notify import later, money, notify_users

        people = [m.user for m in Members.objects.filter(entity=sacco, isActive="true").select_related("user")]
        if bereavement:
            who = name if relation == Case.Relation.MEMBER else f"{name}, {case.get_relation_display().lower()} of {_name(member.user)}"
            opening = f"We are saddened by the passing of {who}."
        else:
            opening = f"{sacco.title} is collecting for: {title}."
        from saccos.whitelabel import brand_of

        brand = brand_of(sacco)
        ask = f"Each member is asked to contribute {money(amount)} by {due_on:%d %b %Y}."
        later(lambda: notify_users(people, f"{sacco.title}: welfare contribution", [
            opening, f"{ask} Pay {f'at {brand.where}' if brand else 'in the app'} under Welfare.",
        ], sms=True, brand=brand, sms_payer=sacco))
    except Exception:  # noqa: BLE001
        pass
    return case_json(case)


def cases(user, data):
    """SaccoWelfareCases {sacco, status?}: with collected / expected per case."""
    sacco = _admin_ctx(user, data)
    qs = Case.objects.filter(sacco=sacco).select_related("member__user")
    status = str(data.get("status") or "ALL").upper()
    if status in Case.Status.values:
        qs = qs.filter(status=status)
    out = []
    for c in qs[:100]:
        owing = Members.objects.filter(entity=sacco, isActive="true", created__lte=c.created).count()
        out.append({**case_json(c), "collected": str(_collected(c)), "expected": str(c.amount_per_member * owing)})
    return out


def case_detail(user, data):
    """WelfareCaseDetail {sacco, case}: who has paid and who still owes."""
    sacco = _admin_ctx(user, data)
    case = Case.objects.filter(sacco=sacco, id=str(data.get("case") or "")).select_related("member__user").first()
    if not case:
        raise SaccoError("Welfare collection not found")
    rows = []
    for m in Members.objects.filter(entity=sacco, isActive="true", created__lte=case.created).select_related("user"):
        paid = _paid(case, m)
        rows.append({"member": str(m.id), "name": _name(m.user), "paid": str(paid), "owed": str(owed(case, m))})
    rows.sort(key=lambda r: (Decimal(r["owed"]) == 0, r["name"].lower()))
    return {**case_json(case), "collected": str(_collected(case)), "rows": rows}


def close_case(user, data):
    """CloseWelfareCase {sacco, case, paid_out_amount?, reference?}: hand-over recorded, collection closed."""
    sacco = _admin_ctx(user, data)
    case = open_case(sacco, data.get("case"))
    if data.get("paid_out_amount"):
        case.paid_out_amount = _money(data.get("paid_out_amount"), "amount handed over", low=Decimal("1"))
        case.paid_out_reference = str(data.get("reference") or "").strip()[:60] or None
        case.paid_out_at = timezone.now()
    case.status = Case.Status.CLOSED
    case.save()
    return case_json(case)


WELFARE_MONTHLY = Decimal("500")  # NIF SACCO: KES 500 a month (user, 2026-12-22)


def _monthly_plan(user, sacco, kind, amount, title, description):
    """The SACCO's monthly, mandatory plan of this kind (created or updated); every member is enrolled."""
    from saccos.community import save_plan

    plan = ContributionPlans.objects.filter(sacco=sacco, kind=kind, is_active=True).first()
    payload = {
        "sacco": str(sacco.id), "title": plan.title if plan else title, "kind": kind,
        "frequency": ContributionFrequency.MONTHLY, "amount": str(amount), "is_mandatory": True,
        "description": description,
    }
    if plan:
        payload["plan"] = str(plan.id)
    return save_plan(user, payload)


def setup_welfare(user, data):
    """SetupWelfare {sacco, welfare_amount?}: the monthly, mandatory welfare (BBF) plan, KES 500 by default."""
    sacco = _admin_ctx(user, data)
    amount = _money(data.get("welfare_amount") or WELFARE_MONTHLY, "monthly welfare")
    return _monthly_plan(
        user, sacco, ContributionKind.WELFARE, amount, "Monthly welfare",
        f"Welfare (BBF): KES {amount:,.0f} every month, for members' bereavements.",
    )


def setup_collections(user, data):
    """SetupCollections {sacco, savings_amount?, welfare_amount?}: the monthly, mandatory savings
    plan and the monthly welfare plan (created or updated)."""
    from saccos.community import save_plan

    sacco = _admin_ctx(user, data)
    setup_welfare(user, data)
    amount = _money(data.get("savings_amount") or 1000, "monthly savings")
    plan = ContributionPlans.objects.filter(sacco=sacco, kind=ContributionKind.SAVINGS, is_active=True).first()
    payload = {
        "sacco": str(sacco.id), "title": plan.title if plan else "Monthly savings", "kind": ContributionKind.SAVINGS,
        "frequency": ContributionFrequency.MONTHLY, "amount": str(amount), "is_mandatory": True,
        "description": f"Save at least KES {amount:,.0f} every month. You may save more.",
    }
    if plan:
        payload["plan"] = str(plan.id)
    return save_plan(user, payload)
