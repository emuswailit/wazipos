# saccos/billing.py
#
# Flexible payment of members' bills (Omaria, 2026-12-30): several bills in one phone prompt, small
# parts, extra money, and months ahead.
#
#   QuoteBills {sacco, items}           what each item covers, and how many prompts it takes
#   PayBills {sacco, phone, items}      sends the first prompt; `next_items` pays the rest, if any
#   SetPlanReminder {sacco, plan, every: OFF | DUE | WEEKLY | DAILY, amount?}
#
#   items: {plan, until: <period>}      everything unpaid on that plan up to that period, oldest first
#          {plan, amount, cycle?}       any amount: `cycle` first if given, then the oldest unpaid
#                                       period, then the next ones (paid ahead)
#          {bill, amount?} · {welfare_case, amount?} · {loan, amount?}
#          {plan (flexible) | narrative, amount, purpose?}   an impromptu payment
#
# HOW MONEY IS KEPT. One prompt = one or more SaccoContributions rows sharing its reference_number:
# one per bill and period, so every sum by plan, period or fund stays a plain sum. Periods that have
# not started carry only `period`; their PlanCycles row is not opened early (that would freeze the
# amount and the merry-go-round recipient).
#
# RULES. Oldest unpaid period first. Extra on savings stays in that period as more savings; extra on
# anything else pays the next periods. The same money arriving twice (two paid prompts) moves on to
# the next unpaid periods by itself (rebalance). A period completed at the price asked then stays
# paid when the price rises. One-off bills, welfare collections and loans can't be overpaid; if two
# prompts still do it, saccos/refunds.py gives the extra back.

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from saccos import bills
from saccos import community as sc
from saccos.models import (
    ContributionFrequency as F,
    ContributionKind,
    Members,
    PlanCycles,
    PlanEnrollments,
    PlanLineChanges,
    SaccoBillLines,
    SaccoBills,
    SaccoContributions,
    SaccoLoans,
    narrative_of,
)

C = SaccoContributions
ZERO = Decimal("0")
# How far ahead a member may pay: about a year (three months of daily periods).
AHEAD = {F.DAILY: 92, F.WEEKLY: 52, F.FORTNIGHTLY: 26, F.MONTHLY: 12, F.QUARTERLY: 4, F.HALF_YEARLY: 2, F.YEARLY: 1}
# The most M-Pesa and Airtel Money move in one payment.
PROMPT_MAX = Decimal("250000")
MAX_ITEMS = 40


def counted(qs):
    """Money that counts: paid, less refunds already on their way back."""
    return qs.filter(Q(status=C.Status.SUCCESS) | Q(method=C.Method.REFUND, status=C.Status.PENDING))


def last_period(plan):
    """The number of a plan's last period, or None when it has no end date."""
    if not plan.ends_on:
        return None
    n = 1
    if plan.ends_on > plan.cycle_start:
        n = sc.current_cycle_number(plan, plan.ends_on, clamp=False)
        while n > 1 and sc.due_date(plan, n) > plan.ends_on:
            n -= 1
    return n


def starts_on(plan, n):
    return sc.due_date(plan, n - 1) + timedelta(days=1)


# ---------------------------------------------------------------- what members owe on one cycle

class Line:
    """What one member owes and has paid for one period."""

    __slots__ = ("due", "paid", "settled", "changed")

    def __init__(self, amount, paid=ZERO, settled=False, changed=False):
        self.settled = bool(settled and paid > 0)
        self.due = min(amount, paid) if self.settled else amount
        self.paid, self.changed = paid, changed

    @property
    def owed(self):
        return max(self.due - self.paid, ZERO)


def lines(cycle, members):
    """{member id: Line} for one PlanCycles row (it may be an unsaved, future one)."""
    ids = [m.pk for m in members]
    rows = counted(C.objects.filter(member_id__in=ids, plan_id=cycle.plan_id, kind=C.Kind.SCHEDULED)).filter(
        Q(cycle__number=cycle.number) | Q(cycle__isnull=True, period=cycle.number))
    paid, settled = defaultdict(lambda: ZERO), set()
    for member_id, amount, settles in rows.values_list("member_id", "amount", "settles"):
        paid[member_id] += amount
        if settles:
            settled.add(member_id)
    changes = dict(PlanLineChanges.objects.filter(plan_id=cycle.plan_id, number=cycle.number, member_id__in=ids).values_list("member_id", "amount"))
    return {i: Line(changes.get(i, cycle.amount_per_member), paid[i], i in settled, i in changes) for i in ids}


