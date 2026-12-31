# saccos/member_bills.py
#
# One-off bills for chosen members, and changing what one member owes (Omaria, 2026-12-30: one bill
# has a number of registered members who each have to pay). Recurring bills are ContributionPlans.
#
#   SaccoBills {sacco, status?: OPEN | CLOSED | CANCELLED}     with collected / expected
#   SaccoBillDetail {sacco, bill}                              who has paid, who still owes
#   CreateSaccoBill {sacco, title, kind, amount, due_on, members: "ALL" | [member ids], amounts?: {member id: amount}, description?}
#   AddBillMembers {sacco, bill, members, amount?}
#   ChangeBillLine {sacco, bill, member, amount, reason}       0 = waived; not below what they paid
#   EndSaccoBill {sacco, bill, how: CLOSE | CANCEL, reason?}   CANCEL: what was paid is owed back
#   ChangePlanLine {sacco, plan, member, cycle, amount, reason}   a recurring bill, for one period;
#                                                              only before the member paid for it
# Members pay with PaySacco {bill} or PayBills (saccos/billing.py).

from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from saccos import billing
from saccos.community import SaccoError, _admin_ctx, _date, _money, _plan
from saccos.models import (
    ContributionKind,
    Members,
    PlanEnrollments,
    PlanLineChanges,
    SaccoBillLines,
    SaccoBills,
    SaccoContributions,
)

ZERO = Decimal("0")
S = SaccoBills.Status


def _bill(sacco, data, *, open_only=False, lock=False):
    qs = SaccoBills.objects.select_for_update() if lock else SaccoBills.objects
    bill = qs.filter(sacco=sacco, id=str(data.get("bill") or "")).first() if data.get("bill") else None
    if not bill:
        raise SaccoError("Bill not found")
    if open_only and bill.status != S.OPEN:
        raise SaccoError(f"This bill is {bill.get_status_display().lower()}")
    return bill


def _json(bill):
    paid = billing.counted(SaccoContributions.objects.filter(bill_line__bill=bill)).aggregate(s=Sum("amount"))["s"] or ZERO
    return {
        "id": str(bill.id), "title": bill.title, "kind": bill.kind, "kind_label": bill.get_kind_display(), "description": bill.description,
        "amount": str(bill.amount), "due_on": bill.due_on.isoformat(), "status": bill.status, "note": bill.note,
        "members": bill.lines.count(), "expected": str(bill.lines.aggregate(s=Sum("amount"))["s"] or ZERO), "collected": str(paid),
        "created": bill.created.isoformat(),
    }


def sacco_bills(user, data):
    sacco = _admin_ctx(user, data)
    qs = SaccoBills.objects.filter(sacco=sacco)
    if data.get("status"):
        qs = qs.filter(status=str(data["status"]).upper())
    return [_json(b) for b in qs[:200]]


def detail(user, data):
    return _detail(_bill(_admin_ctx(user, data), data))


def _detail(bill):
    paid = dict(billing.counted(SaccoContributions.objects.filter(bill_line__bill=bill)).values_list("bill_line").annotate(s=Sum("amount")).order_by())
    rows = []
    for line in bill.lines.select_related("member__user"):
        got = paid.get(line.pk, ZERO)
        rows.append({
            "member": str(line.member_id), "name": line.member.display_name(), "membership_number": line.member.membershipNumber,
            "amount": str(line.amount), "paid": str(got), "owed": str(max(line.amount - got, ZERO) if bill.status == S.OPEN else ZERO),
            "changed": line.amount != bill.amount, "reason": line.reason,
        })
    rows.sort(key=lambda r: (Decimal(r["owed"]) == 0, r["name"].lower()))
    return {**_json(bill), "rows": rows}


def _chosen(sacco, wanted):
    qs = Members.objects.filter(entity=sacco, isActive="true").select_related("user")
    if str(wanted).upper() == "ALL":
        people = list(qs)
    else:
        if not isinstance(wanted, (list, tuple)) or not wanted:
            raise SaccoError("Pick the members who pay this bill")
        ids = {str(i) for i in wanted}
        people = [m for m in qs if str(m.pk) in ids]
        if len(people) != len(ids):
            raise SaccoError("Some of those people are not active members")
    if not people:
        raise SaccoError("There are no active members to bill")
    return people


def _tell(bill, lines):
    """The members billed: SMS and email, like a welfare collection."""
    try:
        from core.notify import deliver_to_users, later, money
        from saccos.whitelabel import brand_of

        sacco, brand = bill.sacco, brand_of(bill.sacco)
        people = [(x.member.user, x.amount) for x in lines if x.member.user_id and x.amount > 0]
        where = f"at {brand.where}" if brand else "in the app"

        def send():
            for person, amount in people:
                deliver_to_users([person], f"{sacco.title}: {bill.title}", [
                    f"Please pay {money(amount)} for {bill.title} by {bill.due_on:%d %b %Y}. You can pay it in parts {where}."], sms=True, brand=brand, sms_payer=sacco)

        later(send)
    except Exception:  # noqa: BLE001 - a notice never breaks the bill
        pass


