# payments/utils/db_accounts_admin.py
#
# System super admin: WaziPOS's own records of JamboPay accounts (payments.JambopayAccounts), with
# balances and totals (user request, 2026-12-17). Two lists:
#   ENTITY  business collection wallets, vehicle tills and WaziPOS's own accounts (escrow, collection…)
#   USER    people's own WaziPOS wallets (PERSONAL)
#
# Balances come from JamboPay's list of every account under our tenant
# (jambopay_tenant_live.read_report: one paged run, shared for 5 minutes), never one call per row.
# An account JamboPay doesn't list there has no balance here ("not at JamboPay"); the screen can
# still ask for that one account live (SuperuserCheckJambopayBalance).
#
# Called by payments/views.adminsPaymentsAPIView, action "SuperuserGetDbAccounts".

from decimal import Decimal

from payments.models import JambopayAccounts

SCOPES = {
    "ENTITY": ("BUSINESS", "VEHICLE") + JambopayAccounts.PLATFORM_KINDS,
    "USER": ("PERSONAL",),
}
MAX_ROWS = 5000
# WaziPOS accounts that only matter while in use: an old escrow / collection / default account that
# was replaced is hidden from the current list ("Include disconnected" shows it, tagged "Not in use").
REPLACEABLE_KINDS = ("ESCROW", "PLATFORM_COLLECTION", "PLATFORM_DEFAULT")
LIVE_WAZIPOS_MAX = 10  # WaziPOS accounts JamboPay's tenant list missed: asked one by one (a few calls)


def _dec(v):
    try:
        return Decimal(str(v if v not in (None, "") else 0))
    except Exception:  # noqa: BLE001
        return Decimal("0")


def _name(u):
    if u is None:
        return None
    return " ".join(x for x in (u.first_name, getattr(u, "middle_name", None), u.last_name) if x) or None


def _balances():
    """({account_number: {current, book, active}}, generated_at, errors) from the shared tenant report."""
    from payments.utils.jambopay_tenant_live import read_report

    data = read_report()
    report = data.get("report") or {}
    found = {}
    for a in report.get("accounts") or []:
        number = str(a.get("account_number") or "").strip()
        if number:
            found[number] = {"current": a.get("current_balance"), "book": a.get("book_balance"), "active": a.get("is_active")}
    return found, data.get("generated_at"), list(data.get("errors") or []) + list(report.get("notes") or [])


def _live(number):
    from payments.utils.jambopay_tenant_profile import live_balance

    try:
        _errors, bal = live_balance(number)
    except Exception:  # noqa: BLE001
        return None
    if not bal:
        return None
    current = bal.get("current") or bal.get("available") or bal.get("book")
    return {"current": current, "book": bal.get("book") or current, "active": True}


