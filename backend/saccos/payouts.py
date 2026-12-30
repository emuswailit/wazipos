# saccos/payouts.py
#
# A white-label SACCO's money (NIF SACCO, 2026-12-30): members pay the bill PLUS the transaction fee,
# the SACCO is credited exactly the bill, and it is paid out to the SACCO's own bank account.
#
#   treasurer asks (RequestSaccoPayout) -> chairperson approves -> the wallet's holder releases it
#   with the OTP JamboPay sends to the wallet's phone.
#
# When the chairperson holds the wallet (the SACCO's owner), the OTP IS the approval: one step.
# When someone else holds it, the chairperson consents first and the holder then releases it.
# The two people come from the SACCO's officials (SaccoOfficers, current terms), so an election
# changes them at once; payments/utils/entity_wallets.py runs the payout itself and applies the
# same rules whichever screen or API the request comes from.
#
# Only what members' payments credited to the SACCO can be paid out (collected - already paid
# out). Fees also land in the wallet; they stay there to cover JamboPay's charges.

from decimal import Decimal

from django.db.models import Sum

from saccos.models import SaccoContributions, SaccoMembershipApplications, SaccoOfficers

BANK_TYPES = ("BANK", "PAYBILL")  # a bank account, or the bank's paybill with the account number


def officer_ids(sacco, role):
    """User ids of whoever holds this office today (at most one for treasurer and chairperson)."""
    out = set()
    for o in SaccoOfficers.objects.current().filter(sacco=sacco):
        t = o.current_tenure()
        if (t.role if t else o.role) == role:
            out.add(o.user_id)
    return out


def treasurer_ids(sacco):
    return officer_ids(sacco, SaccoOfficers.Role.TREASURER)


def chair_ids(sacco):
    return officer_ids(sacco, SaccoOfficers.Role.CHAIR)


def gate_problem(sacco):
    """Why no payout can leave this SACCO's wallet now, or None. Checked at every step: without a
    chairperson or treasurer in office nothing is paid, rather than one approval fewer."""
    if not treasurer_ids(sacco):
        return f"{sacco.title} has no treasurer in office. Appoint one first."
    if not chair_ids(sacco):
        return f"{sacco.title} has no chairperson in office. Appoint one first."
    return None


# ---------------------------------------------------------------- how much is the SACCO's

def _credited(wallet):
    """(contributions, joining fees) paid by phone into this very wallet."""
    from payments.models import WalletCollections

    refs = WalletCollections.objects.filter(account_number=wallet.account_number).values("reference")
    return (
        SaccoContributions.objects.filter(
            sacco=wallet.entity, status=SaccoContributions.Status.SUCCESS, method=SaccoContributions.Method.MOBILE, reference_number__in=refs),
        SaccoMembershipApplications.objects.filter(
            sacco=wallet.entity, fee_status=SaccoMembershipApplications.FeeStatus.PAID, fee_reference__in=refs),
    )


def position(wallet):
    """{collected, fees, paid_out, in_progress, available}: from our records, not JamboPay's balance."""
    from payments.models import EntityWalletPayouts as P

    paid, joined = _credited(wallet)

    def total(qs, field):
        return qs.aggregate(s=Sum(field))["s"] or Decimal("0")

    collected = total(paid, "amount") + total(joined, "fee_amount")
    out = P.objects.filter(wallet=wallet)
    paid_out = total(out.filter(status=P.Status.SUCCESS), "amount")
    # Everything not finished counts as gone, OTP_SENT included.
    in_progress = total(out.exclude(status__in=(P.Status.SUCCESS, P.Status.FAILED, P.Status.REJECTED, P.Status.CANCELLED)), "amount")
    return {
        "collected": collected, "fees": total(paid, "fee") + total(joined, "fee_charge"),
        "paid_out": paid_out, "in_progress": in_progress, "available": max(collected - paid_out - in_progress, Decimal("0")),
    }


