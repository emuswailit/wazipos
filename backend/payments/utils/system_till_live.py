# payments/utils/system_till_live.py
#
# The WaziPOS system till's balance (WAZIPOS_SYSTEM_TILL via payments/utils/collection.py —
# every pay-in lands there and every payout leaves from it), for the system super user's
# JamboPay screen over ws/payments/system-till-balance/ (payments/consumers.SystemTillBalanceConsumer):
# a reading as soon as the screen connects (reused when under a minute old), then every 5 minutes.
#
# Readings are shared through Redis for a short while, so several open screens (or a quick
# reconnect) cost one JamboPay call, not one each. Only while a screen is open is JamboPay asked.

import json
import time

from django.utils import timezone

from intergrations.jambopay import client as jambopay

INTERVAL = 300        # seconds between readings pushed to an open screen (was 2 min: one call per 5 min is enough)
_CACHE_BASE = "wazipos:system-till:balance"
_LOCK_KEY = "wazipos:system-till:reading"


def _r():
    return jambopay._redis()


def _cache_key():
    """Per JamboPay client and till: new credentials or a new till never show an old reading."""
    from payments.utils.collection import collection_account_or_none

    return f"{_CACHE_BASE}:{jambopay.credentials_fingerprint()}:{collection_account_or_none() or '-'}"


def _pin_set():
    """Is WAZIPOS_SYSTEM_TILL_PIN set? Alerts the super admin (hourly at most) when it isn't."""
    from payments.utils.payout_core import ensure_till_pin_set

    return ensure_till_pin_set("JamboPay screen")


def _cached(max_age):
    r = _r()
    if r is None:
        return None
    try:
        raw = r.get(_cache_key())
        data = json.loads(raw) if raw else None
    except Exception:
        return None
    if data and time.time() - float(data.get("checked_at_ts") or 0) <= max_age:
        return data
    return None


def read_balance(max_age=INTERVAL - 10):
    """
    {"event": "till.balance", "account_number", "balance" (str or None), "currency",
     "checked_at", "next_in", "error"} — from the shared cache when younger than `max_age`
    seconds, else asked of JamboPay now.
    """
    data = _cached(max_age)
    if data:
        return {**data, "pin_set": _pin_set()}  # .env may have changed since the reading
    r = _r()
    got_lock = True
    if r is not None:
        try:
            got_lock = bool(r.set(_LOCK_KEY, 1, nx=True, ex=30))
        except Exception:
            got_lock = True
    if not got_lock:
        # Another screen is reading it right now: wait briefly for its answer.
        for _ in range(20):
            time.sleep(0.5)
            data = _cached(max_age + 30)
            if data:
                return data
    try:
        from payments.utils.collection import collection_account_or_none
        from payments.utils.user_wallets import account_balance

        account = collection_account_or_none()
        balance, error = None, None
        if not account:
            error = "WAZIPOS_SYSTEM_TILL is not set in backend/.env"
        else:
            try:
                balance = account_balance(account)
            except Exception as e:  # noqa: BLE001 — JamboPay down / refused
                balance, error = None, f"{type(e).__name__}: {str(e)[:200]}"
            if balance is None and not error:
                error = "JamboPay didn't return the till's balance (it may be busy or unreachable)."
        data = {
            "event": "till.balance",
            "account_number": account,
            "balance": str(balance) if balance is not None else None,
            "currency": "KES",
            "checked_at": timezone.localtime().isoformat(),
            "checked_at_ts": time.time(),
            "next_in": INTERVAL,
            "error": error,
            # WAZIPOS_SYSTEM_TILL_PIN has a value in backend/.env (never the PIN itself).
            "pin_set": _pin_set(),
        }
        if r is not None and balance is not None:
            try:
                r.set(_cache_key(), json.dumps(data), ex=INTERVAL * 2)
            except Exception:
                pass
        return data
    finally:
        if r is not None and got_lock:
            try:
                r.delete(_LOCK_KEY)
            except Exception:
                pass
