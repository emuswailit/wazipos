# intergrations/jambopay/client.py — THE one door to JamboPay (api.jambopay.com + accounts.jambopay.com).
#
# Every token, checkout, status, wallet, payout, PIN and IPRS call goes through here so that
# gunicorn, Daphne and every Celery worker share, through Redis:
#   * one bearer token, replaced ONLY once it has truly expired: at its own expiry (JWT "exp",
#     else JamboPay's expires_in). A 401 retires the token only when its expiry is unknown or has
#     passed (a 401 for a permission problem never costs a sign-in), and only one process at a
#     time signs in (a Redis lock): the others wait for its token;
#   * one rate limit (JAMBOPAY_MAX_RPS requests per second for the whole platform, default 2);
#   * one cool-down: when Cloudflare / JamboPay rate-limits us (HTTP 429, "Error 1015"),
#     NO request leaves the server until the cool-down ends (60s, doubling to 15 min), so
#     the ban is not extended by our own retries;
#   * one transaction-status cache (transaction_status): many pollers of the same payment
#     (websockets, Celery reconcilers) cost a single JamboPay call, one check at a time per
#     payment, spaced out the longer it stays pending; JamboPay's callback triggers one check
#     that settles it for every poller.
#
# get/post/patch/put/request take the same arguments as `requests` and return a
# requests.Response. When a call is refused locally (cooling down, rate limit, no token)
# the Response is synthetic: status 429/503, falsy, .json() == {"message": [...]}, so
# existing `if res:` / `res.json()` / status_code checks keep working.

import json as _json
import threading
import time

import requests
from decouple import config

from intergrations.jambopay import tenant_guard
from utils.logging import create_log

_PREFIX = "wazipos:jambopay:"
_BLOCK_KEY = _PREFIX + "blocked_until"
_STRIKES_KEY = _PREFIX + "strikes"
_STATUS_KEY = _PREFIX + "tx:"
_REF_KEY = _PREFIX + "ref:"    # our orderId -> JamboPay's ref, for payments we asked for
_REF_TTL = 7 * 24 * 3600

# Settings that decide WHICH JamboPay client / profile we act as. The token and everything
# cached from JamboPay is kept under a fingerprint of them, so changing the client id /
# secret (or auth URL) in backend/.env and restarting means a fresh sign-in and fresh data:
# nothing from the previous client is reused. Only a hash is used, never the secret.
_IDENTITY_KEYS = ("JAMBOPAY_AUTH_URL1", "JAMBOPAY_CLIENT_ID", "JAMBOPAY_CLIENT_SECRET", "JAMBOPA_GRANT_TYPE", "JAMBOPAY_BASE_URL")


def credentials_fingerprint():
    """Short hash of the JamboPay client settings in backend/.env (changes when the client changes)."""
    import hashlib

    raw = "|".join(str(config(k, default="") or "") for k in _IDENTITY_KEYS)
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _token_key():
    return f"{_PREFIX}token:{credentials_fingerprint()}"


def _signin_fail_key():
    return f"{_PREFIX}signin_failed:{credentials_fingerprint()}"


_TOKEN_UNKNOWN_TTL = 24 * 3600  # expiry unknown: keep the token until JamboPay rejects it (401)
_SIGNIN_LOCK_TTL = 20           # one process signs in at a time; the others wait for its token
_UNKNOWN_401_GAP = 600          # expiry unknown: a 401 may retire the token at most this often
_SIGNIN_BACKOFF = 30           # after a failed sign-in, don't try again for this long
_BLOCK_MIN, _BLOCK_MAX = 60, 15 * 60
_DEFAULT_TIMEOUT = 20
_FINAL_STATUS_TTL = 600        # SUCCESS / FAILED ... don't change: cache them 10 min

# What people see when JamboPay can't be used right now (details go to the log only).
PAYMENTS_UNAVAILABLE = "Payments are temporarily unavailable. Please try again in a few minutes."
PAYMENTS_BUSY = "Payments are busy just now. Please try again in a moment."
CHECKOUT_UNCONFIRMED = ("We couldn't confirm the payment request. If you received a payment prompt on your phone, "
                        "complete it; otherwise please try again in a few minutes.")