def owed(member, cycle):
    return lines(cycle, [member])[member.pk].owed


# ---------------------------------------------------------------- one member on one plan, every period

class PlanAccount:
    def __init__(self, member, plan, enrollment=None):
        self.member, self.plan = member, plan
        self.savings = narrative_of(plan.kind) == ContributionKind.SAVINGS
        self.now = sc.current_cycle_number(plan)
        sc.open_cycles(plan, self.now)
        self.cycles = {c.number: c for c in PlanCycles.objects.filter(plan=plan)}
        self.enrollment = enrollment or PlanEnrollments.objects.filter(plan=plan, member=member).first()
        joined = self.enrollment.joined_on if self.enrollment else None
        self.first = min([n for n, c in self.cycles.items() if joined is None or c.due_on >= joined] + [self.now])
        end = last_period(plan)
        self.limit = self.now + AHEAD[plan.frequency]
        if end is not None:
            self.limit = max(min(self.limit, end), self.now)
        self._changes = dict(PlanLineChanges.objects.filter(plan=plan, member=member).values_list("number", "amount"))
        self._paid, self._settled = defaultdict(lambda: ZERO), set()
        rows = counted(C.objects.filter(member=member, plan=plan, kind=C.Kind.SCHEDULED))
        for number, period, amount, settles in rows.values_list("cycle__number", "period", "amount", "settles"):
            n = number or period
            if n:
                self._paid[n] += amount
                if settles:
                    self._settled.add(n)

    def asked(self, n):
        """What the period asks of this member, before any payment."""
        if n in self._changes:
            return self._changes[n]
        return self.cycles[n].amount_per_member if n in self.cycles else (self.plan.amount or ZERO)

    def line(self, n):
        return Line(self.asked(n), self._paid.get(n, ZERO), n in self._settled, n in self._changes)

    def due_on(self, n):
        return self.cycles[n].due_on if n in self.cycles else sc.due_date(self.plan, n)

    def paid_periods(self):
        return sorted(n for n, x in self._paid.items() if x > 0)

    def unpaid(self, upto=None):
        """(period, owed), oldest first."""
        for n in range(self.first, min(upto or self.limit, self.limit) + 1):
            left = self.line(n).owed
            if left > 0:
                yield n, left

    def paid_ahead(self):
        """Money already paid for periods that have not started."""
        return sum((x for n, x in self._paid.items() if n > self.now), ZERO)

    def paid_until(self):
        """The last period, from the current one on, with nothing owed before it (None: this one is owed)."""
        n = self.now - 1
        while n < self.limit and self.line(n + 1).owed <= 0:
            n += 1
        return n if n >= self.now else None

    def spread(self, amount, start=None):
        """[(period, amount, settles)] for any amount of money. Raises SaccoError if there is nowhere for it."""
        left, out = Decimal(amount), {}
        if self.savings:
            order = [(start, self.line(start).owed)] if start else list(self.unpaid(self.now))
        else:
            order = list(self.unpaid())
            if start:
                order = [(n, x) for n, x in order if n == start] + [(n, x) for n, x in order if n != start]
        for n, x in order:
            if left <= 0:
                break
            take = min(left, x)
            if take > 0:
                out[n] = (take, take == x)
                left -= take
        if left > 0:
            if not self.savings:
                room = sum((x for _n, x in self.unpaid()), ZERO)
                if room <= 0:
                    raise sc.SaccoError(f"{self.plan.title} is paid as far ahead as it can be")
                raise sc.SaccoError(f"The most you can pay on {self.plan.title} now is KES {room:,.0f}, "
                                    f"which covers it up to {self.due_on(self.limit):%d %b %Y}")
            n = start or self.now
            out[n] = (out.get(n, (ZERO, True))[0] + left, True)
        return [(n, x, done) for n, (x, done) in sorted(out.items())]


