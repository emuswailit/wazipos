from django.urls import path

from rides import consumers

rides_websocket_urlpatterns = [
    path("ws/rides/", consumers.RidesConsumer.as_asgi()),
]
