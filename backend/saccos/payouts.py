# saccos/payouts.py
#
# A SACCO's money in its own wallet (saccos/whitelabel.own_wallet; NIF SACCO, 2026-12-30): members pay exactly the bill,
# the SACCO is credited exactly the bill, and it is paid out to the SACCO's own bank account.
#
#   1. the treasurer asks (RequestSaccoPayout), naming the fund the money comes from;
#   2. the chairperson AND the secretary each authorise it (ApproveSaccoPayout), in any order. Neither
#      can stand in for the other, and an empty office blocks the payout rather than being skipped;
#   3. only then can an OTP be asked for: JamboPay sends it to the wallet's phone, and the treasurer,
#      who holds the wallet, releases the payout with it.
#
# The three people come from the SACCO's officials (SaccoOfficers, current terms), so an election
# changes them at once; payments/utils/entity_wallets.py runs the payout itself and applies the
# same rules whichever screen or API the request comes from. A payout can't be edited: to change the
# amount, fund or account, cancel it and ask again, which needs both authorisations again.
#
# ONE WALLET, A BALANCE PER FUND (Savings, Shares, Welfare...: each payment's narrative). A fund can
# pay out what came into it, less its payouts, less what is held: money paid ahead for periods that
# have not started, and money owed back to members (saccos/refunds.py). Savings paid ahead are not held.
# Loans to members (saccos/loan_payouts.py) take from Loan repayments first, then Savings.
# WaziPOS adds no fee (saccos/bills.py). If JamboPay's own charges leave less in the wallet than members
# paid, only what is really there can be paid out.

from collections import defaultdict
from decimal import Decimal

from django.db.models import F, Q, Sum
from django.db.models.functions import Coalesce

from saccos.models import ContributionKind, ContributionPlans, SaccoContributions, SaccoMembershipApplications, SaccoOfficers

R = SaccoOfficers.Role
AUTHORIZERS = (R.CHAIR, R.SECRETARY)  # each of these offices authorises every payout (Omaria, 2026-12-30)
BANK_TYPES = ("BANK", "PAYBILL")  # a bank account, or the bank's paybill with the account number
ZERO = Decimal("0")


def officer_ids(sacco, role):
    """User ids of whoever holds this office today (one, for these offices)."""
    out = set()
    for o in SaccoOfficers.objects.current().filter(sacco=sacco):
        t = o.current_tenure()
        if (t.role if t else o.role) == role:
            out.add(o.user_id)
    return out


def treasurer_ids(sacco):
    return officer_ids(sacco, R.TREASURER)


def authorizer_ids(sacco, payout=None):
    if payout is not None:
        return set().union(*(ids for _label, ids in authorizers(payout)))
    return set().union(*(officer_ids(sacco, role) for role in AUTHORIZERS))


def loan_of(p):
    """The loan payout `p` pays, or None. Set on it while it is being made (entity_wallets.request_payout)."""
    loan = getattr(p, "_sacco_loan", None)
    if loan is None and not p._state.adding:
        link = getattr(p, "sacco_loan_payout", None)
        loan = link.loan if link else None
    return loan


def authorizers(p):
    """[(who, user ids)] whose authorisation payout `p` needs, all of them. Whoever asked for it or holds the wallet never
    counts, and nobody authorises a loan to themselves: the vice chairperson stands in."""
    loan = loan_of(p)
    borrower = loan.member.user_id if loan else None
    barred = {p.requested_by_id, p.wallet.holder_id, borrower}
    out = []
    for role in AUTHORIZERS:
        ids, label = officer_ids(p.entity, role), role.label.lower()
        if borrower in ids:
            ids, label = officer_ids(p.entity, R.VICE_CHAIR), f"vice chairperson, for the {label}"
        out.append((label, ids - barred))
    return out


def still_to_authorize(p, consented):
    """(waiting, user ids): the offices that have not authorised payout `p`."""
    waiting, missing = False, set()
    for _label, ids in authorizers(p):
        if not ids & consented:
            waiting = True
            missing |= ids
    return waiting, missing


