# taxes/models.py — how each business stands with KRA, and the tax invoices it issues.
#
#   EntityTaxProfile   one per business: its legal form (informal, sole proprietor, company ...),
#                      registration number, KRA PIN, the optional certificates, its VAT status and
#                      its eTIMS set-up. VAT is charged on its sales only once a WaziPOS admin has
#                      VERIFIED its VAT registration (core/tax.py).
#   TaxInvoices        one per paid sale (goods order, restaurant order, bar tab, hotel stay, salon
#                      bill): seller and buyer PINs, lines with their eTIMS tax codes, totals per code.
#                      Numbered per seller in sequence. The eTIMS fields are filled when the business
#                      is connected to KRA eTIMS (a later phase) — the register is ready for it.

import uuid

from django.db import models
from django.utils.translation import gettext_lazy as _

from network.storage import private_storage


def _doc_path(instance, filename):
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "bin").lower()[:5]
    return f"taxes/{uuid.uuid4().hex}.{ext}"


class LegalForm(models.TextChoices):
    INFORMAL = "INFORMAL", _("Informal (not registered)")
    SOLE_PROPRIETOR = "SOLE_PROPRIETOR", _("Sole proprietor (registered business name)")
    PARTNERSHIP = "PARTNERSHIP", _("Partnership")
    LIMITED_COMPANY = "LIMITED_COMPANY", _("Limited company")
    LLP = "LLP", _("Limited liability partnership")
    COOPERATIVE = "COOPERATIVE", _("Co-operative society / sacco")
    NGO = "NGO", _("NGO, charity or foundation")
    SOCIETY = "SOCIETY", _("Society, church or association")
    PUBLIC_BODY = "PUBLIC_BODY", _("Public body")


class VatStatus(models.TextChoices):
    NOT_REGISTERED = "NOT_REGISTERED", _("Not VAT-registered")
    DECLARED = "DECLARED", _("VAT registration waiting for WaziPOS to check")
    VERIFIED = "VERIFIED", _("VAT-registered (checked)")
    REJECTED = "REJECTED", _("VAT registration not accepted")


class EtimsMode(models.TextChoices):
    NONE = "NONE", _("Not connected")
    OSCU = "OSCU", _("Online sales control unit")
    VSCU = "VSCU", _("Virtual sales control unit")


