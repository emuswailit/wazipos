# python manage.py sync_jambopay_accounts
#
# Writes WaziPOS's own JamboPay accounts (escrow, collection, payout, white-label, IPRS, default)
# from backend/.env into payments.JambopayAccounts. Safe to run again; run after changing .env.

from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Copy WaziPOS's own JamboPay account numbers from .env into JambopayAccounts."

    def handle(self, *args, **opts):
        from payments.utils.jambopay_registry import sync_env_accounts

        keys = sync_env_accounts()
        self.stdout.write(self.style.SUCCESS(f"Synced: {', '.join(keys) or 'nothing (no account numbers in .env)'}"))
