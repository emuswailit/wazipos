from authentication.pii import EncryptedEmailField, EncryptedEmailTextField, EncryptedNameField, EncryptedPhoneField  # noqa: F401
import uuid
import profile
from rest_framework.validators import UniqueTogetherValidator
from django.db import models
from core.models import EntityRelatedModel
from network.storage import private_storage
from authentication.models import Cadres, Departments, Entities, EntityBranches, Profiles, Roles, Users
from django.db.models.signals import post_save
from django.dispatch import receiver


class Designations(EntityRelatedModel):
    TENURE_CHOICES = (
        ("CONTRACTUAL", "CONTRACTUAL"),
        ("INTERNSHIP", "INTERNSHIP"),
        ("LOCUM", "LOCUM"),
        ("PERMANENT", "PERMANENT"),
        ("TEMPORARY", "TEMPORARY"),
    )

    cadre = models.ForeignKey(Cadres, on_delete=models.CASCADE, null=True, blank=True)
    title = models.CharField(
        max_length=240,
    )
    description = models.TextField(null=True, blank=True)
    tenure = models.CharField(max_length=255, choices=TENURE_CHOICES)
    total_slots = models.IntegerField()
    duration_in_months = models.IntegerField(default=0)
    advertised_slots = models.IntegerField(default=0)
    filled_slots = models.IntegerField(default=0)
    open_slots = models.IntegerField(default=0)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["title", "entity"],
                name="Designation title is unique per entity",
            ),
        ]

    def vacant_slots(self):
        return self.total_slots - self.filled_slots

    def advertised(self):
        return self.advertised_slots > 0

    def __str__(self):
        return f"{self.title}"

    def save(self, *args, **kwargs):
        self.title = self.title.upper()
        self.open_slots = self.total_slots - self.filled_slots
        super(Designations, self).save(*args, **kwargs)


def _share_code():
    """Short, unambiguous code for public job links (wazipos.co.ke/job/<code>)."""
    import secrets

    alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    return "".join(secrets.choice(alphabet) for _ in range(8))


class Adverts(EntityRelatedModel):
    """
    A job opening an entity advertises on the WaziPOS jobs board.

    Permanent posts and locum (short, shift-based) cover share one model: locums
    carry dates / hours / a day or shift rate, permanent posts a monthly salary
    range. Anyone signed in can browse and apply; the public link
    (/job/<share_code>) shows a teaser only — full details need an account.
    """

    EMPLOYMENT_TYPES = (
        ("PERMANENT", "PERMANENT"),
        ("LOCUM", "LOCUM"),
        ("CONTRACT", "CONTRACT"),
        ("INTERNSHIP", "INTERNSHIP"),
        ("TEMPORARY", "TEMPORARY"),
    )
    STATUSES = (
        ("DRAFT", "DRAFT"),
        ("OPEN", "OPEN"),
        ("PAUSED", "PAUSED"),
        ("CLOSED", "CLOSED"),
        ("FILLED", "FILLED"),
    )
    PAY_PERIODS = (
        ("HOUR", "HOUR"),
        ("SHIFT", "SHIFT"),
        ("DAY", "DAY"),
        ("WEEK", "WEEK"),
        ("MONTH", "MONTH"),
        ("YEAR", "YEAR"),
    )

    entity = models.ForeignKey(Entities, on_delete=models.CASCADE)
    designation = models.ForeignKey(Designations, on_delete=models.CASCADE)
    cadre = models.ForeignKey(Cadres, on_delete=models.SET_NULL, null=True, blank=True, related_name="job_adverts")
    closes = models.DateField()
    vacancies = models.PositiveIntegerField()
    filled = models.PositiveIntegerField(default=0)
    # Not unique: many businesses hire a "Pharmacist", and the same one may re-advertise.
    title = models.CharField(max_length=160)
    description = models.TextField(null=True, blank=True)
    responsibilities = models.TextField(null=True, blank=True)
    requirements = models.TextField(null=True, blank=True)
    benefits = models.TextField(null=True, blank=True)

    employment_type = models.CharField(max_length=20, choices=EMPLOYMENT_TYPES, default="PERMANENT", db_index=True)
    status = models.CharField(max_length=10, choices=STATUSES, default="OPEN", db_index=True)
    share_code = models.CharField(max_length=12, unique=True, null=True, blank=True, db_index=True)

    # Where (defaults to the business's own town / county when blank).
    work_location = models.CharField(max_length=200, null=True, blank=True)

    # Pay: a range, per period. Hidden on the board when show_pay is off.
    pay_min = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    pay_max = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    pay_period = models.CharField(max_length=10, choices=PAY_PERIODS, default="MONTH")
    show_pay = models.BooleanField(default=True)

    # Locum / short-term cover.
    starts_on = models.DateField(null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)
    shift_hours = models.CharField(max_length=120, null=True, blank=True)

    # Professional hiring.
    min_experience_years = models.PositiveIntegerField(default=0)
    requires_license = models.BooleanField(default=False)
    license_body = models.CharField(max_length=120, null=True, blank=True)  # e.g. PPB, KMPDC, NCK
    contact_email = models.EmailField(null=True, blank=True)

    views_count = models.PositiveIntegerField(default=0)
    applications_count = models.PositiveIntegerField(default=0)
    # Set when the advert first went live and its WaziPOS tokens were taken (user rule, 2026-12-12:
    # businesses pay tokens to post vacancies; drafts are free, re-opening is free).
    posted_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    owner = models.ForeignKey(
        Users, related_name="advert_created_by", on_delete=models.CASCADE
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["status", "closes"])]

    def save(self, *args, **kwargs):
        self.title = (self.title or "").strip()
        if not self.share_code:
            for _ in range(6):
                code = _share_code()
                if not Adverts.objects.filter(share_code=code).exists():
                    self.share_code = code
                    break
        # is_active mirrors the status for older screens.
        self.is_active = self.status == "OPEN"
        super(Adverts, self).save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} — {self.entity_id}"


