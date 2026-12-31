# python manage.py create_test_entity --owner <email or phone> [--type EventOrganizer] [--title "Test Events"]
#                                     [--town Nairobi --road "Moi Avenue" --building "Test House"] [--switch]
#
# A test business created exactly as the app creates one (authentication/utils/utils.py validation and
# create_local_entity): the owner becomes its super admin and its WaziPOS approval checklist opens.
# --switch also moves the owner into it (otherwise they switch from My businesses).
# Approve it from the WaziPOS admin (Approvals) like any other business.

from django.core.management.base import BaseCommand, CommandError
from django.db import IntegrityError, transaction


# Every other business type (couriers, bus companies, hospitals, saccos, charities...) is
# onboarded by WaziPOS admins, never self-service; a TEST one can still be made here, always
# as a demo business. The platform's own business ("Default") never.
def _demo_only_types():
    import re

    from core.constants import EntityType
    from authentication.utils.seller_onboarding import SELF_SERVICE_TYPES

    return {t: re.sub(r"(?<!^)(?=[A-Z])", " ", t) for t in EntityType.values() if t != "Default" and t not in SELF_SERVICE_TYPES}


class Command(BaseCommand):
    help = "Create a test business (default: an events organiser) for an existing user."

    def add_arguments(self, parser):
        parser.add_argument("--owner", help="Owner's email or phone (default: the super admin, who owns every test business)")
        parser.add_argument("--type", default="EventOrganizer", help="Entity type (default EventOrganizer)")
        parser.add_argument("--title", default="Test Events", help='Business name (default "Test Events")')
        parser.add_argument("--town", default="Nairobi")
        parser.add_argument("--road", default="Moi Avenue")
        parser.add_argument("--building", default="Test House")
        parser.add_argument("--lat", type=float, help="Latitude (default: central Nairobi, nudged per type)")
        parser.add_argument("--lng", type=float, help="Longitude")
        parser.add_argument("--switch", action="store_true", help="Also move the owner into the new business")
        parser.add_argument("--not-demo", action="store_true", help="Make a real business (default: a DEMO business, core/demo.py)")

    def handle(self, *args, **o):
        from django.db.models import Q

        from authentication.models import Users
        from authentication.utils import utils
        from authentication.utils.seller_onboarding import SELF_SERVICE_TYPES

        if not o.get("owner"):
            # Test businesses belong to the super admin (user rule, 2026-12-12): they switch into
            # each one from My businesses, with their password.
            admin = Users.objects.filter(is_superuser=True).order_by("created_at").first()
            if admin is None:
                raise CommandError("No superuser: create one, or pass --owner")
            o["owner"] = admin.email or admin.phone
        who = str(o["owner"]).strip()
        digits = "".join(ch for ch in who if ch.isdigit())
        q = Q(email__iexact=who)
        if len(digits) >= 9:
            q |= Q(phone=who)  # phones are encrypted: the whole number matches (any 07/254/+254 form)
        owners = list(Users.objects.filter(q)[:2])
        if not owners:
            raise CommandError(f"No user with email / phone {who}")
        if len(owners) > 1:
            raise CommandError(f"More than one user matches {who}; use their email")
        owner = owners[0]

        entity_type = o["type"]
        # Couriers and bus companies are onboarded by WaziPOS admins, never self-service; a
        # TEST one can still be made here, always as a demo business.
        DEMO_ONLY_TYPES = _demo_only_types()
        allowed = {**SELF_SERVICE_TYPES, **DEMO_ONLY_TYPES}
        if entity_type not in allowed:
            raise CommandError(f"Unknown type {entity_type}. Choose one of: {', '.join(allowed)}")
        if entity_type in DEMO_ONLY_TYPES and o["not_demo"]:
            raise CommandError(f"A real {entity_type} is onboarded by WaziPOS admins (Admin Panel → Entities), not here")

        payload = {"entity_details": {
            "title": o["title"].strip(),
            "entity_type": entity_type,
            "entity_ownership": "PRIVATE",
            "town": o["town"].strip(),
            "road": o["road"].strip(),
            "building": o["building"].strip(),
            "description": "Test business",
            # A pin is required for hotels, restaurants, shops… (entity_location_errors).
            "latitude": o["lat"] if o.get("lat") is not None else _pin(entity_type)[0],
            "longitude": o["lng"] if o.get("lng") is not None else _pin(entity_type)[1],
            "owner": None,  # the owner below
            "sacco": {"activities": ["SAVINGS", "MATATU", "BODABODA"]},  # used only for a Sacco
        }}
        from rest_framework.exceptions import ValidationError as ApiValidationError

        try:
            errors = utils.validate_create_local_entity_data(payload, owner)
            if errors:
                raise CommandError("; ".join(str(e) for e in errors))
            with transaction.atomic():
                # demo_test: a demo test business skips the owner IPRS / email gates (never real money).
                entity = utils.create_local_entity(payload, owner, demo_test=not o["not_demo"])
                # Test businesses are demo businesses: seen only in Demo mode (core/demo.py).
                if not o["not_demo"]:
                    entity.is_demo = True
                    entity.save(update_fields=["is_demo"])
                utils.create_super_admin_role(entity)
                if o["switch"]:
                    owner.entity = entity
                    owner.save()
                from onboarding.services import open_setup

                open_setup(entity, owner)
        except ApiValidationError as e:
            detail = e.detail.get("errors", e.detail) if isinstance(e.detail, dict) else e.detail
            raise CommandError("; ".join(str(x) for x in (detail if isinstance(detail, list) else [detail])))
        except IntegrityError:
            raise CommandError(f"{o['owner']} already has a business called {o['title']}: pick another --title")

        self.stdout.write(self.style.SUCCESS(
            f"Created {entity.title} ({allowed[entity_type]}{'' if o['not_demo'] else ', demo'}) for {owner.email or owner.phone}: id {entity.pk}"
        ))
        self.stdout.write(
            "The owner is its super admin. "
            + ("They are now working in it." if o["switch"] else "They switch into it from My businesses.")
            + " Approve it in the WaziPOS admin (Approvals) to start its free month."
        )


def _pin(entity_type):
    """Central Nairobi, nudged a few hundred metres per type so test businesses don't stack on maps."""
    import zlib

    h = zlib.crc32(str(entity_type).encode())
    return round(-1.286 + ((h % 61) - 30) * 0.0002, 6), round(36.817 + (((h // 61) % 61) - 30) * 0.0002, 6)
