# payments/utils/my_jambopay_accounts.py
#
# "My JamboPay accounts" on the profile: every JamboPay account held on the signed-in person's
# OWN phone numbers (GET /wallet/account?phoneNumber=…, through
# payments/utils/jambopay_tenant_profile.fetch_by_phone).
#
# Rules:
# - The numbers come from the server only, never from the app: the account phone once
#   confirmed (Users.phone_verified_at) and the additional phones confirmed by SMS code
#   (authentication.UserPhones.verified_at). JamboPay answers for any number with WaziPOS's
#   platform token, so a number sent by the app would expose other people's wallets.
# - The ID number is masked to its last 3 digits, only the year of birth is given, and the
#   response is never logged.
# - Each answer is kept in Redis for 60 s per person, so reopening the profile doesn't spend
#   the JamboPay rate limit that payments share.
# - Only what WaziPOS ties to THIS person is named (their WaziPOS wallet, collection wallets they
#   hold); other people's links are never shown. Accounts JamboPay opened under another
#   partner (its "tenant" is not WaziPOS's profile) are marked as such.
#
# Called by payments/views (action "GetMyJambopayAccounts").

import json
import logging
import time

from django.utils import timezone

from intergrations.jambopay import client as jambopay

log = logging.getLogger(__name__)

CACHE_SECONDS = 60
_TENANT_SECONDS = 6 * 3600
_KEY = "wazipos:my-jambopay-accounts:"
_TENANT_KEY = "wazipos:jambopay-tenant:ids:"


def _r():
    return jambopay._redis()


def _my_numbers(user):
    """[(number, label)] — the person's confirmed phones, account phone first, no repeats."""
    from authentication.models import UserPhones
    from payments.utils.jambopay_tenant_profile import _phone

    out, seen = [], set()
    if getattr(user, "phone_verified_at", None):
        n = _phone(getattr(user, "phone", None))
        if n:
            out.append((n, "Account phone"))
            seen.add(n)
    for row in UserPhones.objects.filter(user=user, verified_at__isnull=False):
        n = _phone(row.phone)
        if n and n not in seen:
            out.append((n, row.label or "Additional phone"))
            seen.add(n)
    return out


def _mine(user):
    """account number -> label, for what WaziPOS ties to this person only."""
    from django.db.models import Q

    from payments.models import EntityPSPCollectionAccount, UserWallets

    mine = {}
    wallet = UserWallets.objects.filter(user=user).exclude(account_number__isnull=True).exclude(account_number="").first()
    if wallet:
        mine[str(wallet.account_number).strip()] = "Your WaziPOS wallet"
    rows = (
        EntityPSPCollectionAccount.objects.filter(account_type="WALLET", is_collection_wallet=True)
        .filter(Q(administrator_id=user.pk) | Q(administrator__isnull=True, owner_id=user.pk))
        .exclude(entity_account_number="")
        .select_related("entity")
    )
    for row in rows:
        title = getattr(row.entity, "title", None) or "your business"
        state = "" if str(row.is_active) == "true" else " (not in use)"
        mine[str(row.entity_account_number).strip()] = f"Collection wallet: {title}{state}"
    return mine


def _wazipos_tenant_ids():
    """{profile id, jpAuthId} of WaziPOS's own JamboPay profile (cached), or an empty set."""
    from payments.utils.jambopay_tenant_profile import tenant_profile

    r = _r()
    key = f"{_TENANT_KEY}{jambopay.credentials_fingerprint()}"
    if r is not None:
        try:
            raw = r.get(key)
            if raw:
                return set(json.loads(raw))
        except Exception:
            pass
    _errors, profile = tenant_profile()
    ids = {str(v) for v in ((profile or {}).get("id"), (profile or {}).get("jp_auth_id")) if v}
    if ids and r is not None:
        try:
            r.set(key, json.dumps(sorted(ids)), ex=_TENANT_SECONDS)
        except Exception:
            pass
    return ids


