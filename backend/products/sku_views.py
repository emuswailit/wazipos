# products/sku_views.py — POST /api/v1/products/skus {action}: a business's SKUs (products/skus.py).
#   Staff:  GetMySkus {q?, scope? IN_STOCK|REORDER} · UpdateSku {sku, code?, selling_price?, reorder_level?,
#           is_listed?, is_active?} · GetSkuLines {sku}  (its stock lines, the next sale's first)
#   Buyers: GetSellerSkus {seller, q?}  (listed, in-stock SKUs of a shop / wholesaler / distributor /
#           manufacturer — order them with {sku, quantity}; the seller's stock lines are used expiring first)
from rest_framework import exceptions, permissions
from rest_framework.decorators import api_view, permission_classes

from core.responses import custom_errors_response, custom_success_message

from . import skus as sk


def _staff_entity(user):
    from distributors.services.access import works_at

    entity = getattr(user, "entity", None)
    if not entity or (entity.owner_id != user.id and not works_at(user, entity)):
        raise ValueError("Only the business's staff can manage its items")
    return entity


def _line_out(line, tier):
    return {
        "id": str(line.pk), "batch": getattr(line, "batch", None),
        "expiry_date": line.expiry_date.isoformat() if getattr(line, "expiry_date", None) else None,
        "quantity": int(getattr(line, sk.QTY_FIELD[tier], 0) or 0), "price": str(sk.line_price(line)),
        "received": line.created.isoformat() if getattr(line, "created", None) else None,
    }


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def skusAPIView(request):
    from authentication.models import Entities
    from products.models import StockKeepingUnit

    data, user = request.data, request.user
    action = str(data.get("action") or "")
    try:
        if action == "GetMySkus":
            return custom_success_message(0, "Items", sk.list_skus(_staff_entity(user), data), "skus")
        if action == "UpdateSku":
            return custom_success_message(0, "Item saved", sk.update_sku(_staff_entity(user), data), "sku")
        if action == "GetSkuLines":
            entity = _staff_entity(user)
            sku = StockKeepingUnit.objects.filter(id=data.get("sku") or None, entity=entity).first()
            if not sku:
                raise ValueError("Item not found")
            lines = list(sk.selling_lines(sku))
            return custom_success_message(0, "Stock lines", {"sku": sk.sku_row(sku), "lines": [_line_out(l, sku.tier) for l in lines]}, "detail")
        if action == "GetStockMovements":
            # {product? | sku? | line?, kind?, from?, to?}: the movement log (products/movements.py).
            from products.movements import movement_out, movements_for

            entity = _staff_entity(user)
            return custom_success_message(0, "Movements", [movement_out(m) for m in movements_for(entity, data)], "movements")
        if action == "GetProductUnits":
            from products.ladder import ladder
            from products.models import Products

            p = Products.objects.filter(id=data.get("product") or None).first()
            if not p:
                raise ValueError("Product not found")
            return custom_success_message(0, "Units", [r.out() for r in ladder(p)], "units")
        if action == "SaveProductUnits":
            from products.ladder import LadderError, save_ladder
            from products.models import Products

            p = Products.objects.filter(id=data.get("product") or None).first()
            if not p:
                raise ValueError("Product not found")
            owner = getattr(user, "entity_id", None) and p.manufacturer_id == user.entity_id
            if not (user.is_staff or user.is_superuser or owner):
                raise ValueError("Only WaziPOS admins or the product's manufacturer define its units")
            try:
                rows = save_ladder(p, data.get("units") or [], data.get("base_content"), data.get("base_measure"))
            except LadderError as e:
                raise ValueError(str(e))
            return custom_success_message(0, "Units saved", rows, "units")
        if action == "GetSellerSkus":
            seller = Entities.objects.filter(id=data.get("seller") or None, is_active=True).first()
            if not seller:
                raise ValueError("Seller not found")
            return custom_success_message(0, "Items", sk.list_skus(seller, data, staff=False), "skus")
    except ValueError as e:
        return custom_errors_response(1, str(e), [str(e)])
    raise exceptions.ValidationError(f"Action {action} is unknown")
