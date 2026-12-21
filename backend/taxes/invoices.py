# taxes/invoices.py — the tax breakdown of every sale, and the tax invoice issued once it is paid.
#
# One builder per kind of sale turns an order into lines with KRA eTIMS tax codes (core/tax.py):
#   customer      retail shop sale            retailers.CustomerOrders          VAT added (exclusive)
#   retailer      wholesaler -> retailer      wholesalers.RetailerOrders         VAT added
#   wholesaler    distributor -> wholesaler   distributors.WholesalerOrders      VAT added
#   manufacturer  manufacturer -> distributor manufacturers.DistributorPurchaseOrders  VAT added
#   food          restaurant order            restaurants.FoodOrder              VAT inside the price
#   bar           bar tab                     restaurants.BarInventoryOrder      VAT inside the price
#   stay          hotel stay (one bill)       restaurants.RoomBooking            VAT inside the price
#   salon         salon / garage bill         salons.SalonInvoice                VAT inside the price
#   wazipos       WaziPOS -> a business       subscriptions.SubscriptionPayment  VAT inside the price
#                 (tokens, subscription, stock take; seller: the platform entity, Default)
# Food orders and bar tabs charged to a room are on the stay's invoice, not their own.
# Delivery is the carriers' money, never on the seller's invoice.
#
#   breakdown(kind, order)   the tax block shown on every receipt and bill (paid or not)
#   issue(kind, order)       the numbered TaxInvoices row, once paid (idempotent)
#   sweep(days)              issue every paid sale not yet invoiced (taxes.tasks, every 20 minutes)

import logging
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from core import tax as T

log = logging.getLogger(__name__)
ZERO = Decimal("0.00")

KINDS = ("customer", "retailer", "wholesaler", "manufacturer", "food", "bar", "stay", "salon", "wazipos")
INCLUSIVE_KINDS = {"food", "bar", "stay", "salon", "wazipos"}


def _d(v):
    try:
        return Decimal(str(v if v not in (None, "") else 0))
    except Exception:  # noqa: BLE001
        return ZERO


def _safe(obj, *path):
    for p in path:
        if obj is None:
            return None
        try:
            obj = getattr(obj, p)
        except Exception:  # noqa: BLE001 - missing relation
            return None
    return obj


def _product_name(product, fallback=""):
    if product is None:
        return fallback
    try:
        return product.product_name() or product.title
    except Exception:  # noqa: BLE001
        return getattr(product, "title", "") or fallback


def _legacy_code(product, seller, charged):
    """The code of a line sold before codes were stored: from whether VAT was charged on it."""
    pc = T.product_tax_code(product)
    if charged:
        return pc if pc in (T.STANDARD, T.REDUCED) else T.STANDARD
    return pc if pc in (T.EXEMPT, T.ZERO_RATED) and T.charges_vat(seller) else T.NON_VAT


def _goods_line(name, product, seller, qty, unit, unit_price, discount, net, stored_tax=None, stored_code="", charged=None):
    """
    An exclusive (VAT added) goods line. The line's stored tax code wins. stored_tax: the line's VAT
    as charged (None: work it out from the code). charged: for lines without a code, whether VAT
    was charged (default: stored_tax > 0).
    """
    net = T.q(net)
    code = (stored_code or "").strip().upper()
    if code not in ("A", "B", "C", "D", "E"):
        if charged is None:
            charged = stored_tax is not None and _d(stored_tax) > 0
        code = _legacy_code(product, seller, charged)
    tax = T.q(stored_tax) if stored_tax is not None else T.vat_on(net, code)
    return {
        "name": name, "item_code": str(getattr(product, "key", "") or getattr(product, "id", "") or ""),
        "item_class_code": str(getattr(product, "etims_item_class_code", "") or ""),
        "unit": unit or "", "quantity": str(qty), "unit_price": str(T.q(unit_price)), "discount": str(T.q(discount)),
        "net": str(net), "tax": str(tax), "gross": str(T.q(net + tax)), "tax_code": code,
    }


def _service_line(name, seller, qty, unit_price, gross, product=None, unit=""):
    """An inclusive line (menu / service price includes VAT)."""
    code = T.product_tax_code(product) if product is not None else T.STANDARD
    code = T.service_code(seller, code)
    gross = T.q(gross)
    tax = T.vat_in(gross, code)
    return {
        "name": name, "item_code": str(getattr(product, "key", "") or "") if product is not None else "",
        "item_class_code": str(getattr(product, "etims_item_class_code", "") or "") if product is not None else "",
        "unit": unit, "quantity": str(qty), "unit_price": str(T.q(unit_price)), "discount": "0.00",
        "net": str(T.q(gross - tax)), "tax": str(tax), "gross": str(gross), "tax_code": code,
    }


