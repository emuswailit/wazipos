# saccos/scoring.py
#
# The system's review of a loan application (Omaria, 2026-12-31). It never rejects anyone: every
# application goes to the loans committee with its points, its checks and the reasons in plain words.
#
#   ELIGIBLE = every check passes AND the points reach the pass mark (60 of 100 unless the SACCO changed it).
#
#   Points (each SACCO may change them: SaveLoanRules; they always add up to 100)
#     SAVINGS     25  savings and shares against the loan: full points at half the loan
#     REGULAR     20  months with a contribution, of the last 12 (or since they joined)
#     REPAYMENT   20  instalments of their loans paid on time; half when there are none yet
#     INCOME      15  all monthly loan instalments against income: full to 20% of it, none from 60%
#     GUARANTORS  10  cover given, guarantors' free savings and their own repayment; full if none is needed
#     TENURE      10  time as a member: full points at 24 months
#   Checks: the amount is within the member's limit; guarantors cover the rest; no loan in arrears;
#   a salary loan leaves a third of gross pay.
#
# Never used: age, gender, religion, home area. The weights are a starting point, not yet tested on
# real sacco data. Members.internalCreditScore (250-900) keeps the latest result as 250 + 6.5 x points.
#
#   LoanRules {sacco} · SaveLoanRules {sacco, weights?, pass_mark?, keep_back?}

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Sum
from django.utils import timezone

from saccos.community import SaccoError, _admin_ctx, _money
from saccos.models import ContributionKind, Members, SaccoContributions, SaccoLoanGuarantors, SaccoLoanRules, SaccoLoans

ZERO, ONE, HALF = Decimal("0"), Decimal("1"), Decimal("0.5")
WEIGHTS = {"SAVINGS": 25, "REGULAR": 20, "REPAYMENT": 20, "INCOME": 15, "GUARANTORS": 10, "TENURE": 10}
LABELS = {
    "SAVINGS": "Savings and shares", "REGULAR": "Regular contributions", "REPAYMENT": "Past loan repayment",
    "INCOME": "Instalment against income", "GUARANTORS": "Guarantors", "TENURE": "Time as a member",
}
PASS_MARK = 60
GRACE = timedelta(days=7)  # an instalment recorded a few days late still counts as on time
PAID = SaccoContributions.Status.SUCCESS


# ---------------------------------------------------------------- the SACCO's rules

def rules_of(sacco):
    row = SaccoLoanRules.objects.filter(sacco=sacco).first()
    weights = {k: int((row.weights or {}).get(k, WEIGHTS[k])) for k in WEIGHTS} if row else dict(WEIGHTS)
    return {"weights": weights, "pass_mark": row.pass_mark if row else PASS_MARK, "keep_back": row.keep_back if row else ZERO}


def rules_json(sacco):
    r = rules_of(sacco)
    return {
        "factors": [{"key": k, "label": LABELS[k], "points": r["weights"][k], "standard": WEIGHTS[k]} for k in WEIGHTS],
        "pass_mark": r["pass_mark"], "standard_pass_mark": PASS_MARK, "keep_back": str(r["keep_back"]),
    }


def loan_rules(user, data):
    """LoanRules {sacco}: officials."""
    from saccos.roles import can

    sacco = _admin_ctx(user, data)
    return {**rules_json(sacco), "can_change": can(user, sacco, "settings.manage")}


def save_rules(user, data):
    """SaveLoanRules {sacco, weights?: {factor: points}, pass_mark?, keep_back?}: for applications scored from now on."""
    sacco = _admin_ctx(user, data)
    row, _ = SaccoLoanRules.objects.get_or_create(sacco=sacco)
    if data.get("weights") is not None:
        raw = data.get("weights")
        try:
            weights = {k: int(raw[k]) for k in WEIGHTS}
        except (KeyError, TypeError, ValueError):
            raise SaccoError("Give points for every factor")
        if set(raw) - set(WEIGHTS) or min(weights.values()) < 0 or sum(weights.values()) != 100:
            raise SaccoError("The points must add up to 100")
        row.weights = weights
    if data.get("pass_mark") not in (None, ""):
        try:
            mark = int(data.get("pass_mark"))
        except (TypeError, ValueError):
            raise SaccoError("The pass mark must be a number")
        if not 1 <= mark <= 100:
            raise SaccoError("The pass mark is between 1 and 100")
        row.pass_mark = mark
    if data.get("keep_back") not in (None, ""):
        row.keep_back = _money(data.get("keep_back"), "amount to keep back", low=ZERO)
    row.updated_by = user
    row.save()
    return {**rules_json(sacco), "can_change": True}


