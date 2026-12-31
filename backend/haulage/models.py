# haulage/models.py: people who own a pickup or lorry and hire it out (house moves, goods, sand).
#
# The vehicle itself is an ordinary transport.Vehicles row (Transport -> Vehicles): make, model, type,
# tonnage, photo and logbook are there. Here is only what is special about hiring it out:
#   HaulOwner    the person. Without a business their vehicles sit in WaziPOS's default entity, shared
#                with every other private owner, so everything here goes by the OWNER, never the entity.
#                Their customers pay the owner's own wallet, never the default entity's.
#   HaulVehicle  WaziPOS's check of one vehicle and its logbook. Only APPROVED ones, of an APPROVED
#                owner, can be hired.
#
# Hiring them (Omaria, 2026-12-31): a customer says what to carry, nearby owners send quotes, the
# customer picks one, and the owner pays tokens, never a share of the price.
#   HaulSettings   one row: the switches, distances, tokens and guide prices by vehicle size
#   HaulRequest    what the customer needs, and once a quote is picked the job itself
#   HaulPhoto      the customer's photos of the load (private files)
#   HaulQuote      one owner's price for one request
#   HaulQuestion   asked and answered in the app before anyone is picked
#   HaulEvent, HaulPayment, HaulRating, HaulReport   the job's timeline, money, stars and problems

import uuid

from django.contrib.gis.db import models
from django.db.models import Q

from authentication.models import Entities, Users
from network.storage import private_storage


class Status(models.TextChoices):
    DRAFT = "DRAFT", "Not sent yet"
    PENDING = "PENDING", "Being checked"
    APPROVED = "APPROVED", "Approved"
    REJECTED = "REJECTED", "Changes needed"


