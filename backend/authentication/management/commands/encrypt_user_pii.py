"""
manage.py encrypt_user_pii [--check] [--batch 500]

Users only: the same as `manage.py encrypt_pii --model authentication.Users`.
Use `encrypt_pii` (no --model) to convert every model with personal details.
"""

from django.core.management import call_command
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Encrypt Users names, phone and email at rest (see encrypt_pii)."

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true", help="Only report; change nothing.")
        parser.add_argument("--batch", type=int, default=500)

    def handle(self, *args, **opts):
        call_command("encrypt_pii", model="authentication.Users", check=opts["check"],
                     batch=opts["batch"], stdout=self.stdout, stderr=self.stderr)
