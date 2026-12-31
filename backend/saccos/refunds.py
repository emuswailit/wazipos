# saccos/refunds.py
#
# Money a SACCO owes back to a member, and giving it back (Omaria, 2026-12-30).
#
#   SaccoRefundsDue {sacco}                      who is owed what, and why
#   RequestSaccoRefund {sacco, member, fund}     the treasurer asks; from there it is a payout like any
#                                                other (saccos/payouts.py), to the member's own phone
#
# Owed back: 1. periods paid ahead that start after the member left the plan or the SACCO, or after
# the plan was closed (never savings: those follow the SACCO's own withdrawal rules);
# 2. everything paid on a cancelled one-off bill; 3. what two prompts paid above a one-off bill, a
# welfare collection or a loan. Only money in the SACCO's wallet: paid by phone or from a member's own wallet.
#
# A refund is negative SaccoContributions rows (method REFUND) against the same periods and bills, so
# every total stays right: PENDING while the payout runs, SUCCESS once paid, FAILED if it isn't.

from collections import defaultdict
from decimal import ROUND_FLOOR, Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from saccos import billing
from saccos import community as sc
from saccos.models import (
    ContributionKind,
    Members,
    PlanEnrollments,
    SaccoBillLines,
    SaccoBills,
    SaccoContributions,
    SaccoLoans,
    SaccoRefunds,
    SaccoWelfareCases,
)

C = SaccoContributions
# Paid from a member's own wallet straight into the SACCO's wallet (community._start_from_wallet). Other WALLET
# payments went to a bank or paybill account.
FROM_WALLET = Q(method=C.Method.WALLET, wallet_transaction__destination_type="WALLET")
IN_THE_WALLET = Q(method__in=(C.Method.MOBILE, C.Method.REFUND)) | FROM_WALLET
ZERO = Decimal("0")


def _money_rows(**filters):
    return billing.counted(C.objects.filter(IN_THE_WALLET, **filters))


def _left_plans(sacco, member):
    """(member, fund, amount, why, links) for periods paid ahead and never reached."""
    qs = PlanEnrollments.objects.filter(plan__sacco=sacco).exclude(plan__kind=ContributionKind.SAVINGS).exclude(plan__cycle_start=None).filter(
        Q(status=PlanEnrollments.Status.LEFT) | ~Q(member__isActive="true") | Q(plan__is_active=False)).select_related("plan", "member__user")
    if member is not None:
        qs = qs.filter(member=member)
    for e in qs:
        plan = e.plan
        if not plan.is_scheduled:
            continue
        ends = [d for d in (e.left_on, plan.closed_on if not plan.is_active else None) if d]
        stopped = min(ends) if ends else e.updated.date()
        by_period = defaultdict(lambda: ZERO)
        fund = {}
        for number, period, narrative, amount in _money_rows(member=e.member, plan=plan, kind=C.Kind.SCHEDULED).values_list(
                "cycle__number", "period", "narrative", "amount"):
            n = number or period
            by_period[n] += amount
            fund[n] = narrative
        for n, amount in sorted(by_period.items()):
            if n and amount > 0 and fund[n] != ContributionKind.SAVINGS and billing.starts_on(plan, n) > stopped:
                yield e.member, fund[n], amount, f"{plan.title}, due {sc.due_date(plan, n):%d %b %Y}: paid ahead", {
                    "plan": plan, "period": n, "kind": C.Kind.SCHEDULED}


def _overpaid(model, field, sacco, member, asked):
    """Rows linked by `field`: what was paid above `asked(object)`."""
    rows = _money_rows(sacco=sacco, **{f"{field}__isnull": False})
    if member is not None:
        rows = rows.filter(member=member)
    totals = rows.values_list(field, "member_id", "narrative").annotate(s=Sum("amount")).order_by()
    found = {o.pk: o for o in model.objects.filter(pk__in={t[0] for t in totals})}
    people = {m.pk: m for m in Members.objects.filter(pk__in={t[1] for t in totals}).select_related("user")}
    for pk, member_id, fund, total in totals:
        o = found[pk]
        amount, why = asked(o)
        if total > amount:
            yield people[member_id], fund, total - amount, why, {field: o, "kind": C.Kind.IMPROMPTU}


def _line_asked(line):
    if line.bill.status == SaccoBills.Status.CANCELLED:
        return ZERO, f"{line.bill.title}: the bill was cancelled"
    return line.amount, f"{line.bill.title}: paid more than the bill"