# ---------------------------------------------------------------- the factors: (share of the points 0..1, why)

def _unit(value):
    return min(max(Decimal(value), ZERO), ONE)


def _kes(v):
    return f"KES {v:,.0f}"


def _paid_total(member, *kinds):
    return SaccoContributions.objects.filter(member=member, narrative__in=kinds, status=PAID).aggregate(s=Sum("amount"))["s"] or ZERO


def _savings(member, amount):
    held = _paid_total(member, ContributionKind.SAVINGS, ContributionKind.SHARES)
    return _unit(held / amount * 2), f"Savings and shares of {_kes(held)} against a loan of {_kes(amount)}"


def member_since(member):
    at = member.registered_at or getattr(member, "created", None)
    return timezone.localtime(at).date() if at else timezone.localdate()


def _months_between(a, b):
    return max((b.year - a.year) * 12 + b.month - a.month - (b.day < a.day), 0)


def _regular(member, today):
    window = min(max(_months_between(member_since(member), today), 1), 12)
    first = (today.year * 12 + today.month - 1) - 11
    months = set()
    rows = SaccoContributions.objects.filter(member=member, status=PAID, amount__gt=0, created__date__gte=today - timedelta(days=370)).exclude(
        narrative__in=(ContributionKind.LOAN_REPAYMENT, ContributionKind.REGISTRATION))
    for at in rows.values_list("created", flat=True):
        d = timezone.localtime(at).date()
        n = d.year * 12 + d.month - 1
        if n >= first:
            months.add(n)
    n = min(len(months), window)
    return _unit(Decimal(n) / window), f"Contributed in {n} of the last {window} month{'' if window == 1 else 's'}"


def repayment_record(member, today=None, exclude=None):
    """(share of instalments paid on time, instalments that have fallen due), over all their loans."""
    from saccos import loans

    today = today or timezone.localdate()
    due = on_time = 0
    qs = SaccoLoans.objects.filter(member=member, status__in=(SaccoLoans.Status.DISBURSED, SaccoLoans.Status.REPAID), first_due_on__isnull=False)
    for loan in qs.exclude(pk=getattr(exclude, "pk", None)):
        end = timezone.localtime(loan.repaid_at).date() if loan.repaid_at else today
        paid = sorted(
            (date.min if ref == "BROUGHT-FORWARD" else timezone.localtime(at).date(), amount)
            for at, amount, ref in loan.repayments.filter(status=PAID).values_list("created", "amount", "reference_number"))
        asked = ZERO
        for row in loans.schedule(loan.amount, loan.months, loan.interest_rate, loan.first_due_on):
            asked += row["payment"]
            if row["due_on"] > end or row["due_on"] + GRACE > today:
                break
            due += 1
            on_time += sum((a for d, a in paid if d <= row["due_on"] + GRACE), ZERO) >= asked
        if not due and loan.status == SaccoLoans.Status.REPAID:
            due, on_time = due + 1, on_time + 1  # repaid before anything fell due
    return (Decimal(on_time) / due if due else None), due


def _repayment(member, today, loan):
    share, due = repayment_record(member, today, exclude=loan)
    if share is None:
        return HALF, "No loan repaid here yet, so half the points"
    return share, f"{int((share * 100).quantize(ONE, ROUND_HALF_UP))}% of {due} past instalment{'' if due == 1 else 's'} paid on time"


def _income(member, instalment, income, loan):
    others = sum((x.instalment for x in SaccoLoans.objects.filter(member=member, status=SaccoLoans.Status.DISBURSED).exclude(pk=getattr(loan, "pk", None))), ZERO)
    if not income:
        return ZERO, "No income given"
    part = (instalment + others) / income
    return _unit((Decimal("0.6") - part) / Decimal("0.4")), (
        f"Loan instalments here would take {int((part * 100).quantize(ONE, ROUND_HALF_UP))}% of the income stated ({_kes(income)} a month)")


def _guarantors(loan, needed, guarantors, today):
    from saccos import loans

    if needed <= 0:
        return ONE, "Their own savings cover the loan: no guarantor needed"
    if not guarantors:
        return ZERO, f"Nobody guarantees the {_kes(needed)} above their own savings"
    pledged = sum((g.amount for g in guarantors), ZERO)
    quality = ZERO
    for g in guarantors:
        free = _unit(loans.free_savings(g.member, loan) / g.amount) if g.amount else ZERO
        record, _due = repayment_record(g.member, today)
        quality += (free + (HALF if record is None else record)) / 2
    return _unit(_unit(pledged / needed) * quality / len(guarantors)), (
        f"{len(guarantors)} guarantor{'' if len(guarantors) == 1 else 's'} for {_kes(pledged)} of the {_kes(needed)} needed")


