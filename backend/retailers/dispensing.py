# retailers/dispensing.py
#
# Selling regulated items at pharmacies and agrovets (Products.supply_class):
#
#   OTC          over the counter — no checks.
#   POM          prescription only.
#                  agrovets: the buyer and a vet's prescription are required
#                            (prescriber + registration no., or a prescription reference);
#                  pharmacies: recorded when details are given (their prescription flow
#                            is unchanged: prescriptions/ digitised orders).
#   CONTROLLED   any shop: the buyer's name, phone and ID number AND the prescription /
#                permit (prescriber, registration no., reference) are required.
#
# Shoppers can't buy POM or CONTROLLED items online — only at the counter.
# Every POM / CONTROLLED item sold at a pharmacy or agrovet is written to the dispensing
# register (retailers.DispensingRecord), with the veterinary withdrawal periods told to
# the buyer.
#
# Wired into retailer_utils.create_customer_order / create_express_customer_order_data:
#   check(entity, origin, receipt_ids, details)   -> errors (before the order is made)
#   record(order, entity, user, details)          -> after its items are saved
# details = order "dispensing": {buyer_name, buyer_phone, buyer_id_number, prescriber_name,
#   prescriber_reg_no, prescription_ref, species, purpose}

from decimal import Decimal

REGISTER_TYPES = ("PharmaceuticalRetailer", "Dispensary", "AgrovetRetailer")
POM_CHECK_TYPES = ("AgrovetRetailer",)
REGULATED = ("POM", "CONTROLLED")


def _s(d, k, n=120):
    return str((d or {}).get(k) or "").strip()[:n]


def withdrawal_note(product):
    """'Withdrawal: meat 28 d, milk 4 d' (veterinary), or ''."""
    parts = []
    for label, days in (("meat", product.withdrawal_meat_days), ("milk", product.withdrawal_milk_days), ("eggs", product.withdrawal_eggs_days)):
        if days is not None:
            parts.append(f"{label} {days} d" if days else f"{label} none")
    return ("Withdrawal: " + ", ".join(parts)) if parts else ""


def _receipts(ids):
    from retailers.models import RetailerReceipts

    ids = [str(i) for i in ids if i]
    return list(RetailerReceipts.objects.filter(id__in=ids).select_related("product"))


def check(entity, origin, receipt_ids, details):
    """Errors that stop the sale ([] = fine)."""
    receipts = _receipts(receipt_ids)
    regulated = [r for r in receipts if r.product.effective_supply_class in REGULATED]
    if not regulated:
        return []
    etype = str(getattr(entity, "entity_type", "") or "")
    names = ", ".join(sorted({r.product.title for r in regulated}))
    if str(origin).upper() == "CUSTOMER":
        return [f"{names} can only be bought at the shop counter (prescription needed)"]
    d = details or {}
    errors = []
    controlled = [r for r in regulated if r.product.effective_supply_class == "CONTROLLED"]
    pom = [r for r in regulated if r.product.effective_supply_class == "POM"]
    has_rx = (_s(d, "prescriber_name") and _s(d, "prescriber_reg_no")) or _s(d, "prescription_ref")
    if controlled:
        missing = [label for key, label in (("buyer_name", "buyer's name"), ("buyer_phone", "buyer's phone"),
                                            ("buyer_id_number", "buyer's ID number"), ("prescriber_name", "prescriber"),
                                            ("prescriber_reg_no", "prescriber's registration no."),
                                            ("prescription_ref", "prescription / permit reference")) if not _s(d, key)]
        if missing:
            errors.append(f"Controlled ({', '.join(sorted({r.product.title for r in controlled}))}): enter the " + ", ".join(missing))
    if pom and etype in POM_CHECK_TYPES:
        missing = []
        if not _s(d, "buyer_name"):
            missing.append("buyer's name")
        if not _s(d, "buyer_phone"):
            missing.append("buyer's phone")
        if not has_rx:
            missing.append("the vet's prescription (prescriber and registration no., or prescription reference)")
        if missing:
            errors.append(f"Prescription only ({', '.join(sorted({r.product.title for r in pom}))}): enter " + ", ".join(missing))
    return errors