# ---------------------------------------------------------------- builders: (seller, buyer, reference, lines, paid_at)

def _customer(order):
    from retailers.models import CustomerOrderItems

    seller = order.entity
    lines = []
    for it in CustomerOrderItems.objects.filter(customer_order=order).select_related("retailer_receipt__product"):
        product = _safe(it, "retailer_receipt", "product")
        part = str(getattr(it, "sale_unit", "FULL") or "FULL") == "PART"
        qty = it.part_quantity if part else (it.purchased_quantity or 0)
        net = it.item_net_price_total if it.item_net_price_total is not None else _d(it.item_price_total) - _d(it.item_price_discount_total)
        lines.append(_goods_line(_product_name(product, "Item"), product, seller, qty, it.unit_of_issue, it.item_price,
                                 it.item_price_discount_total, net, it.item_tax_total, getattr(it, "tax_code", "")))
    return seller, None, getattr(order, "order_number", None) or getattr(order, "document_number", None), lines, getattr(order, "paid_at", None)


def _retailer(order):
    from wholesalers.models import RetailerOrderItems

    seller = order.wholesaler
    lines = []
    for it in RetailerOrderItems.objects.filter(retailer_order=order).select_related("wholesaler_receipt__product"):
        product = _safe(it, "wholesaler_receipt", "product")
        net = it.item_net_price_total if it.item_net_price_total not in (None,) else _d(it.item_final_price) * (it.purchased_quantity or 0)
        lines.append(_goods_line(_product_name(product, "Item"), product, seller, it.purchased_quantity or 0, it.unit_of_issue,
                                 it.item_price, it.item_price_discount_total, net, it.item_tax_total, getattr(it, "tax_code", "")))
    return seller, order.retailer, None, lines, getattr(order, "paid_at", None)


def _wholesaler(order):
    from distributors.models import WholesalerOrderItems

    seller = order.distributor
    lines = []
    for it in WholesalerOrderItems.objects.filter(wholesaler_order=order).select_related("distributor_receipt__product"):
        product = _safe(it, "distributor_receipt", "product")
        # item_tax is VAT per unit, rounded: the line's VAT is worked out again from its net total.
        lines.append(_goods_line(_product_name(product, "Item"), product, seller, it.purchased_quantity or 0, it.unit_of_issue,
                                 it.item_price, it.item_price_discount_total, it.item_final_price_total,
                                 None, getattr(it, "tax_code", ""), charged=_d(it.item_tax) > 0))
    return seller, order.wholesaler, None, lines, getattr(order, "paid_at", None)


def _manufacturer(order):
    seller = order.manufacturer
    lines = []
    for it in order.items.select_related("batch__product"):
        product = _safe(it, "batch", "product")
        lines.append(_goods_line(_product_name(product, "Item"), product, seller, it.purchased_quantity, it.unit_of_issue,
                                 it.item_price, it.item_discount_total, it.item_total,
                                 it.item_tax_total if getattr(it, "tax_code", "") else None, getattr(it, "tax_code", ""),
                                 charged=_d(order.tax_total) > 0 and T.is_vatable(product)))
    return seller, order.distributor, None, lines, order.paid_at


def _food(order):
    from restaurants.models import FoodOrderItem

    seller = order.entity
    lines = [_service_line(it.title or _safe(it, "menu_item", "title") or "Food", seller, it.quantity, it.unit_price, it.line_total)
             for it in FoodOrderItem.objects.filter(food_order=order)]
    return seller, None, getattr(order, "document_number", None), lines, order.paid_at


def _bar(order):
    from restaurants.models import BarInventoryOrderItem

    seller = order.entity
    lines = []
    for it in BarInventoryOrderItem.objects.filter(bar_inventory_order=order, is_void=False):
        product = _safe(it, "bar_inventory", "product")
        lines.append(_service_line(it.title or _product_name(product, "Drink"), seller, it.quantity, it.unit_price, it.line_total,
                                   product=product, unit=it.sale_unit or ""))
    return seller, None, order.document_number, lines, order.paid_at


def _stay(booking):
    from restaurants.services.accommodation import folio

    seller = booking.entity
    lines = [_service_line(ln["title"], seller, ln["quantity"], ln["unit_price"], ln["amount"])
             for ln in folio(booking)["lines"] if not ln.get("is_void")]
    return seller, None, booking.document_number, lines, booking.paid_at


