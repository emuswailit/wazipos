# saccos/loan_payouts.py
#
# Where a loan is paid, and paying it from the SACCO's own wallet (Omaria, 2026-12-31).
#
#   the applicant declares it when applying (`payout`), and may change it: ChangeLoanPayout {loan, payout}
#     {type: WALLET}                                    their own WaziPOS wallet, filled in here
#     {type: MOBILE, number}                            flagged unless they confirmed the number by code
#     {type: BANK, bank: <id>, number, name}            the name is compared with theirs, but only typed
#     {type: TILL, number, name, why}                   pays someone else: the committee sees who and why
#     {type: PAYBILL, paybill, number, name, why}
#     A change after a vote began, or after approval, starts a new vote.
#   PayLoan {loan}   the treasurer: amount and account come from the loan, never from the request. From
#     there it is a payout like any other (saccos/payouts.py): the chairperson and the secretary each
#     authorise it, the treasurer releases it with the OTP. When the borrower is the chairperson or the
#     secretary, the vice chairperson stands in.
#
# Only one payment of a loan can be live (one_live_payout_per_loan). When JamboPay's answer is unclear it stays
# PROCESSING, so the loan stays locked until the result is known. Failed, rejected or cancelled: the
# loan is "Approved" again. Paid: "Being repaid", the first instalment a month later.
#
# THE MONEY LENT comes from the Loan repayments fund first, then Savings; never Welfare, Registration, or
# money held for members; and never the amount the SACCO keeps back (SaccoLoanRules.keep_back).

from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from saccos.community import SaccoError
from saccos.models import ContributionKind, SaccoLoanPayouts, SaccoLoans

FUND = "LOANS"  # EntityWalletPayouts.fund of a loan: its two funds are on SaccoLoanPayouts
ZERO = Decimal("0")
TYPES = {"WALLET": "WaziPOS wallet", "MOBILE": "Mobile money", "BANK": "Bank account", "TILL": "Till", "PAYBILL": "Paybill"}
FIELDS = ("payout_type", "payout_number", "payout_ref", "payout_name", "payout_bank", "payout_note")


# ---------------------------------------------------------------- what the applicant declares

def confirmed_numbers(user):
    """The person's mobile numbers proven with an SMS code, as 2547XXXXXXXX."""
    from authentication.models import UserPhones
    from payments.utils.user_wallets import _msisdn

    phones = [user.phone] if getattr(user, "phone_verified_at", None) else []
    phones += [p.phone for p in UserPhones.objects.filter(user=user, verified_at__isnull=False)]
    return {m for telco, m in (_msisdn(p) for p in phones) if telco}


