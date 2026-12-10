# core/tax.py — VAT on every order line, one rule for every order kind.
#
# A product is VAT-able when Products.is_vatable == "true" (a string field). VAT is charged
# on the price actually paid per unit (after discounts), on top of it, at VAT_RATE, and is
# part of what the buyer pays once: goods + VAT + delivery (logistics/utils/deliveries.py).
#   customer orders      retailers.CustomerOrders.recalculate
#   retailer orders      wholesalers.RetailerOrderItems.save / RetailerOrders.recalculate
#   wholesaler orders    distributors/services/orders.py (on distributors)
#   purchase orders      manufacturers/services/orders.py (on manufacturers)

from decimal import ROUND_HALF_UP, Decimal

VAT_RATE = Decimal("0.16")
_CENT = Decimal("0.01")


def q(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(_CENT, rounding=ROUND_HALF_UP)


def is_vatable(product) -> bool:
    return product is not None and str(getattr(product, "is_vatable", "false")).strip().lower() == "true"


def unit_vat(net_unit_price, product) -> Decimal:
    """VAT on one unit sold at net_unit_price (after discounts)."""
    return q(Decimal(str(net_unit_price or 0)) * VAT_RATE) if is_vatable(product) else Decimal("0.00")


def line_vat(net_line_total, product) -> Decimal:
    """VAT on a whole line (net total after discounts)."""
    return q(Decimal(str(net_line_total or 0)) * VAT_RATE) if is_vatable(product) else Decimal("0.00")
