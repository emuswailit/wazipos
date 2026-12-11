# python manage.py create_test_entity --owner <email or phone> [--type EventOrganizer] [--title "Test Events"]
#                                     [--town Nairobi --road "Moi Avenue" --building "Test House"] [--switch]
#                                     [--latitude -1.2864 --longitude 36.8172]
#
# A test business created exactly as the app creates one (authentication/utils/utils.py validation and
# create_local_entity): the owner becomes its super admin and its WaziPOS approval checklist opens.
# --switch also moves the owner into it (otherwise they switch from My businesses).
# Approve it from the WaziPOS admin (Approvals) like any other business.

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Create a test business (default: an events organiser) for an existing user."

    def add_arguments(self, parser):
        parser.add_argument("--owner", required=True, help="Owner's email or phone")
        parser.add_argument("--type", default="EventOrganizer", help="Entity type (default EventOrganizer)")
        parser.add_argument("--title", default="Test Events", help='Business name (default "Test Events")')
        parser.add_argument("--town", default="Nairobi")
        parser.add_argument("--road", default="Moi Avenue")
        parser.add_argument("--building", default="Test House")
        parser.add_argument("--latitude", type=float, help="GPS latitude (shops, bars, salons... need one)")
        parser.add_argument("--longitude", type=float, help="GPS longitude")
        parser.add_argument("--switch", action="store_true", help="Also move the owner into the new business")

    def handle(self, *args, **o):
        from django.db.models import Q

        from authentication.models import Users
        from authentication.utils import utils
        from authentication.utils.seller_onboarding import SELF_SERVICE_TYPES

        who = str(o["owner"]).strip()
        digits = "".join(ch for ch in who if ch.isdigit())
        q = Q(email__iexact=who)
        if len(digits) >= 9:
            q |= Q(phone__endswith=digits[-9:])
        owners = list(Users.objects.filter(q)[:2])
        if not owners:
            raise CommandError(f"No user with email / phone {who}")
        if len(owners) > 1:
            raise CommandError(f"More than one user matches {who}; use their email")
        owner = owners[0]

        entity_type = o["type"]
        if entity_type not in SELF_SERVICE_TYPES:
            raise CommandError(f"Unknown type {entity_type}. Choose one of: {', '.join(SELF_SERVICE_TYPES)}")

        payload = {"entity_details": {
            "title": o["title"].strip(),
            "entity_type": entity_type,
            "entity_ownership": "PRIVATE",
            "town": o["town"].strip(),
            "road": o["road"].strip(),
            "building": o["building"].strip(),
            "description": "Test business",
            "latitude": o.get("latitude"),
            "longitude": o.get("longitude"),
            "owner": None,  # the owner below
        }}
        errors = utils.validate_create_local_entity_data(payload, owner)
        if errors:
            raise CommandError("; ".join(str(e) for e in errors))

        with transaction.atomic():
            entity = utils.create_local_entity(payload, owner)
            utils.create_super_admin_role(entity)
            if o["switch"]:
                owner.entity = entity
                owner.save()
            from onboarding.services import open_setup

            open_setup(entity, owner)

        self.stdout.write(self.style.SUCCESS(
            f"Created {entity.title} ({SELF_SERVICE_TYPES[entity_type]}) for {owner.email or owner.phone}: id {entity.pk}"
        ))
        self.stdout.write(
            "The owner is its super admin. "
            + ("They are now working in it." if o["switch"] else "They switch into it from My businesses.")
            + " Approve it in the WaziPOS admin (Approvals) to start its free month."
        )
