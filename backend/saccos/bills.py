# saccos/bills.py
#
# A member's bills at their SACCO and what paying one by phone costs (NIF SACCO, 2026-12-30).
#
#   MyBills {sacco}          everything the member owes now, each with its fee and the total the
#                            phone prompt will ask for, and the exact PaySacco request that pays it
#   PaymentQuote {amount}    the fee and total for any other amount (extra savings...)
#
# THE FEE is the member's, on top of the bill: the prompt asks for bill + fee, the SACCO is
# credited exactly the bill (SaccoContributions.amount) and the fee is kept apart
# (SaccoContributions.fee). Fees are per SACCO, by size of payment, set by WaziPOS staff:
#   manage.py whitelabel_sacco ... --fees "500:10,5000:35,250000:1%"
# = up to KES 500 pay 10; up to 5,000 pay 35; up to 250,000 pay 1%. Phone payments are refused until
# fees are set ("0" = none), and above the last band: otherwise the SACCO would pay the charge.

from decimal import ROUND_CEILING, Decimal, InvalidOperation

from django.utils import timezone

ONE = Decimal("1")


# ---------------------------------------------------------------- fees

def parse_fees(text):
    """ "500:10,5000:35,250000:1%" -> [["500", "10"], ...]; "0" -> no fee. Raises ValueError. """
    text = str(text or "").replace(" ", "")
    if text == "0":
        return []
    bands = []
    for part in text.split(","):
        upto, _, fee = part.partition(":")
        percent = fee.endswith("%")
        try:
            limit, value = Decimal(upto), Decimal(fee.rstrip("%"))
        except InvalidOperation:
            raise ValueError(f'"{part}" is not like 500:10 or 5000:1%')
        if not (limit.is_finite() and value.is_finite()) or limit <= 0 or value < 0 or (percent and value > 10):
            raise ValueError(f'"{part}" is out of range')
        if bands and limit <= Decimal(bands[-1][0]):
            raise ValueError("List the bands from the smallest amount to the largest")
        bands.append([str(limit), f"{value}%" if percent else str(value)])
    return bands


def fees_set(sacco):
    """Phone payments can be priced: always for ordinary SACCOs, which charge no fee."""
    from saccos.whitelabel import _row

    row = _row(sacco)
    return row is None or row.fee_bands is not None


def with_fee(sacco, amount):
    """(fee, total) for a phone payment of `amount`. The total is whole shillings, as mobile money
    needs; the fee takes up any cents, so the SACCO still gets exactly `amount`."""
    from saccos.community import SaccoError
    from saccos.whitelabel import _row

    amount = Decimal(amount)
    row = _row(sacco)
    if row is None:
        return Decimal("0"), amount
    if row.fee_bands is None:
        raise SaccoError(f"{row.app_name} can't take phone payments yet: its transaction fees are not set.")
    fee = Decimal("0")
    if row.fee_bands:
        for upto, value in row.fee_bands:
            if amount <= Decimal(upto):
                fee = amount * Decimal(value[:-1]) / 100 if value.endswith("%") else Decimal(value)
                break
        else:
            raise SaccoError(f"The most you can pay at once is KES {Decimal(row.fee_bands[-1][0]):,.0f}")
    total = (amount + fee).quantize(ONE, rounding=ROUND_CEILING)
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

def _bill(sacco, kind, title, due_on, amount, pay, today, waiting):
    return {
        "kind": kind, "title": title, "due_on": due_on.isoformat() if due_on else None,
        "overdue": bool(due_on and due_on < today), **_priced(sacco, amount),
        # Send this to PaySacco with the phone number to pay the bill.
        "pay": {"action": "PaySacco", "method": "MOBILE", **pay},
        "prompt_sent": waiting,
    }


def my_bills(user, data):
    """MyBills {sacco}: plan cycles (this one and the missed ones), welfare collections and loan
    repayments the member still owes, oldest first."""
    from saccos import loans, welfare
    from saccos.community import _member_ctx, _paid, _sync, current_cycle_number, open_cycles
    from saccos.models import PlanCycles, PlanEnrollments, SaccoContributions, SaccoLoans, SaccoWelfareCases

    sacco, member = _member_ctx(user, data)
    pending = SaccoContributions.objects.filter(member=member, sacco=sacco, status=SaccoContributions.Status.PENDING)
    _sync(pending.select_related("wallet_transaction", "sacco", "plan", "member__user", "cycle"))
    busy = list(pending.values_list("cycle_id", "welfare_case_id", "loan_id"))
    cycles, cases, on_loans = ({row[i] for row in busy} for i in range(3))
    today = timezone.localdate()
    bills = []

    for e in PlanEnrollments.objects.filter(
        member=member, plan__sacco=sacco, plan__is_active=True, status=PlanEnrollments.Status.ACTIVE).select_related("plan"):
        plan = e.plan
        if not (plan.is_scheduled and plan.cycle_start):
            continue
        n = current_cycle_number(plan)
        now = open_cycles(plan, n)
        missed = PlanCycles.objects.filter(plan=plan, number__lt=n, due_on__gte=e.joined_on).order_by("number")
        for c in [*missed, now]:
            owed = c.amount_per_member - _paid(member, c)
            if owed > 0:
                bills.append(_bill(sacco, plan.kind, f"{plan.title}, due {c.due_on:%d %b %Y}", c.due_on, owed,
                                   {"kind": "SCHEDULED", "plan": str(plan.pk), "cycle": c.number}, today, c.pk in cycles))

    for case in SaccoWelfareCases.objects.filter(sacco=sacco, status=SaccoWelfareCases.Status.OPEN).select_related("member__user"):
        owed = welfare.owed(case, member)
        if owed > 0:
            bills.append(_bill(sacco, "WELFARE_CASE", welfare.case_title(case), case.due_on, owed,
                               {"welfare_case": str(case.pk)}, today, case.pk in cases))

    for loan in SaccoLoans.objects.filter(sacco=sacco, member=member, status=SaccoLoans.Status.DISBURSED).select_related("product"):
        st = loans.state(loan)
        if st["pay_now"] > 0:
            bills.append(_bill(sacco, "LOAN_REPAYMENT", f"Loan repayment: {loan.product.title}", st["next_due_on"], st["pay_now"],
                               {"loan": str(loan.pk)}, today, loan.pk in on_loans)
                         | {"overdue": st["arrears"] > 0})

    bills.sort(key=lambda b: (not b["overdue"], b["due_on"] or "9999"))
    return {"bills": bills, "amount_due": str(sum((Decimal(b["amount"]) for b in bills), Decimal("0"))), "count": len(bills)}
