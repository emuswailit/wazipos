# rides/models.py
#
# Hailing a bodaboda (Omaria, 2026-12-30). Bodabodas only: matatus, tuktuks and parcels are not here.
#
#   RideSettings   one row: the on/off switch, fares, search distance and times (admin page).
#   ServiceArea    where passengers can be picked up. No active area = everywhere.
#   Rider          a sacco's boda rider who asked to take rides: papers, approval, online, position.
#   Ride           one trip, from the request to the payment.
#   RideOffer      a ride offered to one rider at a time (services/matching.py).
#   RideEvent      the ride's timeline: who did what, when.
#   RidePoint      the rider's route during the ride. Deleted after RideSettings.keep_route_days.
#   RidePayment    each attempt to pay (wallet, M-Pesa / Airtel, cash).
#   RideRating     passenger rates rider, rider rates passenger.
#   RideReport     a problem or an emergency, for WaziPOS admins.
#   RouteView      which admin opened whose route, and when.
#
# The older transport.BodabodaTrips is not used and not touched.

import uuid

from django.contrib.gis.db import models
from django.db.models import Q
from django.utils.translation import gettext_lazy as _

from network.storage import private_storage

USER = "authentication.Users"


def rider_file(instance, filename):
    """Private storage; the file name says nothing about the person."""
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "jpg").lower()[:5]
    return f"rides/riders/{uuid.uuid4().hex}.{ext}"


class RideSettings(models.Model):
    enabled = models.BooleanField(default=False)  # off: only WaziPOS admins can hail, to try it
    base_fare = models.DecimalField(max_digits=8, decimal_places=2, default=50)
    per_km = models.DecimalField(max_digits=8, decimal_places=2, default=18)
    minimum_fare = models.DecimalField(max_digits=8, decimal_places=2, default=50)
    max_trip_km = models.PositiveIntegerField(default=40)
    search_km = models.DecimalField(max_digits=5, decimal_places=2, default=3)       # the first riders asked
    max_search_km = models.DecimalField(max_digits=5, decimal_places=2, default=8)   # widened to this
    answer_seconds = models.PositiveIntegerField(default=20)    # a rider's time to answer
    search_seconds = models.PositiveIntegerField(default=180)   # then the request closes
    fresh_seconds = models.PositiveIntegerField(default=120)    # older positions are not offered rides
    emergency_number = models.CharField(max_length=20, default="999")
    keep_route_days = models.PositiveIntegerField(default=90)
    # Tokens (services/tokens.py): a flat charge for each ride a rider accepts, never a share of the fare.
    tokens_on = models.BooleanField(default=False)
    tokens_per_ride = models.PositiveIntegerField(default=3)
    free_tokens = models.PositiveIntegerField(default=50)       # to a rider the first time they start work with tokens on
    updated_by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Ride settings"

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


class ServiceArea(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=120)
    centre = models.PointField(srid=4326)
    radius_km = models.DecimalField(max_digits=6, decimal_places=2, default=5)
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Rider(models.Model):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", _("Papers not sent")
        PENDING = "PENDING", _("Waiting for approval")
        APPROVED = "APPROVED", _("Approved")
        REJECTED = "REJECTED", _("Not approved")
        SUSPENDED = "SUSPENDED", _("Suspended")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(USER, related_name="ride_rider", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT, db_index=True)
    status_reason = models.CharField(max_length=300, blank=True, default="")
    reviewed_by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    licence_number = models.CharField(max_length=60, blank=True, default="")
    licence_expiry = models.DateField(null=True, blank=True)
    licence_photo = models.FileField(upload_to=rider_file, storage=private_storage, null=True, blank=True)
    insurance_number = models.CharField(max_length=60, blank=True, default="")
    insurance_expiry = models.DateField(null=True, blank=True)
    insurance_photo = models.FileField(upload_to=rider_file, storage=private_storage, null=True, blank=True)
    photo = models.FileField(upload_to=rider_file, storage=private_storage, null=True, blank=True)

    # Riders registered with a passport: the number a WaziPOS admin confirmed by eye, who and when
    # (services/passports.py). Riders with a national ID are checked with the national register.
    passport_number = models.CharField(max_length=50, blank=True, default="")
    passport_confirmed_by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    passport_confirmed_at = models.DateTimeField(null=True, blank=True)

    online = models.BooleanField(default=False, db_index=True)
    online_since = models.DateTimeField(null=True, blank=True)
    takes_rides = models.BooleanField(default=True)
    takes_deliveries = models.BooleanField(default=False)
    # Where they are, only while online (cleared when they go offline).
    last_point = models.PointField(srid=4326, null=True, blank=True)
    last_heading = models.FloatField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)

    rating_total = models.PositiveIntegerField(default=0)
    rating_count = models.PositiveIntegerField(default=0)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]

    @property
    def rating(self):
        return round(self.rating_total / self.rating_count, 1) if self.rating_count else None


