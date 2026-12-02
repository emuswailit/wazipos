# payments/consumers.py
#
# ws/payments/jambopay-accounts/?token=<jwt> — every JamboPay wallet account and its balance,
# live, for the system super user only (Users.is_superuser). A new report arrives every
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

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from payments.utils import jambopay_accounts_live as live


def _queue_refresh(force=True):
    from payments.tasks import refresh_jambopay_accounts

    refresh_jambopay_accounts.delay(force=force)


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

        await database_sync_to_async(live.mark_watching)()
        snapshot = await database_sync_to_async(live.latest_snapshot)()
        if snapshot:
            await self.send_json(snapshot)
        else:
            await self.send_json({"event": "jambopay.waiting"})
        if live.snapshot_is_stale(snapshot):
            await database_sync_to_async(_queue_refresh)()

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
                await database_sync_to_async(_queue_refresh)()
            else:
                await self.send_json({"event": "jambopay.throttled", "retry_in": live.REFRESH_GAP})

    async def jambopay_accounts(self, event):
        await self.send_json(event.get("message") or {})