class CurriculumVitae(models.Model):
    """
    A user's CV built in WaziPOS (Jobs → My CV). `data` holds the sections the form
    edits; `html` is the rendered CV the app made (used for the share link and for
    employers when it's attached to an application).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(Users, on_delete=models.CASCADE, related_name="cvs")
    title = models.CharField(max_length=120, default="My CV")
    template = models.CharField(max_length=20, default="modern")
    accent = models.CharField(max_length=9, default="#2a6ff3")
    data = models.JSONField(default=dict, blank=True)
    html = models.TextField(null=True, blank=True)
    share_token = models.CharField(max_length=40, unique=True, null=True, blank=True)
    is_public = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated"]

    def __str__(self):
        return f"{self.title} ({self.user_id})"


class JobApplications(EntityRelatedModel):
    """A user's application to an advert. One per user per advert."""

    STATUSES = (
        ("SUBMITTED", "SUBMITTED"),
        ("SHORTLISTED", "SHORTLISTED"),
        ("INTERVIEW", "INTERVIEW"),
        ("OFFERED", "OFFERED"),
        ("HIRED", "HIRED"),
        ("REJECTED", "REJECTED"),
        ("WITHDRAWN", "WITHDRAWN"),
    )

    advert = models.ForeignKey(Adverts, on_delete=models.CASCADE, related_name="applications")
    applicant = models.ForeignKey(Users, on_delete=models.CASCADE, related_name="job_applications")
    status = models.CharField(max_length=12, choices=STATUSES, default="SUBMITTED", db_index=True)

    cover_note = models.TextField(null=True, blank=True)
    phone = EncryptedPhoneField(max_length=20)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    email = EncryptedEmailField(null=True, blank=True)
    email_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    license_number = models.CharField(max_length=80, null=True, blank=True)
    years_experience = models.PositiveIntegerField(default=0)
    available_from = models.DateField(null=True, blank=True)
    expected_pay = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    cv = models.FileField(upload_to="jobs/cv/", null=True, blank=True)
    wazi_cv = models.ForeignKey("CurriculumVitae", on_delete=models.SET_NULL, null=True, blank=True, related_name="applications")

    # Employer side.
    employer_notes = models.TextField(null=True, blank=True)
    interview_at = models.DateTimeField(null=True, blank=True)
    interview_location = models.CharField(max_length=200, null=True, blank=True)
    message_to_applicant = models.TextField(null=True, blank=True)
    decided_by = models.ForeignKey(Users, on_delete=models.SET_NULL, null=True, blank=True, related_name="job_decisions")
    # The employer paid WaziPOS tokens to open this shortlisted applicant's CV and contact details
    # (user rule, 2026-12-12). Job seekers never pay: their CVs are free to make and send.
    cv_unlocked_at = models.DateTimeField(null=True, blank=True)
    cv_unlocked_by = models.ForeignKey(Users, on_delete=models.SET_NULL, null=True, blank=True, related_name="job_cv_unlocks")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        constraints = [
            models.UniqueConstraint(fields=["advert", "applicant"], name="one_application_per_advert"),
        ]

    def __str__(self):
        return f"{self.applicant_id} → {self.advert_id} ({self.status})"