ERROR_CODE = "PAYMENTS_UNAVAILABLE"

_lock = threading.Lock()
_last_logged = {}
_local = {"token": None, "token_until": 0.0, "blocked_until": 0.0, "signin_failed_until": 0.0}
_redis_client = None


# ------------------------------------------------------------------ shared state (Redis)

def _redis():
    """The Redis already used by Celery / Channels, or None (then state is per process)."""
    global _redis_client
    if _redis_client is None:
        try:
            import redis

            url = config("JAMBOPAY_TOKEN_REDIS_URL", default=config("CELERY_BROKER_URL", default="redis://127.0.0.1:6379/0"))
            _redis_client = redis.Redis.from_url(url, socket_timeout=2, socket_connect_timeout=2)
        except Exception:
            _redis_client = False
    return _redis_client or None


def _rget(key):
    r = _redis()
    if r is None:
        return None
    try:
        raw = r.get(key)
        return raw.decode() if isinstance(raw, bytes) else raw
    except Exception:
        return None


def _rset(key, value, ttl):
    r = _redis()
    if r is None:
        return
    try:
        r.set(key, value, ex=max(1, int(ttl)))
    except Exception:
        pass


def _rdel(*keys):
    r = _redis()
    if r is None:
        return
    try:
        r.delete(*keys)
    except Exception:
        pass


def _base_url():
    return str(config("JAMBOPAY_BASE_URL", default="https://api.jambopay.com")).rstrip("/")


def _path(url):
    """URL without the JamboPay host, for logs."""
    url = str(url or "")
    for base in (_base_url(), "https://api.jambopay.com", "https://accounts.jambopay.com"):
        if url.startswith(base):
            return url[len(base):] or "/"
    return url


def _log(level, message, key=None, every=0):
    """create_log with a "JamboPay:" prefix; `key`+`every` keep repeats to one line per `every` seconds."""
    if key and every:
        now = time.time()
        if now - _last_logged.get(key, 0) < every:
            return
        _last_logged[key] = now
    try:
        create_log(level, f"JamboPay: {message}")
    except Exception:
        pass


def _fake_response(status, message, url=""):
    """A local refusal shaped like a JamboPay error: falsy, JSON, with a user-ready message."""
    res = requests.Response()
    res.status_code = status
    res._content = _json.dumps(
        {"message": [message], "response_code": 1, "response_message": message, "error_code": ERROR_CODE}
    ).encode()
    res.headers["Content-Type"] = "application/json"
    res.url = url
    res.reason = message
    return res


# ------------------------------------------------------------------ cool-down (rate limited)

def blocked_for():
    """Seconds left in the cool-down (0 = free to call JamboPay)."""
    now = time.time()
    until = _local["blocked_until"]
    shared = _rget(_BLOCK_KEY)
    if shared:
        try:
            until = max(until, float(shared))
        except ValueError:
            pass
    _local["blocked_until"] = until
    return max(0, int(until - now))


def _start_cooldown(retry_after=None, reason=""):
    strikes = 1
    r = _redis()
    if r is not None:
        try:
            strikes = int(r.incr(_STRIKES_KEY))
            r.expire(_STRIKES_KEY, 3600)
        except Exception:
            pass
    seconds = min(_BLOCK_MAX, _BLOCK_MIN * (2 ** (strikes - 1)))
    try:
        if retry_after:
            seconds = max(seconds, min(_BLOCK_MAX, int(float(retry_after))))
    except (TypeError, ValueError):
        pass
    until = time.time() + seconds
    _local["blocked_until"] = until
    _rset(_BLOCK_KEY, until, seconds)
    _log("error", f"rate-limited us ({reason}). Pausing ALL JamboPay calls for {seconds}s (strike {strikes}).")
    _unreachable(f"blocked/rate-limited by JamboPay's Cloudflare, paused {seconds}s")


def _is_rate_limited(res):
    if res.status_code == 429:
        return True
    if res.status_code in (403, 503, 520, 521, 522):
        text = (res.text or "")[:3000].lower()
        return "error 1015" in text or "rate limited" in text or "you are being rate limited" in text
    return False