def _opened_through(row, ours):
    """("WAZIPOS" | "OTHER" | None, partner name) from the account's tenant, when JamboPay sends one."""
    tenant = row.get("tenant") if isinstance(row.get("tenant"), dict) else None
    if not tenant:
        return None, None
    ids = {str(tenant.get(k)) for k in ("id", "jpAuthId") if tenant.get(k)}
    name = " ".join(str(x) for x in (tenant.get("firstName"), tenant.get("lastName")) if x) or None
    if not ids or not ours:
        return None, name
    return ("WAZIPOS" if ids & ours else "OTHER"), name


def _build(user):
    from payments.utils.jambopay_accounts import _dec
    from payments.utils.jambopay_tenant_profile import _mask, fetch_by_phone

    numbers = _my_numbers(user)
    mine = _mine(user)
    try:
        ours = _wazipos_tenant_ids()
    except Exception:  # noqa: BLE001
        ours = set()
    phones, total = [], _dec(0)
    for number, label in numbers:
        errors, rows = fetch_by_phone(number)
        entry = {"phone": number, "label": label, "holder": None, "accounts": [], "error": errors[0] if rows is None and errors else None}
        for r in rows or []:
            p = r.get("profile") if isinstance(r.get("profile"), dict) else {}
            if p and entry["holder"] is None:
                dob = str(p.get("dateOfBirth") or "")
                entry["holder"] = {
                    "first_name": p.get("firstName"),
                    "last_name": p.get("lastName"),
                    "identity_type": p.get("identityType"),
                    "identity_number_masked": _mask(p.get("identityNumber")),
                    "birth_year": dob[:4] if len(dob) >= 4 and dob[:4].isdigit() else None,
                    "email": p.get("email"),
                    "county": p.get("county"),
                    "is_active": p.get("isActive"),
                }
            acc = str(r.get("accountNo") or "").strip()
            current, book = _dec(r.get("currentBalance")), _dec(r.get("bookBalance"))
            opened, partner = _opened_through(r, ours)
            if acc in mine:
                opened = "WAZIPOS"
            total += current
            entry["accounts"].append({
                "account_number": acc,
                "name": r.get("name"),
                "description": r.get("description"),
                "account_type": r.get("accountType"),
                "currency": r.get("currency") or "KES",
                "current_balance": str(current),
                "book_balance": str(book),
                "is_active": bool(r.get("isActive")),
                "is_default": bool(r.get("isDefault")),
                "created": r.get("createdDate"),
                "in_wazipos": mine.get(acc),
                "opened_through": opened,
                "partner": partner if opened == "OTHER" else None,
            })
        entry["accounts"].sort(key=lambda a: (a["in_wazipos"] is None, -float(_dec(a["current_balance"]))))
        phones.append(entry)
    return {
        "phones": phones,
        "count": sum(len(p["accounts"]) for p in phones),
        "total_balance": str(total),
        # The account phone isn't confirmed yet: nothing is looked up on it until it is.
        "phone_unconfirmed": bool(getattr(user, "phone", None)) and not getattr(user, "phone_verified_at", None),
        "checked_at": timezone.localtime().isoformat(),
        "next_check_in": CACHE_SECONDS,
    }


def my_jambopay_accounts(user):
    """The card's data, from the 60-second cache when there is one."""
    r = _r()
    key = f"{_KEY}{user.pk}"
    if r is not None:
        try:
            raw = r.get(key)
            if raw:
                data = json.loads(raw)
                age = time.time() - float(data.pop("_ts", 0))
                return {**data, "cached": True, "next_check_in": max(1, int(CACHE_SECONDS - age))}
        except Exception:
            pass
    data = _build(user)
    if r is not None and not any(p["error"] for p in data["phones"]):
        try:
            r.set(key, json.dumps({**data, "_ts": time.time()}), ex=CACHE_SECONDS)
        except Exception:
            pass
    return {**data, "cached": False}
