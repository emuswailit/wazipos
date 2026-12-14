# payments/utils/business_wallet_summary.py
#
# Business wallet reports: the overview and full activity of a business's own collection wallet
# (payments.EntityPSPCollectionAccount, is_collection_wallet; payments/utils/entity_wallets.py).
# The personal-wallet counterpart is payments/utils/wallet_summary.py; both share its aggregate()
# and paginate(), so the app shows them with the same screens. Built from WaziPOS's own records
# (JamboPay has no statement API):
#
#   in   PayInRoutes paid into the wallet          customers paying the business directly
#                                                  (DONE once JamboPay confirms: settle_pay_in)
#        OrderPayouts paid to the wallet            order settlements from escrow, delivery / courier
#                                                  pay, fares, commissions, lending float returned
#   out  EntityWalletPayouts                        payouts (maker / checker / owner OTP)
#        EntityWalletPurchases                      orders the business paid from the wallet
#
# Who sees it: the people with a role on the wallet (owner = holder, makers, checkers, the business
# administrator) and WaziPOS staff, the same as the balance on Profile -> Business wallet.
#
# Actions (entity_wallets.ACTIONS): GetCollectionWalletSummary, GetCollectionWalletActivity.

from decimal import Decimal, InvalidOperation

from django.db.models import Q
from django.utils import timezone

from payments.utils.wallet_summary import DONE, FAILED, NEEDS_OTP, PENDING, ZERO, aggregate, date_window, paginate, six_months_ago
from utils.logging import create_log

MAX_ROWS = 5000  # per source

SOURCE_LABEL = {
    "SALES": "Customer payments", "ORDERS": "Order settlements", "DELIVERY": "Delivery pay", "FARES": "Fares",
    "COMMISSION": "Commissions", "LENDING": "Lending float back", "EARNINGS": "Other income",
    "PAYOUT": "Payouts", "PURCHASE": "Purchases",
}
IN_SOURCES = ("SALES", "ORDERS", "DELIVERY", "FARES", "COMMISSION", "LENDING", "EARNINGS")
OUT_SOURCES = ("PAYOUT", "PURCHASE")

LEDGER_SOURCE = {
    "VENDOR": "ORDERS", "COURIER": "DELIVERY", "DELIVERY_PERSON": "DELIVERY", "FARE": "FARES",
    "AGENT_COMMISSION": "COMMISSION", "EMPLOYEE_COMMISSION": "COMMISSION", "LENDER_FLOAT": "LENDING",
}
PAYOUT_WAITING_OWNER = ("PENDING_ADMIN", "OTP_SENT")
PAYOUT_IN_PROGRESS = ("PENDING_MAKER", "PENDING_CHECKER", "PENDING_BIZ_ADMIN", "PENDING_ADMIN", "OTP_SENT", "PROCESSING")
PAYOUT_CLOSED = ("FAILED", "REJECTED", "CANCELLED")
ROUTE_STATUS = {"DONE": DONE, "FAILED": FAILED}
CHANNEL_LABEL = {"PAYBILL": "Lipa na M-Pesa", "STK": "mobile money", "WALLET": "a JamboPay wallet"}


class BusinessWalletSummaryError(Exception):
    pass


def _context(user, data):
    """(entity, wallet row) the caller may see, or an error."""
    from payments.utils import entity_wallets as ew

    entity = user.entity
    if user.is_staff and data.get("entity"):
        from authentication.models import Entities

        entity = Entities.objects.filter(id=str(data.get("entity"))).first()
    if not entity:
        raise BusinessWalletSummaryError("Sign in to a business first")
    w = ew.collection_wallet(entity)
    if w is None:
        raise BusinessWalletSummaryError(f"{entity.title} has no collection wallet")
    if not (user.is_staff or ew._roles_of(ew.setup_row(entity), user)):
        raise BusinessWalletSummaryError("Only the owner, makers, checkers and the business administrator see the business wallet")
    return entity, w


