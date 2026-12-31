# python manage.py create_nif_sacco [--owner <email or phone>] [--town Busia --road "Amagoro Road" --building "Teso Plaza"]
#                                   [--lat <lat> --lng <lng>] [--registration <no>] [--phone <phone>] [--email <email>]
#                                   [--sacco-type BOSA|FOSA] [--member <email or phone> ...] [--iprs-override] [--dry-run]
#
# Onboards NATIONAL ITESO FAMILY (NIF) SACCO as a REAL business (not demo) and makes it live:
#   1. creates the Sacco entity the way the app does (authentication/utils/utils.create_local_entity):
#      the owner must be identified (IPRS) with a confirmed email, unless --iprs-override;
#      with its registration-fee account: a Co-op Bank account (--registration-account);
#   1b. adds its other Co-op Bank accounts and routes each kind of payment to its own account:
#      REGISTRATION, WELFARE (BBF) and SAVINGS (SaccoPayoutRoutes). A kind with no account is
#      refused until NIF has one. Running again with new account numbers / --branch updates
#      each kind's account in place (no stray active accounts left behind);
#   1c. sets up what members pay: registration KES 1,000 once, monthly welfare KES 500 and
#      monthly savings of at least KES 1,000 (mandatory plans; members may save more);
#   2. the owner becomes its SaccoSuperAdmin (the Entities post_save signal);
#   3. opens its approval and approves it as a WaziPOS admin (onboarding.services.admin_approve):
#      is_verified, payout account confirmed, welcome tokens, owner told;
#   4. its sacco profile is listed and takes requests to join (Community -> Find a sacco);
#   Owner defaults to emuswailit@gmail.com; member to omaria@jambopay.com.
#   4b. sign-ups on nifsacco.co.ke and, for now, localhost (or --site) join NIF automatically;
#   5. adds the --member users (default omaria@jambopay.com) as active members;
#   6. makes the --super-admin users (default omaria@jambopay.com, for now: user, 2026-12-21) its
#      SaccoSuperAdmins: every permission in the console (saccos/roles.py), like the owner;
#   7. appoints the --official users (default omaria@jambopay.com as Administrator), as the owner.
# Safe to run again: an existing NIF SACCO is not duplicated, only made active and approved.

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