def db_accounts(scope="ENTITY", q="", status="CURRENT"):
    """(errors, report): {scope, accounts: [...], totals: {...}, balances_at, notes}."""
    from authentication.utils.platform_entity import platform_entity
    from payments.utils.collection import collection_account_or_none, revenue_account_or_none

    scope = str(scope or "ENTITY").upper()
    if scope not in SCOPES:
        return [f"Unknown list: {scope}"], None
    rows = JambopayAccounts.objects.filter(kind__in=SCOPES[scope]).select_related("entity", "holder", "vehicle")
    status = str(status or "CURRENT").upper()
    if status == "CURRENT":
        rows = rows.exclude(status="DISCONNECTED")
    elif status != "ALL":
        rows = rows.filter(status=status)
    rows = list(rows.order_by("kind", "-created")[:MAX_ROWS])

    try:
        found, balances_at, notes = _balances()
    except Exception as e:  # noqa: BLE001 - JamboPay down: still list the accounts
        found, balances_at, notes = {}, None, [f"Balances not read from JamboPay: {type(e).__name__}"]
    platform = platform_entity()
    escrow, own = collection_account_or_none(), revenue_account_or_none()
    in_use = {n for n in (escrow, own) if n}
    if status == "CURRENT":
        rows = [r for r in rows if not (r.kind in REPLACEABLE_KINDS and str(r.account_number or "").strip() not in in_use)]
    live_left = LIVE_WAZIPOS_MAX

    out, q = [], str(q or "").strip().lower()
    total_current = total_book = Decimal("0")
    with_balance = 0
    for r in rows:
        number = str(r.account_number or "").strip()
        entity = r.entity
        holder = _name(r.holder)
        roles = []
        if number and number == escrow:
            roles.append("WaziPOS escrow (in use)")
        if number and number == own:
            roles.append("WaziPOS collection (in use)")
        if r.kind in REPLACEABLE_KINDS and number not in in_use:
            roles.append("Not in use")
        row = {
            "id": str(r.pk),
            "kind": r.kind,
            "kind_label": r.get_kind_display(),
            "status": r.status,
            "status_label": r.get_status_display(),
            "account_number": number or None,
            "account_name": r.account_name or None,
            "phone": str(r.phone) if r.phone else None,
            "holder": holder,
            "entity": {"id": str(entity.pk), "title": entity.title, "entity_type": entity.entity_type} if entity else None,
            "vehicle": str(r.vehicle) if r.vehicle_id else None,
            "wazipos": r.kind in JambopayAccounts.PLATFORM_KINDS or bool(platform and r.entity_id == platform.pk),
            "roles": roles,
            "note": r.note,
            "created": r.created.isoformat() if r.created else None,
            "balance": None,
        }
        if q and not any(q in str(v or "").lower() for v in (
                number, row["account_name"], row["phone"], holder, entity.title if entity else None, row["vehicle"], r.kind)):
            continue
        b = found.get(number) if number else None
        if b is None and number and row["wazipos"] and live_left > 0:
            # JamboPay's tenant list can stop at 10 accounts: ask for WaziPOS's own ones directly.
            live_left -= 1
            b = _live(number)
        if b is not None:
            row["balance"] = {"current": str(_dec(b["current"])), "book": str(_dec(b["book"])), "active": bool(b["active"])}
            total_current += _dec(b["current"])
            total_book += _dec(b["book"])
            with_balance += 1
        out.append(row)

    return [], {
        "scope": scope,
        "accounts": out,
        "totals": {
            "count": len(out),
            "with_balance": with_balance,
            "not_at_jambopay": sum(1 for a in out if a["account_number"] and a["balance"] is None),
            "current_balance": str(total_current),
            "book_balance": str(total_book),
        },
        "balances_at": balances_at,
        "notes": notes,
        "truncated": len(rows) >= MAX_ROWS,
    }


# ---------------------------------------------------------------- one account: last 20 in / 20 out (display only)

LIMIT = 20


def _iso(v):
    return v.isoformat() if v else None


def _pay_ins(row, number):
    from payments.models import OrderPayouts, PayInRoutes, UserWalletTransactions

    out = []
    for r in PayInRoutes.objects.filter(account_to=number).order_by("-created")[:LIMIT]:
        out.append({"id": f"in-{r.id}", "what": {"WALLET": "Paid from a wallet", "PAYBILL": "Paybill", "STK": "Mobile money"}.get(r.channel, r.channel or "Pay-in"),
                    "detail": (r.order_kind or "").replace("_", " ").title() or r.get_route_display(), "amount": str(r.amount) if r.amount is not None else None,
                    "status": r.status, "reference": r.reference, "created": _iso(r.created)})
    for p in OrderPayouts.objects.filter(wallet_number=number).order_by("-created")[:LIMIT]:
        out.append({"id": f"po-{p.id}", "what": "Paid in by WaziPOS", "detail": f"{p.get_payee_kind_display()} · {p.order_reference or ''}".strip(" ·"),
                    "amount": str(p.amount), "status": p.status, "reference": p.reference_number, "created": _iso(p.paid_at or p.created)})
    if row is not None and row.kind == "PERSONAL":
        for t in UserWalletTransactions.objects.filter(wallet=row, kind=UserWalletTransactions.Kind.TOPUP).order_by("-created")[:LIMIT]:
            out.append({"id": f"tu-{t.id}", "what": "Top-up", "detail": None, "amount": str(t.amount), "status": t.status,
                        "reference": t.reference_number, "created": _iso(t.created)})
    return out