# ---------------------------------------------------------------- purchases from the wallet

def record_purchase(payload, result):
    """
    A wallet checkout paid from a business's collection wallet (hooked in
    intergrations/jambopay/jambopay_wallet.jambopay_wallet_checkout once JamboPay accepts it):
    a PENDING EntityWalletPurchases row keyed by the order reference. Never raises.
    """
    try:
        if not isinstance(result, dict) or "ref" not in result or "statusCode" in result:
            return None
        payload = payload or {}
        account = str(((payload.get("data") or {}).get("accountNo")) or "").strip()
        reference = str(payload.get("orderId") or "").strip()[:64]
        if not account or not reference:
            return None
        from payments.models import EntityPSPCollectionAccount, EntityWalletPurchases, PayInRoutes

        w = EntityPSPCollectionAccount.objects.filter(entity_account_number=account, is_collection_wallet=True).select_related("entity").first()
        if w is None or w.entity_id is None:
            return None
        try:
            amount = Decimal(str(payload.get("amount"))).quantize(Decimal("0.01"))
        except (InvalidOperation, TypeError, ValueError):
            return None
        route = PayInRoutes.objects.filter(reference=reference).select_related("entity").first()
        payee = route.entity.title if route and route.entity_id else str(payload.get("description") or "")
        row, created = EntityWalletPurchases.objects.get_or_create(reference_number=reference, defaults={
            "wallet": w, "entity": w.entity, "amount": amount, "psp_reference": str(result.get("ref") or "")[:120] or None,
            "payee_name": payee[:140] or None, "account_to": str(payload.get("accountTo") or "")[:140] or None,
            "note": str(payload.get("description") or "")[:300] or None,
        })
        if created:
            create_log("info", f"Business wallet purchase {reference}: KES {amount} from {w.entity.title}")
        return row
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Business wallet purchase not recorded ({type(e).__name__}): {e}")
        return None


def refresh_purchase(p):
    """Ask JamboPay how a PENDING purchase ended; unauthorised ones fail after 30 minutes."""
    from payments.models import EntityWalletPurchases
    from payments.utils.entity_wallets import FAILED_STATES, PAID_STATES
    from payments.utils.system_till import fetch_transaction

    if p.status != EntityWalletPurchases.Status.PENDING:
        return p
    state = fetch_transaction(p.reference_number)
    status = str((state or {}).get("status") or "").upper()
    if status in PAID_STATES:
        p.status = EntityWalletPurchases.Status.SUCCESS
    elif status in FAILED_STATES:
        p.status, p.note = EntityWalletPurchases.Status.FAILED, str((state or {}).get("description") or status.title())[:300]
    elif p.created < timezone.now() - timezone.timedelta(minutes=30):
        p.status, p.note = EntityWalletPurchases.Status.FAILED, "Not paid in time"
    else:
        return p
    p.save(update_fields=["status", "note", "updated"])
    return p


# ---------------------------------------------------------------- rows

def _settle_recent(w):
    """Pay-ins into the wallet still PENDING from the last week: ask JamboPay (cached) about a few."""
    from intergrations.jambopay import client as jambopay
    from payments.models import EntityWalletPurchases, PayInRoutes

    now = timezone.now()
    qs = PayInRoutes.objects.filter(
        account_to=w.entity_account_number, status="PENDING",
        created__lte=now - timezone.timedelta(minutes=2), created__gte=now - timezone.timedelta(days=7),
    ).order_by("-created").values_list("reference", flat=True)[:20]
    for ref in qs:
        try:
            jambopay.transaction_status(ref, max_age=60)  # settles the route when final
        except Exception:  # noqa: BLE001
            break
    for p in EntityWalletPurchases.objects.filter(wallet=w, status=EntityWalletPurchases.Status.PENDING)[:10]:
        try:
            refresh_purchase(p)
        except Exception:  # noqa: BLE001
            break


