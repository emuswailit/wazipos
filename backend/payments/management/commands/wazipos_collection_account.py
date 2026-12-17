"""
Record WaziPOS's own JamboPay accounts on the WaziPOS business (user rule, 2026-12-17): the platform
business (entity_type "Default"), held by its owner. The code reads them from there, ahead of
backend/.env (payments/utils/collection.py):

  collection (default)  kind BUSINESS, like any business's collection wallet: WaziPOS's own charges
                        (tokens, subscriptions, stock-take fees); commissions and bonuses leave from it.
  --escrow              kind ESCROW: customers' held money, paid out to whoever it is owed to.

    python manage.py wazipos_collection_account                         # show both
    python manage.py wazipos_collection_account 1551522 --phone 254700829309 --dry-run
    python manage.py wazipos_collection_account 1551522 --phone 254700829309
    python manage.py wazipos_collection_account 1550735 --escrow --phone 254700829309

Money already in the accounts they replace stays there at JamboPay until moved by hand.
"""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Record WaziPOS's own JamboPay collection (or --escrow) account on the WaziPOS business"

    def add_arguments(self, parser):
        parser.add_argument("number", nargs="?", help="The JamboPay account number, e.g. 1551522")
        parser.add_argument("--escrow", action="store_true", help="Record it as the WaziPOS escrow account")
        parser.add_argument("--phone", default="", help="The account holder's phone (JamboPay texts payout OTPs to it)")
        parser.add_argument("--dry-run", action="store_true", help="Say what would change; change nothing")

    def handle(self, *args, **opts):
        from authentication.utils.platform_entity import platform_entity
        from payments.models import JambopayAccounts
        from payments.utils.collection import (collection_account_or_none, forget_recorded, platform_collection_wallet,
                                               platform_escrow_wallet, revenue_account_or_none)
        from payments.utils.entity_wallets import SETUP_DISCONNECTED, SETUP_OPEN, wallet_name

        entity = platform_entity()
        if entity is None or not entity.owner_id:
            raise CommandError("The WaziPOS business (entity_type Default) or its owner is missing: run `manage.py platform_entity` first")
        number = str(opts.get("number") or "").strip()
        if not number:
            self.stdout.write(f"{entity.title}: collection account {platform_collection_wallet() or 'not recorded'}, "
                              f"escrow account {platform_escrow_wallet() or 'not recorded'}")
            self.stdout.write(f"In use: escrow {collection_account_or_none() or '-'}, WaziPOS charges {revenue_account_or_none() or '-'}")
            return

        escrow = bool(opts["escrow"])
        kind, label = ("ESCROW", "escrow account") if escrow else ("BUSINESS", "collection account")
        mine = JambopayAccounts.objects.filter(kind=kind, entity=entity, status=SETUP_OPEN)
        if escrow:
            mine = mine.filter(env_key__isnull=True)
        current = mine.exclude(account_number=number)
        other = JambopayAccounts.objects.filter(account_number=number).first()
        if other is not None and other.kind == kind and other.entity_id == entity.pk and other.status == SETUP_OPEN \
                and other.holder_id == entity.owner_id and not current.exists() and (not escrow or other.env_key is None):
            self.stdout.write(self.style.SUCCESS(f"{number} is already {entity.title}'s {label}"))
            return
        if other is not None and not (other.entity_id in (None, entity.pk) and other.kind != "PERSONAL"):
            raise CommandError(f"{number} is already recorded as someone else's {other.kind} account ({other.pk}); not changed")

        self.stdout.write(f"{entity.title} ({entity.pk}), owner {entity.owner_id}")
        self.stdout.write(f"  {label}: {', '.join(current.values_list('account_number', flat=True)) or 'none'} -> {number}")
        if other is not None:
            self.stdout.write(f"  existing record of {number} ({other.kind}, {other.status}) becomes the {label}")
        if opts["dry_run"]:
            self.stdout.write("Dry run: nothing changed")
            return

        with transaction.atomic():
            current.update(status=SETUP_DISCONNECTED, note=f"Replaced by {number} as the WaziPOS {label}")
            row = other or JambopayAccounts(currency="KES")
            row.kind, row.entity, row.holder_id = kind, entity, entity.owner_id
            row.account_number = number
            row.account_name = ("WaziPOS escrow" if escrow else wallet_name(entity))[:256]
            row.env_key = None
            if opts["phone"]:
                row.phone = opts["phone"].strip()
            row.status = SETUP_OPEN
            row.note = ("WaziPOS escrow: customers' held money" if escrow
                        else "WaziPOS collection account: WaziPOS's own charges")
            row.save()
        forget_recorded()
        self.stdout.write(self.style.SUCCESS(
            f"{number} is now {entity.title}'s {label}. In use: escrow {collection_account_or_none()}, "
            f"WaziPOS charges {revenue_account_or_none()}."))
