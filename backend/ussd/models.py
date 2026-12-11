from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
from django.db import models
import uuid


class Dials(models.Model):
    """
    One row per USSD session: the session ID (text, as gateways send it), the phone
    number and the menu path only. Inputs are never stored: they carry wallet PINs.
    """

    class Meta:
        verbose_name_plural = "USSD Dials"
        indexes = [models.Index(fields=["session", "msisdn_hash"])]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.CharField(max_length=100)
    msisdn = EncryptedPhoneField(max_length=28, null=True, blank=True)
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    # "step N" (how deep the session went); kept for the old column name.
    last_input = models.CharField(max_length=48, null=True, blank=True)
    # Not written any more (inputs carry PINs); kept so old rows still load.
    all_input = models.CharField(max_length=48, null=True, blank=True)
    # The menu path, e.g. "6*1".
    level = models.CharField(max_length=48, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.msisdn} · {self.level or 'main menu'} · {self.session}"
