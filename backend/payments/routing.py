from django.urls import path

from payments import consumers

payments_websocket_urlpatterns = [
    # System super user: every JamboPay wallet account and balance, refreshed every 5 minutes.
    path("ws/payments/jambopay-accounts/", consumers.JambopayAccountsConsumer.as_asgi()),
    # System super user: the WaziPOS system till's balance, on connect and every 2 minutes.
    path("ws/payments/system-till-balance/", consumers.SystemTillBalanceConsumer.as_asgi()),
    # System super user: every account under the main JamboPay tenant, on connect and every 5 minutes.
    path("ws/payments/jambopay-tenant-accounts/", consumers.JambopayTenantAccountsConsumer.as_asgi()),
]
