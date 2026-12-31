# payments/utils/wallet_summary.py
#
# My Wallet: the overview and the full activity list of a person's own wallet
# (payments/utils/user_wallets.py). JamboPay has no statement API, so the picture is
# built from WaziPOS's own records of money moving into and out of the wallet:
#
#   in   UserWalletTransactions TOPUP             loads (STK push, Lipa na M-Pesa paybill)
#        OrderPayouts paid to the wallet account   delivery pay, commissions, stocktaker pay,
#                                                  fares, anything the payout ledger owes them
#   out  UserWalletTransactions PAYOUT            withdrawals and transfers, Community
#                                                  contributions (SaccoContributions) and
#                                                  donations (CharityDonations) paid from it
#        UserWalletTransactions PURCHASE          orders paid straight from the wallet
#                                                  (wallet checkout; user_wallets.record_wallet_purchase)
#
# Actions (payments/views.py, WALLET_ACTIONS):
#   GetMyWalletSummary   balance, this month vs last, 6-month in/out, by source, pending, upcoming
#   GetMyWalletActivity  the unified list, filtered (direction, source, status, dates) and paged

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from payments.models import EscrowEntries, JambopayAccounts, OrderPayouts, UserWalletTransactions
from utils.logging import create_log

ZERO = Decimal("0")
MONTHS = 6
MAX_ROWS = 3000  # per source; far beyond what one person's wallet sees

# Normalised statuses: DONE counts in totals; the rest are shown but not counted.
DONE, PENDING, NEEDS_OTP, FAILED = "DONE", "PENDING", "NEEDS_OTP", "FAILED"

WALLET_STATUS = {
    UserWalletTransactions.Status.SUCCESS: DONE,
    UserWalletTransactions.Status.PENDING: PENDING,
    UserWalletTransactions.Status.AWAITING_PIN: NEEDS_OTP,
    UserWalletTransactions.Status.FAILED: FAILED,
}
LEDGER_STATUS = {
    OrderPayouts.Status.PAID: DONE,
    OrderPayouts.Status.DUE: PENDING,
    OrderPayouts.Status.AWAITING_OTP: PENDING,
    OrderPayouts.Status.PROCESSING: PENDING,
    OrderPayouts.Status.FAILED: FAILED,
    OrderPayouts.Status.NO_ACCOUNT: FAILED,
}
LEDGER_SOURCE = {
    OrderPayouts.PayeeKind.DELIVERY_PERSON: "DELIVERY",
    OrderPayouts.PayeeKind.COURIER: "DELIVERY",
    OrderPayouts.PayeeKind.EMPLOYEE_COMMISSION: "COMMISSION",
    OrderPayouts.PayeeKind.AGENT_COMMISSION: "COMMISSION",
    OrderPayouts.PayeeKind.STOCKTAKER: "STOCKTAKE",
    OrderPayouts.PayeeKind.FARE: "FARES",
}
SOURCE_LABEL = {
    "TOPUP": "Loaded", "DELIVERY": "Delivery pay", "COMMISSION": "Commissions", "STOCKTAKE": "Stock-take pay",
    "FARES": "Fares", "EARNINGS": "Other earnings",
    "WITHDRAWAL": "Withdrawals", "TRANSFER": "Sent to wallets", "COMMUNITY": "Community", "DONATION": "Donations",
    "PURCHASE": "Purchases", "RECEIVED": "Received",
}
IN_SOURCES = ("TOPUP", "RECEIVED", "DELIVERY", "COMMISSION", "STOCKTAKE", "FARES", "EARNINGS")
OUT_SOURCES = ("PURCHASE", "WITHDRAWAL", "TRANSFER", "COMMUNITY", "DONATION")


class WalletSummaryError(Exception):
    pass


def _wallet(user):
    w = JambopayAccounts.personal(user)
    if not w or w.status not in JambopayAccounts.USABLE:
        raise WalletSummaryError("Open your wallet first")
    return w


def _aware(d, end=False):
    return timezone.make_aware(datetime.combine(d, time.max if end else time.min))