def gate_problem(wallet):
    """Why no payout can leave this SACCO's wallet now, or None. Checked at every step."""
    sacco = wallet.entity
    treasurer = treasurer_ids(sacco)
    if not treasurer:
        return f"{sacco.title} has no treasurer in office. Appoint one first."
    for role in AUTHORIZERS:
        if not officer_ids(sacco, role):
            return f"{sacco.title} has no {role.label.lower()} in office. Appoint one first: they authorise payouts."
    if wallet.holder_id not in treasurer:
        if wallet.entity_number:
            return "The new treasurer must take over the wallet first, with the code sent to the SACCO's number."
        return "The treasurer in office must hold the wallet. Its number must be the SACCO's own to be handed over."
    return None


# ---------------------------------------------------------------- how much is the SACCO's

def _credited(wallet):
    """(contributions, joining fees) paid into this very wallet, by phone or from a member's own wallet."""
    from payments.models import WalletCollections
    from saccos.refunds import FROM_WALLET

    refs = WalletCollections.objects.filter(account_number=wallet.account_number).values("reference")
    return (
        SaccoContributions.objects.filter(sacco=wallet.entity, status=SaccoContributions.Status.SUCCESS).filter(
            Q(method=SaccoContributions.Method.MOBILE, reference_number__in=refs)
            | FROM_WALLET & Q(wallet_transaction__destination_number=wallet.account_number)),
        SaccoMembershipApplications.objects.filter(
            sacco=wallet.entity, fee_status=SaccoMembershipApplications.FeeStatus.PAID, fee_reference__in=refs),
    )


def _paid_ahead(sacco):
    """{fund: money paid ahead for periods that have not started}, savings apart. Members who left are
    in refunds.due, not here."""
    from saccos import billing
    from saccos import community as sc
    from saccos.models import PlanEnrollments
    from saccos.refunds import IN_THE_WALLET

    out = defaultdict(lambda: ZERO)
    rows = billing.counted(SaccoContributions.objects.filter(
        IN_THE_WALLET, sacco=sacco, kind=SaccoContributions.Kind.SCHEDULED, member__isActive="true",
    )).annotate(n=Coalesce(F("cycle__number"), F("period")))
    for plan in ContributionPlans.objects.filter(sacco=sacco, is_active=True).exclude(cycle_start=None):
        if not plan.is_scheduled:
            continue
        here = PlanEnrollments.objects.filter(plan=plan, status=PlanEnrollments.Status.ACTIVE).values("member_id")
        ahead = rows.filter(plan=plan, n__gt=sc.current_cycle_number(plan), member_id__in=here).exclude(narrative=ContributionKind.SAVINGS)
        for fund, s in ahead.values_list("narrative").annotate(s=Sum("amount")).order_by():
            out[fund] += s
    return out


def funds(wallet):
    """{fund: {collected, paid_out, in_progress, held_ahead, held_refunds, available}} from our records."""
    from payments.models import EntityWalletPayouts as P
    from saccos import refunds
    from saccos.loan_payouts import FUND as LOANS, split_lent

    paid, joined = _credited(wallet)
    out = defaultdict(lambda: {k: ZERO for k in ("collected", "paid_out", "in_progress", "held_ahead", "held_refunds")})
    for fund, s in paid.values_list("narrative").annotate(s=Sum("amount")).order_by():
        out[fund]["collected"] += s
    fees = joined.aggregate(s=Sum("fee_amount"))["s"] or ZERO
    if fees:
        out[ContributionKind.REGISTRATION]["collected"] += fees
    gone = P.objects.filter(wallet=wallet).exclude(status__in=(P.Status.FAILED, P.Status.REJECTED, P.Status.CANCELLED))
    # Everything not finished counts as gone, OTP_SENT included.
    for fund, status, s in gone.exclude(fund=LOANS).values_list("fund", "status").annotate(s=Sum("amount")).order_by():
        out[fund]["paid_out" if status == P.Status.SUCCESS else "in_progress"] += s
    lent = split_lent(wallet)
    for pk, status, amount in gone.filter(fund=LOANS).values_list("pk", "status", "amount"):
        repayments, saved = lent.get(pk, (ZERO, amount))
        key = "paid_out" if status == P.Status.SUCCESS else "in_progress"
        out[ContributionKind.LOAN_REPAYMENT][key] += repayments
        out[ContributionKind.SAVINGS][key] += saved
    for fund, s in _paid_ahead(wallet.entity).items():
        out[fund]["held_ahead"] += s
    for d in refunds.due(wallet.entity):
        out[d["fund"]]["held_refunds"] += d["amount"]
    for row in out.values():
        row["available"] = max(row["collected"] - row["paid_out"] - row["in_progress"] - row["held_ahead"] - row["held_refunds"], ZERO)
    return out