class Employees(EntityRelatedModel):
    """
    A profile should only have one instance of employee. Only entity should be changed when user moves to another entity
    """

    ACTIVE_CHOICES = (
        ("true", "true"),
        ("false", "false"),
    )
    entity = models.ForeignKey(Entities, on_delete=models.CASCADE)
    department = models.ForeignKey(
        Departments, on_delete=models.CASCADE, null=True, blank=True
    )
    designation = models.ForeignKey(
        Designations,
        on_delete=models.CASCADE,
        related_name="employees",
        null=True,
        blank=True,
    )
    user = models.ForeignKey(Users, on_delete=models.CASCADE)
    advert = models.ForeignKey(Adverts, on_delete=models.CASCADE, null=True, blank=True)
    hire_date = models.DateField(null=True, blank=True)
    counter_discount_limit = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00
    )
    is_active = models.CharField(choices=ACTIVE_CHOICES, default="true", max_length=5)
    is_authorized = models.CharField(
        choices=ACTIVE_CHOICES, default="false", max_length=5
    )
    
    # 🌟 NEW: Flag to indicate if this employee can fulfil deliveries
    can_deliver = models.BooleanField(
        default=False, 
        help_text="Check if this employee is allowed to fulfil deliveries (e.g., riders, drivers, clerks)."
    )
    
    terminal_date = models.DateField(null=True, blank=True)
    owner = models.ForeignKey(
        Users, related_name="employee_created_by", on_delete=models.CASCADE
    )
    assigned_branches = models.ManyToManyField(EntityBranches, blank=True)
    current_branch = models.ForeignKey(
        EntityBranches, 
        blank=True, 
        null=True, 
        on_delete=models.DO_NOTHING, 
        related_name="current_assigned_outlet"
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.user.first_name} {self.user.last_name}"

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "entity"],
                name="One can be employed only once in an organisation",
            ),
        ]


class Salaries(EntityRelatedModel):
    employee = models.ForeignKey(
        Employees, on_delete=models.CASCADE, related_name="salaries"
    )
    basic_salary = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    house_allowance = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    other_allowance = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    total_tax = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    is_active = models.BooleanField(default=True)
    owner = models.ForeignKey(Users, on_delete=models.CASCADE)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


@receiver(post_save, sender=Employees)
def create_employee_salary(sender, instance, created, **kwargs):
    if created:
        Salaries.objects.create(
            employee=instance, entity=instance.entity, owner=instance.owner
        )

