from django.urls import path

from rides import views

app_name = "rides"

urlpatterns = [
    path("passenger", views.passengerAPIView, name="passenger"),
    path("rider", views.riderAPIView, name="rider"),
    path("papers", views.papersAPIView, name="papers"),
    path("admin", views.adminAPIView, name="admin"),
    path("shared", views.sharedAPIView, name="shared"),
]