# ---------------------------------------------------------------- items -> shares

def _share(narrative, amount, title, *, kind=C.Kind.IMPROMPTU, purpose=None, **links):
    return {"narrative": narrative, "amount": amount, "title": title, "kind": kind, "purpose": purpose,
            "plan": None, "cycle": None, "period": None, "settles": False, "welfare_case": None, "loan": None, "bill_line": None, **links}


def _plan_shares(account, spread):
    plan = account.plan
    return [
        _share(narrative_of(plan.kind), amount, f"{plan.title}, due {account.due_on(n):%d %b %Y}", kind=C.Kind.SCHEDULED,
               plan=plan, period=n, cycle=account.cycles.get(n), settles=settles)
        for n, amount, settles in spread
    ]


def _number(value, label):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise sc.SaccoError(f"Pick the {label}")


def _capped(item, left, what):
    amount = sc._money(item.get("amount")) if item.get("amount") not in (None, "") else left
    if amount > left:
        raise sc.SaccoError(f"Only KES {left:,.0f} is left to pay on {what}")
    return amount


def _item(sacco, member, item):
    if not isinstance(item, dict):
        raise sc.SaccoError("Pick the bills to pay")
    if item.get("welfare_case"):
        from saccos import welfare

        case = welfare.open_case(sacco, item.get("welfare_case"))
        left = welfare.owed(case, member)
        if left <= 0:
            raise sc.SaccoError("You have already paid this welfare contribution")
        title = f"Welfare: {welfare.case_title(case)}"[:140]
        return [_share(ContributionKind.WELFARE, _capped(item, left, "this welfare contribution"), title, purpose=title, welfare_case=case)]
    if item.get("bill"):
        line = SaccoBillLines.objects.select_related("bill").filter(
            bill__sacco=sacco, member=member, bill_id=str(item.get("bill")), bill__status=SaccoBills.Status.OPEN).first()
        if not line:
            raise sc.SaccoError("This bill is closed or was not found")
        left = line_owed(line)
        if left <= 0:
            raise sc.SaccoError(f"{line.bill.title} is already paid")
        return [_share(line.bill.kind, _capped(item, left, line.bill.title), line.bill.title, purpose=line.bill.title[:140], bill_line=line)]
    if item.get("loan"):
        from saccos import loans  # a repayment: by default what is due now, at most the balance

        loan = SaccoLoans.objects.filter(sacco=sacco, member=member, id=str(item.get("loan"))).select_related("product").first()
        if not loan or loan.status != SaccoLoans.Status.DISBURSED:
            raise sc.SaccoError("This loan is not being repaid")
        st = loans.state(loan)
        if st["balance"] <= 0:
            raise sc.SaccoError("This loan is fully repaid")
        amount = sc._money(item.get("amount")) if item.get("amount") not in (None, "") else (st["pay_now"] or st["balance"])
        if amount > st["balance"]:
            raise sc.SaccoError(f"Only KES {st['balance']:,.0f} is left to repay on this loan")
        title = f"Loan repayment: {loan.product.title}"[:140]
        return [_share(ContributionKind.LOAN_REPAYMENT, amount, title, purpose=title, loan=loan)]

    plan = sc._plan(sacco, item.get("plan"), active_only=True) if item.get("plan") else None
    scheduled = plan is not None and plan.is_scheduled and plan.cycle_start and str(item.get("kind") or "SCHEDULED").upper() == C.Kind.SCHEDULED
    if scheduled:
        e = PlanEnrollments.objects.filter(plan=plan, member=member, status=PlanEnrollments.Status.ACTIVE).first()
        if not e:
            raise sc.SaccoError("Join the plan first")
        account = PlanAccount(member, plan, e)
        if item.get("until"):
            n = _number(item.get("until"), "period to pay up to")
            if n > account.limit:
                raise sc.SaccoError(f"{plan.title} can be paid up to {account.due_on(account.limit):%d %b %Y}")
            shares = [(k, x, True) for k, x in account.unpaid(n)]
            if not shares:
                raise sc.SaccoError(f"{plan.title} is already paid up to then")
            return _plan_shares(account, shares)
        start = _number(item.get("cycle"), "period") if item.get("cycle") else None
        if start is not None and not 1 <= start <= account.limit:
            raise sc.SaccoError(f"{plan.title} can be paid up to {account.due_on(account.limit):%d %b %Y}")
        if item.get("amount") in (None, ""):  # what that period (by default this one) still needs
            start = start or account.now
            left = account.line(start).owed
            if left <= 0:
                raise sc.SaccoError(f"Cycle {start} is already fully paid")
            return _plan_shares(account, [(start, left, True)])
        return _plan_shares(account, account.spread(sc._money(item.get("amount")), start))

    raw = str(item.get("narrative") or "").upper().replace(" ", "_")
    purpose = str(item.get("purpose") or "").strip()[:140] or None
    if plan:
        narrative = narrative_of(plan.kind)
    elif raw in ContributionKind.values:
        narrative = raw
    else:
        raise sc.SaccoError("Pick what the payment is for: Registration, Savings, Shares, Welfare, Loan repayment or Other")
    if narrative == ContributionKind.OTHER and not plan and not purpose:
        raise sc.SaccoError("Say what the 'Other' payment is for")
    return [_share(narrative, sc._money(item.get("amount")), plan.title if plan else (purpose or ContributionKind(narrative).label),
                   purpose=purpose, plan=plan)]


