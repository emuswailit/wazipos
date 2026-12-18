# socialauth/models.py — which social account (provider + its user id) belongs to which WaziPOS user.
#
# Kept outside the authentication app on purpose (user rule, 2026-12-18): social sign-in fits the
# existing auth flow (authentication.models.Users, user.tokens()) without changing that app.

import uuid

from django.db import models

from authentication.models import Users


class SocialAccount(models.Model):
    class Provider(models.TextChoices):
        GOOGLE = "google", "Google"
        FACEBOOK = "facebook", "Facebook"
        APPLE = "apple", "Apple"
        MICROSOFT = "microsoft", "Microsoft"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, related_name="social_accounts", on_delete=models.CASCADE)
    provider = models.CharField(max_length=20, choices=Provider.choices, db_index=True)
    # The provider's own id for the person (Google "sub", Facebook user id...): never changes.
    uid = models.CharField(max_length=191)
    created = models.DateTimeField(auto_now_add=True)
    last_login_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["provider", "uid"], name="socialauth_provider_uid_unique")]
        verbose_name = "Social account"

    def __str__(self):
        return f"{self.get_provider_display()} {self.uid} -> {self.user_id}"