def _salon(inv):
    seller = inv.entity
    lines = []
    for ln in inv.lines.filter(is_void=False).select_related("product"):
        product = _safe(ln, "product", "product") if ln.kind == "PRODUCT" else None
        lines.append(_service_line(ln.title, seller, ln.quantity, ln.unit_price, ln.amount, product=product))
    return seller, None, inv.reference, lines, inv.paid_at


def _wazipos(pay):
    from authentication.utils.platform_entity import platform_entity

    seller = platform_entity()
    purpose = str(getattr(pay, "purpose", "") or "SUBSCRIPTION")
    title = {"TOKENS": f"WaziPOS tokens ({T.q(pay.tokens)})", "STOCK_TAKE": "Stock take service"}.get(purpose, "WaziPOS subscription")
    lines = [_service_line(title, seller, 1, pay.amount, pay.amount)]
    return seller, pay.entity, pay.reference_number, lines, getattr(pay, "updated", None)


BUILDERS = {
    "customer": _customer, "retailer": _retailer, "wholesaler": _wholesaler, "manufacturer": _manufacturer,
    "food": _food, "bar": _bar, "stay": _stay, "salon": _salon, "wazipos": _wazipos,
}


def _models():
    from distributors.models import WholesalerOrders
    from manufacturers.models import DistributorPurchaseOrders
    from restaurants.models import BarInventoryOrder, FoodOrder, RoomBooking
    from retailers.models import CustomerOrders
    from salons.models import SalonInvoice
    from subscriptions.models import SubscriptionPayment
    from wholesalers.models import RetailerOrders

    return {
        "customer": (CustomerOrders, {"is_paid": "true"}, {}),
        "retailer": (RetailerOrders, {"is_paid": "true"}, {}),
        "wholesaler": (WholesalerOrders, {"is_paid": "true"}, {}),
        "manufacturer": (DistributorPurchaseOrders, {"is_paid": True}, {}),
        "food": (FoodOrder, {"paid_at__isnull": False, "stay__isnull": True}, {"status": "CANCELLED"}),
        "bar": (BarInventoryOrder, {"is_paid": "true", "stay__isnull": True}, {"status": "CANCELLED"}),
        "stay": (RoomBooking, {"is_paid": "true"}, {"status": "CANCELLED"}),
        "salon": (SalonInvoice, {"status": "PAID"}, {}),
        "wazipos": (SubscriptionPayment, {"status": "SUCCESS", "amount__gt": 0}, {}),
    }


def order_of(kind, order_id):
    spec = _models().get(kind)
    if spec is None:
        return None
    try:
        return spec[0].objects.filter(pk=order_id).first()
    except Exception:  # noqa: BLE001 - a malformed id
        return None


def is_paid(kind, order):
    spec = _models().get(kind)
    if spec is None or order is None:
        return False
    model, want, exclude = spec
    return model.objects.filter(pk=order.pk, **want).exclude(**exclude).exists() if exclude else model.objects.filter(pk=order.pk, **want).exists()


# ---------------------------------------------------------------- totals

def _totals(lines):
    by = {}
    for ln in lines:
        row = by.setdefault(ln["tax_code"], {"net": ZERO, "tax": ZERO, "gross": ZERO})
        for k in ("net", "tax", "gross"):
            row[k] += _d(ln[k])
    net = sum((r["net"] for r in by.values()), ZERO)
    tax = sum((r["tax"] for r in by.values()), ZERO)
    gross = sum((r["gross"] for r in by.values()), ZERO)
    return T.q(net), T.q(tax), T.q(gross), {c: {k: str(T.q(v)) for k, v in r.items()} for c, r in sorted(by.items())}


def _seller_pin(seller):
    from taxes.profiles import profile_for

    p = profile_for(seller)
    return p, (p.kra_pin if p else "")


def breakdown(kind, order, lines=None, built=None):
    """
    The tax block for a receipt or bill: {seller_name, seller_kra_pin, vat_registered, status_line,
    prices_include_vat, net_total, tax_total, gross_total, by_code: [{code, label, rate, net, tax, gross}],
    lines, invoice_number?}.
    """
    from taxes.models import TaxInvoices
    from taxes.profiles import status_line

    inv = TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.SALE).first()
    if inv is not None:
        return invoice_out(inv)
    seller, buyer, reference, lines, _paid = built or BUILDERS[kind](order)
    p, pin = _seller_pin(seller)
    net, tax, gross, by = _totals(lines)
    return {
        "seller_name": getattr(seller, "title", "") or "",
        "seller_kra_pin": pin,
        "vat_registered": T.charges_vat(seller),
        "status_line": status_line(p),
        "prices_include_vat": kind in INCLUSIVE_KINDS,
        "net_total": str(net), "tax_total": str(tax), "gross_total": str(gross),
        "by_code": _by_code_out(by),
        "lines": lines,
        "invoice_number": None,
    }


