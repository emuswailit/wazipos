# billing/models.py — WaziPOS Tokens (pay per use, replaces the monthly subscription).
#
#   TokenWallet  one per business: balance, welcome tokens (how many, when they expire),
#                alert state
#   TokenLedger  every movement, signed: TOPUP / BONUS / WELCOME (free tokens on approval,
#                valid TOKEN_DAYS) / WELCOME_EXPIRED (the unused rest taken back) / USAGE /
#                COVERED (usage at 0: before approval, while an old paid subscription
#                still runs, past the monthly ceiling, or a sale made offline) / ADJUST.
#                TOPUP_EXPIRED (the unused rest of a TokenLot taken back, TOKEN_DAYS after it came).
#   TokenLot     one per top-up or gift: its tokens (top-up + pack bonus) and when they expire.
#                `idem_key` is unique: an order payment or a top-up is counted once
#                however many times its signal or reconciler fires.

import uuid

from django.db import models

from authentication.models import Entities, Users


class TokenWallet(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.OneToOneField(Entities, related_name="token_wallet", on_delete=models.CASCADE)
    balance = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Welcome tokens (billing.services.grant_welcome): given once on approval, counted as spent
    # before bought tokens; whatever is left of them expires at welcome_expires_at
    # (welcome_expired_at set once that is done).
    welcome_granted_at = models.DateTimeField(null=True, blank=True)
    welcome_expires_at = models.DateTimeField(null=True, blank=True)
    welcome_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    welcome_expired_at = models.DateTimeField(null=True, blank=True)
    has_topped_up = models.BooleanField(default=False)
    low_balance_at = models.DecimalField(max_digits=10, decimal_places=2, default=100)
    last_low_alert_at = models.DateTimeField(null=True, blank=True)
    last_empty_alert_at = models.DateTimeField(null=True, blank=True)
    welcome_reminders = models.JSONField(default=list, blank=True)  # e.g. ["D5", "D1", "END"]
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Token wallet"

    def __str__(self):
        return f"{self.entity.title}: {self.balance} tokens"


class TokenLedger(models.Model):
    class Kind(models.TextChoices):
        TOPUP = "TOPUP", "Top-up"
        BONUS = "BONUS", "Bonus"
        USAGE = "USAGE", "Usage"
        WELCOME = "WELCOME", "Welcome tokens"
        WELCOME_EXPIRED = "WELCOME_EXPIRED", "Welcome tokens expired"
        TOPUP_EXPIRED = "TOPUP_EXPIRED", "Bought tokens expired"
        COVERED = "COVERED", "Covered usage"
        ADJUST = "ADJUST", "Adjustment"
        # Flat pass-through costs (e.g. an IPRS ID check): billing.services.charge_service.
        SERVICE = "SERVICE", "Paid service"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(TokenWallet, related_name="entries", on_delete=models.CASCADE)
    entity = models.ForeignKey(Entities, related_name="token_entries", on_delete=models.CASCADE)
    kind = models.CharField(max_length=20, choices=Kind.choices, db_index=True)
    meter = models.CharField(max_length=30, blank=True, default="", db_index=True)
    tokens = models.DecimalField(max_digits=14, decimal_places=2)  # signed: + in, - out
    list_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # what it would cost
    balance_after = models.DecimalField(max_digits=14, decimal_places=2)
    order_value = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    order_ref = models.CharField(max_length=64, blank=True, default="", db_index=True)
    reference = models.CharField(max_length=120, blank=True, default="")
    idem_key = models.CharField(max_length=160, unique=True, null=True, blank=True)
    note = models.CharField(max_length=255, blank=True, default="")
    payment = models.ForeignKey(
        "subscriptions.SubscriptionPayment", related_name="token_entries", on_delete=models.SET_NULL, null=True, blank=True,
    )
    created_by = models.ForeignKey(Users, related_name="token_entries", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ("-created",)
        indexes = [models.Index(fields=["entity", "created"]), models.Index(fields=["entity", "kind", "created"])]

    def __str__(self):
        return f"{self.entity_id} {self.kind} {self.tokens}"


class TokenLot(models.Model):
    """The tokens one top-up bought (its pack bonus included) or one gift gave (no payment), valid
    pricing.TOKEN_DAYS from then. What is left of a lot is not stored: tokens are spent welcome first, then
    tokens from before lots, then lots oldest first, so the balance left over belongs to the
    newest lots (billing.services.lots_left). At expires_at the rest is taken back
    (expired_at / expired_tokens, a TOPUP_EXPIRED ledger row)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.ForeignKey(TokenWallet, related_name="lots", on_delete=models.CASCADE)
    entity = models.ForeignKey(Entities, related_name="token_lots", on_delete=models.CASCADE)
    payment = models.OneToOneField(
        "subscriptions.SubscriptionPayment", related_name="token_lot", on_delete=models.SET_NULL, null=True, blank=True,
    )
    tokens = models.DecimalField(max_digits=14, decimal_places=2)
    expires_at = models.DateTimeField(db_index=True)
    expired_at = models.DateTimeField(null=True, blank=True)
    expired_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    reminders = models.JSONField(default=list, blank=True)  # e.g. ["D5", "D1", "END"]
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("expires_at", "created")
        verbose_name = "Bought tokens lot"

    def __str__(self):
        return f"{self.entity_id}: {self.tokens} tokens until {self.expires_at:%Y-%m-%d}"
