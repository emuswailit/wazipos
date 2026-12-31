from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
from django.db import models
from core.models import EntityRelatedModel
from authentication.models import EntityBranches,Users,Entities
from django.utils.text import slugify
from django_advance_thumbnail import AdvanceThumbnailField
from django.core.files import File
from io import BytesIO
from PIL import Image
from django.utils.translation import gettext_lazy as _
from django.core.validators import MinValueValidator, MaxValueValidator


TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)

GENDER_CHOICES = (
    ("Female", "Female"),
    ("Male", "Male"),
    ("Other", "Other"),
)
RELATION_CHOICES = (
    ("CHILD", "CHILD"),
    ("OTHER", "OTHER"),
    ("PARENT", "PARENT"),
    ("SIBLING", "SIBLING"),
    ("SPOUSE", "SPOUSE"),
)
DOCUMENT_TYPE_CHOICES = (
    ("NationalId", "NationalId"),
    ("Passport", "Passport"),
)


 
class SaccoMsisdns(EntityRelatedModel):
    branch = models.ForeignKey(
        EntityBranches,
        related_name="saccoMsisdnBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    msisdn = EncryptedPhoneField(max_length=20)
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, unique=True, editable=False)
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoMsisdnMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoMsisdnChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoMsisdnApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)   
    updated = models.DateTimeField(auto_now=True)

class SaccoAssetTypeOptions(models.TextChoices):
        FINANCIAL = "FINANCIAL", _("FINANCIAL")
        INTANGIBLE = "INTANGIBLE", _("INTANGIBLE")
        PHYSICAL = "PHYSICAL", _("PHYSICAL")
