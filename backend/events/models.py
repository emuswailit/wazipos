# events/models.py
#
# Events organisers (entity type "EventOrganizer": conferences, trainings, workshops,
# forums, sports days…) run any number of events. Each event has participants (typed in or
# uploaded from Excel / CSV), who are checked in by national ID / passport or phone (a QR
# coupon is issued) and checked out by scanning that coupon. Events with a stipend pay each
# participant from the organiser's collection wallet when they check out (payments
# EntityWalletPayouts: maker / checker consent, then the administrator's OTP).
# Service: events/services.py.

from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
import uuid

from django.db import models
from django.db.models import Q

from authentication.models import Entities, Users


class Event(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.ForeignKey(Entities, related_name="events", on_delete=models.CASCADE)
    title = models.CharField(max_length=200)
    description = models.TextField(null=True, blank=True)
    venue = models.CharField(max_length=200, null=True, blank=True)
    # The venue's map pin. Set, every check-in and check-out must be done within geofence_m of it
    # (the desk device's GPS, allowing for its accuracy). Set at creation or any time later.
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    geofence_m = models.PositiveIntegerField(default=300)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    # Paid to every participant who checks out (0 = no stipend), from the organiser's wallet.
    stipend_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(Users, related_name="events_created", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-starts_at"]

    def __str__(self):
        return f"{self.title} ({self.entity})"


class EventParticipant(models.Model):
    class IdType(models.TextChoices):
        NATIONAL_ID = "NationalId", "National ID"
        PASSPORT = "Passport", "Passport"

    class Stipend(models.TextChoices):
        NONE = "NONE", "No stipend"
        REQUESTED = "REQUESTED", "Payout requested"           # waiting for maker / checker / OTP
        PAID = "PAID", "Paid"
        FAILED = "FAILED", "Payout failed"
        INSUFFICIENT_FUNDS = "INSUFFICIENT_FUNDS", "Waiting for funds"
        NO_WALLET = "NO_WALLET", "No collection wallet"
        NO_PHONE = "NO_PHONE", "No phone to pay"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(Event, related_name="participants", on_delete=models.CASCADE)
    first_name = EncryptedNameField(max_length=100)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    middle_name = EncryptedNameField(max_length=100, null=True, blank=True)
    middle_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=100)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    gender = models.CharField(max_length=10, null=True, blank=True)  # Male / Female / Other
    id_type = models.CharField(max_length=12, choices=IdType.choices, null=True, blank=True)
    id_number = models.CharField(max_length=30, null=True, blank=True)
    phone = EncryptedPhoneField(max_length=15, null=True, blank=True)  # 2547XXXXXXXX
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    email = EncryptedEmailField(null=True, blank=True)
    email_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    # Check-in issues the coupon (shown as a QR code); scanning it checks out.
    coupon_code = models.CharField(max_length=24, null=True, blank=True, unique=True)
    checked_in_at = models.DateTimeField(null=True, blank=True)
    checked_in_by = models.ForeignKey(Users, related_name="event_check_ins", on_delete=models.SET_NULL, null=True, blank=True)
    checked_out_at = models.DateTimeField(null=True, blank=True)
    checked_out_by = models.ForeignKey(Users, related_name="event_check_outs", on_delete=models.SET_NULL, null=True, blank=True)
    # Where the desk device was (and how far from the venue pin, in metres) at check-in / check-out.
    check_in_latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_in_longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_in_distance_m = models.PositiveIntegerField(null=True, blank=True)
    check_out_latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_out_longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    check_out_distance_m = models.PositiveIntegerField(null=True, blank=True)
    stipend_status = models.CharField(max_length=20, choices=Stipend.choices, default=Stipend.NONE)
    stipend_payout = models.ForeignKey("payments.EntityWalletPayouts", related_name="event_stipends", on_delete=models.SET_NULL, null=True, blank=True)
    stipend_note = models.CharField(max_length=300, null=True, blank=True)
    added_by = models.ForeignKey(Users, related_name="event_participants_added", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created"]  # names are encrypted: sort by name in Python (pii.sorted_by)
        constraints = [
            models.UniqueConstraint(fields=["event", "id_number"], condition=Q(id_number__isnull=False) & ~Q(id_number=""), name="event_participant_unique_id"),
            models.UniqueConstraint(fields=["event", "phone_hash"], condition=Q(phone_hash__isnull=False), name="event_participant_unique_phone"),
        ]

    def __str__(self):
        return f"{self.first_name} {self.last_name} @ {self.event.title}"
