# python manage.py build_unit_ladders [--dry-run]
#
# Gives every product its unit ladder (products/ladder.py) from its current fields: the base
# unit (the part: tot, kg) and the stock unit (bottle, bag) — or a single unit. Safe to run
# again: products that already have a ladder are only kept in step.
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Build unit ladders for products from their 'sold in parts' fields."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **opts):
        from products.ladder import ensure_rows
        from products.models import Products, ProductUnit

        have = set(ProductUnit.objects.values_list("product_id", flat=True).distinct())
        todo = Products.objects.exclude(id__in=have)
        self.stdout.write(f"{todo.count()} products without a ladder")
        if opts["dry_run"]:
            return
        n = 0
        for p in todo.iterator(chunk_size=500):
            ensure_rows(p)
            n += 1
        self.stdout.write(self.style.SUCCESS(f"Built {n} ladders"))
