# network/urls.py — /api/v1/network/ (see network/views.py)
from django.urls import path

from network import views

urlpatterns = [
    path("me", views.meAPIView, name="network-me"),
    path("superagent", views.superAgentAPIView, name="network-superagent"),
    path("agent", views.agentAPIView, name="network-agent"),
    path("admin", views.adminAPIView, name="network-admin"),
    path("document", views.documentAPIView, name="network-document"),
    path("export", views.exportAPIView, name="network-export"),
    path("file", views.privateFileAPIView, name="network-private-file"),
]