class Ride(models.Model):
    class Status(models.TextChoices):
        SEARCHING = "SEARCHING", _("Finding a rider")
        ACCEPTED = "ACCEPTED", _("Rider on the way")
        ARRIVED = "ARRIVED", _("Rider at pickup")
        ONGOING = "ONGOING", _("On trip")
        ENDED = "ENDED", _("Payment due")       # at the destination, not paid yet
        COMPLETED = "COMPLETED", _("Completed")
        CANCELLED = "CANCELLED", _("Cancelled")
        NO_RIDER = "NO_RIDER", _("No rider found")

    # The passenger can't hail again while in one of these.
    OPEN = ("SEARCHING", "ACCEPTED", "ARRIVED", "ONGOING", "ENDED")
    # The rider is taken while in one of these; unpaid rides don't stop them working.
    WITH_RIDER = ("ACCEPTED", "ARRIVED", "ONGOING")

    class Method(models.TextChoices):
        WALLET = "WALLET", _("WaziPOS wallet")
        MOBILE = "MOBILE", _("M-Pesa / Airtel Money")
        CASH = "CASH", _("Cash")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=12, unique=True)
    passenger = models.ForeignKey(USER, related_name="rides_taken", on_delete=models.CASCADE)
    rider = models.ForeignKey(Rider, related_name="rides", on_delete=models.SET_NULL, null=True, blank=True)
    vehicle = models.ForeignKey("transport.Vehicles", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    plate = models.CharField(max_length=30, blank=True, default="")
    sacco = models.ForeignKey("authentication.Entities", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    is_demo = models.BooleanField(default=False)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SEARCHING, db_index=True)

    pickup = models.PointField(srid=4326)
    pickup_name = models.CharField(max_length=200)
    destination = models.PointField(srid=4326)
    destination_name = models.CharField(max_length=200)
    km = models.DecimalField(max_digits=7, decimal_places=2)
    minutes = models.PositiveIntegerField(default=0)
    route = models.TextField(blank=True, default="")      # encoded polyline of the planned road route
    is_estimate = models.BooleanField(default=False)      # straight-line estimate (maps unavailable)
    fare = models.DecimalField(max_digits=8, decimal_places=2)
    rates = models.JSONField(default=dict)                # base, per km and minimum when it was priced
    method = models.CharField(max_length=8, choices=Method.choices, default=Method.CASH)

    start_code = models.CharField(max_length=4)
    share_token = models.CharField(max_length=43, null=True, blank=True, unique=True)
    told = models.JSONField(default=dict)                 # which nearby notices were already sent
    travelled_km = models.DecimalField(max_digits=7, decimal_places=2, default=0)
    # Where the passenger is, only while their ride screen is open (cleared when the ride ends).
    passenger_point = models.PointField(srid=4326, null=True, blank=True)
    passenger_seen_at = models.DateTimeField(null=True, blank=True)

    created = models.DateTimeField(auto_now_add=True, db_index=True)
    search_started_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    arrived_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.CharField(max_length=10, blank=True, default="")  # PASSENGER / RIDER / ADMIN
    cancel_reason = models.CharField(max_length=300, blank=True, default="")
    cleared_reason = models.CharField(max_length=300, blank=True, default="")  # an admin let an unpaid fare go
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(
                fields=["passenger"], name="one_open_ride_per_passenger",
                condition=Q(status__in=["SEARCHING", "ACCEPTED", "ARRIVED", "ONGOING", "ENDED"]),
            ),
            models.UniqueConstraint(
                fields=["rider"], name="one_live_ride_per_rider",
                condition=Q(status__in=["ACCEPTED", "ARRIVED", "ONGOING"]),
            ),
        ]

    def __str__(self):
        return f"{self.code} ({self.status})"