# ------------------------------------------------------------------ outage alerts (email)
#
# When api.jambopay.com cannot be reached (connection error / timeout, gateway 502-504 or
# Cloudflare 52x, or Cloudflare blocking us), the WaziPOS super admin
# (by email to WAZIPOS_SUPER_ADMIN_EMAIL; SMS only with WAZIPOS_ADMIN_ALERT_SMS=True — see
# _alert_admin) gets ONE alert per outage — shared by every process through
# Redis, repeated at most every JAMBOPAY_ALERT_REPEAT_MINUTES while it stays down — and
# one alert when JamboPay answers again. Sent on a background thread: never delays a payment.

_OUTAGE_KEY = _PREFIX + "outage"            # set while an outage alert is open
_ALERT_SENT_KEY = _PREFIX + "outage_alerted"  # throttles repeat alerts
_UNREACHABLE_STATUSES = {502, 503, 504, 520, 521, 522, 523, 524}
_outage_checked = {"at": 0.0}


def _alert_admin(sms_text, subject, email_text):
    """
    Alert the WaziPOS super admin on a background thread; every outcome is logged.
    EMAIL ONLY (the user, 2026-12-17): WAZIPOS_SUPER_ADMIN_EMAIL, else info@wazipos.co.ke.
    WAZIPOS_ADMIN_ALERT_SMS=True in .env also texts WAZIPOS_SUPER_ADMIN_PHONE.
    """
    phone = str(config("WAZIPOS_SUPER_ADMIN_PHONE", default="") or "").strip()
    email = str(config("WAZIPOS_SUPER_ADMIN_EMAIL", default="") or "").strip() or "info@wazipos.co.ke"
    if not sms_text or not config("WAZIPOS_ADMIN_ALERT_SMS", default=False, cast=bool):
        phone = ""
    if not phone and not email:
        _log("warning", f"admin alert not sent (no WAZIPOS_SUPER_ADMIN_PHONE / _EMAIL): {sms_text or subject}")
        return

    def run():
        if phone:
            try:
                from core.utils import send_sms  # lazy: Django app code

                errors, _ = send_sms(phone, sms_text)
                _log("error", f"admin alert SMS failed: {errors}") if errors else _log("info", f"admin alert SMS sent: {sms_text}")
            except Exception as e:
                _log("error", f"admin alert SMS failed ({type(e).__name__}): {e}")
        if email:
            try:
                from core.utils import send_email

                errors, sent = send_email(to=email, subject=subject, body=email_text)
                if errors or not sent:
                    _log("error", f"admin alert email failed: {errors}")
                else:
                    _log("info", f"admin alert email sent: {subject}")
            except Exception as e:
                _log("error", f"admin alert email failed ({type(e).__name__}): {e}")

    threading.Thread(target=run, name="jambopay-admin-alert", daemon=True).start()


def _now_text():
    try:
        from django.utils import timezone

        return timezone.localtime().strftime("%d %b %H:%M")
    except Exception:
        return time.strftime("%d %b %H:%M")


def _unreachable(reason):
    """JamboPay could not be reached: open the outage and alert the super admin (throttled)."""
    _log("error", f"api.jambopay.com unreachable: {reason}")
    repeat = max(1, config("JAMBOPAY_ALERT_REPEAT_MINUTES", default=30, cast=int)) * 60
    r = _redis()
    if r is not None:
        try:
            if not r.set(_OUTAGE_KEY, _now_text(), nx=True, ex=24 * 3600):
                r.expire(_OUTAGE_KEY, 24 * 3600)  # outage already open: keep it open
            if not r.set(_ALERT_SENT_KEY, 1, nx=True, ex=repeat):
                return  # alerted recently (by any process)
        except Exception:
            pass
    elif time.time() - _local.get("alerted_at", 0) < repeat:
        return
    _local["alerted_at"] = time.time()
    _local["outage"] = True
    at = _now_text()
    _alert_admin(
        f"WaziPOS ALERT {at}: api.jambopay.com unreachable ({str(reason).split(' on ')[0][:40]}). "
        f"Payments/payouts failing. SMS follows when back.",
        f"WaziPOS ALERT: api.jambopay.com cannot be reached ({at})",
        f"api.jambopay.com could not be reached at {at}.\n\n"
        f"Reason: {reason}\n\n"
        "While it is down, payments (STK pushes), payment status checks, payouts and wallet "
        "calls fail and users are told payments are temporarily unavailable.\n\n"
        f"You will get another message when JamboPay answers again. If it stays down, this alert "
        f"repeats every {repeat // 60} minutes. Details are in the server log (lines starting \"JamboPay:\").",
    )


