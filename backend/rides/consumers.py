# rides/consumers.py: ws/rides/?token=<jwt>
#
# One socket for the passenger, the rider and the admin page. It only says that something changed
# (and where the rider is, to the people on the ride); the app then asks for the details over HTTP,
# where each side is shown only what it may see. Everything also works without it, more slowly.
#   {"event": "changed", "ride"}    {"event": "position", "ride", "position", "km_left", "minutes_left"}
#   {"event": "offer" | "offer_gone", "offer"}    {"event": "passenger", ...}    admins: "rider", "report", "settings"
# Close codes: 4001 = not signed in, 4002 / 4003 = invalid / expired (chats/middleware.py).

from channels.generic.websocket import AsyncJsonWebsocketConsumer


class RidesConsumer(AsyncJsonWebsocketConsumer):
    joined = ()

    async def connect(self):
        from core.access import is_platform_admin
        from rides.services.common import ADMIN_GROUP, user_group

        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=self.scope.get("close_code") or 4001)
            return
        self.joined = (user_group(user.pk), *([ADMIN_GROUP] if is_platform_admin(user) else []))
        for g in self.joined:
            await self.channel_layer.group_add(g, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        for g in self.joined:
            await self.channel_layer.group_discard(g, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if content.get("type") == "ping":
            await self.send_json({"event": "pong"})

    async def ride_message(self, event):
        await self.send_json(event["payload"])
