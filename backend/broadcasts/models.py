# broadcasts/models.py
#
# A business's messages to the people around it, in-house (no WhatsApp needed):
#
#   Follow        a customer follows (favourites) a business AND says how it may contact
#                 them: app notifications, SMS, email. Kept in step with
#                 Users.favorite_entities. Stopping keeps the row (stopped_at), so the
#                 consent history stays on record (Data Protection Act: opt-in + opt-out).
#   Broadcast     one message from a business: title, description, a picture and/or
#                 products from its catalogue, channels (app / SMS / email), an audience
#                 (staff, followers, both, or people picked by name), sent now or
#                 scheduled. Never deleted once sent: it is the audit record (who, when,
#                 to whom, what it cost).
#   Delivery      one row per person a broadcast reached: their inbox entry, which
#                 channels went out, when it was read, whether they reported it.
#
# Logic: broadcasts/services.py. Sending: broadcasts/tasks.py (Celery, scheduled ones
# every minute).

import uuid

from django.conf import settings
from django.db import models

from core.models import EntityRelatedModel


class Follow(models.Model):
    """A person following a business, with the channels it may use to reach them."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="business_follows")
    entity = models.ForeignKey("authentication.Entities", on_delete=models.CASCADE, related_name="broadcast_follows")
    # Consent per channel. The in-app inbox comes with following itself.
    allow_push = models.BooleanField(default=True)
    allow_sms = models.BooleanField(default=False)
    allow_email = models.BooleanField(default=False)
    # Where they followed from (shop page, message, favourites screen…), for the record.
    source = models.CharField(max_length=40, blank=True, default="")
    consented_at = models.DateTimeField(null=True, blank=True)
    # Unfollowed / "stop messages": nothing more is sent; the row is the consent history.
    stopped_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "entity"], name="uniq_follow_user_entity")]
        indexes = [models.Index(fields=["entity", "stopped_at"])]

    def __str__(self):
        return f"{self.user_id} → {self.entity_id}{' (stopped)' if self.stopped_at else ''}"


def broadcast_image_upload_to(instance, filename):
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "jpg").lower()[:5]
    return f"broadcasts/{instance.entity_id}/{uuid.uuid4().hex}.{ext}"


class Broadcast(EntityRelatedModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        SCHEDULED = "SCHEDULED", "Scheduled"
        SENDING = "SENDING", "Sending"
        SENT = "SENT", "Sent"
        FAILED = "FAILED", "Not sent"
        CANCELLED = "CANCELLED", "Cancelled"

    class Audience(models.TextChoices):
        ALL = "ALL", "Staff and followers"
        STAFF = "STAFF", "Staff"
        FOLLOWERS = "FOLLOWERS", "Followers"
        SELECTED = "SELECTED", "People picked by name"

    title = models.CharField(max_length=80)
    body = models.TextField(max_length=2000)
    image = models.ImageField(upload_to=broadcast_image_upload_to, null=True, blank=True)
    # Products shown with the message: a snapshot at save time
    # [{"sku", "product", "title", "price", "image"}], so the message reads the same later.
    products = models.JSONField(default=list, blank=True)
    # Optional button: a web link or an app path.
    link_url = models.CharField(max_length=300, blank=True, default="")
    link_label = models.CharField(max_length=40, blank=True, default="")

    send_push = models.BooleanField(default=True)  # inbox + live + phone notification
    send_sms = models.BooleanField(default=False)
    send_email = models.BooleanField(default=False)
    # The SMS wording (short); blank = title + start of the description.
    sms_text = models.CharField(max_length=459, blank=True, default="")

    audience = models.CharField(max_length=12, choices=Audience.choices, default=Audience.FOLLOWERS)
    # SELECTED: the people picked (user ids as strings).
    selected_users = models.JSONField(default=list, blank=True)

    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT, db_index=True)
    scheduled_for = models.DateTimeField(null=True, blank=True, db_index=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    sent_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="broadcasts_sent")
    cancelled_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="broadcasts_cancelled")
    note = models.CharField(max_length=300, blank=True, default="")  # why it failed / was cancelled

    # Results (filled when sent).
    recipients_count = models.PositiveIntegerField(default=0)
    push_count = models.PositiveIntegerField(default=0)
    sms_count = models.PositiveIntegerField(default=0)
    email_count = models.PositiveIntegerField(default=0)
    sms_parts = models.PositiveSmallIntegerField(default=0)
    tokens_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["entity", "status"]), models.Index(fields=["status", "scheduled_for"])]

    def __str__(self):
        return f"{self.title} ({self.status})"


class Delivery(models.Model):
    """One person's copy of a broadcast: their inbox entry."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    broadcast = models.ForeignKey(Broadcast, on_delete=models.CASCADE, related_name="deliveries")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="broadcast_inbox")
    # STAFF or FOLLOWER: why they got it.
    reason = models.CharField(max_length=10, default="FOLLOWER")
    pushed = models.BooleanField(default=False)
    sms_sent = models.BooleanField(default=False)
    emailed = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True, db_index=True)
    hidden_at = models.DateTimeField(null=True, blank=True)  # removed from their inbox
    reported_at = models.DateTimeField(null=True, blank=True)
    report_reason = models.CharField(max_length=200, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]
        constraints = [models.UniqueConstraint(fields=["broadcast", "user"], name="uniq_delivery_broadcast_user")]
        indexes = [models.Index(fields=["user", "hidden_at", "-created"])]

    def __str__(self):
        return f"{self.broadcast_id} → {self.user_id}"
