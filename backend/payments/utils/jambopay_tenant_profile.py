# payments/utils/jambopay_tenant_profile.py
#
# System super user only (Users.is_superuser): the main tenant's own JamboPay profile, the
# profile WaziPOS's credentials belong to (GET {JAMBOPAY_BASE_URL}/wallet/profile, with the
# platform token from intergrations/jambopay/client). Shown on /jambopayProfile.
#
# As in payments/utils/jambopay_accounts.py, the identity number and date of birth are never
# passed on in full: the ID is masked to its last 3 digits and only the year of birth is given.
# The response is never logged (it holds personal details).
#
# Called by payments/views.adminsPaymentsAPIView action "SuperuserGetJambopayTenantProfile".

from intergrations.jambopay import client as jambopay


def _mask(value, keep=3):
    v = str(value or "").strip()
    return ("•" * max(0, len(v) - keep) + v[-keep:]) if v else None


def tenant_profile():
    """(errors, profile) for the platform's own JamboPay profile."""
    try:
        res = jambopay.get("/wallet/profile")
    except Exception as e:  # noqa: BLE001
        return [f"JamboPay could not be reached ({type(e).__name__})"], None
    if getattr(res, "status_code", 0) != 200:
        try:
            body = res.json() or {}
            message = body.get("message") if isinstance(body, dict) else None
        except Exception:  # noqa: BLE001
            message = None
        if isinstance(message, list):
            message = "; ".join(str(m) for m in message)
        return [message or f"JamboPay answered {getattr(res, 'status_code', '?')}"], None
    try:
        p = res.json() or {}
    except Exception:  # noqa: BLE001
        return ["JamboPay sent an unreadable profile"], None
    if not isinstance(p, dict):
        return ["JamboPay sent an unreadable profile"], None
    dob = str(p.get("dateOfBirth") or "")
    return [], {
        "id": p.get("id"),
        "first_name": p.get("firstName"),
        "last_name": p.get("lastName"),
        "identity_type": p.get("identityType"),
        "identity_number_masked": _mask(p.get("identityNumber")),
        "birth_year": dob[:4] if len(dob) >= 4 and dob[:4].isdigit() else None,
        "gender": p.get("gender"),
        "phone": p.get("phoneNumber"),
        "email": p.get("email"),
        "county": p.get("county"),
        "physical_address": p.get("physicalAddress"),
        "jp_auth_id": p.get("jpAuthId"),
        "is_active": p.get("isActive"),
        "created": p.get("createdDate"),
        "modified": p.get("modifiedDate"),
        "created_by": p.get("createdBy"),
        "modified_by": p.get("modifiedBy"),
    }


# ---------------------------------------------------------------- the tenant's accounts

PAGE_SIZE = 100
MAX_PAGES = 300


def _page(path, page, size):
    """(error, body, rows) for one page of a paged JamboPay list."""
    try:
        res = jambopay.get(path, params={"pageIndex": page, "pageSize": size}, wait_up_to=10)
    except Exception as e:  # noqa: BLE001
        return f"JamboPay could not be reached ({type(e).__name__}).", {}, []
    if getattr(res, "status_code", 0) != 200:
        try:
            body = res.json() or {}
            message = body.get("message") if isinstance(body, dict) else None
        except Exception:  # noqa: BLE001
            message = None
        if isinstance(message, list):
            message = "; ".join(str(m) for m in message)
        return f"JamboPay answered HTTP {getattr(res, 'status_code', '?')}: {message or 'no details'}", {}, []
    try:
        body = res.json() or {}
    except Exception:  # noqa: BLE001
        return "JamboPay returned something that is not JSON.", {}, []
    rows = body.get("data") if isinstance(body, dict) else body
    rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    return None, (body if isinstance(body, dict) else {}), rows


