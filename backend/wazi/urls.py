"""wazi URL Configuration

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/3.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
# from django.urls import re_path as url
from django.contrib import admin
from django.urls import path, include,re_path
from django.conf.urls.static import static
from django.conf import settings
from django.http import JsonResponse
from decouple import config
from rest_framework import permissions
from drf_yasg.views import get_schema_view
from drf_yasg import openapi
from authentication.views import LoginPage, RetiredAuthRoute, RetiredSocialSignIn
from core.email_test import email_test_view


schema_view = get_schema_view(
    openapi.Info(
        title="Wazipos API",
        default_version="v1",
        description="backend application for wazipos",
        terms_of_service="https://www.wazipos.com/policies/terms/",
        contact=openapi.Contact(email="contact@expenses.local"),
        license=openapi.License(name="BSD License"),
    ),
    public=True,
    permission_classes=(permissions.AllowAny,),
)


def api_home(request):
    return JsonResponse({"service": "WaziPOS", "status": "ok"})


# The list of every API address is private: set API_DOCS=True in backend/.env to see it on your own computer.
API_DOCS = config("API_DOCS", default=False, cast=bool)
docs_urls = [
    path("", schema_view.with_ui("swagger", cache_timeout=0), name="schema-swagger-ui"),
    path("redoc/", schema_view.with_ui("redoc", cache_timeout=0), name="schema-redoc"),
]

urlpatterns = (docs_urls if API_DOCS else [path("", api_home, name="api-home")]) + [
    path("api/v1/subscriptions/",include("subscriptions.urls")),
    # re_path(r'^.*$', index),
    # path("", index),
    path("api/v1/ussd/", include("ussd.urls")),
    path("admin/", admin.site.urls),
    # Test email's button (python manage.py send_test_email): signed, read-only server check.
    path("email-test/<str:token>/", email_test_view, name="email_test"),
    path("login/", LoginPage.as_view(), name="login"),
    # Retired: dj-rest-auth login / registration (other token format, users without an
    # entity). Sign-in is /api/v1/authentication/ (Users.tokens()). Google / Facebook sign-in were
    # removed (2026-12-16): their old routes answer with RetiredSocialSignIn.
    re_path(r"^api/v1/auth/(?!google/)", RetiredAuthRoute.as_view(), name="retired_auth"),
      path("api/v1/authentication/", include("authentication.urls")),

    path("api/v1/auth/google/", RetiredSocialSignIn.as_view(), name="google_login"),
    path("api/v1/auth/google/callback/", RetiredSocialSignIn.as_view(), name="google_login_callback"),
    path("api/v1/chats/", include("chats.urls")),
    path("api/v1/hospitals/", include("hospitals.urls")),
    path("api/v1/distributors/", include("distributors.urls")),
    path("api/v1/drugs/", include("drugs.urls")),
    path("api/v1/entitylocations/", include("entitylocations.urls")),
    path("api/v1/expenses/", include("expenses.urls")),
    path("api/v1/loyalty/", include("loyalty.urls")),
    path("api/v1/employees/", include("employees.urls")),
    path("api/v1/logistics/", include("logistics.urls")),
    path("api/v1/manufacturers/", include("manufacturers.urls")),
    path("api/v1/products/", include("products.urls")),
    path("api/v1/payments/", include("payments.urls")),
    path("api/v1/network/", include("network.urls")),
    path("api/v1/taxes/", include("taxes.urls")),
    path("api/v1/parking/", include("parking.urls")),
    path("api/v1/properties/", include("properties.urls")),
    path("api/v1/retailers/", include("retailers.urls")),
    path("api/v1/services/", include("services.urls")),
    path("api/v1/saccos/", include("saccos.urls")),
    path("api/v1/transport/", include("transport.urls")),
    path("api/v1/logistics/", include("logistics.urls")),
    path("api/v1/restaurants/", include("restaurants.urls")),
    path("api/v1/wholesalers/", include("wholesalers.urls")),
    # Captive portal (wifi app). Keep the /hotspots/ path: routers are configured with it.
    path("hotspots/", include("wifi.hotspot_urls", namespace="hotspots")),
    path("api/v1/wifi/", include("wifi.urls")),
    path("api/v1/stats/", include("stats.urls")),
     path("api/v1/analytics/", include("analytics.urls")),
    path("api/v1/stocktakes/", include("stocktakes.urls")),
    path("api/v1/shopguard/", include("shopguard.urls")),
    path("api/v1/insurance/", include("insurance.urls")),
    path("api/v1/credit/", include("credit.urls")),
    path("api/v1/billing/", include("billing.urls")),
    path("api/v1/onboarding/", include("onboarding.urls")),
    path("api/v1/churches/", include("churches.urls")),
    path("api/v1/charities/", include("charities.urls")),
    path("api/v1/salons/", include("salons.urls")),
    path("api/v1/events/", include("events.urls")),
    path("api/v1/farms/", include("farms.urls")),
    path("api/v1/assistant/", include("assistant.urls")),
    path("api/v1/ai-console/", include("aiconsole.urls")),
    path("api/v1/social/", include("socialauth.urls")),
    path("api/v1/broadcasts/", include("broadcasts.urls")),
    path("api/v1/rides/", include("rides.urls")),
    path("api/v1/job-tokens/", include("jobtokens.urls")),
    path("api/v1/haulage/", include("haulage.urls")),
    path("__reload__/", include("django_browser_reload.urls")),
]
urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)

# handler404 = "utils.views.error_404"
# handler500 = "utils.views.error_500"

admin.site.site_header = "Wazipos Admin"
admin.site.site_title = "Wazipos Admin Portal"
admin.site.index_title = "Welcome to the Wazipos Portal"
