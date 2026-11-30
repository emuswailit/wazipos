# python manage.py unify_inventory
#
# Brings bar drinks, kitchen supplies and salon / garage / car wash products into the unified
# inventory (products/unify.py): each gets its product (a private one when it was typed by
# name), a SKU and a stock line holding its current stock (an OPENING movement). Safe to run
# again: items already linked are skipped. New stock changes link themselves.
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Link bar, kitchen and salon stock to the unified inventory."

    def handle(self, *args, **opts):
        from products.unify import unify_existing

        counts = unify_existing()
        for source, n in counts.items():
            self.stdout.write(f"{source:8} {n} items linked")
        self.stdout.write(self.style.SUCCESS("Done"))