def position(wallet, by_fund=None):
    """The whole wallet. Payouts from before funds existed carry none ("") and lower only this."""
    rows = by_fund if by_fund is not None else funds(wallet)
    paid, joined = _credited(wallet)

    def total(key):
        return sum((r[key] for r in rows.values()), ZERO)

    out = {k: total(k) for k in ("collected", "paid_out", "in_progress")}
    out["held"] = total("held_ahead") + total("held_refunds")
    out["fees"] = (paid.aggregate(s=Sum("fee"))["s"] or ZERO) + (joined.aggregate(s=Sum("fee_charge"))["s"] or ZERO)
    out["available"] = max(out["collected"] - out["paid_out"] - out["in_progress"] - out["held"], ZERO)
    return out


def check_request(wallet, user, amount, payout_account, fund=None, refund=False, loan=None):
    """The fund this payout comes from, or EntityWalletError when it may not be asked for. Called by
    entity_wallets.request_payout with the wallet row locked. refund: to a member (saccos/refunds.py).
    loan: a loan the committee approved (saccos/loan_payouts.py)."""
    from payments.utils.entity_wallets import EntityWalletError

    sacco = wallet.entity
    problem = gate_problem(wallet)
    if problem:
        raise EntityWalletError(problem)
    if user.pk not in treasurer_ids(sacco):
        raise EntityWalletError("Only the treasurer can ask for a payout")
    if amount != amount.to_integral_value():
        raise EntityWalletError("Enter whole shillings")
    if loan is not None:
        from saccos.loan_payouts import check_lendable

        return check_lendable(wallet, amount)
    rows = funds(wallet)
    whole = position(wallet, rows)
    fund = str(fund or "").upper()
    if refund:
        # Money held for exactly this: it need only still be in the wallet.
        left = whole["collected"] - whole["paid_out"] - whole["in_progress"]
        if amount > left:
            raise EntityWalletError(f"Only KES {max(left, ZERO):,.0f} of members' money is left in the wallet")
        return fund
    if payout_account is None or str(payout_account.account_type or "").upper() not in BANK_TYPES:
        raise EntityWalletError("Payouts go only to the SACCO's saved bank account")
    if not fund:
        some = [f for f, r in rows.items() if f and r["available"] > 0]
        if len(some) > 1:
            raise EntityWalletError("Say which fund the money comes from")
        fund = some[0] if some else ContributionKind.OTHER
    if fund not in ContributionKind.values:
        raise EntityWalletError("Pick the fund the money comes from")
    label = ContributionKind(fund).label
    only = set(sacco.sacco_payout_routes.filter(payout_account=payout_account).values_list("narrative", flat=True))
    if only and fund not in only:
        raise EntityWalletError(f"That account receives only {', '.join(str(ContributionKind(n).label) for n in sorted(only))}: it can't take {label} money")
    available = min(rows[fund]["available"] if fund in rows else ZERO, whole["available"])
    if amount > available:
        raise EntityWalletError(f"KES {available:,.0f} of {label} is available to pay out")
    return fund


# ---------------------------------------------------------------- the officials' screens (saccos/community_views.py)