def _key(share):
    """The bill a share pays, for the one-prompt-at-a-time rule and to refuse the same item twice."""
    return tuple(getattr(share[k], "pk", None) for k in ("plan", "welfare_case", "loan", "bill_line"))


def shares_of(sacco, member, items):
    if not isinstance(items, (list, tuple)) or not items:
        raise sc.SaccoError("Pick at least one bill to pay")
    if len(items) > MAX_ITEMS:
        raise sc.SaccoError(f"Pay at most {MAX_ITEMS} bills at once")
    out, seen = [], set()
    for item in items:
        shares = _item(sacco, member, item)
        keys = {(*_key(s), s["narrative"], s["period"]) for s in shares}
        if keys & seen:
            raise sc.SaccoError("The same bill is in the list twice")
        seen |= keys
        out += shares
    return out


# ---------------------------------------------------------------- shares -> phone prompts

def prompts(sacco, shares):
    """The shares split into phone prompts, whole periods where they fit."""
    cap, out, total = PROMPT_MAX, [[]], ZERO
    for s in shares:
        if out[-1] and total + s["amount"] > cap:
            out.append([])
            total = ZERO
        while s["amount"] > cap:
            out[-1].append({**s, "amount": cap, "settles": False})
            out.append([])
            s = {**s, "amount": s["amount"] - cap}
        out[-1].append(s)
        total += s["amount"]
    return out


def _sum(shares):
    return sum((s["amount"] for s in shares), ZERO)


def _shares_json(shares):
    return [{"title": s["title"], "narrative": s["narrative"], "plan": str(s["plan"].pk) if s["plan"] else None,
             "period": s["period"], "amount": str(s["amount"])} for s in shares]


def _as_items(shares):
    """The same shares as items for a later PayBills."""
    out = []
    for s in shares:
        item = {"amount": str(s["amount"])}
        if s["welfare_case"]:
            item["welfare_case"] = str(s["welfare_case"].pk)
        elif s["bill_line"]:
            item["bill"] = str(s["bill_line"].bill_id)
        elif s["loan"]:
            item["loan"] = str(s["loan"].pk)
        else:
            item["kind"] = s["kind"]
            if s["plan"]:
                item["plan"] = str(s["plan"].pk)
            else:
                item["narrative"], item["purpose"] = s["narrative"], s["purpose"] or ""
            if s["period"]:
                item["cycle"] = s["period"]
        out.append(item)
    return out


