# core/tax.py — the one VAT rule for every sale on WaziPOS (goods orders and services).
#
# SILENT UNTIL eTIMS (user rule, 2026-12-12): every price a vendor sets is taken as INCLUSIVE of
# all taxes — product prices include VAT, service prices include withholding tax — and WaziPOS
# adds, deducts, shows and reminds about no tax at all until the eTIMS integration is done.
# ACTIVE below is that switch: while False, every function here returns no code and no tax, so
# order totals are exactly the vendor's prices. The rules underneath are kept for eTIMS.
#
# Kenya (VAT Act 2013): only a VAT-REGISTERED seller may charge VAT or issue a tax invoice.
# So VAT on a line depends on two things:
#   1. the SELLER: charges VAT only when its tax profile (taxes.EntityTaxProfile) is VERIFIED by a
#      WaziPOS admin (from its KRA PIN certificate), from its VAT registration date;
#   2. the PRODUCT's tax class (Products.tax_code; legacy Products.is_vatable as the fallback).
#
# Tax codes are KRA eTIMS's tax types, so invoices go to eTIMS unchanged later (taxes/invoices.py):
#   A  exempt                    no VAT, no input claim (most medicines, unprocessed food, ...)
#   B  standard rate (16%)       tax.vat_standard_pct
#   C  zero-rated (0%)           VAT at 0%, input claimable (some exports, milk, ...)
#   D  non-VAT                   the seller is not VAT-registered: never any VAT on its sales
#   E  reduced rate (8%)         tax.vat_reduced_pct (petroleum products)
#
# Two ways prices carry VAT:
#   EXCLUSIVE  goods orders (customer, retailer, wholesaler, purchase orders): VAT is ADDED to the
#              price paid per unit after discounts                  -> unit_vat / line_vat
#   INCLUSIVE  services and hospitality (restaurants, bars, hotel stays, salons, garages): the menu
#              price already includes VAT; it is shown on the bill  -> inclusive_vat
# Delivery fees go to carriers, not the seller: never on the seller's invoice.
#
# Where each applies:
#   customer orders      retailers/utils/retailer_utils.py (+ CustomerOrders.recalculate)
#   retailer orders      wholesalers.RetailerOrderItems._apply_vat, retailers indent ordering
#   wholesaler orders    distributors/services/orders.py
#   purchase orders      manufacturers/services/orders.py
#   bills (inclusive)    taxes/invoices.py -> the "tax" block on every receipt and bill

import time
from decimal import ROUND_HALF_UP, Decimal

_CENT = Decimal("0.01")
ZERO = Decimal("0.00")

EXEMPT, STANDARD, ZERO_RATED, NON_VAT, REDUCED = "A", "B", "C", "D", "E"
PRODUCT_CODES = (EXEMPT, STANDARD, ZERO_RATED, REDUCED)  # what a product can be (D is about the seller)
CODE_LABELS = {
    EXEMPT: "Exempt",
    STANDARD: "Standard rate",
    ZERO_RATED: "Zero-rated",
    NON_VAT: "Not VAT-registered",
    REDUCED: "Reduced rate",
}

# Kept for old imports; the live rate is the system setting tax.vat_standard_pct.
VAT_RATE = Decimal("0.16")

# False until eTIMS is integrated: prices are tax-inclusive and WaziPOS is silent on taxes.
ACTIVE = False


def active() -> bool:
    """WaziPOS computes, shows and reminds about taxes (only once eTIMS is integrated)."""
    return bool(ACTIVE)

_cache = {"at": 0.0, "rates": None}


