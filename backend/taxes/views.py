# taxes/views.py — POST /api/v1/taxes/  {action, ...}  (multipart for certificate uploads)
#
# Business admins (owner, administrator, *SuperAdmin) — data.entity defaults to the user's business:
#   GetTaxOptions                                   legal forms, product tax codes
#   GetTaxProfile {entity?}                         the profile (staff see the VAT status line only)
#   UpdateTaxProfile {entity?, legal_form?, registration_number?, kra_pin?, vat_registered?,
#       vat_registered_from?, remove_*_certificate?} + files kra_pin_certificate, registration_certificate
#   GetTaxInvoices {entity?, from?, to?, page?}     the business's invoices and credit notes
#   GetTaxSummary {entity?, year, month}            VAT on sales (by code) and on purchases, for returns
#   ExportTaxInvoices {entity?, from, to}           CSV
#   SetBuyerPin {invoice, kra_pin}                  a business customer's PIN on an invoice (not yet on eTIMS)
#   GetUnclassifiedProducts {entity?}               products without a VAT class (manufacturers / own products)
#   SetProductTaxCode {product, tax_code, etims_item_class_code?}
# Anyone party to a sale (seller staff, buyer business staff, the customer) and WaziPOS admins:
#   GetReceiptTax {kind, order}                     the tax block for the receipt / bill (issues the invoice if paid)
# WaziPOS admins:
#   GetTaxReviews {filter?: WAITING|VERIFIED|DECLARED|REJECTED|NOT_REGISTERED, q?}
#   ReviewTaxProfile {entity, decision: VERIFY_VAT|REJECT_VAT|DOCUMENTS_OK, note?, vat_registered_from?}
#   SetEtims {entity, mode, branch_id?, device_serial?, connected?}
#   IssueTaxInvoices {days?}                        issue missing invoices now (also runs daily)

import datetime

from django.http import HttpResponse
from django.utils import timezone
from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser

from core.responses import custom_errors_response, custom_success_message
from taxes import compliance, invoices
from taxes import profiles as pf
from taxes import rules
from taxes.models import TaxInvoices

PAGE = 50


def _ok(msg, data, key="data"):
    return custom_success_message(0, msg, data, key)


def _err(e):
    return custom_errors_response(1, e.message, e.errors)


def _date(value, default):
    if value in (None, ""):
        return default
    try:
        return datetime.date.fromisoformat(str(value)[:10])
    except ValueError:
        raise pf.TaxError("Dates look like 2026-12-31")


def _range(data):
    today = timezone.localdate()
    start = _date(data.get("from"), today.replace(day=1))
    end = _date(data.get("to"), today)
    if end < start:
        raise pf.TaxError("The end date is before the start date")
    tz = timezone.get_current_timezone()
    return (timezone.make_aware(datetime.datetime.combine(start, datetime.time.min), tz),
            timezone.make_aware(datetime.datetime.combine(end, datetime.time.max), tz))


def _party(user, kind, order):
    """May this person see the sale's tax block?"""
    if pf.is_platform_admin(user):
        return True
    uid, eid = user.pk, getattr(user, "entity_id", None)
    for attr in ("customer_id", "owner_id"):
        if getattr(order, attr, None) == uid:
            return True
    ids = set()
    for attr in ("entity_id", "wholesaler_id", "retailer_id", "distributor_id", "manufacturer_id"):
        v = getattr(order, attr, None)
        if v:
            ids.add(v)
    return bool(eid and eid in ids)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser, MultiPartParser, FormParser])
def taxesAPIView(request):
    user, data = request.user, request.data
    action = str(data.get("action") or "")
    try:
        return _act(request, user, data, action)
    except pf.TaxError as e:
        return _err(e)


