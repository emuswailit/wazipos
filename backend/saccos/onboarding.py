# saccos/onboarding.py
#
# Bringing a SACCO's existing books into the app (NIF SACCO, 2026-12-21). Officials record,
# per member, what was saved before the app and the loans already running, so limits,
# guarantees, balances and arrears are right from the first day.
#
#   RecordMemberSavings {sacco, member, amount, reference?, paid_on?, note?}
#       Savings paid outside the app: the opening balance from the register, or later bank /
#       paybill deposits. A SUCCESS SAVINGS payment recorded by an official (method RECORDED).
#
#   AddExistingLoan {sacco, member, product, amount, months, disbursed_on, interest_rate?,
#                    balance? | already_paid?, reference?, purpose?}
#       A loan paid out before the app. It starts as being repaid (no guarantors or approvals
#       in the app): the schedule runs from disbursed_on, and what was already repaid is
#       recorded as one repayment, given either as the balance left now or the amount paid.
#
# Both can be undone with ReverseRecordedPayment {sacco, contribution} while it is the
# official's own mistake (a recorded payment only; app payments are never touched).

from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from saccos import loans
from saccos.community import SaccoError, _admin_ctx, _date, _money
from saccos.models import ContributionKind, Members, SaccoContributions, SaccoLoanProducts, SaccoLoans

Recorded = SaccoContributions.Method.RECORDED


def _member(sacco, member_id):
    m = Members.objects.filter(entity=sacco, id=str(member_id or "")).select_related("user").first()
    if not m:
        raise SaccoError("Member not found")
    return m


def _day(data, key, label):
    d = _date(data.get(key), label) if data.get(key) else timezone.localdate()
    if d > timezone.localdate():
        raise SaccoError(f"The {label.lower()} can't be in the future")
    return d


@transaction.atomic
def record_savings(user, data):
    sacco = _admin_ctx(user, data)
    member = _member(sacco, data.get("member"))
    amount = _money(data.get("amount"), "savings amount", low=Decimal("1"))
    paid_on = _day(data, "paid_on", "Date")
    note = str(data.get("note") or "").strip()
    purpose = (note or "Savings brought forward") + f" (as at {paid_on:%d %b %Y})"
    c = SaccoContributions.objects.create(
        sacco=sacco, member=member, kind=SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.SAVINGS, amount=amount,
        purpose=purpose[:140], status=SaccoContributions.Status.SUCCESS, method=Recorded,
        reference_number=(str(data.get("reference") or "").strip()[:60] or None), notified=True,
    )
    return {"id": str(c.id), "amount": str(c.amount), "purpose": c.purpose, "savings": str(loans.savings(member))}


@transaction.atomic
def add_existing_loan(user, data):
    sacco = _admin_ctx(user, data)
    member = _member(sacco, data.get("member"))
    product = SaccoLoanProducts.objects.filter(sacco=sacco, id=str(data.get("product") or "")).first()
    if not product:
        raise SaccoError("Pick the loan product")
    amount = _money(data.get("amount"), "amount borrowed", low=Decimal("1"))
    try:
        months = int(data.get("months"))
    except (TypeError, ValueError):
        raise SaccoError("Enter how many months the loan is repaid over")
    if not 1 <= months <= 120:
        raise SaccoError("A loan runs for 1 to 120 months")
    if not data.get("disbursed_on"):
        raise SaccoError("Enter the date the loan was paid out")
    disbursed_on = _day(data, "disbursed_on", "Payout date")
    rate = product.interest_rate
    if data.get("interest_rate") not in (None, ""):
        try:
            rate = Decimal(str(data.get("interest_rate")))
        except Exception:  # noqa: BLE001
            raise SaccoError("The interest rate must be a number (% a month)")
        if not Decimal("0") <= rate <= Decimal("10"):
            raise SaccoError("The interest rate must be between 0 and 10% a month")
    rows = loans.schedule(amount, months, rate)
    total = sum((r["payment"] for r in rows), Decimal("0"))
    if data.get("balance") not in (None, ""):
        balance = _money(data.get("balance"), "balance left", low=Decimal("0"))
        if balance > total:
            raise SaccoError(f"The balance can't be more than the total to repay, KES {total:,.0f}")
        already = total - balance
    else:
        already = _money(data.get("already_paid") or 0, "amount already repaid", low=Decimal("0"))
        if already > total:
            raise SaccoError(f"More than the total to repay (KES {total:,.0f}) can't have been repaid")
    loan = SaccoLoans.objects.create(
        sacco=sacco, member=member, product=product, loan_type=product.loan_type, amount=amount, months=months, interest_rate=rate,
        instalment=loans.instalment_for(amount, months, rate), total_payable=total,
        purpose=(str(data.get("purpose") or "").strip()[:300] or "Loan from before the app"),
        status=SaccoLoans.Status.DISBURSED, submitted_at=timezone.now(), decided_at=timezone.now(),
        decision_note="Added by an official (existing loan)", disbursed_amount=amount,
        disbursed_reference=(str(data.get("reference") or "").strip()[:60] or "EXISTING"), disbursed_at=timezone.now(),
        disbursed_by=user, first_due_on=loans.add_months(disbursed_on, 1),
    )
    if already > 0:
        SaccoContributions.objects.create(
            sacco=sacco, member=member, kind=SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.LOAN_REPAYMENT,
            amount=already, purpose="Repaid before the app", status=SaccoContributions.Status.SUCCESS, method=Recorded,
            reference_number="BROUGHT-FORWARD", loan=loan, notified=True,
        )
    loans.settle(loan)
    return loans.loan_json(loan, detail=True, viewer=user)


@transaction.atomic
def reverse_recorded(user, data):
    """ReverseRecordedPayment {sacco, contribution}: undo a payment an official recorded by mistake."""
    sacco = _admin_ctx(user, data)
    c = SaccoContributions.objects.select_for_update().filter(sacco=sacco, id=str(data.get("contribution") or ""), method=Recorded).first()
    if not c:
        raise SaccoError("Only a payment recorded by an official can be reversed")
    loan = c.loan
    c.delete()
    if loan is not None and loan.status == SaccoLoans.Status.REPAID and loans.paid(loan) < loan.total_payable:
        loan.status, loan.repaid_at = SaccoLoans.Status.DISBURSED, None
        loan.save(update_fields=["status", "repaid_at", "updated"])
    return {"reversed": str(data.get("contribution"))}