def q(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(_CENT, rounding=ROUND_HALF_UP)


def rates():
    """{code: rate as a fraction}. Standard and reduced rates come from system settings (cached a minute)."""
    now = time.monotonic()
    if _cache["rates"] is None or now - _cache["at"] > 60:
        standard, reduced = Decimal("16"), Decimal("8")
        try:
            from authentication import system_settings

            standard = Decimal(str(system_settings.get("tax.vat_standard_pct")))
            reduced = Decimal(str(system_settings.get("tax.vat_reduced_pct")))
        except Exception:  # noqa: BLE001 - before settings exist, or outside Django
            pass
        _cache["rates"] = {
            EXEMPT: ZERO, ZERO_RATED: ZERO, NON_VAT: ZERO,
            STANDARD: standard / Decimal("100"), REDUCED: reduced / Decimal("100"),
        }
        _cache["at"] = now
    return _cache["rates"]


def rate_pct(code) -> Decimal:
    return q(rates().get(code, ZERO) * Decimal("100"))


# ---------------------------------------------------------------- products

def product_tax_code(product) -> str:
    """The product's tax class: its tax_code, else B when the legacy is_vatable is "true", else A."""
    if product is None:
        return EXEMPT
    code = str(getattr(product, "tax_code", "") or "").strip().upper()
    if code in PRODUCT_CODES:
        return code
    return STANDARD if str(getattr(product, "is_vatable", "false")).strip().lower() == "true" else EXEMPT


def is_vatable(product) -> bool:
    """The product carries VAT above 0% when sold by a VAT-registered seller (B or E)."""
    return product_tax_code(product) in (STANDARD, REDUCED)


# ---------------------------------------------------------------- sellers

def _profile(entity):
    if entity is None:
        return None
    try:
        return entity.tax_profile  # taxes.EntityTaxProfile (one-to-one), cached on the instance
    except Exception:  # noqa: BLE001 - no profile yet, or a stand-in
        return None


def charges_vat(entity, on=None) -> bool:
    """
    The seller may charge VAT: its VAT registration was VERIFIED by WaziPOS, and `on` (today by
    default) is on or after its VAT registration date. A business that only declared it does not.
    """
    if not active():
        return False
    p = _profile(entity)
    if p is None or getattr(p, "vat_status", "") != "VERIFIED":
        return False
    start = getattr(p, "vat_registered_from", None)
    if start is None:
        return True
    if on is None:
        from django.utils import timezone

        on = timezone.localdate()
    return start <= on


def line_code(product, seller) -> str:
    """The tax code printed on the line: D for every line of a seller that is not VAT-registered;
    none at all while taxes are silent (prices are tax-inclusive)."""
    if not active():
        return ""
    return product_tax_code(product) if charges_vat(seller) else NON_VAT


# ---------------------------------------------------------------- amounts

def vat_on(net_amount, code) -> Decimal:
    """VAT ADDED to a net (VAT-exclusive) amount at this code's rate."""
    if not active():
        return ZERO
    return q(Decimal(str(net_amount or 0)) * rates().get(code, ZERO))


def vat_in(gross_amount, code) -> Decimal:
    """VAT INSIDE a VAT-inclusive amount at this code's rate (gross x r / (1 + r))."""
    if not active():
        return ZERO
    r = rates().get(code, ZERO)
    if r <= 0:
        return ZERO
    return q(Decimal(str(gross_amount or 0)) * r / (Decimal("1") + r))


def unit_vat(net_unit_price, product, seller) -> Decimal:
    """VAT on one unit sold at net_unit_price (after discounts), added on top. 0 when the seller isn't VAT-registered."""
    return vat_on(net_unit_price, line_code(product, seller))


def line_vat(net_line_total, product, seller) -> Decimal:
    """VAT on a whole line (net total after discounts), added on top."""
    return vat_on(net_line_total, line_code(product, seller))


def service_code(seller, code=STANDARD) -> str:
    """Services and meals are standard-rated: B for a VAT-registered seller, else D; none while silent."""
    if not active():
        return ""
    return code if charges_vat(seller) else NON_VAT


def inclusive_vat(gross_amount, seller, code=STANDARD) -> Decimal:
    """VAT inside a menu / service price (restaurants, bars, hotels, salons)."""
    return vat_in(gross_amount, service_code(seller, code))


def unclaimable_vat(unit_price, product, seller, buyer) -> Decimal:
    """
    VAT a buyer pays per unit and can't claim back as input VAT: all of it when the buyer is not
    VAT-registered (it is part of its cost), none when it is. 0 when the seller charges none.
    """
    if buyer is None or charges_vat(buyer):
        return ZERO
    return unit_vat(unit_price, product, seller)
