"""
manage.py encrypt_pii [--check] [--model app_label.Model] [--batch 500]

Encrypts the people's personal details of every model that declares them (authentication/pii.py:
EncryptedNameField, EncryptedPhoneField, EncryptedEmailField…) and fills their lookup columns
(*_hash, *_tokens, name_tokens). Run it once after the migrations that add the encrypted fields,
again after a key rotation (new FIELD_ENCRYPTION_KEY first: everything is re-encrypted with it),
and after changing PII_HASH_KEY (every hash is recomputed). Safe to run any number of times.

Rows are written with a plain UPDATE: no save() logic, no signals (no SMS, no emails).
Where a lookup column is unique (Users.email_hash, SaccoMsisdns.msisdn_hash…), the second row
with the same value is reported and keeps no hash (it is still found by its plain value).

--check  only counts values still plain in the database; changes nothing.
"""

from django.apps import apps
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from authentication.pii import FERNET_PREFIX, companion_values, pii_spec, raw_update


def _models(label=None):
    if label:
        try:
            model = apps.get_model(label)
        except (LookupError, ValueError):
            raise CommandError(f"No model {label} (use app_label.ModelName)")
        if not pii_spec(model):
            raise CommandError(f"{label} has no encrypted personal fields")
        return [model]
    return [m for m in apps.get_models()
            if pii_spec(m) and not m._meta.proxy and m._meta.managed]


def _local_spec(model):
    """Only the model's own columns (a child model doesn't rewrite its parent's)."""
    local = {f.name for f in model._meta.local_concrete_fields}
    return {name: v for name, v in pii_spec(model).items() if name in local and v[1] in local}


class Command(BaseCommand):
    help = "Encrypt people's personal details at rest and fill their lookup columns."

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true", help="Only report; change nothing.")
        parser.add_argument("--model", help="One model only, e.g. retailers.CustomerOrders")
        parser.add_argument("--batch", type=int, default=500)

    def handle(self, *args, **opts):
        total_plain = 0
        for model in _models(opts.get("model")):
            spec = _local_spec(model)
            if not spec:
                continue
            plain = self._plain_count(model, spec)
            total_plain += plain
            label = model._meta.label
            if opts["check"]:
                self.stdout.write(f"{label}: {plain} rows still plain")
                continue
            done, conflicts = self._convert(model, spec, opts["batch"])
            self.stdout.write(self.style.SUCCESS(f"{label}: {done} rows encrypted and hashed"))
            for pk, column in conflicts:
                self.stdout.write(self.style.WARNING(f"  {pk}: same {column} as an earlier row; left without that hash"))
        if opts["check"]:
            self.stdout.write(f"Total rows still plain: {total_plain}")

    def _plain_count(self, model, spec):
        qn = connection.ops.quote_name
        conds = []
        params = []
        for name in spec:
            col = qn(model._meta.get_field(name).column)
            conds.append(f"({col} IS NOT NULL AND {col} <> '' AND {col} NOT LIKE %s)")
            params.append(FERNET_PREFIX + "%")
        with connection.cursor() as cur:
            cur.execute(f"SELECT COUNT(*) FROM {qn(model._meta.db_table)} WHERE " + " OR ".join(conds), params)
            return cur.fetchone()[0]

    def _convert(self, model, spec, batch):
        fields = list(spec)
        comps = sorted({comp for _, comp in spec.values()})
        unique = [c for c in comps if model._meta.get_field(c).unique]
        seen = {c: {} for c in unique}
        conflicts = []
        base = model._base_manager
        ids = list(base.order_by("pk").values_list("pk", flat=True))
        done = 0
        for start in range(0, len(ids), batch):
            chunk = ids[start:start + batch]
            with transaction.atomic():
                for obj in base.filter(pk__in=chunk).only("pk", *fields):
                    values = companion_values(obj, spec)
                    for c in unique:
                        h = values.get(c)
                        if h and seen[c].get(h, obj.pk) != obj.pk:
                            conflicts.append((obj.pk, c))
                            values[c] = None
                        elif h:
                            seen[c][h] = obj.pk
                    row = base.filter(pk=obj.pk)
                    if unique:
                        # Free this row's unique hashes first so moving one between rows can't clash.
                        raw_update(row, **{c: None for c in unique})
                    # Writing the values back encrypts them (with the first key).
                    raw_update(row, **{f: getattr(obj, f) for f in fields}, **values)
                    done += 1
            self.stdout.write(f"  {model._meta.label} {min(start + batch, len(ids))}/{len(ids)}")
        return done, conflicts