def tenant_accounts():
    """
    (errors, report) for every account under the main tenant: GET /wallet/accounts/tenant/{jpAuthId},
    paged with pageIndex / pageSize. The jpAuthId comes from the tenant's own profile (GET /wallet/profile),
    never from the caller. Each account carries what WaziPOS links its number to
    (payments/utils/jambopay_accounts._local_links).
    """
    from payments.utils.jambopay_accounts import _dec, _local_links

    errors, profile = tenant_profile()
    if profile is None:
        return errors, None
    auth_id = str(profile.get("jp_auth_id") or "").strip()
    if not auth_id:
        return ["The JamboPay profile has no jpAuthId"], None
    path = f"/wallet/accounts/tenant/{auth_id}"

    raw, seen, notes = [], set(), []
    for page in range(1, MAX_PAGES + 1):
        error, body, rows = _page(path, page, PAGE_SIZE)
        if error:
            if not raw:
                return [error], None
            notes.append(error)
            break
        new = [r for r in rows if (r.get("id") or r.get("accountNo")) not in seen]
        if rows and not new:
            if page == 2 and len(rows) >= len(raw):
                notes.append(f"JamboPay doesn't page this list: it returned the same {len(raw)} accounts again, so more may exist.")
            break
        for r in new:
            seen.add(r.get("id") or r.get("accountNo"))
        raw.extend(new)
        size = body.get("pageSize")
        try:
            size = int(size) if size else PAGE_SIZE
        except (TypeError, ValueError):
            size = PAGE_SIZE
        if not rows or len(rows) < size:
            break
    else:
        notes.append(f"Stopped after {MAX_PAGES} pages; there may be more accounts.")

    try:
        links, _problems = _local_links()
    except Exception:  # noqa: BLE001
        links = {}
    accounts, total_current, total_book = [], _dec(0), _dec(0)
    for r in raw:
        number = str(r.get("accountNo") or "").strip()
        current, book = _dec(r.get("currentBalance")), _dec(r.get("bookBalance"))
        total_current += current
        total_book += book
        holder = r.get("profile") if isinstance(r.get("profile"), dict) else {}
        accounts.append({
            "id": r.get("id"),
            "phone": str(holder.get("phoneNumber") or r.get("phoneNumber") or "").strip() or None,
            "holder": " ".join(str(x) for x in (holder.get("firstName"), holder.get("lastName")) if x) or None,
            "account_number": number,
            "name": r.get("name"),
            "description": r.get("description"),
            "account_type": r.get("accountType"),
            "currency": r.get("currency") or "KES",
            "current_balance": str(current),
            "book_balance": str(book),
            "is_active": bool(r.get("isActive")),
            "is_default": bool(r.get("isDefault")),
            "created": r.get("createdDate"),
            "linked_to": links.get(number, []),
        })
    accounts.sort(key=lambda a: _dec(a["current_balance"]), reverse=True)
    return [], {
        "jp_auth_id": auth_id,
        "accounts": accounts,
        "totals": {
            "count": len(accounts),
            "active": sum(1 for a in accounts if a["is_active"]),
            "linked": sum(1 for a in accounts if a["linked_to"]),
            "current_balance": str(total_current),
            "book_balance": str(total_book),
        },
        "notes": notes,
    }


# ---------------------------------------------------------------- one holder's accounts by phone

def _phone(value):
    """2547XXXXXXXX / 2541XXXXXXXX from what the caller sent, or None."""
    digits = "".join(ch for ch in str(value or "") if ch.isdigit())
    if digits.startswith("0") and len(digits) == 10:
        digits = "254" + digits[1:]
    elif len(digits) == 9 and digits[0] in "17":
        digits = "254" + digits
    return digits if len(digits) == 12 and digits.startswith("254") and digits[3] in "17" else None


def fetch_by_phone(number):
    """(errors, rows) — JamboPay's raw account rows for one normalised number (GET /wallet/account?phoneNumber=…), or rows None."""
    try:
        res = jambopay.get("/wallet/account", params={"phoneNumber": number}, wait_up_to=10)
    except Exception as e:  # noqa: BLE001
        return [f"JamboPay could not be reached ({type(e).__name__})"], None
    if getattr(res, "status_code", 0) != 200:
        try:
            body = res.json() or {}
            message = body.get("message") if isinstance(body, dict) else None
        except Exception:  # noqa: BLE001
            message = None
        if isinstance(message, list):
            message = "; ".join(str(m) for m in message)
        return [message or f"JamboPay answered {getattr(res, 'status_code', '?')}"], None
    try:
        body = res.json()
    except Exception:  # noqa: BLE001
        return ["JamboPay sent an unreadable answer"], None
    rows = body
    if isinstance(body, dict):
        rows = body.get("data") if isinstance(body.get("data"), list) else body.get("accounts")
        if rows is None and (body.get("accountNo") or body.get("id")):
            rows = [body]
    rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    return [], rows