class Checked(models.Model):
    """Something WaziPOS looks at before it counts."""

    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT, db_index=True)
    reason = models.TextField(blank=True, default="")  # why it was sent back
    submitted_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class HaulOwner(Checked):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(Users, related_name="haul_owner", on_delete=models.CASCADE)
    # The owner's business that keeps the vehicles. None = no business: the default entity.
    business = models.ForeignKey(Entities, related_name="haul_owners", on_delete=models.SET_NULL, null=True, blank=True)
    parks_at = models.CharField(max_length=120, blank=True, default="")  # the market centre or stage
    point = models.PointField(null=True, blank=True, srid=4326)
    submissions = models.PositiveIntegerField(default=0)
    # Checked in to work (services/duty.py). last_point is known only while on duty.
    on_duty = models.BooleanField(default=False, db_index=True)
    on_duty_since = models.DateTimeField(null=True, blank=True)
    duty_vehicle = models.ForeignKey("haulage.HaulVehicle", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    last_point = models.PointField(null=True, blank=True, srid=4326)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    rating_total = models.PositiveIntegerField(default=0)
    rating_count = models.PositiveIntegerField(default=0)
    # A WaziPOS admin stopped them from getting work, and why. Their registration stays.
    blocked = models.BooleanField(default=False)
    blocked_reason = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        verbose_name = "Pickup or lorry owner"

    def __str__(self):
        return str(self.user)

    @property
    def rating(self):
        return round(self.rating_total / self.rating_count, 1) if self.rating_count else None


class HaulVehicle(Checked):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(HaulOwner, related_name="vehicles", on_delete=models.CASCADE)
    vehicle = models.OneToOneField("transport.Vehicles", related_name="haul", on_delete=models.CASCADE)
    # Matatus, shuttles, buses: the sacco or company the matatu is licensed under, as the owner typed it.
    licensed_operator = models.CharField(max_length=120, blank=True, default="")

    class Meta:
        verbose_name = "Vehicle for hire"
        verbose_name_plural = "Vehicles for hire"

    def __str__(self):
        return f"{self.vehicle}: {self.status}"


class HaulCrew(models.Model):
    """Who drives or conducts a matatu whose owner works alone. In a sacco, the sacco keeps its own crew."""

    class Role(models.TextChoices):
        DRIVER = "DRIVER", "Driver"
        CONDUCTOR = "CONDUCTOR", "Conductor"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    vehicle = models.ForeignKey("transport.Vehicles", related_name="haul_crew", on_delete=models.CASCADE)
    user = models.ForeignKey(Users, related_name="haul_crew", on_delete=models.CASCADE)
    role = models.CharField(max_length=10, choices=Role.choices)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Matatu crew"
        verbose_name_plural = "Matatu crew"
        constraints = [models.UniqueConstraint(fields=["vehicle", "user"], name="one_job_per_matatu")]

    def __str__(self):
        return f"{self.user}: {self.role}"


class SaccoRequest(models.Model):
    """A matatu's owner asks a sacco to take it in. It counts as the sacco's only once accepted."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Waiting for the sacco"
        ACCEPTED = "ACCEPTED", "Accepted"
        DECLINED = "DECLINED", "Declined"
        CANCELLED = "CANCELLED", "Cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    vehicle = models.ForeignKey("transport.Vehicles", related_name="sacco_requests", on_delete=models.CASCADE)
    sacco = models.ForeignKey(Entities, related_name="matatu_requests", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    reason = models.TextField(blank=True, default="")
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["vehicle"], condition=models.Q(status="PENDING"), name="one_open_sacco_request")]

    def __str__(self):
        return f"{self.vehicle} to {self.sacco}: {self.status}"


# ---------------------------------------------------------------- hiring

def default_sizes():
    """
    Vehicle sizes by the tonnes they carry, with the owner's tokens for one job and the guide price
    in KES. All of it is Claude's suggestion until Omaria decides; an admin changes it in the app.
    """
    return [
        {"key": "SMALL", "up_to": 1.5, "tokens": 30, "base": 1000, "per_km": 80, "to_pickup": 40, "minimum": 1500},
        {"key": "LIGHT", "up_to": 5, "tokens": 60, "base": 2500, "per_km": 120, "to_pickup": 60, "minimum": 3500},
        {"key": "MEDIUM", "up_to": 10, "tokens": 100, "base": 4500, "per_km": 170, "to_pickup": 85, "minimum": 6000},
        {"key": "HEAVY", "up_to": 40, "tokens": 150, "base": 7000, "per_km": 240, "to_pickup": 120, "minimum": 9000},
    ]


class HaulSettings(models.Model):
    enabled = models.BooleanField(default=False)       # off: only WaziPOS admins can post requests, to try it
    search_km = models.PositiveIntegerField(default=25)   # a job now: owners checked in this near
    later_km = models.PositiveIntegerField(default=60)    # a later day: approved owners this near
    open_hours = models.PositiveIntegerField(default=24)  # a request nobody is picked for closes
    sizes = models.JSONField(default=default_sizes)
    helper = models.PositiveIntegerField(default=800)     # guide price, KES each
    floor = models.PositiveIntegerField(default=300)
    tokens_on = models.BooleanField(default=False)
    free_tokens = models.PositiveIntegerField(default=300)
    returns_a_month = models.PositiveIntegerField(default=3)  # given back without asking an admin
    no_show_minutes = models.PositiveIntegerField(default=30)
    updated_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Haulage settings"

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


def load_file(instance, filename):
    return f"haulage/loads/{uuid.uuid4().hex}.jpg"


class HaulRequest(models.Model):
    class Kind(models.TextChoices):
        MOVE = "MOVE", "Moving house or office"
        GOODS = "GOODS", "Goods or furniture"
        SAND = "SAND", "Sand"
        STONES = "STONES", "Stones, ballast or bricks"
        OTHER = "OTHER", "Something else"

    MATERIALS = ("SAND", "STONES")   # the owner knows where to load: no pickup point needed

    class Status(models.TextChoices):
        OPEN = "OPEN", "Waiting for quotes"
        CONFIRMED = "CONFIRMED", "Confirmed"
        ON_WAY = "ON_WAY", "On the way"
        ARRIVED = "ARRIVED", "Arrived"
        LOADED = "LOADED", "Loaded, on the road"   # only when there is a pickup point
        DELIVERED = "DELIVERED", "Payment due"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"
        EXPIRED = "EXPIRED", "Closed"

    WITH_OWNER = ("CONFIRMED", "ON_WAY", "ARRIVED", "LOADED")   # the owner has work to do on it
    MOVING = ("ON_WAY", "ARRIVED", "LOADED")

    class Method(models.TextChoices):
        WALLET = "WALLET", "WaziPOS wallet"
        MOBILE = "MOBILE", "M-Pesa / Airtel Money"
        CASH = "CASH", "Cash"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=12, unique=True)
    customer = models.ForeignKey(Users, related_name="haul_requests", on_delete=models.CASCADE)
    # A business delivering one of its orders (services/orders.py); customer = the staff member who asked.
    shipment = models.ForeignKey("logistics.Shipment", related_name="haul_requests", on_delete=models.SET_NULL, null=True, blank=True)
    is_demo = models.BooleanField(default=False)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN, db_index=True)

    kind = models.CharField(max_length=8, choices=Kind.choices)
    what = models.TextField()                                   # in the customer's words, contacts hidden
    size = models.CharField(max_length=10)                      # the smallest vehicle size that will do
    trips = models.PositiveSmallIntegerField(default=1)
    helpers = models.PositiveSmallIntegerField(default=0)
    floors = models.PositiveSmallIntegerField(default=0)        # without a lift, both ends together
    origin = models.PointField(srid=4326, null=True, blank=True)
    origin_name = models.CharField(max_length=200, blank=True, default="")
    destination = models.PointField(srid=4326)
    destination_name = models.CharField(max_length=200)
    move_date = models.DateField(null=True, blank=True)         # None = now
    km = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    is_estimate = models.BooleanField(default=False)
    route = models.TextField(blank=True, default="")
    guide = models.PositiveIntegerField(null=True, blank=True)  # KES, shown beside the quotes; never a limit
    closes_at = models.DateTimeField(db_index=True)

    # Once a quote is picked
    quote = models.ForeignKey("haulage.HaulQuote", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    owner = models.ForeignKey(HaulOwner, related_name="jobs", on_delete=models.SET_NULL, null=True, blank=True)
    vehicle = models.ForeignKey(HaulVehicle, related_name="jobs", on_delete=models.SET_NULL, null=True, blank=True)
    plate = models.CharField(max_length=30, blank=True, default="")
    price = models.PositiveIntegerField(null=True, blank=True)
    new_price = models.PositiveIntegerField(null=True, blank=True)       # asked by the owner, not agreed yet
    new_price_reason = models.CharField(max_length=300, blank=True, default="")
    start_code = models.CharField(max_length=4, blank=True, default="")  # the customer gives it: loading starts
    picks = models.PositiveSmallIntegerField(default=0)                  # each pick is charged on its own
    method = models.CharField(max_length=8, choices=Method.choices, default=Method.CASH)

    created = models.DateTimeField(auto_now_add=True, db_index=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    left_at = models.DateTimeField(null=True, blank=True)
    arrived_at = models.DateTimeField(null=True, blank=True)
    loaded_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.CharField(max_length=10, blank=True, default="")  # CUSTOMER / OWNER / ADMIN
    cancel_reason = models.CharField(max_length=300, blank=True, default="")
    cleared_reason = models.CharField(max_length=300, blank=True, default="")
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(fields=["owner"], condition=Q(status__in=["ON_WAY", "ARRIVED", "LOADED"]), name="one_haul_job_moving_per_owner"),
        ]

    def __str__(self):
        return f"{self.code} ({self.status})"

    @property
    def token_job(self):
        """What the owner's tokens are charged against."""
        return f"{self.pk}:{self.picks}"


class HaulPhoto(models.Model):
    request = models.ForeignKey(HaulRequest, related_name="photos", on_delete=models.CASCADE)
    photo = models.FileField(upload_to=load_file, storage=private_storage)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class HaulQuote(models.Model):
    class Status(models.TextChoices):
        SENT = "SENT", "Sent"
        WITHDRAWN = "WITHDRAWN", "Taken back"
        LAPSED = "LAPSED", "Lapsed"        # they checked out or took another job
        PICKED = "PICKED", "Picked"
        LOST = "LOST", "Not picked"
        DROPPED = "DROPPED", "Picked, then the owner cancelled"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(HaulRequest, related_name="quotes", on_delete=models.CASCADE)
    owner = models.ForeignKey(HaulOwner, related_name="quotes", on_delete=models.CASCADE)
    vehicle = models.ForeignKey(HaulVehicle, related_name="quotes", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SENT, db_index=True)
    transport = models.PositiveIntegerField()                 # KES, all trips
    material = models.PositiveIntegerField(default=0)         # KES, sand or stones themselves
    trips = models.PositiveSmallIntegerField(default=1)
    includes = models.CharField(max_length=300, blank=True, default="")
    comes = models.CharField(max_length=60, blank=True, default="")
    has_permit = models.BooleanField(default=False)           # sand: they say they hold the permit
    km_away = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created"]
        constraints = [models.UniqueConstraint(fields=["request", "owner"], name="one_quote_per_owner_and_request")]

    @property
    def total(self):
        return self.transport + self.material


class HaulQuestion(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(HaulRequest, related_name="questions", on_delete=models.CASCADE)
    owner = models.ForeignKey(HaulOwner, related_name="+", on_delete=models.CASCADE)
    question = models.CharField(max_length=300)
    answer = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created"]


class HaulEvent(models.Model):
    request = models.ForeignKey(HaulRequest, related_name="events", on_delete=models.CASCADE)
    kind = models.CharField(max_length=30)
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["at", "id"]


class HaulPayment(models.Model):
    class Status(models.TextChoices):
        AWAITING_OTP = "AWAITING_OTP", "Waiting for the OTP"
        PENDING = "PENDING", "Waiting for confirmation"
        SUCCESS = "SUCCESS", "Paid"
        FAILED = "FAILED", "Not paid"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(HaulRequest, related_name="payments", on_delete=models.CASCADE)
    method = models.CharField(max_length=8, choices=HaulRequest.Method.choices)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    amount = models.PositiveIntegerField()
    reference = models.CharField(max_length=64, unique=True)   # our orderId at JamboPay, never used twice
    account_to = models.CharField(max_length=64, blank=True, default="")   # the owner's or their business's wallet
    paid_from = models.CharField(max_length=20, blank=True, default="")    # masked
    wallet_transaction = models.ForeignKey("payments.UserWalletTransactions", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    message = models.CharField(max_length=300, blank=True, default="")
    is_extra = models.BooleanField(default=False)              # already paid: money to return
    created = models.DateTimeField(auto_now_add=True)
    settled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created"]


class HaulRating(models.Model):
    request = models.ForeignKey(HaulRequest, related_name="ratings", on_delete=models.CASCADE)
    by = models.CharField(max_length=10)   # CUSTOMER / OWNER
    stars = models.PositiveSmallIntegerField()
    comment = models.CharField(max_length=500, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["request", "by"], name="one_haul_rating_each")]


class HaulReport(models.Model):
    class Kind(models.TextChoices):
        DAMAGE = "DAMAGE", "Damaged or missing goods"
        PRICE = "PRICE", "Price"
        PAYMENT = "PAYMENT", "Payment"
        NO_SHOW = "NO_SHOW", "Did not turn up"
        BEHAVIOUR = "BEHAVIOUR", "Behaviour"
        TOKENS = "TOKENS", "Tokens to give back"   # opened by WaziPOS itself
        OTHER = "OTHER", "Something else"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(HaulRequest, related_name="reports", on_delete=models.CASCADE)
    raised_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.OTHER)
    details = models.TextField(blank=True, default="")
    resolved = models.BooleanField(default=False, db_index=True)
    outcome = models.TextField(blank=True, default="")
    handled_by = models.ForeignKey(Users, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    handled_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]