def due(sacco, member=None):
    """Every amount owed back: [{member, fund, amount, why, links}]."""
    from saccos import loans, welfare

    rows = [
        *_left_plans(sacco, member),
        *_overpaid(SaccoBillLines, "bill_line", sacco, member, _line_asked),
        *_overpaid(SaccoWelfareCases, "welfare_case", sacco, member, lambda c: (c.amount_per_member, f"{welfare.case_title(c)}: paid more than asked")),
        *_overpaid(SaccoLoans, "loan", sacco, member, lambda loan: (_loan_asked(loan, loans), "Loan: paid more than was owed")),
    ]
    out = []
    for m, fund, amount, why, links in rows:
        amount = amount.quantize(Decimal("1"), rounding=ROUND_FLOOR)  # payouts are whole shillings
        if amount > 0:
            out.append({"member": m, "fund": fund, "amount": amount, "why": why, "links": links})
    return out


def _loan_asked(loan, loans):
    """What the member's payments into the wallet had to cover: the loan, less repayments recorded by officials."""
    recorded = loan.repayments.filter(status=C.Status.SUCCESS).exclude(IN_THE_WALLET).aggregate(s=Sum("amount"))["s"] or ZERO
    return max(loan.total_payable - recorded, ZERO)


def due_json(sacco):
    """One entry per member and fund: the refund RequestSaccoRefund would make."""
    out = {}
    for d in due(sacco):
        m, fund = d["member"], d["fund"]
        row = out.setdefault((m.pk, fund), {
            "member": str(m.pk), "name": m.display_name(), "phone": (m.user.phone if m.user_id else None) or m.phone,
            "fund": fund, "fund_label": ContributionKind(fund).label, "amount": ZERO, "why": []})
        row["amount"] += d["amount"]
        row["why"].append(f"{d['why']} (KES {d['amount']:,.0f})")
    return [{**r, "amount": str(r["amount"])} for r in out.values()]


def refunds_due(user, data):
    from saccos.payouts import _ctx

    sacco, _wallet = _ctx(user, data)
    follow(sacco)
    return due_json(sacco)


def _pay_member(data, user, entity=None):
    """The payout behind a refund (called by payouts._run)."""
    from payments.models import JambopayAccounts
    from payments.utils import entity_wallets as ew
    from payments.utils.user_wallets import _msisdn

    member = Members.objects.filter(entity=entity, id=str(data.get("member") or "")).select_related("user").first()
    if not member:
        raise ew.EntityWalletError("Pick the member")
    fund = str(data.get("fund") or "").upper()
    with transaction.atomic():
        wallet = ew.collection_wallet(entity)
        JambopayAccounts.objects.select_for_update().get(pk=wallet.pk)  # one refund at a time
        rows = [d for d in due(entity, member) if d["fund"] == fund]
        if not rows:
            raise ew.EntityWalletError("Nothing is owed back to this member from that fund")
        telco, phone = _msisdn((member.user.phone if member.user_id else None) or member.phone)
        if not telco:
            raise ew.EntityWalletError(f"{member.display_name()} has no Safaricom or Airtel number to refund to")
        amount = sum((d["amount"] for d in rows), ZERO)
        p = ew.request_payout(
            {"amount": str(amount), "fund": fund, "narration": f"Refund {entity.title}"}, user, entity=entity,
            destination=("MOBILE", phone, None, member.display_name(), None), refund=True)
        refund = SaccoRefunds.objects.create(sacco=entity, member=member, fund=fund, amount=amount, payout=p)
        for d in rows:
            C.objects.create(
                sacco=entity, member=member, narrative=fund, amount=-d["amount"], purpose=f"Refund. {d['why']}"[:140],
                method=C.Method.REFUND, status=C.Status.PENDING, refund=refund, notified=True, **d["links"])
    return p


def request(user, data):
    """RequestSaccoRefund {sacco, member, fund}: all that is owed back to them from that fund."""
    from saccos.payouts import _run

    return _run(_pay_member, user, data)


def follow(sacco=None):
    """Refund rows follow their payout to paid or failed."""
    from payments.models import EntityWalletPayouts as P

    qs = SaccoRefunds.objects.filter(finished=False, payout__status__in=(P.Status.SUCCESS, P.Status.FAILED, P.Status.REJECTED, P.Status.CANCELLED))
    if sacco is not None:
        qs = qs.filter(sacco=sacco)
    for r in qs.select_related("payout", "sacco", "member__user"):
        done = r.payout.status == P.Status.SUCCESS
        with transaction.atomic():
            if not SaccoRefunds.objects.filter(pk=r.pk, finished=False).update(finished=True):
                continue
            r.rows.update(status=C.Status.SUCCESS if done else C.Status.FAILED, updated=timezone.now())
        if done and r.member.user_id:
            try:
                from core.notify import money, notify_users
                from saccos.whitelabel import brand_of

                notify_users([r.member.user], f"{r.sacco.title}: refund sent", [
                    f"{r.sacco.title} refunded you {money(r.amount)} ({ContributionKind(r.fund).label}) to {r.payout.destination_number}."],
                    brand=brand_of(r.sacco))
            except Exception:  # noqa: BLE001 - a notice never breaks a payment
                pass