def _payin_rows(w, since=None, until=None):
    from payments.models import PayInRoutes

    qs = PayInRoutes.objects.filter(account_to=w.entity_account_number).exclude(route="DEMO").exclude(amount=None)
    if since:
        qs = qs.filter(created__gte=since)
    if until:
        qs = qs.filter(created__lte=until)
    out = []
    for r in qs.order_by("-created")[:MAX_ROWS]:
        what = (r.order_kind or "sale").replace("_", " ")
        out.append({
            "id": f"r:{r.id}", "transaction": None, "kind": "PAYIN", "source": "SALES", "direction": "IN",
            "amount": r.amount, "status": ROUTE_STATUS.get(r.status, PENDING),
            "title": f"Customer payment · {what}",
            "reference": r.reference, "note": f"By {CHANNEL_LABEL.get((r.channel or '').upper(), 'mobile money')}",
            "at": r.settled_at or r.created,
        })
    return out


def _ledger_qs(entity, w):
    from payments.models import OrderPayouts

    acct = w.entity_account_number or "-"
    return (
        OrderPayouts.objects.filter(payee_entity=entity)
        .filter(Q(wallet_number=acct) | Q(entity_account__account_number=acct))
        .exclude(status=OrderPayouts.Status.SELLER_PAYS)
    )


def _ledger_rows(entity, w, since=None, until=None):
    from payments.models import OrderPayouts

    status_map = {"PAID": DONE, "FAILED": FAILED, "NO_ACCOUNT": FAILED}
    qs = _ledger_qs(entity, w)
    if since:
        qs = qs.filter(Q(paid_at__gte=since) | Q(paid_at__isnull=True, created__gte=since))
    if until:
        qs = qs.filter(Q(paid_at__lte=until) | Q(paid_at__isnull=True, created__lte=until))
    out = []
    for p in qs.select_related("seller").order_by("-created")[:MAX_ROWS]:
        source = LEDGER_SOURCE.get(p.payee_kind, "EARNINGS")
        title = SOURCE_LABEL[source]
        if p.seller_id and p.seller_id != entity.id and p.seller:
            title = f"{title} · {p.seller.title}"
        out.append({
            "id": f"p:{p.id}", "transaction": None, "kind": "LEDGER", "source": source, "direction": "IN",
            "amount": p.amount, "status": status_map.get(p.status, PENDING), "title": title,
            "reference": p.order_reference or (p.reference_number or ""),
            "note": p.note if p.status in (OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT) else None,
            "at": p.paid_at or p.created,
        })
    return out


def _payout_rows(w, since=None, until=None):
    from payments.models import EntityWalletPayouts

    qs = EntityWalletPayouts.objects.filter(wallet=w)
    if since:
        qs = qs.filter(created__gte=since)
    if until:
        qs = qs.filter(created__lte=until)
    out = []
    for p in qs.order_by("-created")[:MAX_ROWS]:
        if p.status == "SUCCESS":
            status = DONE
        elif p.status in PAYOUT_CLOSED:
            status = FAILED
        elif p.status in PAYOUT_WAITING_OWNER:
            status = NEEDS_OTP
        else:
            status = PENDING
        stage = p.get_status_display()
        out.append({
            "id": f"o:{p.id}", "transaction": None, "kind": "PAYOUT", "source": "PAYOUT", "direction": "OUT",
            "amount": p.amount, "status": status,
            "title": "Paid out to " + (p.destination_name or p.destination_number or "an account"),
            "reference": p.reference_number or "",
            "note": (p.note or stage) if status in (FAILED,) else (stage if status != DONE else (p.narration or None)),
            "at": p.authorized_at if (status == DONE and p.authorized_at) else p.created,
        })
    return out


