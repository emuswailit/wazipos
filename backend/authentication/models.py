import random
from utils.logging import create_log
import re
from rest_framework.response import Response
from core.utils import send_email
from django.db.models import Q
from django.db import models
from encrypted_model_fields.fields import EncryptedEmailField
from authentication.pii import EncryptedNameField, EncryptedPhoneField
from datetime import date, timedelta, timezone,datetime
from django.db.models.fields.related import ManyToManyField
from core.phone_number_utils import get_telco_by_phone_number
import datetime
import uuid
import pyotp
import jwt
from django.utils.text import slugify
from rest_framework import exceptions,status
from rest_framework_simplejwt.tokens import RefreshToken
from authentication.validators.authentication_models_validators import validate_entity
from django.contrib.auth.models import (
    AbstractBaseUser,
    BaseUserManager,
    PermissionsMixin,
)
from django.utils.translation import gettext_lazy as _
from core.models import EntityRelatedModel
from decouple import config
from django.db.models.signals import post_save
from django.dispatch import receiver
from stdimage import StdImageField
from django_better_choices import Choices
from django_advance_thumbnail import AdvanceThumbnailField
from network.storage import private_storage
from django.core.files import File
from io import BytesIO
from PIL import Image
from core.utils import generate_password
from core.constants import EntityType, TRUE_FALSE_OPTIONS

def compress_image(image):
    im = Image.open(image)
    if im.mode != 'RGB':
        im = im.convert('RGB')
    im_io = BytesIO()
    im.save(im_io, 'jpeg', quality=70,optimize=True)
    new_image = File(im_io, name=image.name)
    return new_image

DOCUMENT_TYPE_CHOICES = (
        ("NationalId", "NationalId"),
        ("Passport", "Passport"),
    )


CATEGORY_TYPE = (
        ("ALCOHOL", "ALCOHOL"),
        ("FMCG", "FMCG"),
        ("GROCERIES", "GROCERIES"),
        ("HYGIENE", "HYGIENE"),
        ("NONPHARMACEUTICALS", "NONPHARMACEUTICALS"),
        ("PHARMACEUTICALS", "PHARMACEUTICALS"),
        ("TELECOMMUNICATION", "TELECOMMUNICATION"),
        
    )


class SubscriptionFrequencyOptions(models.TextChoices):
    MONTHLY = "MONTHLY", _("MONTHLY")
    QUARTERLY = "QUARTERLY", _("QUARTERLY")
    BIANNUALY = "BIANNUALY", _("BIANNUALY")
    ANNUALY = "ANNUALY", _("ANNUALY")


