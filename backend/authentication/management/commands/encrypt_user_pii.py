"""
manage.py encrypt_user_pii [--check] [--batch 500]

Encrypts Users first_name, last_name, phone and email at rest and fills their lookup hashes
(authentication/pii.py). Run it once after the migration that adds the encrypted fields, again
after a key rotation (new FIELD_ENCRYPTION_KEY first: everything is re-encrypted with it), and
after changing PII_HASH_KEY (every hash is recomputed). Safe to run any number of times.

Rows are written with a plain UPDATE: no save() signals (no emails, no wallet hooks).
Two accounts whose emails differ only by case can't both have the unique email hash: the second
is reported and keeps no email hash (it still signs in by its plain-value fallback until merged).

--check  only counts rows still plain in the database and rows without hashes; changes nothing.
"""

from django.core.management.base import BaseCommand
from django.db import connection, models, transaction

from authentication.models import Users
from authentication.pii import email_hash, name_tokens, phone_hash

FERNET_PREFIX = "gAAAAA"  # every Fernet token starts like this


class Command(BaseCommand):
    help = "Encrypt Users names, phone and email at rest and fill their lookup hashes."

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true", help="Only report; change nothing.")
        parser.add_argument("--batch", type=int, default=500)

    def handle(self, *args, **opts):
        table = Users._meta.db_table
        with connection.cursor() as cur:
            cur.execute(
                f"SELECT COUNT(*) FROM {table} WHERE "
                f"(email IS NOT NULL AND email <> '' AND email NOT LIKE %s) OR "
                f"(phone IS NOT NULL AND phone <> '' AND phone NOT LIKE %s) OR "
                f"(first_name IS NOT NULL AND first_name <> '' AND first_name NOT LIKE %s)",
                [FERNET_PREFIX + "%"] * 3,
            )
            plain = cur.fetchone()[0]
        no_hash = Users.objects.filter(email_hash__isnull=True).exclude(email__isnull=True).count()
        self.stdout.write(f"Users: {Users.objects.count()} · still plain: {plain} · without an email hash: {no_hash}")
        if opts["check"]:
            return

        # A plain queryset: no PII translation, and update() runs no save() logic or signals.
        base = models.QuerySet(Users)
        seen_email = {}
        conflicts = []
        done = 0
        ids = list(base.order_by("date_joined" if hasattr(Users, "date_joined") else "pk").values_list("pk", flat=True))
        for start in range(0, len(ids), opts["batch"]):
            chunk = ids[start:start + opts["batch"]]
            with transaction.atomic():
                for u in base.filter(pk__in=chunk).only("pk", "first_name", "last_name", "phone", "email"):
                    eh = email_hash(u.email)
                    if eh and eh in seen_email and seen_email[eh] != u.pk:
                        conflicts.append((u.pk, u.email, seen_email[eh]))
                        eh = None
                    elif eh:
                        seen_email[eh] = u.pk
                    # Clear this row's hash first, so moving the unique hash between rows can't clash.
                    base.filter(pk=u.pk).update(email_hash=None)
                    base.filter(pk=u.pk).update(
                        first_name=(u.first_name or "").upper(),
                        last_name=(u.last_name or "").upper(),
                        phone=u.phone,
                        email=u.email,  # re-saved: encrypted with the first key
                        email_hash=eh,
                        phone_hash=phone_hash(u.phone),
                        name_tokens=name_tokens(u.first_name, u.last_name),
                    )
                    done += 1
            self.stdout.write(f"  {done}/{len(ids)}")

        self.stdout.write(self.style.SUCCESS(f"Encrypted and hashed {done} users."))
        if conflicts:
            self.stdout.write(self.style.WARNING(f"{len(conflicts)} accounts share an email with another (case only); no email hash given:"))
            for pk, email, other in conflicts:
                self.stdout.write(f"  {pk} {email}  (same as {other})")
