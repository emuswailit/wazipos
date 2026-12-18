from django.urls import path

from socialauth import views

urlpatterns = [
    path("", views.providersView, name="social-providers"),
    path("<str:provider>/", views.socialSignInView, name="social-sign-in"),
]
