# python manage.py create_nif_sacco [--owner <email or phone>] [--town Busia --road "Amagoro Road" --building "Teso Plaza"]
#                                   [--lat <lat> --lng <lng>] [--registration <no>] [--phone <phone>] [--email <email>]
#                                   [--sacco-type BOSA|FOSA] [--member <email or phone> ...] [--iprs-override] [--dry-run]
#
# Onboards NATIONAL ITESO FAMILY (NIF) SACCO as a REAL business (not demo) and makes it live:
#   1. creates the Sacco entity the way the app does (authentication/utils/utils.create_local_entity):
#      the owner must be identified (IPRS) with a confirmed email, unless --iprs-override;
#      with its payout account: Paybill 400200, account 1222910 (--paybill / --paybill-account);
#   2. the owner becomes its SaccoSuperAdmin (the Entities post_save signal);
#   3. opens its approval and approves it as a WaziPOS admin (onboarding.services.admin_approve):
#      is_verified, payout account confirmed, welcome tokens, owner told;
#   4. its sacco profile is listed and takes requests to join (Community -> Find a sacco);
#   Owner defaults to emuswailit@gmail.com; member to omaria@jambopay.com.
#   4b. sign-ups on nifsacco.co.ke and, for now, localhost (or --site) join NIF automatically;
#   5. adds the --member users (default omaria@jambopay.com) as active members.
# Safe to run again: an existing NIF SACCO is not duplicated, only made active and approved.

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

TITLE = "NATIONAL ITESO FAMILY (NIF) SACCO"
SACCO_TYPE = "Sacco"
# NIF's payout account: where members' contributions are settled.
PAYBILL, PAYBILL_ACCOUNT = "400200", "1222910"
DEFAULT_OWNER = "emuswailit@gmail.com"
DEFAULT_MEMBERS = ["omaria@jambopay.com"]
# localhost (any port but the WaziPOS desktop app's) while NIF's website is being built: remove it
# from NIF's signup_sites when the site is live.
DEFAULT_SITES = ["nifsacco.co.ke", "localhost"]