class SaccoAssets(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco's Assets"

    branch = models.ForeignKey(
        EntityBranches,
        related_name="saccoAssetBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    assetTitle = models.CharField(max_length=256)
    assetDescription = models.TextField(null=True,blank=True)
    assetType = models.CharField(
        verbose_name=_("Sacco Asset Type"),
        choices=SaccoAssetTypeOptions.choices,
        max_length=20,
    )
    administrator = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAssetAdministrator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    currentValue = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    depreciationRate = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAssetMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAssetChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAssetApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class SaccoALiabilityTypeOptions(models.TextChoices):
        CURRENT = "CURRENT", _("CURRENT")
        NON_CURRENT = "NON_CURRENT", _("NON_CURRENT")
   
       

class SaccoLiabilities(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco's Liabilities"

    branch = models.ForeignKey(
        EntityBranches,
        related_name="saccoLiabilityBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    assetTitle = models.CharField(max_length=256)
    assetDescription = models.TextField(null=True,blank=True)
    assetType = models.CharField(
        verbose_name=_("Sacco Lability Type"),
        choices=SaccoALiabilityTypeOptions.choices,
        max_length=20,
    )
    administrator = models.ForeignKey(
        "employees.Employees",
        related_name="saccoLiabilityAdministrator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    currentAmount = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )

    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoLiabilityMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoLiabilityChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoLiabilityApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    dateDue=models.DateField(null=True,blank=True)

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class SaccoAccountTypeOptions(models.TextChoices):
        COLLECTION = "COLLECTION", _("COLLECTION")
        PAYOUT = "PAYOUT", _("PAYOUT")

class SaccoAccounts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco's Accounts"

    branch = models.ForeignKey(
        EntityBranches,
        related_name="saccoAccountBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    accountType = models.CharField(
        verbose_name=_("Sacco Account Type"),
        choices=SaccoAccountTypeOptions.choices,
        max_length=20,
    )
    accountDescription = models.CharField(
    null=True,blank=True,
        max_length=256,
    )
    administrator = models.ForeignKey(
        "employees.Employees",
        related_name="employeeAccountAdministrator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    currentBalance = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    minimumBalance = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    currency = models.CharField(max_length=10)
    accountNumber = models.CharField(max_length=10)
    accountName = models.CharField(max_length=256)
    accountPhone = models.CharField(max_length=56)
    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    signatories=models.ManyToManyField("employees.Employees")

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAccountMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAccountChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoAccountApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Tellers(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Tellers"
    branch = models.ForeignKey(
        EntityBranches,
        related_name="tellerBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    employee = models.ForeignKey(
        "employees.Employees",
        related_name="tellerEmployee",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    floatLimit = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Cashiers(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Tellers"
    branch = models.ForeignKey(
        EntityBranches,
        related_name="cashierBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    employee = models.ForeignKey(
        "employees.Employees",
        related_name="cashierEmployee",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    floatLimit = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    owner = models.ForeignKey(
        Users,
        related_name="teller_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

def member_photo_upload_to(instance, filename):
    title = instance.id
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename

def member_signature_upload_to(instance, filename):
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

class MemberPhotos(EntityRelatedModel):
    """Member Photos"""

    member = models.ForeignKey(
        "Members", related_name="member_images", on_delete=models.CASCADE
    )
    photo = models.ImageField(upload_to=member_photo_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/members/photos",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Member Photos"

class MemberSignatures(EntityRelatedModel):
    """Member Signatures"""

    member = models.ForeignKey(
        "Members", related_name="member_signatures", on_delete=models.CASCADE
    )
    signature = models.ImageField(upload_to=member_signature_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/members/signatures",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Member Photos"

class Members(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Members"
        constraints = [
            models.UniqueConstraint(
                fields=["entity", "membershipNumber"],
                condition=models.Q(membershipNumber__isnull=False),
                name="uniq_member_number_per_sacco",
            )
        ]

    class Gender(models.TextChoices):
        MALE = "M", _("Male")
        FEMALE = "F", _("Female")

    class Source(models.TextChoices):
        # IMPORTED: taken from the SACCO's own register, maybe before the person has a WaziPOS
        # account (user is empty until they sign up and are matched by phone or ID number).
        # APPLICATION: joined through the membership form in the app (saccos/membership.py).
        IMPORTED = "IMPORTED", _("Imported from the register")
        APPLICATION = "APPLICATION", _("Membership application")

    branch = models.ForeignKey(
        EntityBranches,
        related_name="memberBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    isBBFMember = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    photos = models.ManyToManyField(MemberPhotos, related_name="photos", blank=True)
    signatures = models.ManyToManyField(MemberSignatures, related_name="signatures", blank=True)
    user = models.ForeignKey(
        Users,
        related_name="memberUser",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    internalCreditScore = models.IntegerField(
                      validators=[MinValueValidator(250),
                                  MaxValueValidator(900)],default=250)
    externalCreditScore = models.IntegerField(
                      validators=[MinValueValidator(250),
                                  MaxValueValidator(900)],default=250)
    occupation = models.CharField(max_length=120,null=True,blank=True)
    # Given when a membership application is approved (saccos/membership.py), or taken from
    # the SACCO's register (e.g. NIF0012025). Unique within the SACCO.
    membershipNumber = models.CharField(max_length=30, null=True, blank=True)

    # From the SACCO's register of members. A member may have no WaziPOS account yet, so the
    # name and phone live here as well as on the user (encrypted, authentication/pii.py).
    full_name = EncryptedNameField(max_length=200, null=True, blank=True)
    full_name_tokens = models.TextField(blank=True, default="", editable=False)
    gender = models.CharField(max_length=1, choices=Gender.choices, null=True, blank=True)
    phone = EncryptedPhoneField(max_length=30, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    # National ID or passport number, to match the member to an account (as Users.identifier_number).
    id_number = models.CharField(max_length=50, null=True, blank=True, db_index=True)
    # Where the member lives: free text, as on the register (KIAMBU, NAIROBI, BAHRAIN...).
    location = models.CharField(max_length=120, null=True, blank=True)
    # The one-time registration fee ("ENTRY"), when it was paid, and its M-Pesa / bank reference.
    registration_fee = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    registered_at = models.DateTimeField(null=True, blank=True)
    registration_reference = models.CharField(max_length=60, null=True, blank=True)
    source = models.CharField(max_length=12, choices=Source.choices, default=Source.APPLICATION)

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    def save(self, *args, **kwargs):
        if self.occupation:
            self.occupation = self.occupation.upper()
        if self.location:
            self.location = self.location.strip().upper()
        super(Members, self).save(*args, **kwargs)

    def display_name(self):
        """The member's name: from their account if they have one, else from the register."""
        if self.user_id:
            name = f"{self.user.first_name or ''} {self.user.last_name or ''}".strip()
            if name:
                return name
        return self.full_name or self.membershipNumber or "Member"

    def __str__(self):
        phone = (self.user.phone if self.user_id else None) or self.phone or ""
        return f"{self.display_name()} - {phone}".rstrip(" -")

class NextOfKins(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Members"

    member = models.ForeignKey(
        Members,
        related_name="nextOfKinMember",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    email = EncryptedEmailField(max_length=100)
    email_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    relation = models.CharField(max_length=100, choices=RELATION_CHOICES)
    firstName = EncryptedNameField(max_length=256)
    firstName_tokens = models.TextField(blank=True, default="", editable=False)
    lastName = EncryptedNameField(max_length=256)
    lastName_tokens = models.TextField(blank=True, default="", editable=False)
    phone = EncryptedPhoneField(max_length=256)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    identifierType = models.CharField(
        max_length=50, choices=DOCUMENT_TYPE_CHOICES, default="false"
    )
    identifierNumber = models.CharField(max_length=50,null=True, blank=True)
    gender = models.CharField(max_length=100, choices=GENDER_CHOICES)

    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="nextOfKinMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="nextOfKinChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="nextOfKinApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Referees(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Members"

    member = models.ForeignKey(
        Members,
        related_name="refereeMember",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    email = EncryptedEmailField(max_length=100)
    email_hash = models.CharField(max_length=64, null=True, blank=True, unique=True, editable=False)
    firstName = EncryptedNameField(max_length=256)
    firstName_tokens = models.TextField(blank=True, default="", editable=False)
    lastName = EncryptedNameField(max_length=256)
    lastName_tokens = models.TextField(blank=True, default="", editable=False)
    phone = EncryptedPhoneField(max_length=256)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    identifierType = models.CharField(
        max_length=50, choices=DOCUMENT_TYPE_CHOICES, default="false"
    )
    identifierNumber = models.CharField(max_length=50,null=True, blank=True)
    gender = models.CharField(max_length=100, choices=GENDER_CHOICES)

    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="refereeMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="refereeChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="refereeApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Recruiters(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Members"

    member = models.ForeignKey(
        Members,
        related_name="recruiterMember",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    recruiter = models.ForeignKey(
        "employees.Employees",
        related_name="recruitingEmployee",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="recruiterMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="recruiterChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="recruiterApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class MemberAccountNatureOptions(models.TextChoices):
        INDIVIDUAL = "INDIVIDUAL", _("INDIVIDUAL")
        GROUP = "GROUP", _("GROUP")

class MemberAccountTypeOptions(models.TextChoices):
        FIXED = "FIXED DEPOSIT", _("FIXED DEPOSIT")
        SAVINGS = "SAVINGS ACCOUNT", _("SAVINGS ACCOUNT")
        SHARES = "SHARES DEPOSITS", _("SHARES DEPOSITS")
        TERM = "TERM DEPOSITS", _("TERM DEPOSITS")


def member_account_document_upload_to(instance, filename):
    title = instance.id
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename

class MemberAccountDocuments(EntityRelatedModel):
    """Member account"""

    memberAccount = models.ForeignKey(
        "MemberAccounts", related_name="memberAccountDocumentsAccount", on_delete=models.CASCADE
    )
    photo = models.ImageField(upload_to=member_account_document_upload_to)
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/members/accounts/documents",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)

    class Meta:
        verbose_name_plural = "Member Account Documents"

class MemberAccounts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Member's Accounts"

    branch = models.ForeignKey(
        EntityBranches,
        related_name="memberAccountBranch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    accountNature = models.CharField(
        verbose_name=_("Account Nature"),
        choices=MemberAccountNatureOptions.choices,
        max_length=20,
    )
    accountType = models.CharField(
        verbose_name=_("Account Type"),
        choices=MemberAccountTypeOptions.choices,
        max_length=20,
    )
    accountAdministrator = models.ForeignKey(
        Members,
        related_name="memberAccountAdminisrator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    memberAccountDocuments = models.ManyToManyField(MemberAccountDocuments, related_name="memberAccountDocuments", blank=True)
    currentBalance = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    minimumBalance = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    currency = models.CharField(max_length=10)
    accountNumber = models.CharField(max_length=10)
    accountName = models.CharField(max_length=256)
    accountPhone = models.CharField(max_length=56)
    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    signatories=models.ManyToManyField(Members)

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class MemberAccountTransactionTypeOptions(models.TextChoices):
        DEPOSIT = "DEPOSIT", _("DEPOSIT")
        WITHDRAWAL = "WITHDRAWAL", _("WITHDRAWAL")
        
class MemberAccountTransactionStatusOptions(models.TextChoices):
        FAILED = "FAILED", _("FAILED")
        INITIATED = "INITIATED", _("DEPOSIT")
        PENDING = "PENDING", _("PENDING")
        SUCCESS = "SUCCESS", _("SUCCESS")

class DestinationAccountTypeOptions(models.TextChoices):
        AIRTEL = "AIRTEL", _("AIRTEL")
        MPESA = "MPESA", _("MPESA")
        MEMBER = "MEMBER", _("MEMBER")
        PAYBILL = "PAYBILL", _("PAYBILL")
        SACCO = "SACCO", _("SACCO")
        TILL = "TILL", _("TILL")
class OriginAccountTypeOptions(models.TextChoices):
        ACCOUNT = "ACCOUNT", _("ACCOUNT")
        FOSA = "FOSA", _("FOSA")
        MOBILE = "MOBILE", _("MOBILE")

class MemberAccountTransactions(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Member's Account Transactions"

    branch = models.ForeignKey(
        EntityBranches,
        related_name="memberTransactionBranch",
        on_delete=models.CASCADE,
    )
    MemberAccount = models.ForeignKey(
        MemberAccounts,
        related_name="memberBranch",
        on_delete=models.CASCADE,
        
    )
    memberAccountTo = models.ForeignKey(
        MemberAccounts,
        related_name="transactionMemberAccountTo",
        on_delete=models.CASCADE,
        null=True,
        blank=True
        
    )
    saccoAccountTo = models.ForeignKey(
        SaccoAccounts,
        related_name="transactionSaccoAccountTo",
        on_delete=models.CASCADE,
        null=True,
        blank=True
        
    )
    transactionAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    externalAccountToNumber = models.CharField(max_length=50,null=True, blank=True)
    externalAccountToRef = models.CharField(max_length=50,null=True, blank=True)
    externalBankCode = models.CharField(max_length=50,null=True, blank=True)

    transactionType = models.CharField(
        verbose_name=_("Account Nature"),
        choices=MemberAccountTransactionTypeOptions.choices,
        max_length=50,
    )
    transactionStatus = models.CharField(
        verbose_name=_("Transaction Status"),
        choices=MemberAccountTransactionStatusOptions.choices,
        max_length=50,
        default="INITIATED"
    )
    destinationAccountType = models.CharField(
        verbose_name=_("Destination Account Type"),
        choices=DestinationAccountTypeOptions.choices,
        max_length=50,
    )
    originAccountType = models.CharField(
        verbose_name=_("Origin Account Type"),
        choices=OriginAccountTypeOptions.choices,
        max_length=50,
    )

    referenceNumber = models.CharField(max_length=50,null=True, blank=True)
    narrative = models.CharField(max_length=256,null=True, blank=True)

    madeBy = models.ForeignKey(
        Users,
        related_name="memberAccountTransactionMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountTransactionChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountTransactionApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class MemberAccountNominees(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Member's Accounts Nominees"

    memberAccount = models.ForeignKey(
        MemberAccounts,
        related_name="nomineedAccount",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )


    firstName = EncryptedNameField(max_length=256)
    firstName_tokens = models.TextField(blank=True, default="", editable=False)
    lastName = EncryptedNameField(max_length=256)
    lastName_tokens = models.TextField(blank=True, default="", editable=False)
    phone = EncryptedPhoneField(max_length=256)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
  
    identifierType = models.CharField(
        max_length=50, choices=DOCUMENT_TYPE_CHOICES, default="false"
    )
    identifierNumber = models.CharField(max_length=50,null=True, blank=True)
    gender = models.CharField(max_length=100, choices=GENDER_CHOICES)
    relation = models.CharField(max_length=100, choices=RELATION_CHOICES)

    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountNomineeMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountNomineeChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountNomineeApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class MemberAccountATMCards(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Member's Accounts ATM Cards"

    memberAccount = models.ForeignKey(
        MemberAccounts,
        related_name="ATMCardAccount",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    cardNumber = models.CharField(max_length=256)
    expiryDate = models.DateField()
    issueDate = models.DateField()
    collectionDate = models.DateField()
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountATMCardsMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountATMCardsChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="memberAccountATMCardsApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Guarantors(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Loan Application Guarantors"
    member = models.ForeignKey(
        Members,
        related_name="guarantorMember",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    loan = models.ForeignKey(
        "saccos.LoanApplications",
        related_name="GuarantoLoan",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )

    guaranteedAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="guarantorMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="guarantorChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="guarantorApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class SaccoProducts(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Products"
    interestRate = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    maximumPeriodIMonths=models.IntegerField()
    title = models.CharField(max_length=256)
    description = models.CharField(max_length=256)
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoProductMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoProductChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="saccoProductApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    checked = models.DateTimeField(null=True,blank=True)
    approved= models.DateTimeField(null=True,blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(SaccoProducts, self).save(*args, **kwargs)

class Collaterals(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Loan Collaterals"
    member = models.ForeignKey(
        Members,
        related_name="loanAplicationMember",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    loanApplication = models.ForeignKey(
        "saccos.LoanApplications",
        related_name="loanAplicationCollateral",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256)
    description = models.TextField()
    currentValue = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="collateralMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="collateralChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="collateralApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(Collaterals, self).save(*args, **kwargs)

class LoanApplicationStatusOptions(models.TextChoices):
        APPROVED = "APPROVED", _("APPROVED")
        CANCELLED = "CANCELLED", _("CANCELLED")
        PROCESSING = "PROCESSING", _("PROCESSING")
        REJECTED = "REJECTED", _("REJECTED")

class LoanApplications(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Loan Applications"
    branch = models.ForeignKey(
        EntityBranches,
        related_name="loanApplicationBranch",
        on_delete=models.CASCADE,
    
    )
    memberAccount = models.ForeignKey(
        MemberAccounts,
        related_name="loanApplicationAccount",
        on_delete=models.CASCADE,
    
    )
    status = models.CharField(
        verbose_name=_("Loan Application Status"),
        choices=LoanApplicationStatusOptions.choices,
        max_length=20,
        default="PROCESSING"
    )
    product = models.ForeignKey(
        SaccoProducts,
        related_name="loanProduct",
        on_delete=models.CASCADE,
    )
    loanReason = models.CharField(max_length=256)
    
    outstandingLoansCount=models.IntegerField()
    outstandingLoansValue = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    amountApplied = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    totalDeposits = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    grossSalary = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    totalSalaryDeductions = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    netSalary = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    guarantors = models.ManyToManyField(Guarantors)
    collaterals = models.ManyToManyField(Collaterals)
    rejectionReason = models.CharField(max_length=256)
    cancellatonReason = models.CharField(max_length=256)
    registeredBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanApplicationMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    appraisedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanApplicationAppraiser",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanApplicationApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class SaccoCharges(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Sacco Charges" 
    saccoProduct = models.ForeignKey(
        SaccoProducts,
        related_name="saccoChargeProduct",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256)
    description = models.TextField(max_length=256)
    rate = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )  
    amount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )      
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanChargeMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanChargeChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanChargeApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Loans(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Loan Applications"
    branch = models.ForeignKey(
        EntityBranches,
        related_name="loanBranch",
        on_delete=models.CASCADE,
    
    )
    loanApplication = models.ForeignKey(
        LoanApplications,
        related_name="loanAplicationForLoan",
        on_delete=models.CASCADE,
    )
    creditAccount = models.ForeignKey(
        MemberAccounts,
        related_name="loanPayoutAccount",
        on_delete=models.CASCADE,
    
    )
    loanOfficer = models.ForeignKey(
        "employees.Employees",
        related_name="loanLoanOfficer",
        on_delete=models.CASCADE,
    
    )
    amountApplied = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    amountApproved = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    amountDisbursed = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    currentInterest = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    netPayable = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    totalCharges = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    startDate = models.DateField(auto_now_add=True)
    loanTerm = models.IntegerField()
    saccoCharges = models.ManyToManyField(SaccoCharges)
    isActive = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class LoanDefferments(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Loan Defferments" 
    loan = models.ForeignKey(
        Loans,
        related_name="loanToDeffer",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    deferFrom = models.DateField()  
    deferTo = models.DateField()  
    deffermentReason = models.CharField(max_length=256)     
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanDeffermentMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanDeffermentChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanDeffermentApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class LoanInterestCapitalizations(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Loan Interest Capitalization" 
    loan = models.ForeignKey(
        Loans,
        related_name="loanToCapitalizeInterest",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    initialPrincipalBalance = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    ) 
    interestAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    ) 
    finalPrincipalAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )     
    finalInterestRate = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    saccoCharges = models.ManyToManyField(SaccoCharges)  
    amountDisbursed = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )   
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="interestCapitalizationMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="interestCapitalizationChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="interestCapitalizationApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class LoanRepaymentTypeOptions(models.TextChoices):
    EARLY = "EARLY", _("EARLY")
    LATE = "LATE", _("LATE")
    PARTIAL = "PARTIAL", _("PARTIAL")
    TIMELY = "TIMELY", _("TIMELY")

class LoanRepaymentScheduleOptions(models.TextChoices):
    BALLOON = "BALLOON", _("BALLOON")
    SCHEDULED = "SCHEDULED", _("SCHEDULED")

class LoanRepayments(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Loan Repayments" 
    loan = models.ForeignKey(
        Loans,
        related_name="loanToRepay",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="loanRepaymentTransaction",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    repaymentType = models.CharField(
        verbose_name=_("Loan Repayment Type"),
        choices=LoanRepaymentTypeOptions.choices,
        max_length=20,
    )
    repaymentchedule = models.CharField(
        verbose_name=_("Loan Repayment Schedule"),
        choices=LoanRepaymentScheduleOptions.choices,
        max_length=20,
    )
    repaymentAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        Users,
        related_name="loanRepaymentMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanRepaymentChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="loanRepaymentApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Dividends(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Dividends" 
    narrative = models.CharField(max_length=256)

    rate = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    periodFrom=models.DateField()
    periodTo=models.DateField()
    totalApplyingShares= models.IntegerField()
    totalPayableDividend = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
        )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class DividendPayouts(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Dividends Payouts" 
    dividend = models.ForeignKey(
        Dividends,
        related_name="payoutDividend",
        on_delete=models.CASCADE,
       
    )
    payoutAccount = models.ForeignKey(
        MemberAccounts,
        related_name="dividendPayoutAccount",
        on_delete=models.CASCADE,
    
    )
    dividendAmount = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    deductableAccruedInterest = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    netPayableDividend = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendPayoutMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendPayoutChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="dividendPayoutApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class AdvancesAgainstDepositInterests(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Advances Against Interest On Deposits" 
    memberAccount = models.ForeignKey(
        MemberAccounts,
        related_name="depositMemberAccount",
        on_delete=models.CASCADE,
       
    )

    interestRate = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    advancibleAmount = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    interestOnAdvance = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    netAdvanceAmount = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="advanceAgainstDepositInterestPayoutMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advanceAgainstDepositInterestPayoutChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advanceAgainstDepositInterestPayoutApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class AdvancesAgainstDepositInterestPayouts(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Advances Against Interest On Deposits" 
    advancesAgainstDepositInterests = models.ForeignKey(
        AdvancesAgainstDepositInterests,
        related_name="depositMemberAccount",
        on_delete=models.CASCADE,
       
    )
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="dividendPayoutTransction",
        on_delete=models.CASCADE,
       
    )

    amount = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestPayoutMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestPayoutChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestPayoutApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class AdvancesAgainstDepositInterestChargesCollections(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Advances Against Interest On Deposits Charges" 
    advancesAgainstDepositInterests = models.ForeignKey(
        AdvancesAgainstDepositInterests,
        related_name="advancesAgainstDepositInterestsCollection",
        on_delete=models.CASCADE,
       
    )
    amount = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="collectionTransaction",
        on_delete=models.CASCADE,
       
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestCollectionMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestCollectionChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="advancesInterestCollectionApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class FixedDeposits(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Fixed Deposits" 
    
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="fixedDepositTransaction",
        on_delete=models.CASCADE,
    
    )

    interestRate = models.DecimalField(
    max_digits=5, decimal_places=2, null=True, blank=True
    )
    fixedDepositAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    guaranteedLoans=models.ManyToManyField(Guarantors)
    depositDate = models.DateField()
    maturityDate = models.DateField()
    isCancelled = models.CharField(
    max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    isRolledOver = models.CharField(
    max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    rollOverDate = models.DateField()
    cancellationDate = models.DateField(null=True,blank=True)
    madeBy = models.ForeignKey(
        Members,
        related_name="fixedDepositMaker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="fixedDepositChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="fixedDepositApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class BankersChequesDeposits(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Fixed Deposits" 
    
    teller = models.ForeignKey(
        Tellers,
        related_name="bankersChequeDepositTeller",
        on_delete=models.CASCADE,
    
    )
    chequeNumber = models.CharField(max_length=50,null=True, blank=True)
 
    chequeAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    drawerDetails = models.CharField(max_length=50,null=True, blank=True)
    drawerBank = models.ForeignKey(
        Entities,
        related_name="bankersChequeDrawerBank",
        on_delete=models.CASCADE,
    
    )
    payeeDetails = models.CharField(max_length=50,null=True, blank=True)
    payeeAccount = models.ForeignKey(
        MemberAccounts,
        related_name="bankersChequeDepositPayeeAccount",
        on_delete=models.CASCADE,
    
    )
    depositDate = models.DateField()
    maturityDate = models.DateField()
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeDepositedBy",
        on_delete=models.CASCADE,
    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeDepositChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeDepositApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class BankersChequePayouts(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Banker's Cheques Payments" 
    
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="bankersChequePaymentTransaction",
        on_delete=models.CASCADE,
    
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequePayoutMaker",
        on_delete=models.CASCADE,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequePayoutChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequePayoutApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class BankersChequeChargesCollection(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Banker's Cheques Payments" 
    
    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="bankersChequeChargesCollectionTransaction",
        on_delete=models.CASCADE,
    
    )

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeChargesCollectionMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeChargesCollectionChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="bankersChequeChargesCollectionApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class CashierFloats(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Cashier Floats" 
    
    floatAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierFloatMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierFloatChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="cashierFloatApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class TellerFloats(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Cashier Floats"
    cashierFloat = models.ForeignKey(
        CashierFloats,
        related_name="tellerFloatCashierFloat",
        on_delete=models.CASCADE,
    ) 
    
    floatAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    requisitionDate = models.DateField()
    approvalDate = models.DateField()
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class TellerFloatTransfers(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Cashier Floats"
    tellerFloatTransferFrom = models.ForeignKey(
        Tellers,
        related_name="tellerFloatTransfersFrom",
        on_delete=models.CASCADE,
    ) 
    tellerFloatTransferTo = models.ForeignKey(
        Tellers,
        related_name="tellerFloatTransfersTo",
        on_delete=models.CASCADE,
    ) 
    
    floatTransferAmount = models.DecimalField(
    max_digits=14, decimal_places=2, null=True, blank=True
    )
    requisitionDate = models.DateField()
    approvalDate = models.DateField()
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatTransferMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatTransferChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="tellerFloatTransferApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class CounterCashWithdrawals(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Counter Cash Withdrawals"

    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="counterCashWithdrawalTransaction",
        on_delete=models.CASCADE,
    ) 
    teller = models.ForeignKey(
        Tellers,
        related_name="counterCashWithdrawalTeller",
        on_delete=models.CASCADE,
    ) 
    requiresApproval = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class CounterCashWithdrawalChargesCollections(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Counter Cash Withdrawals Charges Collections"

    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="counterCashWithdrawalChargesCollection",
        on_delete=models.CASCADE,
    ) 

    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalChargesCollectionsMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalChargesCollectionsChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashWithdrawalChargesCollectionsApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class CounterCashDeposits(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Counter Cash Withdrawals"

    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="counterCashDepositTransaction",
        on_delete=models.CASCADE,
    ) 
    teller = models.ForeignKey(
        Tellers,
        related_name="counterCashDepositTeller",
        on_delete=models.CASCADE,
    ) 
    requiresApproval = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    madeBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashDepositMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashDepositChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="counterCashDepositApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class TransactionChannelOptions(models.TextChoices):
        AGENCY = "AGENCY", _("AGENCY")
        BANK = "BANK", _("BANK")
        MOBILE = "MOBILE", _("MOBILE")

class RemoteCashDeposits(EntityRelatedModel):  
    class Meta:
        verbose_name_plural = "Counter Cash Withdrawals"

    transaction = models.ForeignKey(
        MemberAccountTransactions,
        related_name="RemoteDepositTransaction",
        on_delete=models.CASCADE,
    ) 
    transactionChannel = models.CharField(
        verbose_name=_("Remote Deposit Channel"),
        choices=TransactionChannelOptions.choices,
        max_length=50,
    )
    requiresApproval = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    madeBy = models.ForeignKey(
        Members,
        related_name="remteDepositMaker",
        on_delete=models.CASCADE,
           null=True,
        blank=True,

    )
    checkedBy = models.ForeignKey(
        "employees.Employees",
        related_name="remteDepositChecker",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    approvedBy = models.ForeignKey(
        "employees.Employees",
        related_name="remteDepositApprover",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)



# =============================================================================
# Member contributions (2026-11-30): what members pay their sacco from their
# WaziPOS wallet, straight to the sacco's payout account (WaziPOS never holds it).
# Service: saccos/community.py · endpoint POST /api/v1/saccos/community.
#
#   SaccoProfiles        listing in "Find a sacco", about, registration number
#   SaccoOfficers        people who run the contribution side (chair, treasurer,
#                        secretary, officer) besides the owner / super admin
#   SaccoJoinRequests    a WaziPOS user asks to become a member
#   ContributionPlans    shares, savings, welfare, subscription, loan repayment...:
#                        daily / weekly / fortnightly / monthly (or flexible, no
#                        schedule); optional rotation (merry-go-round) by join order
#   PlanEnrollments      members in a plan (mandatory plans: every active member)
#   PlanCycles           one period of a scheduled plan (rotation recipient, payout record)
#   SaccoContributions   a member's payment: SCHEDULED (a cycle's due) or IMPROMPTU
# One user can be a member (saccos.Members) of many saccos.
# =============================================================================

import uuid as _uuid
from decimal import Decimal

from encrypted_model_fields.fields import EncryptedTextField

from network.storage import private_storage


class ContributionFrequency(models.TextChoices):
    DAILY = "DAILY", _("Daily")
    WEEKLY = "WEEKLY", _("Weekly")
    FORTNIGHTLY = "FORTNIGHTLY", _("Fortnightly")
    MONTHLY = "MONTHLY", _("Monthly")
    QUARTERLY = "QUARTERLY", _("Every three months")
    HALF_YEARLY = "HALF_YEARLY", _("Every six months")
    YEARLY = "YEARLY", _("Yearly")
    FLEXIBLE = "FLEXIBLE", _("Flexible (any time, any amount)")


class ContributionKind(models.TextChoices):
    """
    The narrative of every member payment to a sacco (and the type of a plan). Fixed:
    REGISTRATION, SAVINGS, SHARES, WELFARE, LOAN REPAYMENT, OTHER.
    """

    REGISTRATION = "REGISTRATION", _("Registration")
    SAVINGS = "SAVINGS", _("Savings")  # BOSA deposits, e.g. NIF SACCO's monthly savings
    SHARES = "SHARES", _("Shares")
    WELFARE = "WELFARE", _("Welfare")
    LOAN_REPAYMENT = "LOAN_REPAYMENT", _("Loan repayment")
    OTHER = "OTHER", _("Other")


# Plan types from before the narratives were fixed (2026-11-30).
LEGACY_KIND = {"SUBSCRIPTION": "REGISTRATION"}  # SAVINGS is a narrative again (2026-12-21)


def narrative_of(kind):
    """A plan kind as one of the narratives."""
    k = str(kind or "").upper()
    k = LEGACY_KIND.get(k, k)
    return k if k in ContributionKind.values else ContributionKind.OTHER


class SaccoProfiles(models.Model):
    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.OneToOneField(Entities, related_name="sacco_profile", on_delete=models.CASCADE)
    about = models.CharField(max_length=500, null=True, blank=True)
    registration_number = models.CharField(max_length=60, null=True, blank=True)
    # Shown in Community -> Find a sacco, where people ask to join.
    is_listed = models.BooleanField(default=True)
    accepts_join_requests = models.BooleanField(default=True)
    # Sign-up from the SACCO's own website (saccos/signup.py): people who create a WaziPOS
    # account there become members at once. signup_sites: its hostnames, comma-separated
    # (e.g. "nifsacco.co.ke, www.nifsacco.co.ke"); the site may instead send sacco=<code or id>.
    auto_join_on_signup = models.BooleanField(default=False)
    signup_sites = models.CharField(max_length=500, blank=True, default="")

    class SaccoType(models.TextChoices):
        # BOSA: back office only (deposits, share capital, loans against deposits, dividends).
        # FOSA: also front office (withdrawable savings accounts, ATM cards, tellers, cash).
        BOSA = "BOSA", _("BOSA")
        FOSA = "FOSA", _("FOSA")

    sacco_type = models.CharField(max_length=4, choices=SaccoType.choices, default=SaccoType.BOSA)
    # Membership applications (saccos/membership.py): one-time fee and how many officials approve.
    registration_fee = models.DecimalField(max_digits=12, decimal_places=2, default=1000)
    approvals_required = models.PositiveSmallIntegerField(default=1)
    membership_number_prefix = models.CharField(max_length=12, null=True, blank=True)
    # What the sacco does: any of SAVINGS, MATATU, BODABODA (saccos/activities.py). Picked when the
    # sacco is created; empty = made before this and nobody has picked yet (every menu stays open).
    activities = models.JSONField(null=True, blank=True)
    # Where members pay outside the app (shown on the register and in the app): the SACCO's
    # bank account, and its M-Pesa paybill with the account number to quote.
    bank_name = models.CharField(max_length=80, null=True, blank=True)
    bank_account_number = models.CharField(max_length=40, null=True, blank=True)
    paybill_number = models.CharField(max_length=20, null=True, blank=True)
    paybill_account = models.CharField(max_length=40, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Profiles"

    def __str__(self):
        return self.sacco.title


class SaccoBrands(models.Model):
    """
    A SACCO's own website / app on the WaziPOS API (saccos/whitelabel.py), e.g. nifsacco.co.ke.
    Active: its site may use the API, messages carry its name and colours, and phone payments go
    into its own collection wallet. Turned on by WaziPOS staff (manage.py whitelabel_sacco).
    Its addresses are SaccoProfiles.signup_sites.
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.OneToOneField(Entities, related_name="sacco_brand", on_delete=models.CASCADE)
    is_active = models.BooleanField(default=False)
    app_name = models.CharField(max_length=40)  # "NIF SACCO": in SMS, email subjects and the site
    tagline = models.CharField(max_length=120, blank=True, default="")
    logo_url = models.CharField(max_length=500, blank=True, default="")
    primary_color = models.CharField(max_length=7, default="#2a6ff3")  # must be readable under white text
    secondary_color = models.CharField(max_length=7, default="#22b8f0")
    site_url = models.CharField(max_length=200, blank=True, default="")
    # Not used: JamboPay applies its own charges, set when the wallet is created (saccos/bills.py).
    fee_bands = models.JSONField(null=True, blank=True)
    support_email = models.CharField(max_length=254, blank=True, default="")
    support_phone = models.CharField(max_length=20, blank=True, default="")
    terms_url = models.CharField(max_length=500, blank=True, default="")
    privacy_url = models.CharField(max_length=500, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Brands"

    def __str__(self):
        return f"{self.app_name} ({self.sacco.title})"


class SaccoOfficerQuerySet(models.QuerySet):
    def current(self, on=None):
        """Officials in office on a day (default today): active, and either a tenure covering
        that day or, for officials from before tenures existed, no tenure at all."""
        from django.utils import timezone

        on = on or timezone.localdate()
        in_term = models.Q(tenures__term_from__lte=on) & (models.Q(tenures__term_to__isnull=True) | models.Q(tenures__term_to__gte=on))
        return self.filter(is_active=True).filter(in_term | models.Q(tenures__isnull=True)).distinct()


class SaccoOfficers(models.Model):
    """A person in the SACCO's leadership. Their terms in office are SaccoOfficerTenures;
    role mirrors the role of their latest term (for display)."""

    objects = SaccoOfficerQuerySet.as_manager()

    class Role(models.TextChoices):
        # What each role may do in the console: saccos/roles.py.
        PATRON = "PATRON", _("Patron")
        # Runs the SACCO's officials: appoints people to roles and removes them.
        ADMIN = "ADMIN", _("Administrator")
        CHAIR = "CHAIR", _("Chairperson")
        VICE_CHAIR = "VICE_CHAIR", _("Vice chairperson")
        SECRETARY = "SECRETARY", _("Secretary")
        ASSISTANT_SECRETARY = "ASSISTANT_SECRETARY", _("Assistant secretary")
        TREASURER = "TREASURER", _("Treasurer")
        ASSISTANT_TREASURER = "ASSISTANT_TREASURER", _("Assistant treasurer")
        ORGANISING_SECRETARY = "ORGANISING_SECRETARY", _("Organising secretary")
        OFFICER = "OFFICER", _("Committee member")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_officers", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="sacco_offices", on_delete=models.CASCADE)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.OFFICER)
    is_active = models.BooleanField(default=True)
    appointed_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Officers"
        constraints = [models.UniqueConstraint(fields=["sacco", "user"], name="uniq_sacco_officer")]

    def current_tenure(self, on=None):
        from django.utils import timezone

        on = on or timezone.localdate()
        return self.tenures.filter(term_from__lte=on).filter(models.Q(term_to__isnull=True) | models.Q(term_to__gte=on)).order_by("-term_from").first()


class SaccoOfficerTenures(models.Model):
    """One term in office: a role held from term_from to term_to (empty: until further notice).
    A role change ends one term and starts the next; terms of a person never overlap, and the
    single-seat roles (all but patron and committee member) have one holder at a time."""

    SINGLE_SEAT = ("CHAIR", "VICE_CHAIR", "SECRETARY", "ASSISTANT_SECRETARY", "TREASURER", "ASSISTANT_TREASURER", "ORGANISING_SECRETARY")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    officer = models.ForeignKey(SaccoOfficers, related_name="tenures", on_delete=models.CASCADE)
    role = models.CharField(max_length=20, choices=SaccoOfficers.Role.choices)
    term_from = models.DateField()
    term_to = models.DateField(null=True, blank=True)
    # How the term began and ended: e.g. "Elected at the AGM of 20 Jul 2025", "Resigned".
    note = models.CharField(max_length=200, null=True, blank=True)
    end_reason = models.CharField(max_length=200, null=True, blank=True)
    appointed_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    ended_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Officer Tenures"
        ordering = ["-term_from"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(term_to__isnull=True) | models.Q(term_to__gte=models.F("term_from")), name="tenure_ends_after_start",
            )
        ]

    def __str__(self):
        return f"{self.officer.sacco.title}: {self.get_role_display()} {self.term_from} - {self.term_to or 'now'}"


class SaccoJoinRequests(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", _("Pending")
        APPROVED = "APPROVED", _("Approved")
        REJECTED = "REJECTED", _("Rejected")
        WITHDRAWN = "WITHDRAWN", _("Withdrawn")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_join_requests", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="sacco_join_requests", on_delete=models.CASCADE)
    note = models.CharField(max_length=300, null=True, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    decided_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Join Requests"
        ordering = ["-created"]


class ContributionPlans(models.Model):
    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="contribution_plans", on_delete=models.CASCADE)
    title = models.CharField(max_length=120)
    kind = models.CharField(max_length=20, choices=ContributionKind.choices, default=ContributionKind.SHARES)
    frequency = models.CharField(max_length=12, choices=ContributionFrequency.choices, default=ContributionFrequency.MONTHLY)
    # Per member per cycle; None for FLEXIBLE plans.
    amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    cycle_start = models.DateField(null=True, blank=True, help_text="Due date of cycle 1 (scheduled plans)")
    # The last due date of a bill that stops recurring (None: it goes on).
    ends_on = models.DateField(null=True, blank=True)
    # When officials closed the plan: money paid ahead for later periods can be refunded.
    closed_on = models.DateField(null=True, blank=True)
    # Every active member is in it (shares, subscription); otherwise members opt in.
    is_mandatory = models.BooleanField(default=False)
    # Merry-go-round: each cycle's pot goes to the next enrolled member by position.
    rotation_enabled = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    description = models.CharField(max_length=500, null=True, blank=True)
    created_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Contribution Plans"
        ordering = ["title"]

    def __str__(self):
        return f"{self.sacco.title} - {self.title}"

    @property
    def is_scheduled(self):
        return self.frequency != ContributionFrequency.FLEXIBLE


class PlanEnrollments(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", _("Active")
        LEFT = "LEFT", _("Left")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    plan = models.ForeignKey(ContributionPlans, related_name="enrollments", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="plan_enrollments", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    # Place in the rotation (1 = first to receive).
    position = models.PositiveIntegerField(default=1)
    # Scheduled payments: on each due date the contribution is prepared from the
    # member's wallet and they are texted to approve it with their PIN.
    auto_request = models.BooleanField(default=False)

    class Reminder(models.TextChoices):
        NONE = "", _("No regular reminder")
        DAILY = "DAILY", _("Every day until it is paid")
        WEEKLY = "WEEKLY", _("Every week until it is paid")

    # Reminders in the app, without SMS, on top of the due-date text (auto_request), for members
    # who pay in small parts: reminder_amount is the part they chose (empty: what is left).
    reminder = models.CharField(max_length=8, choices=Reminder.choices, blank=True, default="")
    reminder_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    reminded_on = models.DateField(null=True, blank=True)
    # The day the member left the plan: later periods they had paid for can be refunded.
    left_on = models.DateField(null=True, blank=True)
    joined_on = models.DateField(auto_now_add=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Plan Enrollments"
        constraints = [models.UniqueConstraint(fields=["plan", "member"], name="uniq_plan_member")]
        ordering = ["position", "created"]


class PlanCycles(models.Model):
    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    plan = models.ForeignKey(ContributionPlans, related_name="cycles", on_delete=models.CASCADE)
    number = models.PositiveIntegerField()
    starts_on = models.DateField()
    due_on = models.DateField()
    amount_per_member = models.DecimalField(max_digits=12, decimal_places=2)
    recipient = models.ForeignKey(PlanEnrollments, related_name="cycles_received", on_delete=models.SET_NULL, null=True, blank=True)
    paid_out_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    paid_out_reference = models.CharField(max_length=120, null=True, blank=True)
    paid_out_at = models.DateTimeField(null=True, blank=True)
    paid_out_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    requests_sent_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Plan Cycles"
        constraints = [models.UniqueConstraint(fields=["plan", "number"], name="uniq_plan_cycle")]
        ordering = ["-number"]


class PlanLineChanges(models.Model):
    """What ONE member owes for ONE period of a plan when it is not the plan's amount: a different
    amount, or 0 = waived. Only before that member has paid anything for the period."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    plan = models.ForeignKey(ContributionPlans, related_name="line_changes", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="line_changes", on_delete=models.CASCADE)
    number = models.PositiveIntegerField()  # the cycle's number; the cycle need not have started
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    reason = models.CharField(max_length=200, blank=True, default="")
    changed_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Plan Line Changes"
        constraints = [models.UniqueConstraint(fields=["plan", "member", "number"], name="uniq_plan_line_change")]


class SaccoBills(models.Model):
    """A one-off bill for chosen members (saccos/member_bills.py). Recurring bills are ContributionPlans."""

    class Status(models.TextChoices):
        OPEN = "OPEN", _("Open")
        CLOSED = "CLOSED", _("Closed")  # no more payments; the SACCO keeps what was paid
        CANCELLED = "CANCELLED", _("Cancelled")  # what was paid can be refunded

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_bills", on_delete=models.CASCADE)
    title = models.CharField(max_length=120)
    kind = models.CharField(max_length=20, choices=ContributionKind.choices, default=ContributionKind.OTHER)  # the fund
    description = models.CharField(max_length=500, blank=True, default="")
    amount = models.DecimalField(max_digits=12, decimal_places=2)  # per member, unless their line says otherwise
    due_on = models.DateField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    note = models.CharField(max_length=200, blank=True, default="")  # why it was cancelled
    created_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Bills"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.sacco.title} - {self.title}"


class SaccoBillLines(models.Model):
    """One member's line on a one-off bill. 0 = waived."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    bill = models.ForeignKey(SaccoBills, related_name="lines", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="bill_lines", on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    reason = models.CharField(max_length=200, blank=True, default="")  # why it differs from the bill's amount
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Bill Lines"
        constraints = [models.UniqueConstraint(fields=["bill", "member"], name="uniq_bill_member")]


class SaccoRefunds(models.Model):
    """Money going back to a member (saccos/refunds.py). The payout carries the approvals and the
    status; the negative SaccoContributions rows say which payments it takes back."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_refunds", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="refunds", on_delete=models.CASCADE)
    fund = models.CharField(max_length=20, choices=ContributionKind.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    payout = models.OneToOneField("payments.EntityWalletPayouts", related_name="sacco_refund", on_delete=models.PROTECT)
    finished = models.BooleanField(default=False)  # the payout ended and the rows follow it
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Refunds"
        ordering = ["-created"]


class SaccoContributions(models.Model):
    """
    Money from a member. One phone payment may cover several bills or periods: it is then several
    rows with the SAME reference_number, one per bill and period, the fee on the first of them.
    """

    class Kind(models.TextChoices):
        SCHEDULED = "SCHEDULED", _("Scheduled")
        IMPROMPTU = "IMPROMPTU", _("Impromptu")

    class Status(models.TextChoices):
        AWAITING_PIN = "AWAITING_PIN", _("Awaiting OTP")
        PENDING = "PENDING", _("Pending")
        SUCCESS = "SUCCESS", _("Paid")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_contributions", on_delete=models.CASCADE)
    plan = models.ForeignKey(ContributionPlans, related_name="contributions", on_delete=models.SET_NULL, null=True, blank=True)
    member = models.ForeignKey(Members, related_name="contributions", on_delete=models.CASCADE)
    cycle = models.ForeignKey(PlanCycles, related_name="contributions", on_delete=models.SET_NULL, null=True, blank=True)
    # SCHEDULED: the cycle's number. `cycle` is empty while that cycle has not started (paid ahead).
    period = models.PositiveIntegerField(null=True, blank=True)
    # This payment completed the period at the amount asked then: a later price rise does not reopen it.
    settles = models.BooleanField(default=False)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    # What the payment is for, always one of: REGISTRATION, SHARES, WELFARE, LOAN_REPAYMENT, OTHER.
    narrative = models.CharField(max_length=20, choices=ContributionKind.choices, default=ContributionKind.OTHER)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    # Transaction fee the member paid on top of `amount` (saccos/bills.py). Never the SACCO's money.
    fee = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    purpose = models.CharField(max_length=140, null=True, blank=True)
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.AWAITING_PIN)
    wallet_transaction = models.OneToOneField(
        "payments.UserWalletTransactions", related_name="sacco_contribution", on_delete=models.SET_NULL, null=True, blank=True,
    )
    class Method(models.TextChoices):
        WALLET = "WALLET", _("Wallet")  # member's wallet -> SACCO payout account, OTP
        MOBILE = "MOBILE", _("M-Pesa / Airtel")  # STK push -> collection account -> settled to the SACCO
        # Paid outside the app (bank, paybill, employer check-off) and recorded by an official.
        RECORDED = "RECORDED", _("Recorded by an official")
        # Money back to the member: a negative amount (saccos/refunds.py).
        REFUND = "REFUND", _("Refund")

    method = models.CharField(max_length=8, choices=Method.choices, default=Method.WALLET)
    reference_number = models.CharField(max_length=60, null=True, blank=True, db_index=True)
    psp_reference = models.CharField(max_length=120, null=True, blank=True)
    phone = EncryptedPhoneField(max_length=30, null=True, blank=True)
    # A welfare collection this payment is for (narrative WELFARE).
    welfare_case = models.ForeignKey("SaccoWelfareCases", related_name="contributions", on_delete=models.SET_NULL, null=True, blank=True)
    # A one-off bill's line this payment is for (saccos/member_bills.py).
    bill_line = models.ForeignKey(SaccoBillLines, related_name="contributions", on_delete=models.SET_NULL, null=True, blank=True)
    refund = models.ForeignKey(SaccoRefunds, related_name="rows", on_delete=models.SET_NULL, null=True, blank=True)
    # A loan this payment repays (narrative LOAN_REPAYMENT; saccos/loans.py).
    loan = models.ForeignKey("SaccoLoans", related_name="repayments", on_delete=models.SET_NULL, null=True, blank=True)
    auto_requested = models.BooleanField(default=False)
    notified = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Contributions"
        ordering = ["-created"]


# ---------------------------------------------------------------- membership applications
# saccos/membership.py. A person with an account fills in the SACCO's membership form in
# sections, uploads documents, signs the declaration and oath, pays the registration fee
# by M-Pesa (into the collection account, settled to the SACCO's payout account), and
# submits. Officials review; once approvals_required officials approve, the person becomes
# a member with a membership number. The form holds personal data, so it is stored
# encrypted as one JSON document.

def membership_document_upload_to(instance, filename):
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "bin").lower()[:8]
    return f"sacco_applications/{instance.application_id}/{_uuid.uuid4().hex}.{ext}"


class SaccoMembershipApplications(models.Model):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", _("Draft")
        SUBMITTED = "SUBMITTED", _("Submitted")
        APPROVED = "APPROVED", _("Approved")
        REJECTED = "REJECTED", _("Rejected")

    class FeeStatus(models.TextChoices):
        UNPAID = "UNPAID", _("Unpaid")
        PENDING = "PENDING", _("Pending")
        PAID = "PAID", _("Paid")
        FAILED = "FAILED", _("Failed")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_applications", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="sacco_applications", on_delete=models.CASCADE)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    form = EncryptedTextField(blank=True, default="{}")
    fee_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    fee_charge = models.DecimalField(max_digits=8, decimal_places=2, default=0)  # transaction fee paid on top (saccos/bills.py)
    fee_status = models.CharField(max_length=8, choices=FeeStatus.choices, default=FeeStatus.UNPAID)
    fee_reference = models.CharField(max_length=60, null=True, blank=True, unique=True)
    fee_psp_reference = models.CharField(max_length=120, null=True, blank=True)
    fee_phone = EncryptedPhoneField(max_length=30, null=True, blank=True)
    fee_requested_at = models.DateTimeField(null=True, blank=True)
    fee_paid_at = models.DateTimeField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=300, null=True, blank=True)
    membership_number = models.CharField(max_length=30, null=True, blank=True)
    member = models.ForeignKey(Members, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    # The applicant's national ID, checked by an official against the photos of both sides
    # (no IPRS check for SACCO sign-ups for now: user, 2026-12-23). Needed before approval.
    id_checked_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    id_checked_at = models.DateTimeField(null=True, blank=True)
    id_check_note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Membership Applications"
        ordering = ["-created"]
        constraints = [models.UniqueConstraint(fields=["sacco", "membership_number"], name="uniq_sacco_membership_number")]


class SaccoApplicationDocuments(models.Model):
    class Kind(models.TextChoices):
        NATIONAL_ID = "NATIONAL_ID", _("National ID / passport")
        PASSPORT_PHOTO = "PASSPORT_PHOTO", _("Passport photo")
        SPOUSE_ID = "SPOUSE_ID", _("Spouse ID")
        MARRIAGE = "MARRIAGE", _("Marriage certificate / affidavit")
        BIRTH_CERTIFICATE = "BIRTH_CERTIFICATE", _("Child's birth certificate / ID")
        PARENT_ID = "PARENT_ID", _("Parent / guardian ID")
        BENEFICIARY_PHOTO = "BENEFICIARY_PHOTO", _("Beneficiary passport photo")
        HEALTH_INSURANCE = "HEALTH_INSURANCE", _("Health insurance cover")
        OTHER = "OTHER", _("Other")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    application = models.ForeignKey(SaccoMembershipApplications, related_name="documents", on_delete=models.CASCADE)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.OTHER)
    label = models.CharField(max_length=120, null=True, blank=True)
    file = models.FileField(upload_to=membership_document_upload_to, storage=private_storage, max_length=255)  # never public
    content_type = models.CharField(max_length=100, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Application Documents"
        ordering = ["created"]


class SaccoApplicationApprovals(models.Model):
    class Decision(models.TextChoices):
        APPROVE = "APPROVE", _("Approve")
        REJECT = "REJECT", _("Reject")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    application = models.ForeignKey(SaccoMembershipApplications, related_name="approvals", on_delete=models.CASCADE)
    official = models.ForeignKey(Users, related_name="+", on_delete=models.CASCADE)
    role = models.CharField(max_length=20, null=True, blank=True)
    decision = models.CharField(max_length=8, choices=Decision.choices)
    note = models.CharField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Application Approvals"
        constraints = [models.UniqueConstraint(fields=["application", "official"], name="uniq_sacco_application_official")]


class SaccoWelfareCases(models.Model):
    """
    A welfare collection (saccos/welfare.py), raised by officials for a member: a bereavement
    (the member, or their spouse, child or parent, died) or another welfare event (illness,
    accident, disaster...), whenever the officials decide (discretionary), on top of the monthly
    welfare plan. Every active member can see it and owes amount_per_member, paid as WELFARE
    payments linked to the case.
    """

    class EventType(models.TextChoices):
        BEREAVEMENT = "BEREAVEMENT", _("Bereavement")
        ILLNESS = "ILLNESS", _("Illness / hospital")
        ACCIDENT = "ACCIDENT", _("Accident")
        DISASTER = "DISASTER", _("Disaster / loss")
        OTHER = "OTHER", _("Other")

    class Relation(models.TextChoices):
        MEMBER = "MEMBER", _("Member")
        SPOUSE = "SPOUSE", _("Spouse")
        CHILD = "CHILD", _("Child")
        PARENT = "PARENT", _("Parent / guardian")

    class Status(models.TextChoices):
        OPEN = "OPEN", _("Open")
        CLOSED = "CLOSED", _("Closed")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_welfare_cases", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="welfare_cases", on_delete=models.CASCADE)
    event_type = models.CharField(max_length=12, choices=EventType.choices, default=EventType.BEREAVEMENT)
    # What members see, e.g. "Medical bill for Jane Akiru" (other events; bereavements are named from the deceased).
    title = models.CharField(max_length=160, null=True, blank=True)
    relation = models.CharField(max_length=8, choices=Relation.choices, default=Relation.MEMBER)
    deceased_name = EncryptedNameField(max_length=160, null=True, blank=True)  # bereavements only
    date_of_death = models.DateField(null=True, blank=True)
    amount_per_member = models.DecimalField(max_digits=12, decimal_places=2)
    due_on = models.DateField()
    description = models.CharField(max_length=500, null=True, blank=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN)
    paid_out_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    paid_out_reference = models.CharField(max_length=60, null=True, blank=True)
    paid_out_at = models.DateTimeField(null=True, blank=True)
    raised_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Welfare Cases"
        ordering = ["-created"]


class SaccoPayoutRoutes(models.Model):
    """
    Which of a SACCO's payout accounts receives which kind of payment (narrative), e.g. NIF:
    REGISTRATION -> Paybill 400200 acc 1222910, WELFARE -> Paybill 400200 acc 1222998.
    A routed account receives only its narratives; a narrative with no route goes to the
    SACCO's active payout account that has no route, or is refused if there is none
    (saccos/community.payout_account).
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_payout_routes", on_delete=models.CASCADE)
    narrative = models.CharField(max_length=20, choices=ContributionKind.choices)
    payout_account = models.ForeignKey("payments.PayoutAccounts", related_name="sacco_routes", on_delete=models.CASCADE)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Payout Routes"
        constraints = [models.UniqueConstraint(fields=["sacco", "narrative"], name="sacco_payout_route_once")]

    def __str__(self):
        return f"{self.sacco.title}: {self.narrative}"


# ---------------------------------------------------------------- loans
# saccos/loans.py. BOSA loans: against the member's savings (up to savings_multiplier times
# their savings, less what they still owe); above their own savings, other members guarantee
# the rest by pledging part of theirs. FOSA loans (SACCOs of type FOSA only): against salary,
# with a payslip appraisal (deductions may not take net pay below a third of gross pay) and
# repayment by the employer's check-off or in the app. Interest is monthly on the reducing
# balance, repaid in equal monthly instalments. Officials approve (approvals_required); the
# treasurer pays the loan out and records it; repayments are SaccoContributions with loan set.

class SaccoLoanProducts(models.Model):
    class LoanType(models.TextChoices):
        BOSA = "BOSA", _("BOSA (against savings)")
        FOSA = "FOSA", _("FOSA (against salary)")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_loan_products", on_delete=models.CASCADE)
    title = models.CharField(max_length=80)
    description = models.CharField(max_length=300, null=True, blank=True)
    loan_type = models.CharField(max_length=4, choices=LoanType.choices, default=LoanType.BOSA)
    # Percent a month, on the reducing balance (1.00 = 1% a month).
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("1.00"))
    max_months = models.PositiveSmallIntegerField(default=36)
    min_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("1000"))
    max_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    # BOSA: a member may borrow up to this many times their savings (empty for FOSA: salary decides).
    savings_multiplier = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True, default=Decimal("3"))
    # Officials who must approve; empty: the SACCO's approvals_required.
    approvals_required = models.PositiveSmallIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Loan Products"
        ordering = ["loan_type", "title"]

    def __str__(self):
        return f"{self.sacco.title}: {self.title}"


class SaccoLoans(models.Model):
    class Status(models.TextChoices):
        PENDING_GUARANTORS = "PENDING_GUARANTORS", _("Waiting for guarantors")
        SUBMITTED = "SUBMITTED", _("Waiting for approval")
        APPROVED = "APPROVED", _("Approved, to be paid out")
        DISBURSED = "DISBURSED", _("Being repaid")
        REPAID = "REPAID", _("Repaid")
        REJECTED = "REJECTED", _("Not approved")
        CANCELLED = "CANCELLED", _("Cancelled")

    class RepayBy(models.TextChoices):
        APP = "APP", _("In the app (M-Pesa)")
        CHECKOFF = "CHECKOFF", _("Employer check-off")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_loans", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="sacco_loans", on_delete=models.CASCADE)
    product = models.ForeignKey(SaccoLoanProducts, related_name="loans", on_delete=models.PROTECT)
    loan_type = models.CharField(max_length=4, choices=SaccoLoanProducts.LoanType.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    months = models.PositiveSmallIntegerField()
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2)  # as the product had it
    instalment = models.DecimalField(max_digits=12, decimal_places=2)
    total_payable = models.DecimalField(max_digits=12, decimal_places=2)
    purpose = models.CharField(max_length=300, null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING_GUARANTORS)
    # When applying: the member's savings and limit, and how much others must guarantee.
    savings_at_application = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    limit_at_application = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    guarantee_needed = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # FOSA appraisal (from the payslip).
    employer = models.CharField(max_length=160, null=True, blank=True)
    gross_salary = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    net_salary = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    repay_by = models.CharField(max_length=8, choices=RepayBy.choices, default=RepayBy.APP)
    # Take-home income a month, asked of every applicant (salary loans: the net pay).
    monthly_income = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    # The system's review (saccos/scoring.py), made when the application reaches the committee:
    # points out of 100, and {pass_mark, factors: [...], checks: [...], reasons: [...]}.
    score = models.PositiveSmallIntegerField(null=True, blank=True)
    eligible = models.BooleanField(null=True, blank=True)
    review = models.JSONField(null=True, blank=True)
    scored_at = models.DateTimeField(null=True, blank=True)
    # Where the applicant asked for the money (saccos/loan_payouts.py). WALLET: their own, whose number is
    # read again when it is paid. payout_ref: the paybill number or the bank code. payout_flags: what the
    # committee should notice. Changing any of it restarts the vote: vote_round.
    payout_type = models.CharField(max_length=10, blank=True, default="")
    payout_number = models.CharField(max_length=140, blank=True, default="")
    payout_ref = models.CharField(max_length=140, blank=True, default="")
    payout_name = models.CharField(max_length=140, blank=True, default="")
    payout_bank = models.CharField(max_length=140, blank=True, default="")
    payout_note = models.CharField(max_length=300, blank=True, default="")
    payout_flags = models.JSONField(null=True, blank=True)
    vote_round = models.PositiveSmallIntegerField(default=1)
    # The last day a repayment reminder went out (one a day at most).
    reminded_on = models.DateField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=300, null=True, blank=True)
    disbursed_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    disbursed_reference = models.CharField(max_length=60, null=True, blank=True)
    disbursed_at = models.DateTimeField(null=True, blank=True)
    disbursed_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    first_due_on = models.DateField(null=True, blank=True)
    repaid_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Loans"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.sacco.title}: {self.member} KES {self.amount}"


class SaccoLoanGuarantors(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", _("Asked")
        ACCEPTED = "ACCEPTED", _("Accepted")
        DECLINED = "DECLINED", _("Declined")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    loan = models.ForeignKey(SaccoLoans, related_name="guarantors", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="loan_guarantees", on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=12, decimal_places=2)  # pledged from their savings
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    note = models.CharField(max_length=300, null=True, blank=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Loan Guarantors"
        constraints = [models.UniqueConstraint(fields=["loan", "member"], name="uniq_loan_guarantor")]


class SaccoLoanApprovals(models.Model):
    class Decision(models.TextChoices):
        APPROVE = "APPROVE", _("Approve")
        REJECT = "REJECT", _("Reject")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    loan = models.ForeignKey(SaccoLoans, related_name="approvals", on_delete=models.CASCADE)
    official = models.ForeignKey(Users, related_name="+", on_delete=models.CASCADE)
    role = models.CharField(max_length=20, null=True, blank=True)
    decision = models.CharField(max_length=8, choices=Decision.choices)
    note = models.CharField(max_length=300, null=True, blank=True)
    # The vote it belongs to (SaccoLoans.vote_round): earlier votes stay on record.
    round = models.PositiveSmallIntegerField(default=1)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Loan Approvals"
        constraints = [models.UniqueConstraint(fields=["loan", "official", "round"], name="uniq_loan_official_round")]


class SaccoLoanRules(models.Model):
    """How one SACCO scores loans and how much of its wallet it keeps back (saccos/scoring.py)."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.OneToOneField(Entities, related_name="sacco_loan_rules", on_delete=models.CASCADE)
    weights = models.JSONField(null=True, blank=True)  # {factor: points}, 100 in all; empty: the standard ones
    pass_mark = models.PositiveSmallIntegerField(default=60)
    keep_back = models.DecimalField(max_digits=14, decimal_places=2, default=0)  # never lent
    updated_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Loan Rules"


class SaccoLoanPayouts(models.Model):
    """One attempt to pay a loan from the SACCO's wallet (saccos/loan_payouts.py). At most one is live;
    `finished` once the payout ended, paid or not."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    loan = models.ForeignKey(SaccoLoans, related_name="payouts", on_delete=models.CASCADE)
    payout = models.OneToOneField("payments.EntityWalletPayouts", related_name="sacco_loan_payout", on_delete=models.PROTECT)
    # Which money was lent (the two add up to the loan).
    from_repayments = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    from_savings = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    finished = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Loan Payouts"
        ordering = ["-created"]
        constraints = [models.UniqueConstraint(fields=["loan"], condition=models.Q(finished=False), name="one_live_payout_per_loan")]


class SaccoCommittees(models.Model):
    """A committee of the SACCO's members (saccos/committees.py). The LOANS committee votes on every loan."""

    class Kind(models.TextChoices):
        LOANS = "LOANS", _("Loans committee")
        SUPERVISORY = "SUPERVISORY", _("Supervisory committee")
        EDUCATION = "EDUCATION", _("Education committee")
        WELFARE = "WELFARE", _("Welfare committee")
        OTHER = "OTHER", _("Other committee")

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_committees", on_delete=models.CASCADE)
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.OTHER)
    title = models.CharField(max_length=80)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Committees"
        ordering = ["created"]
        constraints = [models.UniqueConstraint(fields=["sacco"], condition=models.Q(kind="LOANS"), name="one_loans_committee_per_sacco")]

    def __str__(self):
        return f"{self.sacco.title}: {self.title}"


class SaccoCommitteeSeats(models.Model):
    """One member's time on a committee. Never deleted: a seat ends (ended_on) and stays on record."""

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    committee = models.ForeignKey(SaccoCommittees, related_name="seats", on_delete=models.CASCADE)
    member = models.ForeignKey(Members, related_name="committee_seats", on_delete=models.CASCADE)
    started_on = models.DateField()
    ended_on = models.DateField(null=True, blank=True)  # empty: on the committee now
    note = models.CharField(max_length=200)  # the election or why: "Elected at the AGM of 20 Jul 2026"
    end_reason = models.CharField(max_length=200, blank=True, default="")
    added_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    ended_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Sacco Committee Seats"
        ordering = ["-started_on", "-created"]
        constraints = [models.UniqueConstraint(fields=["committee", "member"], condition=models.Q(ended_on__isnull=True), name="one_seat_per_committee_member")]


class SaccoSignups(models.Model):
    """
    Someone who created their WaziPOS account on a SACCO's website (saccos/signup.py). Their
    national ID was checked against IPRS (both sides photographed) when they registered; they
    become a member once they confirm their phone with the SMS code (joined_at is then set).
    """

    id = models.UUIDField(primary_key=True, default=_uuid.uuid4, editable=False)
    sacco = models.ForeignKey(Entities, related_name="sacco_signups", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="sacco_signups", on_delete=models.CASCADE)
    joined_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Sacco Signups"
        constraints = [models.UniqueConstraint(fields=["sacco", "user"], name="sacco_signup_once")]

    def __str__(self):
        return f"{self.sacco.title}: {self.user_id}"
