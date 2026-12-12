# assistant/models.py — WaziPOS Assistant: a business's owners ask about their own business.
#
#   AssistantChat  one conversation, kept as the exact API transcript (append-only, so the
#                  model's thinking blocks stay valid when replayed) plus a running total.
#   AssistantWatch the business's daily check settings (opt-in: it uses their tokens).
#   AssistantTurn  one question and its answer: the status while it is being worked on in the
#                  background, the tools it read, the tokens Anthropic counted, what it cost us
#                  (USD) and what the business was charged in WaziPOS tokens (billing.TokenLedger).

import uuid

from django.db import models

from authentication.models import Users
from core.models import EntityRelatedModel


class AssistantChat(EntityRelatedModel):
    class Tier(models.TextChoices):
        STANDARD = "STANDARD", "Standard"
        ECONOMY = "ECONOMY", "Economy"

    class Kind(models.TextChoices):
        CHAT = "CHAT", "Chat"
        CHECK = "CHECK", "Daily check"  # one per business; its findings, each check on its own

    user = models.ForeignKey(Users, related_name="assistant_chats", on_delete=models.CASCADE)
    kind = models.CharField(max_length=5, choices=Kind.choices, default=Kind.CHAT)
    title = models.CharField(max_length=120, blank=True, default="")
    tier = models.CharField(max_length=8, choices=Tier.choices, default=Tier.STANDARD)
    transcript = models.JSONField(default=list, blank=True)  # Messages API format, append-only
    turns = models.PositiveIntegerField(default=0)
    tokens_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated"]


class AssistantTurn(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Working on it"
        DONE = "DONE", "Answered"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(AssistantChat, related_name="turn_rows", on_delete=models.CASCADE)
    entity = models.ForeignKey("authentication.Entities", related_name="assistant_turns", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="assistant_turns", on_delete=models.SET_NULL, null=True)
    tier = models.CharField(max_length=8, default="STANDARD")
    question = models.TextField()
    answer = models.TextField(blank=True, default="")
    status = models.CharField(max_length=7, choices=Status.choices, default=Status.PENDING, db_index=True)
    error = models.CharField(max_length=300, blank=True, default="")
    tools_used = models.JSONField(default=list, blank=True)
    model = models.CharField(max_length=40, blank=True, default="")
    input_tokens = models.PositiveIntegerField(default=0)
    cache_write_tokens = models.PositiveIntegerField(default=0)
    cache_read_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    cost_usd = models.DecimalField(max_digits=12, decimal_places=6, default=0)
    tokens_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    free = models.BooleanField(default=False)  # one of the free questions in the free month
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created"]
        indexes = [models.Index(fields=["entity", "created"])]


class AssistantWatch(models.Model):
    """Daily check (opt-in): each morning WaziPOS AI looks over the business with the same tools
    and sends what needs doing (e.g. a vaccination due or not recorded) by push and email, and
    by SMS when it's urgent. Charged like a question."""

    entity = models.OneToOneField("authentication.Entities", related_name="assistant_watch", on_delete=models.CASCADE)
    daily_check = models.BooleanField(default=False)
    tier = models.CharField(max_length=8, default="ECONOMY")
    sms_urgent = models.BooleanField(default=True)
    last_check_on = models.DateField(null=True, blank=True)
    last_result = models.CharField(max_length=8, blank=True, default="")  # NOTHING / NOTE / URGENT
    updated = models.DateTimeField(auto_now=True)
