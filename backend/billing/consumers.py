# billing/consumers.py — ws/billing/tokens/?token=<jwt>
#
# Every staff device of a business stays connected here (billing/outage.py):
#   everyone   {"event": "tokens", "entity", "can_operate"} on connecting and whenever tokens are
#              bought or run out: the app then sends what it kept on the device
#   owner and administrator also get, live, "online": every device of the business connected now,
#              and "devices": what waits unsent on staff devices
# Close codes: 4001 = not signed in, 4003 = expired (chats/middleware.py).

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer


class TokensConsumer(AsyncJsonWebsocketConsumer):
    groups_joined = ()
    session_id = None
    pings = 0

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=self.scope.get("close_code") or 4001)
            return
        self.user_id = user.pk
        entity_id, self.watches = await self._who()
        self.entity_id = str(entity_id or "")
        await self.accept()
        if not entity_id:
            return  # a shopper: nothing to follow (the socket stays quiet)
        from billing.outage import admin_group, staff_group

        # The owner and administrator see this device come online (told before joining: not to itself).
        self.admins = admin_group(entity_id)
        self.session_id = self._session()
        await self._link(True)
        self.groups_joined = (staff_group(entity_id), *([admin_group(entity_id)] if self.watches else []))
        for g in self.groups_joined:
            await self.channel_layer.group_add(g, self.channel_name)
        await self.tokens_changed({})

    async def disconnect(self, close_code):
        for g in self.groups_joined:
            await self.channel_layer.group_discard(g, self.channel_name)
        await self._link(False)

    async def receive_json(self, content, **kwargs):
        if content.get("type") == "ping":
            await self.send_json({"event": "pong"})
            await self._link(True)
            self.pings += 1
            if self.groups_joined and self.watches and self.pings % 2 == 0:
                await self.tokens_changed({})  # devices that dropped off without closing

    async def tokens_changed(self, event):
        state = await self._state()
        # Working in another business now: the app reconnects with its new sign-in.
        if state and state["entity"] == self.entity_id:
            await self.send_json(state)

    def _session(self):
        """The sign-in this device uses (the token was already checked by the middleware)."""
        import jwt
        from django.conf import settings

        try:
            return jwt.decode(self.scope.get("token") or "", settings.SECRET_KEY, algorithms=["HS256"]).get("sid")
        except jwt.InvalidTokenError:
            return None

    async def _link(self, up):
        if not self.session_id:
            return
        from billing.outage import link_down, link_up

        news = await database_sync_to_async(link_up if up else link_down)(self.session_id, self.channel_name)
        if news or not up:
            await self.channel_layer.group_send(self.admins, {"type": "tokens.changed"})

    @database_sync_to_async
    def _who(self):
        from authentication.models import Users
        from billing.outage import is_employee, watches

        user = Users.objects.select_related("entity").filter(pk=self.user_id).first()
        entity = getattr(user, "entity", None)
        if entity is None:
            return None, False
        boss = watches(user, entity)
        return (entity.pk, boss) if boss or is_employee(user, entity) else (None, False)

    @database_sync_to_async
    def _state(self):
        from billing.outage import tokens_state

        return tokens_state(self.user_id, self.watches)