class Plans(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=256, unique=True)
    registration_fee = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00
    )
    duration_in_days = models.IntegerField()
    subscription = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    subscription_frequency = models.CharField(
        verbose_name=_("Subscription Frequency"),
        choices=SubscriptionFrequencyOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    is_active = models.BooleanField(default=False)
    owner = models.ForeignKey(
        "Users",
        related_name="plan_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Plans"

    def __str__(self) -> str:
        return self.title





class TrueFalseOptions(models.TextChoices):
    TRUE = "true", _("true")
    FALSE = "false", _("false")


def normalize_category_title(title):
    """Category titles are stored trimmed and in UPPERCASE."""
    return title.strip().upper() if isinstance(title, str) else title


class CategoriesQuerySet(models.QuerySet):
    """
    Keeps titles uppercase on the bulk paths that skip Model.save():
    bulk_create(), bulk_update() and queryset.update(title=...).
    (Raw SQL and loaddata still bypass this; run
    `python manage.py uppercase_category_titles` to normalise existing rows.)
    """

    def bulk_create(self, objs, *args, **kwargs):
        objs = list(objs)
        for obj in objs:
            obj.title = normalize_category_title(obj.title)
        return super().bulk_create(objs, *args, **kwargs)

    def bulk_update(self, objs, fields, *args, **kwargs):
        objs = list(objs)
        if "title" in fields:
            for obj in objs:
                obj.title = normalize_category_title(obj.title)
        return super().bulk_update(objs, fields, *args, **kwargs)

    def update(self, **kwargs):
        if "title" in kwargs:
            kwargs["title"] = normalize_category_title(kwargs["title"])
        return super().update(**kwargs)


class Categories(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Always UPPERCASE (save(), CategoriesQuerySet, and the
    # uppercase_category_titles command for existing rows).
    title = models.CharField(max_length=256, unique=True)
    category_class = models.CharField(max_length=50, choices=CATEGORY_TYPE)
    icon_category = models.CharField(max_length=56,null=True, blank=True)
    icon = models.CharField(max_length=56,null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    objects = CategoriesQuerySet.as_manager()

    def __str__(self) -> str:
        return self.title

    def save(self, *args, **kwargs):
        if self.title:
            self.title = normalize_category_title(self.title)
        if self.icon_category:
            self.icon_category = self.icon_category.upper()
        if self.icon:
            self.icon = self.icon.lower()
        super(Categories, self).save(*args, **kwargs)


class Stakes(EntityRelatedModel):
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    percent = models.DecimalField(max_digits=5, decimal_places=2, default=0.00)
    owner = models.ForeignKey(
        "authentication.Users", related_name="stake_creator", on_delete=models.CASCADE
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class SubCategories(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    category = models.ForeignKey(
        Categories,
        on_delete=models.CASCADE,
    )
    title = models.CharField(max_length=256)
    description = models.TextField(max_length=300, null=True, blank=True)
    description2 = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return self.title


class DocumentTypesOptions(models.TextChoices):

    LETTER = "LETTER", _("LETTER")
    INVOICE = "INVOICE", _("INVOICE")
    CERTIFICATE = "CERTIFICATE", _("CERTIFICATE")
    CONTRACT = "CONTRACT", _("CONTRACT")
  

class EntityDocuments(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Documents"
    owner = models.ForeignKey(
        "Users",
        related_name="entity_document_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    entity = models.ForeignKey("Entities",related_name="document_entity", on_delete=models.CASCADE)
    entity_branch = models.ForeignKey("EntityBranches",related_name="document_entity_branch", on_delete=models.CASCADE,null=True,blank=True)
    document = models.FileField(upload_to="entity_documents_uploads")
    thumbnail = AdvanceThumbnailField(
        source_field="document",
        upload_to="thumbnails/documents/",
        null=True,
        blank=True,
        size=(300, 300),
    )
    document_type = models.CharField(
        verbose_name=_("Document Type"),
        choices=DocumentTypesOptions.choices,
        max_length=50,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)   
    reference = models.CharField(max_length=256, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    verified_by = models.ForeignKey(
        "Users",
        related_name="entity_document_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
 
    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
            self.reference = self.reference.upper()
        super(EntityDocuments, self).save(*args, **kwargs)

class LicenceTypesOptions(models.TextChoices):
    NONE = "", _("")
    BUSINESS_NAME_CERTIFICATE = "BUSINESS NAME CERTIFICATE", _(
        "BUSINESS NAME CERTIFICATE"
    )
    CERTIFICATE_OF_INCORPORATION = "CERTIFICATE OF INCORPORATION", _(
        "CERTIFICATE OF INCORPORATION"
    )
    COUNCIL_BUSINESS_PERMIT = "COUNCIL BUSINESS PERMIT", _("COUNCIL BUSINESS PERMIT")


class EntityLicences(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Licences"
    owner = models.ForeignKey(
        "Users",
        related_name="entity_licences_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    entity = models.ForeignKey("Entities", on_delete=models.CASCADE)
    licence = models.FileField(upload_to="entity_licences_uploads")
    thumbnail = AdvanceThumbnailField(
        source_field="licence",
        upload_to="thumbnails/licences/",
        null=True,
        blank=True,
        size=(300, 300),
    )
    licence_type = models.CharField(
        verbose_name=_("Licence Type"),
        choices=LicenceTypesOptions.choices,
        default=LicenceTypesOptions.NONE,
        max_length=50,
        null=True,
        blank=True,
    )
    licence_number = models.CharField(max_length=256, null=True, blank=True)
    valid_from = models.DateField(null=True, blank=True)
    valid_to = models.DateField(null=True, blank=True)
    is_verified = models.CharField(
        verbose_name=_("Is Verified"),
        choices=TrueFalseOptions.choices,
        default=TrueFalseOptions.FALSE,
        max_length=20,
    )
    is_valid = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    verified_by = models.ForeignKey(
        "Users",
        related_name="entity_licence_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.licence:
            licence = self.licence
            if (
                licence.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress licence function
                self.licence = compress_image(licence)
        super(EntityLicences, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.owner.first_name}'s licences"


class UserDocuments(models.Model):
    class Meta:
        verbose_name_plural = "User Documents"
    IS_VERIFIED_OPTIONS = (
        ("true", "true"),
        ("false", "false"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    DOCUMENT_TYPE = (
        ("NationalId", "NationalId"),
        ("Passport", "Passport"),
    )
    owner = models.ForeignKey(
        "Users",
        related_name="user_documents_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    # ID photos are private (network/storage.py): `.url` is a signed link that expires.
    document = models.FileField(upload_to="id_front_page", storage=private_storage)
    thumbnail = AdvanceThumbnailField(
        source_field="document",
        upload_to="thumbnails/documents/",
        storage=private_storage,
        null=True,
        blank=True,
        size=(300, 300),
    )
    document_type = models.CharField(
        max_length=50,
        choices=DOCUMENT_TYPE,
        default="NationalId",
        null=True,
        blank=True,
    )
    document_number = models.CharField(max_length=256, null=True, blank=True)
    # FRONT / BACK of the ID (passports: the details page = FRONT). Kept for WaziPOS records.
    SIDE_CHOICES = (("FRONT", "FRONT"), ("BACK", "BACK"))
    side = models.CharField(max_length=10, choices=SIDE_CHOICES, default="FRONT")
    # FRONT only: the number on the photo against document_number (authentication/utils/id_documents.py):
    # MATCH, MISMATCH, UNREADABLE, PENDING (Claude not reachable yet), BY_EYE (staff), "" (not compared).
    number_check = models.CharField(max_length=12, blank=True, default="", db_index=True)
    number_read = models.CharField(max_length=30, null=True, blank=True)
    number_checked_at = models.DateTimeField(null=True, blank=True)
    is_verified = models.CharField(
        max_length=50, choices=IS_VERIFIED_OPTIONS, default="false"
    )
    is_valid = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    verified_by = models.ForeignKey(
        "Users",
        related_name="user_document_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.document:
            image = self.document
            if (
                image.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress image function
                self.document = compress_image(image)
        super(UserDocuments, self).save(*args, **kwargs)


class EntityImages(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Images"
    owner = models.ForeignKey(
        "Users",
        related_name="entity_image_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    entity = models.ForeignKey(
        "Entities", on_delete=models.CASCADE, null=True, blank=True
    )
    image = models.FileField(upload_to="entity_image_uploads")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.image:
            image = self.image
            if (
                image.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress image function
                self.image = compress_image(image)
        super(EntityImages, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.owner.first_name}'s photos"
    


class EntityLogos(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Logos"
    owner = models.ForeignKey(
        "Users",
        related_name="entity_logo_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    entity = models.ForeignKey(
        "Entities", on_delete=models.CASCADE, null=True, blank=True
    )
    logo = models.FileField(upload_to="entity_logo_uploads")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, force_insert=False, force_update=False, using=None, *args, **kwargs):
        if self.logo:
            image = self.logo
            if (
                image.size > 0.1 * 1024 * 1024
            ):  # if size greater than 300kb then it will send to compress image function
                self.logo = compress_image(image)
        super(EntityLogos, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.title}'s logo"
    

class Countries(models.Model):
    class Meta:
        verbose_name_plural = "Countries"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    country_code = models.CharField(max_length=100, null=True, blank=True)
    iso_code_two = models.CharField(max_length=100, null=True, blank=True)
    iso_code_three = models.CharField(max_length=100, null=True, blank=True)
    title = models.CharField(max_length=256, null=True, blank=True)
    currency_name = models.CharField(max_length=256, null=True, blank=True)
    currency_symbol = models.CharField(max_length=256, null=True, blank=True)
    flag_png = models.CharField(max_length=256, null=True, blank=True)
    flag_svg = models.CharField(max_length=256, null=True, blank=True)
    flag_alt = models.TextField(null=True, blank=True)
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return self.title


class Counties(models.Model):
    class Meta:
        verbose_name_plural = "Counties"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    county_code = models.CharField(max_length=10, null=True, blank=True)
    country = models.ForeignKey(
        Countries, on_delete=models.CASCADE, null=True, blank=True
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.title

class SubCounties(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sub_county_code = models.CharField(max_length=10, null=True, blank=True)
    county = models.ForeignKey(
        Counties,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="sub_counties",   # ← this unlocks county.sub_counties
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Locations(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sub_county_code = models.CharField(max_length=10, null=True, blank=True)
    county = models.ForeignKey(
        Counties, on_delete=models.CASCADE, null=True, blank=True
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

# authentication/models.py (or wherever your location models live)

from core.models import EntityRelatedModel
from django.contrib.gis.db import models as geomodel
from django.db import models
from django.utils.translation import gettext_lazy as _

class CollectionPoints(EntityRelatedModel):
    """
    Represents a physical collection point (Post Office, Courier Depot, 
    Retailer Hub, or Mtaani Agent) owned by a specific Entity.
    """
    
    class PointType(models.TextChoices):
        POST_OFFICE = "POST_OFFICE", _("Post Office (Postal Corp)")
        COURIER_DEPOT = "COURIER_DEPOT", _("Courier Depot (Fargo, Sendy, etc.)")
        RETAILER_HUB = "RETAILER_HUB", _("Retailer Pickup Hub")
        MTAANI_AGENT = "MTAANI_AGENT", _("Mtaani / Agent Collection Point")
        # Bus companies' booking offices / stages (passenger fares between every pair: transport.OfficeFare).
        BUS_OFFICE = "BUS_OFFICE", _("Bus office / stage")
        OTHER = "OTHER", _("Other")

    title = models.CharField(
        max_length=255, 
        help_text="Official name (e.g., 'Nairobi GPO', 'Uber Depot - Westlands')"
    )
    code = models.CharField(
        max_length=20, 
        null=True, 
        blank=True, 
        help_text="Postal code or internal hub code (e.g., '00100')"
    )
    point_type = models.CharField(
        max_length=30, 
        choices=PointType.choices, 
        default=PointType.POST_OFFICE
    )
    
    # Location Hierarchy
    county = models.ForeignKey(
        "authentication.Counties", 
        on_delete=models.CASCADE, 
        related_name="collection_points"
    )
    
    # Geospatial Routing
    location = geomodel.PointField(
        srid=4326, 
        null=True, 
        blank=True,
        help_text="Exact GPS coordinates for distance-based shipping or map routing."
    )
    
    # Contact & Operations
    physical_address = models.CharField(max_length=255, null=True, blank=True)
    landmark = models.CharField(max_length=255, null=True, blank=True)
    phone_number = models.CharField(max_length=20, null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    class Meta:
        verbose_name_plural = "Collection Points"
        ordering = ["title"]
        # A code should be unique per entity, not globally
        constraints = [
            models.UniqueConstraint(
                fields=["entity", "id","code"],
                condition=models.Q(code__isnull=False),
                name="unique_code_per_entity",
            ),
        ]
        indexes = [
            models.Index(fields=["title"]),
            models.Index(fields=["point_type"]),
            models.Index(fields=["county"]),
        ]

    def __str__(self):
        code_str = f" ({self.code})" if self.code else ""
        return f"{self.title}{code_str} - {self.entity.title}"

    

class SubLocations(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    
    location = models.ForeignKey(
        Locations, on_delete=models.CASCADE, null=True, blank=True
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Villages(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    
    sub_location = models.ForeignKey(
        SubLocations, on_delete=models.CASCADE, null=True, blank=True
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class Constituencies(models.Model):
    class Meta:
        verbose_name_plural = "Constituencies"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    constituency_code = models.CharField(max_length=10, null=True, blank=True)
    county = models.ForeignKey(
        Counties, on_delete=models.CASCADE, null=True, blank=True
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.TextField(max_length=300, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    

class PostalAddresses(models.Model):
    class Meta:
        verbose_name_plural = "Postal Addresses"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    postal_code = models.CharField(max_length=128, null=True, blank=True)
    post_office = models.CharField(max_length=127, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class Towns(EntityRelatedModel):
    county = models.ForeignKey(
        Counties,
        related_name="city_county",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    abbreviation = models.CharField(max_length=256, null=True, blank=True)
    is_city = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.title}"
    class Meta:
            verbose_name_plural = "Towns"
            constraints = [
                models.UniqueConstraint(
                    fields=["county", "title"],
                    name="Unique names for towns in a county",
                ),]
            
class Agents(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Agents"

    user = models.ForeignKey(
        "authentication.Users",
        related_name="agent_user",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.BooleanField(default=True)
    is_approved = models.BooleanField(default=True)
    approver = models.ForeignKey(
        "authentication.Users",
        related_name="agent_approver",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="agent_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    approved_on = models.DateTimeField(auto_now_add=True)
    entities = models.ManyToManyField("authentication.Entities", related_name="agent_entities", blank=True)
    # The agent's share (percent) of every subscription fee paid by an entity
    # they brought in (Entities.agent). See AgentCommissions.
    commission_percentage = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # Blacklisted by a platform admin: stronger than inactive — the agent can't be
    # reactivated until the blacklist is lifted, and all their onboarders are
    # blacklisted with them (authentication.utils.agents.blacklist_agent).
    is_blacklisted = models.BooleanField(default=False, db_index=True)
    blacklist_reason = models.CharField(max_length=500, blank=True, default="")
    blacklisted_at = models.DateTimeField(null=True, blank=True)
    blacklisted_by = models.ForeignKey(
        "authentication.Users", related_name="agents_blacklisted", on_delete=models.SET_NULL, null=True, blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return str(self.user.email) if self.user_id else f"Agent {self.pk}"
            
class Organizations(models.Model):
    ORGANIZATION_TYPE = (
        ("COUNTY", "COUNTY"),
        ("GROUP", "GROUP"),
        # A church denomination / fellowship (e.g. Free Pentecostal Fellowship in Kenya);
        # its parishes are Church entities with organization = this (churches app).
        ("DENOMINATION", "DENOMINATION"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(
        max_length=256,
    )
    description = models.CharField(
        max_length=256, null=True, blank=True
    )
    organization_type = models.CharField(max_length=50, choices=ORGANIZATION_TYPE)
    # What this organization calls its Divisions ("Region", "Diocese", "Conference"…).
    division_label = models.CharField(max_length=40, default="Region")
    email = models.EmailField(max_length=256, null=True, blank=True)
    country = models.ForeignKey(
        Countries,
        related_name="organization_country",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="organization_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    contact1 = models.ForeignKey(
        "Users",
        related_name="organization_contact_1",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    contact2 = models.ForeignKey(
        "Users",
        related_name="organization_contact_2",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    contact3 = models.ForeignKey(
        "Users",
        related_name="organization_contact_3",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
            
        super(Organizations, self).save(*args, **kwargs)
    class Meta:
        verbose_name_plural="Organizations"


class Divisions(models.Model):
    """
    A part of an Organization that groups its Entities: Organizations -> Divisions -> Entities.
    e.g. Free Pentecostal Fellowship in Kenya -> Teso (shown as "Teso Region", see
    Organizations.division_label) -> Odioi Parish. Both levels are optional for an entity:
    an entity may belong to an organization without a division, or to neither.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organizations, related_name="divisions", on_delete=models.CASCADE)
    name = models.CharField(max_length=120)
    code = models.CharField(max_length=20, blank=True, default="")
    description = models.CharField(max_length=255, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Divisions"
        ordering = ("name",)
        constraints = [models.UniqueConstraint(fields=["organization", "name"], name="uniq_organization_division")]

    def __str__(self):
        return self.name


            
import uuid
import re
import random
from datetime import datetime, date, timedelta

from django.db import models
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.contrib.auth import get_user_model
from django.utils import timezone

# 🌟 Import your password generator and logger
from core.utils import generate_password
# from core.utils import create_log # Uncomment if create_log is in core.utils

from authentication.models import (
    Categories, 
    EntityImages, 
    EntityLogos, 
    EntityLicences, 
    EntityDocuments, 
    Plans, 
    Agents,
    Countries,
    Counties,
    SubCounties,
    Constituencies,
    Organizations,
    EntityType # Assuming this is imported or defined above
)


TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)

class Entities(models.Model):

    ENTITY_OWNERSHIP = (
        ("PRIVATE", "PRIVATE"),
        ("PUBLIC", "PUBLIC"),
        ("COMMUNITY-BASED ORGANIZATION", "COMMUNITY-BASED ORGANIZATION"),
        ("FAITH-BASED ORGANIZATION", "FAITH-BASED ORGANIZATION"),
    )
    ENTITY_LEVELS = (
        (0,"ZERO"),
        (1,"ONE"),
        (2,"TWO"),
        (3,"THREE"),
        (4,"FOUR"),
        (5,"FIVE"),
        (6,"SIX"),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    categories = models.ManyToManyField(Categories, related_name="entities", blank=True)
    title = models.CharField(
        max_length=256,
    )
    registration = models.CharField(max_length=256, null=True, blank=True)
    phone = models.CharField(max_length=256, null=True, blank=True)
    phone1 = models.CharField(max_length=256, null=True, blank=True)
    phone2 = models.CharField(max_length=256, null=True, blank=True)
    phone3 = models.CharField(max_length=256, null=True, blank=True)
    email = models.EmailField(max_length=256, null=True, blank=True)
    postal_town = models.CharField(max_length=256, null=True, blank=True)
    postal_code = models.CharField(max_length=256, null=True, blank=True)
    entity_ownership = models.CharField(
        max_length=50,
        choices=ENTITY_OWNERSHIP,
    )
    entity_level = models.IntegerField(
        choices=ENTITY_LEVELS, default=0
    )
    entity_type = models.CharField(
        max_length=50,
        choices=EntityType.choices(),
    )
    entity_code = models.CharField(max_length=7, null=True, blank=True)
    bank_code = models.CharField(max_length=7, null=True, blank=True)
    town = models.CharField(max_length=256, null=True, blank=True)
    road = models.CharField(max_length=256, null=True, blank=True)
    building = models.CharField(max_length=256, null=True, blank=True)
    postal_address = models.CharField(max_length=256, null=True, blank=True)
    country = models.ForeignKey(
        Countries, null=True, blank=True, on_delete=models.DO_NOTHING
    )
    organization = models.ForeignKey(
        Organizations,
        related_name="entity_organization",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    # Optional, like organization: the division of that organization the entity sits in
    # (e.g. an FPFK parish in Teso). Must belong to the same organization.
    division = models.ForeignKey(
        Divisions,
        related_name="entities",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    county = models.ForeignKey(
        Counties,
        related_name="entity_county",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    sub_county = models.ForeignKey(
        SubCounties,
        related_name="entity_sub_county",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    constituency = models.ForeignKey(
        Constituencies,
        related_name="entity_constituency",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    description = models.TextField(max_length=300, null=True, blank=True)
    paid_until = models.DateTimeField(null=True, blank=True)
    is_subscribed = models.BooleanField(default=False)
    is_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    registration_fee_paid = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    offer_trial = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    trial_done = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    order_days = models.IntegerField(default=30,null=True,blank=True)
    registration_fee = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    commission_percentage = models.DecimalField(max_digits=10, decimal_places=2, default=3.00)
    monthly_subscription = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    is_active = models.BooleanField(default=True)
    # Demo / test business (core/demo.py): holds demo data only, seen only in Demo mode,
    # never trades with real businesses and never takes real money. Set by WaziPOS admins.
    is_demo = models.BooleanField(default=False, db_index=True)
    # The vendor's own switches (core/shop_status.py): take delivery orders or not, and
    # closed for a day (closed_on = that date; open again the next day by itself).
    # Closed: buyers can't place orders; the vendor's own staff still can.
    delivery_enabled = models.BooleanField(default=True)
    closed_on = models.DateField(null=True, blank=True)
    closed_note = models.CharField(max_length=200, blank=True, default="")
    trial_from = models.DateField(blank=True,null=True)
    trial_to = models.DateField(blank=True,null=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    images = models.ManyToManyField(EntityImages, related_name="images", blank=True)
    logos = models.ManyToManyField(EntityLogos, related_name="logos", blank=True)
    licences = models.ManyToManyField(
        EntityLicences, related_name="licences", blank=True,
    )
    documents = models.ManyToManyField(
        EntityDocuments, related_name="documents", blank=True,
    )
    followers = models.ManyToManyField("Users", related_name="followers", blank=True)
    plan = models.ForeignKey(
        Plans,
        related_name="entity_plan",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    administrator = models.ForeignKey(
        "Users",
        related_name="entity_administrator",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    agent = models.ForeignKey(
        Agents,
        related_name="entity_agent",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="entity_owner",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )

    def generate_entity_code(self):
        if self.entity_code:
            return                
        title = ""
        title = self.title
        title = title.replace(" ", "")
        title = re.sub('[^A-Za-z0-9]+', '', title)
        title = re.sub(r"\(.*?\)", "", title)
        title = re.sub(r"\[.*?\]", "", title)
        title = re.sub(r"[-()\"#/@;:<>{}`+=~|.!?,]", "", title)
        sames =[]
        count = 0
        formatted_count = ""
        code = ""

        first_letter = title[0]
        random_others = ''.join(random.choice(title[1:]) for _ in range(2))  
        code = first_letter+random_others
        code = code.replace(" ","")
        sames = Entities.objects.filter(entity_code=code).count()

        if sames >0:
            count = sames + 1
        else:
            count =sames

        formatted_count = str(count).zfill(2) 
        code = code+formatted_count
        print (code)
        self.entity_code = code
        return code

    class Meta:
        verbose_name_plural = "Entities"
        constraints = [
            models.UniqueConstraint(
                fields=["title","owner","country"],
                name="Unique names for entities for owner",
            ),
        ]

    def save(self, *args, **kwargs):
        # 🛑 Check for raw loaddata before generating codes
        if not kwargs.get('raw', False):
            if self.title:
                self.title = self.title.upper()
            if not self.entity_code or self.entity_code == "":
                self.entity_code = self.generate_entity_code()
            # Organizations -> Divisions -> Entities: a division only within its own organization.
            if self.division_id and self.division.organization_id != self.organization_id:
                from django.core.exceptions import ValidationError

                raise ValidationError(f"{self.division} is not a division of this entity's organization.")

        super(Entities, self).save(*args, **kwargs)


    def __str__(self):
        return str(self.title)

    def set_paid_until(self, days):
        if self.paid_until and self.paid_until > date.today():
            # Current subscription has not elapsed
            self.paid_until = self.paid_until + timedelta(days=days)
        else:
            # Current subscription has elapsed
            self.paid_until = date.today() + timedelta(days=days)

    def has_paid(self, current_date=date.today()):
        if self.paid_until is None:
            self.is_subscribed = False
            return False

        return current_date < self.paid_until

    def get_is_subscribed(self):
        return self.is_subscribed

    def get_registration_fee_paid(self):
        self.registration_fee_paid="false"
        if self.entity_type=="RETAIL":
            from payments.models import EntityRegistrationFeePayments
            if EntityRegistrationFeePayments.objects.filter(entity=self).exists():
                self.registration_fee_paid="true"
            else:   
                self.registration_fee_paid="false"
        return self.registration_fee_paid


from django.db.models.signals import post_save
from django.dispatch import receiver
from django.contrib.auth import get_user_model
from core.utils import generate_password
from core.utils import send_email
from decouple import config
from core.utils import send_sms
from core.phone_number_utils import get_telco_by_phone_number

from django.db.models.signals import pre_save


@receiver(pre_save, sender=Entities)
def guard_platform_entity(sender, instance, raw=False, **kwargs):
    """
    The platform business (entity_type "Default", authentication/utils/platform_entity.py):
    only ONE may exist, and its owner may only be set to the system super user
    (Users.is_superuser). Checked on create and whenever the owner changes, so an existing
    row with an older owner can still be edited (title, address...) until its owner is fixed.
    """
    if raw:
        return
    from authentication.utils.platform_entity import is_platform_entity, platform_entity_qs

    if not is_platform_entity(instance):
        return
    if platform_entity_qs().exclude(pk=instance.pk).exists():
        raise exceptions.ValidationError(
            {"errors": ["There can only be one business of type Default (the platform business); one already exists"]}
        )
    previous_owner = None
    if instance.pk:
        previous_owner = Entities.objects.filter(pk=instance.pk).values_list("owner_id", flat=True).first()
    if instance.owner_id and instance.owner_id != previous_owner:
        owner = Users.objects.filter(pk=instance.owner_id).only("is_superuser").first()
        if not owner or not owner.is_superuser:
            raise exceptions.ValidationError(
                {"errors": ["The platform business's owner must be the system super admin"]}
            )


@receiver(post_save, sender=Entities)
def ensure_owner_super_admin_role(sender, instance, created, **kwargs):
    """
    Every business, however it is created (sign-up, agents, admin, API, churches…), gives
    its owner the <EntityType>SuperAdmin role (e.g. GeneralRetailerSuperAdmin): the role
    the app's menus and the permissions check. Also runs when the owner changes.
    Fixtures (raw) are covered at sign-in instead (Users.tokens). Idempotent.
    """
    if kwargs.get("raw", False) or not instance.owner_id:
        return
    if str(instance.entity_type or "").lower() == "default":
        return  # the platform business (its title can change; found by type)
    from django.db import transaction

    def ensure():
        try:
            from authentication.utils.utils import create_super_admin_role

            entity = Entities.objects.select_related("owner").get(pk=instance.pk)
            create_super_admin_role(entity)
        except Exception as e:  # never break the save
            create_log("warning", f"Super admin role not ensured for entity {instance.pk}: {e}")
            return
        try:
            # ...and works there: shop / staff screens need an active employee row.
            from authentication.utils.utils import ensure_owner_employee

            ensure_owner_employee(entity)
        except Exception as e:  # never break the save
            create_log("warning", f"Owner not added as employee of entity {instance.pk}: {e}")

    transaction.on_commit(ensure)


# A "system user" (user_type Cron) used to be created for every new business, its password logged and
# SMSed / emailed to the owner. Nothing used those accounts and the step had been failing since Users
# lost entity_code; removed 2026-12-11.


class EntityBranches(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Branches"
    entity = models.ForeignKey(
        Entities, related_name="entity_branch_entity", on_delete=models.CASCADE
    )
    administrator = models.ForeignKey(
        "authentication.Users",
        related_name="entity_branch_administrator",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    branch_code = models.CharField(max_length=48, null=True, blank=True)
    branch_telephone = models.CharField(max_length=48, null=True, blank=True)
    branch_email = models.CharField(max_length=256, null=True, blank=True)
    county = models.ForeignKey(
        Counties,
       related_name="entity_branch_county",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    country = models.ForeignKey(
        Countries,
       related_name="entity_branch_country",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    town = models.CharField(max_length=256, null=True, blank=True)
    road = models.CharField(max_length=256, null=True, blank=True)
    building = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=256, null=True, blank=True)
    is_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="entity_branch_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(EntityBranches, self).save(*args, **kwargs)
    def __str__(self):

        return f"{self.title} - {self.entity.title}"
    

class Branches(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Entity Branches"
    entity = models.ForeignKey(
        Entities, related_name="branch_entity", on_delete=models.CASCADE
    )
    administrator = models.ForeignKey(
        "authentication.Users",
        related_name="branch_administrator",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    branch_code = models.CharField(max_length=48, null=True, blank=True)
    branch_telephone = models.CharField(max_length=48, null=True, blank=True)
    branch_email = models.CharField(max_length=256, null=True, blank=True)
    county = models.ForeignKey(
        Counties,
       related_name="branch_county",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    country = models.ForeignKey(
        Countries,
       related_name="branch_country",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
    )
    town = models.CharField(max_length=256, null=True, blank=True)
    road = models.CharField(max_length=256, null=True, blank=True)
    building = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=256, null=True, blank=True)
    is_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    owner = models.ForeignKey(
        "authentication.Users",
        related_name="branch_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(Branches, self).save(*args, **kwargs)
    def __str__(self):

        return f"{self.title} - {self.entity.title}"
    


class AccountType(models.TextChoices):
    PAYBILL = "Paybill", _("Paybill")
    POCHI_LA_BIASHARA = "Pochi La Biashara", _("Pochi La Biashara")
    TILL = "Till", _("Till")


# class EntityCollectionAccounts(models.Model):
#     account_type = models.CharField(
#         verbose_name=_("Account Type"),
#         choices=AccountType.choices,
#         max_length=50,
#     )
#     id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
#     entity = models.ForeignKey(
#         Entities, related_name="collection_account_entity", on_delete=models.CASCADE
#     )
#     account_provider = models.ForeignKey(Entities, on_delete=models.CASCADE)
#     account_number = models.CharField(max_length=50)
#     consumer_code = models.CharField(max_length=100, null=True, blank=True)
#     consumer_key = models.CharField(max_length=100, null=True, blank=True)
#     consumer_secret = models.CharField(max_length=100, null=True, blank=True)
#     account_balance = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
#     owner = models.ForeignKey(
#         "Users",
#         related_name="entity_collection_account_creator",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     is_verified = models.CharField(
#         max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
#     )
#     is_active = models.CharField(
#         max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
#     )
#     verified_by = models.ForeignKey(
#         "Users",
#         related_name="entity_collection_account_verifier",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)

#     class Meta:
#         unique_together = ("entity", "is_active", "account_number")
#         verbose_name_plural = "Entity Collection Accounts"


# class EntitySettlementAccounts(models.Model):
#     ACCOUNT_TYPE = (
#         ("BANK ACCOUNT", "BANK ACCOUNT"),
#         ("PHONE NUMBER", "PHONE NUMBER"),
#         ("WALLET", "WALLET"),
#     )
#     id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
#     entity = models.ForeignKey(
#         Entities, related_name="settlement_account_entity", on_delete=models.CASCADE
#     )
#     account_provider = models.ForeignKey(Entities, on_delete=models.CASCADE)
#     account_provider_branch = models.ForeignKey(
#         EntityBranches, on_delete=models.CASCADE, null=True, blank=True
#     )
#     account_number = models.CharField(max_length=10)
#     account_type = models.CharField(
#         max_length=50,
#         choices=ACCOUNT_TYPE,
#     )
#     owner = models.ForeignKey(
#         "Users",
#         related_name="entity_settlement_account_creator",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     is_verified = models.CharField(
#         max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
#     )
#     is_active = models.CharField(
#         max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
#     )
#     verified_by = models.ForeignKey(
#         "Users",
#         related_name="entity_settlement_account_verifier",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)


class AllergyTypeOptions(models.TextChoices):
    Drug = "Drug", _("Drug")
    Food = "Food", _("Food")
    Environmental = "Environmental", _("Environmental") 


class Allergies(models.Model):
    """Model for allergies"""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=112) 
    description = models.TextField()
    created = models.DateField(auto_now_add=True)
    updated = models.DateField(auto_now=True)

    allergy_type = models.CharField(
        verbose_name=_("Allergy Type"),
        choices=AllergyTypeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",related_name="allergy_added_by", on_delete=models.CASCADE)
    
    def __str__(self):
        return self.title

class EntityReviews(EntityRelatedModel):
    entity = models.ForeignKey(Entities, on_delete=models.CASCADE)
    rating = models.IntegerField(null=True, blank=True, default=0)
    comment = models.TextField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        "Users", related_name="entity_review_owner", on_delete=models.CASCADE
    )


import re
from django.db import models

class Clusters(EntityRelatedModel):
    """
    Model for user clusters
    """

    # 🟢 Added unique=True
    title = models.CharField(max_length=100, unique=True)
    value = models.CharField(max_length=100)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        "Users",
        related_name="cluster_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    def __str__(self):
        return self.value

    def save(self, *args, **kwargs):
        # 🟢 .strip() removes leading/trailing spaces so " Admin " becomes "ADMIN"
        self.title = self.title.strip().upper()
        
        # Make value equal to title, replacing all spaces with underscores
        self.value = re.sub(r'\s+', '_', self.title)
        
        super(Clusters, self).save(*args, **kwargs)

    class Meta:
        verbose_name_plural = "Clusters"



class Cadres(models.Model):
    """Profile cadres"""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=100, unique=True)
    cluster = models.ForeignKey(Clusters, on_delete=models.CASCADE)
    description = models.TextField(max_length=100, null=True, blank=True)
    owner = models.ForeignKey(
        "Users",
        related_name="cadre_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(Cadres, self).save(*args, **kwargs)

    class Meta:
        verbose_name_plural = "Cadres"


class Tokens(models.Model):
    """
    Model for all user roles
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=100, null=True)
    token = models.TextField()

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class Roles(EntityRelatedModel):
    """
    Model for all user roles
    """

    level = models.CharField(max_length=100, null=True)
    title = models.CharField(
        max_length=100,
    )
    value = models.CharField(max_length=100, null=True)
    cluster = models.ForeignKey(Clusters, on_delete=models.CASCADE)
    description = models.TextField(max_length=150, default="")
    owner = models.ForeignKey(
        "Users",
        related_name="role_owner",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.entity.title} - {self.title}"

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(Roles, self).save(*args, **kwargs)

    class Meta:
        verbose_name_plural = "Roles"
        constraints = [
            models.UniqueConstraint(
                fields=["entity", "title", "value"],
                name="Unique role for each entity",
            ),
        ]


class UserImages(models.Model):
    class Meta:
        verbose_name_plural = "User Images"
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        "Users",
        related_name="images_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    image = models.FileField(upload_to="images")
    thumbnail = AdvanceThumbnailField(
        source_field="image",
        upload_to="thumbnails/images/",
        null=True,
        blank=True,
        size=(300, 300),
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name}'s photos"


# User
class UserManager(BaseUserManager):
    # Lookups on the encrypted personal details become hash lookups (authentication/pii.py).
    def get_queryset(self):
        from authentication.pii import PiiUserQuerySet

        return PiiUserQuerySet(self.model, using=self._db)

    def create_user(self,email, **extra_fields):
        user = None
        password = generate_password()
        if "registration_method" in extra_fields and extra_fields['registration_method']=="Email":
            
            # if not password:
            #     password = "123456"
            # if not username:
            #     username = email
        
            """
            Create and save a user with the given email and password.
            """
            role = None
            if Roles.objects.filter(value="Client").count() > 0:
                role = Roles.objects.filter(value="Client").first()
            else:
                raise exceptions.APIException("Please create system roles")
            from authentication.utils.platform_entity import platform_entity

            # The platform business (the one entity_type "Default"; found by type, its title can change).
            default_entity = platform_entity()
            if default_entity is None:
                telco, phone_number = get_telco_by_phone_number("0722217348")
                default_entity = Entities.objects.create(
                    title="WAZIPOS",
                    phone=phone_number,
                    road="Utalii lane",
                    building="View Park Towers, 12th Flr",
                    entity_type="Default",
                    town="Nairobi",
                    country_id="b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f",
                    registration="PVT-AADKZ0",
                )
            # Directly create user under an entity by Admin
            if 'entity' in extra_fields:

                # entity = validate_entity(extra_fields['entity'])
                telco, phone_number = get_telco_by_phone_number(phone)
                email = self.normalize_email(email)
                user = self.model(phone=phone_number, email=email, **extra_fields)
                user.set_password(password)
                user.save(using=self._db)
                user.entity=extra_fields['entity']
                user.phone_otp_verified="false"
                user.is_verified="false"
                user.is_profile_verified=False
                user.roles.add(role)
                user.save()
                # return user

            else:
                if default_entity:
                    # telco, phone_number = get_telco_by_phone_number(phone)
                    email = self.normalize_email(email)
                    user = self.model( email=email, **extra_fields)
                    user.set_password(password)
                    user.entity = default_entity
                    user.save(using=self._db)
                    user.roles.add(role)
                    user.save()
                    # return user
            
                else:
                    
                    raise exceptions.NotAcceptable(
                        {
                            "response_code": 0,
                            "response_message": "Default entity is not created",
                        }
                    )
        else:
            role =None
            if Roles.objects.filter(value="Client").count() > 0:
                role = Roles.objects.filter(value="Client").first()
            else:
                raise exceptions.APIException("Please create system roles")

            from authentication.utils.platform_entity import platform_entity

            default_entity = platform_entity()
            if default_entity is None:
                raise exceptions.NotAcceptable({"response_code": 0, "response_message": "Default entity is not created"})
            if not email:
                raise ValueError('Email is Required')
            user = self.model(email=self.normalize_email(email), **extra_fields)
            user.set_password(password)
            user.entity = default_entity
            user.country = default_entity.country
            user.is_active = True
            user.save(using=self._db)
            user.roles.add(role)
            
           
        if user:
            send_email({
                        "email_body": "Your  password is "+password,
                        "to_email": user.email,
                        "email_subject": "Wazipos Registration Success Notification",
                    })

            return Response(
            {"response_code":0,"response_message": "Registration was successful. Password sucessfully sent to email"}, status=status.HTTP_200_OK
        )
           
   
        else:
                raise exceptions.NotAcceptable(
                    {
                        "response_code": 0,
                        "response_message": "Default entity is not created",
                    }
                )
        


    def create_superuser(self, email, **extra_fields):
        print("Extra filds", extra_fields)
        
        """
        Create and save a SuperUser with the given phone and password.Email has been ommitted to catef for users who may not have an email and will be managed at facility level
        """
        if "registration_method" in extra_fields and extra_fields['registration_method']=="Email":
            client_role = None
            phone_number = None
            if Roles.objects.filter(value="Client").count() > 0:
                client_role = Roles.objects.filter(value="Client").first()
            else:
                raise exceptions.APIException("Please create system roles")

            admin_role = None
            if Roles.objects.filter(value="Admin").count() > 0:
                admin_role = Roles.objects.filter(value="Admin").first()
            else:
                raise exceptions.APIException("Please create system roles")
            extra_fields.setdefault("is_staff", True)
            extra_fields.setdefault("is_superuser", True)
            extra_fields.setdefault("is_active", True)
            extra_fields.setdefault("is_verified", "true")
            extra_fields.setdefault("accepted_terms", "true")
            telco, phone_number = get_telco_by_phone_number(extra_fields.get("phone"))
            if extra_fields.get("is_staff") is not True:
                raise ValueError(_("Superuser must have is_staff=True."))
            if extra_fields.get("is_superuser") is not True:
                raise ValueError(_("Superuser must have is_superuser=True."))
            user = self.create_user( email, **extra_fields)
            user.country_id = "b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f"
            user.roles.add(admin_role)
            user.roles.remove(client_role)
            user.save()
            return user
        
        else:
            extra_fields.setdefault('is_staff', True)
            extra_fields.setdefault('is_superuser', True)
            extra_fields.setdefault('is_active', True)

            if extra_fields.get('is_staff') is not True:
                raise ValueError('Superuser must have is_staff = True')
            if extra_fields.get('is_superuser') is not True:
                raise ValueError('Superuser must have is_superuser = True')

            return self.create_user(email, **extra_fields)

class UserTypeOptions(models.TextChoices):
    Admin = "Admin", _("Admin")
    Cron = "Cron", _("Cron")
    User = "User", _("User") 


class Users(AbstractBaseUser, PermissionsMixin):
    class Meta:
        verbose_name_plural = "Users"
    REGISTRATION_CHOICES = [
        ('Email', 'Email'),
        ('Google', 'Google'),
        ('Facebook', 'Facebook'),
        ('Admin', 'Admin'),
        ('Agent', 'Agent'),
    ]
    GENDER_CHOICES = (
        ("Female", "Female"),
        ("Male", "Male"),
        ("Other", "Other"),
    )
    MARITAL_STATUS_CHOICES = (
        ("Married", "Married"),
        ("Not-Specified", "Not-Specified"),
        ("Single", "Single"),
    )
    EDUCATION_LEVEL_CHOICES = (
        ("Bachelor", "Bachelor"),
        ("High-School", "High-School"),
        ("Not-Specified", "Not-Specified"),
        ("Masters", "Masters"),
        ("PhD", "PhD"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    gender = models.CharField(max_length=100, choices=GENDER_CHOICES,null=True,blank=True)
    marital_status = models.CharField(max_length=100, choices=MARITAL_STATUS_CHOICES,default="Not-Specified")
    education_level = models.CharField(max_length=100, choices=EDUCATION_LEVEL_CHOICES,default="Not-Specified")
    entity = models.ForeignKey(
        Entities, related_name="%(class)s", on_delete=models.DO_NOTHING, editable=True,null=True,blank=True
    )
    user_type = models.CharField(
        verbose_name=_("User Type"),
        choices=UserTypeOptions.choices,
        default=UserTypeOptions.User,
        max_length=100,
        null=True,
        blank=True,
    )
    # Personal details are encrypted at rest and read back decrypted (authentication/pii.py).
    first_name = EncryptedNameField(max_length=120)
    middle_name = EncryptedNameField(max_length=120, null=True, blank=True)
    last_name = EncryptedNameField(max_length=120)
    identifier_type = models.CharField(
        max_length=50, choices=DOCUMENT_TYPE_CHOICES, default="false"
    )
    identifier_number = models.CharField(max_length=50,null=True, blank=True)
    phone_or_email = models.CharField(null=True, blank=True, max_length=255)
    phone = EncryptedPhoneField(max_length=255, null=True, blank=True)
    # Unique as USERNAME_FIELD requires; the real one-account-per-email rule is email_hash.
    email = EncryptedEmailField(max_length=255, unique=True)
    # Keyed hashes of the normalised values, for lookups (authentication/pii.py). Never edit.
    email_hash = models.CharField(max_length=64, unique=True, null=True, blank=True, editable=False)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    name_tokens = models.TextField(blank=True, default="", editable=False)
    date_of_birth = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    phone_otp_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    is_staff = models.BooleanField(default=False)
    # Demo mode (core/demo.py): browse and order from demo businesses (and only them),
    # with no real money. Off by default; the user switches it on, or an admin grants it.
    demo_mode = models.BooleanField(default=False)
    is_agent = models.BooleanField(default=False)
    # Menu sections this person chose to hide (keys such as "church"); see utils/navigationData.ts.
    hidden_menus = models.JSONField(default=list, blank=True)
    # Marriage, optional: a spouse points at the main user (household head), so the main
    # user's spouses are `user.spouses.all()` (one to many; several where customary).
    # Children and other dependants are authentication.Dependants of the main user.
    married_to = models.ForeignKey(
        "self",
        related_name="spouses",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    roles_string = models.TextField(null=True, blank=True)
    key = models.CharField(max_length=100, blank=True)
    notification_token = models.CharField(max_length=200, null=True, blank=True)
    is_searchable = models.BooleanField(default=False)
    accepted_terms = models.CharField(max_length=50, choices=TRUE_FALSE_OPTIONS)
    is_profile_verified = models.BooleanField(default=False)
    is_profile_updated = models.BooleanField(default=False)
    is_jp_profile_updated = models.BooleanField(default=False)
    is_recruitable = models.BooleanField(default=False)
    is_email_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    # Phone ownership: confirmed when the person reads out / enters the SMS
    # code (ContactConsent). Cleared when the phone changes.
    phone_verified_at = models.DateTimeField(null=True, blank=True)
    # Email ownership: a one-time link (hashed token) emailed to the address.
    email_verified_at = models.DateTimeField(null=True, blank=True)
    email_token_hash = models.CharField(max_length=128, null=True, blank=True)
    email_token_expires_at = models.DateTimeField(null=True, blank=True)
    email_token_sent_at = models.DateTimeField(null=True, blank=True)
    is_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    iprs_verified = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    # When IPRS positively identified them (authentication/utils/iprs.py).
    iprs_verified_at = models.DateTimeField(null=True, blank=True)
    is_entity_administrator = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    roles = models.ManyToManyField("Roles", related_name="roles", blank=True)
    allowed_roles = models.ManyToManyField(
        "Roles", related_name="allowed_roles", blank=True
    )
    verified_at = models.DateTimeField(auto_now=True)
    updated_at = models.DateTimeField(auto_now=True)
    favorite_entities = ManyToManyField(
        Entities,
        related_name="favorite_entities",
        blank=True,
    )
    documents = models.ManyToManyField(
        UserDocuments, related_name="documents", blank=True
    )
    owner = models.ForeignKey(
        "Users",
        related_name="user_created_by",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )
    creating_agent = models.ForeignKey(
        Agents,
        related_name="user_created_by",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )
    verified_by = models.ForeignKey(
        "Users",
        related_name="user_verified_by",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
    )

    country = models.ForeignKey(
        Countries, related_name="user_country", on_delete=models.CASCADE,null=True, blank=True
    )
    county = models.ForeignKey(
        Counties,
        related_name="user_county",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    constituency = models.ForeignKey(
        Constituencies,
        related_name="user_constituency",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    # physical_address = models.CharField(max_length=100, null=True, blank=True)
    images = models.ManyToManyField(UserImages, related_name="images", blank=True)
    registration_method = models.CharField(max_length=20, choices=REGISTRATION_CHOICES, default='Email')
    username = None
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = [
        "registration_method",
        # "first_name",
        # "last_name",
    ]

    objects = UserManager()
    def save(self, *args, **kwargs):
        # The lookup hashes are filled by the project-wide save hook (authentication/pii.py).
        self.first_name = (self.first_name or "").upper()
        self.last_name = (self.last_name or "").upper()
        super(Users, self).save(*args, **kwargs)

    def __str__(self):
        from authentication.pii import in_admin, mask_phone, mask_text

        if in_admin():  # Django admin lists, filters and dropdowns show users masked
            return f"{mask_text(self.first_name)} {mask_text(self.last_name)} - {mask_phone(self.phone)}"
        return str(f"{self.first_name} {self.last_name} - {self.phone} ")

    def tokens(self):
        roles = []
        employee = None
        my_is_staff = "true"
        entity_trial_done = "false"
        entity_registration_paid = "false"
        has_uploaded_documents = "false"
        is_bodaboda = "false"
        
        refresh = RefreshToken.for_user(self)
        # One device at a time: the sign-in session rides in both tokens as "sid"
        # (authentication/utils/sessions.py; checked on every request by
        # authentication.session_auth.SessionJWTAuthentication).
        from authentication.utils.sessions import session_for_tokens

        sid = session_for_tokens(self)
        if sid:
            refresh["sid"] = sid
        decodeJTW = jwt.decode(
            str(refresh.access_token), config("SECRET_KEY"), algorithms=["HS256"]
        )
        
        from payments.models import EntityRegistrationFeePayments
        from transport.models import SaccoPersonnel
        from employees.models import Employees
        from entitylocations.models import Locations  # 🟢 Import Locations model

        # The owner of the business they are signing in to always holds its super admin
        # role (e.g. GeneralRetailerSuperAdmin), which the menus and permissions check.
        # Businesses created in the app get it at creation; ones loaded from fixtures
        # (loaddata skips signals) or older ones without it get it here. Idempotent.
        entity = getattr(self, "entity", None)
        if entity is not None and entity.owner_id == self.id and str(entity.title or "").upper() != "WAZIPOS" \
                and str(entity.entity_type or "").lower() != "default":
            try:
                from authentication.utils.utils import create_super_admin_role, ensure_owner_employee

                create_super_admin_role(entity)
                ensure_owner_employee(entity)  # older / fixture businesses: owner not yet an employee
            except Exception as e:  # never block sign-in
                create_log("warning", f"Super admin role or employee row not ensured for {self.id} on {entity.id}: {e}")

        if SaccoPersonnel.objects.filter(user=self, personnel_type="BODABODA", is_active="true").exists():
            is_bodaboda = "true"

        if EntityRegistrationFeePayments.objects.filter(entity=self.entity).exists():
            entity_registration_paid = "true" 

        if UserDocuments.objects.filter(owner=self).exists():
            has_uploaded_documents = "true" 

        if not self.entity.trial_from == None and not self.entity.trial_to == None:
            today = datetime.date.today()
            yesterday = datetime.date.today() - timedelta(1)
            # if self.entity.trial_to > today:
            #     entity_trial_done="false"
            # else:
            #     entity_trial_done="true"

        ## Admin role
        if self.is_staff:
            admin_role = Roles.objects.filter(value="Admin").first()
            if admin_role:
                role_item = dict(
                    id=str(admin_role.id),
                    cluster=str(admin_role.cluster_id),
                    owner=str(admin_role.owner_id),
                    entity=str(admin_role.entity.id),
                    entity_title=str(admin_role.entity.title),
                    level=admin_role.level,
                    title=admin_role.title,
                    value=admin_role.value,
                )
                roles.append(role_item)

        # Add roles to token
        if not self.is_staff:
            my_is_staff = "false"
            if Roles.objects.filter(value="Client").exists():
                default_role = Roles.objects.filter(value="Client").first()
                role_item = dict(
                    id=str(default_role.id),
                    cluster=str(default_role.cluster_id),
                    owner=str(default_role.owner_id),
                    entity=str(default_role.entity.id),
                    entity_title=str(default_role.entity.title),
                    level=default_role.level,
                    title=default_role.title,
                    value=default_role.value,
                )
                roles.append(role_item)

        from core.access import role_fits_entity

        # Only roles issued by the business they're working in now, and fitting its type
        # (same rule as the server's checks, core/access.py).
        for role in self.roles.all().filter(entity=self.entity):
            if not role_fits_entity(role.value, self.entity):
                continue
            role_item = dict(
                id=str(role.id),
                cluster=str(role.cluster_id),
                owner=str(role.owner_id),
                entity=str(role.entity.id),
                entity_title=str(role.entity.title),
                level=role.level,
                title=role.title,
                value=role.value,
            )
            roles.append(role_item)

        # For now a system superuser sees every layout and flow of the business type they
        # are set to: they act as its SuperAdmin (same rule on the server, core/access.py).
        from core.access import superuser_admin_value

        acting = superuser_admin_value(self)
        if acting and not any(r.get("value") == acting for r in roles):
            roles.append(dict(
                id="", cluster="", owner=str(self.id), entity=str(self.entity_id),
                entity_title=str(getattr(self.entity, "title", "")), level=str(self.entity.entity_type),
                title="SUPER ADMIN (SUPERUSER)", value=acting,
            ))

        decodeJTW["roles"] = roles
        decodeJTW["first_name"] = f"{self.first_name}"
        decodeJTW["last_name"] = f"{self.last_name}"
        decodeJTW["name"] = f"{self.first_name} {self.last_name}"
        decodeJTW["id"] = f"{self.id}"
        decodeJTW["email"] = f"{self.email}"
        decodeJTW["phone"] = f"{self.phone}"
        decodeJTW["is_staff"] = f"{my_is_staff}"
        # System super user (e.g. may send trial tokens from Entity details).
        decodeJTW["is_superuser"] = "true" if self.is_superuser else "false"
        decodeJTW["is_bodaboda"] = is_bodaboda
        decodeJTW["is_agent"] = f"false"
        decodeJTW["is_active"] = f"{self.is_active}"
        decodeJTW["iprs_verified"] = f"{self.iprs_verified}"
        decodeJTW["phone_otp_verified"] = f"{self.phone_otp_verified}"
        decodeJTW["is_verified"] = f"{self.is_verified}"
        # Everything the app needs to judge the profile from the login token alone
        # (sketch profiles: email-only Google / Facebook sign-ups; Business tab).
        decodeJTW["middle_name"] = f"{self.middle_name or ''}"
        decodeJTW["registration_method"] = f"{self.registration_method or ''}"
        decodeJTW["is_email_verified"] = f"{self.is_email_verified}"
        decodeJTW["owned_entities"] = Entities.objects.filter(owner=self).exclude(entity_type__in=["Default", "Bank"]).count()
        decodeJTW["notification_token"] = f"{self.notification_token}"
        decodeJTW["documents_uploaded"] = f"{has_uploaded_documents}"
        decodeJTW["entity_registration_fee"] = f"{self.entity.registration_fee}"
        decodeJTW["entity_type"] = f"{self.entity.entity_type}"
        # A sacco's menus follow what it does (saccos/activities.py). None = show everything.
        try:
            from saccos.activities import menu_activities

            decodeJTW["sacco_activities"] = menu_activities(self.entity)
        except Exception:
            decodeJTW["sacco_activities"] = None
        decodeJTW["entity_id"] = f"{self.entity.id}"
        decodeJTW["entity_registration_paid"] = f"{entity_registration_paid}"
        decodeJTW["entity_trial_done"] = f"{entity_trial_done}"
        decodeJTW["entity_title"] = f"{self.entity.title}"
        # Only the business admin's device works offline (billing.services.can_work_offline).
        try:
            from billing.services import can_work_offline

            decodeJTW["can_work_offline"] = "true" if can_work_offline(self, self.entity) else "false"
        except Exception:
            decodeJTW["can_work_offline"] = "false"
        # A demo business (core/demo.py): demo-only tools (e.g. approximate prices) show only here.
        decodeJTW["entity_is_demo"] = bool(getattr(self.entity, "is_demo", False))
        decodeJTW["monthly_subscription"] = f"{self.entity.monthly_subscription}"
        decodeJTW["marital_status"] = f"{self.marital_status}"
        decodeJTW["education_level"] = f"{self.education_level}"
        
        if self.country:
            decodeJTW["country_title"] = f"{self.country.title}"
            decodeJTW["country_id"] = f"{self.country.id}"

        # 🟢 FETCH ENTITY LOCATION FROM Locations MODEL AND ADD TO JWT
        entity_location = Locations.objects.filter(entity=self.entity).first()
        if entity_location and entity_location.point:
            # GeoDjango PointField returns a Point object where .y is latitude and .x is longitude
            decodeJTW["entity_latitude"] = float(entity_location.point.y)
            decodeJTW["entity_longitude"] = float(entity_location.point.x)
        else:
            decodeJTW["entity_latitude"] = 0.0
            decodeJTW["entity_longitude"] = 0.0
    
        if Agents.objects.filter(user=self, is_active=True).exists():
            agent = Agents.objects.filter(user=self, is_active=True).first()
            decodeJTW["agent_id"] = f"{agent.id}"
            decodeJTW["is_agent"] = "true"
            # Agents see the Agent panel: their users and their entities.
            from authentication.utils.agents import agent_role

            role = agent_role()
            if role and not any(r.get("value") == role.value for r in roles):
                roles.append(dict(
                    id=str(role.id),
                    cluster=str(role.cluster_id),
                    owner=str(role.owner_id),
                    entity=str(role.entity_id),
                    entity_title=str(role.entity.title),
                    level=role.level,
                    title=role.title,
                    value=role.value,
                ))
            decodeJTW["roles"] = roles
        else:
            decodeJTW["agent_id"] = ""
            decodeJTW["is_agent"] = "false"

        # Onboarders (an agent's stock-take helpers) see the Onboarding screen.
        # Which businesses, and on which days, is checked on every request.
        from authentication.utils.agents import active_onboarder, onboarder_role

        if active_onboarder(self):
            role = onboarder_role()
            if role and not any(r.get("value") == role.value for r in roles):
                roles.append(dict(
                    id=str(role.id),
                    cluster=str(role.cluster_id),
                    owner=str(role.owner_id),
                    entity=str(role.entity_id),
                    entity_title=str(role.entity.title),
                    level=role.level,
                    title=role.title,
                    value=role.value,
                ))
            decodeJTW["is_onboarder"] = "true"
        else:
            decodeJTW["is_onboarder"] = "false"

        # Agent network (network app): the person's one role, and the facts the app checks.
        try:
            from network.services import identity_checks, live_membership, my_super_agent

            m = live_membership(self)
            sa = my_super_agent(self)
            checks = {c["key"]: c["ok"] for c in identity_checks(self)}
            decodeJTW["network_role"] = m.role if m is not None else ""
            decodeJTW["network_status"] = m.status if m is not None else ""
            decodeJTW["network_id"] = str(m.super_agent_id) if m is not None else ""
            decodeJTW["super_agent_status"] = sa.status if sa is not None else ""
            decodeJTW["id_verified"] = "true" if checks.get("iprs") and checks.get("id_front") and checks.get("id_back") else "false"
            decodeJTW["phone_verified"] = "true" if checks.get("phone") else "false"
            decodeJTW["email_verified"] = "true" if checks.get("email") else "false"
            decodeJTW["has_wallet"] = "true" if checks.get("wallet") else "false"
            net_roles = []
            if m is not None and m.role == "FIELD_ASSISTANT" and m.status == "ACTIVE":
                net_roles.append(("FieldAssistant", "FIELD ASSISTANT", "Onboards businesses and counts stock for an agent"))
            if sa is not None:
                net_roles.append(("SuperAgentSuperAdmin", "SUPER AGENT", "Runs a network of agents"))
            if net_roles:
                from authentication.utils.agents import _system_role

                for value, title, desc in net_roles:
                    role = _system_role(value, title, desc) if value == "FieldAssistant" else None
                    if role is not None and not any(r.get("value") == role.value for r in roles):
                        roles.append(dict(id=str(role.id), cluster=str(role.cluster_id), owner=str(role.owner_id), entity=str(role.entity_id),
                                          entity_title=str(role.entity.title), level=role.level, title=role.title, value=role.value))
                    elif value == "SuperAgentSuperAdmin" and not any(r.get("value") == value for r in roles):
                        roles.append(dict(id="", cluster="", owner="", entity=str(sa.entity_id), entity_title=sa.entity.title,
                                          level="ENTITY", title=title, value=value))
                decodeJTW["roles"] = roles
        except Exception as e:  # noqa: BLE001 - never block a sign-in
            create_log("error", f"Network claims for {self.pk}: {e}")

        # Church officials (pastor, secretary, group leader…) see the Church admin menu.
        try:
            from churches.services import is_official

            if is_official(self):
                from authentication.utils.agents import _system_role

                role = _system_role("ChurchOfficial", "CHURCH OFFICIAL", "Helps run a church on WaziPOS")
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 — never block signing in
            pass
        # Charity officers see the Charity console.
        try:
            from charities.services import is_official as is_charity_official

            if is_charity_official(self):
                from authentication.utils.agents import _system_role

                role = _system_role("CharityOfficial", "CHARITY OFFICIAL", "Helps run a charity on WaziPOS")
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 - never block signing in
            pass
        # Farm workers: their tasks, equipment and inputs (Farm → My farm work).
        try:
            from farms.services import is_farm_staff

            if is_farm_staff(self):
                from authentication.utils.agents import _system_role

                role = _system_role("FarmStaff", "FARM STAFF", "Works on a farm: tasks, harvests, inputs and equipment")
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 - never block signing in
            pass
        # Staff of an events organiser check participants in and out (Events → Check-in desk).
        try:
            from events.services import is_event_staff

            if is_event_staff(self):
                from authentication.utils.agents import _system_role

                role = _system_role("EventStaff", "EVENT STAFF", "Checks participants in and out at events")
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 - never block signing in
            pass
        # Sacco officers (chair, treasurer, secretary, officer) see the Sacco console.
        try:
            from saccos.community import is_official as is_sacco_official

            if is_sacco_official(self):
                from authentication.utils.agents import _system_role

                role = _system_role("SaccoOfficial", "SACCO OFFICIAL", "Helps run a sacco's contributions on WaziPOS")
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 - never block signing in
            pass
        # Denomination head office and region admins see the Denomination menu.
        try:
            from churches.denominations import is_denomination_admin, is_region_admin
            from authentication.utils.agents import _system_role

            for value, title, about, holds in (
                ("DenominationAdmin", "DENOMINATION ADMIN", "Runs a church denomination's head office on WaziPOS", is_denomination_admin),
                ("RegionAdmin", "REGION ADMIN", "Runs a region of a church denomination on WaziPOS", is_region_admin),
            ):
                if not holds(self):
                    continue
                role = _system_role(value, title, about)
                if role and not any(r.get("value") == role.value for r in roles):
                    roles.append(dict(
                        id=str(role.id),
                        cluster=str(role.cluster_id),
                        owner=str(role.owner_id),
                        entity=str(role.entity_id),
                        entity_title=str(role.entity.title),
                        level=role.level,
                        title=role.title,
                        value=role.value,
                    ))
        except Exception:  # noqa: BLE001 - never block signing in
            pass
        decodeJTW["roles"] = roles
        decodeJTW["hidden_menus"] = list(self.hidden_menus or [])

        if Employees.objects.filter(user=self, entity=self.entity).exists():
            employee = Employees.objects.filter(user=self, entity=self.entity).first()
            decodeJTW["employment_id"] = f"{employee.id}"
            decodeJTW["employment_entity"] = f"{employee.entity}"
            decodeJTW["employment_entity_title"] = f"{employee.entity.title}"
            if employee.department:
                decodeJTW["employment_department"] = f"{employee.department.id}"
                decodeJTW["employment_department_title"] = f"{employee.department.title}"
                decodeJTW["employment_department_type"] = f"{employee.department.department_type}"
            else:
                decodeJTW["employment_department"] = None
                decodeJTW["employment_department_title"] = None
                decodeJTW["employment_department_type"] = None
        else:
            decodeJTW["employment_id"] = None
            decodeJTW["employment_entity"] = None
            decodeJTW["employment_entity_title"] = None
            decodeJTW["employment_department"] = None
            decodeJTW["employment_department_title"] = None
            decodeJTW["employment_department_type"] = None
            
        # encode
        encoded = jwt.encode(decodeJTW, config("SECRET_KEY"), algorithm="HS256")
        return {"refresh": str(refresh), "access": encoded}
    def authenticate(self, otp):
        """This method authenticates the given otp"""

    #     def verify_otp(secret_key, otp_input):
    # totp = pyotp.TOTP(secret_key)
    # return totp.verify(otp_input)
    
        provided_otp = 0
        try:
            provided_otp = int(otp)
        except:
            return False
        # Here we are using Time Based OTP. The interval is 60 seconds.
        # otp must be provided within this interval or it's invalid
        t = pyotp.TOTP(self.key, interval=300, digits=4)
        return t.verify(provided_otp)


class DependantImages(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    dependant = models.ForeignKey(
        "Dependants",
        related_name="image_dependant",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="uploaded_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    image = models.FileField(upload_to="images")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.dependant.first_name}'s photos"
    class Meta:
        verbose_name_plural="Dependant Images"


class Dependants(models.Model):
    """Dependants under a user wallet. This include family members and other persons under the wallet holder's care"""

    MARITAL_STATUS_CHOICES = Choices( 
        DIVORCED="DIVORCED",
        MARRIED="MARRIED",
        SINGLE="SINGLE",
         UNDERAGE="UNDERAGE",
    )
    GENDER_CHOICES = Choices(
        FEMALE="FEMALE",
        MALE="MALE",
        OTHER="OTHER",
    )
    RELIGION_CHOICES = Choices(
        CATHOLIC="CATHOLIC",
        ISLAM="ISLAM",
        OTHER="OTHER",
        PROTESTANT="PROTESTANT",
    )

    # class GenderChoices(Choices):
    #     FEMALE = 'FEMALE', 'FEMALE'
    #     MALE = 'MALE', 'MALE'
    #     OTHER = 'OTHER', 'OTHER'
    RELATIONSHIP_CHOICES = Choices(
        CHILD="CHILD",
        SELF="SELF",
        SIBLING="SIBLING",
        SPOUSE="SPOUSE",
        PARENT="PARENT",
    )

    class RelationshipsChoices(Choices):
        CHILD = ("CHILD",)
        SELF = ("SELF",)
        SIBLING = ("SIBLING",)
        SPOUSE = ("SPOUSE",)
        PARENT = ("PARENT",)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        Users, related_name="dependant_user", on_delete=models.CASCADE
    )
    first_name = EncryptedNameField(max_length=120)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(
        max_length=120,
    )
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    middle_name = EncryptedNameField(max_length=120, null=True, blank=True)
    middle_name_tokens = models.TextField(blank=True, default="", editable=False)
    images = models.ManyToManyField(DependantImages, related_name="dependant_images")
    identifier_type = models.CharField(
        max_length=50, choices=DOCUMENT_TYPE_CHOICES, default="false"
    )
    identifier_number = models.CharField(max_length=50,null=True, blank=True)
    gender = models.CharField(
        max_length=120,
        choices=GENDER_CHOICES,
    )
    relationship = models.CharField(
        max_length=120, choices=RELATIONSHIP_CHOICES, default="SELF"
    )
    marital_status = models.CharField(
        max_length=120, choices=MARITAL_STATUS_CHOICES,null=True,blank=True
    )
    religion = models.CharField(
        max_length=120, choices=RELIGION_CHOICES,null=True,blank=True
    )
    date_of_birth = models.DateField(null=True, blank=True )
    county = models.ForeignKey(
        Counties, on_delete=models.CASCADE, null=True, blank=True
    )
    sub_county = models.ForeignKey(
        SubCounties, on_delete=models.CASCADE, null=True, blank=True
    )
    location = models.ForeignKey(
        Locations, on_delete=models.CASCADE, null=True, blank=True
    )
    sub_location = models.ForeignKey(
        SubLocations, on_delete=models.CASCADE, null=True, blank=True
    )
    village = models.ForeignKey(
        Villages, on_delete=models.CASCADE, null=True, blank=True
    )
    village_name = models.CharField(
        max_length=256,null=True,blank=True
    )
    location_name = models.CharField(
        max_length=256,null=True,blank=True
    )
    sub_location_name = models.CharField(
        max_length=256,null=True,blank=True
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="dependant_created_by", on_delete=models.CASCADE
    )

    class Meta:
        verbose_name_plural="Dependants"
        # One dependant per name per user is checked in the serializer: names are encrypted
        # (authentication/pii.py), so the database can't compare them.
    def save(self, *args, **kwargs):
        if self.first_name:
            self.first_name = self.first_name.upper()
        if self.last_name:
            self.last_name = self.last_name.upper()
        if self.gender:
            self.gender = self.gender.upper()
        super(Dependants, self).save(*args, **kwargs)

    def __str__(self):
        if self.first_name==self.user.first_name and  self.last_name==self.user.last_name:
            return f"{self.user.first_name} {self.user.last_name}"
        else:
            return f"{self.first_name} {self.last_name} c/o {self.user.first_name} {self.user.last_name}"

    # @receiver(post_save, sender=Users)
    # def create_dependants_model(sender, instance, created, **kwargs):
    #     if created and instance.user_type == UserTypeOptions.User:
    #         if not instance.is_staff:
    #             Dependants.objects.create(
    #                 owner=instance,
    #                 user=instance,
    #                 first_name=instance.first_name,
    #                 last_name=instance.last_name,
    #                 date_of_birth=instance.date_of_birth,
    #                 gender=instance.gender,
    #                 relationship="SELF",
    #             )
    #         else:
    #             return
    #     else:
    #         return

class DepartmentTypeOptions(models.TextChoices):
    CLINIC = "CLINIC", _("CLINIC")
    LABORATORY = "LABORATORY", _("LABORATORY")
    NUTRITION = "NUTRITION", _("NUTRITION")
    PHYSIOTHERAPY = "PHYSIOTHERAPY", _("PHYSIOTHERAPY")
    PHARMACY = "PHARMACY", _("PHARMACY")
    RADIOLOGY = "RADIOLOGY", _("RADIOLOGY")
    OUTPATIENT = "OUTPATIENT", _("OUTPATIENT")
    OTHER = "OTHER", _("OTHER")
    WARD = "WARD", _("WARD")
class Departments(EntityRelatedModel):

    """Entity departments"""

    title = models.CharField(max_length=100)

    department_type = models.CharField(
            verbose_name=_("Department Type"),
            choices=DepartmentTypeOptions.choices,
            max_length=100,
            default="", null=True, blank=True

        )
    description = models.TextField(max_length=100, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="department_owner", on_delete=models.CASCADE
    )

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        super(Departments, self).save(*args, **kwargs)

    class Meta:
        unique_together = ("entity", "title")


# class EntityFollowers(EntityRelatedModel):

#     """Entity followers"""
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)
#     is_active = models.CharField(
#         max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
#     )
#     follower = models.ForeignKey(
#         Users, related_name="entity_follower", on_delete=models.CASCADE
#     )

#     class Meta:
#         unique_together = ("entity", "follower")

#     def __str__(self):
#         return f"{self.follower.first_name} {self.follower.last_name} follows {self.entity.title} since {self.created}"




class PrimaryCertificates(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    primary_school = models.ForeignKey(
        "PrimarySchools",
        related_name="academic_certificate_primary_school",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="primary_certificate_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    certificate = models.FileField(upload_to="certificate")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name} {self.owner.last_name}'s primary school certificate"


class PrimarySchools(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    primary_certificates = models.ManyToManyField(
        PrimaryCertificates, related_name="primary_certificates"
    )
    school_title = models.CharField(max_length=255, unique=True)
    start = models.DateField()
    end = models.DateField()
    marks_attained = models.IntegerField(default=0)
    marks_possible = models.IntegerField(default=0)
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="primary_certificate_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="primary_school_attendee", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.owner.first_name} {self.owner.last_name} -  {self.cadre.title}"


class SecondaryCertificates(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    secondary_school = models.ForeignKey(
        "SecondarySchools",
        related_name="academic_certificate_secondary_school",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        "Users", related_name="secondary_certificate_owner", on_delete=models.CASCADE
    )
    certificate = models.FileField(upload_to="certificate")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name} {self.owner.last_name}'s secondary school certificate"


class SecondarySchools(models.Model):
    SECONDARY_GRADES = (
        ("-", "-"),
        ("A", "A"),
        ("A", "A"),
        ("A-", "A-"),
        ("B+", "B+"),
        ("B", "B"),
        ("B-", "B-"),
        ("C+", "C+"),
        ("C", "C"),
        ("C-", "C-"),
        ("D+", "D+"),
        ("D", "D"),
        ("D-", "D-"),
        ("E", "E"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    secondary_certificates = models.ManyToManyField(
        SecondaryCertificates,
        related_name="secondary_certificates",
    )
    school_title = models.CharField(max_length=255, unique=True)
    start = models.DateField()
    end = models.DateField()
    grade_attained = models.CharField(max_length=50, choices=SECONDARY_GRADES)
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="secondary_education_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="secondary_school_attendee", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.owner.first_name} {self.owner.last_name} -  {self.cadre.title}"


# Colleges attended


class CollegeTranscripts(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    college = models.ForeignKey(
        "Colleges",
        related_name="college_transcript_college",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="college_transcript_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    transcript = models.FileField(upload_to="transcript")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name} {self.owner.last_name}'s college diploma transcript"


class Colleges(models.Model):
    CERTIFICATE_TYPE = (
        ("CERTIFICATE", "CERTIFICATE"),
        ("DIPLOMA", "DIPLOMA"),
        ("HIGHER DIPLOMA", "HIGHER DIPLOMA"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    college_transcripts = models.ManyToManyField(
        CollegeTranscripts, related_name="college_transcripts"
    )
    college_title = models.CharField(max_length=255)
    start = models.DateField()
    end = models.DateField()
    certificate_title = models.CharField(max_length=255, null=True, blank=True)
    certificate_type = models.CharField(max_length=255, choices=CERTIFICATE_TYPE)
    grade_attained = models.CharField(max_length=100, blank=True)
    gpa_attained = models.CharField(max_length=100, null=True)
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="college_attendance_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="college_attendee", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.owner.first_name} {self.owner.last_name} -  {self.cadre.title}"


# Universities attended


class UniversityTranscripts(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    university = models.ForeignKey(
        "Universities",
        related_name="university_transcript_university",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="university_transcript_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    transcript = models.FileField(upload_to="transcript")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name} {self.owner.last_name}'s university degree transcript"


class Universities(models.Model):
    DEGREE_TYPES = (
        ("BACHELORS", "BACHELORS"),
        ("GRADUATE DIPLOMA", "GRADUATE DIPLOMA"),
        ("MASTERS", "MASTERS"),
        ("DOCTORATE", "DOCTORATE"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    university_transcripts = models.ManyToManyField(
        UniversityTranscripts, related_name="university_transcripts"
    )
    university_title = models.CharField(max_length=255)
    start = models.DateField()
    end = models.DateField()
    grade_attained = models.CharField(max_length=100, null=True, blank=True)
    gpa_attained = models.CharField(max_length=100, null=True, blank=True)
    degree_title = models.CharField(max_length=255, null=True, blank=True)
    degree_type = models.CharField(max_length=100, choices=DEGREE_TYPES)
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="university_attendance_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="university_attendee", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.owner.first_name} {self.owner.last_name} -  {self.cadre.title}"


# Employment history


class EmploymentTestimonials(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    employment = models.ForeignKey(
        "Employments",
        related_name="employment_testimonials_employment",
        on_delete=models.CASCADE,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="employment_testimonials_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    testimonial = models.FileField(upload_to="testimonial")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name} {self.owner.last_name}'s university degree transcript"


class Employments(models.Model):
    EMPLOYMENT_TYPES = (
        ("INTERNSHIP", "INTERNSHIP"),
        ("CONTRACTUAL", "CONTRACTUAL"),
        ("PERMANENT", "PERMANENT"),
        ("LOCUM", "LOCUM"),
        ("CONSULTANCY", "CONSULTANCY"),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    employment_testimonials = models.ManyToManyField(
        EmploymentTestimonials,
    )
    employer_title = models.CharField(max_length=255)
    start = models.DateField()
    end = models.DateField(null=True, blank=True)
    position_title = models.CharField(max_length=100, null=True, blank=True)
    comment = models.TextField(max_length=100, null=True, blank=True)
    employment_type = models.CharField(max_length=100, choices=EMPLOYMENT_TYPES)
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="employment_entry_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="employment_owner", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.employer_title} -  {self.position_title}"


class Referees(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    salutation = models.CharField(
        max_length=100,
    )
    first_name = EncryptedNameField(max_length=100)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=100)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    phone = EncryptedPhoneField(max_length=100)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    email = EncryptedEmailField(max_length=100)
    email_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    position = models.CharField(
        max_length=100,
    )
    institution = models.CharField(
        max_length=100,
    )
    box = models.CharField(
        max_length=100,
    )
    code = models.CharField(
        max_length=100,
    )
    town = models.CharField(
        max_length=100,
    )
    # country = CountryField(
    #     verbose_name=_("Country"), default="KE", blank=False, null=False
    # )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(Users, related_name="referee", on_delete=models.CASCADE)

    def __str__(self) -> str:
        return f"{self.first_name} -  {self.last_name}"


class IdentityDocuments(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(
        "Profiles",
        related_name="document_profile",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="document_uploader",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    document = models.FileField(upload_to="profile_documents")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name}'s photos"


class ProfilePhotos(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profile = models.ForeignKey(
        "Profiles",
        related_name="photo_profile",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        "Users",
        related_name="photo_uploader",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    photo = StdImageField(
        upload_to="profile_photos",
        variations={
            "medium": (300, 200),
        },
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.owner.first_name}'s photos"


class Profiles(models.Model):
    GENDER_CHOICES = (("Male", "Male"), ("Female", "Female"), ("Other", "Other"))
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    documents = models.ManyToManyField(
        IdentityDocuments,
        related_name="documents",
    )
    photos = models.ManyToManyField(
        ProfilePhotos,
        related_name="photos",
    )
    biography = models.TextField(null=True, blank=True)
    current_address = models.TextField(null=True, blank=True)
    permanent_address = models.TextField(null=True, blank=True)
    gender = models.CharField(max_length=120, choices=GENDER_CHOICES)
    is_active = models.BooleanField(default=True)
    is_available = models.BooleanField(default=True)
    is_verified = models.BooleanField(default=False)
    is_cadre_updated = models.BooleanField(default=False)
    is_searchable = models.BooleanField(default=False)
    cadre = models.ForeignKey(Cadres, on_delete=models.CASCADE, null=True, blank=True)
    primary_schools = ManyToManyField(
        PrimarySchools, related_name="primary_schools", blank=True
    )
    secondary_schools = ManyToManyField(
        SecondarySchools, related_name="secondary_schools", blank=True
    )
    colleges = ManyToManyField(Colleges, related_name="colleges", blank=True)
    universities = ManyToManyField(
        Universities, related_name="universities", blank=True
    )
    employments = ManyToManyField(Employments, related_name="employments", blank=True)
    verified_by = models.ForeignKey(
        Users,
        related_name="profile_verified_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.OneToOneField(
        Users, related_name="profile_user", on_delete=models.CASCADE
    )

    def __str__(self) -> str:
        return f"{self.owner.first_name} {self.owner.last_name} -  {self.cadre.title}"


def profile_images(instance, filename):
    title = instance.title
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename


def user_licences(instance, filename):
    title = instance.owner.email
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename


def dependant_images(instance, filename):
    title = instance.title
    slug = slugify(title)
    basename, file_extension = filename.split(".")
    new_filename = "%s-%s.%s" % (slug, instance.id, file_extension)
    return new_filename

class Document(models.TextChoices):
    FARE = "Fare", _("Fare")
    GENERAL = "General", _("General")
    INVOICE = "Invoice", _("Invoice")
    ORDER = "Order", _("Order")
    PAYMENT = "Payment", _("Payment")
    SETTLEMENT = "Settlement", _("Settlement")
    TICKET = "Ticket", _("Ticket")
  

class DocumentNumbers(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Document Numbers"
    reference_number = models.CharField(max_length=10, null=True, blank=True)
    document_number = models.CharField(max_length=15,null=True,blank=True)

    owner = models.ForeignKey(
        Users, related_name="document_number_owner", on_delete=models.CASCADE
    )
    document = models.CharField(
        verbose_name=_("Document"),
        choices=Document.choices,
        default=Document.GENERAL,
        max_length=20,
    )
    is_used = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    def __str__(self) -> str:
        return self.document_number
    def save(self, *args, **kwargs):
        if self.document_number:
            self.document_number = self.document_number.upper()
        if self.document:
            self.document = self.document.upper()
  
        super(DocumentNumbers, self).save(*args, **kwargs)

    class Meta:
        unique_together = ("reference_number", "owner", "entity")
    

class ReferenceNumbers(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Reference Numbers"
    reference_number = models.CharField(max_length=24)

    owner = models.ForeignKey(
        Users, related_name="reference_number_user", on_delete=models.CASCADE
    )
    is_used = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class YearLetters(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Year Letters"
    year = models.CharField(max_length=4)
    letter = models.CharField(max_length=4)

    owner = models.ForeignKey(
        Users, related_name="year_letter_owner", on_delete=models.CASCADE
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class PasswordResets(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Password Resets"

    user = models.ForeignKey(
        Users, related_name="password_reset_user", on_delete=models.CASCADE
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)




class ContactConsent(models.Model):
    """
    A person's consent ("handshake") to SMS and calls from WaziPOS vendors and
    their staff on one phone number: a one-time code sent by SMS, confirmed by
    the person (entering it, or reading it to the staff member registering them).
    """

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Waiting for the code")
        CONFIRMED = "CONFIRMED", _("Consent given")
        REVOKED = "REVOKED", _("Replaced / withdrawn")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("Users", related_name="contact_consents", on_delete=models.CASCADE)
    phone = EncryptedPhoneField(max_length=32)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    code_hash = models.CharField(max_length=128)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    expires_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    sms_sent_at = models.DateTimeField(null=True, blank=True)
    sms_error = models.CharField(max_length=255, null=True, blank=True)
    requested_by = models.ForeignKey(
        "Users", related_name="consents_requested", on_delete=models.SET_NULL, null=True, blank=True
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    # USER = the person entered it; STAFF = they read it to the staff member.
    confirmed_via = models.CharField(max_length=10, null=True, blank=True)
    confirmed_by = models.ForeignKey(
        "Users", related_name="consents_confirmed", on_delete=models.SET_NULL, null=True, blank=True
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Contact consents"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.phone} ({self.status})"


class UserPhones(models.Model):
    """
    A person's ADDITIONAL phone numbers (the account phone stays on Users.phone).
    Each is proved with its own SMS code before it can be used, e.g. to open the
    person's WaziPOS wallet on it. A confirmed number belongs to one person only.
    Service: authentication/utils/extra_phones.py.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("Users", related_name="extra_phones", on_delete=models.CASCADE)
    phone = EncryptedPhoneField(max_length=32)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    label = models.CharField(max_length=40, blank=True, default="")
    code_hash = models.CharField(max_length=128, blank=True, default="")
    code_expires_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    sms_sent_at = models.DateTimeField(null=True, blank=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "User additional phones"
        ordering = ["created"]
        constraints = [models.UniqueConstraint(fields=["user", "phone_hash"], name="uniq_user_extra_phone")]

    def __str__(self):
        return f"{self.user_id} extra phone ({'confirmed' if self.verified_at else 'unconfirmed'})"


class UserPhoneOtpLogs(models.Model):
    """
    Every OTP event for an additional phone number (authentication.UserPhones):
    code sent / not sent, wrong code, expired, locked, confirmed, number removed,
    wallet opened on it. Kept even when the number is removed. The code itself is
    never stored here.
    """

    class Event(models.TextChoices):
        SENT = "SENT", _("Code sent")
        SEND_FAILED = "SEND_FAILED", _("Code not sent")
        CONFIRMED = "CONFIRMED", _("Confirmed")
        WRONG_CODE = "WRONG_CODE", _("Wrong code")
        EXPIRED = "EXPIRED", _("Code expired")
        LOCKED = "LOCKED", _("Too many wrong codes")
        REFUSED = "REFUSED", _("Number belongs to someone else")
        REMOVED = "REMOVED", _("Number removed")
        WALLET_OPENED = "WALLET_OPENED", _("Wallet opened on it")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("Users", related_name="phone_otp_logs", on_delete=models.CASCADE)
    user_phone = models.ForeignKey(UserPhones, related_name="otp_logs", null=True, blank=True, on_delete=models.SET_NULL)
    phone = EncryptedPhoneField(max_length=32)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    event = models.CharField(max_length=20, choices=Event.choices, db_index=True)
    detail = models.CharField(max_length=255, blank=True, default="")
    ip = models.GenericIPAddressField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name_plural = "User phone OTP logs"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.user_id} {self.event} {self.created:%Y-%m-%d %H:%M}"


# ---------------------------------------------------------------- access logs

from django.utils import timezone as django_timezone  # noqa: E402  (this module's `timezone` is datetime's)


class AccessLogs(models.Model):
    """
    One request to the API (api.wazipos.co.ke). Written in batches by
    core.access_log.AccessLogMiddleware, streamed live to admins over
    ws/authentication/access-logs/ and shown under Admin -> Access logs.

    - Not signed in: only the IP and the endpoint (method + path) are kept,
      with the outcome (status, time taken).
    - Signed in: also the user and business, the backend app the request
      reached, the full URL (secrets in the query string redacted), the
      "action" of command endpoints, where it came from (web, Android or iOS
      app, a script) and the screen of our app it was sent from.

    Request bodies and tokens are never stored.
    """

    class Source(models.TextChoices):
        WEB = "WEB", _("Web browser")
        DESKTOP = "DESKTOP", _("Desktop app")
        ANDROID = "ANDROID", _("Android app")
        IOS = "IOS", _("iOS app")
        SCRIPT = "SCRIPT", _("Script / API client")
        UNKNOWN = "UNKNOWN", _("Unknown")

    # Stated outright (same column Django made automatically), so no W042.
    id = models.AutoField(primary_key=True)
    created = models.DateTimeField(default=django_timezone.now, db_index=True)
    ip = models.GenericIPAddressField(db_index=True)
    method = models.CharField(max_length=8)
    endpoint = models.CharField(max_length=300)
    status_code = models.PositiveSmallIntegerField(default=0)
    duration_ms = models.PositiveIntegerField(default=0)

    # Signed-in requests only.
    user = models.ForeignKey(
        "Users", null=True, blank=True, on_delete=models.SET_NULL, related_name="access_logs",
    )
    app = models.CharField(max_length=60, blank=True, default="", db_index=True)
    url = models.CharField(max_length=500, blank=True, default="")
    action = models.CharField(max_length=120, blank=True, default="", db_index=True)
    source = models.CharField(max_length=10, choices=Source.choices, blank=True, default="", db_index=True)
    client_route = models.CharField(max_length=200, blank=True, default="")
    user_agent = models.CharField(max_length=300, blank=True, default="")
    # Snapshots, so a log line still reads right after the user changes or is deleted.
    user_label = models.CharField(max_length=200, blank=True, default="")
    entity_ref = models.CharField(max_length=64, blank=True, default="")
    entity_title = models.CharField(max_length=200, blank=True, default="")

    class Meta:
        verbose_name = "Access log"
        verbose_name_plural = "Access logs"
        ordering = ["-created"]
        indexes = [
            models.Index(fields=["ip", "created"]),
            models.Index(fields=["user", "created"]),
        ]

    def __str__(self):
        return f"{self.created:%Y-%m-%d %H:%M:%S} {self.ip} {self.method} {self.endpoint} {self.status_code}"


class AgentCommissions(models.Model):
    """
    An agent's share of one subscription payment by an entity they brought in.
    Written once per successful SubscriptionPayment (subscriptions/tasks.py ->
    authentication.utils.agents.record_subscription_commission), using the
    agent's commission_percentage at that moment. The rest is the platform's.
    """

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Owed to the agent")
        PAID = "PAID", _("Paid out")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    agent = models.ForeignKey(Agents, related_name="commissions", on_delete=models.PROTECT)
    entity = models.ForeignKey("Entities", related_name="agent_commissions", on_delete=models.PROTECT)
    subscription_payment = models.OneToOneField(
        "subscriptions.SubscriptionPayment", related_name="agent_commission", on_delete=models.PROTECT,
    )
    payment_amount = models.DecimalField(max_digits=12, decimal_places=2)
    percentage = models.DecimalField(max_digits=5, decimal_places=2)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    platform_amount = models.DecimalField(max_digits=12, decimal_places=2)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    paid_by = models.ForeignKey(
        "Users", related_name="agent_commissions_paid", null=True, blank=True, on_delete=models.SET_NULL,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Agent commission"
        verbose_name_plural = "Agent commissions"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.agent} {self.amount} ({self.percentage}% of {self.payment_amount})"


class AgentOnboarders(models.Model):
    """
    A person who works under an agent, helping new retailers and wholesalers
    onboard — e.g. counting stock to create the initial inventory. Must be a
    user the agent registered, with a phone, a real email, an ID / passport
    number and an uploaded identity document
    (authentication.utils.agents.onboarder_missing).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    agent = models.ForeignKey(Agents, related_name="onboarders", on_delete=models.CASCADE)
    user = models.OneToOneField("Users", related_name="onboarder_profile", on_delete=models.CASCADE)
    is_active = models.BooleanField(default=True)
    # Set when the agent is blacklisted; only lifting the agent's blacklist clears it.
    is_blacklisted = models.BooleanField(default=False, db_index=True)
    blacklisted_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Agent onboarder"
        verbose_name_plural = "Agent onboarders"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.user} (agent {self.agent_id})"


class EntityOnboardings(models.Model):
    """
    What an agent agreed with a business they registered:
    - the negotiated monthly subscription (also written to Entities.monthly_subscription;
      the agent's commission is their percentage of each payment of it),
    - whether it starts on welcome tokens (free, valid a month) or pays right away,
    - optional stock-take help to build the first inventory: how many people,
      what each is paid per day, for how many days, and which onboarders go.
    """

    class Start(models.TextChoices):
        WELCOME = "WELCOME", _("Welcome tokens (free, valid a month)")
        PAY_NOW = "PAY_NOW", _("Pays the subscription right away")

    class StockTakeStatus(models.TextChoices):
        NOT_NEEDED = "NOT_NEEDED", _("No stock-take help")
        PLANNED = "PLANNED", _("Planned")
        IN_PROGRESS = "IN_PROGRESS", _("In progress")
        DONE = "DONE", _("Done")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.OneToOneField("Entities", related_name="onboarding", on_delete=models.CASCADE)
    agent = models.ForeignKey(Agents, related_name="onboardings", on_delete=models.PROTECT)
    monthly_subscription = models.DecimalField(max_digits=10, decimal_places=2)
    subscription_start = models.CharField(max_length=10, choices=Start.choices, default=Start.WELCOME)
    stock_take_help = models.BooleanField(default=False)
    stock_take_persons = models.PositiveSmallIntegerField(default=0)
    stock_take_daily_rate = models.DecimalField(max_digits=10, decimal_places=2, default=0, help_text="Paid per person per day")
    stock_take_days = models.PositiveSmallIntegerField(default=0)
    stock_take_status = models.CharField(max_length=12, choices=StockTakeStatus.choices, default=StockTakeStatus.NOT_NEEDED)
    onboarders = models.ManyToManyField(AgentOnboarders, related_name="stock_takes", blank=True)
    # The days the onboarders may work on this business (inclusive). Outside them —
    # or once the stock take is DONE — their access ends until the agent changes
    # the dates. During them they can only create receipts (authentication/onboarders.py).
    onboarder_access_from = models.DateField(null=True, blank=True)
    onboarder_access_to = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Entity onboarding"
        verbose_name_plural = "Entity onboardings"
        ordering = ["-created"]

    @property
    def stock_take_total(self):
        if not self.stock_take_help:
            return 0
        return self.stock_take_persons * self.stock_take_daily_rate * self.stock_take_days

    def __str__(self):
        return f"{self.entity} via agent {self.agent_id}"


# ---------------------------------------------------------------- sign-in sessions

class UserSessions(models.Model):
    """
    One signed-in device. An account may be signed in on ONE device at a time:
    signing in elsewhere ends the other session (end_reason REPLACED) and emails
    the account holder with a "this wasn't me" link. Every access token carries
    the session id as the "sid" claim; authentication.session_auth refuses
    tokens whose session has ended. See authentication/utils/sessions.py.
    """

    class EndReason(models.TextChoices):
        LOGOUT = "LOGOUT", _("Signed out")
        REPLACED = "REPLACED", _("Signed in on another device")
        REVOKED = "REVOKED", _("Signed out from another device")
        REPORTED = "REPORTED", _("Reported as not the account holder")
        ADMIN = "ADMIN", _("Signed out by WaziPOS")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("Users", on_delete=models.CASCADE, related_name="sign_in_sessions")
    source = models.CharField(max_length=10, blank=True, default="")  # WEB | DESKTOP | ANDROID | IOS | SCRIPT | UNKNOWN
    device = models.CharField(max_length=120, blank=True, default="")
    user_agent = models.CharField(max_length=300, blank=True, default="")
    ip = models.GenericIPAddressField(null=True, blank=True)
    via = models.CharField(max_length=120, blank=True, default="")  # the endpoint that signed in
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True, db_index=True)
    end_reason = models.CharField(max_length=10, choices=EndReason.choices, blank=True, default="")
    ended_ip = models.GenericIPAddressField(null=True, blank=True)
    replaced_by = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="replaced")
    # The WaziPOS desktop app's own id for the computer (X-Device-Id), the same whoever signs in:
    # a business's admin may approve it as the shop desktop (ShopDevices).
    device_id = models.CharField(max_length=64, blank=True, default="", db_index=True)
    # Work this device last reported as not yet sent (authentication/utils/unsent_alerts.py),
    # the business it was for, and when its admins were told.
    unsent_total = models.PositiveIntegerField(default=0)
    unsent_items = models.JSONField(default=list, blank=True)
    unsent_reported_at = models.DateTimeField(null=True, blank=True)
    unsent_entity = models.ForeignKey("Entities", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    unsent_alerted_at = models.DateTimeField(null=True, blank=True)
    unsent_gone_alerted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Sign-in session"
        verbose_name_plural = "Sign-in sessions"
        ordering = ["-created"]
        indexes = [models.Index(fields=["user", "ended_at"])]

    @property
    def is_active(self):
        return self.ended_at is None


class ShopDevices(models.Model):
    """
    A desktop the business's admin approved as its shop device (by the WaziPOS desktop app's
    device id). Besides the admin's own device it is the only one that works offline, and with
    no tokens it keeps taking cash sales on the device (sent once tokens are bought); every other
    staff device works only online and only while the business has tokens
    (billing.services.can_work_offline / sign_in_problem). Removing it sets revoked_at.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.ForeignKey("Entities", on_delete=models.CASCADE, related_name="shop_devices")
    device_id = models.CharField(max_length=64, db_index=True)
    label = models.CharField(max_length=120, blank=True, default="")
    approved_by = models.ForeignKey("Users", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey("Users", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        verbose_name = "Shop desktop"
        verbose_name_plural = "Shop desktops"
        ordering = ["-created"]

    def __str__(self):
        return f"{self.entity_id} {self.label or self.device_id}"

    def __str__(self):
        return f"{self.user_id} on {self.device or self.source or 'unknown device'} ({'active' if self.is_active else self.end_reason})"


class SystemSettings(models.Model):
    """
    System-wide constants the system super admin tunes without a release (commissions, bonuses,
    payout cycle, prices...). Secrets and server settings stay in backend/.env. The registry of
    keys, types, defaults and bounds is authentication/system_settings.py; a key with no row uses
    its default. Every change is confirmed with an SMS OTP and kept in SystemSettingChanges.
    """

    key = models.CharField(max_length=80, primary_key=True)
    value = models.JSONField(null=True, blank=True)
    updated_by = models.ForeignKey("Users", related_name="system_settings_changed", on_delete=models.SET_NULL, null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "System setting"
        verbose_name_plural = "System settings"

    def __str__(self):
        return f"{self.key} = {self.value!r}"


class SystemSettingChanges(models.Model):
    """History of SystemSettings: who changed what from what, when, and why."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.CharField(max_length=80, db_index=True)
    old_value = models.JSONField(null=True, blank=True)
    new_value = models.JSONField(null=True, blank=True)
    reason = models.CharField(max_length=300, blank=True, default="")
    changed_by = models.ForeignKey("Users", related_name="system_setting_changes", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created"]
        verbose_name = "System setting change"
        verbose_name_plural = "System setting changes"


class SystemSettingOtps(models.Model):
    """The SMS code that confirms a settings change (hash only; one live code per user)."""

    user = models.OneToOneField("Users", related_name="system_setting_otp", on_delete=models.CASCADE, primary_key=True)
    code_hash = models.CharField(max_length=256)
    expires = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    sent_at = models.DateTimeField(auto_now=True)