def _act(request, user, data, action):
    if action == "GetTaxOptions":
        return _ok("Tax options", pf.options(), "options")

    if action == "GetTaxProfile":
        from authentication.models import Entities

        eid = str(data.get("entity") or "") or (str(user.entity_id) if user.entity_id else "")
        entity = Entities.objects.filter(id=eid).first() if eid else None
        if entity is None:
            raise pf.TaxError("Business not found")
        p = pf.profile_for(entity)
        if pf.can_view(user, entity):
            return _ok("Tax details", pf.profile_out(p, user), "profile")
        if getattr(user, "entity_id", None) == entity.id:
            return _ok("Tax status", {"entity": str(entity.id), "vat_status": p.vat_status, "charges_vat": pf._charges(entity),
                                      "status_line": pf.status_line(p), "kra_pin": p.kra_pin}, "profile")
        raise pf.TaxError("You can't see this business's tax details")

    if action == "UpdateTaxProfile":
        p = pf.update_profile(user, data, request.FILES)
        return _ok("Tax details saved", pf.profile_out(p, user), "profile")

    if action == "GetReceiptTax":
        kind = str(data.get("kind") or "")
        if kind not in invoices.BUILDERS:
            raise pf.TaxError("Unknown kind of sale")
        order = invoices.order_of(kind, str(data.get("order") or ""))
        if order is None:
            raise pf.TaxError("Sale not found")
        if not _party(user, kind, order):
            raise pf.TaxError("You can't see this sale")
        from core.tax import active

        if not active():
            return _ok("Tax", None, "tax")  # silent until eTIMS: receipts and invoices show no tax
        invoices.issue(kind, order)  # once paid; no-op otherwise
        return _ok("Tax", invoices.breakdown(kind, order), "tax")

    if action == "SetBuyerPin":
        inv = TaxInvoices.objects.select_related("seller").filter(id=str(data.get("invoice") or "")).first()
        if inv is None or not (pf.is_platform_admin(user) or getattr(user, "entity_id", None) == inv.seller_id):
            raise pf.TaxError("Invoice not found")
        if inv.etims_status == TaxInvoices.EtimsStatus.SENT:
            raise pf.TaxError("This invoice is already with KRA; issue a credit note and a new invoice instead")
        pin = rules.clean_pin(data.get("kra_pin"))
        errors = rules.pin_errors(pin)
        if errors:
            raise pf.TaxError(errors[0], errors)
        inv.buyer_kra_pin = pin
        if data.get("buyer_name"):
            inv.buyer_name = str(data.get("buyer_name")).strip()[:256]
        inv.save(update_fields=["buyer_kra_pin", "buyer_name"])
        return _ok("Buyer's KRA PIN added", invoices.invoice_out(inv), "invoice")

    if action == "GetTaxInvoices":
        entity = pf.entity_for(user, data)
        start, end = _range(data)
        qs = TaxInvoices.objects.filter(seller=entity, issued_at__gte=start, issued_at__lte=end).order_by("-issued_at")
        try:
            page = max(1, int(data.get("page") or 1))
        except (TypeError, ValueError):
            page = 1
        total = qs.count()
        rows = [invoices.invoice_out(i) for i in qs[(page - 1) * PAGE: page * PAGE]]
        return _ok("Tax invoices", {"invoices": rows, "page": page, "pages": max(1, -(-total // PAGE)), "count": total}, "data")

    if action == "GetTaxSummary":
        entity = pf.entity_for(user, data)
        y, m = compliance.previous_month()
        try:
            year, month = int(data.get("year") or y), int(data.get("month") or m)
            datetime.date(year, month, 1)
        except (TypeError, ValueError):
            raise pf.TaxError("Pick a month")
        out = compliance.summary(entity, year, month)
        out["purchases"] = compliance.purchases(entity, year, month)
        out["profile"] = pf.profile_out(pf.profile_for(entity), user, with_files=False)
        return _ok("Tax summary", out, "summary")

    if action == "ExportTaxInvoices":
        entity = pf.entity_for(user, data)
        start, end = _range(data)
        resp = HttpResponse(compliance.invoices_csv(entity, start, end), content_type="text/csv")
        resp["Content-Disposition"] = f'attachment; filename="tax-invoices-{start:%Y%m%d}-{end:%Y%m%d}.csv"'
        return resp

    if action == "GetUnclassifiedProducts":
        from products.models import Products

        qs = Products.objects.filter(tax_code="")
        if not pf.is_platform_admin(user):
            entity = pf.entity_for(user, data)
            qs = qs.filter(manufacturer=entity) | qs.filter(private_to=entity)
        rows = [{"id": str(p.id), "title": p.title, "is_vatable": str(p.is_vatable).lower() == "true",
                 "suggested": "B" if str(p.is_vatable).lower() == "true" else "A"} for p in qs.order_by("title")[:500]]
        return _ok("Products without a VAT class", rows, "products")

    if action == "SetProductTaxCode":
        from products.models import Products

        product = Products.objects.filter(id=str(data.get("product") or "")).first()
        if product is None:
            raise pf.TaxError("Product not found")
        from authentication.models import Entities

        owner_ids = {product.manufacturer_id, product.private_to_id} - {None}
        allowed = pf.is_platform_admin(user) or any(pf.can_manage(user, e) for e in Entities.objects.filter(id__in=owner_ids))
        if not allowed:
            raise pf.TaxError("Only the product's manufacturer (or WaziPOS) sets its VAT class")
        code = str(data.get("tax_code") or "").strip().upper()
        if code not in ("A", "B", "C", "E"):
            raise pf.TaxError("Pick standard 16%, reduced 8%, zero-rated or exempt")
        product.tax_code = code
        if "etims_item_class_code" in data:
            product.etims_item_class_code = str(data.get("etims_item_class_code") or "").strip()[:20]
        product.save()  # keeps is_vatable in step
        from core.tax import CODE_LABELS

        return _ok("VAT class saved", {"id": str(product.id), "tax_code": code, "label": CODE_LABELS[code]}, "product")

    # ---------------------------------------------------------------- WaziPOS admins
    if action in ("GetTaxReviews", "ReviewTaxProfile", "SetEtims", "IssueTaxInvoices") and not pf.is_platform_admin(user):
        raise pf.TaxError("Only WaziPOS admins can do this")

    if action == "GetTaxReviews":
        return _ok("Tax checks", [pf.profile_out(p, user) for p in pf.review_queue(data)], "profiles")

    if action == "ReviewTaxProfile":
        p = pf.review(user, data)
        _log(user, action, data)
        return _ok("Saved", pf.profile_out(p, user), "profile")

    if action == "SetEtims":
        p = pf.set_etims(user, data)
        _log(user, action, data)
        return _ok("eTIMS set-up saved", pf.profile_out(p, user), "profile")

    if action == "IssueTaxInvoices":
        try:
            days = min(365, max(1, int(data.get("days") or 3)))
        except (TypeError, ValueError):
            days = 3
        return _ok("Tax invoices issued", invoices.sweep(days=days), "issued")

    raise pf.TaxError("Unknown action")


def _log(user, action, data):
    try:
        from network.services import log_admin_action

        log_admin_action(user, action, {k: v for k, v in dict(data).items() if k != "action"}, None)
    except Exception:  # noqa: BLE001 - the admin log is best effort
        pass
