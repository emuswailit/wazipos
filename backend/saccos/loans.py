# saccos/loans.py
#
# SACCO loans for the app (models: SaccoLoanProducts, SaccoLoans, SaccoLoanGuarantors,
# SaccoLoanApprovals; repayments are SaccoContributions with `loan` set, narrative
# LOAN_REPAYMENT). Rules agreed with NIF SACCO (2026-12-21):
#
#   BOSA (every SACCO)   borrow up to savings_multiplier x your savings (default 3x), less what
#                        you still owe. Above your own free savings, other members guarantee the
#                        rest: each is asked in the app and pledges part of their free savings.
#   FOSA (FOSA SACCOs)   against salary: employer, gross and net pay from the payslip; the
#                        instalment may not take net pay below a third of gross pay. Repaid in
#                        the app or by the employer's check-off (recorded by the treasurer).
#                        The same guarantor rule applies above the member's own savings.
#
#   Interest: percent a month on the reducing balance; equal monthly instalments.
#   Approval: approvals_required officials (the product's, else the SACCO's). An official
#   never decides their own loan. One rejection rejects the loan.
#   Payout: the treasurer sends the money outside the app and records it (amount is the
#   loan amount; reference required). The first instalment is due a month later.
#   Repayment: PaySacco {loan} (M-Pesa, in the app), or RecordLoanRepayment by an official
#   (bank, paybill, check-off). The loan is REPAID once everything payable is paid.
#   Paying early does not reduce the interest: the balance is what the schedule still asks.
#
# Savings are the member's successful SAVINGS payments in the app. Savings from before the
# app (the register) are not counted until they are recorded as payments.

import calendar
from datetime import date
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from core.notify import parties, party
from saccos.community import SaccoError, _admin_ctx, _date, _member_ctx, _money, _name, _sacco, ensure_profile, is_sacco_admin, membership
from saccos.whitelabel import brand_of
from saccos.models import (
    ContributionKind,
    Members,
    SaccoContributions,
    SaccoLoanApprovals,
    SaccoLoanGuarantors,
    SaccoLoanProducts,
    SaccoLoans,
)

Loan, Product, Guarantor, Approval = SaccoLoans, SaccoLoanProducts, SaccoLoanGuarantors, SaccoLoanApprovals
S = Loan.Status
# Loans that hold their guarantors' pledges and count against the member's limit.
OPEN = (S.PENDING_GUARANTORS, S.SUBMITTED, S.APPROVED, S.DISBURSED)
WAITING = (S.PENDING_GUARANTORS, S.SUBMITTED, S.APPROVED)
CENT, SHILLING = Decimal("0.01"), Decimal("1")


# ---------------------------------------------------------------- arithmetic

def add_months(d, n):
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def instalment_for(amount, months, rate):
    """Equal monthly instalment, whole shillings rounded up (rate: percent a month)."""
    amount, r = Decimal(amount), Decimal(rate) / 100
    if r == 0:
        return (amount / months).quantize(SHILLING, ROUND_CEILING)
    return (amount * r / (1 - (1 + r) ** -months)).quantize(SHILLING, ROUND_CEILING)


def schedule(amount, months, rate, first_due=None):
    """[{number, due_on, payment, principal, interest, balance}] on the reducing balance."""
    r, balance = Decimal(rate) / 100, Decimal(amount)
    inst = instalment_for(amount, months, rate)
    rows = []
    for n in range(1, months + 1):
        interest = (balance * r).quantize(CENT, ROUND_HALF_UP)
        principal = balance if n == months else min(inst - interest, balance)
        balance -= principal
        rows.append({
            "number": n, "due_on": add_months(first_due, n - 1) if first_due else None,
            "payment": principal + interest, "principal": principal, "interest": interest, "balance": balance,
        })
    return rows


# ---------------------------------------------------------------- the member's position

def savings(member):
    return SaccoContributions.objects.filter(
        member=member, narrative=ContributionKind.SAVINGS, status=SaccoContributions.Status.SUCCESS,
    ).aggregate(s=Sum("amount"))["s"] or Decimal("0")


def pledged(member, exclude_loan=None):
    qs = Guarantor.objects.filter(member=member, status=Guarantor.Status.ACCEPTED, loan__status__in=OPEN)
    if exclude_loan is not None:
        qs = qs.exclude(loan=exclude_loan)
    return qs.aggregate(s=Sum("amount"))["s"] or Decimal("0")


def free_savings(member, exclude_loan=None):
    return max(savings(member) - pledged(member, exclude_loan), Decimal("0"))


