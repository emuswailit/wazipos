# payments/utils/jambopay_accounts_live.py
#
# The JamboPay accounts report (payments/utils/jambopay_accounts.py), live over a websocket
# for the system super user: ws/payments/jambopay-accounts/?token=<jwt>
# (payments/consumers.JambopayAccountsConsumer).
#
#   * Celery beat runs payments.tasks.refresh_jambopay_accounts every 5 minutes. It only
#     calls JamboPay while someone has the screen open (a "watching" key in Redis that the
#     socket keeps alive), so an unwatched report never spends the shared JamboPay rate limit.
#   * Each run stores the latest snapshot in Redis and sends it to every open socket.
#   * A socket that opens gets the stored snapshot at once and a fresh run started right
#     away in the socket server (not queued behind Celery), unless the snapshot is under
#     10 seconds old (a quick reconnect).
#   * "Refresh" on the screen starts a run the same way, at most once every 30 seconds.
#   * One run at a time (a Redis lock), however many screens are open.

import json
import logging
import time

from asgiref.sync import async_to_sync

from intergrations.jambopay import client as jambopay

log = logging.getLogger(__name__)

GROUP = "jambopay-accounts"
INTERVAL = 300                 # seconds between runs (Celery beat schedule in wazi/celery.py)
WATCH_TTL = 2 * INTERVAL + 60  # a screen counts as open this long after its last sign of life
REFRESH_GAP = 30               # "Refresh" at most this often
LOCK_TTL = 240                 # a run that dies doesn't block the next one for longer than this

_SNAPSHOT_BASE = "wazipos:jambopay-accounts:snapshot"
_WATCH_KEY = "wazipos:jambopay-accounts:watching"
_LOCK_KEY = "wazipos:jambopay-accounts:running"
_REFRESH_KEY = "wazipos:jambopay-accounts:refresh-asked"


def _r():
    return jambopay._redis()  # the Redis already shared by Celery / Channels / the JamboPay client


def _snapshot_key():
    """Per JamboPay client (client.credentials_fingerprint): new credentials never show the old client's report."""
    return f"{_SNAPSHOT_BASE}:{jambopay.credentials_fingerprint()}"


def mark_watching():
    r = _r()
    if r is not None:
        try:
            r.set(_WATCH_KEY, 1, ex=WATCH_TTL)
        except Exception:
            pass


def someone_watching():
    r = _r()
    if r is None:
        return True  # no Redis: can't tell, so keep it fresh
    try:
        return bool(r.exists(_WATCH_KEY))
    except Exception:
        return True


def latest_snapshot():
    """The last stored snapshot (dict) or None."""
    r = _r()
    if r is None:
        return None
    try:
        raw = r.get(_snapshot_key())
        return json.loads(raw) if raw else None
    except Exception:
        return None


FRESH_FOR = 10  # a report this young is current: a (re)connect doesn't build another


def snapshot_is_stale(snapshot):
    return not snapshot or time.time() - float(snapshot.get("generated_at_ts") or 0) >= INTERVAL


def snapshot_is_fresh(snapshot):
    return bool(snapshot) and time.time() - float(snapshot.get("generated_at_ts") or 0) < FRESH_FOR


def may_refresh_now():
    """True at most once per REFRESH_GAP seconds (shared by every screen)."""
    r = _r()
    if r is None:
        return True
    try:
        return bool(r.set(_REFRESH_KEY, 1, nx=True, ex=REFRESH_GAP))
    except Exception:
        return True


def _broadcast(message):
    from channels.layers import get_channel_layer

    layer = get_channel_layer()
    if layer is None:
        return
    try:
        async_to_sync(layer.group_send)(GROUP, {"type": "jambopay.accounts", "message": message})
    except Exception:
        log.exception("JamboPay accounts: broadcast failed")


def run_refresh(force=False):
    """
    Build the report and send it to every open screen. Skipped when nobody is watching
    (unless forced) or a run is already going. Returns a short status for the task log.
    """
    if not force and not someone_watching():
        return "skipped: nobody watching"
    r = _r()
    if r is not None:
        try:
            if not r.set(_LOCK_KEY, 1, nx=True, ex=LOCK_TTL):
                return "skipped: already running"
        except Exception:
            r = None
    _broadcast({"event": "jambopay.refreshing"})
    try:
        from django.utils import timezone

        from payments.utils.jambopay_accounts import jambopay_accounts_report

        try:
            errors, report = jambopay_accounts_report()
        except Exception as e:
            log.exception("JamboPay accounts: report failed")
            errors, report = [f"{type(e).__name__}: {str(e)[:300]}"], None

        now = timezone.localtime()
        if report is None:
            # Keep showing the last good snapshot; tell the screens this run failed.
            _broadcast({"event": "jambopay.error", "errors": errors, "at": now.isoformat()})
            return f"failed: {errors}"

        report["errors"] = errors
        snapshot = {
            "event": "jambopay.accounts",
            "report": report,
            "generated_at": now.isoformat(),
            "generated_at_ts": time.time(),
            "next_in": INTERVAL,
        }
        if r is not None:
            try:
                r.set(_snapshot_key(), json.dumps(snapshot, default=str), ex=24 * 3600)
            except Exception:
                pass
        _broadcast(snapshot)
        return f"sent {report['totals']['count']} accounts"
    finally:
        if r is not None:
            try:
                r.delete(_LOCK_KEY)
            except Exception:
                pass
