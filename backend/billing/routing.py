from django.urls import path

from billing import consumers

billing_websocket_urlpatterns = [
    # Tokens bought / run out, and what waits unsent on staff devices (billing/outage.py).
    path("ws/billing/tokens/", consumers.TokensConsumer.as_asgi()),
]
