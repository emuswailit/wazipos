# network/models.py — the agent network: Super agent -> Agent -> Field assistant.
#
# Everyone in it is a User first (identity: IPRS national ID, both ID sides, three names, phone
# code, confirmed email, user wallet — network/identity.py). What differs is the documents asked
# for and the ROLE, held in exactly ONE NetworkMembership per user (never two roles, never two
# super agents). Rules: network/services.py. Money: network/earnings.py.

import uuid

from django.db import models
from django.db.models import Q
from django.utils.translation import gettext_lazy as _

from authentication.pii import EncryptedNameField, EncryptedPhoneField
from network.storage import private_storage


def _doc_path(instance, filename):
    ext = (filename.rsplit(".", 1)[-1] if "." in filename else "bin").lower()[:5]
    return f"network/{instance.__class__.__name__.lower()}/{uuid.uuid4().hex}.{ext}"


class SuperAgentProfile(models.Model):
    """The KYB file of a SuperAgent business (Entities, entity_type "SuperAgent"). WaziPOS admins approve it."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", _("Being filled in")
        PENDING = "PENDING", _("Waiting for WaziPOS approval")
        APPROVED = "APPROVED", _("Approved")
        REJECTED = "REJECTED", _("Rejected")
        SUSPENDED = "SUSPENDED", _("Suspended")
        CLOSED = "CLOSED", _("Closed (agents and businesses moved to another super agent)")

    class Registration(models.TextChoices):
        COMPANY = "COMPANY", _("Limited company (certificate of incorporation)")
        BUSINESS_NAME = "BUSINESS_NAME", _("Business name (certificate of registration)")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.OneToOneField("authentication.Entities", related_name="super_agent_profile", on_delete=models.CASCADE)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT, db_index=True)
    registration_kind = models.CharField(max_length=15, choices=Registration.choices, default=Registration.BUSINESS_NAME)
    registration_number = models.CharField(max_length=40, blank=True, default="", db_index=True)
    registered_name = models.CharField(max_length=200, blank=True, default="")
    kra_pin = models.CharField(max_length=20, blank=True, default="", db_index=True)
    # VAT-registered super agents are paid VAT (network.vat_pct) on top of their commission.
    vat_registered = models.BooleanField(default=False)
    certificate = models.FileField(upload_to=_doc_path, storage=private_storage, null=True, blank=True)
    cr12 = models.FileField(upload_to=_doc_path, storage=private_storage, null=True, blank=True)
    # The house super agent (Wazipos Commercial Technologies): its override stays in escrow.
    is_house = models.BooleanField(default=False)
    submitted_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey("authentication.Users", related_name="super_agents_reviewed", on_delete=models.SET_NULL, null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.CharField(max_length=500, blank=True, default="")
    # The super agent terms (network/terms.py) accepted by its owner when sending it for approval.
    terms_version = models.CharField(max_length=20, blank=True, default="")
    terms_accepted_at = models.DateTimeField(null=True, blank=True)
    terms_accepted_by = models.ForeignKey("authentication.Users", related_name="super_agent_terms_accepted", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]

    def __str__(self):
        return f"{self.entity.title} ({self.status})"


class NetworkMembership(models.Model):
    """
    A user's ONE role in the network (the database allows one live membership per user):
    SUPER_AGENT (owner / administrator of a super agent), AGENT, or FIELD_ASSISTANT (hired by an agent).
    """

    class Role(models.TextChoices):
        SUPER_AGENT = "SUPER_AGENT", _("Super agent owner / administrator")
        AGENT = "AGENT", _("Agent")
        FIELD_ASSISTANT = "FIELD_ASSISTANT", _("Field assistant")

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Waiting for approval or checks")
        ACTIVE = "ACTIVE", _("Active")
        SUSPENDED = "SUSPENDED", _("Suspended")
        ENDED = "ENDED", _("Left the network")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("authentication.Users", related_name="network_memberships", on_delete=models.CASCADE)
    role = models.CharField(max_length=16, choices=Role.choices, db_index=True)
    super_agent = models.ForeignKey(SuperAgentProfile, related_name="members", on_delete=models.PROTECT)
    # AGENT: their Agents row. FIELD_ASSISTANT: the hiring agent's row.
    agent = models.ForeignKey("authentication.Agents", related_name="network_members", on_delete=models.PROTECT, null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    # Existing agents / onboarders moved in: identity checks + wallet due by then (earnings held).
    grace_until = models.DateField(null=True, blank=True)
    added_by = models.ForeignKey("authentication.Users", related_name="network_members_added", on_delete=models.SET_NULL, null=True, blank=True)
    approved_by = models.ForeignKey("authentication.Users", related_name="network_members_approved", on_delete=models.SET_NULL, null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=300, blank=True, default="")
    # The role's terms (network/terms.py), accepted by the person before they start.
    terms_version = models.CharField(max_length=20, blank=True, default="")
    terms_accepted_at = models.DateTimeField(null=True, blank=True)
    # For withholding tax certificates (individuals' KRA PIN, e.g. A012345678Z).
    kra_pin = models.CharField(max_length=11, blank=True, default="")
    # Who the member wants told (and considered) if they die or can't work. Encrypted (PII rule).
    next_of_kin_name = EncryptedNameField(max_length=120, blank=True, default="")
    next_of_kin_phone = EncryptedPhoneField(max_length=20, blank=True, default="")
    next_of_kin_relationship = models.CharField(max_length=40, blank=True, default="")
    # Set by WaziPOS (two admins) after the death or incapacity of the member: their unpaid earnings are
    # paid to this WaziPOS user's wallet (next of kin / estate administrator, documents checked offline).
    payout_to = models.ForeignKey("authentication.Users", related_name="network_estates", on_delete=models.SET_NULL, null=True, blank=True)
    payout_to_note = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(fields=["user"], condition=~Q(status="ENDED"), name="network_one_live_membership_per_user"),
        ]

    def __str__(self):
        return f"{self.user_id} {self.role} @ {self.super_agent_id} ({self.status})"


class EntityNetwork(models.Model):
    """Which agent (and super agent) brought a business in, and how far it got: the basis of earnings."""

    class Status(models.TextChoices):
        ONBOARDED = "ONBOARDED", _("Onboarded")
        ACTIVE = "ACTIVE", _("Activated")
        RETAINED = "RETAINED", _("Retained (day-60 check passed)")
        LAPSED = "LAPSED", _("Did not activate / stopped trading")
        CLAWED_BACK = "CLAWED_BACK", _("Clawed back (fake, duplicate or own business)")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.OneToOneField("authentication.Entities", related_name="network", on_delete=models.CASCADE)
    agent = models.ForeignKey("authentication.Agents", related_name="network_entities", on_delete=models.PROTECT)
    super_agent = models.ForeignKey(SuperAgentProfile, related_name="network_entities", on_delete=models.PROTECT)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ONBOARDED, db_index=True)
    onboarded_at = models.DateTimeField(db_index=True)
    activated_at = models.DateTimeField(null=True, blank=True)
    retained_at = models.DateTimeField(null=True, blank=True)
    # Usage share already counted up to here (TokenLedger.created).
    usage_counted_to = models.DateTimeField(null=True, blank=True)
    commissioned_tokens = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Geofenced check-in by the agent at onboarding.
    checkin_lat = models.FloatField(null=True, blank=True)
    checkin_lng = models.FloatField(null=True, blank=True)
    checkin_distance_m = models.IntegerField(null=True, blank=True)
    # Fraud flags (duplicate owner / phone / KRA PIN / location, far check-in...): no earnings until cleared.
    flags = models.JSONField(default=list, blank=True)
    flags_cleared_by = models.ForeignKey("authentication.Users", related_name="network_flags_cleared", on_delete=models.SET_NULL, null=True, blank=True)
    starter_tokens = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    source = models.CharField(max_length=12, default="AGENT")  # AGENT | REFERRAL (signed up with the agent's link)
    # Set the first time the business is moved to another agent: the agent who brought it in.
    # Bounties belong to that agent only while the business is still theirs; usage share follows `agent`.
    onboarded_by = models.ForeignKey("authentication.Agents", related_name="network_entities_onboarded", on_delete=models.PROTECT, null=True, blank=True)
    moved_at = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-onboarded_at"]


class BusinessMoves(models.Model):
    """A network business handed from one agent to another by its super agent (audit trail)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity_network = models.ForeignKey(EntityNetwork, related_name="moves", on_delete=models.CASCADE)
    from_agent = models.ForeignKey("authentication.Agents", related_name="network_moves_out", on_delete=models.PROTECT)
    to_agent = models.ForeignKey("authentication.Agents", related_name="network_moves_in", on_delete=models.PROTECT)
    moved_by = models.ForeignKey("authentication.Users", related_name="network_moves_made", on_delete=models.SET_NULL, null=True)
    note = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class Leads(models.Model):
    """A prospect an agent registered: locked to them for network.lead_lock_days (no fights over a shop)."""

    class Stage(models.TextChoices):
        PROSPECT = "PROSPECT", _("Prospect")
        VISITED = "VISITED", _("Visited")
        DEMO = "DEMO", _("Demo given")
        SIGNED = "SIGNED", _("Signed up")
        LOST = "LOST", _("Lost")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    agent = models.ForeignKey("authentication.Agents", related_name="leads", on_delete=models.CASCADE)
    business_name = models.CharField(max_length=200)
    contact_name = models.CharField(max_length=120, blank=True, default="")
    phone = models.CharField(max_length=20, db_index=True)
    entity_type = models.CharField(max_length=40, blank=True, default="")
    town = models.CharField(max_length=120, blank=True, default="")
    lat = models.FloatField(null=True, blank=True)
    lng = models.FloatField(null=True, blank=True)
    stage = models.CharField(max_length=10, choices=Stage.choices, default=Stage.PROSPECT, db_index=True)
    locked_until = models.DateField(db_index=True)
    entity = models.ForeignKey("authentication.Entities", related_name="leads", on_delete=models.SET_NULL, null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated"]


class SupportVisits(models.Model):
    """Support given to a network business by its agent or a field assistant; the business may rate it."""

    class Kind(models.TextChoices):
        VISIT = "VISIT", _("Visit")
        CALL = "CALL", _("Call")
        TRAINING = "TRAINING", _("Training")
        SETUP = "SETUP", _("Setup / catalogue loading")
        ISSUE = "ISSUE", _("Problem solved")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entity = models.ForeignKey("authentication.Entities", related_name="support_visits", on_delete=models.CASCADE)
    by = models.ForeignKey("authentication.Users", related_name="support_visits_given", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.VISIT)
    notes = models.TextField(blank=True, default="")
    rating = models.PositiveSmallIntegerField(null=True, blank=True)  # 1..5, by the business's admin
    rated_by = models.ForeignKey("authentication.Users", related_name="support_visits_rated", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class PayoutCycles(models.Model):
    """One payout cycle (network.payout_cycle_days long). Closed: its earnings are grouped into payouts."""

    class Status(models.TextChoices):
        OPEN = "OPEN", _("Open")
        CLOSED = "CLOSED", _("Closed, payouts made")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    starts = models.DateTimeField()
    ends = models.DateTimeField(db_index=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN, db_index=True)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-starts"]


class Earnings(models.Model):
    """One earning (or clawback, negative) for a person (user) or a super agent (entity)."""

    class Kind(models.TextChoices):
        ACTIVATION = "ACTIVATION", _("Activation bounty")
        RETENTION = "RETENTION", _("Retention (day 60)")
        USAGE_SHARE = "USAGE_SHARE", _("Usage share")
        OVERRIDE = "OVERRIDE", _("Super agent override")
        TIER_BONUS = "TIER_BONUS", _("Tier bonus")
        FIELD_WORK = "FIELD_WORK", _("Field work (days × rate)")
        SERVICE = "SERVICE", _("Service (stock take, setup)")
        COMMISSION = "COMMISSION", _("Commission (before the new plan)")
        CLAWBACK = "CLAWBACK", _("Clawback")
        ADJUSTMENT = "ADJUSTMENT", _("Adjustment")

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Earned, waiting for the cycle to close")
        HELD = "HELD", _("Held")
        PAYING = "PAYING", _("In a payout")
        PAID = "PAID", _("Paid")
        CANCELLED = "CANCELLED", _("Cancelled")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey("authentication.Users", related_name="network_earnings", on_delete=models.PROTECT, null=True, blank=True)
    super_agent = models.ForeignKey(SuperAgentProfile, related_name="earnings", on_delete=models.PROTECT, null=True, blank=True)
    kind = models.CharField(max_length=12, choices=Kind.choices, db_index=True)
    entity = models.ForeignKey("authentication.Entities", related_name="network_earnings", on_delete=models.SET_NULL, null=True, blank=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    basis = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    rate = models.DecimalField(max_digits=7, decimal_places=3, default=0)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    hold_reason = models.CharField(max_length=200, blank=True, default="")
    cycle = models.ForeignKey(PayoutCycles, related_name="earnings", on_delete=models.SET_NULL, null=True, blank=True)
    payout = models.ForeignKey("network.CyclePayouts", related_name="earnings", on_delete=models.SET_NULL, null=True, blank=True)
    idem_key = models.CharField(max_length=160, unique=True)
    note = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["user", "status"]), models.Index(fields=["super_agent", "status"])]


class CyclePayouts(models.Model):
    """A cycle's earnings for one payee, paid as ONE payout from escrow (payments.OrderPayouts, kind network_earnings)."""

    class Status(models.TextChoices):
        DUE = "DUE", _("Due (waiting for release)")
        PAID = "PAID", _("Paid")
        FAILED = "FAILED", _("Failed")
        # Failed for good: its earnings went back into the next cycle (the escrow row is never retried).
        RETURNED = "RETURNED", _("Returned to the next cycle")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cycle = models.ForeignKey(PayoutCycles, related_name="payouts", on_delete=models.PROTECT)
    user = models.ForeignKey("authentication.Users", related_name="network_payouts", on_delete=models.PROTECT, null=True, blank=True)
    super_agent = models.ForeignKey(SuperAgentProfile, related_name="payouts", on_delete=models.PROTECT, null=True, blank=True)
    # amount is what is paid: gross_amount less withholding tax (network.wht_pct, remitted to KRA by WaziPOS).
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    gross_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    wht_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    wht_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # Withheld tax handed to KRA (WaziPOS records it after filing on iTax).
    wht_remitted_at = models.DateTimeField(null=True, blank=True)
    wht_remittance_ref = models.CharField(max_length=60, blank=True, default="")
    # VAT added for VAT-registered super agents (amount = gross - wht + vat).
    vat_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    vat_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.DUE, db_index=True)
    failure_noticed_at = models.DateTimeField(null=True, blank=True)  # payee and admins told it failed
    order_payout = models.ForeignKey("payments.OrderPayouts", related_name="network_payouts", on_delete=models.SET_NULL, null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class NetworkRuns(models.Model):
    """One run of the daily network job (earnings, grace, payouts): WaziPOS admins see whether it ran."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    started = models.DateTimeField(auto_now_add=True, db_index=True)
    finished = models.DateTimeField(null=True, blank=True)
    ok = models.BooleanField(default=False)
    result = models.JSONField(default=dict, blank=True)
    errors = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-started"]


class Disputes(models.Model):
    """A network member (or super agent) disagrees with an earning, a clawback or who a business belongs to."""

    class Kind(models.TextChoices):
        EARNING = "EARNING", _("An earning is wrong or missing")
        CLAWBACK = "CLAWBACK", _("A clawback")
        BUSINESS = "BUSINESS", _("Who a business belongs to")
        STATUS = "STATUS", _("A suspension or ending")
        OTHER = "OTHER", _("Something else")

    class Status(models.TextChoices):
        OPEN = "OPEN", _("Open")
        RESOLVED = "RESOLVED", _("Resolved")
        REJECTED = "REJECTED", _("Not upheld")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    raised_by = models.ForeignKey("authentication.Users", related_name="network_disputes", on_delete=models.CASCADE)
    super_agent = models.ForeignKey(SuperAgentProfile, related_name="disputes", on_delete=models.SET_NULL, null=True, blank=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.OTHER)
    earning = models.ForeignKey(Earnings, related_name="disputes", on_delete=models.SET_NULL, null=True, blank=True)
    entity = models.ForeignKey("authentication.Entities", related_name="network_disputes", on_delete=models.SET_NULL, null=True, blank=True)
    details = models.TextField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN, db_index=True)
    resolution = models.TextField(blank=True, default="")
    resolved_by = models.ForeignKey("authentication.Users", related_name="network_disputes_resolved", on_delete=models.SET_NULL, null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    # A screenshot, receipt or letter (private storage; WaziPOS admins and the person who raised it).
    attachment = models.FileField(upload_to="network/disputes/", storage=private_storage, null=True, blank=True)
    last_reminded_at = models.DateTimeField(null=True, blank=True)  # admins reminded it is past the reply target
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class AdminActions(models.Model):
    """
    Every change a WaziPOS admin makes in the agent network (the log), and the big ones that need a
    SECOND admin (closing a super agent, changing its owner, moving an agent, writing off a debt,
    paying an estate): requested by one admin, approved (and then carried out) by another.
    """

    class Status(models.TextChoices):
        PENDING = "PENDING", _("Waiting for a second admin")
        DONE = "DONE", _("Done")
        REJECTED = "REJECTED", _("Rejected")
        CANCELLED = "CANCELLED", _("Cancelled")
        FAILED = "FAILED", _("Approved but could not be done")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    action = models.CharField(max_length=40, db_index=True)
    summary = models.CharField(max_length=300, blank=True, default="")
    payload = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DONE, db_index=True)
    requested_by = models.ForeignKey("authentication.Users", related_name="network_admin_actions", on_delete=models.SET_NULL, null=True)
    decided_by = models.ForeignKey("authentication.Users", related_name="network_admin_decisions", on_delete=models.SET_NULL, null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=300, blank=True, default="")
    result = models.JSONField(default=dict, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]