def _purchase_rows(w, since=None, until=None):
    from payments.models import EntityWalletPurchases

    status_map = {"SUCCESS": DONE, "FAILED": FAILED}
    qs = EntityWalletPurchases.objects.filter(wallet=w)
    if since:
        qs = qs.filter(created__gte=since)
    if until:
        qs = qs.filter(created__lte=until)
    return [
        {
            "id": f"b:{p.id}", "transaction": None, "kind": "PURCHASE", "source": "PURCHASE", "direction": "OUT",
            "amount": p.amount, "status": status_map.get(p.status, PENDING),
            "title": "Paid " + (p.payee_name or "for an order"), "reference": p.reference_number,
            "note": p.note if p.status == "FAILED" else None, "at": p.created,
        }
        for p in qs.order_by("-created")[:MAX_ROWS]
    ]


def _entries(entity, w, since=None, until=None):
    rows = (_payin_rows(w, since, until) + _ledger_rows(entity, w, since, until)
            + _payout_rows(w, since, until) + _purchase_rows(w, since, until))
    rows.sort(key=lambda r: r["at"], reverse=True)
    return rows


# ---------------------------------------------------------------- upcoming

def _upcoming(entity):
    today = timezone.localdate()
    out = []
    try:
        from credit.models import Facilities

        for f in Facilities.objects.filter(borrower_entity=entity, status__in=("ACTIVE", "OVERDUE")).select_related("lender", "seller").order_by("due_date")[:20]:
            owed = f.outstanding
            if owed <= 0:
                continue
            out.append({
                "kind": "CREDIT", "title": f"Lipa Baadaye repayment · {getattr(f.seller, 'title', '') or f.reference}",
                "detail": f"To {getattr(f.lender, 'display_name', '') or 'the lender'} · {f.reference}",
                "amount": str(owed), "due_on": f.due_date.isoformat(), "overdue": f.due_date < today or f.status == "OVERDUE",
                "auto": False, "link": "/credit",
            })
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Business wallet summary credit for entity {entity.id}: {e}")
    return out


# ---------------------------------------------------------------- actions

def summary(user, data=None):
    from payments.models import EscrowEntries, OrderPayouts
    from payments.utils.user_wallets import account_balance

    data = data or {}
    entity, w = _context(user, data)
    _settle_recent(w)
    rows = _entries(entity, w, since=six_months_ago())

    open_out = [r for r in _payout_rows(w) + _purchase_rows(w) if r["status"] in (PENDING, NEEDS_OTP)]
    ledger_waiting = list(_ledger_qs(entity, w).filter(status__in=(
        OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.PROCESSING,
    )).values_list("amount", flat=True))
    held = ZERO
    try:
        for e in EscrowEntries.objects.filter(payee_entity=entity, status=EscrowEntries.Status.HELD).only("amount", "released_amount", "retained_amount"):
            held += max(e.amount - e.released_amount - e.retained_amount, ZERO)
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Business wallet summary escrow for entity {entity.id}: {e}")

    bal = None
    try:
        b = account_balance(w.entity_account_number)
        bal = str(b) if b is not None else None
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Business wallet summary balance for entity {entity.id}: {e}")

    return {
        "entity": {"id": str(entity.id), "title": entity.title},
        "wallet": {"account_number": w.entity_account_number, "currency": "KES", "status": "ACTIVE"},
        "balance": bal,
        **aggregate(rows, IN_SOURCES, OUT_SOURCES, SOURCE_LABEL),
        "pending": {
            "out": {"amount": str(sum((r["amount"] for r in open_out), ZERO)), "count": len(open_out),
                    "needs_otp": sum(1 for r in open_out if r["status"] == NEEDS_OTP)},
            "in": {"amount": str(sum(ledger_waiting, ZERO)), "count": len(ledger_waiting)},
            "held": str(held),
        },
        "upcoming": _upcoming(entity),
    }


def activity(user, data):
    entity, w = _context(user, data or {})
    since, until = date_window(data or {})
    return paginate(_entries(entity, w, since, until), data or {}, SOURCE_LABEL)
