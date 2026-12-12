from django.urls import path

from farms import views

urlpatterns = [
    path("", views.farmsAPIView, name="farms-api-view"),
]
