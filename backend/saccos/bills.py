# saccos/bills.py
#
# A member's bills at their SACCO and what paying one by phone costs (NIF SACCO, 2026-12-30).
#
#   MyBills {sacco}          everything the member owes now, each with its fee and the total the
#                            phone prompt will ask for, and the exact PaySacco request that pays it
#   (many bills at once, small parts, months ahead: saccos/billing.py)
#   PaymentQuote {amount}    the fee and total for any other amount (extra savings...)
#
# NO FEE OF OURS (Omaria, 2026-12-31): the prompt asks for exactly the bill. What a phone payment costs is
# JamboPay's own setting, applied when the SACCO's wallet is created under the WaziPOS tenant account.
# WaziPOS doesn't set it, ask for it or guess it. `fee` stays in the answers (0): payments made before
# this keep theirs (SaccoContributions.fee), and it takes up cents, as mobile money needs whole shillings.

from decimal import ROUND_CEILING, Decimal

from django.utils import timezone

ONE = Decimal("1")


# ---------------------------------------------------------------- what the prompt asks for

def with_fee(sacco, amount):
    """(fee, total) for a payment of `amount`: the amount itself, in whole shillings by phone."""
    from saccos.whitelabel import pays_by_phone

    amount = Decimal(amount)
    if not pays_by_phone(sacco):  # from their WaziPOS wallet
        return Decimal("0"), amount
    total = amount.quantize(ONE, rounding=ROUND_CEILING)
    return total - amount, total


def _priced(sacco, amount):
    from saccos.community import SaccoError

    try:
        fee, total = with_fee(sacco, amount)
    except SaccoError as e:
        return {"amount": str(amount), "fee": None, "total": None, "problem": e.message}
    return {"amount": str(amount), "fee": str(fee), "total": str(total), "problem": None}


def quote(user, data):
    """PaymentQuote {sacco, amount}: the fee and what the phone prompt will ask for."""
    from saccos.community import _money, _sacco

    sacco = _sacco(data.get("sacco"))
    amount = _money(data.get("amount"))
    fee, total = with_fee(sacco, amount)
    return {"amount": str(amount), "fee": str(fee), "total": str(total)}


# ---------------------------------------------------------------- bills

def _bill(sacco, kind, title, due_on, amount, asked, pay, today, waiting):
    from saccos.whitelabel import pays_by_phone

    by_phone = pays_by_phone(sacco)
    return {
        "kind": kind, "title": title, "due_on": due_on.isoformat() if due_on else None,
        "overdue": bool(due_on and due_on < today), **_priced(sacco, amount),
        # What was asked in all and what has been paid of it; `amount` is what is left.
        "asked": str(asked), "paid": str(max(asked - amount, Decimal("0"))),
        # Send this to PaySacco with the phone number (MOBILE) to pay the bill, with `amount` to pay a part.
        "pay": {"action": "PaySacco", "method": "MOBILE" if by_phone else "WALLET", **pay},
        "prompt_sent": waiting,
    }


def my_bills(user, data):
    """MyBills {sacco}: plan cycles (this one and the missed ones), one-off bills, welfare collections
    and loan repayments the member still owes, oldest first. `plans`: what is paid ahead and what can
    be paid now on each plan (saccos/billing.py)."""
    from saccos import billing, loans, welfare
    from saccos.community import _member_ctx, _sync, one_per_payment
    from saccos.models import PlanEnrollments, SaccoBillLines, SaccoBills, SaccoContributions, SaccoLoans, SaccoWelfareCases

    sacco, member = _member_ctx(user, data)
    pending = SaccoContributions.objects.filter(member=member, sacco=sacco, status=SaccoContributions.Status.PENDING, amount__gt=0)
    _sync(one_per_payment(pending, 20))
    busy = list(pending.values_list("plan_id", "period", "welfare_case_id", "loan_id", "bill_line_id"))
    periods, cases, on_loans, on_lines = {row[:2] for row in busy}, *({row[i] for row in busy} for i in (2, 3, 4))
    today = timezone.localdate()
    bills, plans = [], []

    for e in PlanEnrollments.objects.filter(
        member=member, plan__sacco=sacco, plan__is_active=True, status=PlanEnrollments.Status.ACTIVE).select_related("plan").order_by("plan__title"):
        plan = e.plan
        if not (plan.is_scheduled and plan.cycle_start):
            continue
        account = billing.PlanAccount(member, plan, e)
        for n, owed in account.unpaid(account.now):
            due = account.due_on(n)
            bills.append(_bill(sacco, plan.kind, f"{plan.title}, due {due:%d %b %Y}", due, owed, account.line(n).due,
                               {"kind": "SCHEDULED", "plan": str(plan.pk), "cycle": n}, today, (plan.pk, n) in periods))
        plans.append(billing.plan_summary(account, e))

    for line in SaccoBillLines.objects.filter(member=member, bill__sacco=sacco, bill__status=SaccoBills.Status.OPEN).select_related("bill"):
        owed = billing.line_owed(line)
        if owed > 0:
            bills.append(_bill(sacco, line.bill.kind, line.bill.title, line.bill.due_on, owed, line.amount,
                               {"bill": str(line.bill_id)}, today, line.pk in on_lines))

    for case in SaccoWelfareCases.objects.filter(sacco=sacco, status=SaccoWelfareCases.Status.OPEN).select_related("member__user"):
        owed = welfare.owed(case, member)
        if owed > 0:
            bills.append(_bill(sacco, "WELFARE_CASE", welfare.case_title(case), case.due_on, owed, case.amount_per_member,
                               {"welfare_case": str(case.pk)}, today, case.pk in cases))

    for loan in SaccoLoans.objects.filter(sacco=sacco, member=member, status=SaccoLoans.Status.DISBURSED).select_related("product"):
        st = loans.state(loan)
        if st["pay_now"] > 0:
            bills.append(_bill(sacco, "LOAN_REPAYMENT", f"Loan repayment: {loan.product.title}", st["next_due_on"], st["pay_now"], st["pay_now"],
                               {"loan": str(loan.pk)}, today, loan.pk in on_loans)
                         | {"overdue": st["arrears"] > 0})

    bills.sort(key=lambda b: (not b["overdue"], b["due_on"] or "9999"))
    return {"bills": bills, "amount_due": str(sum((Decimal(b["amount"]) for b in bills), Decimal("0"))), "count": len(bills),
            "paid_ahead": str(sum((Decimal(p["paid_ahead"]) for p in plans), Decimal("0"))), "plans": plans}
