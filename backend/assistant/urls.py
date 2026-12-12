from django.urls import path

from assistant import views

urlpatterns = [path("", views.assistantAPIView, name="assistant")]
