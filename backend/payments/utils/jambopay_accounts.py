# payments/utils/jambopay_accounts.py
#
# System super user only (Users.is_superuser): every wallet account WaziPOS holds at
# JamboPay (GET /wallet/accounts, paged), with its balances, next to what WaziPOS has
# linked to that account number:
#   platform accounts from env (WAZIPOS_JAMBOPAY_COLLECTION / _PAYOUT / _WHITELABEL / _IPRS_ACCOUNT),
#   user wallets (UserWallets), business collection wallets (EntityPSPCollectionAccount,
#   type WALLET), charity wallets (CharityWallets), vehicle wallets (VehicleCollectionAccount).
#
# The report also lists WaziPOS records whose account number JamboPay did not return
# ("missing at JamboPay"). JamboPay's profile identity number and date of birth are
# never passed on: only the holder's name and phone.
#
# Called by payments/views.adminsPaymentsAPIView action "SuperuserGetJambopayAccounts".

import logging
from decimal import Decimal, InvalidOperation

from decouple import config
from django.db import transaction

from intergrations.jambopay import client as jambopay

log = logging.getLogger(__name__)

PAGE_SIZE = 100   # asked for; JamboPay may use its own (10 by default) and says so in "pageSize"
MAX_PAGES = 300   # stops a paging bug from looping for ever (the list is then marked partial)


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


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


# Query-string names JamboPay might use for paging, tried in this order. The first one
# whose page 2 brings accounts page 1 didn't is remembered in Redis for a day ("none"
# when JamboPay ignores them all), so the probing costs a few calls once, not every run.
PAGING_STYLES = {
    "pageIndex": lambda page, size: {"pageIndex": page, "pageSize": size},
    "pageNumber": lambda page, size: {"pageNumber": page, "pageSize": size},
    "page": lambda page, size: {"page": page, "pageSize": size},
    "page-size": lambda page, size: {"page": page, "size": size},
    "pageNo": lambda page, size: {"pageNo": page, "pageSize": size},
    "skip-take": lambda page, size: {"skip": (page - 1) * size, "take": size},
}
_STYLE_BASE = "wazipos:jambopay-accounts:paging-style"


def _style_key():
    return f"{_STYLE_BASE}:{jambopay.credentials_fingerprint()}"  # per JamboPay client
_STYLE_TTL = 24 * 3600


def _remembered_style():
    r = jambopay._redis()
    if r is None:
        return None
    try:
        raw = r.get(_style_key())
        return (raw.decode() if isinstance(raw, bytes) else raw) or None
    except Exception:
        return None


def _remember_style(style):
    r = jambopay._redis()
    if r is not None:
        try:
            r.set(_style_key(), style, ex=_STYLE_TTL)
        except Exception:
            pass


def _get_page(style, page, size):
    """Returns (error, body, rows) for one page."""
    try:
        # Generous slot wait: a read paging through many pages under the shared rate limit.
        res = jambopay.get("/wallet/accounts", params=PAGING_STYLES[style](page, size), wait_up_to=10)
    except Exception as e:
        return f"JamboPay could not be reached ({type(e).__name__}).", None, []
    if res.status_code != 200:
        try:
            body = res.json() or {}
            message = body.get("response_message") or body.get("message") or res.reason
        except ValueError:
            message = res.reason
        if isinstance(message, list):
            message = "; ".join(str(m) for m in message)
        return f"JamboPay answered HTTP {res.status_code}: {message}", None, []
    try:
        body = res.json() or {}
    except ValueError:
        return "JamboPay returned something that is not JSON.", None, []
    rows = body.get("data") if isinstance(body, dict) else body
    rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    return None, (body if isinstance(body, dict) else {}), rows


def _key(row):
    return row.get("id") or row.get("accountNo")


def _fetch_all():
    """
    Returns (error, accounts): every account GET /wallet/accounts gives.

    The response says {"pageIndex", "pageSize", "count", "data"}. A page is the last one
    when it holds fewer rows than the page size JamboPay itself reports (it may ignore the
    size we ask for and send 10) or is empty. When page 2 only repeats page 1, JamboPay
    ignored our paging names: the other PAGING_STYLES are tried once. When it ignores them
    all, its one answer is the whole list (it then returns every account on the profile).
    """
    remembered = _remembered_style()
    if remembered in PAGING_STYLES:
        return _page_through(remembered)
    if remembered == "none":
        error, body, rows = _get_page("pageIndex", 1, PAGE_SIZE)
        if error:
            return error, []
        return _full_page_note(body, rows), _unique(rows)

    # Not known yet: page 1 tells us the page size JamboPay really uses.
    error, body, first = _get_page("pageIndex", 1, PAGE_SIZE)
    if error:
        return error, []
    size = _int(body.get("pageSize")) or PAGE_SIZE
    if len(first) < size:
        return None, _unique(first)  # everything fits on one page; nothing to learn yet
    first_keys = {_key(r) for r in first}
    # Which paging names bring different accounts on page 2 (asked at JamboPay's own size)?
    for style in PAGING_STYLES:
        error, _body, rows = _get_page(style, 2, size)
        if error:
            return error, _unique(first)
        if any(_key(r) not in first_keys for r in rows):
            _remember_style(style)
            log.info("JamboPay /wallet/accounts pages with %s", style)
            return _page_through(style)
    _remember_style("none")
    log.info("JamboPay /wallet/accounts ignores paging: one answer is the whole list")
    return _full_page_note(body, first), _unique(first)


