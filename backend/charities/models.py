# charities/models.py
#
# A charity is an authentication.Entities row with entity_type "Charity". Unlike
# other entities its money is collected in its OWN JamboPay wallet (CharityWallets),
# opened on the owner's JamboPay profile, never in the WaziPOS collection account:
#   donors give from their WaziPOS wallet (wallet-to-wallet) or by M-Pesa / Airtel
#   STK push straight into the charity's wallet; the charity pays out from it to
#   any account JamboPay supports (mobile money, till, paybill, bank, another wallet),
#   each payout released with the wallet holder's PIN.
# WaziPOS admins verify a charity before donors can find it (Community -> Charities).
# Service: charities/services.py · POST /api/v1/charities/

from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
import uuid

from django.conf import settings
from django.db import models


class CharityCategory(models.TextChoices):
    CHILDREN = "CHILDREN", "Children & youth"
    EDUCATION = "EDUCATION", "Education"
    HEALTH = "HEALTH", "Health"
    HUNGER = "HUNGER", "Food & hunger"
    DISASTER = "DISASTER", "Disaster relief"
    ENVIRONMENT = "ENVIRONMENT", "Environment & animals"
    WOMEN = "WOMEN", "Women & girls"
    ELDERLY = "ELDERLY", "Elderly & disability"
    COMMUNITY = "COMMUNITY", "Community development"
    OTHER = "OTHER", "Other"


class CharityProfiles(models.Model):
    class Verification(models.TextChoices):
        PENDING = "PENDING", "Waiting for WaziPOS"
        VERIFIED = "VERIFIED", "Verified"
        REJECTED = "REJECTED", "Rejected"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.OneToOneField("authentication.Entities", related_name="charity_profile", on_delete=models.CASCADE)
    category = models.CharField(max_length=20, choices=CharityCategory.choices, default=CharityCategory.COMMUNITY)
    # NGO / PBO / CBO / trust registration, checked by WaziPOS before verifying.
    registration_number = models.CharField(max_length=80, null=True, blank=True)
    tagline = models.CharField(max_length=140, null=True, blank=True)
    about = models.TextField(null=True, blank=True)
    website = models.CharField(max_length=200, null=True, blank=True)
    is_listed = models.BooleanField(default=True)
    verification = models.CharField(max_length=10, choices=Verification.choices, default=Verification.PENDING)
    verification_note = models.CharField(max_length=300, null=True, blank=True)
    verified_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Charity Profiles"

    def __str__(self):
        return self.charity.title


class CharityWallets(models.Model):
    """The charity's collection account: its own JamboPay wallet."""

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        FAILED = "FAILED", "Not opened"
        SUSPENDED = "SUSPENDED", "Suspended"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.OneToOneField("authentication.Entities", related_name="charity_wallet", on_delete=models.CASCADE)
    account_number = models.CharField(max_length=64, null=True, blank=True)
    # Whose JamboPay profile holds it: their wallet PIN releases payouts.
    holder = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="charity_wallets_held", on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.FAILED)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Charity Wallets"

    def __str__(self):
        return f"{self.charity.title} - {self.account_number or self.status}"


class CharityOfficers(models.Model):
    class Role(models.TextChoices):
        CHAIR = "CHAIR", "Chairperson / director"
        TREASURER = "TREASURER", "Treasurer"
        SECRETARY = "SECRETARY", "Secretary"
        OFFICER = "OFFICER", "Officer"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.ForeignKey("authentication.Entities", related_name="charity_officers", on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="charity_offices", on_delete=models.CASCADE)
    role = models.CharField(max_length=12, choices=Role.choices, default=Role.OFFICER)
    is_active = models.BooleanField(default=True)
    appointed_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Charity Officers"
        constraints = [models.UniqueConstraint(fields=["charity", "user"], name="uniq_charity_officer")]


class CharityAppeals(models.Model):
    """
    A donation campaign (fundraiser): what it is for, the least a donor may give to it,
    an optional target, suggested amounts and end date. Donations to it are checked
    against its minimum.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.ForeignKey("authentication.Entities", related_name="charity_appeals", on_delete=models.CASCADE)
    title = models.CharField(max_length=140)
    story = models.TextField(null=True, blank=True)
    minimum_amount = models.DecimalField(max_digits=12, decimal_places=2, default=10)
    # Quick-pick amounts shown to donors, e.g. "100,500,1000".
    suggested_amounts = models.CharField(max_length=120, null=True, blank=True)
    target_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Charity Appeals"
        ordering = ["-is_active", "-created"]


class CharityDonations(models.Model):
    class Method(models.TextChoices):
        WALLET = "WALLET", "WaziPOS wallet"
        MOBILE = "MOBILE", "M-Pesa / Airtel Money"

    class Status(models.TextChoices):
        AWAITING_PIN = "AWAITING_PIN", "Awaiting OTP"
        PENDING = "PENDING", "Pending"
        SUCCESS = "SUCCESS", "Received"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.ForeignKey("authentication.Entities", related_name="charity_donations", on_delete=models.CASCADE)
    appeal = models.ForeignKey(CharityAppeals, related_name="donations", on_delete=models.SET_NULL, null=True, blank=True)
    donor = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="charity_donations", on_delete=models.SET_NULL, null=True, blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    method = models.CharField(max_length=8, choices=Method.choices)
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.PENDING)
    reference_number = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    phone = EncryptedPhoneField(max_length=20, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    is_anonymous = models.BooleanField(default=False)
    message = models.CharField(max_length=280, null=True, blank=True)
    # WALLET donations: the donor's wallet transfer (payments.UserWalletTransactions).
    wallet_transaction = models.OneToOneField(
        "payments.UserWalletTransactions", related_name="charity_donation", on_delete=models.SET_NULL, null=True, blank=True,
    )
    notified = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Charity Donations"
        ordering = ["-created"]


class CharityPayouts(models.Model):
    """Money the charity sends out of its wallet to any JamboPay-supported account."""

    class Status(models.TextChoices):
        AWAITING_PIN = "AWAITING_PIN", "Awaiting OTP"
        PENDING = "PENDING", "Pending"
        SUCCESS = "SUCCESS", "Paid"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    charity = models.ForeignKey("authentication.Entities", related_name="charity_payouts", on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    # MOBILE / TILL / PAYBILL / BANK / WALLET
    destination_type = models.CharField(max_length=10)
    destination_number = models.CharField(max_length=140)
    destination_ref = models.CharField(max_length=140, null=True, blank=True)  # paybill number / bank code / network
    destination_name = models.CharField(max_length=140, null=True, blank=True)
    purpose = models.CharField(max_length=200, null=True, blank=True)
    appeal = models.ForeignKey(CharityAppeals, related_name="payouts", on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.AWAITING_PIN)
    reference_number = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    authorized_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Charity Payouts"
        ordering = ["-created"]
