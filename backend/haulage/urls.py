from django.urls import path

from haulage import views

app_name = "haulage"

urlpatterns = [
    path("owner", views.ownerAPIView, name="owner"),
    path("customer", views.customerAPIView, name="customer"),
    path("work", views.workAPIView, name="work"),
    path("vendor", views.vendorAPIView, name="vendor"),
    path("admin", views.adminAPIView, name="admin"),
]
