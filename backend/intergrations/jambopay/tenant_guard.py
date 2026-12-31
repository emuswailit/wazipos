# intergrations/jambopay/tenant_guard.py — are new JamboPay accounts opened under OUR tenant?
#
# CREATE PROFILE ACCOUNT (POST /wallet/account) takes the "Tenant account number" as accountNo:
# WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT in backend/.env. A wrong number that JamboPay accepts opens
# people's wallets under somebody else's tenant, which WaziPOS then can't pay out of. client.request
# calls before() and after() on EVERY such request, whichever code made it:
#
#   before()  nothing is sent when the number is blank, is not the one in .env, or JamboPay says it
#             is held by another profile than the one our credentials sign in to. An unclear answer
#             never stops a wallet: it is asked again shortly.
#   after()   a reply that names another tenant alerts the admin; the new account is kept. A reply
#             that hands back one of WaziPOS's own accounts is refused.
#
# `python manage.py check_tenant_account` runs the same check by hand. Never logs personal details.

import json

from decouple import config

KEY = "WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"
OWN = (
    ("WAZIPOS_SYSTEM_TILL", "system till"),
    ("WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT", "collection account"),
    ("WAZIPOS_JAMBOPAY_PAYOUT_ACCOUNT", "payout account"),
    ("WAZIPOS_JAMBOPAY_IPRS_ACCOUNT", "IPRS account"),
)
REFUSED = "New wallets can't be opened just now. WaziPOS has been told; please try again later."
OK_TTL, UNSURE_TTL, WRONG_TTL = 6 * 3600, 300, 300
OK, UNSURE, WRONG = "OK", "UNSURE", "WRONG"


def _env(key):
    return str(config(key, default="") or "").strip()


def is_open_account(method, path):
    return method == "POST" and path.split("?")[0].rstrip("/") == "/wallet/account"


def _body(kwargs):
    body = kwargs.get("json") or kwargs.get("data") or {}
    if isinstance(body, (str, bytes)):
        try:
            body = json.loads(body)
        except ValueError:
            body = {}
    return body if isinstance(body, dict) else {}


def _alert(problem, key, ttl):
    """Log it, and email the super admin at most once per `ttl` seconds for the same problem."""
    from intergrations.jambopay import client

    client._log("error", f"tenant account: {problem}")
    seen = f"{client._PREFIX}tenant_alert:{client.credentials_fingerprint()}:{key}"
    if client._rget(seen):
        return
    client._rset(seen, "1", ttl)
    client._alert_admin("", "WaziPOS: check the JamboPay tenant account", f"{problem}\n\nThe setting is {KEY} in backend/.env. "
                        "Check it with: python manage.py check_tenant_account")


def _ids(profile):
    """What identifies a JamboPay profile: (its ids, last 9 digits of its phone)."""
    p = profile if isinstance(profile, dict) else {}
    digits = "".join(ch for ch in str(p.get("phoneNumber") or "") if ch.isdigit())
    return {k: str(p[k]).strip() for k in ("jpAuthId", "id") if p.get(k)}, digits[-9:]


def _same(a, b):
    """True / False when two profiles are surely the same / surely different, else None."""
    (ids_a, phone_a), (ids_b, phone_b) = _ids(a), _ids(b)
    shared = [k for k in ids_a if k in ids_b]
    if any(ids_a[k] == ids_b[k] for k in shared) or (phone_a and phone_a == phone_b):
        return True
    return False if phone_a and phone_b else None


def _get(path, **params):
    from intergrations.jambopay import client

    try:
        res = client.get(path, params=params or None, wait_up_to=5)
        return res.json() if client._ok(res) else None
    except Exception:  # noqa: BLE001 - unreadable = unsure
        return None