def quote_bills(user, data):
    """QuoteBills {sacco, items}."""
    sacco, member = sc._member_ctx(user, data)
    shares = shares_of(sacco, member, data.get("items"))
    parts = []
    for group in prompts(sacco, shares):
        fee, total = bills.with_fee(sacco, _sum(group))
        parts.append({"amount": str(_sum(group)), "fee": str(fee), "total": str(total)})
    return {
        "amount": str(_sum(shares)), "fee": str(sum((Decimal(p["fee"]) for p in parts), ZERO)),
        "total": str(sum((Decimal(p["total"]) for p in parts), ZERO)), "shares": _shares_json(shares), "prompts": parts,
    }


def pay_bills(user, data):
    """PayBills {sacco, phone?, items}: one phone prompt for all of it. When it is more than one prompt
    can carry, the rest is `next_items`: send them with PayBills once this one is paid."""
    sacco, member = sc._member_ctx(user, data)
    sc.catch_up(member, sacco)
    first, *rest = prompts(sacco, shares_of(sacco, member, data.get("items")))
    c = sc._start_mobile(sacco, member, first, data.get("phone"))
    later = [s for group in rest for s in group]
    return {"contribution": sc.payment_json(c), "left": str(_sum(later)), "next_items": _as_items(later)}


# ---------------------------------------------------------------- after the money arrives

def after_paid(rows):
    """`rows` (one payment's) just became paid."""
    for member_id, plan in {(r.member_id, r.plan) for r in rows if r.plan_id and r.kind == C.Kind.SCHEDULED}:
        rebalance(member_id, plan)


@transaction.atomic
def rebalance(member_id, plan):
    """Money above what a period needs moves on to the oldest unpaid periods, then the next ones.
    Savings stay where they are: extra savings are still savings."""
    if not (plan.is_scheduled and plan.cycle_start):
        return
    member = Members.objects.select_for_update().get(pk=member_id)
    account = PlanAccount(member, plan)
    active = account.enrollment is not None and account.enrollment.status == PlanEnrollments.Status.ACTIVE
    if active and not account.savings and plan.is_active:
        for n in account.paid_periods():
            extra = account._paid[n] - account.asked(n)
            for target, room in list(account.unpaid()):
                if extra <= 0:
                    break
                if target == n:
                    continue
                part = min(extra, room)
                _move(member, plan, n, target, part, account.cycles.get(target))
                account._paid[n] -= part
                account._paid[target] += part
                extra -= part
    for n in account.paid_periods():  # paid in full now: a later price rise won't reopen it
        if n not in account._settled and account._paid[n] >= account.asked(n):
            row = _rows_of(member, plan, n).first()
            if row:
                C.objects.filter(pk=row.pk).update(settles=True)


def _rows_of(member, plan, n):
    return C.objects.filter(member=member, plan=plan, kind=C.Kind.SCHEDULED, status=C.Status.SUCCESS, amount__gt=0).filter(
        Q(cycle__number=n) | Q(cycle__isnull=True, period=n)).order_by("-created", "-pk")


def _move(member, plan, n, target, amount, cycle):
    for row in _rows_of(member, plan, n):
        if amount <= 0:
            return
        if row.amount <= amount:
            C.objects.filter(pk=row.pk).update(period=target, cycle=cycle, settles=False, updated=timezone.now())
            amount -= row.amount
            continue
        C.objects.filter(pk=row.pk).update(amount=row.amount - amount, updated=timezone.now())
        copy = C.objects.create(
            sacco_id=row.sacco_id, plan=plan, member=member, cycle=cycle, period=target, kind=row.kind, narrative=row.narrative, amount=amount,
            purpose=row.purpose, status=row.status, method=row.method, notified=True, phone=row.phone, psp_reference=row.psp_reference,
            reference_number=row.reference_number or (row.wallet_transaction.reference_number if row.wallet_transaction_id else None),
        )
        C.objects.filter(pk=copy.pk).update(created=row.created)
        return


# ---------------------------------------------------------------- one-off bills: what a line owes

def line_paid(line):
    return counted(C.objects.filter(bill_line=line)).aggregate(s=Sum("amount"))["s"] or ZERO