def _parse_date(v):
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _month_start(d, back=0):
    m = d.month - 1 - back
    return date(d.year + m // 12, m % 12 + 1, 1)


# ---------------------------------------------------------------- entries

def _wallet_rows(wallet, since=None, until=None):
    qs = wallet.transactions.select_related("sacco_contribution__sacco", "charity_donation__charity")
    if since:
        qs = qs.filter(created__gte=since)
    if until:
        qs = qs.filter(created__lte=until)
    out = []
    for tx in qs.order_by("-created")[:MAX_ROWS]:
        received = tx.kind == UserWalletTransactions.Kind.RECEIVED
        inbound = received or tx.kind == UserWalletTransactions.Kind.TOPUP
        contribution = getattr(tx, "sacco_contribution", None)
        donation = getattr(tx, "charity_donation", None)
        if received:
            source = "RECEIVED"
            title = f"From {tx.phone}" + (f": {tx.destination_name}" if tx.destination_name else "") if tx.phone else (tx.destination_name or "Received")
        elif inbound:
            source = "TOPUP"
            title = "Loaded from " + (tx.phone or "mobile money")
        elif tx.kind == UserWalletTransactions.Kind.PURCHASE:
            source = "PURCHASE"
            title = "Paid " + (tx.destination_name or "for an order")
        elif contribution is not None:
            source = "COMMUNITY"
            title = "Contribution to " + (getattr(contribution.sacco, "title", None) or tx.destination_name or "your sacco")
        elif donation is not None:
            source = "DONATION"
            title = "Donation to " + (getattr(donation.charity, "title", None) or tx.destination_name or "a charity")
        elif (tx.destination_type or "").upper() == "WALLET":
            source = "TRANSFER"
            title = "Sent to " + (tx.destination_name or tx.destination_number or "a wallet")
        else:
            source = "WITHDRAWAL"
            title = "Paid out to " + (tx.destination_name or tx.destination_number or "your account")
        out.append({
            "id": f"w:{tx.id}", "transaction": str(tx.id), "kind": "WALLET", "source": source,
            "direction": "IN" if inbound else "OUT", "amount": tx.amount, "status": WALLET_STATUS.get(tx.status, PENDING),
            "title": title, "reference": tx.reference_number, "note": tx.note if tx.status == UserWalletTransactions.Status.FAILED else None,
            "at": tx.created,
        })
    return out


def _ledger_qs(user, wallet):
    acct = wallet.account_number or "-"
    return (
        OrderPayouts.objects.filter(payee_user=user)
        .filter(Q(wallet_number=acct) | Q(user_account__account_type="WALLET", user_account__account_number=acct))
        .exclude(status=OrderPayouts.Status.SELLER_PAYS)
    )


def _ledger_rows(user, wallet, since=None, until=None):
    qs = _ledger_qs(user, wallet)
    if since:
        qs = qs.filter(Q(paid_at__gte=since) | Q(paid_at__isnull=True, created__gte=since))
    if until:
        qs = qs.filter(Q(paid_at__lte=until) | Q(paid_at__isnull=True, created__lte=until))
    out = []
    for p in qs.select_related("seller").order_by("-created")[:MAX_ROWS]:
        source = LEDGER_SOURCE.get(p.payee_kind, "EARNINGS")
        what = SOURCE_LABEL[source]
        ref = p.order_reference or ""
        title = f"{what} · {p.seller.title}" if p.seller_id and p.seller else what
        out.append({
            "id": f"p:{p.id}", "transaction": None, "kind": "LEDGER", "source": source, "direction": "IN",
            "amount": p.amount, "status": LEDGER_STATUS.get(p.status, PENDING), "title": title,
            "reference": ref or (p.reference_number or ""), "note": p.note if p.status in (OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT) else None,
            "at": p.paid_at or p.created,
        })
    return out


def _entries(user, wallet, since=None, until=None):
    rows = _wallet_rows(wallet, since, until) + _ledger_rows(user, wallet, since, until)
    rows.sort(key=lambda r: r["at"], reverse=True)
    return rows


# ---------------------------------------------------------------- upcoming

def _upcoming(user):
    today = timezone.localdate()
    out = []
    try:
        from credit.models import Facilities

        for f in Facilities.objects.filter(borrower_user=user, status__in=("ACTIVE", "OVERDUE")).select_related("lender", "seller").order_by("due_date")[:20]:
            owed = f.outstanding
            if owed <= 0:
                continue
            out.append({
                "kind": "CREDIT", "title": f"Lipa Baadaye repayment · {getattr(f.seller, 'title', '') or f.reference}",
                "detail": f"To {getattr(f.lender, 'display_name', '') or 'your lender'} · {f.reference}",
                "amount": str(owed), "due_on": f.due_date.isoformat(), "overdue": f.due_date < today or f.status == "OVERDUE",
                "auto": False, "link": "/credit",
            })
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Wallet summary credit for user {user.id}: {e}")
    try:
        from saccos.billing import owed as owed_on
        from saccos.community import current_cycle
        from saccos.models import PlanEnrollments

        enrolments = (
            PlanEnrollments.objects.filter(member__user=user, member__isActive="true", status=PlanEnrollments.Status.ACTIVE, plan__is_active=True)
            .select_related("plan__sacco", "member")
        )
        for e in enrolments:
            p = e.plan
            if not (p.is_scheduled and p.cycle_start):
                continue
            c = current_cycle(p)
            owed = owed_on(e.member, c) if c else ZERO
            if owed <= 0:
                continue
            out.append({
                "kind": "COMMUNITY", "title": f"{p.title} · {p.sacco.title}",
                "detail": f"{p.get_frequency_display()} · cycle {c.number}",
                "amount": str(owed), "due_on": c.due_on.isoformat(), "overdue": c.due_on < today,
                "auto": bool(e.auto_request), "link": "/community",
            })
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Wallet summary community for user {user.id}: {e}")
    out.sort(key=lambda u: u["due_on"])
    return out


# ---------------------------------------------------------------- actions

def wallet_summary(user, data=None):
    from payments.utils.user_wallets import balance

    wallet = _wallet(user)
    today = timezone.localdate()
    first = _month_start(today, MONTHS - 1)
    rows = _entries(user, wallet, since=_aware(first))

    totals = aggregate(rows, IN_SOURCES, OUT_SOURCES, SOURCE_LABEL)

    # Waiting on something: payouts not released yet, money on its way in, money held until earned.
    open_rows = [r for r in _wallet_rows(wallet) if r["status"] in (PENDING, NEEDS_OTP)]
    out_waiting = [r for r in open_rows if r["direction"] == "OUT"]
    in_waiting = [r for r in open_rows if r["direction"] == "IN"]
    ledger_waiting = list(_ledger_qs(user, wallet).filter(status__in=(OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.PROCESSING)).values_list("amount", flat=True))
    held = ZERO
    try:
        for e in EscrowEntries.objects.filter(payee_user=user, status=EscrowEntries.Status.HELD).only("amount", "released_amount", "retained_amount"):
            held += max(e.amount - e.released_amount - e.retained_amount, ZERO)
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Wallet summary escrow for user {user.id}: {e}")

    bal = None
    if wallet.status == JambopayAccounts.Status.ACTIVE:
        try:
            b = balance(wallet)["available"]
            bal = str(b) if b is not None else None
        except Exception as e:  # noqa: BLE001
            create_log("error", f"Wallet summary balance for user {user.id}: {e}")

    return {
        "wallet": {"account_number": wallet.account_number, "currency": wallet.currency, "status": wallet.status},
        "balance": bal,
        **totals,
        "pending": {
            "out": {"amount": str(sum((r["amount"] for r in out_waiting), ZERO)), "count": len(out_waiting),
                    "needs_otp": sum(1 for r in out_waiting if r["status"] == NEEDS_OTP)},
            "in": {"amount": str(sum((r["amount"] for r in in_waiting), ZERO) + sum(ledger_waiting, ZERO)), "count": len(in_waiting) + len(ledger_waiting)},
            "held": str(held),
        },
        "upcoming": _upcoming(user),
    }


def wallet_activity(user, data):
    wallet = _wallet(user)
    since, until = date_window(data)
    rows = _entries(user, wallet, since=since, until=until)
    return paginate(rows, data)


# ---------------------------------------------------------------- shared with the business wallet
# (payments/utils/business_wallet_summary.py). A row: id, source, direction IN/OUT, amount
# (Decimal), status DONE/PENDING/NEEDS_OTP/FAILED, title, reference, note, at (aware datetime).

def aggregate(rows, in_sources, out_sources, labels):
    """This month vs last, six months of in / out and this / last month by source: DONE rows only."""
    today = timezone.localdate()
    months = {_month_start(today, k).strftime("%Y-%m"): {"in": ZERO, "out": ZERO} for k in range(MONTHS - 1, -1, -1)}
    by_source = {key: defaultdict(lambda: ZERO) for key in ("this", "last")}
    this_key, last_key = _month_start(today).strftime("%Y-%m"), _month_start(today, 1).strftime("%Y-%m")
    for r in rows:
        if r["status"] != DONE:
            continue
        key = timezone.localtime(r["at"]).strftime("%Y-%m")
        if key not in months:
            continue
        months[key]["in" if r["direction"] == "IN" else "out"] += r["amount"]
        slot = "this" if key == this_key else "last" if key == last_key else None
        if slot:
            by_source[slot][r["source"]] += r["amount"]

    def sources(slot, keys):
        other = "last" if slot == "this" else "this"
        return [{"source": k, "label": labels[k], "amount": str(by_source[slot][k])} for k in keys if by_source[slot][k] or by_source[other][k]]

    return {
        "this_month": {"month": this_key, "in": str(months[this_key]["in"]), "out": str(months[this_key]["out"])},
        "last_month": {"month": last_key, "in": str(months[last_key]["in"]), "out": str(months[last_key]["out"])},
        "months": [{"month": k, "in": str(v["in"]), "out": str(v["out"])} for k, v in months.items()],
        "sources": {
            "in": {"this": sources("this", in_sources), "last": sources("last", in_sources)},
            "out": {"this": sources("this", out_sources), "last": sources("last", out_sources)},
        },
        "sources_all": [{"source": k, "label": labels[k], "direction": "IN" if k in in_sources else "OUT"} for k in tuple(in_sources) + tuple(out_sources)],
    }


def date_window(data):
    """(since, until) aware datetimes from data["from"] / data["to"] (YYYY-MM-DD), or None."""
    since, until = _parse_date(data.get("from")), _parse_date(data.get("to"))
    return (_aware(since) if since else None), (_aware(until, end=True) if until else None)


def six_months_ago():
    return _aware(_month_start(timezone.localdate(), MONTHS - 1))


def paginate(rows, data, labels=None):
    """Filter (direction, source, status) and page newest-first rows; totals count DONE rows of the whole filter."""
    labels = labels or SOURCE_LABEL
    direction = str(data.get("direction") or "").upper()
    source = str(data.get("source") or "").upper()
    status = str(data.get("status") or "").upper()
    if direction in ("IN", "OUT"):
        rows = [r for r in rows if r["direction"] == direction]
    if source:
        rows = [r for r in rows if r["source"] == source]
    if status:
        rows = [r for r in rows if r["status"] == status]
    try:
        page = max(1, int(data.get("page") or 1))
        size = min(100, max(5, int(data.get("page_size") or 20)))
    except (TypeError, ValueError):
        page, size = 1, 20
    done = [r for r in rows if r["status"] == DONE]
    total_in = sum((r["amount"] for r in done if r["direction"] == "IN"), ZERO)
    total_out = sum((r["amount"] for r in done if r["direction"] == "OUT"), ZERO)
    start = (page - 1) * size
    return {
        "items": [{**r, "amount": str(r["amount"]), "at": r["at"].isoformat(), "source_label": labels.get(r["source"], r["source"])} for r in rows[start:start + size]],
        "page": page, "page_size": size, "total": len(rows),
        "totals": {"in": str(total_in), "out": str(total_out), "net": str(total_in - total_out)},
    }
