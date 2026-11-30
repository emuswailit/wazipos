# products/variants_views.py — POST /api/v1/products/variants {action}: sizes & colours for
# shops, wholesalers, distributors and manufacturers (products/variants.py).
from rest_framework import exceptions, permissions
from rest_framework.decorators import api_view, permission_classes

from core.responses import custom_errors_response, custom_success_message

from . import variants as vr

ACTIONS = {
    "GetSizeScales": (lambda u, d: vr.size_scales(), "Size scales", "scales"),
    "GetVariantProducts": (vr.catalogue, "Items", "products"),
    "GetBoutiqueCatalogue": (vr.catalogue, "Items", "products"),
    "CreateVariantProduct": (vr.create_product, "Item added", "product"),
    "CreateBoutiqueProduct": (vr.create_product, "Item added", "product"),
    "SaveProductVariants": (vr.save_variants, "Sizes and colours saved", "product"),
    "UpdateVariant": (vr.update_variant, "Saved", "variant"),
    "GetVariantStock": (vr.variant_stock, "Stock", "product"),
    "ReceiveVariantStock": (vr.receive, "Stock saved", "product"),
    "SetVariantPrices": (vr.set_prices, "Prices saved", "product"),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def variantsAPIView(request):
    action = str(request.data.get("action") or "")
    if action not in ACTIONS:
        raise exceptions.ValidationError(f"Action {action} is unknown")
    fn, message, label = ACTIONS[action]
    try:
        return custom_success_message(0, message, fn(request.user, request.data), label)
    except vr.VariantError as e:
        return custom_errors_response(1, e.message, e.errors)
