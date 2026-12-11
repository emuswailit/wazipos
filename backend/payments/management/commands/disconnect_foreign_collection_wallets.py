"""
Owner-only collection wallets (2026-12-11): a business's collection account must be held by its
owner. Disconnects every collection wallet held by someone else (opened by an appointed employee
before the rule, or the business has since changed owner), cancels its open payouts and tells the
owner (email + SMS) to open a new collection account.

    python manage.py disconnect_foreign_collection_wallets --dry-run
    python manage.py disconnect_foreign_collection_wallets
"""
from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import F, Q


class Command(BaseCommand):
    help = "Disconnect business collection wallets not held by the business owner, and notify the owners"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="List them; change nothing")
        parser.add_argument("--quiet", action="store_true", help="Do not email / SMS the owners")

    def handle(self, *args, **opts):
        from authentication.models import Entities
        from payments.models import EntityPSPCollectionAccount
        from payments.utils.entity_wallets import SETUP_DISCONNECTED, disconnect_foreign_wallets

        foreign = (
            EntityPSPCollectionAccount.objects.filter(account_type="WALLET", is_collection_wallet=True)
            .exclude(setup_status=SETUP_DISCONNECTED)
            .exclude(Q(administrator_id=F("entity__owner_id")) | Q(administrator__isnull=True, owner_id=F("entity__owner_id")))
        )
        entity_ids = sorted({str(x) for x in foreign.values_list("entity_id", flat=True)})
        self.stdout.write(f"{foreign.count()} collection wallet row(s) on {len(entity_ids)} business(es) not held by the owner")
        if opts["dry_run"]:
            for row in foreign.select_related("entity"):
                self.stdout.write(f"  {row.entity_id}  {row.entity.title}  account={row.entity_account_number or '-'}  status={row.setup_status}")
            return
        total = 0
        for entity in Entities.objects.filter(id__in=entity_ids):
            with transaction.atomic():
                total += disconnect_foreign_wallets(entity, notify=not opts["quiet"])
        self.stdout.write(self.style.SUCCESS(f"Disconnected {total} row(s)"))
