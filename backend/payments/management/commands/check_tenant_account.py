# python manage.py check_tenant_account
#
# Asks JamboPay whether WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT (the tenant account number every new
# wallet is opened under) belongs to the profile our credentials sign in to. Changes nothing.

from django.core.management.base import BaseCommand, CommandError

from intergrations.jambopay import tenant_guard


class Command(BaseCommand):
    help = "Check that the JamboPay tenant account in backend/.env is ours."

    def handle(self, *args, **options):
        state, found = tenant_guard.check(fresh=True)
        for label in tenant_guard.shared_with():
            self.stdout.write(self.style.WARNING(f"The same number is also set as the {label}. Is that intended?"))
        if state == tenant_guard.WRONG:
            raise CommandError(f"{found}. New wallets are refused until this is corrected.")
        if state == tenant_guard.UNSURE:
            self.stdout.write(self.style.WARNING(f"Could not confirm: {found}. New wallets are still allowed."))
        else:
            self.stdout.write(self.style.SUCCESS(f"{found}."))
