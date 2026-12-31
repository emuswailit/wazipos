from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
from django.db import models,transaction
import math
import uuid
from core.models import EntityRelatedModel
from django.contrib.auth import get_user_model
from authentication.models import Entities, Countries,EntityBranches
from django.utils.translation import gettext_lazy as _
from encrypted_model_fields.fields import EncryptedCharField
from django_advance_thumbnail import AdvanceThumbnailField
from django.core.files import File
from io import BytesIO
from PIL import Image
from django.utils.text import slugify


Users = get_user_model()

TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)



class PaymentServicesProviderImage(models.Model):
    owner = models.ForeignKey(
        Users,
        related_name="psp_image_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    payment_service_provider = models.ForeignKey(
        "PaymentServicesProvider", on_delete=models.CASCADE, null=True, blank=True
    )
    image = models.FileField(upload_to="psp_image_uploads")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.payment_service_provider.psp_title}'s photos"


class PaymentServicesProvider(models.Model):
    ACCOUNT_PROVIDER_TYPE = (
        ("FINTECH", "FINTECH"),
        ("BANK", "BANK"),
        ("SACCO", "SACCO"),
        ("TELCO", "TELCO"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    psp_title = models.CharField(
        max_length=256,
    )
    psp_code = models.CharField(
        max_length=256,null=True,blank=True
    )
    psp_country = models.ForeignKey(Countries, on_delete=models.CASCADE)
    psp_type = models.CharField(
        max_length=50,
        choices=ACCOUNT_PROVIDER_TYPE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="account_provider_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    images = models.ManyToManyField(
        PaymentServicesProviderImage,
        related_name="images",blank=True
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.psp_title:
            self.psp_title = self.psp_title.upper()
        super(PaymentServicesProvider, self).save(*args, **kwargs)

    def __str__(self) -> str:
        return self.psp_title
    


class PaymentServicesProviderBranch(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    psp = models.ForeignKey(PaymentServicesProvider, on_delete=models.CASCADE)
    psp_branch_title = models.CharField(max_length=256, null=True, blank=True)
    psp_branch_code = models.CharField(max_length=48, null=True, blank=True)
    psp_branch_telephone = models.CharField(max_length=48, null=True, blank=True)
    psp_branch_email = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="psp_branch_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.psp_branch_title:
            self.psp_branch_title = self.psp_branch_title.upper()
        super(PaymentServicesProviderBranch, self).save(*args, **kwargs)


class EntityPSPCollectionAccount(EntityRelatedModel):
    """A business's till / paybill / bank / sacco collection account. Wallets are JambopayAccounts (kind BUSINESS)."""

    ACCOUNT_TYPE = (
        ("BANK ACCOUNT", "BANK ACCOUNT"),
        ("PAYBILL", "PAYBILL"),
        ("SACCO ACCOUNT", "SACCO ACCOUNT"),
        ("TILL", "TILL"),
    )
    psp = models.ForeignKey(PaymentServicesProvider, on_delete=models.CASCADE)
    # account_administrator = models.ForeignKey("employees.Employees",related_name="collection_account_administrator", on_delete=models.CASCADE, null=True, blank=True)
    psp_branch = models.ForeignKey(
        PaymentServicesProviderBranch, on_delete=models.CASCADE, null=True, blank=True
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    currency = models.CharField(max_length=10)
    entity_account_number = models.CharField(max_length=256)
    entity_account_name = models.CharField(max_length=256)
    entity_account_phone = EncryptedPhoneField(max_length=30, null=True, blank=True)
    entity_account_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    account_type = models.CharField(
        max_length=50,
        choices=ACCOUNT_TYPE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_collection_account_creator2",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="entity_collection_account_verifier1",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural="Entity Collection Accounts"

    def __str__(self) -> str:
        return str(self.entity_account_number)

class PayoutAccounts(EntityRelatedModel):
    """Entity payout account. This can be payouts to wholesaler bank accounts, wallets and paybills"""
    ACCOUNT_TYPE = (
        ("BANK", "BANK"),
        ("MOBILE", "MOBILE"),
        ("PAYBILL", "PAYBILL"),
        ("SACCO", "SACCO"),
        ("TILL", "TILL"),
        ("WALLET", "WALLET"),
    )
    account_entity = models.ForeignKey(Entities,related_name="payout_receiving_entity", on_delete=models.CASCADE,null=True, blank=True)
    # Bank accounts: the branch of `account_entity` (the bank) holding the account.
    bank_branch = models.ForeignKey(
        "authentication.Branches", related_name="payout_accounts",
        on_delete=models.SET_NULL, null=True, blank=True,
    )
    # psp = models.ForeignKey(PaymentServicesProvider, on_delete=models.CASCADE)
    # psp_branch = models.ForeignKey(
    #     PaymentServicesProviderBranch, on_delete=models.CASCADE, null=True, blank=True
    # )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    account_name = models.CharField(max_length=140)
    account_code = models.CharField(max_length=140,null=True,blank=True)
    account_number = models.CharField(max_length=140)
    business_number = models.CharField(max_length=140,null=True,blank=True)
    description =models.CharField(max_length=256, null=True, blank=True)
    account_type = models.CharField(
        max_length=50,
        choices=ACCOUNT_TYPE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_payout_account_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="entity_payout_account_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.entity.title} - {self.account_number}"

    def save(self, *args, **kwargs):
        # Enforce rule only if this specific account is being set to "true"
        if self.is_active == "true":
            # Protect database integrity against simultaneous requests
            with transaction.atomic():
                # Filter down to only accounts belonging to this specific entity,
                # while excluding the current account instance itself
                other_entity_accounts = PayoutAccounts.objects.filter(
                    entity=self.entity
                ).exclude(
                    pk=self.pk
                )
                
                # Turn off only the active accounts under this exact entity
                other_entity_accounts.filter(is_active="true").update(is_active="false")
                
        # Call the parent save method to commit changes
        super().save(*args, **kwargs)

class UserPayoutAccounts(models.Model):
    """
    Where an individual is paid out to — e.g. a delivery person's earnings for
    the shipment legs they deliver (logistics.ShipmentLeg). Same shape as
    PayoutAccounts, keyed to a user instead of an entity. One active account
    per user: saving one active switches the user's others off.
    """
    ACCOUNT_TYPE = PayoutAccounts.ACCOUNT_TYPE

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, related_name="user_payout_accounts", on_delete=models.CASCADE)
    account_type = models.CharField(max_length=50, choices=ACCOUNT_TYPE)
    account_name = EncryptedNameField(max_length=140)
    account_name_tokens = models.TextField(blank=True, default="", editable=False)
    account_number = models.CharField(max_length=140)
    business_number = models.CharField(max_length=140, null=True, blank=True)
    account_code = models.CharField(max_length=140, null=True, blank=True)
    # Bank accounts: the bank (entity of type "Bank") and its branch.
    account_entity = models.ForeignKey(
        Entities, related_name="user_payout_receiving_entity",
        on_delete=models.SET_NULL, null=True, blank=True,
    )
    bank_branch = models.ForeignKey(
        "authentication.Branches", related_name="user_payout_accounts",
        on_delete=models.SET_NULL, null=True, blank=True,
    )
    description = models.CharField(max_length=256, null=True, blank=True)
    is_active = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS, default="true")
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users, related_name="user_payout_account_verifier",
        on_delete=models.SET_NULL, null=True, blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "User Payout Accounts"

    def __str__(self):
        return f"{self.user} - {self.account_number}"

    def save(self, *args, **kwargs):
        if self.is_active == "true":
            with transaction.atomic():
                UserPayoutAccounts.objects.filter(user=self.user, is_active="true").exclude(pk=self.pk).update(is_active="false")
        super().save(*args, **kwargs)


class EntityPSPSettlementAccount(models.Model):
    ACCOUNT_TYPE = (
        ("BANK ACCOUNT", "BANK ACCOUNT"),
        ("PAYBILL", "PAYBILL"),
        ("SACCO ACCOUNT", "SACCO ACCOUNT"),
        ("TILL", "TILL"),
        ("WALLET", "WALLET"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.ForeignKey(Entities, on_delete=models.CASCADE)
    psp = models.ForeignKey(PaymentServicesProvider,related_name="settlement_account_psp", on_delete=models.CASCADE)
    psp_branch = models.ForeignKey(
        PaymentServicesProviderBranch,related_name="settlement_account_psp_branch", on_delete=models.CASCADE, null=True, blank=True
    )
    account_code = models.CharField(max_length=10,blank=True)
    account_number = models.CharField(max_length=10)
    account_type = models.CharField(
        max_length=50,
        choices=ACCOUNT_TYPE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_settlement_account_creator3",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="entity_settlement_account_verifier4",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class JambopayUserProfiles(models.Model):
    class Meta:
        verbose_name_plural="User PSP Profiles"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    psp = models.ForeignKey(PaymentServicesProvider, on_delete=models.CASCADE)
    profile_id = models.UUIDField()
    user = models.ForeignKey(
        Users,
        related_name="psp_profile_user",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="psp_profile_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class PaymentMethodImages(EntityRelatedModel):
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="image_payment_method",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    payment_method = models.ForeignKey(
        "PaymentMethods", on_delete=models.CASCADE, null=True, blank=True
    )
    image = models.FileField(upload_to="payment_method_image_uploads")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Payment Method Images"

    def __str__(self):
        return f"{self.owner.first_name}'s photos"


class PaymentMethods(EntityRelatedModel):
    """
    Model for all payment methods
    """
    title = models.CharField(max_length=120, unique=True)
    psp = models.ForeignKey(PaymentServicesProvider, on_delete=models.CASCADE,null=True,blank=True)
    description = models.TextField()
    images = models.ManyToManyField(
        PaymentMethodImages,
        related_name="images",blank=True
    )
    is_offline = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    created = models.DateField(auto_now_add=True)
    updated = models.DateField(auto_now=True)
    owner = models.ForeignKey("authentication.Users", on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Payment Methods"

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(PaymentMethods, self).save(*args, **kwargs)


class PriceDiscounts(EntityRelatedModel):
    title = models.CharField(max_length=100)
    percent = models.DecimalField(max_digits=4, decimal_places=2)
    start = models.DateField()
    end = models.DateField()
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="retail_price_discount_owner", on_delete=models.CASCADE
    )

    def __str__(self):
        return f"{self.title}"


class QuantityDiscounts(EntityRelatedModel):
    title = models.CharField(max_length=200)
    limit_quantity = models.IntegerField(default=0)
    awarded_quantity = models.IntegerField(default=0)
    start = models.DateField()
    end = models.DateField()
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="retail_quantity_discount_owner", on_delete=models.CASCADE
    )

    # def __str__(self):
    #     return f"{self.title}"


# Entity Branch models
    
# class EntityCollectionAccount(EntityRelatedModel):
#     ACCOUNT_TYPE = (
#         ("BANK ACCOUNT", "BANK ACCOUNT"),
#         ("PAYBILL", "PAYBILL"),
#         ("SACCO ACCOUNT", "SACCO ACCOUNT"),
#         ("TILL", "TILL"),
#         ("WALLET", "WALLET"),
#     )

#     psp = models.ForeignKey(PaymentServicesProvider,related_name="entity_account_psp", on_delete=models.CASCADE)
#     psp_branch = models.ForeignKey(
#         PaymentServicesProviderBranch,related_name="entity_account_psp_branch", on_delete=models.CASCADE, null=True, blank=True
#     )
#     currency = models.CharField(max_length=10)
#     account_number = models.CharField(max_length=10)
#     account_name = models.CharField(max_length=256)
#     account_type = models.CharField(
#         max_length=50,
#         choices=ACCOUNT_TYPE,
#     )
#     owner = models.ForeignKey(
#         Users,
#         related_name="entity_collection_account_created_by",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )

#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)

#     class Meta:
#         verbose_name_plural="Entity Collection Accounts"
#     def __str__(self):
#         return f"{self.account_number} -{self.account_name}"
    
    
class BranchCollectionAccount(EntityRelatedModel):
    ACCOUNT_TYPE = (
        ("BANK ACCOUNT", "BANK ACCOUNT"),
        ("PAYBILL", "PAYBILL"),
        ("SACCO ACCOUNT", "SACCO ACCOUNT"),
        ("TILL", "TILL"),
        ("WALLET", "WALLET"),
    )
    branch = models.ForeignKey(EntityBranches,related_name="account_branch", on_delete=models.CASCADE)
    psp = models.ForeignKey(PaymentServicesProvider,related_name="branch_account_psp", on_delete=models.CASCADE)
    psp_branch = models.ForeignKey(
        PaymentServicesProviderBranch,related_name="brance_account_psp_branch", on_delete=models.CASCADE, null=True, blank=True
    )
    currency = models.CharField(max_length=10)
    account_number = models.CharField(max_length=10)
    account_name = models.CharField(max_length=256)
    account_type = models.CharField(
        max_length=50,
        choices=ACCOUNT_TYPE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="retaurant_branch_account_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural="Entity Branch Collection Accounts"
    def __str__(self):
        return f"{self.account_number} -{self.account_name}"

class ScheduleOptions(models.TextChoices):
    ANNUALY = "ANNUALLY", _("ANNUALLY")
    DAILY = "DAILY", _("DAILY")
    MONTHLY = "MONTHLY", _("MONTHLY")
    ONCE = "ONCE", _("ONCE")
    WEEKLY = "WEEKLY", _("WEEKLY")
    
def entity_subscription_image_upload_to(instance, filename):
    title = instance.id
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename

def compress_image(image):
    im = Image.open(image)
    if im.mode != 'RGB':
        im = im.convert('RGB')
    im_io = BytesIO()
    im.save(im_io, 'jpeg', quality=70,optimize=True)
    new_image = File(im_io, name=image.name)
    return new_image


class EntitySubscriptionsBanners(EntityRelatedModel):
    """Model for uploading subscription image"""

    subscription = models.ForeignKey(
        "EntitySubscriptions", related_name="entity_subscription_banners", on_delete=models.CASCADE
    )
    banner = models.ImageField(upload_to=entity_subscription_image_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="banner",
        upload_to="thumbnails/transport/",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Subscription Banners"

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.banner:
            banner = self.banner
            if (
                banner.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress banner function
                self.banner = compress_image(banner)
        super(EntitySubscriptionsBanners, self).save(*args, **kwargs)

    def __str__(self):
        return self.subscription.title
        
class AccountTypeOptions(models.TextChoices):
    AIRTELMONEY = "AIRTELMONEY", _("AIRTELMONEY")
    BANK = "BANK", _("BANK")
    MPESA = "MPESA", _("MPESA")
    PAYBILL = "PAYBILL", _("PAYBILL")
    TILL = "TILL", _("TILL")
   
class EntitySubscriptions(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Subscriptions"
        unique_together=("entity","title")

    title = models.CharField(max_length=256,)
    banking_partner= models.ForeignKey(PaymentServicesProvider,related_name="entity_subscription_banking_partner", on_delete=models.CASCADE,null=True, blank=True)
    product_partner= models.ForeignKey(Entities,related_name="entity_subscription_product_partner", on_delete=models.CASCADE,null=True, blank=True)
    principal_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    interest_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    repayment_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    interest_rate = models.DecimalField(max_digits=6, decimal_places=2, default=0.00)
    total_installments = models.IntegerField()
    scheduled_installment_amount = models.DecimalField(max_digits=10, decimal_places=2,default=0.00)
    service_charge = models.DecimalField(max_digits=10, decimal_places=2)
    description = models.CharField(max_length=48, null=True, blank=True)
    mandatory = models.CharField(
        max_length=10, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    account_to = models.ForeignKey(
        "payments.JambopayAccounts",
        related_name="entity_subscription_owner",
        on_delete=models.CASCADE,
            null=True,
        blank=True,

    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_subscription_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    banners = models.ManyToManyField(EntitySubscriptionsBanners, related_name="banners", blank=True)
    schedule = models.CharField(
        verbose_name=_("Schedule"),
        choices=ScheduleOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )

    payout_account_type = models.CharField(
        verbose_name=_("Payout Account Type"),
        choices=AccountTypeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    payout_account_number = models.CharField(max_length=100)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        # Compute daily installment
        self.scheduled_installment_amount=math.ceil((float(self.principal_amount)+float(self.service_charge))/float(self.total_installments))
        super(EntitySubscriptions, self).save(*args, **kwargs)
        # Apply mandatory subscriptions to the personal wallets of the business's people.
        if self.mandatory == "true":
            for wallet in JambopayAccounts.objects.filter(kind="PERSONAL", holder__entity=self.entity).exclude(status="DISCONNECTED"):
                wallet.entity_subscriptions.add(self)

    def __str__(self) -> str:
        return f"{self.title} - {self.schedule}"
    
class AccountOwnershipOptions(models.TextChoices):
    CORPORATE = "CORPORATE", _("CORPORATE")
    INDIVIDUAL = "INDIVIDUAL", _("INDIVIDUAL")


class StatusOptions(models.TextChoices):
    INITIATED = "INITIATED", _("INITIATED")
    SUCCESS = "SUCCESS", _("SUCCESS")
    FAILED = "FAILED", _("FAILED")
    PENDING = "PENDING", _("PENDING")
    SETTLED = "SETTLED", _("SETTLED")

class NarrativeOptions(models.TextChoices):
    SUBSCRIPTION = "SUBSCRIPTION", _("SUBSCRIPTION")
    INVOICE = "INVOICE", _("INVOICE")
    CHARGE = "CHARGE", _("CHARGE")


class UserAccountsPayouts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "User Account Payouts"

    entity_subscription = models.ForeignKey(
        EntitySubscriptions,
        related_name="payout_subscription",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    ) 
    account_from = models.ForeignKey(
        "JambopayAccounts",
        related_name="payout_account_from",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    payout_account_type = models.CharField(
        verbose_name=_("Payout Account Type"),
        choices=AccountTypeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    payout_account_number = models.CharField(max_length=100)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    narrative = models.CharField(
        verbose_name=_("Status"),
        choices=NarrativeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    ref =models.TextField(null=True,blank=True)
    order_id =models.TextField(null=True,blank=True)
    otp_to =models.TextField(null=True,blank=True)
    description =models.TextField(null=True,blank=True)
    reference_number =models.TextField(null=True,blank=True)
    validity_days=models.IntegerField(default=0)
    valid_from= models.DateField(null=True,blank=True)
    valid_to= models.DateField(null=True,blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="payout_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True) 

class UserAccountsPayins(EntityRelatedModel):
    entity_subscription = models.ForeignKey(
        EntitySubscriptions,
        related_name="payin_subscription",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    class Meta:
        verbose_name_plural = "User Account Pay Ins"
    account = models.ForeignKey(
        "JambopayAccounts",
        related_name="payin_account",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    account_from = models.ForeignKey(
        "JambopayAccounts",
        related_name="payin_account_from",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    payin_account_type = models.CharField(
        verbose_name=_("Pay In Account Type"),
        choices=AccountTypeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    payin_account_number = models.CharField(max_length=100)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    narrative = models.CharField(
        verbose_name=_("Narrative"),
        choices=NarrativeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    ref =models.TextField(null=True,blank=True)
    rrn =models.TextField(null=True,blank=True)
    psp_reference_number =models.TextField(null=True,blank=True)
    order_id =models.TextField(null=True,blank=True)
    otp_to =models.TextField(null=True,blank=True)
    description =models.TextField(null=True,blank=True)
    reference_number =models.TextField(null=True,blank=True)
    validity_days=models.IntegerField(default=0)
    valid_from= models.DateField(null=True,blank=True)
    valid_to= models.DateField(null=True,blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="payin_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True) 


class EntitySubscriptionsPayouts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Subscriptions Payments"

    entity_subscription = models.ForeignKey(
        EntitySubscriptions,
        related_name="entity_subscription_payment_subscription",
        on_delete=models.CASCADE,
    )
    account_from = models.ForeignKey(
        "JambopayAccounts",
        related_name="entity_subscription_payment_account_from",
        on_delete=models.CASCADE,
    )
    account_to = models.ForeignKey(
        "JambopayAccounts",
        related_name="entity_subscription_payment_account_to",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_subscription_payment_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    psp_reference_number = models.CharField(max_length=120, null=False, blank=False)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
        default="INITIATED"
    )

   

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.entity_subscription.title}"

class EntitySubscriptionsDailyLog(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Daily Log"

    entity_subscription = models.ForeignKey(
        EntitySubscriptions,
        related_name="daily_log_entity_subscription",
        on_delete=models.CASCADE,
    )             
    account_from = models.ForeignKey(
        "JambopayAccounts",
        related_name="daily_log_user_account",
        on_delete=models.CASCADE,
    )

    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )

    month = models.CharField(
            verbose_name=_("Subscription Month"),
            max_length=50,
        )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.entity_subscription.title}"

class NarrativeOptions(models.TextChoices):
    COMMISION = "COMMISION", _("COMMISION")
    REGISTRATION = "REGISTRATION", _("REGISTRATION")

class EntityRegistrationFeePayments(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Registration Fee Payments"
    account_from = models.ForeignKey(
        "JambopayAccounts",
        related_name="payment_account_from",
        on_delete=models.CASCADE,
        null=True,
        blank=True
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    provider_reference_number = models.CharField(max_length=56)             
    psp_reference_number = models.CharField(max_length=56)             
    reference_number = models.CharField(max_length=56)             
    telco = models.CharField(max_length=56)             
    msisdn = EncryptedPhoneField(max_length=24)             
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    narrative = models.CharField(
        verbose_name=_("Status"),
        choices=NarrativeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        Users,
        related_name="entity_registration_fee_payment_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.entity.title}"
    

class TransferTo(models.TextChoices):
    OtherJambopayWalletUsers = "OtherJambopayWalletUsers", _("OtherJambopayWalletUsers")
    UnregisteredUsers = "UnregisteredUsers", _("UnregisteredUsers")
    WithdrawAtJambopayAgent = "WithdrawAtJambopayAgent", _("WithdrawAtJambopayAgent")
    BankAccount = "BankAccount", _("BankAccount")
    JambopayTill = "JambopayTill", _("JambopayTill")

class PeerToPeerPayments(models.Model):
    class Meta:
        verbose_name_plural = "Peer To Peer Payments"
          
    status = models.CharField(max_length=56)             
    amount = models.CharField(max_length=56)             
    ref = models.CharField(max_length=112)             
    orderId = models.CharField(max_length=112)             
    description = models.CharField(max_length=256)             
    providerRef = models.CharField(max_length=24)             
    runningBalance = models.CharField(max_length=24)             
    checksum = models.CharField(max_length=256)             
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

# class JambopayTarrifs(models.Model):
#     id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
#     min_amount = models.DecimalField(max_digits=9, decimal_places=2)
#     max_amount = models.DecimalField(max_digits=9, decimal_places=2)
#     transfer_to = models.CharField(
#         verbose_name=_("Transfer To"),
#         choices=TransferTo.choices,
#         max_length=50,
#     )
#     charge = models.DecimalField(max_digits=9, decimal_places=2)
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)
#     owner = models.ForeignKey(
#         Users, related_name="tarrif_added_by", on_delete=models.CASCADE
#     )

class TransferTo(models.TextChoices):
    B2B = "B2B", _("B2B")
    B2C = "B2C", _("B2C")

class PSPChoices(models.TextChoices):
    AIRTEL = "AIRTEL", _("AIRTEL")
    BANK = "BANK", _("BANK")
    JAMBOPAY = "JAMBOPAY", _("JAMBOPAY")
    MPESA = "MPESA", _("MPESA")



class JambopayTarrifs(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    min_amount = models.DecimalField(max_digits=9, decimal_places=2)
    max_amount = models.DecimalField(max_digits=9, decimal_places=2)
    psp = models.CharField(
        verbose_name=_("Payment Service Provider"),
        choices=PSPChoices.choices,
        max_length=50,
        null=True,
        blank=True
    )
    transfer_to = models.CharField(
        verbose_name=_("Transfer To"),
        choices=TransferTo.choices,
        max_length=50,
    )
    charge = models.DecimalField(max_digits=9, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="tarrif_added_by", on_delete=models.CASCADE
    )


class BankClientEntity(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Bank Client Entities"
    bank = models.ForeignKey(
        Entities,
        related_name="bank",
        on_delete=models.CASCADE,
        null=True,
        blank=True
    )
    client_entity = models.ForeignKey(
        Entities,
        related_name="client_entity",
        on_delete=models.CASCADE,
        null=True,
        blank=True
    )
    currency = models.CharField(max_length=10)
    bank_account_number = models.CharField(max_length=256)
    is_verified= models.CharField(
        max_length=256, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    bank_account_name = models.CharField(max_length=256)
    verified_by = models.ForeignKey(
        Users,
        related_name="bank_client_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True
    )
    owner =  models.ForeignKey(
        Users,
        related_name="bank_client_owner",
        on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class BankFacility(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Bank Facilities" 
    # facility_client = models.ForeignKey(
    #     "wholesalers.RetailerOrders",
    #     related_name="bank_facility_retailer_order",
    #     on_delete=models.CASCADE,
    #     null=True,
    #     blank=True
    # )
    retailer_order = models.ForeignKey(
        BankClientEntity,
        related_name="bank_facility_client",
        on_delete=models.CASCADE,
    )
    online_collection = models.DecimalField(max_digits=12, decimal_places=2,default=0.00 )
    offline_collection = models.DecimalField(max_digits=12, decimal_places=2,default=0.00)
    cash_collection = models.DecimalField(max_digits=12, decimal_places=2,default=0.00)
    loan_amount = models.DecimalField(max_digits=12, decimal_places=2)
    active_loans = models.IntegerField()
    repaid_loans = models.IntegerField()
    loan_term = models.IntegerField()
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    is_approved = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_paid = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    approved_by =  models.ForeignKey(
        Users,
        related_name="bank_facility_approver",
        on_delete=models.CASCADE,
        null=True,
        blank=True
    )
    owner  = models.ForeignKey(
        Users,
        related_name="bank_facility_owner",
        on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)



class OfflinePayments(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    status = models.CharField(max_length=20)
    ref = models.CharField(max_length=256)
    checksum = models.CharField(max_length=256)
    orderId = models.CharField(max_length=256)
    accountNo = models.CharField(max_length=112)
    providerRef = models.CharField(max_length=112)
    description = models.TextField(null=True,blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
        # memberAccount = None
        # if self.accountNo:
        #     if "saccos.MemberAccounts".objects.filter(accountNumber=self.accountNo).exists():
        #         memberAccount="saccos.MemberAccounts".objects.filter(accountNumber=self.accountNo).first()
        #         created ="saccos.MemberAccountTransactions".objects.create(
        #             memberAccount=memberAccount,
        #             branch = memberAccount.branch,
        #             transactionType = "DEPOSIT",
        #             originAccountType="MOBILE",
        #             transactionStatus=self.status,
        #             referenceNumber=self.providerRef,
        #             transactionAmount=self.amount,
        #
        #
        #         )
        #
        # super(PaymentServicesProvider, self).save(*args, **kwargs)
        # END REPLACED
        # Kept as received; payments/utils/offline_callback.py verifies it and records the fare.
        super(OfflinePayments, self).save(*args, **kwargs)


class OrderPayouts(models.Model):
    """
    What WaziPOS owes onward from a buyer's single payment on an order (goods +
    shipping, collected into the WaziPOS till by mobile money):
      VENDOR           the goods amount (less commission) -> the seller's PayoutAccounts,
                       due once the goods are released to the delivery person
                       (pickup orders: once collected);
      DELIVERY_PERSON  an intracity leg's pay -> the person's UserPayoutAccounts, due
                       on delivery to the buyer or to the courier's dispatch office;
      COURIER          the long-haul leg's pay -> the courier's PayoutAccounts, due when
                       the goods are received at its dispatch office;
      EMPLOYEE_COMMISSION a shop employee's monthly sales commission -> their
                       UserPayoutAccounts, due once the owner has paid it in
                       (shopguard.CommissionPayouts; order_kind "commission").
      Everything else collected (in-store and pickup sales, dine-in food, bar tabs,
      hotel stays, WiFi, rent, matatu / boda fares, sacco subscriptions, agent
      commissions, stocktaker pay) is paid out the same way
      (payments/utils/collection_payouts.py).
    DUE rows are paid out by payments.tasks.process_order_payouts
    (payments/utils/order_payouts.py). SELLER_PAYS: the buyer paid the seller, so WaziPOS
    holds nothing and the seller pays the deliverer (payments/utils/delivery_pay.py). Since
    2026-12-30 buyers always pay the seller, so new orders make no VENDOR rows.
    """

    class PayeeKind(models.TextChoices):
        VENDOR = "VENDOR", _("Vendor (goods)")
        DELIVERY_PERSON = "DELIVERY_PERSON", _("Delivery person")
        COURIER = "COURIER", _("Long-haul courier")
        EMPLOYEE_COMMISSION = "EMPLOYEE_COMMISSION", _("Sales commission")
        AGENT_COMMISSION = "AGENT_COMMISSION", _("Agent commission")
        STOCKTAKER = "STOCKTAKER", _("Stocktaker pay")
        FARE = "FARE", _("Fares to the vehicle")
        LENDER_FLOAT = "LENDER_FLOAT", _("Unused lending float returned to the lender")
        SETTLEMENT = "SETTLEMENT", _("WaziPOS settlement to its bank")

    class Status(models.TextChoices):
        DUE = "DUE", _("Due")
        # Created at JamboPay; waiting for the OTP texted to the till holder (order_payouts.release_till_payout).
        AWAITING_OTP = "AWAITING_OTP", _("Waiting for the till OTP")
        PROCESSING = "PROCESSING", _("Being paid")
        PAID = "PAID", _("Paid")
        FAILED = "FAILED", _("Failed")
        NO_ACCOUNT = "NO_ACCOUNT", _("No payout account")
        SELLER_PAYS = "SELLER_PAYS", _("Owed by the seller")
        # Cleared by an admin before anything was paid (wazipos_settlement.cancel): never sent.
        CANCELLED = "CANCELLED", _("Cancelled")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    payee_kind = models.CharField(max_length=20, choices=PayeeKind.choices)
    order_kind = models.CharField(max_length=20)  # customer | retailer | wholesaler | food
    order_id = models.CharField(max_length=64, db_index=True)
    order_reference = models.CharField(max_length=64, blank=True, default="")
    seller = models.ForeignKey(Entities, related_name="order_payouts_sold", on_delete=models.CASCADE)
    shipment = models.ForeignKey("logistics.Shipment", related_name="payouts", on_delete=models.SET_NULL, null=True, blank=True)
    leg = models.OneToOneField("logistics.ShipmentLeg", related_name="payout", on_delete=models.SET_NULL, null=True, blank=True)
    payee_entity = models.ForeignKey(Entities, related_name="order_payouts_received", on_delete=models.CASCADE, null=True, blank=True)
    payee_user = models.ForeignKey(get_user_model(), related_name="order_payouts_received", on_delete=models.CASCADE, null=True, blank=True)
    entity_account = models.ForeignKey(PayoutAccounts, related_name="order_payouts", on_delete=models.SET_NULL, null=True, blank=True)
    user_account = models.ForeignKey(UserPayoutAccounts, related_name="order_payouts", on_delete=models.SET_NULL, null=True, blank=True)
    # Order money goes wallet-to-wallet from the WaziPOS till: the vendor's / courier's entity
    # collection wallet, or the rider's own user wallet. Empty -> the payout account above.
    wallet_number = models.CharField(max_length=64, blank=True, default="")
    # The account it is paid FROM. Empty = the WaziPOS system till (escrow). Commissions, bonuses and
    # stocktaker pay leave WaziPOS's own collection account (payments/utils/collection.payout_source_for).
    source_account = models.CharField(max_length=64, blank=True, default="")
    # SELLER_PAYS: the seller's own wallet payout paying it now (one payout can pay several
    # deliveries of one rider: payments/utils/delivery_pay.py).
    wallet_payout = models.ForeignKey("EntityWalletPayouts", related_name="delivery_rows", on_delete=models.SET_NULL, null=True, blank=True)
    gross_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    commission_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DUE, db_index=True)
    note = models.CharField(max_length=300, blank=True, default="")
    reference_number = models.CharField(max_length=64, null=True, blank=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    due_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Order payouts"
        ordering = ["-created"]

    def save(self, *args, **kwargs):
        if self._state.adding and not self.source_account:
            from payments.utils.collection import payout_source_for

            self.source_account = payout_source_for(self.order_kind)
        super().save(*args, **kwargs)
        constraints = [
            models.UniqueConstraint(
                fields=["order_kind", "order_id"], condition=models.Q(payee_kind="VENDOR"), name="uniq_vendor_payout_per_order",
            ),
        ]

    def __str__(self):
        return f"{self.payee_kind} {self.amount} ({self.status}) {self.order_kind}:{self.order_reference or self.order_id}"


class EscrowEntries(models.Model):
    """
    WaziPOS escrow, kept as a ledger inside the WaziPOS collection account (no separate
    JamboPay account). The buyer pays once (goods + VAT + every shipping leg); the money is
    HELD here per payee and RELEASED as each one earns it:
      VENDOR           goods + VAT, released when the goods leave the vendor's premises
                       (first leg picked up) or the buyer collects them;
      DELIVERY_PERSON  an intracity leg's quoted price, released when that leg is done;
      COURIER          a long-haul leg's quoted price (dispatch + transit + pickup office,
                       from its price list), released when the courier receives the goods;
      UNALLOCATED      shipping the buyer paid that no leg claims (should stay 0).
    Carriers are paid the quote exactly, so a delivery's escrow always ends at 0.
    Service: payments/utils/escrow.py.
    """

    class PayeeKind(models.TextChoices):
        VENDOR = "VENDOR", _("Vendor (goods + VAT)")
        DELIVERY_PERSON = "DELIVERY_PERSON", _("Intracity delivery")
        COURIER = "COURIER", _("Long-haul courier")
        UNALLOCATED = "UNALLOCATED", _("Shipping not on any leg")

    class Status(models.TextChoices):
        HELD = "HELD", _("Held")
        RELEASED = "RELEASED", _("Released")
        REFUNDED = "REFUNDED", _("Refunded")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.CharField(max_length=140, unique=True)  # kind:order:vendor | kind:order:leg:<id> | kind:order:unallocated
    order_kind = models.CharField(max_length=20)
    order_id = models.CharField(max_length=64, db_index=True)
    order_reference = models.CharField(max_length=64, blank=True, default="")
    seller = models.ForeignKey(Entities, related_name="escrow_entries", on_delete=models.CASCADE)
    shipment = models.ForeignKey("logistics.Shipment", related_name="escrow_entries", on_delete=models.SET_NULL, null=True, blank=True)
    leg = models.OneToOneField("logistics.ShipmentLeg", related_name="escrow", on_delete=models.SET_NULL, null=True, blank=True)
    payee_kind = models.CharField(max_length=20, choices=PayeeKind.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)  # held
    released_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)  # paid onward to the payee
    retained_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)  # kept by WaziPOS (commission)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.HELD, db_index=True)
    payout = models.ForeignKey(OrderPayouts, related_name="escrow_entries", on_delete=models.SET_NULL, null=True, blank=True)
    # Where the money sits and where it goes (user rule, 2026-12-12): the origin is the WaziPOS
    # escrow account it was paid into; the destination is filled as soon as the payee is known
    # (the vendor at once, a carrier once the leg is assigned) and fixed when it is released.
    origin_account = models.CharField(max_length=64, blank=True, default="")
    payee_entity = models.ForeignKey(Entities, related_name="escrow_payee_entries", on_delete=models.SET_NULL, null=True, blank=True)
    payee_user = models.ForeignKey("authentication.Users", related_name="escrow_payee_entries", on_delete=models.SET_NULL, null=True, blank=True)
    destination_kind = models.CharField(max_length=20, blank=True, default="")  # ENTITY_WALLET / USER_WALLET / PAYOUT_ACCOUNT
    destination_account = models.CharField(max_length=140, blank=True, default="")
    # The same two accounts in JambopayAccounts: the origin is always an ESCROW account; the
    # destination once it is a WaziPOS-known JamboPay wallet (a business or a person's).
    origin = models.ForeignKey("JambopayAccounts", related_name="escrow_held", on_delete=models.SET_NULL, null=True, blank=True)
    destination = models.ForeignKey("JambopayAccounts", related_name="escrow_owed", on_delete=models.SET_NULL, null=True, blank=True)
    note = models.CharField(max_length=300, blank=True, default="")
    held_at = models.DateTimeField(auto_now_add=True)
    released_at = models.DateTimeField(null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Escrow entries"
        ordering = ["-held_at"]

    def __str__(self):
        return f"{self.payee_kind} {self.amount} ({self.status}) {self.order_kind}:{self.order_reference or self.order_id}"


class UserWalletTransactions(models.Model):
    """
    Top-ups into, and payouts out of, a user's wallet, as WaziPOS asked JamboPay for them,
    and PURCHASE: an order paid straight from the wallet (JamboPay wallet checkout), recorded
    by payments/utils/user_wallets.record_wallet_purchase and confirmed by refresh().
    """

    class Kind(models.TextChoices):
        TOPUP = "TOPUP", _("Top-up")
        PAYOUT = "PAYOUT", _("Payout")
        PURCHASE = "PURCHASE", _("Paid from wallet")
        # Money somebody else sent: a SACCO's loan, or a payment the owner asked for ("Get paid").
        RECEIVED = "RECEIVED", _("Received")

    class Status(models.TextChoices):
        # Payout asked for; the owner authorises it with the OTP JamboPay SMSed them
        # (value kept as AWAITING_PIN so existing rows and apps keep working).
        AWAITING_PIN = "AWAITING_PIN", _("Awaiting OTP")
        PENDING = "PENDING", _("Pending")
        SUCCESS = "SUCCESS", _("Success")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # The person's wallet (JambopayAccounts kind PERSONAL).
    wallet = models.ForeignKey("JambopayAccounts", related_name="transactions", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    # Our orderId at JamboPay (one per row, so a retry never moves money twice) and JamboPay's ref.
    reference_number = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    # Top-ups: the number that paid. Payouts: where the money went.
    phone = EncryptedPhoneField(max_length=20, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    destination_type = models.CharField(max_length=20, null=True, blank=True)  # MOBILE / TILL / PAYBILL / BANK
    destination_number = models.CharField(max_length=140, null=True, blank=True)
    destination_ref = models.CharField(max_length=140, null=True, blank=True)    # paybill account / bank code
    destination_name = models.CharField(max_length=140, null=True, blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "User Wallet Transactions"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.kind} {self.amount} ({self.status}) {self.reference_number}"



class JambopayAccountPayouts(models.Model):
    """
    Payouts a person starts from a JamboPay account on one of their OWN confirmed phones that
    WaziPOS doesn't otherwise manage (Profile -> My JamboPay accounts -> account page;
    payments/utils/my_jambopay_account.py). Their WaziPOS wallet keeps using
    UserWalletTransactions; business collection wallets keep their maker / checker flow.
    JamboPay SMSes the holder an OTP that releases each payout.
    """

    class Status(models.TextChoices):
        AWAITING_OTP = "AWAITING_OTP", _("Awaiting OTP")
        PENDING = "PENDING", _("Pending")
        SUCCESS = "SUCCESS", _("Success")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, related_name="jambopay_account_payouts", on_delete=models.CASCADE)
    account_number = models.CharField(max_length=64, db_index=True)
    # The same account in JambopayAccounts, when WaziPOS knows it.
    account = models.ForeignKey("JambopayAccounts", related_name="account_payouts", on_delete=models.SET_NULL, null=True, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.AWAITING_OTP)
    reference_number = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    destination_type = models.CharField(max_length=20)  # MOBILE / TILL / PAYBILL / BANK / WALLET
    destination_number = models.CharField(max_length=140)
    destination_ref = models.CharField(max_length=140, null=True, blank=True)
    destination_name = models.CharField(max_length=140, null=True, blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "JamboPay Account Payouts"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.account_number} {self.amount} ({self.status}) {self.reference_number}"


class PayInRoutes(models.Model):
    """
    Every customer pay-in to a business or a person, and where it was sent (user rule, 2026-12-12):
      DIRECT       fulfilment is assured (in-store, on the premises, collected by the buyer, no
                   shipping): straight into the business's own collection wallet.
      ESCROW       the vendor or a carrier still has to deliver: into the WaziPOS escrow account;
                   each recipient's share and wallet is in EscrowEntries, paid out on fulfilment.
      FALLBACK     no escrow needed, but the business has no collection wallet: WaziPOS collects
                   it and the payout ledger pays the business.
      USER_WALLET  straight into a person's own wallet (e.g. Lipa na M-Pesa to the paybill).
      WAZIPOS      WaziPOS's own charges (tokens, subscriptions, stock-take fees) into its
                   collection account; commissions and bonuses are paid on from there.
      DEMO         any pay-in to a demo business (core/demo.py): into the WaziPOS collection
                   account, never paid on (kept off the payout ledger and escrow).
    Written by payments/utils/entity_wallets.collection_target and the paybill confirmation.
    """

    class Route(models.TextChoices):
        DIRECT = "DIRECT", _("Straight to the business wallet")
        ESCROW = "ESCROW", _("Held in WaziPOS escrow")
        FALLBACK = "FALLBACK", _("Via WaziPOS (business has no wallet)")
        USER_WALLET = "USER_WALLET", _("Straight to a person's wallet")
        WAZIPOS = "WAZIPOS", _("WaziPOS's own collection account")
        DEMO = "DEMO", _("Demo business: WaziPOS collection account")
        # Collect-all mode (payments/utils/collection.collect_all_on): into the WaziPOS collection
        # account, then paid out to the payee's payout account.
        COLLECT = "COLLECT", _("WaziPOS collection account, paid out to payout accounts")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=64, unique=True)
    route = models.CharField(max_length=12, choices=Route.choices, db_index=True)
    channel = models.CharField(max_length=20, blank=True, default="STK")  # STK / PAYBILL / WALLET
    entity = models.ForeignKey(Entities, related_name="pay_in_routes", on_delete=models.SET_NULL, null=True, blank=True)
    user = models.ForeignKey("authentication.Users", related_name="pay_in_routes", on_delete=models.SET_NULL, null=True, blank=True)
    order_kind = models.CharField(max_length=20, blank=True, default="")
    order_id = models.CharField(max_length=64, blank=True, default="", db_index=True)
    # Origin: the number (or wallet) the buyer paid from. Destination: the account it was paid into.
    payer_phone = EncryptedPhoneField(max_length=20, null=True, blank=True)
    payer_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    origin_account = models.CharField(max_length=64, blank=True, default="")
    account_to = models.CharField(max_length=64)
    # account_to (and the buyer's wallet, when they paid from one) in JambopayAccounts.
    to_account = models.ForeignKey("JambopayAccounts", related_name="pay_ins_to", on_delete=models.SET_NULL, null=True, blank=True)
    from_account = models.ForeignKey("JambopayAccounts", related_name="pay_ins_from", on_delete=models.SET_NULL, null=True, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # Whether the payer actually paid: PENDING when routed; DONE / FAILED once JamboPay reports a
    # final state (intergrations/jambopay/client.transaction_status -> entity_wallets.settle_pay_in).
    # Paybill pay-ins are DONE when captured. Business wallet reports count DONE only.
    status = models.CharField(max_length=8, default="PENDING", db_index=True)
    settled_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Pay-in routes"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.route} {self.amount} -> {self.account_to} ({self.reference})"


class WalletCollections(models.Model):
    """
    A pay-in the payout ledger (and escrow) must leave out: it went straight into the business's
    own collection wallet (the money is already with the business), or it was a demo pay-in that
    terminated in the WaziPOS collection account (core/demo.py). Written by payments/utils/entity_wallets.collection_target.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reference = models.CharField(max_length=64, unique=True)
    entity = models.ForeignKey(Entities, related_name="wallet_collections", on_delete=models.CASCADE)
    account_number = models.CharField(max_length=64)
    # The business wallet it went into (JambopayAccounts).
    account = models.ForeignKey("JambopayAccounts", related_name="wallet_collections", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Wallet Collections"


class EntityWalletPayouts(models.Model):
    """
    Money out of a business's own collection wallet (JambopayAccounts kind BUSINESS). Service: payments/utils/entity_wallets.py.

        maker (optional) consents -> checker (optional) consents -> the administrator generates
        a JamboPay OTP (sent to the wallet's mobile-money number) -> enters it -> PROCESSING ->
        SUCCESS / FAILED.  No PINs: every payout from these wallets is released with an OTP.
    """

    class Status(models.TextChoices):
        PENDING_MAKER = "PENDING_MAKER", _("Waiting for the maker")
        PENDING_CHECKER = "PENDING_CHECKER", _("Waiting for the checkers")
        PENDING_BIZ_ADMIN = "PENDING_BIZ_ADMIN", _("Waiting for the business administrator")
        PENDING_ADMIN = "PENDING_ADMIN", _("Waiting for the owner to release it")
        OTP_SENT = "OTP_SENT", _("OTP sent")
        PROCESSING = "PROCESSING", _("Processing")
        SUCCESS = "SUCCESS", _("Paid")
        FAILED = "FAILED", _("Failed")
        REJECTED = "REJECTED", _("Rejected")
        CANCELLED = "CANCELLED", _("Cancelled")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # The business's collection wallet (JambopayAccounts kind BUSINESS).
    wallet = models.ForeignKey("JambopayAccounts", related_name="wallet_payouts", on_delete=models.CASCADE)
    entity = models.ForeignKey(Entities, related_name="wallet_payouts", on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING_ADMIN)
    destination_type = models.CharField(max_length=20)  # MOBILE / TILL / PAYBILL / BANK / WALLET
    destination_number = models.CharField(max_length=140)
    destination_ref = models.CharField(max_length=140, null=True, blank=True)  # paybill number / bank code
    destination_name = models.CharField(max_length=140, null=True, blank=True)
    payout_account = models.ForeignKey(PayoutAccounts, related_name="wallet_payouts", on_delete=models.SET_NULL, null=True, blank=True)
    narration = models.CharField(max_length=60, null=True, blank=True)
    # White-label SACCOs: the fund the money comes from (SAVINGS, WELFARE...; saccos/payouts.py). Blank elsewhere.
    fund = models.CharField(max_length=20, blank=True, default="")
    requested_by = models.ForeignKey(Users, related_name="wallet_payouts_requested", on_delete=models.SET_NULL, null=True)
    maker_approved_by = models.ForeignKey(Users, related_name="wallet_payouts_made", on_delete=models.SET_NULL, null=True, blank=True)
    maker_approved_at = models.DateTimeField(null=True, blank=True)
    checker_approved_by = models.ForeignKey(Users, related_name="wallet_payouts_checked", on_delete=models.SET_NULL, null=True, blank=True)
    checker_approved_at = models.DateTimeField(null=True, blank=True)
    authorized_by = models.ForeignKey(Users, related_name="wallet_payouts_authorized", on_delete=models.SET_NULL, null=True, blank=True)
    authorized_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.ForeignKey(Users, related_name="wallet_payouts_closed", on_delete=models.SET_NULL, null=True, blank=True)
    # The orderId of the current JamboPay attempt (a new one each time an OTP is generated)
    # and JamboPay's ref for it.
    reference_number = models.CharField(max_length=64, null=True, blank=True, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    otp_sent_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Entity Wallet Payouts"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.entity} {self.amount} ({self.status})"


class EntityWalletPayoutConsents(models.Model):
    """One person's consent to a business wallet payout: a maker, a checker or the business administrator."""

    class Role(models.TextChoices):
        MAKER = "MAKER", _("Maker")
        CHECKER = "CHECKER", _("Checker")
        BUSINESS_ADMIN = "BUSINESS_ADMIN", _("Business administrator")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    payout = models.ForeignKey(EntityWalletPayouts, related_name="consents", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="wallet_payout_consents", on_delete=models.CASCADE)
    role = models.CharField(max_length=16, choices=Role.choices)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created"]
        constraints = [models.UniqueConstraint(fields=["payout", "user", "role"], name="uniq_wallet_payout_consent")]


class EntityWalletPurchases(models.Model):
    """
    An order a business paid straight from its own collection wallet (JamboPay wallet checkout,
    "modeOfPayment": "WALLET_AS_SERVICE"), kept for the business wallet's reports. Written by
    payments/utils/business_wallet_summary.record_purchase when JamboPay accepts the checkout;
    confirmed by refresh_purchase (JamboPay status by the order reference); unauthorised ones
    fail after 30 minutes. The personal-wallet counterpart is UserWalletTransactions kind PURCHASE.
    """

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Pending")
        SUCCESS = "SUCCESS", _("Paid")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # The business's collection wallet (JambopayAccounts kind BUSINESS).
    wallet = models.ForeignKey("JambopayAccounts", related_name="wallet_purchases", on_delete=models.CASCADE)
    entity = models.ForeignKey(Entities, related_name="wallet_purchases", on_delete=models.CASCADE)
    reference_number = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    payee_name = models.CharField(max_length=140, null=True, blank=True)
    account_to = models.CharField(max_length=140, null=True, blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Entity Wallet Purchases"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.entity} {self.amount} ({self.status}) {self.reference_number}"


class JambopayAccounts(models.Model):
    """
    Every JamboPay account WaziPOS knows, in ONE table, told apart only by `kind`
    (user rules, 2026-12-15). Three kinds of wallet, plus WaziPOS's own accounts:

      BUSINESS   an entity's own collection wallet, whatever the entity (business, charity...):
                 opened on the OWNER's JamboPay profile (IPRS-checked ID + an SMS code to the
                 mobile-money number); maker / checker consent, then an OTP releases payouts.
                 Service: payments/utils/entity_wallets.py (charities: charities/services.py).
      VEHICLE    a vehicle's own till: fares go straight in. The entity is the sacco / company;
                 held by the vehicle's administrator (else its owner). transport/utils/collection_accounts.py
      PERSONAL   a person's own wallet (crew members included): ONE active wallet per person.
                 Service: payments/utils/user_wallets.py
      ESCROW     where buyer payments are held until fulfilment (today WAZIPOS_SYSTEM_TILL; there
                 may be several); EscrowEntries is its ledger.
      PLATFORM_* WaziPOS's collection (income), payout, white-label, IPRS and default accounts.

    WaziPOS's own accounts are copied from backend/.env (the source of truth) by
    payments/utils/jambopay_registry.sync_env_accounts; nothing secret (PINs, JamboPay
    credentials) is ever stored here. Payout destinations are NOT here: PayoutAccounts (a
    business's) and UserPayoutAccounts (a person's).
    """

    class Kind(models.TextChoices):
        BUSINESS = "BUSINESS", _("Business wallet")
        VEHICLE = "VEHICLE", _("Vehicle till")
        PERSONAL = "PERSONAL", _("Personal wallet")
        ESCROW = "ESCROW", _("WaziPOS escrow")
        PLATFORM_COLLECTION = "PLATFORM_COLLECTION", _("WaziPOS collection")
        PLATFORM_PAYOUT = "PLATFORM_PAYOUT", _("WaziPOS payout")
        PLATFORM_WHITELABEL = "PLATFORM_WHITELABEL", _("WaziPOS white-label")
        PLATFORM_IPRS = "PLATFORM_IPRS", _("WaziPOS IPRS")
        PLATFORM_DEFAULT = "PLATFORM_DEFAULT", _("WaziPOS default")

    class Status(models.TextChoices):
        AWAITING_CODE = "AWAITING_CODE", _("Waiting for the SMS code")  # business: ID checked, code sent
        PENDING = "PENDING", _("Being opened")
        ACTIVE = "ACTIVE", _("Active")
        FAILED = "FAILED", _("Not opened")       # JamboPay refused; may be tried again
        SUSPENDED = "SUSPENDED", _("Suspended")  # stopped by WaziPOS / the business
        # JamboPay refuses payouts from it for WaziPOS's credentials (opened under an older JamboPay
        # setup): the holder reopens it on a new account (personal wallets).
        REOPEN = "REOPEN", _("Needs reopening")
        DISCONNECTED = "DISCONNECTED", _("Disconnected")  # never used again (e.g. not held by the owner)

    PLATFORM_KINDS = ("ESCROW", "PLATFORM_COLLECTION", "PLATFORM_PAYOUT", "PLATFORM_WHITELABEL", "PLATFORM_IPRS", "PLATFORM_DEFAULT")
    WALLET_KINDS = ("BUSINESS", "VEHICLE", "PERSONAL")
    # Every status but DISCONNECTED: the one row an owner (entity / vehicle / person) may have.
    CURRENT = ("AWAITING_CODE", "PENDING", "ACTIVE", "FAILED", "SUSPENDED", "REOPEN")
    USABLE = ("ACTIVE", "REOPEN")  # money can land in it

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kind = models.CharField(max_length=24, choices=Kind.choices, db_index=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.FAILED, db_index=True)
    # Empty until JamboPay opens it.
    account_number = models.CharField(max_length=64, null=True, blank=True)
    account_name = EncryptedNameField(max_length=256, null=True, blank=True)
    account_name_tokens = models.TextField(blank=True, default="", editable=False)
    currency = models.CharField(max_length=8, default="KES")
    profile_id = models.CharField(max_length=64, null=True, blank=True)
    # The mobile-money number it is opened on (JamboPay SMSes payout OTPs there).
    phone = EncryptedPhoneField(max_length=32, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    # A white-label SACCO's wallet on a number registered to the SACCO itself: it stays in use when the
    # treasurer changes, and the new one takes it over with an SMS code (saccos/wallet_handover.py).
    entity_number = models.BooleanField(default=False)
    # BUSINESS / VEHICLE: the entity (VEHICLE: the sacco / company); WaziPOS's own: the "Default" business.
    entity = models.ForeignKey(Entities, related_name="jambopay_accounts", on_delete=models.CASCADE, null=True, blank=True)
    vehicle = models.ForeignKey("transport.Vehicles", related_name="jambopay_accounts", on_delete=models.CASCADE, null=True, blank=True)
    # Whose JamboPay profile holds it: the person (PERSONAL), the entity's owner (BUSINESS), the
    # vehicle's administrator / owner (VEHICLE), the platform owner (WaziPOS's own).
    holder = models.ForeignKey(Users, related_name="jambopay_accounts", on_delete=models.CASCADE, null=True, blank=True)
    # BUSINESS only: payout gates (any one maker asks / consents; EVERY checker consents) and the
    # SMS code that confirms the mobile-money number while opening (only its hash is kept).
    makers = models.ManyToManyField(Users, related_name="jambopay_accounts_maker", blank=True)
    checkers = models.ManyToManyField(Users, related_name="jambopay_accounts_checker", blank=True)
    phone_code_hash = models.CharField(max_length=256, null=True, blank=True)
    phone_code_expires = models.DateTimeField(null=True, blank=True)
    phone_code_attempts = models.PositiveSmallIntegerField(default=0)
    # PERSONAL: product subscriptions (loans etc.) deducted from the wallet (EntitySubscriptions).
    entity_subscriptions = models.ManyToManyField(EntitySubscriptions, related_name="wallets", blank=True)
    note = models.CharField(max_length=300, null=True, blank=True)
    # WaziPOS's own accounts: the .env key the number comes from.
    env_key = models.CharField(max_length=64, null=True, blank=True, unique=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "JamboPay accounts"
        ordering = ["kind", "-created"]
        constraints = [
            models.UniqueConstraint(fields=["account_number"], condition=models.Q(account_number__isnull=False),
                                    name="uniq_jambopay_account_number"),
            # One current wallet per person / business / vehicle (the rest are DISCONNECTED).
            models.UniqueConstraint(fields=["holder"], condition=models.Q(kind="PERSONAL", status__in=[
                "AWAITING_CODE", "PENDING", "ACTIVE", "FAILED", "SUSPENDED", "REOPEN"]), name="uniq_current_personal_wallet"),
            models.UniqueConstraint(fields=["entity"], condition=models.Q(kind="BUSINESS", status__in=[
                "AWAITING_CODE", "PENDING", "ACTIVE", "FAILED", "SUSPENDED", "REOPEN"]), name="uniq_current_business_wallet"),
            models.UniqueConstraint(fields=["vehicle"], condition=models.Q(kind="VEHICLE", status__in=[
                "AWAITING_CODE", "PENDING", "ACTIVE", "FAILED", "SUSPENDED", "REOPEN"]), name="uniq_current_vehicle_till"),
            # One active account of each WaziPOS kind (escrow may have several).
            models.UniqueConstraint(fields=["kind"], condition=models.Q(status="ACTIVE", kind__in=[
                "PLATFORM_COLLECTION", "PLATFORM_PAYOUT", "PLATFORM_WHITELABEL", "PLATFORM_IPRS", "PLATFORM_DEFAULT"]),
                                    name="uniq_active_platform_account_kind"),
        ]

    def __str__(self):
        return f"{self.get_kind_display()} {self.account_number or self.status}"

    @property
    def is_platform(self):
        return self.kind in self.PLATFORM_KINDS

    @property
    def usable(self):
        return self.status in self.USABLE and bool(self.account_number)

    # ------------------------------------------------ the current wallet of a person / business / vehicle

    @classmethod
    def personal(cls, user):
        """The person's wallet (any status but DISCONNECTED), or None."""
        return cls.objects.filter(kind="PERSONAL", holder=user, status__in=cls.CURRENT).first() if user else None

    @classmethod
    def business(cls, entity):
        """The entity's collection wallet (any status but DISCONNECTED), or None."""
        return cls.objects.filter(kind="BUSINESS", entity=entity, status__in=cls.CURRENT).first() if entity else None

    @classmethod
    def vehicle_till(cls, vehicle):
        """The vehicle's till (any status but DISCONNECTED), or None."""
        return cls.objects.filter(kind="VEHICLE", vehicle=vehicle, status__in=cls.CURRENT).first() if vehicle else None


class PayoutReminders(models.Model):
    """
    An OPTIONAL reminder to pay out of a WaziPOS wallet (a person's PERSONAL wallet or a business's
    BUSINESS collection wallet) to one of its payout accounts (user rule, 2026-12-15). Reminders
    only: every payout is still started by the holder and released with their OTP. One per wallet.

      frequency  DAILY / WEEKLY (weekday, Monday = 0) / MONTHLY (month_day 1-28), or NONE: only
                 when the balance reaches min_balance (sent once, again after it drops below).
      min_balance  remind only when at least this is available (optional with a schedule).
    """

    class Frequency(models.TextChoices):
        NONE = "NONE", _("When the balance reaches the amount")
        DAILY = "DAILY", _("Daily")
        WEEKLY = "WEEKLY", _("Weekly")
        MONTHLY = "MONTHLY", _("Monthly")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    wallet = models.OneToOneField(JambopayAccounts, related_name="payout_reminder", on_delete=models.CASCADE)
    set_by = models.ForeignKey(Users, related_name="payout_reminders_set", on_delete=models.SET_NULL, null=True, blank=True)
    frequency = models.CharField(max_length=10, choices=Frequency.choices, default=Frequency.WEEKLY)
    weekday = models.PositiveSmallIntegerField(default=0)
    month_day = models.PositiveSmallIntegerField(default=1)
    min_balance = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # Where the holder means to pay out to (named in the reminder): a person's or a business's.
    user_payout_account = models.ForeignKey(UserPayoutAccounts, related_name="payout_reminders", on_delete=models.SET_NULL, null=True, blank=True)
    entity_payout_account = models.ForeignKey(PayoutAccounts, related_name="payout_reminders", on_delete=models.SET_NULL, null=True, blank=True)
    email = models.BooleanField(default=True)
    push = models.BooleanField(default=True)
    sms = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    armed = models.BooleanField(default=True)  # NONE: sent once until the balance drops below again
    last_sent_at = models.DateTimeField(null=True, blank=True)
    last_balance = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Payout reminders"

    def __str__(self):
        return f"Payout reminder ({self.frequency}) for {self.wallet_id}"
