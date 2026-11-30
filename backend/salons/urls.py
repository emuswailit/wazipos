from django.urls import path

from salons import views

urlpatterns = [
    path("", views.salonsAPIView, name="salons-api-view"),
]