def _reachable():
    """JamboPay answered: close an open outage (one "back" SMS). Checks Redis at most every 15s."""
    now = time.time()
    if not _local.get("outage") and now - _outage_checked["at"] < 15:
        return
    _outage_checked["at"] = now
    r = _redis()
    since = None
    if r is not None:
        try:
            since = r.get(_OUTAGE_KEY)
            if not since or not r.delete(_OUTAGE_KEY):
                _local["outage"] = False
                return  # no outage open, or another process already closed it
            r.delete(_ALERT_SENT_KEY)
            since = since.decode() if isinstance(since, bytes) else str(since)
        except Exception:
            return
    elif not _local.get("outage"):
        return
    _local["outage"] = False
    _local["alerted_at"] = 0
    _log("info", "api.jambopay.com reachable again")
    at = _now_text()
    _alert_admin(
        f"WaziPOS OK {at}: api.jambopay.com is reachable again" + (f" (down since {since})." if since else "."),
        f"WaziPOS OK: api.jambopay.com is reachable again ({at})",
        f"api.jambopay.com answered again at {at}"
        + (f" (unreachable since {since})" if since else "")
        + ".\n\nPayments, payouts and wallet calls are working again.",
    )


# ------------------------------------------------------------------ rate limit (whole platform)

def _take_slot(wait_up_to):
    """True when a request may go now (<= JAMBOPAY_MAX_RPS per second across all processes)."""
    r = _redis()
    if r is None:
        return True
    limit = config("JAMBOPAY_MAX_RPS", default=2, cast=int)
    deadline = time.time() + wait_up_to
    while True:
        second = int(time.time())
        try:
            key = f"{_PREFIX}rps:{second}"
            used = r.incr(key)
            if used == 1:
                r.expire(key, 3)
            if used <= limit:
                return True
        except Exception:
            return True
        if time.time() >= deadline:
            return False
        time.sleep(max(0.05, (second + 1) - time.time()))


# ------------------------------------------------------------------ token

def _token_expiry(token, expires_in):
    """Unix time the token expires: the JWT's own "exp", else now + expires_in, else None (unknown)."""
    try:
        import base64

        part = token.split(".")[1]
        claims = _json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        if claims.get("exp"):
            return float(claims["exp"])
    except Exception:
        pass
    try:
        if expires_in:
            return time.time() + int(expires_in)
    except (TypeError, ValueError):
        pass
    return None


def _cached_token():
    """The current token if it has not expired yet, else None."""
    now = time.time()
    fp = credentials_fingerprint()
    if _local["token"] and _local["token_until"] > now and _local.get("fp") == fp:
        return _local["token"]
    _local["token"], _local["token_until"] = None, 0.0
    r = _redis()
    if r is not None:
        try:
            raw = r.get(_token_key())
            ttl = r.pttl(_token_key())  # Redis drops the key exactly when the token expires
            if raw and ttl and ttl > 0:
                token = raw.decode() if isinstance(raw, bytes) else str(raw)
                _local["token"], _local["token_until"], _local["fp"] = token, now + ttl / 1000.0, fp
                return token
        except Exception:
            pass
    return None


_DELETE_IF_SAME = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end"