@transaction.atomic
def create(user, data):
    sacco = _admin_ctx(user, data)
    title = str(data.get("title") or "").strip()[:120]
    if not title:
        raise SaccoError("Say what the bill is for")
    kind = str(data.get("kind") or "").upper()
    if kind not in ContributionKind.values:
        raise SaccoError("Pick the fund the money belongs to")
    if kind == ContributionKind.LOAN_REPAYMENT:
        raise SaccoError("Loan repayments are billed from the loan itself")
    amount, due_on = _money(data.get("amount"), "amount per member"), _date(data.get("due_on"), "The due date")
    if due_on < timezone.localdate():
        raise SaccoError("The due date can't be in the past")
    given = data.get("amounts") or {}
    if not isinstance(given, dict):
        raise SaccoError("Check the amounts per member")
    people = _chosen(sacco, data.get("members"))
    bill = SaccoBills.objects.create(sacco=sacco, title=title, kind=kind, amount=amount, due_on=due_on, created_by=user,
                                     description=str(data.get("description") or "").strip()[:500])
    lines = [SaccoBillLines(bill=bill, member=m, amount=_money(given[str(m.pk)], f"amount for {m.display_name()}") if str(m.pk) in given else amount)
             for m in people]
    SaccoBillLines.objects.bulk_create(lines)
    _tell(bill, lines)
    return _detail(bill)


@transaction.atomic
def add_members(user, data):
    sacco = _admin_ctx(user, data)
    bill = _bill(sacco, data, open_only=True, lock=True)
    amount = _money(data.get("amount"), "amount per member") if data.get("amount") not in (None, "") else bill.amount
    already = set(bill.lines.values_list("member_id", flat=True))
    lines = [SaccoBillLines(bill=bill, member=m, amount=amount) for m in _chosen(sacco, data.get("members")) if m.pk not in already]
    if not lines:
        raise SaccoError("They are already on this bill")
    SaccoBillLines.objects.bulk_create(lines)
    _tell(bill, lines)
    return _detail(bill)


def _changed_amount(data):
    amount = _money(data.get("amount"), "new amount", low=ZERO)
    if 0 < amount < 10:
        raise SaccoError("Enter at least KES 10, or 0 to waive it")
    reason = str(data.get("reason") or "").strip()[:200]
    if not reason:
        raise SaccoError("Say why the amount changes")
    return amount, reason


def _being_paid(**filters):
    return SaccoContributions.objects.filter(status__in=("PENDING", "AWAITING_PIN"), amount__gt=0, **filters).exists()


@transaction.atomic
def change_line(user, data):
    sacco = _admin_ctx(user, data)
    bill = _bill(sacco, data, open_only=True, lock=True)
    line = bill.lines.filter(member_id=str(data.get("member") or "")).select_related("member").first()
    if not line:
        raise SaccoError("That member is not on this bill")
    amount, reason = _changed_amount(data)
    paid = billing.line_paid(line)
    if amount < paid:
        raise SaccoError(f"{line.member.display_name()} has already paid KES {paid:,.0f}. The amount can't be less than that.")
    if _being_paid(bill_line=line):
        raise SaccoError("They are paying it now. Try again in a few minutes.")
    line.amount, line.reason = amount, reason
    line.save(update_fields=["amount", "reason", "updated"])
    return _detail(bill)


@transaction.atomic
def end(user, data):
    sacco = _admin_ctx(user, data)
    bill = _bill(sacco, data, open_only=True, lock=True)
    how = str(data.get("how") or "").upper()
    if how not in ("CLOSE", "CANCEL"):
        raise SaccoError("Close the bill, or cancel it")
    bill.note = str(data.get("reason") or "").strip()[:200]
    if how == "CANCEL" and not bill.note:
        raise SaccoError("Say why the bill is cancelled")
    bill.status = S.CLOSED if how == "CLOSE" else S.CANCELLED
    bill.save(update_fields=["status", "note", "updated"])
    return _detail(bill)


@transaction.atomic
def change_plan_line(user, data):
    sacco = _admin_ctx(user, data)
    plan = _plan(sacco, data.get("plan"), active_only=True)
    e = PlanEnrollments.objects.filter(plan=plan, member_id=str(data.get("member") or ""), status=PlanEnrollments.Status.ACTIVE).select_related("member__user").first()
    if not e:
        raise SaccoError("That member is not in this plan")
    if not (plan.is_scheduled and plan.cycle_start):
        raise SaccoError("A flexible plan has no set amount to change")
    Members.objects.select_for_update().get(pk=e.member_id)
    account = billing.PlanAccount(e.member, plan, e)
    n = billing._number(data.get("cycle") or account.now, "period")
    if not account.first <= n <= account.limit:
        raise SaccoError("Pick a period this member owes")
    if account.line(n).paid > 0 or _being_paid(plan=plan, member=e.member, period=n):
        raise SaccoError(f"{e.member.display_name()} has already paid towards that period, so its amount stays")
    amount, reason = _changed_amount(data)
    PlanLineChanges.objects.update_or_create(plan=plan, member=e.member, number=n, defaults={"amount": amount, "reason": reason, "changed_by": user})
    line = billing.PlanAccount(e.member, plan, e).line(n)
    return {"member": str(e.member_id), "cycle": n, "amount": str(line.due), "owed": str(line.owed)}