class EntityTaxProfile(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.OneToOneField("authentication.Entities", related_name="tax_profile", on_delete=models.CASCADE)

    # What kind of business it is ("" until the business says).
    legal_form = models.CharField(max_length=20, choices=LegalForm.choices, blank=True, default="", db_index=True)
    registration_number = models.CharField(max_length=40, blank=True, default="")  # BN-..., PVT-..., CPR/...
    registration_certificate = models.FileField(upload_to=_doc_path, storage=private_storage, null=True, blank=True)

    # KRA PIN: the business's own (P...) for companies, partnerships and organisations; the OWNER's
    # personal PIN (A...) for sole proprietors and informal traders (a business name has no PIN).
    kra_pin = models.CharField(max_length=11, blank=True, default="", db_index=True)
    kra_pin_certificate = models.FileField(upload_to=_doc_path, storage=private_storage, null=True, blank=True)
    documents_checked_at = models.DateTimeField(null=True, blank=True)
    documents_checked_by = models.ForeignKey("authentication.Users", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)

    # VAT: declared by the business, verified by a WaziPOS admin from the PIN certificate's obligations.
    vat_status = models.CharField(max_length=16, choices=VatStatus.choices, default=VatStatus.NOT_REGISTERED, db_index=True)
    vat_registered_from = models.DateField(null=True, blank=True)
    vat_declared_at = models.DateTimeField(null=True, blank=True)
    vat_checked_at = models.DateTimeField(null=True, blank=True)
    vat_checked_by = models.ForeignKey("authentication.Users", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    vat_check_note = models.CharField(max_length=300, blank=True, default="")

    # eTIMS (KRA electronic tax invoices) — set up now, connected in a later phase.
    etims_mode = models.CharField(max_length=4, choices=EtimsMode.choices, default=EtimsMode.NONE)
    etims_branch_id = models.CharField(max_length=3, default="00")  # KRA branch (bhfId); "00" = head office
    etims_device_serial = models.CharField(max_length=60, blank=True, default="")
    etims_connected_at = models.DateTimeField(null=True, blank=True)

    # Invoice numbering (one sequence per business, as eTIMS needs).
    last_invoice_number = models.PositiveIntegerField(default=0)

    # Reminders and turnover notices (taxes/compliance.py).
    reminded_at = models.DateTimeField(null=True, blank=True)
    turnover_notice = models.CharField(max_length=4, blank=True, default="")  # "", TOT, VAT
    turnover_notice_at = models.DateTimeField(null=True, blank=True)
    deadline_reminded_on = models.DateField(null=True, blank=True)

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.entity_id} {self.legal_form or '-'} {self.vat_status}"


class TaxInvoices(models.Model):
    class Kind(models.TextChoices):
        SALE = "SALE", _("Sale")
        CREDIT_NOTE = "CREDIT_NOTE", _("Credit note")

    class EtimsStatus(models.TextChoices):
        NOT_CONNECTED = "NOT_CONNECTED", _("Seller not on eTIMS")
        PENDING = "PENDING", _("Waiting to send")
        SENT = "SENT", _("Accepted by KRA")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    seller = models.ForeignKey("authentication.Entities", related_name="tax_invoices", on_delete=models.CASCADE)
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.SALE)
    original = models.ForeignKey("self", related_name="credit_notes", on_delete=models.PROTECT, null=True, blank=True)
    sequence = models.PositiveIntegerField()
    invoice_number = models.CharField(max_length=40, db_index=True)

    # The sale it is for: order kind (customer, retailer, wholesaler, manufacturer, food, bar, stay, salon) + id.
    order_kind = models.CharField(max_length=16, db_index=True)
    order_id = models.CharField(max_length=64)
    order_reference = models.CharField(max_length=64, blank=True, default="")

    issued_at = models.DateTimeField(db_index=True)
    # Snapshots: what was true when the invoice was issued.
    seller_name = models.CharField(max_length=256, blank=True, default="")
    seller_kra_pin = models.CharField(max_length=11, blank=True, default="")
    seller_vat_registered = models.BooleanField(default=False)
    buyer = models.ForeignKey("authentication.Entities", related_name="tax_invoices_received", on_delete=models.SET_NULL, null=True, blank=True)
    buyer_name = models.CharField(max_length=256, blank=True, default="")
    buyer_kra_pin = models.CharField(max_length=11, blank=True, default="")
    prices_include_vat = models.BooleanField(default=False)

    net_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)    # before VAT
    tax_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)    # VAT
    gross_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # what the buyer paid for it
    # {"B": {"net": "...", "tax": "...", "gross": "..."}, ...} — eTIMS taxblAmt / taxAmt per code.
    by_code = models.JSONField(default=dict)
    # [{name, item_code, item_class_code, unit, quantity, unit_price, discount, net, tax, gross, tax_code}]
    lines = models.JSONField(default=list)

    etims_status = models.CharField(max_length=14, choices=EtimsStatus.choices, default=EtimsStatus.NOT_CONNECTED, db_index=True)
    etims_receipt_number = models.CharField(max_length=40, blank=True, default="")
    etims_internal_data = models.CharField(max_length=200, blank=True, default="")
    etims_signature = models.CharField(max_length=200, blank=True, default="")
    etims_qr = models.CharField(max_length=300, blank=True, default="")
    etims_sent_at = models.DateTimeField(null=True, blank=True)
    etims_attempts = models.PositiveSmallIntegerField(default=0)
    etims_error = models.CharField(max_length=300, blank=True, default="")

    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-issued_at"]
        constraints = [
            models.UniqueConstraint(fields=["seller", "sequence"], name="tax_invoice_seller_sequence"),
            models.UniqueConstraint(fields=["order_kind", "order_id", "kind"], name="tax_invoice_one_per_sale"),
        ]
        indexes = [models.Index(fields=["seller", "issued_at"])]

    def __str__(self):
        return f"{self.invoice_number} {self.gross_total}"