def our_profile():
    """The profile our credentials sign in to (GET /wallet/profile), or None. Only what identifies it is cached."""
    from intergrations.jambopay import client

    key = f"{client._PREFIX}tenant_profile:{client.credentials_fingerprint()}"
    try:
        return json.loads(client._rget(key) or "") or None
    except ValueError:
        pass
    body = _get("/wallet/profile")
    if not isinstance(body, dict):
        return None
    mine = {k: body[k] for k in ("jpAuthId", "id", "phoneNumber") if body.get(k)}
    if mine:
        client._rset(key, json.dumps(mine), OK_TTL)
    return mine or None


def check(fresh=False):
    """(OK | UNSURE | WRONG, what was found) for the tenant account in .env. Remembered for a while."""
    from intergrations.jambopay import client

    number = _env(KEY)
    if not number:
        return WRONG, f"{KEY} is blank"
    key = f"{client._PREFIX}tenant_check:{client.credentials_fingerprint()}:{number}"
    if fresh:
        client._rdel(key, f"{client._PREFIX}tenant_profile:{client.credentials_fingerprint()}")
    else:
        try:
            state, found = json.loads(client._rget(key) or "")
            return state, found
        except ValueError:
            pass
    state, found = _ask(number)
    client._rset(key, json.dumps([state, found]), {OK: OK_TTL, WRONG: WRONG_TTL}.get(state, UNSURE_TTL))
    return state, found


def _ask(number):
    mine = our_profile()
    if not mine:
        return UNSURE, "JamboPay did not say which profile our credentials belong to"
    body = _get("/wallet/account", accountNo=number)
    if isinstance(body, dict):
        rows = body.get("data") if isinstance(body.get("data"), list) else [body]
    else:
        rows = body if isinstance(body, list) else []
    row = next((r for r in rows if isinstance(r, dict) and str(r.get("accountNo") or "").strip() == number), None)
    if row is None:
        return UNSURE, f"JamboPay did not show account {number}"
    same = _same(row.get("profile"), mine)
    if same is False:
        return WRONG, f"Account {number} is held by another JamboPay profile than the one our credentials sign in to"
    if same is None:
        return UNSURE, f"JamboPay did not say who holds account {number}"
    if row.get("isActive") is False:
        return UNSURE, f"Account {number} is ours, but JamboPay shows it as not active"
    return OK, f"Account {number} is held by the profile our credentials sign in to"


def shared_with():
    """WaziPOS's other accounts that have the same number as the tenant account."""
    number = _env(KEY)
    return [label for key, label in OWN if number and _env(key) == number]


def before(kwargs):
    """A message when this account must not be opened, else None."""
    number, sent = _env(KEY), str(_body(kwargs).get("accountNo") or "").strip()
    if number and sent != number:
        _alert(f"a wallet was about to be opened under account {sent or '(blank)'} instead of the tenant account {number}. It was stopped.",
               f"sent:{sent}", 3600)
        return REFUSED
    state, found = check()
    if state == WRONG:
        _alert(f"{found}. No new wallets are opened until this is corrected.", f"wrong:{number}", 3600)
        return REFUSED
    same = shared_with()
    if same:  # not necessarily wrong, so it is only pointed out
        _alert(f"the tenant account {number} is also set as the {' and the '.join(same)}. Is that intended?", f"shared:{number}", 7 * 24 * 3600)
    return None


def after(res):
    """A message when the opened account must not be used, else None."""
    try:
        body = res.json()
    except ValueError:
        return None
    if not isinstance(body, dict) or not body.get("accountNo"):
        return None
    new = str(body["accountNo"]).strip()
    if new in {_env(key) for key in (KEY, *(k for k, _ in OWN))}:
        _alert(f"JamboPay answered a request for a new wallet with WaziPOS's own account {new}. It was not linked to anyone.", f"own:{new}", 3600)
        return REFUSED
    tenant = body.get("tenant")
    if isinstance(tenant, dict):  # often null: then there is nothing to compare
        mine = our_profile()
        if mine and _same(tenant, mine) is False:
            _alert(f"new wallet {new} was opened under another tenant than ours. It was kept; ask JamboPay to move it, or reopen it.", f"tenant:{new}", 24 * 3600)
    return None