def _full_page_note(body, rows):
    """JamboPay doesn't page this list. A full page may mean there are more we can't reach."""
    size = _int(body.get("pageSize")) or PAGE_SIZE
    if len(rows) < size:
        return None
    return (f"Note: JamboPay returned exactly {len(rows)} accounts (one full page) and doesn't page this list, "
            f"so if the profile has more than {len(rows)} accounts the rest aren't shown.")


def _unique(rows):
    seen, out = set(), []
    for r in rows:
        if _key(r) not in seen:
            seen.add(_key(r))
            out.append(r)
    return out


def _page_through(style):
    """Every page with known-good paging names. Returns (error, accounts)."""
    accounts, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        error, body, rows = _get_page(style, page, PAGE_SIZE)
        if error:
            return error, accounts
        new = [r for r in rows if _key(r) not in seen]
        if rows and not new:
            return (f"JamboPay sent an earlier page again instead of page {page}; only the first "
                    f"{len(accounts)} accounts are shown."), accounts
        for r in new:
            seen.add(_key(r))
        accounts.extend(new)
        if not rows or len(rows) < (_int(body.get("pageSize")) or PAGE_SIZE):
            return None, accounts
    return f"Stopped after {MAX_PAGES} pages; there may be more accounts.", accounts


def _user_wallets(add):
    from payments.models import UserWallets

    for w in UserWallets.objects.select_related("user").exclude(account_number=None).exclude(account_number=""):
        add(w.account_number, "User wallet", _person(w.user), w.status)


def _business_wallets(add):
    from payments.models import EntityPSPCollectionAccount

    for a in (
        EntityPSPCollectionAccount.objects.select_related("entity")
        .filter(account_type="WALLET").exclude(entity_account_number="")
    ):
        add(
            a.entity_account_number, "Business wallet",
            getattr(a.entity, "title", None) or a.entity_account_name,
            "ACTIVE" if str(a.is_active).lower() == "true" else "INACTIVE",
        )


def _charity_wallets(add):
    from charities.models import CharityWallets

    for c in CharityWallets.objects.select_related("charity").exclude(account_number=None).exclude(account_number=""):
        add(c.account_number, "Charity wallet", getattr(c.charity, "title", None), c.status)


def _vehicle_wallets(add):
    from transport.models import VehicleCollectionAccount

    for v in (
        VehicleCollectionAccount.objects.select_related("vehicle", "entity")
        .exclude(account_number=None).exclude(account_number="")
    ):
        reg = getattr(v.vehicle, "registration", None) if v.vehicle_id else None
        owner = getattr(getattr(v, "entity", None), "title", None)
        add(v.account_number, "Vehicle wallet", " · ".join(x for x in (reg, owner) if x) or v.account_name, v.status)


_SOURCES = (
    ("user wallets", _user_wallets),
    ("business wallets", _business_wallets),
    ("charity wallets", _charity_wallets),
    ("vehicle wallets", _vehicle_wallets),
)


def _local_links():
    """
    Returns (links, problems): account number -> [{"kind", "label", "status"}] for
    everything WaziPOS has linked, and a line per source that could not be read (one
    failing table, e.g. a migration not yet run, never hides the JamboPay balances).
    """
    links, problems = {}, []

    def add(number, kind, label, status=None):
        number = str(number or "").strip()
        if number:
            links.setdefault(number, []).append({"kind": kind, "label": label, "status": status})

    # WaziPOS's own accounts on its JamboPay profile (backend/.env).
    for key, label in (
        ("WAZIPOS_SYSTEM_TILL", "WaziPOS system till (all pay-ins, payouts leave from it)"),
        ("WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT", "WaziPOS collection account (tokens in; agent network commissions and bonuses out)"),
        ("WAZIPOS_JAMBOPAY_PAYOUT_ACCOUNT", "WaziPOS payout account"),
        ("WAZIPOS_JAMBOPAY_DEFAULT_ACCOUNT", "WaziPOS profile default account"),
        ("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT", "WaziPOS white-label account"),
        ("WAZIPOS_JAMBOPAY_IPRS_ACCOUNT", "WaziPOS IPRS account"),
    ):
        add(config(key, default=""), "Platform", label, "ACTIVE")

    for name, read in _SOURCES:
        try:
            with transaction.atomic():  # a failed query must not poison the request's transaction
                read(add)
        except Exception as e:
            log.exception("JamboPay accounts report: could not read %s", name)
            text = str(e)
            if type(e).__name__ == "ProgrammingError" and "does not exist" in text:
                # e.g. relation "charities_charitywallets" does not exist: that app's migrations haven't run.
                table = text.split('"')[1] if text.count('"') >= 2 else "its table"
                problems.append(
                    f"Skipped {name}: {table} isn't in the database yet (run that app's migrations on the server)."
                )
            else:
                problems.append(f"Could not read {name} ({type(e).__name__}: {text[:160]})")
    return links, problems


def jambopay_accounts_report():
    """Returns (errors, report). `report` is sent even with errors when some pages arrived."""
    error, raw = _fetch_all()
    if error and not raw:
        return [error], None

    links, problems = _local_links()
    accounts, total_current, total_book = [], Decimal("0"), Decimal("0")
    returned = set()
    for r in raw:
        if not isinstance(r, dict):
            continue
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
        # A "Note:" is information (the list may be capped by JamboPay), not a failed page.
        "partial": bool(error) and not str(error).startswith("Note:"),
    }
    return ([error] if error else []) + problems, report
