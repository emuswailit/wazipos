from django.urls import path

from charities import views

urlpatterns = [
    path("", views.charityAPIView, name="charity-api-view"),
]
