# payments/consumers.py
#
# ws/payments/jambopay-accounts/?token=<jwt> — every JamboPay wallet account and its balance,
# live, for the system super user only (Users.is_superuser). On connect: the last stored
# report at once (rebuilt only when older than 5 minutes); after that a new report every
# 5 minutes while the screen is open; see payments/utils/jambopay_accounts_live.py.
#
# Client -> server:  {"type": "ping"}     keep-alive (also keeps the 5-minute runs going)
#                    {"type": "refresh"}  run now (at most once every 30 s for everyone)
# Server -> client:  {"event": "jambopay.accounts", "report": {...}, "generated_at", "next_in"}
#                    {"event": "jambopay.refreshing"}
#                    {"event": "jambopay.error", "errors": [...]}
#                    {"event": "jambopay.waiting"}  no report yet; one is being built
#                    {"event": "jambopay.throttled", "retry_in": 30}
#                    {"event": "pong"}
#
# Close codes: 4001-4003 = not signed in / bad / expired token (chats.middleware),
#              4403 = signed in but not the system super user.

import asyncio
import logging

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from payments.utils import jambopay_accounts_live as live

log = logging.getLogger(__name__)

# Runs started by sockets, kept referenced so they aren't garbage-collected mid-run.
_running = set()


def _start_run_now():
    """
    Build a fresh report right away, here in the socket server (not via the Celery queue),
    without holding up the socket. run_refresh's lock keeps it to one run at a time: when
    one is already going, its result reaches this socket too (same group).
    """
    async def run():
        try:
            await database_sync_to_async(live.run_refresh)(force=True)
        except Exception:
            log.exception("JamboPay accounts: run started by a socket failed")

    task = asyncio.ensure_future(run())
    _running.add(task)
    task.add_done_callback(_running.discard)


class JambopayAccountsConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=self.scope.get("close_code") or 4001)
            return
        if not user.is_superuser:
            await self.close(code=4403)
            return
        self.joined = True
        await self.channel_layer.group_add(live.GROUP, self.channel_name)
        await self.accept()

        # Opening the screen no longer starts a payout run: the 2-minute payout schedule (and
        # "Pay out now") is the only trigger, so a screen open costs JamboPay nothing extra.
        await database_sync_to_async(live.mark_watching)()
        # Instantly: the last stored report. A new one is built only when it is older than the
        # 5-minute interval (the Celery run keeps it current while a screen is open).
        snapshot = await database_sync_to_async(live.latest_snapshot)()
        if snapshot:
            await self.send_json(snapshot)
        if not live.snapshot_is_stale(snapshot):
            return
        await self.send_json({"event": "jambopay.refreshing"})
        _start_run_now()

    async def disconnect(self, close_code):
        if getattr(self, "joined", False):
            await self.channel_layer.group_discard(live.GROUP, self.channel_name)

    async def receive_json(self, content, **kwargs):
        kind = (content or {}).get("type")
        if kind == "ping":
            await database_sync_to_async(live.mark_watching)()
            await self.send_json({"event": "pong"})
        elif kind == "refresh":
            await database_sync_to_async(live.mark_watching)()
            if await database_sync_to_async(live.may_refresh_now)():
                await self.send_json({"event": "jambopay.refreshing"})
                _start_run_now()
            else:
                await self.send_json({"event": "jambopay.throttled", "retry_in": live.REFRESH_GAP})

    async def jambopay_accounts(self, event):
        await self.send_json(event.get("message") or {})


# ws/payments/system-till-balance/?token=<jwt> — the WaziPOS system till's balance
# (WAZIPOS_SYSTEM_TILL), system super user only: a reading at once on connect, then every
# 5 minutes while open (payments/utils/system_till_live.py).
#
# Client -> server:  {"type": "ping"} · {"type": "refresh"} (a fresh reading; once per 30 s)
# Server -> client:  {"event": "till.balance", "account_number", "balance", "currency",
#                     "checked_at", "next_in", "error"} · {"event": "till.throttled", "retry_in"}
# Close codes as above (4001-4003 sign-in, 4403 not the system super user).