class Command(BaseCommand):
    help = f"Create {TITLE} as a real, active Sacco on WaziPOS (idempotent)."

    def add_arguments(self, parser):
        parser.add_argument("--owner", default=DEFAULT_OWNER, help=f"Owner's email or phone (an existing WaziPOS user; default {DEFAULT_OWNER})")
        parser.add_argument("--town", default="Busia")
        parser.add_argument("--road", default="Amagoro Road")
        parser.add_argument("--building", default="Teso Plaza")
        parser.add_argument("--lat", type=float, help="Latitude of the office (optional for saccos)")
        parser.add_argument("--lng", type=float, help="Longitude of the office")
        parser.add_argument("--registration", help="Registration number (shown on the sacco profile)")
        parser.add_argument("--phone", help="Sacco's phone")
        parser.add_argument("--email", default="nifsacco@gmail.com", help="Sacco's email (default nifsacco@gmail.com)")
        parser.add_argument("--sacco-type", default="BOSA", choices=["BOSA", "FOSA"])
        parser.add_argument("--member", action="append", help="Email or phone of a user to add as a member (repeatable; default omaria@jambopay.com)")
        parser.add_argument("--site", action="append", help=f"Hostname of NIF's website (repeatable; default {', '.join(DEFAULT_SITES)}): sign-ups there join NIF")
        parser.add_argument("--paybill", default=PAYBILL, help=f"Paybill (business) number members pay into (default {PAYBILL})")
        parser.add_argument("--paybill-account", default=PAYBILL_ACCOUNT, help=f"Account number at that paybill (default {PAYBILL_ACCOUNT})")
        parser.add_argument("--iprs-override", action="store_true", help="WaziPOS staff: skip the owner's IPRS check (IPRS down)")
        parser.add_argument("--dry-run", action="store_true", help="Check everything, save nothing")

    def handle(self, *args, **o):
        from authentication.models import Entities, Users

        admin = Users.objects.filter(is_superuser=True, is_active=True).order_by("created_at").first()
        if admin is None:
            raise CommandError("No active superuser: WaziPOS approves the sacco as its super admin")
        owner = self._user(o["owner"])
        members = [self._user(m) for m in (o.get("member") or DEFAULT_MEMBERS)]

        entity = Entities.objects.filter(title__iexact=TITLE, entity_type=SACCO_TYPE).first()
        try:
            with transaction.atomic():
                if entity is None:
                    entity = self._create(owner, admin, o)
                    self.stdout.write(f"Created {entity.title} (id {entity.pk}), owner {owner.email or owner.phone}")
                else:
                    self.stdout.write(f"{entity.title} already exists (id {entity.pk}): making it active")
                self._activate(entity, owner, admin, o)
                self._add_members(entity, members, admin)
                if o["dry_run"]:
                    transaction.set_rollback(True)
        except CommandError:
            raise
        except Exception as e:  # validation errors from the app's own checks
            detail = getattr(e, "detail", None) or getattr(e, "errors", None) or str(e)
            if isinstance(detail, dict):
                detail = detail.get("errors", detail)
            raise CommandError("; ".join(str(x) for x in (detail if isinstance(detail, (list, tuple)) else [detail])))

        if o["dry_run"]:
            self.stdout.write(self.style.WARNING("Dry run: nothing was saved. Run again without --dry-run."))
            return
        entity.refresh_from_db()
        self.stdout.write(self.style.SUCCESS(
            f"{entity.title} is live: active={entity.is_active}, verified={entity.is_verified}, demo={entity.is_demo}. "
            "Members can find it in Community -> Saccos and ask to join; officials run it from the Sacco console."
        ))

    # ------------------------------------------------------------------ steps

    def _user(self, who):
        from django.db.models import Q

        from authentication.models import Users

        who = str(who).strip()
        q = Q(email__iexact=who)
        if len("".join(ch for ch in who if ch.isdigit())) >= 9:
            q |= Q(phone=who)  # phones are encrypted: the whole number matches
        found = list(Users.objects.filter(q)[:2])
        if not found:
            raise CommandError(f"No user with email / phone {who}")
        if len(found) > 1:
            raise CommandError(f"More than one user matches {who}; use their email")
        return found[0]

    def _create(self, owner, admin, o):
        from authentication.utils import utils

        details = {
            "title": TITLE,
            "entity_type": SACCO_TYPE,
            "entity_ownership": "COMMUNITY-BASED ORGANIZATION",
            "town": o["town"].strip(),
            "road": o["road"].strip(),
            "building": o["building"].strip(),
            "description": "National Iteso Family Sacco. Unity and Prosperity.",
            "owner": str(owner.pk),
            "iprs_override": bool(o["iprs_override"]),
            # A sacco must have one: members pay into it (create_local_entity).
            "payout_account": {
                "account_type": "PAYBILL",
                "account_name": TITLE,
                "business_number": str(o["paybill"]).strip(),
                "account_number": str(o["paybill_account"]).strip(),
            },
        }
        if (o.get("lat") is None) != (o.get("lng") is None):
            raise CommandError("Give both --lat and --lng, or neither")
        if o.get("lat") is not None:
            details["latitude"], details["longitude"] = o["lat"], o["lng"]
        payload = {"entity_details": details}

        errors = utils.validate_create_local_entity_data(payload, owner)
        if errors:
            raise CommandError("; ".join(str(e) for e in errors))
        # Created by the WaziPOS super admin on the owner's behalf (admin onboarding), real money.
        entity = utils.create_local_entity(payload, admin, demo_test=False)
        for field in ("registration", "phone", "email"):
            if o.get(field):
                setattr(entity, field, o[field].strip())
        entity.is_demo = False
        entity.save()
        utils.create_super_admin_role(entity)
        return entity

    def _activate(self, entity, owner, admin, o):
        from onboarding.models import EntityApprovals
        from onboarding.services import admin_approve, open_setup
        from saccos.community import ensure_profile

        entity.is_active = True
        entity.is_demo = False
        entity.save(update_fields=["is_active", "is_demo"])

        profile = ensure_profile(entity)
        profile.is_listed = True
        profile.accepts_join_requests = True
        # People who sign up on NIF's website become members at once (saccos/signup.py).
        profile.auto_join_on_signup = True
        sites = [x.strip() for x in str(profile.signup_sites or "").split(",") if x.strip()]
        profile.signup_sites = ", ".join(dict.fromkeys(sites + [x.strip() for x in (o.get("site") or DEFAULT_SITES)]))
        profile.sacco_type = o["sacco_type"]
        # From the NIF membership form: motto, KSh 1,000 one-time registration fee, NIF numbers.
        profile.about = profile.about or "National Iteso Family Sacco: Unity and Prosperity."
        profile.registration_fee = 1000
        profile.membership_number_prefix = profile.membership_number_prefix or "NIF"
        if o.get("registration"):
            profile.registration_number = o["registration"].strip()
        profile.save()

        row = open_setup(entity, owner)
        if row.status != EntityApprovals.Status.APPROVED:
            admin_approve(admin, {"entity": str(entity.pk), "note": "Onboarded by WaziPOS (create_nif_sacco)"})
        elif str(entity.is_verified).lower() != "true":
            entity.is_verified = "true"
            entity.save(update_fields=["is_verified"])

    def _add_members(self, entity, users, admin):
        from saccos.community import _make_member, membership

        for user in users:
            existed = membership(user, entity) is not None
            _make_member(entity, user, by=admin)
            who = user.email or user.phone
            self.stdout.write(f"{who} {'was already' if existed else 'is now'} a member of {entity.title}")
