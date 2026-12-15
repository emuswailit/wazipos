from django.urls import path

from aiconsole import views

urlpatterns = [
    path("", views.consoleAPIView, name="ai-console"),
    path("upload/", views.consoleUploadView, name="ai-console-upload"),
    path("files/<uuid:file_id>/", views.consoleFileView, name="ai-console-file"),
]