class SystemTillBalanceConsumer(AsyncJsonWebsocketConsumer):
    REFRESH_GAP = 30

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=self.scope.get("close_code") or 4001)
            return
        if not user.is_superuser:
            await self.close(code=4403)
            return
        await self.accept()
        self.last_refresh = 0.0
        self.loop = asyncio.ensure_future(self._every_interval())

    async def disconnect(self, close_code):
        loop = getattr(self, "loop", None)
        if loop:
            loop.cancel()

    async def _push(self, max_age):
        from payments.utils.system_till_live import read_balance

        try:
            data = await database_sync_to_async(read_balance)(max_age=max_age)
        except Exception as e:
            log.exception("System till balance: reading failed")
            data = {"event": "till.balance", "balance": None, "error": f"{type(e).__name__}: {str(e)[:200]}"}
        await self.send_json({k: v for k, v in data.items() if k != "checked_at_ts"})

    async def _every_interval(self):
        from payments.utils.system_till_live import INTERVAL

        try:
            await self._push(max_age=60)  # at once: a reading under a minute old, else a fresh one
            while True:
                await asyncio.sleep(INTERVAL)
                await self._push(max_age=INTERVAL - 10)
        except asyncio.CancelledError:
            pass

    async def receive_json(self, content, **kwargs):
        kind = (content or {}).get("type")
        if kind == "ping":
            await self.send_json({"event": "pong"})
        elif kind == "refresh":
            import time

            wait = self.REFRESH_GAP - (time.time() - self.last_refresh)
            if wait > 0:
                await self.send_json({"event": "till.throttled", "retry_in": int(wait) + 1})
                return
            self.last_refresh = time.time()
            await self._push(max_age=0)


# ws/payments/jambopay-tenant-accounts/?token=<jwt> — every account under the main JamboPay
# tenant (GET /wallet/accounts/tenant/{jpAuthId}), for the system super user only. A report on
# connect, then every 5 minutes; see payments/utils/jambopay_tenant_live.py.
#
# Client -> server:  {"type": "ping"} · {"type": "refresh"} (at most once every 30 s per screen)
# Server -> client:  {"event": "tenant.accounts", "report", "errors", "generated_at", "next_in"}
#                    {"event": "tenant.refreshing"} · {"event": "tenant.throttled", "retry_in"} · {"event": "pong"}
# Close codes as above (4001-4003 sign-in, 4403 not the system super user).

class JambopayTenantAccountsConsumer(AsyncJsonWebsocketConsumer):
    REFRESH_GAP = 30

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=self.scope.get("close_code") or 4001)
            return
        if not user.is_superuser:
            await self.close(code=4403)
            return
        await self.accept()
        self.last_refresh = 0.0
        self.loop = asyncio.ensure_future(self._every_interval())

    async def disconnect(self, close_code):
        loop = getattr(self, "loop", None)
        if loop:
            loop.cancel()

    async def _push(self, max_age):
        from payments.utils.jambopay_tenant_live import read_report

        try:
            data = await database_sync_to_async(read_report)(max_age=max_age)
        except Exception as e:
            log.exception("JamboPay tenant accounts: reading failed")
            data = {"event": "tenant.accounts", "report": None, "errors": [f"{type(e).__name__}: {str(e)[:200]}"]}
        await self.send_json({k: v for k, v in data.items() if k != "generated_at_ts"})

    async def _every_interval(self):
        from payments.utils.jambopay_tenant_live import INTERVAL

        try:
            await self._push(max_age=INTERVAL - 10)  # at once: the shared report unless it is older than the interval
            while True:
                await asyncio.sleep(INTERVAL)
                await self._push(max_age=INTERVAL - 10)
        except asyncio.CancelledError:
            pass

    async def receive_json(self, content, **kwargs):
        kind = (content or {}).get("type")
        if kind == "ping":
            await self.send_json({"event": "pong"})
        elif kind == "refresh":
            import time

            wait = self.REFRESH_GAP - (time.time() - self.last_refresh)
            if wait > 0:
                await self.send_json({"event": "tenant.throttled", "retry_in": int(wait) + 1})
                return
            self.last_refresh = time.time()
            await self.send_json({"event": "tenant.refreshing"})
            await self._push(max_age=0)
