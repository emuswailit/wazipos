# python manage.py ussd_scrub_dials
#
# Older USSD code stored every session's full input string, which includes wallet
# PINs, in Dials.all_input / last_input. This wipes those values (keeping the rest).

from django.core.management.base import BaseCommand

from ussd.models import Dials


class Command(BaseCommand):
    help = "Wipe stored USSD inputs (they may contain wallet PINs)."

    def handle(self, *args, **options):
        n = Dials.objects.exclude(all_input=None).update(all_input=None)
        m = Dials.objects.exclude(last_input=None).exclude(last_input__startswith="step ").update(last_input=None)
        self.stdout.write(self.style.SUCCESS(f"Wiped stored inputs on {n} rows ({m} last inputs)."))