def _ctx(user, data):
    from payments.utils.entity_wallets import collection_wallet
    from saccos.community import _admin_ctx

    sacco = _admin_ctx(user, data)
    return sacco, collection_wallet(sacco)


def _run(fn, user, data, **extra):
    """An entity_wallets payout step for the SACCO named in data (not the user's signed-in business)."""
    from payments.utils.entity_wallets import EntityWalletError
    from saccos import loan_payouts, refunds
    from saccos.community import SaccoError

    sacco, wallet = _ctx(user, data)
    if wallet is None:
        raise SaccoError(f"{sacco.title}'s collection wallet is not open yet")
    try:
        p = fn(data, user, entity=sacco, **extra)
        refunds.follow(sacco)  # a payout that ended may have been a refund, or a loan
        loan_payouts.follow(sacco)
        return _json(p, user)
    except EntityWalletError as e:
        raise SaccoError(str(e), getattr(e, "errors", None))


def _json(p, user):
    """A payout for the officials' screens; `loan` when it pays one."""
    from payments.utils.entity_wallets import payout_json

    loan = loan_of(p)
    return {**payout_json(p), "steps": steps(p), "can": _can(p, user),
            "loan": {"id": str(loan.pk), "member_name": loan.member.display_name(), "product_title": loan.product.title} if loan else None}


def _bank_accounts(sacco):
    from payments.models import PayoutAccounts
    from saccos.community import payout_destination

    routes = {}
    for r in sacco.sacco_payout_routes.all():
        routes.setdefault(r.payout_account_id, []).append(r.narrative)
    return [
        {"id": str(a.id), "name": a.account_name, "destination": payout_destination(a), "for": routes.get(a.pk, [])}
        for a in PayoutAccounts.objects.filter(entity=sacco, is_active="true", account_type__in=BANK_TYPES).select_related("account_entity")
    ]


def steps(p):
    """Who acts on a payout, in order, and who has: for the officials' screen."""
    from authentication.models import Users
    from payments.utils import entity_wallets as ew

    def name(u):
        return ew._person(u)["name"] if u else None

    def row(what, person, at):
        return {"step": what, "person": name(person), "at": at.isoformat() if at else None, "done": at is not None}

    consents = {c.user_id: c for c in p.consents.select_related("user") if c.role == "CHECKER"}
    out = [row("Asked by the treasurer", p.requested_by, p.created)]
    for label, ids in authorizers(p):
        given = next((consents[i] for i in ids if i in consents), None)
        person = given.user if given else Users.objects.filter(pk__in=ids).first()
        out.append(row(f"Authorised by the {label}", person, given.created if given else None))
    out.append(row("Released by the treasurer with the OTP", p.authorized_by or p.wallet.holder, p.authorized_at))
    return out


