# payments/management/commands/clear_stale_wallet_links.py
#
# One-off, before `migrate` on the JambopayAccounts merge (memory: the old wallet tables were
# test data and are dropped). Rows that still point at an old wallet id (UserWallets,
# CharityWallets, VehicleCollectionAccount...) make the merge's foreign keys fail:
#   IntegrityError: Key (wallet_id)=(...) is not present in table "payments_jambopayaccounts".
#
# For every field that now links to payments.JambopayAccounts, finds rows whose id is not in
# payments_jambopayaccounts and:
#   nullable link  -> sets it to NULL
#   required link  -> deletes the row (its wallet no longer exists)
#
#   python manage.py clear_stale_wallet_links            # report only
#   python manage.py clear_stale_wallet_links --apply    # fix

from django.apps import apps
from django.core.management.base import BaseCommand
from django.db import connection, transaction


class Command(BaseCommand):
    help = "Clear links to wallets that are not in payments_jambopayaccounts (run before migrate)."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="Fix them (default: report only).")

    def handle(self, *args, **opts):
        target = apps.get_model("payments", "JambopayAccounts")
        target_table = target._meta.db_table
        qn = connection.ops.quote_name
        with connection.cursor() as c:
            tables = set(connection.introspection.table_names(c))
        # Not created yet (the merge's migration creates it): every link left points at an old wallet.
        exists = target_table in tables
        if not exists:
            self.stdout.write(f"{target_table} doesn't exist yet: every existing wallet link is to an old wallet.")

        found = 0
        with transaction.atomic():
            for model in apps.get_models():
                table = model._meta.db_table
                if table not in tables or model._meta.proxy or not model._meta.managed:
                    continue
                with connection.cursor() as c:
                    columns = {col.name for col in connection.introspection.get_table_description(c, table)}
                for f in model._meta.concrete_fields:
                    if not f.is_relation or f.related_model is not target or f.column not in columns:
                        continue
                    cond = f"{qn(f.column)} IS NOT NULL"
                    if exists:
                        cond += f" AND {qn(f.column)} NOT IN (SELECT {qn(target._meta.pk.column)} FROM {qn(target_table)})"
                    stale = f"FROM {qn(table)} WHERE {cond}"
                    with connection.cursor() as c:
                        c.execute(f"SELECT COUNT(*) {stale}")
                        n = c.fetchone()[0]
                    if not n:
                        continue
                    found += n
                    with connection.cursor() as c:
                        db_nullable = next((col.null_ok for col in connection.introspection.get_table_description(c, table) if col.name == f.column), False)
                    # NULL only where both the new field and today's column allow it; else the row goes.
                    nullable = f.null and db_nullable
                    what = "set to NULL" if nullable else "deleted"
                    self.stdout.write(f"{table}.{f.column}: {n} row(s) point at a missing wallet -> {what}")
                    if opts["apply"]:
                        with connection.cursor() as c:
                            if nullable:
                                c.execute(f"UPDATE {qn(table)} SET {qn(f.column)} = NULL WHERE {cond}")
                            else:
                                c.execute(f"DELETE {stale}")
        if not found:
            self.stdout.write(self.style.SUCCESS("No stale wallet links."))
        elif opts["apply"]:
            self.stdout.write(self.style.SUCCESS(f"Fixed {found} row(s). Now run: python manage.py migrate"))
        else:
            self.stdout.write(self.style.WARNING(f"{found} row(s). Run again with --apply to fix them."))
