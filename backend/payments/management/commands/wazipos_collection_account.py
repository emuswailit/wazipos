"""
Record WaziPOS's own JamboPay accounts on the WaziPOS business (user rule, 2026-12-17); the code
reads them from there, ahead of backend/.env (payments/utils/collection.py). Same as the
"WaziPOS accounts" card on Admin Panel → Entity accounts.

    python manage.py wazipos_collection_account                                  # show both
    python manage.py wazipos_collection_account 1577957 --disconnect  # stop using a recorded account
    python manage.py wazipos_collection_account 1551517 --escrow --phone 254700829309
    python manage.py wazipos_collection_account 1569784 --remove     # delete an old WaziPOS account's record

With no collection account recorded on the WaziPOS business, the collection account is
WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT from backend/.env (1540338 since 2026-12-17).

Money already in the accounts they replace stays there at JamboPay until moved by hand.
"""
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Record WaziPOS's own JamboPay collection (or --escrow) account on the WaziPOS business"

    def add_arguments(self, parser):
        parser.add_argument("number", nargs="?", help="The JamboPay account number")
        parser.add_argument("--escrow", action="store_true", help="Record it as the WaziPOS escrow account")
        parser.add_argument("--phone", default="", help="The holder's phone (JamboPay texts payout OTPs to it)")
        parser.add_argument("--remove", action="store_true", help="Delete WaziPOS's record of this (old) account")
        parser.add_argument("--disconnect", action="store_true",
                            help="Stop using this recorded account (kept, marked disconnected; its money stays at JamboPay)")
        parser.add_argument("--dry-run", action="store_true", help="Say what would change; change nothing")

    def handle(self, *args, **opts):
        from payments.utils.collection import (collection_account_or_none, platform_collection_wallet,
                                               platform_escrow_wallet, revenue_account_or_none)
        from payments.utils.wazipos_collection_link import LinkError, record_platform_account, remove_platform_account

        if not opts.get("number"):
            self.stdout.write(f"Recorded: collection {platform_collection_wallet() or '-'}, escrow {platform_escrow_wallet() or '-'}")
            self.stdout.write(f"In use: escrow {collection_account_or_none() or '-'}, WaziPOS charges {revenue_account_or_none() or '-'}")
            return
        try:
            if opts["disconnect"]:
                self.stdout.write(self.style.SUCCESS(self._disconnect(opts["number"], opts["dry_run"])))
                return
            if opts["remove"]:
                self.stdout.write(self.style.SUCCESS(remove_platform_account(opts["number"], dry_run=opts["dry_run"])))
                return
            message = record_platform_account(opts["number"], escrow=opts["escrow"], phone=opts["phone"], dry_run=opts["dry_run"])
        except LinkError as e:
            raise CommandError(e.message)
        self.stdout.write(self.style.SUCCESS(message))

    def _disconnect(self, number, dry_run):
        from authentication.utils.platform_entity import platform_entity
        from payments.models import JambopayAccounts
        from payments.utils.collection import forget_recorded, platform_collection_wallet, platform_escrow_wallet
        from payments.utils.entity_wallets import SETUP_DISCONNECTED

        number = "".join(ch for ch in str(number or "") if ch.isdigit())
        entity = platform_entity()
        rows = JambopayAccounts.objects.filter(account_number=number, entity=entity, env_key__isnull=True) if entity else None
        if not rows or not rows.exists():
            raise CommandError(f"{number or '-'} isn't recorded on the WaziPOS business")
        if dry_run:
            return f"Would disconnect {number} ({rows.count()} record(s))"
        rows.update(status=SETUP_DISCONNECTED, note="No longer used by WaziPOS (disconnected by command)")
        forget_recorded()
        return (f"{number} disconnected. Now: collection {platform_collection_wallet() or '-'}, "
                f"escrow {platform_escrow_wallet() or '-'}. Restart gunicorn, daphne and celery.")
