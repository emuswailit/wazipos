# python manage.py platform_entity                      show the platform business and its owner
# python manage.py platform_entity --owner <email>      make that system super user its owner
#
# The platform business is the ONE entity of type "Default" (authentication/utils/platform_entity.py).
# Its owner must be the system super user, and only they can change its payout accounts.

from django.core.management.base import BaseCommand, CommandError

from authentication.models import Entities, Users
from authentication.utils.platform_entity import platform_entity, platform_entity_qs


class Command(BaseCommand):
    help = "Show the platform business (entity type Default) or set its owner (must be a system super user)."

    def add_arguments(self, parser):
        parser.add_argument("--owner", help="Email of the system super user to make its owner")

    def handle(self, *args, **options):
        count = platform_entity_qs().count()
        entity = platform_entity()
        if entity is None:
            raise CommandError("There is no business of type Default yet (it is created when the first user signs up).")
        if count > 1:
            others = ", ".join(f"{e.title} ({e.pk})" for e in platform_entity_qs()[1:])
            self.stdout.write(self.style.ERROR(
                f"{count} businesses have type Default; there must be one. The oldest, {entity.title}, is used. "
                f"Change the type of the others: {others}"
            ))

        email = options.get("owner")
        if email:
            user = Users.objects.filter(email__iexact=email.strip()).first()
            if user is None:
                raise CommandError(f"No user with email {email}")
            if not user.is_superuser:
                raise CommandError(f"{email} is not a system super user; only a super user can own the platform business")
            Entities.objects.filter(pk=entity.pk).update(owner=user)  # the guard is enforced above
            entity.refresh_from_db()
            self.stdout.write(self.style.SUCCESS(f"{email} now owns {entity.title}"))

        owner = entity.owner
        self.stdout.write(f"Platform business: {entity.title} ({entity.pk}), type {entity.entity_type}")
        if owner is None:
            self.stdout.write(self.style.WARNING("Owner: none — nobody can change its payout accounts. Set one with --owner <email>."))
        else:
            ok = "system super user" if owner.is_superuser else "NOT a super user — set a super user with --owner <email>"
            self.stdout.write(f"Owner: {owner.email} ({ok})")
        active = entity.payoutaccounts_set.filter(is_active="true").first() if hasattr(entity, "payoutaccounts_set") else None
        if active is None:
            from payments.models import PayoutAccounts

            active = PayoutAccounts.objects.filter(entity=entity, is_active="true").first()
        self.stdout.write(
            f"Active payout account: {active.account_type} {active.account_name} ({active.account_number})"
            if active else "Active payout account: none — token payments can't be taken until one is added"
        )