def wallet(user, data):
    """SaccoWallet {sacco}: for every official. The balance, each fund, who acts on payouts, and the payouts."""
    from authentication.models import Users
    from payments.models import EntityWalletPayouts
    from payments.utils import entity_wallets as ew
    from payments.utils.user_wallets import account_balance
    from saccos import loan_payouts, refunds, wallet_handover
    from saccos.community import _admin_ctx

    sacco = _admin_ctx(user, data)
    w = ew.collection_wallet(sacco)

    def people(ids):
        return [{"id": str(u.pk), "name": ew._person(u)["name"]} for u in Users.objects.filter(pk__in=ids)]

    treasurers = treasurer_ids(sacco)
    out = {
        "setup": _setup_steps(sacco, w), "open": w is not None, "problem": gate_problem(w) if w else f"{sacco.title}'s collection wallet is not open yet",
        "treasurer": people(treasurers), "chairperson": people(officer_ids(sacco, R.CHAIR)), "secretary": people(officer_ids(sacco, R.SECRETARY)),
        "released_by": people({w.holder_id} - {None}) if w else [], "handover": wallet_handover.state(w, user), "funds": [], "refunds_due": [],
        "bank_accounts": _bank_accounts(sacco), "can_request": False, "payouts": [],
    }
    if w is None:
        return out
    out["can_request"] = out["problem"] is None and user.pk in treasurers
    refunds.follow(sacco)
    loan_payouts.follow(sacco)
    rows = funds(w)
    out["lending"] = {k: str(v) for k, v in loan_payouts.lendable(w, rows).items()}
    out.update({k: str(v) for k, v in position(w, rows).items()})
    out["funds"] = [{"fund": f, "label": ContributionKind(f).label, **{k: str(v) for k, v in r.items()}}
                    for f, r in sorted(rows.items()) if f in ContributionKind.values]
    out["refunds_due"] = refunds.due_json(sacco)
    balance = account_balance(w.account_number)
    out["wallet_balance"] = str(balance) if balance is not None else None
    if balance is not None:
        there = max(Decimal(str(balance)) - Decimal(out["in_progress"]), ZERO)
        out["available"] = str(min(Decimal(out["available"]), there))
        out["lending"]["available"] = str(min(Decimal(out["lending"]["available"]), there))
    ew._readvance(sacco)  # the officials may have changed since
    rows = list(EntityWalletPayouts.objects.filter(wallet=w).select_related(
        "wallet", "wallet__entity", "entity", "requested_by", "maker_approved_by", "checker_approved_by", "authorized_by").order_by("-created")[:50])
    for p in [x for x in rows if x.status == EntityWalletPayouts.Status.PROCESSING][:5]:
        ew.refresh(p)
    loan_payouts.follow(sacco)
    out["payouts"] = [_json(p, user) for p in rows]
    return out


def _setup_steps(sacco, w):
    """What a SACCO needs before members can pay into its own wallet: [{step, done, how}]."""
    from saccos.wallet_handover import GUIDE_OPEN

    treasurers = treasurer_ids(sacco)
    chair, secretary = officer_ids(sacco, R.CHAIR), officer_ids(sacco, R.SECRETARY)
    return [
        {"step": "A treasurer, a chairperson and a secretary in office", "done": bool(treasurers and chair and secretary),
         "how": "Appoint them under Officers. They are three different people: the treasurer starts and releases payouts, the other two authorise them."},
        {"step": "The sacco's own wallet is open", "done": w is not None,
         "how": f"The sacco's owner in WaziPOS opens it under Profile > Business wallet. {GUIDE_OPEN}"},
        {"step": "The treasurer holds the wallet", "done": w is not None and w.holder_id in treasurers,
         "how": "The person who opened the wallet holds it, so make the treasurer the sacco's owner before opening it."},
        {"step": "A bank account to pay out to", "done": bool(_bank_accounts(sacco)), "how": "Add the sacco's bank account under Payout accounts."},
    ]


def _can(p, user):
    """What this person can do with a payout now: approve / release (send the OTP) / authorize / reject / cancel."""
    from payments.utils import entity_wallets as ew

    if p.status not in ew.WAITING:
        return []
    step, people = ew.waiting_for(p)
    roles = ew._roles_of(p.wallet, user, p)
    can = []
    if any(u.pk == user.pk for u in people):
        can.append("release" if step == "PENDING_ADMIN" else "approve")
    if p.status == "OTP_SENT" and "ADMINISTRATOR" in roles:
        can.append("authorize")
    if {"MAKER", "CHECKER", "ADMINISTRATOR"} & set(roles):
        can.append("reject")
    if p.requested_by_id == user.pk:
        can.append("cancel")
    return can


def _step(name):
    def run(user, data):
        from payments.utils import entity_wallets as ew

        return _run(getattr(ew, name), user, data)

    run.__name__ = name
    return run


request = _step("request_payout")  # {amount, fund, payout_account, narration?}: the treasurer
approve = _step("approve_payout")  # {payout}: the chairperson and the secretary, each
send_otp = _step("send_payout_otp")  # {payout}: the treasurer, once both have authorised
authorize = _step("authorize_payout")  # {payout, otp}: the treasurer
reject = _step("reject_payout")  # {payout, reason?}
cancel = _step("cancel_payout")  # {payout}
refresh = _step("refresh_payout")  # {payout}