def paid(loan):
    return loan.repayments.filter(status=SaccoContributions.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or Decimal("0")


def owing(member, exclude_loan=None):
    """What the member still owes or has asked for: amounts of loans not yet paid out,
    balances of loans being repaid."""
    total = Decimal("0")
    qs = Loan.objects.filter(member=member, status__in=OPEN)
    if exclude_loan is not None:
        qs = qs.exclude(pk=exclude_loan.pk)
    for loan in qs:
        total += loan.amount if loan.status in WAITING else max(loan.total_payable - paid(loan), Decimal("0"))
    return total


def limit_for(member, product):
    """The most this member can borrow on this product now (None: no savings rule)."""
    caps = []
    if product.savings_multiplier:
        caps.append(max(savings(member) * product.savings_multiplier - owing(member), Decimal("0")))
    if product.max_amount:
        caps.append(product.max_amount)
    return min(caps).quantize(SHILLING) if caps else None


def state(loan, today=None):
    """Balance, arrears and the next payment of a loan."""
    today = today or timezone.localdate()
    got = paid(loan)
    out = {"paid": got, "balance": max(loan.total_payable - got, Decimal("0")), "arrears": Decimal("0"), "next_due_on": None, "pay_now": Decimal("0")}
    if loan.status != S.DISBURSED or not loan.first_due_on:
        return out
    cumulative, due_so_far = Decimal("0"), Decimal("0")
    for row in schedule(loan.amount, loan.months, loan.interest_rate, loan.first_due_on):
        cumulative += row["payment"]
        if row["due_on"] <= today:
            due_so_far = cumulative
        if out["next_due_on"] is None and cumulative > got:
            out["next_due_on"] = row["due_on"]
            next_amount = cumulative - got
    out["arrears"] = max(due_so_far - got, Decimal("0"))
    if out["balance"] > 0:
        out["pay_now"] = min(out["arrears"] if out["arrears"] > 0 else next_amount, out["balance"])
    return out


def settle(loan):
    """Marks a loan REPAID once everything payable is paid."""
    if loan.status == S.DISBURSED and paid(loan) >= loan.total_payable:
        loan.status, loan.repaid_at = S.REPAID, timezone.now()
        loan.save(update_fields=["status", "repaid_at", "updated"])
        _tell(loan.sacco, [loan.member.user] + [g.member.user for g in loan.guarantors.filter(status=Guarantor.Status.ACCEPTED)],
              f"{loan.sacco.title}: loan repaid", [f"The loan of KES {loan.amount:,.0f} to {loan.member.display_name()} is fully repaid. Guarantees on it are released."])
    return loan


# ---------------------------------------------------------------- products

def _products(sacco):
    """The SACCO's products, creating the standard ones the first time (NIF SACCO, 2026-12-21)."""
    qs = Product.objects.filter(sacco=sacco)
    if not qs.exists():
        Product.objects.create(sacco=sacco, title="Development loan", loan_type=Product.LoanType.BOSA, interest_rate=Decimal("1"),
                               max_months=36, savings_multiplier=Decimal("3"), description="Up to 3 times your savings, repaid monthly.")
        if ensure_profile(sacco).sacco_type == "FOSA":
            Product.objects.create(sacco=sacco, title="Salary loan", loan_type=Product.LoanType.FOSA, interest_rate=Decimal("1"),
                                   max_months=24, savings_multiplier=None, description="Against your salary, repaid by check-off or in the app.")
    return Product.objects.filter(sacco=sacco)


def _offered(sacco):
    """Products members can apply for: active, and FOSA ones only in FOSA SACCOs."""
    qs = _products(sacco).filter(is_active=True)
    if ensure_profile(sacco).sacco_type != "FOSA":
        qs = qs.filter(loan_type=Product.LoanType.BOSA)
    return qs


def product_json(p, member=None):
    out = {
        "id": str(p.id), "title": p.title, "description": p.description, "loan_type": p.loan_type, "loan_type_label": p.get_loan_type_display(),
        "interest_rate": str(p.interest_rate), "max_months": p.max_months, "min_amount": str(p.min_amount),
        "max_amount": str(p.max_amount) if p.max_amount is not None else None,
        "savings_multiplier": str(p.savings_multiplier) if p.savings_multiplier is not None else None,
        "approvals_required": p.approvals_required, "is_active": p.is_active,
    }
    if member is not None:
        lim = limit_for(member, p)
        out["my_limit"] = str(lim) if lim is not None else None
    return out


def products(user, data):
    """LoanProducts {sacco}: members get what they can apply for, with their limit; officials get all."""
    sacco = _sacco(data.get("sacco"))
    member = membership(user, sacco)
    if is_sacco_admin(user, sacco) and not member:
        return {"products": [product_json(p) for p in _products(sacco)]}
    if not member:
        raise SaccoError("You are not a member of this sacco")
    own = savings(member)
    return {
        "products": [product_json(p, member) for p in _offered(sacco)],
        "all_products": [product_json(p) for p in _products(sacco)] if is_sacco_admin(user, sacco) else None,
        "savings": str(own), "free_savings": str(free_savings(member)), "owing": str(owing(member)),
        "sacco_type": ensure_profile(sacco).sacco_type,
    }


def save_product(user, data):
    """SaveLoanProduct {sacco, product?, title, loan_type, interest_rate, max_months, min_amount?,
    max_amount?, savings_multiplier?, approvals_required?, description?, is_active?}."""
    sacco = _admin_ctx(user, data)
    p = Product.objects.filter(sacco=sacco, id=str(data.get("product") or "")).first() if data.get("product") else Product(sacco=sacco)
    if data.get("product") and not p:
        raise SaccoError("Loan product not found")
    errors = []
    title = str(data.get("title", p.title or "") or "").strip()[:80]
    if not title:
        errors.append("Give the product a name")
    kind = str(data.get("loan_type", p.loan_type or "BOSA") or "").upper()
    if kind not in Product.LoanType.values:
        errors.append("Pick BOSA or FOSA")

    def dec(key, label, low, high, *, required=True):
        raw = data.get(key, getattr(p, key))
        if raw in (None, ""):
            if required:
                errors.append(f"Enter the {label}")
            return None
        try:
            v = Decimal(str(raw))
        except Exception:  # noqa: BLE001
            errors.append(f"The {label} must be a number")
            return None
        if not low <= v <= high:
            errors.append(f"The {label} must be between {low:,} and {high:,}")
        return v

    rate = dec("interest_rate", "interest rate (% a month)", Decimal("0"), Decimal("10"))
    months = dec("max_months", "longest repayment period (months)", Decimal("1"), Decimal("120"))
    low = dec("min_amount", "smallest loan", Decimal("0"), Decimal("100000000"), required=False)
    high = dec("max_amount", "largest loan", Decimal("1"), Decimal("100000000"), required=False)
    times = dec("savings_multiplier", "times savings", Decimal("0.5"), Decimal("10"), required=False)
    approvals = dec("approvals_required", "approvals needed", Decimal("1"), Decimal("7"), required=False)
    if kind == "BOSA" and not times:
        errors.append("A BOSA loan needs how many times their savings members may borrow")
    if low is not None and high is not None and low > high:
        errors.append("The smallest loan is more than the largest")
    if errors:
        raise SaccoError("Check the details", errors)
    p.title, p.loan_type, p.interest_rate, p.max_months = title, kind, rate, int(months)
    p.min_amount = low if low is not None else Decimal("0")
    p.max_amount, p.savings_multiplier = high, times
    p.approvals_required = int(approvals) if approvals is not None else None
    if "description" in data:
        p.description = str(data.get("description") or "").strip()[:300] or None
    if "is_active" in data:
        p.is_active = str(data.get("is_active")).lower() in ("true", "1", "yes", "on")
    p.save()
    return product_json(p)


# ---------------------------------------------------------------- quote and apply

def _quote(member, product, data, exclude_loan=None):
    """(figures, problems) for a loan of this product: what it costs and what stops it."""
    problems = []
    try:
        amount = _money(data.get("amount"), "loan amount", low=Decimal("1"))
    except SaccoError as e:
        return None, e.errors
    try:
        months = int(data.get("months"))
    except (TypeError, ValueError):
        return None, ["Enter how many months you will repay over"]
    if not 1 <= months <= product.max_months:
        problems.append(f"{product.title} is repaid over 1 to {product.max_months} months")
        months = max(1, min(months, product.max_months))
    if amount < product.min_amount:
        problems.append(f"The smallest {product.title.lower()} is KES {product.min_amount:,.0f}")
    lim = limit_for(member, product)
    if lim is not None and amount > lim:
        problems.append(
            f"The most you can borrow now is KES {lim:,.0f}"
            + (f" ({product.savings_multiplier:g} times your savings, less what you owe)" if product.savings_multiplier else "")
        )
    inst = instalment_for(amount, months, product.interest_rate)
    rows = schedule(amount, months, product.interest_rate)
    total = sum((r["payment"] for r in rows), Decimal("0"))
    figures = {
        "amount": str(amount), "months": months, "interest_rate": str(product.interest_rate), "instalment": str(inst),
        "total_payable": str(total), "total_interest": str(total - amount), "limit": str(lim) if lim is not None else None,
        "savings": str(savings(member)), "free_savings": str(free_savings(member, exclude_loan)),
    }
    own = free_savings(member, exclude_loan)
    figures["guarantee_needed"] = str(max(amount - own, Decimal("0")))
    if product.loan_type == Product.LoanType.FOSA:
        gross = _num(data.get("gross_salary"))
        net = _num(data.get("net_salary"))
        if not gross or not net:
            problems.append("Enter your gross and net pay from your latest payslip")
        elif net > gross:
            problems.append("Net pay can't be more than gross pay")
        else:
            most = (net - gross / 3).quantize(SHILLING)
            figures["max_instalment"] = str(max(most, Decimal("0")))
            if inst > most:
                problems.append(
                    f"With this pay the most you can repay is KES {max(most, Decimal('0')):,.0f} a month "
                    "(a third of gross pay must remain): borrow less or over more months"
                )
    return figures, problems


def _num(value):
    try:
        v = Decimal(str(value).replace(",", ""))
        return v if v > 0 else None
    except Exception:  # noqa: BLE001
        return None


def _product(sacco, product_id):
    p = _offered(sacco).filter(id=str(product_id or "")).first()
    if not p:
        raise SaccoError("Pick a loan type")
    return p


def quote(user, data):
    """LoanQuote {sacco, product, amount, months, gross_salary?, net_salary?}: costs and problems, nothing saved."""
    sacco, member = _member_ctx(user, data)
    figures, problems = _quote(member, _product(sacco, data.get("product")), data)
    return {**(figures or {}), "problems": problems}


def _guarantor_rows(sacco, applicant, raw):
    """[(member, amount)] from [{member, amount}], checked."""
    rows, seen, errors = [], set(), []
    for r in raw if isinstance(raw, list) else []:
        if not isinstance(r, dict):
            continue
        m = Members.objects.filter(entity=sacco, id=str(r.get("member") or ""), isActive="true").select_related("user").first()
        if not m:
            errors.append("A guarantor is not an active member of the sacco")
            continue
        if m.pk == applicant.pk:
            errors.append("You can't guarantee your own loan")
            continue
        if m.pk in seen:
            continue
        seen.add(m.pk)
        try:
            amount = _money(r.get("amount"), f"amount {m.display_name()} guarantees", low=Decimal("1"))
        except SaccoError as e:
            errors.extend(e.errors)
            continue
        rows.append((m, amount))
    if errors:
        raise SaccoError("Check the guarantors", errors)
    return rows


@transaction.atomic
def apply(user, data):
    """ApplyLoan {sacco, product, amount, months, purpose, guarantors?: [{member, amount}],
    employer?, gross_salary?, net_salary?, repay_by?: APP | CHECKOFF}."""
    sacco, member = _member_ctx(user, data)
    product = _product(sacco, data.get("product"))
    if Loan.objects.filter(member=member, status__in=WAITING).exists():
        raise SaccoError("You already have a loan application in progress. Wait for it to be paid out or cancel it first.")
    purpose = str(data.get("purpose") or "").strip()[:300]
    if not purpose:
        raise SaccoError("Say what the loan is for")
    figures, problems = _quote(member, product, data)
    if problems:
        raise SaccoError("Check the details", problems)
    amount, months = Decimal(figures["amount"]), int(figures["months"])
    needed = Decimal(figures["guarantee_needed"])
    guarantors = _guarantor_rows(sacco, member, data.get("guarantors")) if needed > 0 else []
    if needed > 0 and sum((a for _, a in guarantors), Decimal("0")) < needed:
        raise SaccoError("Add guarantors", [f"Your free savings cover KES {amount - needed:,.0f}. Add guarantors for the other KES {needed:,.0f}."])
    fosa = product.loan_type == Product.LoanType.FOSA
    repay_by = str(data.get("repay_by") or "APP").upper()
    loan = Loan.objects.create(
        sacco=sacco, member=member, product=product, loan_type=product.loan_type, amount=amount, months=months,
        interest_rate=product.interest_rate, instalment=Decimal(figures["instalment"]), total_payable=Decimal(figures["total_payable"]),
        purpose=purpose, savings_at_application=Decimal(figures["savings"]), limit_at_application=Decimal(figures["limit"] or "0"),
        guarantee_needed=needed, employer=(str(data.get("employer") or "").strip()[:160] or None) if fosa else None,
        gross_salary=_num(data.get("gross_salary")) if fosa else None, net_salary=_num(data.get("net_salary")) if fosa else None,
        repay_by=repay_by if fosa and repay_by in Loan.RepayBy.values else Loan.RepayBy.APP,
        status=S.PENDING_GUARANTORS if needed > 0 else S.SUBMITTED, submitted_at=None if needed > 0 else timezone.now(),
    )
    for m, a in guarantors:
        Guarantor.objects.create(loan=loan, member=m, amount=a)
    who = member.display_name()
    if guarantors:
        for m, a in guarantors:
            _tell(sacco, [m.user], f"{sacco.title}: {who} asks you to guarantee a loan",
                  [f"{who} applied for a loan of KES {amount:,.0f} and asks you to guarantee KES {a:,.0f} of it from your savings.",
                   f"Open Loans in {brand_of(sacco).where if brand_of(sacco) else 'the app'} to accept or decline."], sms=True)
    else:
        _tell_officials(loan, f"{sacco.title}: loan application", [f"{who} applied for a loan of KES {amount:,.0f} over {months} months. Review it in the console."])
    return loan_json(loan, detail=True)


def _own_loan(user, data, *, lock=False):
    sacco, member = _member_ctx(user, data)
    qs = Loan.objects.select_for_update() if lock else Loan.objects
    loan = qs.filter(sacco=sacco, member=member, id=str(data.get("loan") or "")).first()
    if not loan:
        raise SaccoError("Loan not found")
    return sacco, member, loan


@transaction.atomic
def add_guarantor(user, data):
    """AddLoanGuarantor {sacco, loan, member, amount}: while guarantors are still needed."""
    sacco, member, loan = _own_loan(user, data, lock=True)
    if loan.status != S.PENDING_GUARANTORS:
        raise SaccoError("This loan is not waiting for guarantors")
    [(m, a)] = _guarantor_rows(sacco, member, [{"member": data.get("member"), "amount": data.get("amount")}]) or [(None, None)]
    if m is None:
        raise SaccoError("Pick a member to guarantee the loan")
    g = Guarantor.objects.filter(loan=loan, member=m).first()
    if g and g.status == Guarantor.Status.ACCEPTED:
        raise SaccoError(f"{m.display_name()} already guarantees this loan")
    if g:
        g.amount, g.status, g.note, g.responded_at = a, Guarantor.Status.PENDING, None, None
        g.save()
    else:
        Guarantor.objects.create(loan=loan, member=m, amount=a)
    _tell(sacco, [m.user], f"{sacco.title}: {member.display_name()} asks you to guarantee a loan",
          [f"{member.display_name()} asks you to guarantee KES {a:,.0f} of a loan of KES {loan.amount:,.0f}.", "Open Loans in the app to accept or decline."], sms=True)
    return loan_json(loan, detail=True)


@transaction.atomic
def remove_guarantor(user, data):
    """RemoveLoanGuarantor {sacco, loan, guarantor}: one who has not accepted."""
    sacco, member, loan = _own_loan(user, data, lock=True)
    if loan.status != S.PENDING_GUARANTORS:
        raise SaccoError("This loan is not waiting for guarantors")
    g = loan.guarantors.filter(id=str(data.get("guarantor") or "")).exclude(status=Guarantor.Status.ACCEPTED).first()
    if not g:
        raise SaccoError("Only a guarantor who has not accepted can be removed")
    g.delete()
    return loan_json(loan, detail=True)


@transaction.atomic
def cancel(user, data):
    """CancelLoan {sacco, loan}: before it is approved."""
    sacco, member, loan = _own_loan(user, data, lock=True)
    if loan.status not in (S.PENDING_GUARANTORS, S.SUBMITTED):
        raise SaccoError("Only a loan that is not yet approved can be cancelled")
    loan.status = S.CANCELLED
    loan.save(update_fields=["status", "updated"])
    return loan_json(loan, detail=True)


def mine(user, data):
    """MyLoans {sacco}: my loans, what I can borrow, and loans I am asked to guarantee."""
    sacco, member = _member_ctx(user, data)
    loans = [settle(l) for l in Loan.objects.filter(sacco=sacco, member=member).select_related("product", "member__user")]
    asks = Guarantor.objects.filter(member=member, loan__sacco=sacco).select_related("loan__member__user", "loan__product").order_by("-created")
    return {
        "loans": [loan_json(l) for l in loans],
        "guarantees": [
            {**_guarantor_json(g), "loan": loan_json(g.loan)}
            for g in asks
            if g.status == Guarantor.Status.PENDING and g.loan.status == S.PENDING_GUARANTORS or g.status == Guarantor.Status.ACCEPTED and g.loan.status in OPEN
        ],
        "savings": str(savings(member)), "free_savings": str(free_savings(member)), "owing": str(owing(member)),
    }


def find_guarantor(user, data):
    """FindGuarantor {sacco, q}: a member by membership number or phone (whole value, no browsing)."""
    sacco, member = _member_ctx(user, data)
    q = str(data.get("q") or "").strip()
    if len(q) < 4:
        raise SaccoError("Enter a membership number or phone number")
    qs = Members.objects.filter(entity=sacco, isActive="true").exclude(pk=member.pk).select_related("user")
    found = list(qs.filter(membershipNumber__iexact=q.replace(" ", ""))[:1])
    if not found:
        found = list(qs.filter(Q(user__phone=q) | Q(phone=q))[:1])
    return [{"id": str(m.id), "name": m.display_name(), "membership_number": m.membershipNumber} for m in found]


@transaction.atomic
def respond(user, data):
    """RespondGuarantee {sacco, loan, accept, note?}: a guarantor accepts or declines."""
    sacco, member = _member_ctx(user, data)
    g = Guarantor.objects.select_for_update().filter(loan__sacco=sacco, loan_id=str(data.get("loan") or ""), member=member).select_related("loan").first()
    if not g:
        raise SaccoError("You were not asked to guarantee this loan")
    loan = Loan.objects.select_for_update().get(pk=g.loan_id)
    if loan.status != S.PENDING_GUARANTORS or g.status != Guarantor.Status.PENDING:
        raise SaccoError("This request has already been answered or the loan has moved on")
    accept = str(data.get("accept")).lower() in ("true", "1", "yes", "on")
    who, applicant = member.display_name(), loan.member.display_name()
    if accept:
        free = free_savings(member)
        if g.amount > free:
            raise SaccoError(f"Your free savings are KES {free:,.0f}: you can't guarantee KES {g.amount:,.0f}. Decline, or ask {applicant} to lower the amount.")
        g.status = Guarantor.Status.ACCEPTED
    else:
        g.status = Guarantor.Status.DECLINED
    g.note, g.responded_at = (str(data.get("note") or "").strip()[:300] or None), timezone.now()
    g.save()
    if not accept:
        _tell(sacco, [loan.member.user], f"{sacco.title}: {who} declined to guarantee your loan",
              [f"{who} declined to guarantee KES {g.amount:,.0f} of your loan." + (f" Reason: {g.note}" if g.note else ""), "Add another guarantor in the app."])
    covered = loan.guarantors.filter(status=Guarantor.Status.ACCEPTED).aggregate(s=Sum("amount"))["s"] or Decimal("0")
    if accept and covered >= loan.guarantee_needed:
        loan.status, loan.submitted_at = S.SUBMITTED, timezone.now()
        loan.save(update_fields=["status", "submitted_at", "updated"])
        _tell(sacco, [loan.member.user], f"{sacco.title}: your loan is fully guaranteed", ["Your guarantors have accepted. The loan is now with the officials for approval."])
        _tell_officials(loan, f"{sacco.title}: loan application", [f"{applicant} applied for a loan of KES {loan.amount:,.0f} over {loan.months} months, now fully guaranteed. Review it in the console."])
    return loan_json(loan, detail=True)


# ---------------------------------------------------------------- officials

def sacco_loans(user, data):
    """SaccoLoans {sacco, status?}: every loan, newest first; status may be a comma list."""
    sacco = _admin_ctx(user, data)
    qs = Loan.objects.filter(sacco=sacco).select_related("product", "member__user")
    wanted = [s.strip().upper() for s in str(data.get("status") or "").split(",") if s.strip()]
    if wanted:
        qs = qs.filter(status__in=wanted)
    return [loan_json(settle(l)) for l in qs[:300]]


def _sacco_loan(user, data, *, lock=False):
    sacco = _admin_ctx(user, data)
    qs = Loan.objects.select_for_update() if lock else Loan.objects
    loan = qs.filter(sacco=sacco, id=str(data.get("loan") or "")).first()
    if not loan:
        raise SaccoError("Loan not found")
    return sacco, loan


def _role(user, sacco):
    """The deciding official's role, kept on their decision (saccos/roles.py)."""
    from saccos.roles import role_of

    return role_of(user, sacco) or "SUPER_ADMIN"


@transaction.atomic
def decide(user, data):
    """DecideLoan {sacco, loan, decision: APPROVE | REJECT, note?}."""
    sacco, loan = _sacco_loan(user, data, lock=True)
    if loan.status != S.SUBMITTED:
        raise SaccoError("Only a loan waiting for approval can be decided")
    if loan.member.user_id == user.pk:
        raise SaccoError("You can't decide your own loan: another official must")
    decision = str(data.get("decision") or "").upper()
    if decision not in Approval.Decision.values:
        raise SaccoError("Approve or reject")
    note = str(data.get("note") or "").strip()[:300] or None
    if decision == "REJECT" and not note:
        raise SaccoError("Say why the loan is not approved")
    Approval.objects.update_or_create(loan=loan, official=user, defaults={"decision": decision, "note": note, "role": _role(user, sacco)})
    if decision == "REJECT":
        loan.status, loan.decided_at, loan.decision_note = S.REJECTED, timezone.now(), note
        loan.save()
        _tell(sacco, [loan.member.user], f"{sacco.title}: your loan was not approved", [f"Your loan of KES {loan.amount:,.0f} was not approved.", f"Reason: {note}"], sms=True)
        return loan_json(loan, detail=True)
    needed = loan.product.approvals_required or ensure_profile(sacco).approvals_required or 1
    if loan.approvals.filter(decision="APPROVE").count() >= needed:
        loan.status, loan.decided_at, loan.decision_note = S.APPROVED, timezone.now(), note
        loan.save()
        _tell(sacco, [loan.member.user], f"{sacco.title}: your loan is approved",
              [f"Your loan of KES {loan.amount:,.0f} is approved. The treasurer will send the money and you'll be told when it is paid out."], sms=True)
        _tell_officials(loan, f"{sacco.title}: loan approved, to pay out", [f"The loan of KES {loan.amount:,.0f} to {loan.member.display_name()} is approved. Send it and record the payout in the console."])
    return loan_json(loan, detail=True)


@transaction.atomic
def disburse(user, data):
    """DisburseLoan {sacco, loan, reference, paid_on?}: the treasurer sent the money."""
    sacco, loan = _sacco_loan(user, data, lock=True)
    if loan.status != S.APPROVED:
        raise SaccoError("Only an approved loan can be paid out")
    reference = str(data.get("reference") or "").strip()[:60]
    if not reference:
        raise SaccoError("Enter the M-Pesa, bank or cheque reference of the payout")
    paid_on = _date(data.get("paid_on"), "Payout date") if data.get("paid_on") else timezone.localdate()
    if paid_on > timezone.localdate():
        raise SaccoError("The payout date can't be in the future")
    loan.status, loan.disbursed_amount, loan.disbursed_reference = S.DISBURSED, loan.amount, reference
    loan.disbursed_at, loan.disbursed_by, loan.first_due_on = timezone.now(), user, add_months(paid_on, 1)
    loan.save()
    _tell(sacco, [loan.member.user], f"{sacco.title}: your loan has been paid out",
          [f"{sacco.title} sent you KES {loan.amount:,.0f} (reference {reference}).",
           *parties(sacco, party(loan.member.display_name())),
           f"Repay KES {loan.instalment:,.0f} a month for {loan.months} months; the first instalment is due on {loan.first_due_on:%d %b %Y}."], sms=True)
    return loan_json(loan, detail=True)


@transaction.atomic
def record_repayment(user, data):
    """RecordLoanRepayment {sacco, loan, amount, reference, paid_on?, note?}: paid outside the app
    (bank, paybill, employer check-off)."""
    sacco, loan = _sacco_loan(user, data, lock=True)
    if loan.status != S.DISBURSED:
        raise SaccoError("Only a loan being repaid can take repayments")
    amount = _money(data.get("amount"), "amount repaid", low=Decimal("1"))
    left = max(loan.total_payable - paid(loan), Decimal("0"))
    if amount > left:
        raise SaccoError(f"Only KES {left:,.0f} is left to repay on this loan")
    reference = str(data.get("reference") or "").strip()[:60]
    if not reference:
        raise SaccoError("Enter the reference of the payment (M-Pesa, bank slip or check-off schedule)")
    paid_on = _date(data.get("paid_on"), "Payment date") if data.get("paid_on") else timezone.localdate()
    note = str(data.get("note") or "").strip()
    purpose = f"Loan repayment {paid_on:%d %b %Y}" + (f": {note}" if note else "")
    SaccoContributions.objects.create(
        sacco=sacco, member=loan.member, kind=SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.LOAN_REPAYMENT,
        amount=amount, purpose=purpose[:140], status=SaccoContributions.Status.SUCCESS, method=SaccoContributions.Method.RECORDED,
        reference_number=reference, loan=loan, notified=True,
    )
    settle(loan)
    _tell(sacco, [loan.member.user], f"{sacco.title}: loan repayment received",
          [f"KES {amount:,.0f} was recorded against your loan (reference {reference}).",
           *parties(party(loan.member.display_name()), sacco), f"Left to repay: KES {max(left - amount, Decimal('0')):,.0f}."])
    return loan_json(loan, detail=True)


def detail(user, data):
    """LoanDetail {sacco, loan}: for the borrower, their guarantors and the officials."""
    sacco = _sacco(data.get("sacco"))
    loan = Loan.objects.filter(sacco=sacco, id=str(data.get("loan") or "")).select_related("product", "member__user").first()
    if not loan:
        raise SaccoError("Loan not found")
    me = membership(user, sacco)
    allowed = is_sacco_admin(user, sacco) or (me and (loan.member_id == me.pk or loan.guarantors.filter(member=me).exists()))
    if not allowed:
        raise SaccoError("Loan not found")
    return loan_json(settle(loan), detail=True, viewer=me)


# ---------------------------------------------------------------- JSON and messages

def _guarantor_json(g):
    return {
        "id": str(g.id), "member": str(g.member_id), "name": g.member.display_name(), "membership_number": g.member.membershipNumber,
        "amount": str(g.amount), "status": g.status, "status_label": g.get_status_display(), "note": g.note,
        "responded_at": g.responded_at.isoformat() if g.responded_at else None,
    }


def loan_json(loan, *, detail=False, viewer=None):
    st = state(loan)
    out = {
        "id": str(loan.id), "member": str(loan.member_id), "member_name": loan.member.display_name(),
        "membership_number": loan.member.membershipNumber, "product": str(loan.product_id), "product_title": loan.product.title,
        "loan_type": loan.loan_type, "amount": str(loan.amount), "months": loan.months, "interest_rate": str(loan.interest_rate),
        "instalment": str(loan.instalment), "total_payable": str(loan.total_payable), "purpose": loan.purpose,
        "status": loan.status, "status_label": loan.get_status_display(), "guarantee_needed": str(loan.guarantee_needed),
        "repay_by": loan.repay_by, "created": loan.created.isoformat(),
        "submitted_at": loan.submitted_at.isoformat() if loan.submitted_at else None,
        "decided_at": loan.decided_at.isoformat() if loan.decided_at else None, "decision_note": loan.decision_note,
        "disbursed_at": loan.disbursed_at.isoformat() if loan.disbursed_at else None, "disbursed_reference": loan.disbursed_reference,
        "first_due_on": loan.first_due_on.isoformat() if loan.first_due_on else None,
        "repaid_at": loan.repaid_at.isoformat() if loan.repaid_at else None,
        "paid": str(st["paid"]), "balance": str(st["balance"]), "arrears": str(st["arrears"]), "pay_now": str(st["pay_now"]),
        "next_due_on": st["next_due_on"].isoformat() if st["next_due_on"] else None,
        "guaranteed": str(loan.guarantors.filter(status=Guarantor.Status.ACCEPTED).aggregate(s=Sum("amount"))["s"] or Decimal("0")),
    }
    if detail:
        out.update({
            "employer": loan.employer, "gross_salary": str(loan.gross_salary) if loan.gross_salary is not None else None,
            "net_salary": str(loan.net_salary) if loan.net_salary is not None else None,
            "savings_at_application": str(loan.savings_at_application), "limit_at_application": str(loan.limit_at_application),
            "guarantors": [_guarantor_json(g) for g in loan.guarantors.select_related("member__user").order_by("created")],
            "approvals": [
                {"official": _name(a.official), "role": a.role, "decision": a.decision, "note": a.note, "created": a.created.isoformat()}
                for a in loan.approvals.select_related("official").order_by("created")
            ],
            "approvals_required": loan.product.approvals_required or ensure_profile(loan.sacco).approvals_required or 1,
            "schedule": [
                {k: (v.isoformat() if isinstance(v, date) else str(v) if isinstance(v, Decimal) else v) for k, v in r.items()}
                for r in schedule(loan.amount, loan.months, loan.interest_rate, loan.first_due_on)
            ],
            "repayments": [
                {"id": str(c.id), "amount": str(c.amount), "status": c.status, "method": c.method, "reference": c.reference_number or c.psp_reference,
                 "purpose": c.purpose, "created": c.created.isoformat()}
                for c in loan.repayments.order_by("-created")
            ],
        })
        if viewer is not None:
            out["is_mine"] = loan.member_id == viewer.pk
            g = loan.guarantors.filter(member=viewer).first()
            out["my_guarantee"] = _guarantor_json(g) if g else None
    return out


def _tell(sacco, users, subject, lines, *, sms=False):
    try:
        from core.notify import later, notify_users

        people = [u for u in users if u is not None]
        brand = brand_of(sacco)
        later(lambda: notify_users(people, subject, lines, sms=sms, brand=brand))
    except Exception:  # noqa: BLE001
        pass


def _tell_officials(loan, subject, lines):
    from saccos.community import _officials

    _tell(loan.sacco, _officials(loan.sacco), subject, lines)
