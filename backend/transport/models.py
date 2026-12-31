from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
from django.db import models
from core.models import EntityRelatedModel
from network.storage import private_storage
from authentication.models import  Users, Countries, Entities, DocumentNumbers,Roles
from django.utils.translation import gettext_lazy as _
from django.core.files import File                  
from io import BytesIO
from PIL import Image
from django.utils.text import slugify
from authentication.models import  Counties,Towns
from django.contrib.gis.db import models as gis_model
from authentication.models import Agents
from django.db.models.signals import post_save
from django.dispatch import receiver
from channels.layers import get_channel_layer
from asgiref.sync import async_to_sync
from utils.logging import create_log
import json
from uuid import UUID
from django_advance_thumbnail import AdvanceThumbnailField

class UUIDEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, UUID):
            # if the obj is uuid, we simply return the value of uuid
            return obj.hex
        return json.JSONEncoder.default(self, obj)
    
TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)
class StatusOptions(models.TextChoices):
    INITIATED = "INITIATED", _("INITIATED")
    SUCCESS = "SUCCESS", _("SUCCESS")
    FAILED = "FAILED", _("FAILED")
    PENDING = "PENDING", _("PENDING")
    SETTLED = "SETTLED", _("SETTLED")
    
class OperationRoutes(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco Routes"

    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="operation_route_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    morning_peak_start = models.TimeField(auto_now=False, auto_now_add=False,null=True,blank=True)
    morning_peak_end = models.TimeField(auto_now=False, auto_now_add=False,null=True,blank=True)
    evening_peak_start = models.TimeField(auto_now=False, auto_now_add=False,null=True,blank=True)
    evening_peak_end = models.TimeField(auto_now=False, auto_now_add=False,null=True,blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(OperationRoutes, self).save(*args, **kwargs)

    def __str__(self):
        return self.title


class Destinations(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Route Destinations"
        unique_together=("entity","route","destination_from","destination_to")

    route = models.ForeignKey(
        OperationRoutes,
        related_name="destination_route",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    fare = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    is_route_start = models.BooleanField(default=False)
    is_route_end = models.BooleanField(default=False)
    fare_peak = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    destination_from = models.CharField(max_length=256, null=True, blank=True)
    destination_to = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=48, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="destination_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        self.title = self.destination_from + " - " + self.destination_to
        self.title = self.title.upper()
        self.destination_from = self.destination_from.upper()
        self.destination_to = self.destination_to.upper()
        super(Destinations, self).save(*args, **kwargs)

    def __str__(self):
        return self.title

class SaccoPersonnelTypeOptions(models.TextChoices):
    # Employees of the sacco / company (also an Employees row when added via
    # employees/express.py): administrator, driver, conductor, mechanic, booking
    # assistant, ticket inspector, loader. Not employees: bodaboda riders, members, investors.
    ADMINISTRATOR = "ADMINISTRATOR", _("ADMINISTRATOR")
    BODABODA = "BODABODA", _("BODABODA")
    BOOKING_ASSISTANT = "BOOKING_ASSISTANT", _("BOOKING ASSISTANT")
    CONDUCTOR = "CONDUCTOR", _("CONDUCTOR")
    DRIVER = "DRIVER", _("DRIVER")
    INVESTOR = "INVESTOR", _("INVESTOR")
    LOADER = "LOADER", _("LOADER")
    MECHANIC = "MECHANIC", _("MECHANIC")
    MEMBER = "MEMBER", _("MEMBER")
    TICKET_INSPECTOR = "TICKET_INSPECTOR", _("TICKET INSPECTOR")


class SaccoPersonnelTenureOptions(models.TextChoices):
   
    CONTRACTUAL = "CONTRACTUAL", _("CONTRACTUAL")
    INTERN = "INTERNSHIP", _("INTERNSHIP")
    TEMPORARY = "TEMPORARY", _("TEMPORARY")
    PERMANENT = "PERMANENT", _("PERMANENT")

class SaccoPersonnel(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco Personnel"

    personnel_type = models.CharField(
        verbose_name=_("Personnel Type"),
        choices=SaccoPersonnelTypeOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    roles = models.ManyToManyField(
        Roles,
        blank=True,
    )
    tenure = models.CharField(
        verbose_name=_("Tenure"),
        choices=SaccoPersonnelTenureOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    user = models.ForeignKey(
        Users,
        related_name="vehicle_collection_account_psp",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        Users,
        related_name="sacco_personnel_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    agent = models.ForeignKey(
        Agents,
        related_name="sacco_personnel_agent",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    house_allowance = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    basic_salary = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    hire_date = models.DateField()
    retire_date = models.DateField()
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"{self.user.first_name} {self.user.last_name}"


# Crew members' wallets are their personal wallets: payments.JambopayAccounts kind PERSONAL.


class SaccoSettlementAccount(EntityRelatedModel):
    """Sacco settlement account. This can be settlements to wholesaler bank accounts, wallets and paybills"""
 
    psp = models.ForeignKey("payments.PaymentServicesProvider", on_delete=models.CASCADE)
    currency = models.CharField(max_length=56, null=True, blank=True)
    account_number = models.CharField(max_length=56)
    account_name = models.CharField(max_length=256)
    account_phone_number = models.CharField(max_length=56)
    description = models.TextField( null=True,blank=True)
    administrator = models.ForeignKey(SaccoPersonnel, on_delete=models.CASCADE)
    owner = models.ForeignKey(
        Users,
        related_name="sacco_settlement_account_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    is_verified = models.BooleanField(default=False)
    verified_by = models.ForeignKey(
        Users,
        related_name="sacco_settlement_account_verifier",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together=("entity","account_name")
        verbose_name_plural="Sacco Settlement Accounts"
        
    def __str__(self) -> str:
        return f"{self.account_number} - {self.account_name}"

class ScheduleOptions(models.TextChoices):
    ANNUALY = "ANNUALLY", _("ANNUALLY")
    DAILY = "DAILY", _("DAILY")
    MONTHLY = "MONTHLY", _("MONTHLY")
    ONCE = "ONCE", _("ONCE")
    WEEKLY = "WEEKLY", _("WEEKLY")
    
def subscription_image_upload_to(instance, filename):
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


class SubscriptionBanners(EntityRelatedModel):
    """Model for uploading subscription image"""

    subscription = models.ForeignKey(
        "SaccoSubscription", related_name="sacco_subscription_banners", on_delete=models.CASCADE
    )
    banner = models.ImageField(upload_to=subscription_image_upload_to)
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
        super(SubscriptionBanners, self).save(*args, **kwargs)

    def __str__(self):
        return self.subscription.title
        

class SaccoSubscription(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco Subscriptions"

    title = models.CharField(max_length=256,)
    banking_partner= models.ForeignKey("payments.PaymentServicesProvider",related_name="subscription_banking_partner", on_delete=models.CASCADE,null=True, blank=True)
    product_partner= models.ForeignKey(Entities,related_name="subscription_product_partner", on_delete=models.CASCADE,null=True, blank=True)
    sacco_settlement_account = models.ForeignKey(SaccoSettlementAccount, on_delete=models.CASCADE,null=True, blank=True)
    principal_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    interest_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    repayment_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    interest_rate = models.DecimalField(max_digits=6, decimal_places=2, default=0.00)
    schedule_duration = models.IntegerField(default=1)
    description = models.CharField(max_length=48, null=True, blank=True)
    per_crew = models.CharField(
        max_length=10, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    owner = models.ForeignKey(
        Users,
        related_name="sacco_subscription_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    banners = models.ManyToManyField(SubscriptionBanners, related_name="banners", blank=True)
    schedule = models.CharField(
        verbose_name=_("Schedule"),
        choices=ScheduleOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(SaccoSubscription, self).save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.title}"


class Charges(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Route Charges"
        unique_together =("entity","destination","title")

    destination = models.ForeignKey(
        Destinations,
        related_name="destination_charge",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    description = models.CharField(max_length=48, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="charge_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(Charges, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} - {self.price}"


class VehicleType(models.TextChoices):
    Bodaboda = "Bodaboda", _("Bodaboda")
    Bus = "Bus", _("Bus")
    Matatu = "Matatu", _("Matatu")
    Shuttle = "Shuttle", _("Shuttle")
    Taxi = "Taxi", _("Taxi")
    Tuktuk = "Tuktuk", _("Tuktuk")
    # Goods, not passengers (transport/utils/goods_vehicles.py)
    Pickup = "Pickup", _("Pickup")
    Van = "Van", _("Van")
    Lorry = "Lorry", _("Lorry")
    Tipper = "Tipper", _("Tipper")
    Trailer = "Trailer", _("Trailer")

class ServiceScope(models.TextChoices):
    """Where a vehicle operates. Intracity vehicles must have a Vehicle Collection Account."""

    INTRACITY = "INTRACITY", _("Intracity (within a town)")
    INTERCITY = "INTERCITY", _("Intercity (between towns)")


class Vehicles(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Vehicles"
        # REPLACED 2026-12-31 (pickups and lorries): owners without a business share the default entity,
        # so a vehicle sold from one to another is there twice, only once on the road.
        # unique_together=("entity", "registration")
        constraints = [
            models.UniqueConstraint(fields=["entity", "registration"], condition=models.Q(is_active="true"), name="one_active_plate_per_entity"),
        ]
    routes = models.ManyToManyField(OperationRoutes,blank=True)
    vehicle_type = models.CharField(
        verbose_name=_("Vehicle Type"),
        choices=VehicleType.choices,
        max_length=50,
    )
    administrator = models.ForeignKey(
        SaccoPersonnel,
        related_name="vehicle_administrator",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    driver = models.OneToOneField(
        SaccoPersonnel,
        related_name="vehicle_driver",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )

    standby_driver = models.OneToOneField(
        SaccoPersonnel,
        related_name="vehicle_standby_driver",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )

    conductor = models.ForeignKey(
        SaccoPersonnel,
        related_name="vehicle_conductor",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    collector = models.ForeignKey(
        Users,
        related_name="vehicle_fare_collector",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )

    standby_conductor = models.ForeignKey(
        SaccoPersonnel,
        related_name="vehicle_standby_conductor",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    agent = models.ForeignKey(
        Agents,
        related_name="vehicle_agent",
        on_delete=models.DO_NOTHING,
        null=True,
        blank=True,
    )
    sacco_subscriptions = models.ManyToManyField(SaccoSubscription,blank=True)
    # Unused: a vehicle collects AND pays out through its one Vehicle Collection Account.
    payout_accounts = models.ManyToManyField("payments.PayoutAccounts",blank=True)
    # REPLACED 2026-12-31 (pickups and lorries): goods vehicles have no seats to sell
    # seats = models.IntegerField()
    seats = models.IntegerField(default=0)
    # Goods vehicles: the load it carries, in tonnes.
    tonnage = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    # The vehicle itself, with its number plate showing.
    photo = models.ImageField(upload_to="vehicles/", null=True, blank=True)
    # Intracity: collection account required (created with the vehicle). Intercity: optional.
    service_scope = models.CharField(max_length=10, choices=ServiceScope.choices, default=ServiceScope.INTRACITY)
    # REPLACED 2026-12-31 (pickups and lorries): too short for "Mitsubishi" + "Fuso Fighter"
    # vehicle_make = models.CharField(max_length=10, null=True,blank=True)
    # vehicle_model = models.CharField(max_length=10, null=True,blank=True)
    vehicle_make = models.CharField(max_length=40, null=True,blank=True)
    vehicle_model = models.CharField(max_length=40, null=True,blank=True)
    registration = models.CharField(max_length=10, null=True,blank=True)
    title = models.CharField(max_length=256, null=True, blank=True)
    description = models.CharField(max_length=48, null=True, blank=True)
    # The owner's name exactly as the logbook shows it (it may be a bank's), and a private copy of
    # the logbook: transport/utils/logbooks.py. Not the wallet holder (administrator above).
    logbook_name = models.CharField(max_length=160, blank=True, default="")
    logbook = models.FileField(upload_to="transport/logbooks/", storage=private_storage, null=True, blank=True)
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    owner = models.ForeignKey(
        Users,
        related_name="vehicle_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    crew_members = models.ManyToManyField(SaccoPersonnel,blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        if self.registration:
            self.registration = self.registration.upper()
        super(Vehicles, self).save(*args, **kwargs)

    def __str__(self) -> str:
        return self.registration


class VehicleRegistrationFlagStatus(models.TextChoices):
    # Another entity tried to add a registration that is still active elsewhere: refused.
    BLOCKED = "BLOCKED", _("Blocked (still active in another entity)")
    # Added after the holding entity had deactivated it: the vehicle moved entities.
    MOVED = "MOVED", _("Moved (deactivated in the previous entity)")
    # The previous entity tried to reactivate it while it is active in another entity: refused.
    REACTIVATION_BLOCKED = "REACTIVATION_BLOCKED", _("Reactivation blocked (active in another entity)")


class VehicleRegistrationFlags(EntityRelatedModel):
    """A registration number seen in more than one entity.

    `entity` is the entity that added (or tried to add/reactivate) the registration;
    `holding_entity`/`holding_vehicle` is where it already existed."""

    class Meta:
        verbose_name_plural = "Vehicle Registration Flags"
        ordering = ["-created"]

    registration = models.CharField(max_length=20, db_index=True)
    status = models.CharField(max_length=30, choices=VehicleRegistrationFlagStatus.choices)
    holding_entity = models.ForeignKey(
        Entities,
        related_name="vehicle_registration_flags_held",
        on_delete=models.CASCADE,
    )
    holding_vehicle = models.ForeignKey(
        Vehicles,
        related_name="registration_flags_held",
        on_delete=models.CASCADE,
    )
    # The new entity's vehicle, set when the registration moved (status MOVED).
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="registration_flags",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    owner = models.ForeignKey(
        Users,
        related_name="vehicle_registration_flags",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"{self.registration} {self.status}"


class Trip(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Trips"
        unique_together=("vehicle","departure_date","departure_time","created")
    route = models.ForeignKey(
        OperationRoutes,
        related_name="trip_route",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="trip_vehicle",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    owner = models.ForeignKey(
        Users,
        related_name="trip_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    departure_date=models.DateField()
    departure_time=models.TimeField()
    expected_arrival_date=models.DateField(null=True,blank =True)
    expected_arrival_time=models.TimeField(null=True,blank=True)
    slot=models.IntegerField(default=0,null=True,blank=True)
    # Set by the conductor when the trip starts (transport/utils/trip_utils.py); fare per passenger.
    origin = models.CharField(max_length=120, null=True, blank=True)
    destination = models.CharField(max_length=120, null=True, blank=True)
    fare = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)  # started by mistake: before any fare was recorded
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    @property
    def label(self):
        """Where the trip goes: what the conductor set, else its route."""
        if self.origin and self.destination:
            return f"{self.origin} - {self.destination}"
        return self.route.title if self.route_id else "Trip"

    def save(self, *args, **kwargs):
        if self.vehicle:
            self.title = self.vehicle.registration.upper()
        super(Trip, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} - {self.departure_date} at {self.departure_time}"

class IdentifierType(models.TextChoices):
    NationalId = "NationalId", _("NationalId")
    Passport = "Passport", _("Passport")



class GenderChoices(models.TextChoices):
    Female = "Female", _("Female")
    Male = "Male", _("Male")

class Origin(models.TextChoices):
    ANDROID = "ANDROID", _("ANDROID")
    DESKTOP = "DESKTOP", _("DESKTOP")
    USSD = "USSD", _("USSD")
    WEB = "WEB", _("WEB")
    
class Tickets(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Tickets"
    seat = models.CharField(max_length=56,null=True,blank=True)
    first_name = EncryptedNameField(max_length=256, null=True, blank=True)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=256, null=True, blank=True)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    identifier_number = models.CharField(max_length=56, null=True, blank=True)
    identifier_type = models.CharField(
        verbose_name=_("Identifier Type"),
        choices=IdentifierType.choices,
        max_length=50,
    )
    origin = models.CharField(
        verbose_name=_("Ticket Origin"),
        choices=Origin.choices,
        default=Origin.ANDROID,
        max_length=20,
    )
    fare = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    passenger_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    passenger_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    document_number = models.ForeignKey(
        DocumentNumbers,
        related_name="ticket_document_number",
        on_delete=models.CASCADE, null=True, blank=True
    )
    payment_reference = models.CharField(max_length=56, null=True, blank=True)
    payment_narrative = models.CharField(max_length=256, null=True, blank=True)
    mobile_money_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    mobile_money_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="ticket_payment_method",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_paid = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    trip = models.ForeignKey(
        Trip,
        related_name="ticket_trip",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="ticket_vehicle",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    route = models.ForeignKey(
        OperationRoutes,
        related_name="ticket_route",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    destination = models.ForeignKey(
        Destinations,
        related_name="ticket_destination",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    reference_number = models.CharField(max_length=56,null=True, blank=True)

    description = models.CharField(max_length=48, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="ticket_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    # def __str__(self):
    #     return f"{self.reference_number}"

    # class Meta:
    #     unique_together = (
    #         "reference_number",
    #         "entity",
    #     )

    def save(self, *args, **kwargs):
        if self.payment_method and self.payment_method.title=="CASH":
            print("Pm", self.payment_method.title)
            self.is_paid = "true"
        super(Tickets, self).save(*args, **kwargs)



class TransferPoints(EntityRelatedModel):
    city = models.ForeignKey(
        Towns,
        related_name="transfer_point_city",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=256, null=True, blank=True)
    abbreviation = models.CharField(max_length=256, null=True, blank=True)
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    owner = models.ForeignKey(
        Users,
        related_name="transfer_point_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.title}"
    class Meta:
            verbose_name_plural = "Transfer Points"
            constraints = [
                models.UniqueConstraint(
                    fields=["city", "title"],
                    name="Unique names for transfer points in a city",
                ),
            ]    

class Transfers(EntityRelatedModel):
    town = models.ForeignKey(
        Towns,
        related_name="transfer_town",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    origin_transfer_point = models.ForeignKey(
        TransferPoints,
        related_name="transfer_origin_transfer_point",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    destination_transfer_point = models.ForeignKey(
        TransferPoints,
        related_name="transfer_destination_transfer_point",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    transfer_fare = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    transfer_date=models.DateField()
    reporting_time=models.TimeField()
    departure_time=models.TimeField()
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="transfer_vehicle",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    official_pick_up_point = models.CharField(max_length=256, null=True, blank=True)
    driver = models.ForeignKey(
        SaccoPersonnel,
        related_name="transfer_driver",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    owner = models.ForeignKey(
        Users,
        related_name="transfer_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.origin_transfer_point.title}-{self.destination_transfer_point.title}"

class TransferBookings(EntityRelatedModel):
    transfer = models.ForeignKey(
        Transfers,
        related_name="transfer_booking_transfer",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    description = models.CharField(max_length=256, null=True, blank=True)
    first_name = EncryptedNameField(max_length=256, null=True, blank=True)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=256, null=True, blank=True)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    identifier_number = models.CharField(max_length=56, null=True, blank=True)
    identifier_type = models.CharField(
        verbose_name=_("Identifier Type"),
        choices=IdentifierType.choices,
        max_length=50,
    )
    passenger_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    passenger_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    reference_number = models.CharField(max_length=56, null=True, blank=True)
    document_number = models.ForeignKey(
        DocumentNumbers,
        related_name="transfer_booking_document_number",
        on_delete=models.CASCADE, null=True, blank=True
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    is_settled = models.BooleanField(default=False)
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    telco = models.CharField(max_length=56, null=True, blank=True)
    provider_reference_number = models.CharField(max_length=56, null=True, blank=True)
    psp_reference_number = models.CharField(max_length=56, null=True, blank=True)
    payment_reference = models.CharField(max_length=56, null=True, blank=True)
    payment_narrative = models.CharField(max_length=256, null=True, blank=True)
    mobile_money_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    mobile_money_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="transfer_booking_payment_method",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_paid = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    preferred_pick_up_point = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="transfer_booking_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.first_name} {self.last_name}"

class TransferBookingPayments(EntityRelatedModel):
    transfer_booking = models.ManyToManyField(
        TransferBookings,
        blank=True,
    )

    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="transfer_booking_payment_payment_method",
        on_delete=models.CASCADE,
    )

    description = models.CharField(max_length=256, default="",null=True,blank=True)
    reference_number = models.CharField(max_length=50, default="",null=True, blank=True)
    psp_reference_number = models.CharField(max_length=50, null=True, blank=True)
    currency = models.CharField(max_length=50, default="")
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    transaction_charge = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00
    )
    narrative =models.TextField(null=True,blank=True)
    is_settled = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="transfer_booking_payment_owner", on_delete=models.CASCADE
    )
    class Meta:
        verbose_name_plural="Transfer Booking Payments"
    def __str__(self) -> str:
        if self.reference_number:
            return f"{self.amount}"
        else:
            return "N/A"

class TicketItems(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Ticket Items"

    ticket = models.ForeignKey(
        Tickets,
        related_name="ticket_item_ticket",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    charge = models.ForeignKey(
        Charges,
        related_name="ticket_item_charge",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    
    quantity = models.IntegerField()
    owner = models.ForeignKey(
        Users,
        related_name="ticket_item_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def price(self):
        if self.charge:
            return self.charge.price
        else:
            return 0.00
    
class Passengers(EntityRelatedModel):
    ticket = models.ForeignKey(
        Tickets,
        related_name="passenger_ticket",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    first_name = EncryptedNameField(max_length=256, null=True, blank=True)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=256, null=True, blank=True)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    identifier_number = models.CharField(max_length=56, null=True, blank=True)
    identifier_type = models.CharField(
        verbose_name=_("Identifier Type"),
        choices=IdentifierType.choices,
        max_length=50,
    )
    gender = models.CharField(
        verbose_name=_("Gender"),
        choices=GenderChoices.choices,
        max_length=50,
    )
    date_of_birth = models.DateField()
    nationality = models.ForeignKey(
        Countries, on_delete=models.CASCADE, null=True, blank=True
    )
    owner = models.ForeignKey(
        Users,
        related_name="passenger_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    user = models.ForeignKey(
        Users,
        related_name="passenger_user",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.first_name} {self.last_name} - {self.gender}"

class LegacyTickets(EntityRelatedModel):
    item_name = models.CharField(max_length=256, null=True, blank=True)
    from_city = models.CharField(max_length=256, null=True, blank=True)
    to_city = models.CharField(max_length=256, null=True, blank=True)
    travel_date = models.DateTimeField(auto_now_add=True)
    # The vehicle the offline device sold for, matched by registration within the sender's sacco.
    vehicle = models.ForeignKey("Vehicles", related_name="legacy_tickets", on_delete=models.SET_NULL, null=True, blank=True)
    selected_vehicle = models.CharField(max_length=56, null=True, blank=True)
    selected_seat = models.CharField(max_length=56, null=True, blank=True)
    seater = models.CharField(max_length=56, null=True, blank=True)
    selected_ticket_type = models.CharField(max_length=56, null=True, blank=True)
    payment_method = models.CharField(max_length=56, null=True, blank=True)
    phone_number = EncryptedPhoneField(max_length=24, null=True, blank=True)
    phone_number_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    id_number = models.CharField(max_length=24, null=True, blank=True)
    passenger_name = models.CharField(max_length=256, null=True, blank=True)
    email_address = EncryptedEmailTextField(max_length=256, null=True, blank=True)
    email_address_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    amount_charged = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    insurance_charge = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00
    )
    reference_number = models.CharField(max_length=12, unique=True)
    quantity = models.IntegerField()
    served_by = models.CharField(max_length=256, null=True, blank=True)

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = (
            "entity",
            "reference_number",
        )
        verbose_name_plural = "Legacy Tickets"

class Journies(EntityRelatedModel):
    origin_town = models.ForeignKey(
        Towns,
        related_name="journey_origin_town",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    destination_town = models.ForeignKey(
        Towns,
        related_name="journey_destination_town",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    drivers = models.ManyToManyField(
        SaccoPersonnel, related_name="journey_drivers"
    )
    conductors = models.ManyToManyField(
        SaccoPersonnel, related_name="journey_conductors"
    )
    journey_fare = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    departure_date=models.DateField()
    reporting_time=models.TimeField()
    departure_time=models.TimeField()
    expected_arrival_date=models.DateField(null=True,blank =True)
    expected_arrival_time=models.TimeField(null=True,blank=True)
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="journey_vehicle",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    official_pick_up_point = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="journey_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    # def __str__(self):
    #     if self.origin_town and self.destination_town:
    #         return f"{self.origin_town.title}-{self.destination_town.title}"
    #     else:
    #         return self.entity.title
    class Meta:
        verbose_name_plural = "Intercity Jounies"

class OfficeFare(EntityRelatedModel):
    """
    The passenger fare between two of a bus company's offices (entity = the company;
    offices are its authentication.CollectionPoints). Long-distance operators list all
    their offices nationwide and set a fare for EVERY pair, each direction its own row
    (the console can save both ways at once). fare_peak, when set, applies at peak times.
    is_approximate: filled in from distance for demos / a first draft
    (transport/utils/office_fares.fill_approximate); saving a fare by hand clears it.
    """

    origin_office = models.ForeignKey("authentication.CollectionPoints", related_name="fares_from", on_delete=models.CASCADE)
    destination_office = models.ForeignKey("authentication.CollectionPoints", related_name="fares_to", on_delete=models.CASCADE)
    fare = models.DecimalField(max_digits=10, decimal_places=2)
    fare_peak = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    is_approximate = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Office fares"
        constraints = [
            models.UniqueConstraint(fields=["entity", "origin_office", "destination_office"], name="one_fare_per_office_pair"),
        ]

    def __str__(self):
        return f"{self.origin_office.title} → {self.destination_office.title}: {self.fare}"


class JourneyBookings(EntityRelatedModel):
    journey = models.ForeignKey(
        Journies,
        related_name="journey_booking_transfer",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_active = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="true"
    )
    is_settled = models.BooleanField(default=False)
    seat = models.CharField(max_length=12)
    first_name = EncryptedNameField(max_length=256, null=True, blank=True)
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=256, null=True, blank=True)
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    description = models.CharField(max_length=256, null=True, blank=True)
    identifier_number = models.CharField(max_length=56, null=True, blank=True)
    identifier_type = models.CharField(
        verbose_name=_("Identifier Type"),
        choices=IdentifierType.choices,
        max_length=50,
    )
    telco = models.CharField(max_length=12, null=True, blank=True)
    passenger_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    passenger_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    document_number = models.ForeignKey(
        DocumentNumbers,
        related_name="journey_booking_document_number",
        on_delete=models.CASCADE, null=True, blank=True
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    provider_reference_number = models.CharField(max_length=56, null=True, blank=True)
    psp_reference_number = models.CharField(max_length=56, null=True, blank=True)
    reference_number = models.CharField(max_length=56, null=True, blank=True)
    payment_reference = models.CharField(max_length=56, null=True, blank=True)
    payment_narrative = models.CharField(max_length=256, null=True, blank=True)
    mobile_money_phone = EncryptedPhoneField(max_length=56, null=True, blank=True)
    mobile_money_phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="journey_booking_payment_method",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    is_paid = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    preferred_pick_up_point = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="journey_booking_created_by",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.document_number}-{self.first_name} {self.first_name}"

class JourneyBookingPayments(EntityRelatedModel):
    journey_booking = models.ManyToManyField(
        JourneyBookings,
        blank=True,
    )

    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="journey_booking_payment_payment_method",
        on_delete=models.CASCADE,
    )

    description = models.CharField(max_length=256, default="",null=True,blank=True)
    reference_number = models.CharField(max_length=50, default="",null=True, blank=True)
    psp_reference_number = models.CharField(max_length=50, null=True, blank=True)
    currency = models.CharField(max_length=50, default="")
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    transaction_charge = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00
    )
    narrative =models.TextField(null=True,blank=True)
    is_settled = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="journey_booking_payment_owner", on_delete=models.CASCADE
    )
    class Meta:
        verbose_name_plural="Journey Booking Payments"
    def __str__(self) -> str:
        if self.reference_number:
            return f"{self.amount}"
        else:
            return "N/A"


# Vehicle Payments
        
class Accountype(models.TextChoices):
    NationalId = "Till", _("Till")
    Passport = "Wallet", _("Wallet")

# A vehicle's own till: payments.JambopayAccounts kind VEHICLE (JambopayAccounts.vehicle_till(vehicle)).


class TicketPayment(EntityRelatedModel):
    tickets = models.ManyToManyField(
        Tickets,
        blank=True,
    )

    payment_method = models.ForeignKey(
        "payments.PaymentMethods",
        related_name="ticket_payment_payment_method",
        on_delete=models.CASCADE,
    )
    trip = models.ForeignKey(
        Trip,
        related_name="ticket_payment_trip",
        on_delete=models.CASCADE,
        null=True, blank=True
    )
    vehicle = models.ForeignKey(
        Vehicles,
        related_name="ticket_payment_vehicle",
        on_delete=models.CASCADE,
        null=True, blank=True
    )
    description = models.CharField(max_length=256, default="",null=True,blank=True)
    reference_number = models.CharField(max_length=50, default="",null=True, blank=True)
    msisdn = EncryptedPhoneField(max_length=50, default="",null=True, blank=True)
    msisdn_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    psp_reference_number = models.CharField(max_length=50, null=True, blank=True)
    telco = models.CharField(max_length=50, null=True, blank=True)
    currency = models.CharField(max_length=50, default="")
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    transaction_charge = models.DecimalField(
        max_digits=7, decimal_places=2, default=0.00
    )
    narrative =models.TextField(null=True,blank=True)
    is_settled = models.BooleanField(default=False)
    # The trip's fare per passenger when this was paid (transport/utils/matatu.fare_check compares them).
    trip_fare = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    # The vehicle's own wallet this fare belongs to (paid into it, or cash attributed to it).
    collection_account = models.ForeignKey(
        "payments.JambopayAccounts", related_name="vehicle_fare_payments", on_delete=models.SET_NULL, null=True, blank=True,
    )
    # Intercity vehicles without their own wallet: the sacco's collection wallet it went to (kind BUSINESS).
    entity_collection_account = models.ForeignKey(
        "payments.JambopayAccounts", related_name="sacco_fare_payments", on_delete=models.SET_NULL, null=True, blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)
    owner = models.ForeignKey(
        Users, related_name="ticket_payment_creator", on_delete=models.CASCADE
    )
    class Meta:
        verbose_name_plural="Ticket Payments"
    def __str__(self) -> str:
        if self.reference_number:
            return f"{self.amount}"
        else:
            return "N/A"


class TicketPaymentSettlement(EntityRelatedModel):
    # receiving_entity=models.ForeignKey(Entities, related_name="settled_administrator_entity",on_delete=models.CASCADE,null=True,blank=True)
    administrator=models.ForeignKey(SaccoPersonnel, related_name="settled_administrator",on_delete=models.CASCADE,null=True,blank=True)
    # The crew member's personal wallet it was settled to (JambopayAccounts kind PERSONAL).
    sacco_personnel_account=models.ForeignKey("payments.JambopayAccounts", related_name="settled_administrator_account",on_delete=models.SET_NULL,null=True,blank=True)
    vehicle=models.ForeignKey(Vehicles, related_name="settled_vehicle",on_delete=models.CASCADE,null=True,blank=True)
    trip=models.ForeignKey(Trip, related_name="settled_trip",on_delete=models.CASCADE,null=True,blank=True)
    ticket_payment=models.OneToOneField(TicketPayment,on_delete=models.CASCADE)
    reference_number = models.CharField(
        max_length=56,
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        default=StatusOptions.INITIATED,
        max_length=100,
        null=True,
        blank=True,
    )
    psp_reference_number = models.CharField(
        max_length=56,
    )
    account_from = models.CharField(
        max_length=56,
    )
    account_to = models.CharField(
        max_length=56,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class SaccoSubscriptionPayment(EntityRelatedModel):
    class Meta:
        verbose_name_plural = "Sacco Subscription Payments"
    vehicle=models.ForeignKey(Vehicles, related_name="subscription_vehicle",on_delete=models.CASCADE,null=True,blank=True)
    sacco_subscription=models.ForeignKey(SaccoSubscription, related_name="sacco_subscription",on_delete=models.CASCADE,null=True,blank=True)
    # entity_collection_account=models.ForeignKey(EntityPSPCollectionAccount, related_name="sacco_subscription_collection_account",on_delete=models.CASCADE,null=True,blank=True)
    payment_method=models.ForeignKey("payments.PaymentMethods", related_name="sacco_subscription_payment_method",on_delete=models.CASCADE,null=True,blank=True)
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    # account_from = models.CharField(max_length=256, null=True, blank=True)
    # account_to = models.CharField(max_length=256, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="subscription_payment_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    reference_number = models.CharField(
        max_length=56,
    )
    psp_reference_number = models.CharField(max_length=50, default="")
    currency = models.CharField(max_length=50, default="")
    provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        max_length=100,
        null=True,
        blank=True,
    )

    narrative =models.TextField(null=True,blank=True)
    is_settled = models.BooleanField(default=False)
    validity_days=models.IntegerField(default=0)
    valid_from= models.DateField()
    valid_to= models.DateField()
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)



    def __str__(self) -> str:
        return f"{self.sacco_subscription} - {self.sacco_subscription.title}"
    
class SaccoSubscriptionSettlement(EntityRelatedModel):
    class Meta:
        verbose_name_plural="Sacco Subscriptions Payment Settlements"
    sacco_subscription_payment=models.OneToOneField(SaccoSubscriptionPayment, related_name="settled_sacco_subscription_payment",on_delete=models.CASCADE,null=True,blank=True)
    sacco_settlement_account=models.ForeignKey(SaccoSettlementAccount, related_name="settled_sacco_settlement_account",on_delete=models.CASCADE,null=True,blank=True)
    reference_number = models.CharField(
        max_length=56,
    )
    status = models.CharField(
        verbose_name=_("Status"),
        choices=StatusOptions.choices,
        default=StatusOptions.INITIATED,
        max_length=100,
        null=True,
        blank=True,
    )
    psp_reference_number = models.CharField(
        max_length=56,
    )
    account_from = models.CharField(
        max_length=56,
    )
    account_to = models.CharField(
        max_length=56,
    )
    amount = models.DecimalField(max_digits=7, decimal_places=2)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

class IdentifierType(models.TextChoices):
    NationalId = "NationalId", _("NationalId")
    Passport = "Passport", _("Passport")


class BodabodaTripStatusChoices(models.TextChoices):
    REQUESTED = "REQUESTED", _("REQUESTED")
    ACCEPTED = "ACCEPTED", _("ACCEPTED")
    DECLINED = "DECLINED", _("DECLINED")
    CANCELLED = "CANCELLED", _("CANCELLED")
    COMPLETED = "COMPLETED", _("COMPLETED")

class BodabodaTrips(EntityRelatedModel):
    status = models.CharField(
        verbose_name=_("Bodaboda Trip Status"),
        choices=BodabodaTripStatusChoices.choices,
        max_length=50,
        default=BodabodaTripStatusChoices.REQUESTED
    )
    adults = models.IntegerField(default=1)
    children = models.IntegerField(default=0)
    is_delivery = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    is_accepted = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    is_declined = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    is_cancelled = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    is_started = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    is_completed = models.CharField(
            max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
        )
    origin =  models.CharField(
        verbose_name=_("Origin"),
        max_length=100,
        null=True,
        blank=True,
    )

    origin_point = gis_model.PointField(null=True, blank=True, srid=4326)

    destination =  models.CharField(
        verbose_name=_("Destination"),
        max_length=100,
        null=True,
        blank=True,
    )
    destination_point = gis_model.PointField(null=True, blank=True, srid=4326)
    luggage = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    distance = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    fare = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    boda = models.ForeignKey(
        SaccoPersonnel,
        related_name="trip_boda",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    owner = models.ForeignKey(
        Users,
        related_name="boda_trip_initiator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    departure = models.DateTimeField(auto_now_add=True)
    arrival = models.DateTimeField(auto_now_add=True)
    created = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

@receiver(post_save, sender=BodabodaTrips)
def send_notification_on_create(sender, instance, created, **kwargs):
    
    create_log("info","Am at notification")
    if created:  # Only send notification when a new object is created
        print("Notification sent for comment creation", f"{instance.status}")

        channel_layer = get_channel_layer()
        group_name = f"user_{instance.boda.user.id}"  # Target specific user's group

        notification_data = {
            "type": "send_notification",  # Custom type for your consumer
            "is_accepted": instance.is_accepted,
            # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            # "s_declined": instance.s_declined,
            "is_declined": instance.is_declined,
            "is_started": instance.is_started,
            "is_completed": instance.is_completed,
            "is_cancelled": instance.is_cancelled,
            "is_delivery": instance.is_delivery,
            "adults": instance.adults,
            "children": instance.children,
            "destination": instance.destination,
            "origin": instance.origin,
            "fare": instance.fare,
            "origin": instance.origin,
            "distance": instance.distance,
            "owner": str(instance.owner.id),
            "boda": str(instance.boda.id),
            "boda_user": str(instance.boda.user.id),
            "id": str(instance.id),
   
        }

        async_to_sync(channel_layer.group_send)(group_name, notification_data)




# class EscrowCollectionAccount(EntityRelatedModel):
#     class Meta:
#         verbose_name_plural = "Escrow Collection Accounts"
#     psp = models.ForeignKey(
#         "payments.PaymentServicesProvider",
#         related_name="escrow_collection_account_psp",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     account_number = models.CharField(max_length=56, null=True, blank=True)
#     account_name = models.CharField(max_length=256, null=True, blank=True)
#     currency = models.CharField(max_length=56, null=True, blank=True)
#     owner = models.ForeignKey(
#         Users,
#         related_name="escrow_collection_account_owner",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)
#     class Meta:
#         verbose_name_plural="Collection Accounts"

#     def __str__(self):
#         return f"{self.account_number} {self.account_name}"


# class FareVoucherPayments(EntityRelatedModel):
#     escrow_collection_account = models.ForeignKey(
#         EscrowCollectionAccount,
#         related_name="escrow_collection_account",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
#     fare_vouchers = models.ManyToManyField(
#         FareVouchers,
#         blank=True,
#     )

#     payment_method = models.ForeignKey(
#         "payments.PaymentMethods",
#         related_name="fare_voucher_payment_method",
#         on_delete=models.CASCADE,
#     )
#     description = models.CharField(max_length=256, default="")
#     document_reference = models.CharField(max_length=15, null=True, blank=True)
#     psp_reference_number = models.CharField(max_length=50, default="")
#     currency = models.CharField(max_length=50, default="")
#     provider_reference_number = models.CharField(max_length=50, default="",null=True,blank=True)
#     status = models.CharField(
#         verbose_name=_("Status"),
#         choices=StatusOptions.choices,
#         max_length=100,
#         null=True,
#         blank=True,
#     )
#     amount = models.DecimalField(max_digits=7, decimal_places=2)
#     transaction_charge = models.DecimalField(
#         max_digits=7, decimal_places=2, default=0.00
#     )
#     # description =models.TextField(null=True,blank=True)
#     is_settled = models.BooleanField(default=False)
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)
#     owner = models.ForeignKey(
#         Users, related_name="fare_vouchers_payment_creator", on_delete=models.CASCADE
#     )
#     class Meta:
#         verbose_name_plural="Fare Voucher Payments"
#     def __str__(self) -> str:
#         return f"{self.escrow_collection_account.account_name}-{self.amount}"
    

# class EscrowAccountSettlement(EntityRelatedModel):
#     vehicle_collection_account=models.ForeignKey(VehicleCollectionAccount, related_name="fare_vouche_settlement_account",on_delete=models.CASCADE,null=True,blank=True)
#     escrow_collection_account = models.ForeignKey(
#         EscrowCollectionAccount,
#         related_name="escrow_collection_account_settlemet_account",
#         on_delete=models.CASCADE,
#         null=True,
#         blank=True,
#     )
    
#     reference_number = models.CharField(
#         max_length=56,
#     )
#     psp_reference_number = models.CharField(
#         max_length=56,
#     )
#     account_from = models.CharField(
#         max_length=56, 
#     )
#     account_to = models.CharField(
#         max_length=56, 
#     )
#     amount = models.DecimalField(max_digits=7, decimal_places=2)
#     created = models.DateTimeField(auto_now_add=True)
#     updated = models.DateTimeField(auto_now=True)


class TripTokenSettings(models.Model):
    """Tokens a matatu's owner pays for each trip (transport/utils/trip_tokens.py). One row."""

    is_on = models.BooleanField(default=False)
    small = models.PositiveIntegerField(default=5)       # up to 14 seats
    medium = models.PositiveIntegerField(default=10)     # 15 to 33 seats
    large = models.PositiveIntegerField(default=20)      # 34 seats and more
    free_tokens = models.PositiveIntegerField(default=100)  # to an owner, once, with the matatu's first trip
    updated_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Trip token settings"

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]