def bill_tax(seller, amount):
    """
    The light tax block for a bill whose prices include VAT (restaurant, bar, hotel, salon payloads,
    also in lists): one profile lookup, no line queries. The full breakdown: GetReceiptTax.
    None while taxes are silent (core/tax.py): bills show no tax.
    """
    from core.tax import active

    if not active():
        return None
    try:
        from taxes.profiles import profile_for, status_line

        p = profile_for(seller)
        code = T.service_code(seller)
        gross = T.q(amount)
        tax = T.vat_in(gross, code)
        return {
            "seller_kra_pin": p.kra_pin if p else "", "vat_registered": code != T.NON_VAT,
            "status_line": status_line(p), "prices_include_vat": True, "tax_code": code,
            "rate": str(T.rate_pct(code)), "net_total": str(T.q(gross - tax)), "tax_total": str(tax), "gross_total": str(gross),
        }
    except Exception as e:  # noqa: BLE001 - a bill always shows, tax block or not
        log.warning("Tax block failed for %s: %s", getattr(seller, "id", None), e)
        return None


def _by_code_out(by):
    return [{"code": c, "label": T.CODE_LABELS.get(c, c), "rate": str(T.rate_pct(c)), **v} for c, v in sorted(by.items())]


def invoice_out(inv):
    return {
        "id": str(inv.id), "invoice_number": inv.invoice_number, "kind": inv.kind,
        "order_kind": inv.order_kind, "order_id": inv.order_id, "order_reference": inv.order_reference,
        "issued_at": inv.issued_at.isoformat(),
        "seller": str(inv.seller_id), "seller_name": inv.seller_name, "seller_kra_pin": inv.seller_kra_pin,
        "vat_registered": inv.seller_vat_registered,
        "status_line": ("VAT-registered: VAT is charged on its sales" if inv.seller_vat_registered
                        else "Not VAT-registered: no VAT is charged on its sales"),
        "buyer_name": inv.buyer_name, "buyer_kra_pin": inv.buyer_kra_pin,
        "prices_include_vat": inv.prices_include_vat,
        "net_total": str(inv.net_total), "tax_total": str(inv.tax_total), "gross_total": str(inv.gross_total),
        "by_code": _by_code_out(inv.by_code or {}),
        "lines": inv.lines,
        "etims_status": inv.etims_status, "etims_receipt_number": inv.etims_receipt_number, "etims_qr": inv.etims_qr,
    }


# ---------------------------------------------------------------- issuing

def _prefix(seller):
    code = (getattr(seller, "entity_code", "") or "").strip().upper()
    return code or str(seller.pk).replace("-", "")[:6].upper()


def issue(kind, order):
    """The sale's tax invoice, numbered in the seller's sequence. Only for paid sales; None otherwise
    (and None while taxes are silent, core/tax.py)."""
    from core.tax import active

    if not active():
        return None
    from taxes.models import EntityTaxProfile, EtimsMode, TaxInvoices
    from taxes.profiles import profile_for

    if kind not in BUILDERS or order is None:
        return None
    existing = TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.SALE).first()
    if existing is not None:
        return existing
    if not is_paid(kind, order):
        return None
    seller, buyer, reference, lines, paid_at = BUILDERS[kind](order)
    if seller is None or getattr(seller, "is_demo", False) or getattr(buyer, "is_demo", False) or not lines:
        return None  # demo businesses move no real money: no invoices
    net, tax, gross, by = _totals(lines)
    buyer_profile = profile_for(buyer) if buyer is not None else None
    try:
        with transaction.atomic():
            p = EntityTaxProfile.objects.select_for_update().get(pk=profile_for(seller).pk)
            p.last_invoice_number += 1
            p.save(update_fields=["last_invoice_number", "updated"])
            inv = TaxInvoices.objects.create(
                seller=seller, kind=TaxInvoices.Kind.SALE, sequence=p.last_invoice_number,
                invoice_number=f"{_prefix(seller)}-{p.last_invoice_number:06d}",
                order_kind=kind, order_id=str(order.pk), order_reference=str(reference or "")[:64],
                issued_at=paid_at or timezone.now(),
                seller_name=(seller.title or "")[:256], seller_kra_pin=p.kra_pin,
                seller_vat_registered=T.charges_vat(seller),
                buyer=buyer, buyer_name=(getattr(buyer, "title", "") or "")[:256] if buyer is not None else "",
                buyer_kra_pin=(buyer_profile.kra_pin if buyer_profile else ""),
                prices_include_vat=kind in INCLUSIVE_KINDS,
                net_total=net, tax_total=tax, gross_total=gross, by_code=by, lines=lines,
                etims_status=(TaxInvoices.EtimsStatus.PENDING if p.etims_mode != EtimsMode.NONE and p.etims_connected_at
                              else TaxInvoices.EtimsStatus.NOT_CONNECTED),
            )
        return inv
    except IntegrityError:  # issued by another worker at the same moment
        return TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.SALE).first()


