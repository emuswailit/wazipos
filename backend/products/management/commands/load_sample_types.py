# python manage.py load_sample_types [--owner admin@example.com] [--file fixtures/new_business_types.json]
#
# Loads the sample categories, test businesses (barbershop, salon, garage, car wash, boutique,
# agrovet retailer / wholesaler / distributor / manufacturer), their locations and sample
# products with sizes and colours — owned by a user that exists on THIS server (the fixture's
# own user ids are from another database). References that don't exist here (the product's
# entity, a country) are pointed at ones that do. Safe to run again: records keep their ids.
import json
import os
import tempfile

from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Load the sample data for the new business types, owned by a user on this server."

    def add_arguments(self, parser):
        parser.add_argument("--owner", help="Email of the user to own the samples (default: the first superuser).")
        parser.add_argument("--file", default="fixtures/new_business_types.json")

    def handle(self, *args, **opts):
        from authentication.models import Countries, Entities, Users

        path = opts["file"]
        if not os.path.exists(path):
            raise CommandError(f"{path} not found — run from the backend folder after git pull")
        rows = json.load(open(path, encoding="utf-8"))

        if opts.get("owner"):
            owner = Users.objects.filter(email__iexact=opts["owner"]).first()
            if not owner:
                raise CommandError(f"No user with email {opts['owner']}")
        else:
            owner = Users.objects.filter(is_superuser=True).order_by("created_at").first() or Users.objects.filter(is_staff=True).first()
            if not owner:
                raise CommandError("No superuser found — pass --owner <email>")

        fixture_entities = {r["pk"] for r in rows if r["model"].lower() == "authentication.entities"}
        default_entity = (
            Entities.objects.filter(entity_type__iexact="Default").order_by("created").first()
            or Entities.objects.filter(owner=owner).first()
            or Entities.objects.first()
        )
        country = Countries.objects.filter(iso_code_two__iexact="KE").first() or Countries.objects.filter(title__iexact="Kenya").first()

        fixed = {"owner": 0, "entity": 0, "country": 0}
        for r in rows:
            f = r["fields"]
            if "owner" in f and f["owner"] and not Users.objects.filter(pk=f["owner"]).exists():
                f["owner"] = str(owner.pk)
                fixed["owner"] += 1
            ent = f.get("entity")
            if ent and ent not in fixture_entities and not Entities.objects.filter(pk=ent).exists():
                if default_entity is None:
                    raise CommandError("No business on this server to attach the sample products to")
                f["entity"] = str(default_entity.pk)
                fixed["entity"] += 1
            if f.get("country") and not Countries.objects.filter(pk=f["country"]).exists():
                f["country"] = str(country.pk) if country else None
                fixed["country"] += 1
            if r["model"].lower() == "authentication.entities":
                # Categories on the sample businesses: only ones that exist here.
                from authentication.models import Categories

                f["categories"] = [c for c in f.get("categories", []) if Categories.objects.filter(pk=c).exists()]

        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tmp:
            json.dump(rows, tmp)
            tmp_path = tmp.name
        try:
            call_command("loaddata", tmp_path, verbosity=1)
        finally:
            os.unlink(tmp_path)

        # loaddata skips the save signals: give each sample business's owner their
        # <Type>SuperAdmin role and an active employee row, as creating it in the app does.
        from authentication.utils.utils import create_super_admin_role, ensure_owner_employee

        # The sample businesses are test businesses: demo ones (core/demo.py).
        Entities.objects.filter(pk__in=fixture_entities).exclude(entity_type__iexact="Default").update(is_demo=True)
        for entity in Entities.objects.filter(pk__in=fixture_entities).select_related("owner"):
            if entity.owner_id:
                create_super_admin_role(entity)
                ensure_owner_employee(entity)
        self.stdout.write(
            f"Owner: {owner.email} · re-pointed {fixed['owner']} owners, {fixed['entity']} business links, {fixed['country']} countries"
        )
        self.stdout.write(self.style.SUCCESS("Sample business types loaded"))