def _payouts(row, number):
    from django.db.models import Q

    from payments.models import EntityWalletPayouts, JambopayAccountPayouts, OrderPayouts, UserWalletTransactions
    from payments.utils.collection import collection_account_or_none

    out = []
    for p in JambopayAccountPayouts.objects.filter(account_number=number).order_by("-created")[:LIMIT]:
        out.append({"id": f"ap-{p.id}", "what": "Payout", "detail": p.destination_name or p.destination_number, "amount": str(p.amount),
                    "status": p.status, "reference": p.reference_number, "created": _iso(p.created)})
    if row is not None and row.kind == "PERSONAL":
        for t in UserWalletTransactions.objects.filter(wallet=row).exclude(kind=UserWalletTransactions.Kind.TOPUP).order_by("-created")[:LIMIT]:
            out.append({"id": f"wt-{t.id}", "what": {"PAYOUT": "Payout", "PURCHASE": "Paid from wallet"}.get(t.kind, t.kind),
                        "detail": t.destination_name or t.destination_number, "amount": str(t.amount), "status": t.status,
                        "reference": t.reference_number, "created": _iso(t.created)})
    if row is not None and row.kind == "BUSINESS":
        for p in EntityWalletPayouts.objects.filter(wallet=row).order_by("-created")[:LIMIT]:
            out.append({"id": f"bp-{p.id}", "what": "Business payout", "detail": p.destination_name or p.destination_number,
                        "amount": str(p.amount), "status": p.status, "reference": p.reference_number, "created": _iso(p.created)})
    # WaziPOS payouts leaving this account (escrow releases, commissions, settlements…).
    source = Q(source_account=number)
    if number == collection_account_or_none():
        source |= Q(source_account="") | Q(source_account__isnull=True)  # no source given = the escrow in use
    if row is None or row.kind in JambopayAccounts.PLATFORM_KINDS or row.kind == "BUSINESS":
        for p in OrderPayouts.objects.filter(source).select_related("payee_entity", "payee_user").order_by("-created")[:LIMIT]:
            payee = p.payee_entity.title if p.payee_entity_id else _name(p.payee_user)
            out.append({"id": f"op-{p.id}", "what": p.get_payee_kind_display(), "detail": " · ".join(x for x in (payee, p.order_reference) if x),
                        "amount": str(p.amount), "status": p.status, "reference": p.reference_number, "created": _iso(p.created)})
    return out


def account_activity(account_id):
    """(errors, report) for one JambopayAccounts row: {account, pay_ins[≤20], payouts[≤20], unread}. Display only."""
    from django.db import transaction

    row = JambopayAccounts.objects.filter(id=str(account_id or "") or None).select_related("entity", "holder").first()
    if row is None:
        return ["Account not found"], None
    number = str(row.account_number or "").strip()
    report = {
        "account": {"id": str(row.pk), "kind_label": row.get_kind_display(), "status": row.status, "account_number": number or None,
                    "account_name": row.account_name or None, "holder": _name(row.holder),
                    "entity": row.entity.title if row.entity_id else None},
        "pay_ins": [], "payouts": [], "unread": [],
    }
    if not number:
        return [], report
    for key, read in (("pay_ins", _pay_ins), ("payouts", _payouts)):
        try:
            with transaction.atomic():
                items = read(row, number)
        except Exception as e:  # noqa: BLE001 - one unreadable table never hides the rest
            from utils.logging import create_log

            create_log("error", f"Account activity {key} for {row.pk}: {type(e).__name__}: {str(e)[:160]}")
            report["unread"].append(key.replace("_", "-"))
            continue
        items.sort(key=lambda x: x["created"] or "", reverse=True)
        report[key] = items[:LIMIT]
    return [], report