def line_owed(line):
    return max(line.amount - line_paid(line), ZERO) if line.bill.status == SaccoBills.Status.OPEN else ZERO


# ---------------------------------------------------------------- the member's plans, for paying ahead

def plan_summary(account, enrollment):
    """For MyBills: what is paid ahead and the periods that can be paid now."""
    plan, until = account.plan, account.paid_until()
    return {
        "plan": str(plan.pk), "title": plan.title, "kind": narrative_of(plan.kind), "frequency": plan.frequency,
        "frequency_label": plan.get_frequency_display(), "amount": str(plan.amount), "current": account.now,
        "ends_on": plan.ends_on.isoformat() if plan.ends_on else None,
        "paid_ahead": str(account.paid_ahead()),
        "paid_until": {"period": until, "due_on": account.due_on(until).isoformat()} if until else None,
        "periods": [{"period": n, "due_on": account.due_on(n).isoformat(), "owed": str(x)} for n, x in account.unpaid()],
        "reminder": reminder_of(enrollment), "reminder_amount": str(enrollment.reminder_amount) if enrollment.reminder_amount else None,
        "remind_now": _wants_reminder(enrollment, timezone.localdate()) and next(account.unpaid(account.now), None) is not None,
    }


# ---------------------------------------------------------------- reminders

def reminder_of(e):
    return e.reminder or ("DUE" if e.auto_request else "OFF")


def set_reminder(user, data):
    """SetPlanReminder: DUE = a text on the due date; WEEKLY / DAILY = in the app until the period is
    paid, plus the text on the due date. `amount`: the part to be reminded of (e.g. 100 a day)."""
    sacco, member = sc._member_ctx(user, data)
    plan = sc._plan(sacco, data.get("plan"))
    every = str(data.get("every") or "").upper()
    if every not in ("OFF", "DUE", "WEEKLY", "DAILY"):
        raise sc.SaccoError("Pick how often: off, on the due date, every week or every day")
    amount = sc._money(data.get("amount")) if data.get("amount") not in (None, "") else None
    sc.set_auto_request(user, {**data, "on": every != "OFF"})
    e = PlanEnrollments.objects.get(plan=plan, member=member)
    e.reminder = every if every in ("WEEKLY", "DAILY") else ""
    e.reminder_amount = amount if e.reminder else None
    e.reminded_on = None
    e.save(update_fields=["reminder", "reminder_amount", "reminded_on", "updated"])
    return sc._enrollment_json(e)


def _wants_reminder(e, today):
    """In the app: every day for daily; for weekly, on the weekday the plan falls due."""
    if e.reminder == "WEEKLY":
        return today.weekday() == (e.plan.cycle_start or today).weekday()
    return e.reminder == "DAILY"


def send_reminders(today=None):
    """Daily (saccos.tasks): app notifications, never SMS or email, for members who asked for them."""
    from core.notify import money, notify_users
    from saccos.whitelabel import brand_of

    today, sent = today or timezone.localdate(), 0
    rows = PlanEnrollments.objects.exclude(reminder="").exclude(reminded_on=today).filter(
        status=PlanEnrollments.Status.ACTIVE, member__isActive="true", plan__is_active=True).select_related("plan__sacco", "member__user")
    for e in rows:
        plan = e.plan
        if not (plan.is_scheduled and plan.cycle_start and e.member.user_id and _wants_reminder(e, today)):
            continue
        account = PlanAccount(e.member, plan, e)
        first = next(account.unpaid(account.now), None)
        if first is None or not PlanEnrollments.objects.filter(pk=e.pk).exclude(reminded_on=today).update(reminded_on=today):
            continue
        n, left = first
        part = min(e.reminder_amount or left, left)
        notify_users([e.member.user], f"{plan.sacco.title}: {plan.title}",
                     [f"Pay {money(part)} towards {plan.title}. {money(left)} is left for the one due {account.due_on(n):%d %b %Y}."],
                     email=False, sms=False, push=True, data={"type": "sacco_reminder", "plan": str(plan.pk)}, brand=brand_of(plan.sacco))
        sent += 1
    return sent