def _tenure(member, today):
    n = _months_between(member_since(member), today)
    return _unit(Decimal(n) / 24), f"A member for {n} month{'' if n == 1 else 's'}"


# ---------------------------------------------------------------- the checks

def arrears_of(member, exclude=None):
    from saccos import loans

    rows = SaccoLoans.objects.filter(member=member, status=SaccoLoans.Status.DISBURSED).exclude(pk=getattr(exclude, "pk", None))
    return sum((loans.state(x)["arrears"] for x in rows), ZERO)


def checks_for(member, product, amount, instalment, needed, covered, gross=None, net=None, loan=None):
    """[{key, label, ok, detail}]: what the committee sees. None of them stops an application."""
    from saccos import loans

    out = []

    def add(key, label, ok, detail):
        out.append({"key": key, "label": label, "ok": bool(ok), "detail": detail})

    lim = loans.limit_for(member, product, exclude_loan=loan)
    rule = f"{product.savings_multiplier.normalize():f} times savings, less what they owe" if product.savings_multiplier else "the most this loan type gives"
    add("LIMIT", "Within the borrowing limit", lim is None or amount <= lim,
        "This loan type has no savings limit" if lim is None else f"The limit is {_kes(lim)} ({rule}); the loan is {_kes(amount)}")
    add("GUARANTORS", "Fully covered", covered >= needed,
        "Their own free savings cover it" if needed <= 0 else f"Guarantors accepted {_kes(covered)} of the {_kes(needed)} needed")
    late = arrears_of(member, exclude=loan)
    add("ARREARS", "No loan in arrears", late <= 0, f"{_kes(late)} is overdue on another loan" if late > 0 else "Nothing is overdue")
    if product.loan_type == product.LoanType.FOSA:
        left = (net or ZERO) - instalment
        add("SALARY", "A third of gross pay remains", bool(gross and net) and left >= gross / 3,
            f"{_kes(left)} would remain; a third of gross pay is {_kes(gross / 3)}" if gross and net else "Gross and net pay were not given")
    return out


# ---------------------------------------------------------------- the review

def review(loan, today=None):
    """{score, eligible, pass_mark, factors, checks, reasons} for a saved loan, as things stand now."""
    today = today or timezone.localdate()
    rules = rules_of(loan.sacco)
    accepted = list(loan.guarantors.filter(status=SaccoLoanGuarantors.Status.ACCEPTED).select_related("member"))
    covered = sum((g.amount for g in accepted), ZERO)
    parts = {
        "SAVINGS": _savings(loan.member, loan.amount), "REGULAR": _regular(loan.member, today), "REPAYMENT": _repayment(loan.member, today, loan),
        "INCOME": _income(loan.member, loan.instalment, loan.monthly_income or loan.net_salary, loan),
        "GUARANTORS": _guarantors(loan, loan.guarantee_needed, accepted, today), "TENURE": _tenure(loan.member, today),
    }
    factors, total = [], ZERO
    for key, (share, why) in parts.items():
        points = share * rules["weights"][key]
        total += points
        factors.append({"key": key, "label": LABELS[key], "points": float(points.quantize(Decimal("0.1"), ROUND_HALF_UP)), "out_of": rules["weights"][key], "why": why})
    score = int(total.quantize(ONE, ROUND_HALF_UP))
    checks = checks_for(loan.member, loan.product, loan.amount, loan.instalment, loan.guarantee_needed, covered, loan.gross_salary, loan.net_salary, loan)
    reasons = [c["detail"] for c in checks if not c["ok"]]
    if score < rules["pass_mark"]:
        reasons.append(f"Scored {score}; the pass mark is {rules['pass_mark']}")
    return {"score": score, "eligible": not reasons, "pass_mark": rules["pass_mark"], "factors": factors, "checks": checks, "reasons": reasons}


def apply_review(loan):
    """Score the loan and keep the result on it and on the member. The caller holds the loan's row."""
    r = review(loan)
    loan.score, loan.eligible, loan.scored_at = r["score"], r["eligible"], timezone.now()
    loan.review = {k: r[k] for k in ("pass_mark", "factors", "checks", "reasons")}
    loan.save(update_fields=["score", "eligible", "review", "scored_at", "updated"])
    Members.objects.filter(pk=loan.member_id).update(internalCreditScore=250 + int((Decimal("6.5") * r["score"]).quantize(ONE, ROUND_HALF_UP)))
    return loan
