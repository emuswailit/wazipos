# retailers/boutique_views.py
#   POST /api/v1/retailers/boutique     sizes & colours (retailers/boutique.py)
#   POST /api/v1/retailers/dispensing   the dispensing register (retailers/dispensing.py)
from rest_framework import exceptions, permissions
from rest_framework.decorators import api_view, permission_classes

from core.responses import custom_errors_response, custom_success_message

from . import dispensing as dp


# Alias of POST /api/v1/products/variants (the shared sizes & colours endpoint).
from products.variants_views import variantsAPIView as boutiqueAPIView  # noqa: E402,F401


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def dispensingAPIView(request):
    data, user = request.data, request.user
    entity = getattr(user, "entity", None)
    if not entity or str(entity.entity_type) not in ("PharmaceuticalRetailer", "AgrovetRetailer", "GeneralRetailer"):
        return custom_errors_response(1, "Not available", ["The dispensing register is for pharmacies and agrovets"])
    if str(data.get("action") or "") == "GetDispensingRegister":
        return custom_success_message(0, "Register", dp.register(user, data), "records")
    raise exceptions.ValidationError("Action is unknown")
