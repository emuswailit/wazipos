# salons/models.py
#
# Barbershops and salons (entity types "Barbershop" and "Salon"): a service menu
# with how long each service takes, bookable time slots, consumables stock, and
# one invoice per visit that carries both the services and any products used or
# bought — so the client pays once. Products can also be sold on their own
# (a counter sale is an invoice without an appointment).
#
# Money: clients pay by mobile money into the WaziPOS collection account
# (payments.utils.system_till.push_to_seller); the payout ledger then pays the
# business's payout account (payments/utils/collection_payouts.py, "salon_payment").
# Staff may also record cash / card taken at the counter.

from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
import uuid
from datetime import time

from django.db import models

from core.models import EntityRelatedModel


class SalonSettings(EntityRelatedModel):
    """Opening hours and how many clients can be served at the same time."""

    opens_at = models.TimeField(default=time(8, 0))
    closes_at = models.TimeField(default=time(20, 0))
    # Days open, Monday = 0 … Sunday = 6, comma separated.
    open_days = models.CharField(max_length=20, default="0,1,2,3,4,5,6")
    # Start times are offered every slot_minutes.
    slot_minutes = models.PositiveSmallIntegerField(default=15)
    # Seats / chairs / stations: clients served at once can never exceed this.
    chairs = models.PositiveSmallIntegerField(default=1)
    # Attendants (barbers / stylists) on duty when none are listed by name. With named
    # stylists, who is on duty comes from each one's days and hours instead.
    # At any moment: clients at once = min(free chairs, free attendants).
    attendants = models.PositiveSmallIntegerField(default=1)
    # Clean-up / changeover time kept free after every client.
    buffer_minutes = models.PositiveSmallIntegerField(default=0)
    # A daily break (e.g. lunch) when nobody can be booked; both or neither.
    break_starts = models.TimeField(null=True, blank=True)
    break_ends = models.TimeField(null=True, blank=True)
    # Different hours on some days: {"5": {"opens": "09:00", "closes": "16:00"}} (Monday = 0).
    day_hours = models.JSONField(default=dict, blank=True)
    # Bookings must be made this far ahead, and at most this many days ahead.
    min_notice_minutes = models.PositiveIntegerField(default=30)
    max_days_ahead = models.PositiveSmallIntegerField(default=30)
    accepts_online_booking = models.BooleanField(default=True)
    about = models.CharField(max_length=500, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Salon settings"

    def __str__(self):
        return f"{self.entity_id} {self.opens_at}-{self.closes_at}"


class SalonStylist(EntityRelatedModel):
    """A barber / stylist clients may ask for by name (optional)."""

    name = models.CharField(max_length=120)
    phone = EncryptedPhoneField(max_length=30, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    user = models.ForeignKey("authentication.Users", related_name="salon_stylist_roles", on_delete=models.SET_NULL, null=True, blank=True)
    specialties = models.CharField(max_length=200, null=True, blank=True)
    # Share of the SERVICES on each bill they attend to (0–100 %), paid from the WaziPOS
    # collection account straight to their user payout account once the visit is done
    # (needs `user`). The rest goes to the business's payout account.
    commission_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # Their usual chair (seat number 1..chairs). Bookings with them sit there when it's free.
    chair = models.PositiveSmallIntegerField(null=True, blank=True)
    # Days they work (Monday = 0, comma separated) and their shift (blank = the salon's hours).
    work_days = models.CharField(max_length=20, default="0,1,2,3,4,5,6")
    shift_starts = models.TimeField(null=True, blank=True)
    shift_ends = models.TimeField(null=True, blank=True)
    # Services they do (none picked = all of them).
    services = models.ManyToManyField("SalonService", related_name="stylists", blank=True)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class SalonService(EntityRelatedModel):
    """A service on the menu: price and roughly how long it takes."""

    title = models.CharField(max_length=120)
    category = models.CharField(max_length=60, null=True, blank=True)  # Haircut, Braids, Nails, Shave…
    description = models.CharField(max_length=300, null=True, blank=True)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    duration_minutes = models.PositiveSmallIntegerField(default=30)
    is_available = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "title"]

    def __str__(self):
        return f"{self.title} ({self.duration_minutes} min)"


class SalonProduct(EntityRelatedModel):
    """A consumable kept in stock (relaxer, shampoo, blades, extensions…); may also be sold on its own."""

    title = models.CharField(max_length=160)
    product = models.ForeignKey("products.Products", related_name="salon_products", on_delete=models.SET_NULL, null=True, blank=True)
    bar_code = models.CharField(max_length=120, null=True, blank=True)
    unit = models.CharField(max_length=30, default="piece")  # piece, bottle, sachet, pack, ml
    cost = models.DecimalField(max_digits=10, decimal_places=2, default=0)  # weighted average buying cost
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)  # selling price per unit
    stock = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # Its stock in the unified inventory (products/unify.py): a stock line under the business's SKU.
    stock_line = models.ForeignKey("retailers.RetailerReceipts", related_name="salon_items", on_delete=models.SET_NULL, null=True, blank=True)
    reorder_level = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    sells_retail = models.BooleanField(default=True)  # can be sold to clients
    is_available = models.BooleanField(default=True)
    expiry_date = models.DateField(null=True, blank=True)
    draft_id = models.CharField(max_length=120, null=True, blank=True, db_index=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]

    def __str__(self):
        return self.title


