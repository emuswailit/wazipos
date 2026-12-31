# aiconsole/models.py — WaziPOS AI console: Claude for every user, paid in tokens.
#
#   UserTokenWallet  a person's own WaziPOS tokens (1 token = KES 1), for people with no
#                    business (or who'd rather not use the business's). Bought by mobile money
#                    from any number, or from their own WaziPOS wallet (OTP).
#   UserTokenLedger  every movement, signed: TOPUP / BONUS / USAGE / ADJUST / REFUND / EXPIRED.
#                    `idem_key` is unique: a top-up or an answer is counted once.
#   UserTokenLot     tokens that came in together, how many are left and when they expire
#                    (aiconsole/lots.py; every change to a balance goes through lots.move).
#   ConsoleChat      one conversation: the exact Messages API transcript (append-only, so
#                    thinking blocks stay valid when replayed) and its code-execution container.
#   ConsoleFile      a file the person uploaded (kept at Anthropic, Files API) or one the AI
#                    made while running code (charts, spreadsheets…), downloadable here.
#   ConsoleTurn      one question and its answer: status while it runs in the background, the
#                    tokens Anthropic counted, web searches, cost (USD) and what was charged,
#                    and who paid (the person's tokens, or their business's). A turn may pause in
#                    AWAITING_UPGRADE when the model asks for a stronger one (the person decides).

import uuid

from django.db import models

from authentication.models import Users


class UserTokenWallet(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(Users, related_name="ai_token_wallet", on_delete=models.CASCADE)
    balance = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    has_topped_up = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.user_id}: {self.balance} tokens"


class UserTokenLedger(models.Model):
    class Kind(models.TextChoices):
        TOPUP = "TOPUP", "Top-up"
        BONUS = "BONUS", "Bonus"
        USAGE = "USAGE", "Usage"
        ADJUST = "ADJUST", "Adjustment"
        REFUND = "REFUND", "Refund"
        EXPIRED = "EXPIRED", "Expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(UserTokenWallet, related_name="entries", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="ai_token_entries", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices, db_index=True)
    meter = models.CharField(max_length=30, blank=True, default="")
    tokens = models.DecimalField(max_digits=14, decimal_places=2)  # signed: + in, - out
    list_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    balance_after = models.DecimalField(max_digits=14, decimal_places=2)
    reference = models.CharField(max_length=120, blank=True, default="")
    idem_key = models.CharField(max_length=160, unique=True, null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default="")
    payment = models.ForeignKey(
        "subscriptions.SubscriptionPayment", related_name="user_token_entries", on_delete=models.SET_NULL, null=True, blank=True,
    )
    from_lots = models.JSONField(default=list, blank=True)  # tokens out: [[expiry, tokens]], for giving them back
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("-created",)
        indexes = [models.Index(fields=["user", "created"])]


class UserTokenLot(models.Model):
    """Tokens a person got together (bought, free or given back). A balance can hold more than its lots:
    the rest is from before lots and never expires."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(UserTokenWallet, related_name="lots", on_delete=models.CASCADE)
    tokens = models.DecimalField(max_digits=14, decimal_places=2)
    left = models.DecimalField(max_digits=14, decimal_places=2)
    expires_at = models.DateTimeField(db_index=True)
    expired_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    reminded_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("expires_at", "created")
        indexes = [models.Index(fields=["wallet", "expires_at"])]


class ConsoleChat(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, related_name="console_chats", on_delete=models.CASCADE)
    title = models.CharField(max_length=120, blank=True, default="")
    tier = models.CharField(max_length=10, default="STANDARD")
    transcript = models.JSONField(default=list, blank=True)  # Messages API format, append-only
    container_id = models.CharField(max_length=120, blank=True, default="")  # code execution container
    turns = models.PositiveIntegerField(default=0)
    tokens_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    last_input_tokens = models.PositiveIntegerField(default=0)  # size of the last prompt (long-chat warning)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated"]


class ConsoleFile(models.Model):
    class Origin(models.TextChoices):
        UPLOAD = "UPLOAD", "Uploaded"
        GENERATED = "GENERATED", "Made by the AI"

    class Kind(models.TextChoices):
        IMAGE = "IMAGE", "Image"          # image block
        DOCUMENT = "DOCUMENT", "Document"  # PDF / plain text: document block
        DATA = "DATA", "Data file"        # spreadsheets, Word, CSV…: code execution (container_upload)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, related_name="console_files", on_delete=models.CASCADE)
    chat = models.ForeignKey(ConsoleChat, related_name="files", on_delete=models.SET_NULL, null=True, blank=True)
    origin = models.CharField(max_length=10, choices=Origin.choices, default=Origin.UPLOAD)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.DOCUMENT)
    name = models.CharField(max_length=255)
    mime = models.CharField(max_length=120, blank=True, default="")
    size = models.PositiveBigIntegerField(default=0)
    anthropic_file_id = models.CharField(max_length=120, unique=True)
    deleted = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created"]


class ConsoleTurn(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Working on it"
        AWAITING_UPGRADE = "AWAITING_UPGRADE", "Waiting for the person to allow a stronger model"
        DONE = "DONE", "Answered"
        FAILED = "FAILED", "Failed"
        CANCELLED = "CANCELLED", "Stopped by the person"

    class Payer(models.TextChoices):
        USER = "USER", "My tokens"
        ENTITY = "ENTITY", "Business tokens"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    chat = models.ForeignKey(ConsoleChat, related_name="turn_rows", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="console_turns", on_delete=models.SET_NULL, null=True)
    payer = models.CharField(max_length=6, choices=Payer.choices, default=Payer.USER)
    entity = models.ForeignKey("authentication.Entities", related_name="console_turns", on_delete=models.SET_NULL, null=True, blank=True)
    tier = models.CharField(max_length=10, default="STANDARD")
    question = models.TextField()
    files = models.JSONField(default=list, blank=True)  # [{id, name, kind}] sent with the question
    answer = models.TextField(blank=True, default="")
    activity = models.JSONField(default=list, blank=True)  # ["Searched the web: …", "Ran code", …]
    outputs = models.JSONField(default=list, blank=True)  # ConsoleFile ids the AI made
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING, db_index=True)
    # Scaling up: the model asked for a stronger one (engine.UPGRADE_TOOL). The answer pauses with the
    # work so far (pending_transcript / pending_container) until the person accepts, declines or cancels.
    upgrade = models.JSONField(default=dict, blank=True)  # {from, to, reason, need, tool_ids, decided}
    pending_transcript = models.JSONField(default=list, blank=True)
    pending_container = models.CharField(max_length=120, blank=True, default="")
    started_at = models.DateTimeField(null=True, blank=True)  # last (re)start, for the stuck-turn check
    error = models.CharField(max_length=300, blank=True, default="")
    model = models.CharField(max_length=40, blank=True, default="")
    input_tokens = models.PositiveIntegerField(default=0)
    cache_write_tokens = models.PositiveIntegerField(default=0)
    cache_read_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    web_searches = models.PositiveIntegerField(default=0)
    cost_usd = models.DecimalField(max_digits=12, decimal_places=6, default=0)
    tokens_charged = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created"]
        indexes = [models.Index(fields=["user", "created"])]