class StaffOnboarding(EntityRelatedModel):
    """
    Express "add a person" for any business's super admin (employees/express.py).

    The admin, ideally on a phone (camera + crop), captures the person's details:
      1. Kenya: national ID checked against IPRS; the admin compares the result with
         the card in hand. Elsewhere: names typed from the ID / passport.
      2. Photos: both sides of the ID and a face photo (cropped on the phone).
      3. A code is sent by SMS to the person's phone; they read it to the admin, who
         enters it. Only then is the WaziPOS user created (names from IPRS), added as
         an employee / transport personnel / bodaboda rider, and a password is SMSed.
      4. A verification link is emailed; once the person opens it, a NEW password is
         sent by SMS and email and the onboarding is complete.
    Nothing is created for an abandoned onboarding: everything waits on this row.
    """

    class Status(models.TextChoices):
        ID_CHECKED = "ID_CHECKED", "ID checked"
        PHONE_PENDING = "PHONE_PENDING", "Waiting for the phone code"
        EMAIL_PENDING = "EMAIL_PENDING", "Waiting for the email link"
        COMPLETE = "COMPLETE", "Complete"
        CANCELLED = "CANCELLED", "Cancelled"

    class Category(models.TextChoices):
        EMPLOYEE = "EMPLOYEE", "Employee"
        TRANSPORT_STAFF = "TRANSPORT_STAFF", "Transport staff (employee + personnel)"
        BODABODA = "BODABODA", "Bodaboda rider (not an employee)"
        MEMBER = "MEMBER", "Sacco member / investor (not an employee)"
        # Agent network (network app): agents added by a super agent, field assistants hired by an agent.
        NETWORK_AGENT = "NETWORK_AGENT", "Agent (super agent's network)"
        FIELD_ASSISTANT = "FIELD_ASSISTANT", "Field assistant (hired by an agent)"

    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ID_CHECKED, db_index=True)
    category = models.CharField(max_length=20, choices=Category.choices, default=Category.EMPLOYEE)

    # Identity. iprs = the IPRS record as checked (names are taken from here, never from the app).
    country_code = models.CharField(max_length=6, default="KE")
    identifier_type = models.CharField(max_length=20, default="NationalId")
    identifier_number = models.CharField(max_length=50)
    iprs = models.JSONField(default=dict, blank=True)
    iprs_checked = models.BooleanField(default=False)
    first_name = EncryptedNameField(max_length=120, blank=True, default="")
    first_name_tokens = models.TextField(blank=True, default="", editable=False)
    middle_name = EncryptedNameField(max_length=120, blank=True, default="")
    middle_name_tokens = models.TextField(blank=True, default="", editable=False)
    last_name = EncryptedNameField(max_length=120, blank=True, default="")
    last_name_tokens = models.TextField(blank=True, default="", editable=False)
    gender = models.CharField(max_length=10, null=True, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)

    # Contact.
    dial_code = models.CharField(max_length=6, default="254")
    phone = EncryptedPhoneField(max_length=20, blank=True, default="")
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    email = EncryptedEmailField(blank=True, default="")
    email_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)

    # Photos (cropped on the device), moved to the user's records on confirmation.
    # ID photos are private (network/storage.py): never in the public media folder. Older ones are
    # moved by `manage.py move_id_photos_private`.
    id_front = models.FileField(upload_to="staff_onboarding/id/", storage=private_storage, null=True, blank=True)
    id_back = models.FileField(upload_to="staff_onboarding/id/", storage=private_storage, null=True, blank=True)
    photo = models.FileField(upload_to="staff_onboarding/photo/", null=True, blank=True)

    # Bodaboda riders with a new motorcycle: its logbook, copied to the vehicle on confirmation.
    logbook = models.FileField(upload_to="staff_onboarding/logbook/", storage=private_storage, null=True, blank=True)

    # Bodaboda riders: what the reader saw on the ID photo against the typed number
    # (employees/id_photos.py): {"status": MATCH | MISMATCH | UNREADABLE | OFF, "read", "by_eye"}.
    id_check = models.JSONField(default=dict, blank=True)

    # Placement: {"roles": [...], "designation", "department", "hire_date", "can_deliver",
    #             "personnel_type", "tenure", "retire_date", "branch",
    #             "motorcycle" (riders: transport/utils/rider_bikes.py)}.
    placement = models.JSONField(default=dict, blank=True)

    # The phone code (hashed; a few attempts).
    code_hash = models.CharField(max_length=128, null=True, blank=True)
    code_sent_at = models.DateTimeField(null=True, blank=True)
    code_expires_at = models.DateTimeField(null=True, blank=True)
    code_attempts = models.PositiveSmallIntegerField(default=0)
    codes_sent = models.PositiveSmallIntegerField(default=0)
    sms_error = models.CharField(max_length=255, null=True, blank=True)

    # Results.
    user = models.ForeignKey(Users, on_delete=models.SET_NULL, null=True, blank=True, related_name="staff_onboardings")
    existing_user = models.BooleanField(default=False)
    employee = models.ForeignKey(Employees, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    personnel_id = models.UUIDField(null=True, blank=True)
    phone_confirmed_at = models.DateTimeField(null=True, blank=True)
    password_sms_at = models.DateTimeField(null=True, blank=True)
    email_sent_at = models.DateTimeField(null=True, blank=True)
    email_confirmed_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created"]
        indexes = [models.Index(fields=["entity", "status"])]

    def __str__(self):
        return f"{self.first_name} {self.last_name} → {self.entity_id} ({self.status})"


class JobMessages(models.Model):
    """
    The conversation between a business and a job seeker about one application (user rule,
    2026-12-12): every talk stays on WaziPOS and WaziPOS can see it. Phone numbers, emails and
    chat links typed in are hidden from the other side (original kept for WaziPOS admins only),
    so talks don't move off the platform. Status changes are logged here as SYSTEM lines.
    Service: employees/job_talk.py.
    """

    class Side(models.TextChoices):
        EMPLOYER = "EMPLOYER", "Business"
        APPLICANT = "APPLICANT", "Job seeker"
        SYSTEM = "SYSTEM", "WaziPOS"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    application = models.ForeignKey(JobApplications, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(Users, on_delete=models.SET_NULL, null=True, blank=True, related_name="job_messages_sent")
    side = models.CharField(max_length=10, choices=Side.choices)
    body = models.TextField()  # what both sides see (contacts hidden)
    original_body = models.TextField(blank=True, default="")  # WaziPOS admins only, when something was hidden
    had_contacts = models.BooleanField(default=False, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)  # read by the other side
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["created"]
        indexes = [models.Index(fields=["application", "created"])]

    def __str__(self):
        return f"{self.side} on {self.application_id}: {self.body[:40]}"