def token_truly_expired(token):
    """
    After a 401: is `token` really expired? Yes when its own expiry has passed (JWT "exp" /
    expires_in). When the expiry is unknown, a 401 may retire it at most once per
    _UNKNOWN_401_GAP (shared), so 401s for other reasons never cause a stream of sign-ins.
    """
    exp = _token_expiry(token, None) if token else None
    if exp is None:
        raw = _rget(_expiry_key())
        try:
            exp = float(raw) if raw else _local.get("expires_at")
        except (TypeError, ValueError):
            exp = None
    if exp is not None:
        return exp <= time.time() + 5
    r = _redis()
    if r is None:
        return True
    try:
        return bool(r.set(f"{_PREFIX}unknown_401:{credentials_fingerprint()}", 1, nx=True, ex=_UNKNOWN_401_GAP))
    except Exception:
        return True


def invalidate_token(rejected_token):
    """
    JamboPay answered 401 to `rejected_token`: that token is expired (or revoked).
    Only that exact token is retired, so a burst of 401s from many workers, or a late 401,
    never throws away a newer token someone already signed in for.
    """
    if not rejected_token:
        return
    if _local["token"] == rejected_token:
        _local["token"], _local["token_until"] = None, 0.0
    r = _redis()
    if r is not None:
        try:
            r.eval(_DELETE_IF_SAME, 1, _token_key(), rejected_token)
        except Exception:
            pass


def _signin_lock_key():
    return f"{_PREFIX}signin_lock:{credentials_fingerprint()}"


def _expiry_key():
    return f"{_PREFIX}token_exp:{credentials_fingerprint()}"


def _wait_for_other_signin():
    """Another process holds the sign-in lock: wait (up to the lock's life) for its token."""
    deadline = time.time() + _SIGNIN_LOCK_TTL
    while time.time() < deadline:
        time.sleep(0.25)
        token = _cached_token()
        if token:
            return token
        if not _rget(_signin_lock_key()):
            return None  # it gave up (failed sign-in): don't pile on
    return None


def get_token():
    """
    Returns (error, token). Uses the cached token until it has expired; signs in to JamboPay
    only when there is no unexpired token (never early), and only one process at a time.
    """
    token = _cached_token()
    if token:
        return None, token
    with _lock:
        token = _cached_token()  # another thread may have just signed in
        if token:
            return None, token
        r = _redis()
        if r is not None:
            try:
                got = bool(r.set(_signin_lock_key(), 1, nx=True, ex=_SIGNIN_LOCK_TTL))
            except Exception:
                got = True
            if not got:
                token = _wait_for_other_signin()
                if token:
                    return None, token
                return PAYMENTS_BUSY, None
        try:
            return _sign_in()
        finally:
            _rdel(_signin_lock_key())


