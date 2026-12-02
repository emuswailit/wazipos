# payments/utils/jambopay_accounts.py
#
# System super user only (Users.is_superuser): every wallet account WaziPOS holds at
# JamboPay (GET /wallet/accounts, paged), with its balances, next to what WaziPOS has
# linked to that account number:
#   platform accounts from env (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT / _WHITELABEL_ACCOUNT),
#   user wallets (UserWallets), business collection wallets (EntityPSPCollectionAccount,
#   type WALLET), charity wallets (CharityWallets), vehicle wallets (VehicleCollectionAccount).
#
# The report also lists WaziPOS records whose account number JamboPay did not return
# ("missing at JamboPay"). JamboPay's profile identity number and date of birth are
# never passed on: only the holder's name and phone.
#
# Called by payments/views.adminsPaymentsAPIView action "SuperuserGetJambopayAccounts".

from decimal import Decimal, InvalidOperation

from decouple import config

from intergrations.jambopay import client as jambopay

PAGE_SIZE = 100
MAX_PAGES = 100  # 10,000 accounts; stops a paging bug from looping for ever


def _dec(value):
    try:
        return Decimal(str(value if value is not None else 0))
    except (InvalidOperation, ValueError):
        return Decimal("0")


def _person(user):
    if not user:
        return None
    name = f"{getattr(user, 'first_name', '') or ''} {getattr(user, 'last_name', '') or ''}".strip()
    return name or getattr(user, "phone_number", None) or getattr(user, "email", None) or str(user)


def _fetch_all():
    """Returns (error, accounts): every page of GET /wallet/accounts."""
    accounts, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        try:
            res = jambopay.get("/wallet/accounts", params={"pageIndex": page, "pageSize": PAGE_SIZE})
        except Exception as e:
            return f"JamboPay could not be reached ({type(e).__name__}).", accounts
        if res.status_code != 200:
            try:
                body = res.json() or {}
                message = body.get("response_message") or body.get("message") or res.reason
            except ValueError:
                message = res.reason
            if isinstance(message, list):
                message = "; ".join(str(m) for m in message)
            return f"JamboPay answered HTTP {res.status_code}: {message}", accounts
        try:
            body = res.json() or {}
        except ValueError:
            return "JamboPay returned something that is not JSON.", accounts
        rows = body.get("data") if isinstance(body, dict) else body
        rows = rows if isinstance(rows, list) else []
        new = [r for r in rows if isinstance(r, dict) and r.get("id") not in seen]
        for r in new:
            seen.add(r.get("id"))
        accounts.extend(new)
        # A short or repeated page is the last one.
        if len(rows) < PAGE_SIZE or not new:
            return None, accounts
    return None, accounts


def _local_links():
    """account number -> [{"kind", "label", "status"}] for everything WaziPOS has linked."""
    from charities.models import CharityWallets
    from payments.models import EntityPSPCollectionAccount, UserWallets
    from transport.models import VehicleCollectionAccount

    links = {}

    def add(number, kind, label, status=None):
        number = str(number or "").strip()
        if number:
            links.setdefault(number, []).append({"kind": kind, "label": label, "status": status})

    add(config("WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT", default=""), "Platform", "WaziPOS collection account", "ACTIVE")
    add(config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT", default=""), "Platform", "WaziPOS white-label account", "ACTIVE")

    for w in UserWallets.objects.select_related("user").exclude(account_number=None).exclude(account_number=""):
        add(w.account_number, "User wallet", _person(w.user), w.status)

    for a in (
        EntityPSPCollectionAccount.objects.select_related("entity")
        .filter(account_type="WALLET").exclude(entity_account_number="")
    ):
        add(
            a.entity_account_number, "Business wallet",
            getattr(a.entity, "title", None) or a.entity_account_name,
            "ACTIVE" if str(a.is_active).lower() == "true" else "INACTIVE",
        )

    for c in CharityWallets.objects.select_related("charity").exclude(account_number=None).exclude(account_number=""):
        add(c.account_number, "Charity wallet", getattr(c.charity, "title", None), c.status)

    for v in (
        VehicleCollectionAccount.objects.select_related("vehicle", "entity")
        .exclude(account_number=None).exclude(account_number="")
    ):
        reg = getattr(v.vehicle, "registration", None) if v.vehicle_id else None
        owner = getattr(getattr(v, "entity", None), "title", None)
        add(v.account_number, "Vehicle wallet", " · ".join(x for x in (reg, owner) if x) or v.account_name, v.status)

    return links


def jambopay_accounts_report():
    """Returns (errors, report). `report` is sent even with errors when some pages arrived."""
    error, raw = _fetch_all()
    if error and not raw:
        return [error], None

    links = _local_links()
    accounts, total_current, total_book = [], Decimal("0"), Decimal("0")
    returned = set()
    for r in raw:
        number = str(r.get("accountNo") or "").strip()
        returned.add(number)
        profile = r.get("profile") or {}
        tenant = r.get("tenant") or {}
        current, book = _dec(r.get("currentBalance")), _dec(r.get("bookBalance"))
        total_current += current
        total_book += book
        accounts.append({
            "id": r.get("id"),
            "account_number": number,
            "name": r.get("name"),
            "description": r.get("description"),
            "account_type": r.get("accountType"),
            "currency": r.get("currency") or "KES",
            "current_balance": str(current),
            "book_balance": str(book),
            "is_active": bool(r.get("isActive")),
            "is_default": bool(r.get("isDefault")),
            "holder_name": f"{profile.get('firstName') or ''} {profile.get('lastName') or ''}".strip() or None,
            "holder_phone": profile.get("phoneNumber"),
            "tenant": f"{tenant.get('firstName') or ''} {tenant.get('lastName') or ''}".strip() or None,
            "created": r.get("createdDate"),
            "linked_to": links.get(number, []),
        })

    accounts.sort(key=lambda a: _dec(a["current_balance"]), reverse=True)
    missing = [
        {"account_number": number, **link}
        for number, items in links.items() if number not in returned
        for link in items
    ]
    report = {
        "accounts": accounts,
        "missing_at_jambopay": missing,
        "totals": {
            "count": len(accounts),
            "active": sum(1 for a in accounts if a["is_active"]),
            "linked": sum(1 for a in accounts if a["linked_to"]),
            "unlinked": sum(1 for a in accounts if not a["linked_to"]),
            "current_balance": str(total_current),
            "book_balance": str(total_book),
        },
        "partial": bool(error),
    }
    return ([error] if error else []), report
