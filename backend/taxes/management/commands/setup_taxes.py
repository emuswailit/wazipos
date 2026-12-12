# python manage.py setup_taxes [--days 90]
# Once after deploying the tax module: a tax profile for every business (core/tax.py reads it on
# every sale), and tax invoices for sales paid in the last --days days.
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Create tax profiles for all businesses and issue tax invoices for recent paid sales"

    def add_arguments(self, parser):
        parser.add_argument("--days", type=int, default=90)

    def handle(self, *args, **opts):
        from authentication.models import Entities
        from taxes.invoices import sweep
        from taxes.models import EntityTaxProfile

        have = set(EntityTaxProfile.objects.values_list("entity_id", flat=True))
        missing = [EntityTaxProfile(entity_id=pk) for pk in Entities.objects.exclude(id__in=have).values_list("id", flat=True)]
        EntityTaxProfile.objects.bulk_create(missing, batch_size=500, ignore_conflicts=True)
        self.stdout.write(f"Tax profiles created: {len(missing)}")
        issued = sweep(days=opts["days"], limit_per_kind=100000)
        self.stdout.write(f"Tax invoices issued: {issued}")
