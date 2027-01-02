# core/rate_limits.py
#
# Abuse limits for actions that cost WaziPOS money or invite bots once the app is
# advertised: SMS codes (paid per message), IPRS identity checks (paid per lookup) and
# self sign-ups. Counters live in the Redis Celery already uses, so every server
# process shares them; if Redis is down they fall back to Django's cache (per process).
#
#   hit("otp-phone", phone, [(60, 1), (3600, 5), (86400, 10)])  -> None or a message
#   daily_budget("iprs", cap)                                    -> None or a message
#
# Caps are tunable in backend/.env (see LIMITS below). An email goes to
# WAZIPOS_ALERT_EMAIL (default info@wazipos.co.ke) once a daily budget passes 80% and
# again when it is used up.

import hashlib
import logging

from decouple import config
from django.core.cache import cache
from django.utils import timezone

log = logging.getLogger(__name__)

DEFAULT_ALERT_EMAIL = "info@wazipos.co.ke"

# Daily budgets (whole platform), overridable in backend/.env.
DAILY_CAPS = {
    "otp-sms": ("RATE_LIMIT_OTP_SMS_PER_DAY", 2000),
    "iprs": ("RATE_LIMIT_IPRS_PER_DAY", 300),
    "signup": ("RATE_LIMIT_SIGNUPS_PER_DAY", 3000),
}


def _redis():
    try:
        from intergrations.jambopay.client import _redis as jp_redis

        return jp_redis()
    except Exception:
        return None


def _incr(key, window):
    """Increment a counter that expires `window` seconds after its first hit; returns the new count."""
    r = _redis()
    if r is not None:
        try:
            count = int(r.incr(key))
            if count == 1 or r.ttl(key) < 0:  # first hit (or a counter left without expiry)
                r.expire(key, window)
            return count
        except Exception:
            log.warning("rate limit: Redis unavailable, using local cache")
    cache.add(key, 0, window)
    try:
        return int(cache.incr(key))
    except ValueError:
        cache.set(key, 1, window)
        return 1


def _ident(value):
    return hashlib.sha256(str(value).strip().lower().encode()).hexdigest()[:24]


def _human(seconds):
    if seconds < 120:
        return "a minute"
    if seconds < 7200:
        return f"{seconds // 60} minutes"
    if seconds < 172800:
        return "a few hours" if seconds < 86400 else "tomorrow"
    return "later"


def hit(scope, who, rules):
    """
    Count one attempt by `who` (phone, IP, ID number…) in `scope` against every
    (window_seconds, max_count) rule. Returns None when allowed, else a message.
    """
    if not who:
        return None
    base = f"rl:{scope}:{_ident(who)}"
    for window, limit in rules:
        count = _incr(f"{base}:{window}", window)
        if count > limit:
            log.warning("rate limit hit: %s %s (%s in %ss)", scope, base[-8:], count, window)
            return f"Too many attempts. Please try again in {_human(window)}."
    return None


def over(scope, who, rules):
    """Like hit(), without counting: a message once any rule's maximum has been reached."""
    if not who:
        return None
    base = f"rl:{scope}:{_ident(who)}"
    r = _redis()
    for window, limit in rules:
        key = f"{base}:{window}"
        try:
            count = int((r.get(key) if r is not None else cache.get(key)) or 0)
        except Exception:
            count = int(cache.get(key) or 0)
        if count >= limit:
            return f"Too many attempts. Please try again in {_human(window)}."
    return None


def clear(scope, who, rules):
    """Forget the attempts counted by hit()."""
    if not who:
        return
    keys = [f"rl:{scope}:{_ident(who)}:{window}" for window, _ in rules]
    cache.delete_many(keys)
    r = _redis()
    if r is not None:
        try:
            r.delete(*keys)
        except Exception:
            log.warning("rate limit: Redis unavailable, counters not cleared")


def daily_budget(name):
    """Spend one unit of a platform-wide daily budget. None when allowed, else a message."""
    env_key, default = DAILY_CAPS[name]
    try:
        cap = int(config(env_key, default=default))
    except (TypeError, ValueError):
        cap = default
    if cap <= 0:
        return None  # 0 = no cap
    day = timezone.localdate().isoformat()
    count = _incr(f"rl:budget:{name}:{day}", 26 * 3600)
    if count == int(cap * 0.8) or count == cap + 1:
        _alert(name, count, cap)
    if count > cap:
        return "This service is busy right now. Please try again later."
    return None


def _alert(name, count, cap):
    """One email at 80% and one when the cap is passed (the counts hit each value once)."""
    try:
        from core.utils import send_email

        to = str(config("WAZIPOS_ALERT_EMAIL", default=DEFAULT_ALERT_EMAIL) or DEFAULT_ALERT_EMAIL).strip()
        over = count > cap
        label = {"otp-sms": "SMS codes", "iprs": "IPRS identity checks", "signup": "self sign-ups"}.get(name, name)
        subject = f"WaziPOS: daily {label} {'limit reached' if over else 'at 80%'}"
        body = (
            f"Today's {label}: {min(count, cap)} of the daily limit {cap}.\n"
            + ("Further requests are refused until midnight. " if over else "")
            + f"If this is real demand, raise {DAILY_CAPS[name][0]} in backend/.env and restart; "
            "if not, check the access logs for abuse."
        )
        send_email(to=[to], subject=subject, body=body)
    except Exception:
        log.exception("rate limit alert email failed (%s)", name)
