# payments/utils/jambopay_tenant_live.py
#
# Every account under the main JamboPay tenant (payments/utils/jambopay_tenant_profile.tenant_accounts),
# for the system super user's /jambopayProfile screen over ws/payments/jambopay-tenant-accounts/
# (payments/consumers.JambopayTenantAccountsConsumer): a report as soon as the screen connects,
# then every 5 minutes while it stays open.
#
# Reports are shared through Redis for just under 5 minutes, so several open screens (or a quick
# reconnect) cost one JamboPay run, not one each. Only while a screen is open is JamboPay asked.

import json
import time

from django.utils import timezone

from intergrations.jambopay import client as jambopay

INTERVAL = 300        # seconds between reports pushed to an open screen
_CACHE_BASE = "wazipos:jambopay-tenant:accounts"
_LOCK_KEY = "wazipos:jambopay-tenant:building"
_LOCK_TTL = 180       # a full paged run can take a while


def _r():
    return jambopay._redis()


def _cache_key():
    """Per JamboPay client: new credentials never show an old report."""
    return f"{_CACHE_BASE}:{jambopay.credentials_fingerprint()}"


def _cached(max_age):
    r = _r()
    if r is None:
        return None
    try:
        raw = r.get(_cache_key())
        data = json.loads(raw) if raw else None
    except Exception:
        return None
    if data and time.time() - float(data.get("generated_at_ts") or 0) <= max_age:
        return data
    return None


def read_report(max_age=INTERVAL - 10):
    """
    {"event": "tenant.accounts", "report" (or None), "errors", "generated_at", "next_in"} —
    from the shared cache when younger than `max_age` seconds, else built from JamboPay now.
    """
    from payments.utils.jambopay_tenant_profile import tenant_accounts

    data = _cached(max_age)
    if data:
        return {**data, "next_in": INTERVAL}
    r = _r()
    got_lock = True
    if r is not None:
        try:
            got_lock = bool(r.set(_LOCK_KEY, 1, nx=True, ex=_LOCK_TTL))
        except Exception:
            got_lock = True
    if not got_lock:
        # Another screen is building it right now: wait for its answer.
        for _ in range(_LOCK_TTL * 2):
            time.sleep(0.5)
            data = _cached(max_age + _LOCK_TTL)
            if data:
                return {**data, "next_in": INTERVAL}
    try:
        try:
            errors, report = tenant_accounts()
        except Exception as e:  # noqa: BLE001
            errors, report = [f"{type(e).__name__}: {str(e)[:200]}"], None
        data = {
            "event": "tenant.accounts",
            "report": report,
            "errors": errors,
            "generated_at": timezone.localtime().isoformat(),
            "generated_at_ts": time.time(),
            "next_in": INTERVAL,
        }
        if r is not None and report is not None:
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