def accounts_by_phone(phone):
    """
    (errors, report) for GET /wallet/account?phoneNumber=<phone>: every JamboPay account held on
    that number with its holder's profile. As above, identity numbers are masked to their last
    3 digits and only the year of birth is given; the response is never logged.
    """
    from payments.utils.jambopay_accounts import _dec, _local_links

    number = _phone(phone)
    if not number:
        return ["Give a Kenyan mobile number (2547XXXXXXXX or 07XXXXXXXX)"], None
    errors, rows = fetch_by_phone(number)
    if rows is None:
        return errors, None

    try:
        links, _problems = _local_links()
    except Exception:  # noqa: BLE001
        links = {}
    holder, accounts = None, []
    for r in rows:
        p = r.get("profile") if isinstance(r.get("profile"), dict) else {}
        if p and holder is None:
            dob = str(p.get("dateOfBirth") or "")
            holder = {
                "id": p.get("id"),
                "first_name": p.get("firstName"),
                "last_name": p.get("lastName"),
                "identity_type": p.get("identityType"),
                "identity_number_masked": _mask(p.get("identityNumber")),
                "birth_year": dob[:4] if len(dob) >= 4 and dob[:4].isdigit() else None,
                "gender": p.get("gender"),
                "phone": p.get("phoneNumber"),
                "email": p.get("email"),
                "county": p.get("county"),
                "is_active": p.get("isActive"),
                "created": p.get("createdDate"),
            }
        acc = str(r.get("accountNo") or "").strip()
        accounts.append({
            "id": r.get("id"),
            "account_number": acc,
            "name": r.get("name"),
            "description": r.get("description"),
            "account_type": r.get("accountType"),
            "currency": r.get("currency") or "KES",
            "current_balance": str(_dec(r.get("currentBalance"))),
            "book_balance": str(_dec(r.get("bookBalance"))),
            "is_active": bool(r.get("isActive")),
            "is_default": bool(r.get("isDefault")),
            "created": r.get("createdDate"),
            "modified": r.get("modifiedDate"),
            "linked_to": links.get(acc, []),
        })
    return [], {"phone": number, "holder": holder, "accounts": accounts}


# ---------------------------------------------------------------- one account's live balance

def live_balance(account_no):
    """
    (errors, balance) for one account, asked of JamboPay now (POST /wallet/balance), never cached:
    {"account_number", "available", "current", "book", "currency", "checked_at"}; a figure JamboPay
    didn't send is None.
    """
    from django.utils import timezone

    from payments.utils.jambopay_accounts import _dec
    from payments.utils.user_wallets import WalletError, _jambopay

    number = "".join(ch for ch in str(account_no or "") if ch.isdigit())
    if not number:
        return ["Give an account number"], None
    try:
        status, body = _jambopay("POST", "/wallet/balance", json_body={"accountNo": number})
    except WalletError as e:
        return [str(e)], None
    if not 200 <= int(status or 0) < 300 or not isinstance(body, dict):  # JamboPay answers 201 here
        message = body.get("message") if isinstance(body, dict) else None
        if isinstance(message, list):
            message = "; ".join(str(m) for m in message)
        return [message or f"JamboPay answered {status}"], None
    if isinstance(body.get("data"), dict):
        body = {**body, **body["data"]}

    def pick(*keys):
        for key in keys:
            if body.get(key) is not None:
                return str(_dec(body[key]))
        return None

    balance = {
        "account_number": number,
        "available": pick("availableBalance", "available", "balance"),
        "current": pick("currentBalance"),
        "book": pick("bookBalance"),
        "currency": body.get("currency") or "KES",
        "checked_at": timezone.localtime().isoformat(),
    }
    if not any(balance[k] for k in ("available", "current", "book")):
        return ["JamboPay didn't return a balance for this account"], None
    return [], balance