class RideOffer(models.Model):
    class Status(models.TextChoices):
        OFFERED = "OFFERED", _("Waiting for an answer")
        ACCEPTED = "ACCEPTED", _("Accepted")
        DECLINED = "DECLINED", _("Declined")
        EXPIRED = "EXPIRED", _("Not answered")
        WITHDRAWN = "WITHDRAWN", _("Withdrawn")   # the passenger cancelled first
        DROPPED = "DROPPED", _("Accepted, then cancelled")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    ride = models.ForeignKey(Ride, related_name="offers", on_delete=models.CASCADE)
    rider = models.ForeignKey(Rider, related_name="offers", on_delete=models.CASCADE)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OFFERED, db_index=True)
    km_away = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    created = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    answered_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(fields=["ride", "rider"], name="rider_asked_once_per_ride"),
            models.UniqueConstraint(fields=["ride"], condition=Q(status="OFFERED"), name="one_rider_asked_at_a_time"),
            models.UniqueConstraint(fields=["rider"], condition=Q(status="OFFERED"), name="one_offer_per_rider"),
        ]


class RideEvent(models.Model):
    ride = models.ForeignKey(Ride, related_name="events", on_delete=models.CASCADE)
    kind = models.CharField(max_length=30)
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["at", "id"]


class RidePoint(models.Model):
    ride = models.ForeignKey(Ride, related_name="points", on_delete=models.CASCADE)
    point = models.PointField(srid=4326)
    on_trip = models.BooleanField(default=False)  # False: on the way to the pickup
    at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ["at", "id"]


class RidePayment(models.Model):
    class Status(models.TextChoices):
        AWAITING_OTP = "AWAITING_OTP", _("Waiting for the OTP")
        PENDING = "PENDING", _("Waiting for confirmation")
        SUCCESS = "SUCCESS", _("Paid")
        FAILED = "FAILED", _("Not paid")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    ride = models.ForeignKey(Ride, related_name="payments", on_delete=models.CASCADE)
    method = models.CharField(max_length=8, choices=Ride.Method.choices)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    amount = models.DecimalField(max_digits=8, decimal_places=2)
    # Our orderId at JamboPay, saved before anything is asked of it; never used twice.
    reference = models.CharField(max_length=64, unique=True)
    psp_reference = models.CharField(max_length=120, blank=True, default="")
    # The rider's own wallet the money went to; empty for cash.
    account_to = models.CharField(max_length=64, blank=True, default="")
    paid_from = models.CharField(max_length=20, blank=True, default="")  # masked phone number
    wallet_transaction = models.ForeignKey("payments.UserWalletTransactions", related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    message = models.CharField(max_length=300, blank=True, default="")
    is_extra = models.BooleanField(default=False)  # the ride was already paid: money to return
    created = models.DateTimeField(auto_now_add=True)
    settled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created"]


class RideRating(models.Model):
    class By(models.TextChoices):
        PASSENGER = "PASSENGER", _("Passenger")
        RIDER = "RIDER", _("Rider")

    ride = models.ForeignKey(Ride, related_name="ratings", on_delete=models.CASCADE)
    by = models.CharField(max_length=10, choices=By.choices)
    stars = models.PositiveSmallIntegerField()
    comment = models.CharField(max_length=500, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["ride", "by"], name="one_rating_each_per_ride")]


class RideReport(models.Model):
    class Kind(models.TextChoices):
        EMERGENCY = "EMERGENCY", _("Emergency")
        SAFETY = "SAFETY", _("Safety or riding")
        BEHAVIOUR = "BEHAVIOUR", _("Behaviour")
        FARE = "FARE", _("Fare")
        PAYMENT = "PAYMENT", _("Payment")
        LOST_ITEM = "LOST_ITEM", _("Lost item")
        OTHER = "OTHER", _("Something else")

    class Status(models.TextChoices):
        OPEN = "OPEN", _("Open")
        IN_PROGRESS = "IN_PROGRESS", _("Being handled")
        RESOLVED = "RESOLVED", _("Resolved")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    ride = models.ForeignKey(Ride, related_name="reports", on_delete=models.CASCADE, null=True, blank=True)
    raised_by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)  # empty: the system
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.OTHER, db_index=True)
    details = models.TextField(blank=True, default="")
    point = models.PointField(srid=4326, null=True, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.OPEN, db_index=True)
    outcome = models.TextField(blank=True, default="")
    handled_by = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True, blank=True)
    handled_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class RouteView(models.Model):
    ride = models.ForeignKey(Ride, related_name="route_views", on_delete=models.CASCADE)
    admin = models.ForeignKey(USER, related_name="+", on_delete=models.SET_NULL, null=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at"]
