from django.urls import path

from payments import consumers

payments_websocket_urlpatterns = [
    # System super user: every JamboPay wallet account and balance, refreshed every 5 minutes.
    path("ws/payments/jambopay-accounts/", consumers.JambopayAccountsConsumer.as_asgi()),
]