def check_request(wallet, user, amount, payout_account):
    """Raises EntityWalletError unless this payout may be asked for. Called by
    entity_wallets.request_payout with the wallet row locked."""
    from payments.utils.entity_wallets import EntityWalletError

    sacco = wallet.entity
    problem = gate_problem(sacco)
    if problem:
        raise EntityWalletError(problem)
    if user.pk not in treasurer_ids(sacco):
        raise EntityWalletError("Only the treasurer can ask for a payout")
    if payout_account is None or str(payout_account.account_type or "").upper() not in BANK_TYPES:
        raise EntityWalletError("Payouts go only to the SACCO's saved bank account")
    if amount != amount.to_integral_value():
        raise EntityWalletError("Enter whole shillings")
    available = position(wallet)["available"]
    if amount > available:
        raise EntityWalletError(f"KES {available:,.0f} is available to pay out")


# ---------------------------------------------------------------- the officials' screens (saccos/community_views.py)

def _ctx(user, data):
    from payments.utils.entity_wallets import collection_wallet
    from saccos.community import SaccoError, _admin_ctx
    from saccos.whitelabel import is_whitelabel

    sacco = _admin_ctx(user, data)
    if not is_whitelabel(sacco):
        raise SaccoError("Use Profile > Business wallet in WaziPOS")
    return sacco, collection_wallet(sacco)


def _run(fn, user, data):
    """An entity_wallets payout step for the SACCO named in data (not the user's signed-in business)."""
    from payments.utils.entity_wallets import EntityWalletError, payout_json
    from saccos.community import SaccoError

    sacco, wallet = _ctx(user, data)
    if wallet is None:
        raise SaccoError(f"{sacco.title}'s collection wallet is not open yet")
    try:
        return payout_json(fn(data, user, entity=sacco))
    except EntityWalletError as e:
        raise SaccoError(str(e), getattr(e, "errors", None))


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


def wallet(user, data):
    """SaccoWallet {sacco}: what members paid in, what can be paid out, who approves, and the payouts."""
    from authentication.models import Users
    from payments.models import EntityWalletPayouts
    from payments.utils import entity_wallets as ew
    from payments.utils.user_wallets import account_balance

    sacco, w = _ctx(user, data)

    def people(ids):
        return [{"id": str(u.pk), "name": ew._person(u)["name"]} for u in Users.objects.filter(pk__in=ids)]

    chairs, treasurers = chair_ids(sacco), treasurer_ids(sacco)
    out = {
        "open": w is not None, "problem": gate_problem(sacco) if w else f"{sacco.title}'s collection wallet is not open yet",
        "treasurer": people(treasurers), "chairperson": people(chairs), "released_by": people({sacco.owner_id} - {None}),
        "bank_accounts": _bank_accounts(sacco), "can_request": False, "payouts": [],
    }
    if w is None:
        return out
    out["can_request"] = out["problem"] is None and user.pk in treasurers
    out.update({k: str(v) for k, v in position(w).items()})
    balance = account_balance(w.account_number)
    out["wallet_balance"] = str(balance) if balance is not None else None
    ew._readvance(sacco)  # the officials may have changed since
    rows = list(EntityWalletPayouts.objects.filter(wallet=w).select_related(
        "wallet", "wallet__entity", "entity", "requested_by", "maker_approved_by", "checker_approved_by", "authorized_by").order_by("-created")[:50])
    for p in [x for x in rows if x.status == EntityWalletPayouts.Status.PROCESSING][:5]:
        ew.refresh(p)
    out["payouts"] = [{**ew.payout_json(p), "can": _can(p, user)} for p in rows]
    return out


def _can(p, user):
    """What this person can do with a payout now: approve / release (send the OTP) / authorize / reject / cancel."""
    from payments.utils import entity_wallets as ew

    if p.status not in ew.WAITING:
        return []
    step, people = ew.waiting_for(p)
    roles = ew._roles_of(p.wallet, user)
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


request = _step("request_payout")  # {amount, payout_account, narration?}: the treasurer
approve = _step("approve_payout")  # {payout}: the chairperson, when someone else holds the wallet
send_otp = _step("send_payout_otp")  # {payout}: the wallet's holder
authorize = _step("authorize_payout")  # {payout, otp}: the wallet's holder
reject = _step("reject_payout")  # {payout, reason?}
cancel = _step("cancel_payout")  # {payout}
refresh = _step("refresh_payout")  # {payout}
