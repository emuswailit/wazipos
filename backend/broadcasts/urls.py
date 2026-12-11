from django.urls import path

from broadcasts import views

urlpatterns = [
    path("", views.broadcastsAPIView, name="broadcasts-api-view"),
    # One-tap "stop messages" from a broadcast email (no sign-in; signed link).
    path("stop", views.stopFromEmailView, name="broadcasts-stop"),
]
