# python manage.py transport_open_collection_accounts
#
# Open the Vehicle Collection Account (the vehicle's own JamboPay wallet) for every
# active INTRACITY vehicle that has none (required), and retry any vehicle whose
# earlier attempt failed. Intercity vehicles are skipped unless they opted in
# (they have a collection account row) or --intercity is given.

from django.core.management.base import BaseCommand

from transport import models
from transport.utils.collection_accounts import CollectionAccountError, open_collection_account
from transport.utils.freelance import approved, on_platform
from transport.utils.goods_vehicles import GOODS_TYPES


class Command(BaseCommand):
    help = "Open missing vehicle collection accounts (JamboPay wallets)."

    def add_arguments(self, parser):
        parser.add_argument("--intercity", action="store_true", help="Also open accounts for intercity vehicles without one")

    def handle(self, *args, **options):
        from payments.models import JambopayAccounts

        opened = failed = skipped = 0
        qs = models.Vehicles.objects.filter(is_active="true").select_related("administrator__user", "owner")
        for vehicle in qs.exclude(vehicle_type__in=GOODS_TYPES):  # goods vehicles have no fares
            if on_platform(vehicle) and not approved(vehicle):  # an owner working alone, not checked yet
                skipped += 1
                continue
            row = JambopayAccounts.vehicle_till(vehicle)
            if row and row.status == JambopayAccounts.Status.ACTIVE and row.account_number:
                continue
            if vehicle.service_scope == models.ServiceScope.INTERCITY and not row and not options["intercity"]:
                skipped += 1
                continue
            try:
                open_collection_account(vehicle)
                opened += 1
            except CollectionAccountError as e:
                failed += 1
                self.stdout.write(self.style.WARNING(f"{vehicle.registration}: {e.message} ({'; '.join(e.errors)})"))
        # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        # self.stdout.write(self.style.SUCCESS(f"Opened {opened}, failed {failed}, intercity skipped {skipped}."))
        self.stdout.write(self.style.SUCCESS(f"Opened {opened}, failed {failed}, skipped {skipped}."))
