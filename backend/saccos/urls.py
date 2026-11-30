from django.urls import path
from . import community_views, views

urlpatterns = [
    # Variation retailer-receipts urls
    path(
        "staff",
        views.saccoStaffAPIView,
        name="sacco-staff-apiview",
    ),
    path(
        "member",
        views.saccoMemberAPIView,
        name="sacco-apiview",
    ),
    # Member contributions from WaziPOS wallets + the Sacco console (saccos/community.py).
    path("community", community_views.saccoCommunityAPIView, name="sacco-community-apiview"),

 path("members/register", views.SaccoUserRegisterView.as_view(), name="corporate-register"),

]