def _since_field(model):
    names = {f.name for f in model._meta.get_fields()}
    for f in ("paid_at", "updated", "created"):
        if f in names:
            return f
    return None


def sweep(days=3, limit_per_kind=2000):
    """Issue invoices for sales paid in the last `days` days that have none yet. Returns {kind: issued}."""
    from core.tax import active

    if not active():
        return {}
    from taxes.models import TaxInvoices

    since = timezone.now() - timezone.timedelta(days=days)
    out = {}
    for kind, (model, want, exclude) in _models().items():
        field = _since_field(model)
        qs = model.objects.filter(**want)
        if exclude:
            qs = qs.exclude(**exclude)
        if field:
            fobj = model._meta.get_field(field)
            qs = qs.filter(**{f"{field}__gte": since.date() if fobj.get_internal_type() == "DateField" else since})
        ids = [str(pk) for pk in qs.order_by().values_list("pk", flat=True)[:limit_per_kind]]
        done = set(TaxInvoices.objects.filter(order_kind=kind, order_id__in=ids).values_list("order_id", flat=True))
        n = 0
        for pk in ids:
            if pk in done:
                continue
            try:
                if issue(kind, model.objects.get(pk=pk)):
                    n += 1
            except Exception as e:  # noqa: BLE001 - one bad order never stops the rest
                log.warning("Tax invoice for %s %s not issued: %s", kind, pk, e)
        out[kind] = n
    return out


def credit_note(kind, order, note="Refund"):
    """A full credit note for a refunded sale (reverses its invoice, numbered in the same sequence)."""
    from core.tax import active

    if not active():
        return None
    from taxes.models import EntityTaxProfile, TaxInvoices
    from taxes.profiles import profile_for

    original = TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.SALE).first()
    if original is None:
        return None
    done = TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.CREDIT_NOTE).first()
    if done is not None:
        return done
    neg = lambda v: str(-_d(v))  # noqa: E731
    lines = [{**ln, "net": neg(ln["net"]), "tax": neg(ln["tax"]), "gross": neg(ln["gross"])} for ln in original.lines]
    by = {c: {k: neg(v) for k, v in r.items()} for c, r in (original.by_code or {}).items()}
    try:
        with transaction.atomic():
            p = EntityTaxProfile.objects.select_for_update().get(pk=profile_for(original.seller).pk)
            p.last_invoice_number += 1
            p.save(update_fields=["last_invoice_number", "updated"])
            return TaxInvoices.objects.create(
                seller=original.seller, kind=TaxInvoices.Kind.CREDIT_NOTE, original=original, sequence=p.last_invoice_number,
                invoice_number=f"{_prefix(original.seller)}-{p.last_invoice_number:06d}",
                order_kind=kind, order_id=original.order_id, order_reference=f"{note}: {original.invoice_number}"[:64],
                issued_at=timezone.now(), seller_name=original.seller_name, seller_kra_pin=original.seller_kra_pin,
                seller_vat_registered=original.seller_vat_registered, buyer=original.buyer, buyer_name=original.buyer_name,
                buyer_kra_pin=original.buyer_kra_pin, prices_include_vat=original.prices_include_vat,
                net_total=-original.net_total, tax_total=-original.tax_total, gross_total=-original.gross_total,
                by_code=by, lines=lines, etims_status=original.etims_status if original.etims_status == TaxInvoices.EtimsStatus.NOT_CONNECTED
                else TaxInvoices.EtimsStatus.PENDING,
            )
    except IntegrityError:
        return TaxInvoices.objects.filter(order_kind=kind, order_id=str(order.pk), kind=TaxInvoices.Kind.CREDIT_NOTE).first()
