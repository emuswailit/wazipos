# python manage.py seed_stock_movements [--tier RETAILER|WHOLESALER|DISTRIBUTOR|MANUFACTURER]
#
# Starts the stock movement log (products/movements.py): an OPENING movement for every stock
# line that has stock and no movement yet, in base units. Run once after deploying; safe to
# run again (lines already in the log are skipped).
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Opening balances for the stock movement log."

    def add_arguments(self, parser):
        parser.add_argument("--tier", choices=["RETAILER", "WHOLESALER", "DISTRIBUTOR", "MANUFACTURER"])

    def handle(self, *args, **opts):
        from products.movements import seed_opening

        n = seed_opening(opts.get("tier"))
        self.stdout.write(self.style.SUCCESS(f"{n} opening balances recorded"))