def _sign_in():
    """One sign-in to JamboPay (caller holds the locks). Returns (error, token)."""
    wait = blocked_for()
    if wait:
        _log("warning", f"no token: cooling down ({wait}s left)", key="token-cooldown", every=30)
        return PAYMENTS_UNAVAILABLE, None
    if _local["signin_failed_until"] > time.time() or _rget(_signin_fail_key()):
        _log("warning", "no token: last sign-in failed moments ago", key="token-backoff", every=30)
        return PAYMENTS_UNAVAILABLE, None
    if not _take_slot(wait_up_to=5):
        _log("warning", "no token: rate limit slot not available", key="token-busy", every=30)
        return PAYMENTS_BUSY, None
    try:
        res = requests.post(
            config("JAMBOPAY_AUTH_URL1"),
            data={
                "client_id": config("JAMBOPAY_CLIENT_ID"),
                "client_secret": config("JAMBOPAY_CLIENT_SECRET"),
                "grant_type": config("JAMBOPA_GRANT_TYPE"),
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=_DEFAULT_TIMEOUT,
        )
        if _is_rate_limited(res):
            _start_cooldown(res.headers.get("Retry-After"), "sign-in")
            return PAYMENTS_UNAVAILABLE, None
        try:
            body = res.json() or {}
        except ValueError:
            body = {}
        token = body.get("access_token") if isinstance(body, dict) else None
        problem = None if token else f"sign-in HTTP {res.status_code}, no token: {(res.text or '')[:300]}"
        if res.status_code in _UNREACHABLE_STATUSES:
            _unreachable(f"sign-in HTTP {res.status_code}")
        else:
            _reachable()
    except Exception as e:
        token, body = None, {}
        problem = f"sign-in failed ({type(e).__name__}): {e}"
        if isinstance(e, (requests.ConnectionError, requests.Timeout)):
            _unreachable(type(e).__name__)
    if not token:
        _log("error", problem)
        _local["signin_failed_until"] = time.time() + _SIGNIN_BACKOFF
        _rset(_signin_fail_key(), 1, _SIGNIN_BACKOFF)
        return PAYMENTS_UNAVAILABLE, None
    expires_at = _token_expiry(token, body.get("expires_in"))
    life = (expires_at - time.time()) if expires_at else _TOKEN_UNKNOWN_TTL
    if life <= 0:
        _log("error", "sign-in returned an already-expired token")
        return PAYMENTS_UNAVAILABLE, None
    _local["token"], _local["token_until"], _local["fp"] = token, time.time() + life, credentials_fingerprint()
    r = _redis()
    if r is not None:
        try:
            r.set(_token_key(), token, px=max(1, int(life * 1000)))
            # Known expiry (JWT exp / expires_in), so a 401 before it is not taken as "expired".
            if expires_at:
                r.set(_expiry_key(), str(expires_at), px=max(1, int(life * 1000)))
            else:
                r.delete(_expiry_key())
        except Exception:
            pass
    _local["expires_at"] = expires_at
    _log("info", f"new token, valid for {int(life)}s")
    return None, token


# ------------------------------------------------------------------ requests

# Every payout out of a wallet (to M-Pesa / Airtel / bank / till / paybill, or wallet to wallet)
# is released with the OTP JamboPay SMSes to the paying account holder. Whatever code built the
# request, it goes to JamboPay with "verificationType": "OTP".
# One exception (2026-12-17): automatic releases from the WaziPOS account are created with "PIN".
# Only payments/utils/payout_core.py may ask for that, with request(..., allow_pin=True), after
# checking the paying account; a "PIN" in the body of any other request is still sent as OTP.
_PIN_PATHS = ("/payout", "/wallet/transaction/transfer")


def _force_otp_verification(path, kwargs):
    """Set verificationType OTP on a payout request (nothing else is touched)."""
    if path.split("?")[0].rstrip("/") not in _PIN_PATHS:
        return
    if isinstance(kwargs.get("json"), dict):
        kwargs["json"] = {**kwargs["json"], "verificationType": "OTP"}
        return
    data = kwargs.get("data")
    if isinstance(data, dict):
        kwargs["data"] = {**data, "verificationType": "OTP"}
    elif isinstance(data, (str, bytes)):
        try:
            body = _json.loads(data)
        except ValueError:
            return
        if isinstance(body, dict):
            body["verificationType"] = "OTP"
            kwargs["data"] = _json.dumps(body)


def request(method, url, *, auth=True, wait_up_to=None, allow_pin=False, **kwargs):
    """
    requests.request() for JamboPay: shared token, rate limit and cool-down.
    `url` may be a full URL or a path ("/wallet/account"). Never raises for a local refusal;
    network errors raise as with `requests`.
    `allow_pin`: payout_core only — keep the payout's own verificationType (see _PIN_PATHS).
    """
    if url.startswith("/"):
        url = _base_url() + url
    method = method.upper()
    kwargs.setdefault("timeout", _DEFAULT_TIMEOUT)

    path = _path(url)
    if method == "POST" and not allow_pin:
        _force_otp_verification(path, kwargs)
    opening = tenant_guard.is_open_account(method, path)
    wait = blocked_for()
    if wait:
        _log("warning", f"{method} {path} not sent: cooling down ({wait}s left)", key=f"cool:{method}:{path}", every=30)
        return _fake_response(503, PAYMENTS_UNAVAILABLE, url)
    if opening:  # never a wallet under somebody else's tenant
        problem = tenant_guard.before(kwargs)
        if problem:
            return _fake_response(503, problem, url)
    # Reads may queue briefly; money-moving calls wait a little longer for a slot.
    if not _take_slot(wait_up_to if wait_up_to is not None else (3 if method == "GET" else 8)):
        _log("warning", f"{method} {path} not sent: over the {config('JAMBOPAY_MAX_RPS', default=2, cast=int)}/s limit", key=f"busy:{method}:{path}", every=30)
        return _fake_response(429, PAYMENTS_BUSY, url)

    for attempt in (0, 1):
        if auth:
            error, token = get_token()
            if error:
                return _fake_response(429 if error == PAYMENTS_BUSY else 503, error, url)
            headers = dict(kwargs.get("headers") or {})
            headers["Authorization"] = f"Bearer {token}"
            headers.setdefault("Accept", "*/*")
            kwargs["headers"] = headers
        try:
            res = requests.request(method, url, **kwargs)
        except requests.RequestException as e:
            # Logged here; re-raised so callers keep their own handling (a money-moving call
            # that timed out has an UNKNOWN outcome and must not be treated as failed).
            _log("error", f"{method} {path} failed ({type(e).__name__}): {e}")
            if isinstance(e, (requests.ConnectionError, requests.Timeout)):
                _unreachable(f"{type(e).__name__} on {method} {path}")
            raise
        if _is_rate_limited(res):
            _start_cooldown(res.headers.get("Retry-After"), f"{method} {path}")
            return _fake_response(429, PAYMENTS_UNAVAILABLE, url)
        if res.status_code == 401 and auth and not attempt:
            if not token_truly_expired(token):
                # The token is still within its life: this 401 is about the call (e.g. not allowed
                # for that account), not the token. No new sign-in.
                _log("warning", f"{method} {path} -> 401 with an unexpired token: not signing in again ({(res.text or '')[:200]})")
                return res
            _log("warning", f"{method} {path} -> 401: token expired, signing in again")
            invalidate_token(token)
            continue
        if res.status_code >= 400:
            _log("error", f"{method} {path} -> HTTP {res.status_code}: {(res.text or '')[:300]}")
        if res.status_code in _UNREACHABLE_STATUSES:
            _unreachable(f"HTTP {res.status_code} on {method} {path}")
        else:
            _reachable()
        if method == "POST" and path.split("?")[0].rstrip("/") == "/checkout/express" and _ok(res):
            _remember_ref(kwargs, res)
        if opening and _ok(res):
            problem = tenant_guard.after(res)
            if problem:
                return _fake_response(503, problem, url)
        return res
    return res


def _ok(res):
    """Any 2xx: JamboPay documents 201 for nearly every success, reads included, and also sends 200."""
    return 200 <= res.status_code < 300


def _remember_ref(kwargs, res):
    """Keep JamboPay's ref of a payment just asked for, so its status is checked by that ref. Never raises."""
    try:
        body = kwargs.get("json") or kwargs.get("data")
        if isinstance(body, (str, bytes)):
            body = _json.loads(body)
        order_id, ref = body.get("orderId"), (res.json() or {}).get("ref")
        if order_id and ref:
            _rset(_REF_KEY + str(order_id), str(ref), _REF_TTL)
    except Exception:  # noqa: BLE001
        pass


def get(url, **kwargs):
    return request("GET", url, **kwargs)


def post(url, **kwargs):
    return request("POST", url, **kwargs)


def put(url, **kwargs):
    return request("PUT", url, **kwargs)


def patch(url, **kwargs):
    return request("PATCH", url, **kwargs)


# ------------------------------------------------------------------ transaction status (cached)

def _pending_gap(order_id):
    """
    Least seconds between two JamboPay checks of a still-pending payment, growing with its age
    (most mobile-money payments end within a minute; JamboPay's callback settles the rest):
    5 s for the first minute, then 15 s, 30 s after 3 min, 60 s after 10 min, 5 min after 30 min.
    """
    key = f"{_PREFIX}tx_first:{order_id}"
    first = _rget(key)
    now = time.time()
    if not first:
        r = _redis()
        if r is not None:
            try:
                r.set(key, now, nx=True, ex=24 * 3600)
            except Exception:
                pass
        return 5
    try:
        age = now - float(first)
    except ValueError:
        return 5
    for limit, gap in ((60, 5), (180, 15), (600, 30), (1800, 60)):
        if age < limit:
            return gap
    return 300


def transaction_status(order_id, max_age=15, force=False):
    """
    JamboPay's current state of payment `order_id` as a dict with "status" upper-cased, or None.
    Answers younger than `max_age` seconds (and the pending spacing, _pending_gap) are served
    from Redis, so every websocket and Celery reconciler following the same payment shares one
    JamboPay call; only one check per payment runs at a time. Final states (anything but
    PENDING) are cached for 10 minutes. `force`: JamboPay's callback asks for one check now.
    """
    order_id = str(order_id or "").strip()
    if not order_id:
        return None
    key = _STATUS_KEY + order_id
    cached = _rget(key)
    stale = None
    if cached:
        try:
            data = _json.loads(cached)
            at = float(data.pop("_at", 0))
            if data.get("status") not in ("", "PENDING"):
                _settle(order_id, data.get("status"))
                return data
            stale = data
            if not force and time.time() - at <= max(max_age, _pending_gap(order_id)):
                return data
        except (ValueError, TypeError):
            pass
    elif not force:
        _pending_gap(order_id)  # first sight of this payment: start its clock
    # One check per payment at a time: the others get the last answer.
    r = _redis()
    lock = f"{_PREFIX}tx_lock:{order_id}"
    if r is not None:
        try:
            if not r.set(lock, 1, nx=True, ex=15):
                return stale
        except Exception:
            pass
    try:
        return _check_status(order_id, key, max_age)
    finally:
        _rdel(lock)


def _fetch_status(order_id):
    """
    JamboPay's answer for one payment, or None. JamboPay documents GET /wallet/transaction/{ref}
    with ITS ref, so that is asked first when we know it; our orderId (which JamboPay also
    answers to, but doesn't document) is asked when the ref is unknown or not found.
    """
    ref = str(_rget(_REF_KEY + order_id) or "").strip()
    for lookup in ([ref] if ref and ref != order_id else []) + [order_id]:
        res = get(f"/wallet/transaction/{lookup}")
        if not _ok(res):
            if res.status_code in (400, 404):
                continue  # not known by this reference
            return None   # busy, down or refused: a second call would not help
        data = res.json() or {}
        if not isinstance(data, dict):
            continue
        if str(data.get("status", "")).strip().isdigit():
            continue      # JamboPay's error body, {"status": 404, "message": [...]}: not a payment state
        if lookup != order_id and str(data.get("orderId") or order_id) != order_id:
            _log("error", f"status check for {order_id}: ref {lookup} belongs to another order, ignored")
            continue
        return data
    return None


def _check_status(order_id, key, max_age):
    try:
        data = _fetch_status(order_id)
    except Exception as e:
        _log("error", f"status check for {order_id} failed ({type(e).__name__}): {e}")
        return None
    if data is None:
        return None
    data["status"] = str(data.get("status", "")).upper()
    final = data["status"] not in ("", "PENDING")
    # Pending answers are kept longer than max_age: their "_at" decides freshness, and the last
    # answer is what concurrent pollers get while one check is running.
    _rset(key, _json.dumps({**data, "_at": time.time()}, default=str), _FINAL_STATUS_TTL if final else 1800)
    if final:
        _settle(order_id, data["status"])
    return data


def _settle(order_id, status):
    """
    Every poller asks transaction_status, so this is where a pay-in is known to be paid (or not):
    business wallet reports count only settled pay-ins (payments.PayInRoutes.status). One UPDATE
    of a still-PENDING row; never raises.
    """
    try:
        from payments.utils.entity_wallets import settle_pay_in

        settle_pay_in(order_id, status)
    except Exception:  # noqa: BLE001
        pass


def status_response(order_id, max_age=15):
    """
    transaction_status() wrapped as a requests.Response (200 + JSON, or a falsy 503),
    for older pollers written around `requests.get(.../wallet/transaction/<id>)`.
    """
    data = transaction_status(order_id, max_age=max_age)
    if data is None:
        return _fake_response(503, PAYMENTS_UNAVAILABLE, f"/wallet/transaction/{order_id}")
    res = requests.Response()
    res.status_code = 200
    res._content = _json.dumps(data, default=str).encode()
    res.headers["Content-Type"] = "application/json"
    res.url = f"/wallet/transaction/{order_id}"
    return res
