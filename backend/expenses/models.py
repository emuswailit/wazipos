from django.db import models
from authentication.models import Users
from core.models import EntityRelatedModel
from core.constants import TRUE_FALSE_OPTIONS, RECURRENCE_PERIOD_OPTIONS

# Create your models here.


class EntityExpenseCategories(EntityRelatedModel):
    # Unique per business (was unique across all businesses: a second business couldn't have "FEED").
    title = models.CharField(max_length=256)
    description = models.TextField(max_length=300, null=True, blank=True)
    is_recurrent = models.CharField(
        max_length=50, choices=TRUE_FALSE_OPTIONS, default="false"
    )
    recurrence_period = models.CharField(
        max_length=50, choices=RECURRENCE_PERIOD_OPTIONS, null=True, blank=True
    )
    created_by = models.ForeignKey(
        Users,
        related_name="entity_expense_creator",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    updated_by = models.ForeignKey(
        Users,
        related_name="entity_expense_updater",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )

    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["entity", "title"], name="expense_category_title_per_entity"),
        ]

    def __str__(self) -> str:
        return self.title

    def save(self, *args, **kwargs):
        if self.title:
            self.title = self.title.upper()
        super(EntityExpenseCategories, self).save(*args, **kwargs)


class EntityExpenses(EntityRelatedModel):
    draft_id = models.CharField(
        max_length=256, null=True, blank=True,
    )
    expense_category = models.ForeignKey(
        EntityExpenseCategories,
        related_name="entity_expense_category",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    expense_date = models.DateField(null=True, blank=True)
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00, )
    description = models.TextField(max_length=300, null=True, blank=True)
    owner = models.ForeignKey(
        Users,
        related_name="entity_expense_subscription_owner",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    # Optional details any business can use; farms always do.
    payee = models.CharField(max_length=160, blank=True, default="")
    receipt_number = models.CharField(max_length=60, blank=True, default="")
    receipt_photo = models.ImageField(upload_to="expense_receipts/", null=True, blank=True)
    # Made by the system from another record ("input:<move id>": a farm input bought, "repair:<id>"):
    # shown, not edited; reports that count that record's cost themselves skip it.
    source = models.CharField(max_length=40, blank=True, default="", db_index=True)
    # The farm project (batch / herd / season) it was spent on: its profit and loss (farms/books.py).
    farm_project = models.ForeignKey(
        "farms.FarmProject", related_name="expenses", on_delete=models.SET_NULL, null=True, blank=True,
    )
    farm_plot = models.ForeignKey(
        "farms.FarmPlot", related_name="expenses", on_delete=models.SET_NULL, null=True, blank=True,
    )
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)