def record(order, entity, user, details):
    """Write the register rows for the order's POM / CONTROLLED items. Returns how many."""
    from retailers.models import CustomerOrderItems, DispensingRecord

    etype = str(getattr(entity, "entity_type", "") or "")
    d = details or {}
    n = 0
    items = CustomerOrderItems.objects.filter(customer_order=order).select_related("retailer_receipt__product")
    for it in items:
        r = it.retailer_receipt
        if not r or not r.product:
            continue
        cls = r.product.effective_supply_class
        if cls not in REGULATED:
            continue
        if etype not in REGISTER_TYPES and cls != "CONTROLLED":
            continue
        if cls == "POM" and etype not in POM_CHECK_TYPES and not _s(d, "buyer_name"):
            continue  # pharmacies: recorded only when the details were given
        qty = Decimal(str(it.total_quantity or it.quantity or it.purchased_quantity or 0))
        DispensingRecord.objects.create(
            entity=entity, owner=user, order=order, retailer_receipt=r, product=r.product,
            product_title=f"{r.product.title}"[:240], supply_class=cls, use_domain=r.product.effective_use_domain,
            batch=r.batch, quantity=qty,
            buyer_name=_s(d, "buyer_name") or str(order.customer_name or "")[:120] or "-",
            buyer_phone=_s(d, "buyer_phone", 30) or str(order.customer_phone or "")[:30],
            buyer_id_number=_s(d, "buyer_id_number", 30),
            prescriber_name=_s(d, "prescriber_name"), prescriber_reg_no=_s(d, "prescriber_reg_no", 60),
            prescription_ref=_s(d, "prescription_ref", 80), species=_s(d, "species"),
            withdrawal_note=withdrawal_note(r.product)[:200], purpose=_s(d, "purpose", 200),
            dispensed_by=user,
        )
        n += 1
    return n


def register_out(row):
    return {
        "id": str(row.id), "created": row.created.isoformat(), "order": str(row.order_id),
        "order_number": getattr(row.order, "order_number", None), "product": str(row.product_id),
        "product_title": row.product_title, "supply_class": row.supply_class, "use_domain": row.use_domain,
        "batch": row.batch, "quantity": str(row.quantity), "buyer_name": row.buyer_name, "buyer_phone": row.buyer_phone,
        "buyer_id_number": row.buyer_id_number, "prescriber_name": row.prescriber_name,
        "prescriber_reg_no": row.prescriber_reg_no, "prescription_ref": row.prescription_ref, "species": row.species,
        "withdrawal_note": row.withdrawal_note, "purpose": row.purpose,
        "dispensed_by": " ".join(x for x in (getattr(row.dispensed_by, "first_name", ""), getattr(row.dispensed_by, "last_name", "")) if x) if row.dispensed_by_id else None,
    }


def register(user, data):
    """The shop's register, newest first: {from, to, supply_class, q}."""
    from datetime import date

    from django.db.models import Q

    from retailers.models import DispensingRecord

    qs = DispensingRecord.objects.filter(entity=user.entity).select_related("order", "dispensed_by")
    cls = str(data.get("supply_class") or "").upper()
    if cls in REGULATED:
        qs = qs.filter(supply_class=cls)
    for key, op in (("from", "created__date__gte"), ("to", "created__date__lte")):
        v = str(data.get(key) or "")[:10]
        if v:
            try:
                qs = qs.filter(**{op: date.fromisoformat(v)})
            except ValueError:
                pass
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(product_title__icontains=q) | Q(buyer_name__icontains=q) | Q(buyer_id_number__icontains=q)
                       | Q(prescription_ref__icontains=q) | Q(prescriber_name__icontains=q))
    return [register_out(r) for r in qs[:1000]]
