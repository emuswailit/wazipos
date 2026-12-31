from django.urls import path

from jobtokens import views

urlpatterns = [path("", views.jobTokensAPIView, name="job-tokens")]