def _same_person(typed, user):
    """Every part of the typed name is one of theirs, and at least two are given."""
    def parts(text):
        return {w for w in "".join(c if c.isalnum() or c == "'" else " " for c in str(text or "")).lower().split() if len(w) > 1}

    own = parts(" ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x))
    said = parts(typed)
    return bool(said) and said <= own and len(said) >= min(2, len(own))


def own_wallet_of(user):
    from payments.models import JambopayAccounts

    w = JambopayAccounts.personal(user)
    return w if w and w.status in JambopayAccounts.USABLE and w.account_number else None


def declared(member, raw):
    """{field: value} for the loan, from the applicant's `payout`. Raises SaccoError when it can't be paid."""
    from payments.utils import user_wallets

    raw = raw if isinstance(raw, dict) else {}
    kind = str(raw.get("type") or "").upper()
    if kind not in TYPES:
        raise SaccoError("Pick how you want to receive the loan: your wallet, mobile money, bank, till or paybill")
    user = member.user
    out = dict.fromkeys(FIELDS, "") | {"payout_type": kind, "payout_flags": []}
    if kind == "WALLET":
        w = own_wallet_of(user)
        if not w:
            raise SaccoError("Open your WaziPOS wallet first, or pick another way to receive the loan")
        return out | {"payout_number": w.account_number, "payout_name": member.display_name()[:140]}
    name = " ".join(str(raw.get("name") or "").split())[:140]
    why = " ".join(str(raw.get("why") or "").split())[:300]
    if kind in ("TILL", "PAYBILL") and (not name or not why):
        raise SaccoError("Name the business this till or paybill belongs to, and say why the loan is paid to it")
    if kind == "MOBILE" and not str(raw.get("number") or "").strip():
        raise SaccoError("Enter the mobile money number")
    if kind == "BANK" and not name:
        raise SaccoError("Enter the name on the bank account")
    try:
        _k, number, ref, _n = user_wallets._destination({
            "account_type": kind, "account_number": raw.get("number"), "business_number": raw.get("paybill"),
            "account_entity": raw.get("bank"), "account_name": name}, user)
    except user_wallets.WalletError as e:
        raise SaccoError(e.errors[0] if e.errors else str(e))
    flags = []
    if kind == "MOBILE":
        if number not in confirmed_numbers(user):
            flags.append("The member has not confirmed this phone number with a code")
        name = name or member.display_name()[:140]
    elif kind == "BANK":
        from authentication.models import Entities

        out["payout_bank"] = Entities.objects.get(pk=str(raw.get("bank"))).title[:140]
        if not _same_person(name, user):
            flags.append(f"The name on the bank account ({name}) does not match the member's name")
    else:
        flags.append(f"The money goes to {name}, not to the member")
    return out | {"payout_number": number[:140], "payout_ref": str(ref or "")[:140], "payout_name": name, "payout_note": why, "payout_flags": flags}


def banks(user, data):
    """The banks a loan can be paid to: id and name only (a sacco's own site has no other list)."""
    from authentication.models import Entities

    return [{"id": str(pk), "title": title} for pk, title in Entities.objects.filter(entity_type="Bank").order_by("title").values_list("pk", "title")]


def destination_text(loan):
    n, name = loan.payout_number, loan.payout_name
    return {
        "WALLET": f"Own WaziPOS wallet {n}", "MOBILE": f"Mobile money {n}", "BANK": f"{loan.payout_bank} {n} ({name})",
        "TILL": f"Till {n} ({name})", "PAYBILL": f"Paybill {loan.payout_ref}, account {n} ({name})",
    }.get(loan.payout_type)


def declared_json(loan):
    if not loan.payout_type:
        return None
    return {
        "type": loan.payout_type, "type_label": TYPES[loan.payout_type], "number": loan.payout_number, "ref": loan.payout_ref or None,
        "name": loan.payout_name or None, "bank": loan.payout_bank or None, "why": loan.payout_note or None,
        "text": destination_text(loan), "flags": loan.payout_flags or [],
    }


# ---------------------------------------------------------------- what can be lent

def split_lent(wallet):
    """{payout id: (from repayments, from savings)} for the loans paid from this wallet (saccos/payouts.funds)."""
    return {r[0]: (r[1], r[2]) for r in SaccoLoanPayouts.objects.filter(payout__wallet=wallet).values_list("payout_id", "from_repayments", "from_savings")}


def lendable(wallet, rows=None):
    """{repayments, savings, keep_back, available}: what may be lent from this wallet now."""
    from saccos.payouts import funds, position
    from saccos.scoring import rules_of

    rows = funds(wallet) if rows is None else rows
    repayments = rows[ContributionKind.LOAN_REPAYMENT]["available"] if ContributionKind.LOAN_REPAYMENT in rows else ZERO
    saved = rows[ContributionKind.SAVINGS]["available"] if ContributionKind.SAVINGS in rows else ZERO
    keep = rules_of(wallet.entity)["keep_back"]
    room = min(repayments + saved, position(wallet, rows)["available"])
    return {"repayments": repayments, "savings": saved, "keep_back": keep, "available": max(room - keep, ZERO)}


def check_lendable(wallet, amount):
    from payments.utils.entity_wallets import EntityWalletError

    left = lendable(wallet)
    if amount > left["available"]:
        kept = f", after keeping back KES {left['keep_back']:,.0f}" if left["keep_back"] else ""
        raise EntityWalletError(f"KES {left['available']:,.0f} of savings and loan repayments can be lent now{kept}. The loan is KES {amount:,.0f}.")
    return FUND


# ---------------------------------------------------------------- paying

def live(loan):
    return loan.payouts.filter(finished=False).select_related("payout").first()


def _start(data, user, entity=None):
    """The payout behind PayLoan (called by payouts._run)."""
    from payments.models import JambopayAccounts
    from payments.utils import entity_wallets as ew
    from saccos.payouts import officer_ids, R, treasurer_ids

    if user.pk not in treasurer_ids(entity):
        raise ew.EntityWalletError("Only the treasurer can start paying a loan")
    with transaction.atomic():
        loan = SaccoLoans.objects.select_for_update().filter(sacco=entity, id=str(data.get("loan") or "")).first()
        if not loan:
            raise ew.EntityWalletError("Loan not found")
        if loan.status != SaccoLoans.Status.APPROVED:
            raise ew.EntityWalletError("Only an approved loan can be paid out")
        if live(loan):
            raise ew.EntityWalletError("This loan is already being paid")
        if not loan.payout_type:
            raise ew.EntityWalletError("The borrower has not said how they want to be paid. Ask them to add it on their loan.")
        borrower = loan.member.user
        for role in (R.CHAIR, R.SECRETARY):
            if borrower.pk in officer_ids(entity, role) and not officer_ids(entity, R.VICE_CHAIR) - {borrower.pk, user.pk}:
                raise ew.EntityWalletError(f"The borrower is the {role.label.lower()}, so the vice chairperson must authorise this loan. Appoint one first.")
        number, name = loan.payout_number, loan.payout_name or None
        if loan.payout_type == "WALLET":  # always theirs: read again, never the number kept from the application
            w = own_wallet_of(borrower)
            if not w:
                raise ew.EntityWalletError("The borrower's wallet is not open. Ask them to open it or to pick another way to be paid.")
            number = w.account_number
        wallet = ew.collection_wallet(entity)
        JambopayAccounts.objects.select_for_update().get(pk=wallet.pk)
        from_repayments = min(lendable(wallet)["repayments"], loan.amount)
        p = ew.request_payout(
            {"amount": str(loan.amount), "narration": f"Loan {entity.title}"}, user, entity=entity,
            destination=(loan.payout_type, number, loan.payout_ref or None, name, None), loan=loan)
        SaccoLoanPayouts.objects.create(loan=loan, payout=p, from_repayments=from_repayments, from_savings=loan.amount - from_repayments)
    return p


def pay(user, data):
    """PayLoan {sacco, loan}: the treasurer."""
    from saccos.payouts import _run

    return _run(_start, user, data)


ENDED = ("SUCCESS", "FAILED", "REJECTED", "CANCELLED")


def follow(sacco=None):
    """Loans follow their payout: paid -> being repaid; anything else -> approved again."""
    qs = SaccoLoanPayouts.objects.filter(finished=False, payout__status__in=ENDED)
    if sacco is not None:
        qs = qs.filter(loan__sacco=sacco)
    for link in qs.select_related("payout__authorized_by", "loan"):
        _finish(link)


def refresh_open(limit=100):
    """Celery: ask JamboPay about loan payments still on their way, then follow them."""
    from payments.utils import entity_wallets as ew

    for link in SaccoLoanPayouts.objects.filter(finished=False, payout__status="PROCESSING").select_related("payout")[:limit]:
        ew.refresh(link.payout)
    follow()


def _finish(link):
    from saccos import loans

    p = link.payout
    with transaction.atomic():
        loan = SaccoLoans.objects.select_for_update().get(pk=link.loan_id)
        if not SaccoLoanPayouts.objects.filter(pk=link.pk, finished=False).update(finished=True):
            return
        paid = p.status == "SUCCESS"
        if paid:
            loan.status, loan.disbursed_amount = SaccoLoans.Status.DISBURSED, p.amount
            loan.disbursed_reference = (p.reference_number or "")[:60]
            loan.disbursed_at, loan.disbursed_by = timezone.now(), p.authorized_by or p.wallet.holder
            loan.first_due_on = loans.add_months(timezone.localdate(), 1)
            loan.save()
            _wallet_line(loan, p)
    if paid:
        loans.tell_paid(loan, p.reference_number)
    elif p.status == "FAILED":
        from authentication.models import Users
        from saccos.payouts import treasurer_ids

        loans._tell(loan.sacco, list(Users.objects.filter(pk__in=treasurer_ids(loan.sacco))), f"{loan.sacco.title}: a loan was not paid",
                    [f"The payment of KES {p.amount:,.0f} to {loan.member.display_name()} failed. The loan is approved and can be paid again."])


def _wallet_line(loan, p):
    """The money that arrived, in the member's own wallet history."""
    if p.destination_type != "WALLET" or not p.reference_number:
        return
    from payments.utils.user_wallets import record_received

    record_received(loan.member.user, p.destination_number, p.amount, p.reference_number, f"Loan from {loan.sacco.title}")
