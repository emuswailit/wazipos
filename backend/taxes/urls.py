# taxes/urls.py — /api/v1/taxes/ (see taxes/views.py)
from django.urls import path

from taxes import views

urlpatterns = [
    path("", views.taxesAPIView, name="taxes"),
]
