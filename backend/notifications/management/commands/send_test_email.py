# python manage.py send_test_email [--to address]
# Sends the branded test email (core/email_test.py); its button runs a read-only server check.

from django.core.management.base import BaseCommand

from core.email_test import send_test_email


class Command(BaseCommand):
    help = "Send a WaziPOS branded test email (default info@wazipos.co.ke) with a server-check button."

    def add_arguments(self, parser):
        parser.add_argument("--to", default="info@wazipos.co.ke")

    def handle(self, *args, **opts):
        errors, sent = send_test_email(opts["to"])
        if sent:
            self.stdout.write(self.style.SUCCESS(f"Test email sent to {opts['to']}"))
        else:
            self.stdout.write(self.style.ERROR("Not sent: " + "; ".join(errors or ["unknown error"]) + " (see logs/wazi.log)"))