class SalonStockMovement(EntityRelatedModel):
    class Kind(models.TextChoices):
        RECEIVE = "RECEIVE", "Received"
        SALE = "SALE", "Charged to a client"
        USE = "USE", "Used in a service"
        WASTE = "WASTE", "Spoilt / lost"
        ADJUST = "ADJUST", "Stock count"
        VOID = "VOID", "Returned to stock"

    product = models.ForeignKey(SalonProduct, related_name="movements", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    quantity = models.DecimalField(max_digits=12, decimal_places=2)  # signed change
    balance = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    unit_cost = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    reason = models.CharField(max_length=200, null=True, blank=True)
    invoice = models.ForeignKey("SalonInvoice", related_name="stock_movements", on_delete=models.SET_NULL, null=True, blank=True)
    draft_id = models.CharField(max_length=120, null=True, blank=True, db_index=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class Appointment(EntityRelatedModel):
    """A booked slot. BOOKED -> CONFIRMED -> IN_SERVICE -> COMPLETED; CANCELLED; NO_SHOW."""

    reference = models.CharField(max_length=20, db_index=True)
    customer = models.ForeignKey("authentication.Users", related_name="salon_appointments", on_delete=models.SET_NULL, null=True, blank=True)
    customer_name = EncryptedNameField(max_length=120)
    customer_name_tokens = models.TextField(blank=True, default="", editable=False)
    customer_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    customer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    # Garages and car washes: the vehicle being worked on.
    vehicle_reg = models.CharField(max_length=20, null=True, blank=True, db_index=True)
    vehicle_desc = models.CharField(max_length=120, null=True, blank=True)  # make, model, colour
    stylist = models.ForeignKey(SalonStylist, related_name="appointments", on_delete=models.SET_NULL, null=True, blank=True)
    # The seat given at booking (the stylist's own chair when free).
    chair = models.PositiveSmallIntegerField(null=True, blank=True)
    # True when the client (or staff) asked for this stylist; otherwise the salon picked one.
    stylist_requested = models.BooleanField(default=False)
    # The reminder SMS went out (salons/notify.send_reminders); cleared when the visit moves.
    reminded_at = models.DateTimeField(null=True, blank=True)
    starts_at = models.DateTimeField(db_index=True)
    ends_at = models.DateTimeField(db_index=True)
    duration_minutes = models.PositiveSmallIntegerField(default=30)
    status = models.CharField(max_length=20, default="BOOKED", db_index=True)
    origin = models.CharField(max_length=20, default="CUSTOMER")  # CUSTOMER / STAFF
    notes = models.CharField(max_length=300, null=True, blank=True)
    reschedule_count = models.PositiveSmallIntegerField(default=0)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    draft_id = models.CharField(max_length=120, null=True, blank=True, db_index=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["starts_at"]

    def __str__(self):
        return f"{self.reference} {self.starts_at:%Y-%m-%d %H:%M}"


class AppointmentService(models.Model):
    """The services booked on an appointment (their price and time when booked)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    appointment = models.ForeignKey(Appointment, related_name="booked_services", on_delete=models.CASCADE)
    service = models.ForeignKey(SalonService, related_name="bookings", on_delete=models.SET_NULL, null=True, blank=True)
    title = models.CharField(max_length=120)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    duration_minutes = models.PositiveSmallIntegerField(default=30)


class SalonInvoice(EntityRelatedModel):
    """One bill: services and products together (a visit), or products alone (a counter sale)."""

    reference = models.CharField(max_length=20, db_index=True)
    appointment = models.OneToOneField(Appointment, related_name="invoice", on_delete=models.SET_NULL, null=True, blank=True)
    customer = models.ForeignKey("authentication.Users", related_name="salon_invoices", on_delete=models.SET_NULL, null=True, blank=True)
    customer_name = EncryptedNameField(max_length=120, null=True, blank=True)
    customer_name_tokens = models.TextField(blank=True, default="", editable=False)
    customer_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    customer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    status = models.CharField(max_length=20, default="OPEN", db_index=True)  # OPEN / PAID / CANCELLED
    total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    paid_at = models.DateTimeField(null=True, blank=True)
    draft_id = models.CharField(max_length=120, null=True, blank=True, db_index=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]

    def __str__(self):
        return f"{self.reference} {self.total}"


class InvoiceLine(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    invoice = models.ForeignKey(SalonInvoice, related_name="lines", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, default="SERVICE")  # SERVICE / PRODUCT
    service = models.ForeignKey(SalonService, related_name="invoice_lines", on_delete=models.SET_NULL, null=True, blank=True)
    product = models.ForeignKey(SalonProduct, related_name="invoice_lines", on_delete=models.SET_NULL, null=True, blank=True)
    title = models.CharField(max_length=160)
    quantity = models.DecimalField(max_digits=10, decimal_places=2, default=1)
    unit_price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    is_void = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created"]


class SalonPayment(EntityRelatedModel):
    """Money taken on an invoice: mobile money into the WaziPOS collection account, or cash / card at the counter."""

    invoice = models.ForeignKey(SalonInvoice, related_name="payments", on_delete=models.CASCADE)
    payment_method = models.ForeignKey("payments.PaymentMethods", related_name="salon_payments", on_delete=models.SET_NULL, null=True, blank=True)
    reference_number = models.CharField(max_length=50, default="", db_index=True)
    psp_reference_number = models.CharField(max_length=50, default="")
    provider_reference_num = models.CharField(max_length=50, default="", null=True, blank=True)
    status = models.CharField(max_length=20, default="PENDING")  # PENDING / SUCCESS / FAILED
    description = models.CharField(max_length=256, default="", null=True, blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=10, default="KES")
    telco_name = models.CharField(max_length=28, default="", null=True, blank=True)
    is_settled = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]

    def __str__(self):
        return f"{self.reference_number} - {self.amount}"
