# python manage.py backfill_skus [--dry-run] [--tier RETAILER|WHOLESALER|DISTRIBUTOR|MANUFACTURER]
#
# Links existing stock lines to their business SKU (products/skus.py). Safe to run again:
# only lines without a SKU are touched, and SKUs are reused. New lines link themselves on save.
from django.core.management.base import BaseCommand

from products.skus import TIER_MODELS, backfill, seed_prices


class Command(BaseCommand):
    help = "Link existing stock lines (all tiers) to SKUs."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Count what would be linked; change nothing.")
        parser.add_argument("--tier", choices=sorted(TIER_MODELS), help="Only this tier.")
        parser.add_argument("--unify-prices", action="store_true",
                            help="Also give every stock line its SKU's price (one shelf price per item).")

    def handle(self, *args, **opts):
        tiers = [opts["tier"]] if opts.get("tier") else list(TIER_MODELS)
        for tier in tiers:
            linked, created = backfill(tier, dry_run=opts["dry_run"])
            verb = "would link" if opts["dry_run"] else "linked"
            self.stdout.write(f"{tier:12} {verb} {linked} stock lines" + ("" if opts["dry_run"] else f", {created} new SKUs"))
            if not opts["dry_run"]:
                priced = seed_prices(tier, unify=opts["unify_prices"])
                self.stdout.write(f"{'':12} priced {priced} SKUs from their newest line" + (" (lines unified)" if opts["unify_prices"] else ""))
        self.stdout.write(self.style.SUCCESS("Done"))