TITLE = "NATIONAL ITESO FAMILY (NIF) SACCO"
SACCO_TYPE = "Sacco"
# NIF's payout accounts: Co-op Bank accounts, one per kind of payment (SaccoPayoutRoutes).
# The numbers are placeholders until NIF confirms them (user, 2026-12-21): update them here,
# or run again with --registration-account / --welfare-account / --savings-account / --branch.
BANK_CODE = "11"                      # Co-operative Bank of Kenya Limited
BRANCH = "057"                        # Co-op Bank branch holding the accounts (code or name): BUSIA until confirmed
REGISTRATION_ACCOUNT = "1222910"      # registration fees only
WELFARE_ACCOUNT = "1222998"           # welfare / BBF only
SAVINGS_ACCOUNT = None                # monthly savings: its own account
# What members pay (user, 2026-12-22): registration KES 1,000 once (with the membership form),
# welfare KES 500 a month, savings at least KES 1,000 a month (they may save more).
REGISTRATION_FEE, WELFARE_MONTHLY, SAVINGS_MONTHLY_MIN = 1000, 500, 1000
DEFAULT_OWNER = "emuswailit@gmail.com"
DEFAULT_MEMBERS = ["omaria@jambopay.com"]
# Full access to the console for now (user, 2026-12-21). Remove once NIF's officials are appointed.
DEFAULT_SUPER_ADMINS = ["omaria@jambopay.com"]
# NIF's officials, appointed on the owner's behalf (only an official can appoint others, so the
# first ones come from here): "email-or-phone:ROLE" (user, 2026-12-22).
DEFAULT_OFFICIALS = ["omaria@jambopay.com:ADMIN"]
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
        parser.add_argument("--official", action="append", help=f"email-or-phone:ROLE to appoint, e.g. a@b.com:TREASURER (repeatable; default {', '.join(DEFAULT_OFFICIALS)})")
        parser.add_argument("--no-officials", action="store_true", help="Appoint no officials (e.g. a local database whose users have no phone numbers yet)")
        parser.add_argument("--super-admin", action="append", help="Email or phone of a user given every console permission (repeatable; default omaria@jambopay.com)")
        parser.add_argument("--site", action="append", help=f"Hostname of NIF's website (repeatable; default {', '.join(DEFAULT_SITES)}): sign-ups there join NIF")
        parser.add_argument("--branch", default=BRANCH, help=f"Co-op Bank branch holding the accounts: branch code or name (default {BRANCH})")
        parser.add_argument("--registration-account", default=REGISTRATION_ACCOUNT, help=f"Co-op Bank account for registration fees (default {REGISTRATION_ACCOUNT})")
        parser.add_argument("--welfare-account", default=WELFARE_ACCOUNT, help=f"Co-op Bank account for welfare / BBF (default {WELFARE_ACCOUNT})")
        parser.add_argument("--savings-account", default=SAVINGS_ACCOUNT, help="Co-op Bank account for savings (until given, savings payments are refused)")
        parser.add_argument("--iprs-override", action="store_true", help="WaziPOS staff: skip the owner's IPRS check (IPRS down)")
        parser.add_argument("--dry-run", action="store_true", help="Check everything, save nothing")

    def handle(self, *args, **o):
        from authentication.models import Entities, Users

        admin = Users.objects.filter(is_superuser=True, is_active=True).order_by("created_at").first()
        if admin is None:
            raise CommandError("No active superuser: WaziPOS approves the sacco as its super admin")
        owner = self._user(o["owner"])
        members = [self._user(m) for m in (o.get("member") or DEFAULT_MEMBERS)]
        super_admins = [self._user(m) for m in (o.get("super_admin") or DEFAULT_SUPER_ADMINS)]
        officials = []
        for item in ([] if o.get("no_officials") else (o.get("official") or DEFAULT_OFFICIALS)):
            who, _, role = str(item).rpartition(":")
            if not who:
                raise CommandError(f"--official {item}: write it as email-or-phone:ROLE")
            officials.append((self._user(who), role.strip().upper()))

        entity = Entities.objects.filter(title__iexact=TITLE, entity_type=SACCO_TYPE).first()
        try:
            with transaction.atomic():
                if entity is None:
                    entity = self._create(owner, admin, o)
                    self.stdout.write(f"Created {entity.title} (id {entity.pk}), owner {owner.email or owner.phone}")
                else:
                    self.stdout.write(f"{entity.title} already exists (id {entity.pk}): making it active")
                self._activate(entity, owner, admin, o)
                self._route_payouts(entity, admin, o)
                self._setup_plans(entity, owner, o)
                self._add_members(entity, members, admin)
                self._grant_super_admins(entity, super_admins)
                self._appoint(entity, owner, officials)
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
            "sacco": {"activities": ["SAVINGS"]},  # a savings sacco (saccos/activities.py)
            "town": o["town"].strip(),
            "road": o["road"].strip(),
            "building": o["building"].strip(),
            "description": "National Iteso Family Sacco. Unity and Prosperity.",
            "owner": str(owner.pk),
            "iprs_override": bool(o["iprs_override"]),
            # A sacco must have one: members pay into it (create_local_entity).
            "payout_account": {
                "account_type": "BANK",
                "account_name": f"{TITLE} REGISTRATION",
                "account_number": str(o["registration_account"]).strip(),
                **self._bank(o),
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
        profile.activities = profile.activities or ["SAVINGS"]
        # From the NIF membership form: motto, KSh 1,000 one-time registration fee, NIF numbers.
        profile.about = profile.about or "National Iteso Family Sacco: Unity and Prosperity."
        profile.registration_fee = REGISTRATION_FEE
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

    def _setup_plans(self, entity, owner, o):
        """Monthly welfare (KES 500) and monthly savings (at least KES 1,000), set up as the owner
        (an official) the way the Sacco console does (saccos/welfare.setup_collections)."""
        from saccos.welfare import setup_collections

        setup_collections(owner, {"sacco": str(entity.pk), "savings_amount": SAVINGS_MONTHLY_MIN, "welfare_amount": WELFARE_MONTHLY})
        self.stdout.write(
            f"Plans: registration KES {REGISTRATION_FEE:,} once; welfare KES {WELFARE_MONTHLY:,} a month; "
            f"savings at least KES {SAVINGS_MONTHLY_MIN:,} a month"
        )

    def _add_members(self, entity, users, admin):
        from saccos.community import SaccoError, _make_member, membership

        for user in users:
            who = user.email or user.phone
            existed = membership(user, entity) is not None
            try:
                # Members need a verified identity (IPRS national ID, both photos, confirmed phone).
                _make_member(entity, user, by=admin)
            except SaccoError as e:
                self.stdout.write(self.style.WARNING(f"{who} not added as a member: {' '.join(e.errors or [e.message])}"))
                continue
            self.stdout.write(f"{who} {'was already' if existed else 'is now'} a member of {entity.title}")

    def _grant_super_admins(self, entity, users):
        from authentication.models import Roles
        from authentication.utils import utils
        from saccos.community import SACCO_ADMIN_ROLE

        utils.create_super_admin_role(entity)  # the SACCO's SaccoSuperAdmin role exists
        role = Roles.objects.filter(value=SACCO_ADMIN_ROLE, entity=entity).first()
        if role is None:
            raise CommandError(f"{entity.title} has no {SACCO_ADMIN_ROLE} role (is the SuperAdmin cluster set up?)")
        for user in users:
            had = user.roles.filter(pk=role.pk).exists()
            user.roles.add(role)
            self.stdout.write(f"{user.email or user.phone} {'was already' if had else 'is now'} a super admin of {entity.title} (every console permission)")

    def _bank(self, o):
        """{account_entity, bank_branch} of the Co-op Bank branch holding NIF's accounts."""
        from django.db.models import Q

        from authentication.models import Branches, Entities

        bank = (Entities.objects.filter(entity_type="Bank", bank_code=BANK_CODE).first()
                or Entities.objects.filter(entity_type="Bank", title__icontains="co-operative").first())
        if bank is None:
            raise CommandError("Co-operative Bank of Kenya is not set up (entity type Bank, bank code 11): load the banks fixture first")
        want = str(o["branch"]).strip()
        branches = list(Branches.objects.filter(entity=bank).filter(Q(branch_code=want) | Q(title__iexact=want))[:2])
        if len(branches) != 1:
            raise CommandError(f"No single {bank.title} branch with code or name {want!r}: pass --branch")
        return {"account_entity": str(bank.pk), "bank_branch": str(branches[0].pk)}

    def _route_payouts(self, entity, admin, o):
        from payments.models import PayoutAccounts
        from payments.utils.admin_payout_accounts import admin_create_payout_account
        from saccos.models import ContributionKind, SaccoPayoutRoutes

        bank = self._bank(o)
        wanted = [
            (ContributionKind.REGISTRATION, o.get("registration_account")),
            (ContributionKind.WELFARE, o.get("welfare_account")),
            (ContributionKind.SAVINGS, o.get("savings_account")),
        ]
        for narrative, number in wanted:
            number = str(number or "").strip()
            if not number:
                self.stdout.write(self.style.WARNING(f"No {narrative.label.lower()} account: {narrative.label.lower()} payments are refused until one is given"))
                continue
            name = f"{TITLE} {narrative.label.upper()}"
            route = SaccoPayoutRoutes.objects.filter(sacco=entity, narrative=narrative).select_related("payout_account").first()
            # This kind's account: the one already routed (changed in place), else one with this number.
            account = route.payout_account if route else PayoutAccounts.objects.filter(entity=entity, account_number=number).first()
            if account is None:
                errors, account = admin_create_payout_account({"payout_account_details": {
                    "entity": str(entity.pk), "account_type": "BANK", "account_name": name,
                    "account_number": number, **bank, "is_active": "true", "is_verified": "true",
                }}, admin)
                if errors:
                    raise CommandError(f"{narrative.label} account: " + "; ".join(str(e) for e in errors))
            else:
                from authentication.models import Branches, Entities

                bank_entity = Entities.objects.get(pk=bank["account_entity"])
                account.account_type, account.account_name, account.account_number = "BANK", name, number
                account.business_number = None
                account.account_entity, account.account_code = bank_entity, bank_entity.bank_code
                account.bank_branch = Branches.objects.get(pk=bank["bank_branch"])
                account.is_active, account.is_verified, account.verified_by = "true", True, admin
                account.save()
            SaccoPayoutRoutes.objects.update_or_create(sacco=entity, narrative=narrative, defaults={"payout_account": account})
            self.stdout.write(f"{narrative.label} payments -> Co-op Bank account {number}")

    def _appoint(self, entity, owner, officials):
        """Appoint officials the way the console does (saccos/officials.save_officer), as the owner."""
        from saccos.models import SaccoOfficers
        from saccos.officials import save_officer

        for user, role in officials:
            if role not in SaccoOfficers.Role.values:
                raise CommandError(f"Unknown role {role}. Choose one of: {', '.join(SaccoOfficers.Role.values)}")
            if not user.phone:
                raise CommandError(f"{user.email} has no phone number on WaziPOS; officials are appointed by phone")
            save_officer(owner, {"sacco": str(entity.pk), "phone": str(user.phone), "role": role})
            self.stdout.write(f"{user.email or user.phone} is {SaccoOfficers.Role(role).label} of {entity.title}")
