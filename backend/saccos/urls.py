from django.urls import path
from . import community_views, membership_views, views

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
    # A white-label SACCO's public name, colours and contacts (saccos/whitelabel.py).
    path("brand", community_views.saccoBrandAPIView, name="sacco-brand-apiview"),
    # Joining with the SACCO's membership form (saccos/membership.py).
    path("membership", membership_views.membershipAPIView, name="sacco-membership-apiview"),
    path("membership/documents", membership_views.membershipDocumentsAPIView, name="sacco-membership-documents"),
    path("membership/documents/<uuid:pk>", membership_views.membershipDocumentFileView, name="sacco-membership-document-file"),
    path("membership/identity", membership_views.membershipIdentityAPIView, name="sacco-membership-identity"),
    path("membership/applications/<uuid:pk>/id-photo/<str:side>", membership_views.membershipIdPhotoView, name="sacco-membership-id-photo"),

 path("members/register", views.SaccoUserRegisterView.as_view(), name="corporate-register"),

]