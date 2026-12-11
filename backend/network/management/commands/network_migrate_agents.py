"""
Move the existing agent set-up into the agent network (run once after migrating; safe to re-run).

  * creates the house super agent "Wazipos Commercial Technologies" (owned by the system super
    admin, approved; its override stays in escrow), or uses --entity;
  * every existing agent becomes an AGENT under it, every existing onboarder a FIELD ASSISTANT of
    their agent — with network.kyc_grace_days to finish identity checks and a wallet (earnings are
    held meanwhile);
  * their businesses are attributed (no back pay: usage share counts from today, no bounties);
  * anyone who breaks the one-role rule is reported and left out.

    python manage.py network_migrate_agents --dry-run
    python manage.py network_migrate_agents [--owner admin@example.com] [--entity <SuperAgent entity id>]
"""
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone


class Command(BaseCommand):
    help = "Move existing agents and onboarders under the house super agent"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--owner", help="Email of the system super admin who owns the house super agent")
        parser.add_argument("--entity", help="Use this existing SuperAgent business as the house super agent")

    def handle(self, *args, **o):
        from authentication.models import AgentOnboarders, Agents, Entities, Users
        from authentication.system_settings import get
        from network import models as nm
        from network import services as sv

        owner = Users.objects.filter(email__iexact=o["owner"], is_superuser=True).first() if o.get("owner") else \
            Users.objects.filter(is_superuser=True, is_active=True).order_by("date_joined").first()
        if owner is None:
            raise CommandError("No system super admin found (--owner email)")
        dry = o["dry_run"]
        grace = timezone.localdate() + timedelta(days=int(get("network.kyc_grace_days")))
        now = timezone.now()
        report = {"agents": 0, "field_assistants": 0, "businesses": 0, "skipped": []}

        with transaction.atomic():
            house = sv.house_super_agent()
            if house is None:
                if o.get("entity"):
                    entity = Entities.objects.filter(id=o["entity"], entity_type=sv.SUPER_AGENT_TYPE).first()
                    if entity is None:
                        raise CommandError("--entity must be a SuperAgent business")
                else:
                    entity = Entities.objects.filter(title=sv.HOUSE_TITLE, entity_type=sv.SUPER_AGENT_TYPE).first()
                    if entity is None and not dry:
                        entity = Entities.objects.create(title=sv.HOUSE_TITLE, entity_type=sv.SUPER_AGENT_TYPE, entity_ownership="PRIVATE",
                                                         owner=owner, is_verified="true", town="Nairobi")
                        try:
                            from authentication.utils.utils import create_super_admin_role

                            create_super_admin_role(entity)
                        except Exception as e:  # noqa: BLE001
                            self.stdout.write(self.style.WARNING(f"Super admin role not created: {e}"))
                if entity is not None and not dry:
                    house = nm.SuperAgentProfile.objects.create(entity=entity, status=nm.SuperAgentProfile.Status.APPROVED, is_house=True,
                                                                registration_kind="COMPANY", registered_name=entity.title, reviewed_by=owner,
                                                                reviewed_at=now, review_note="House super agent")
                    nm.NetworkMembership.objects.get_or_create(user=owner, role="SUPER_AGENT", super_agent=house,
                                                               defaults={"status": "ACTIVE", "approved_by": owner, "approved_at": now})
            self.stdout.write(f"House super agent: {house.entity.title if house else sv.HOUSE_TITLE + ' (would be created)'}")

            for a in Agents.objects.filter(user__isnull=False).select_related("user"):
                if a.is_blacklisted and not a.is_active:
                    continue
                if sv.live_membership(a.user) is not None:
                    continue
                problem = sv.join_problem(a.user, "AGENT") if not a.user.is_superuser else "the system super admin"
                if problem and "is a field assistant" not in problem:
                    report["skipped"].append(f"agent {a.user.email}: {problem}")
                    continue
                report["agents"] += 1
                if dry:
                    continue
                Agents.objects.filter(pk=a.pk).update(entity=house.entity)
                nm.NetworkMembership.objects.create(user=a.user, role="AGENT", super_agent=house, agent=a,
                                                    status="ACTIVE" if a.is_active else "SUSPENDED", grace_until=grace,
                                                    approved_by=owner, approved_at=now, note="Moved in with the agent network")
                # An agent can't also be a field assistant.
                AgentOnboarders.objects.filter(user=a.user).update(is_active=False)

            for ob in AgentOnboarders.objects.filter(is_blacklisted=False).select_related("user", "agent"):
                am = nm.NetworkMembership.objects.filter(agent=ob.agent, role="AGENT").exclude(status="ENDED").first() if not dry else None
                if not dry and am is None:
                    report["skipped"].append(f"onboarder {ob.user.email}: their agent isn't in the network")
                    continue
                if sv.live_membership(ob.user) is not None:
                    continue
                problem = sv.join_problem(ob.user, "FIELD_ASSISTANT")
                if problem and not dry:
                    report["skipped"].append(f"onboarder {ob.user.email}: {problem}")
                    continue
                report["field_assistants"] += 1
                if dry:
                    continue
                nm.NetworkMembership.objects.create(user=ob.user, role="FIELD_ASSISTANT", super_agent=am.super_agent, agent=ob.agent,
                                                    status="ACTIVE" if ob.is_active else "SUSPENDED", grace_until=grace,
                                                    approved_by=owner, approved_at=now, note="Moved in with the agent network")

            for e in Entities.objects.filter(agent__isnull=False).exclude(entity_type=sv.SUPER_AGENT_TYPE).select_related("agent"):
                if hasattr(e, "network"):
                    continue
                am = nm.NetworkMembership.objects.filter(agent=e.agent, role="AGENT").exclude(status="ENDED").first() if not dry else None
                if not dry and am is None:
                    continue
                report["businesses"] += 1
                if dry:
                    continue
                # No back pay: tokens paid for and already used before today are counted as commissioned.
                from billing.models import TokenLedger, TokenWallet
                from django.db.models import Sum

                paid = TokenLedger.objects.filter(entity=e, kind="TOPUP").aggregate(t=Sum("tokens"))["t"] or 0
                bal = TokenWallet.objects.filter(entity=e).values_list("balance", flat=True).first() or 0
                nm.EntityNetwork.objects.create(entity=e, agent=e.agent, super_agent=am.super_agent, status="RETAINED",
                                                onboarded_at=e.created or now, activated_at=now, retained_at=now,
                                                usage_counted_to=now, commissioned_tokens=max(0, paid - max(bal, 0)),
                                                source="AGENT", note="Brought in before the agent network")
            if dry:
                transaction.set_rollback(True)

        self.stdout.write(self.style.SUCCESS(
            f"{'Would move' if dry else 'Moved'}: {report['agents']} agent(s), {report['field_assistants']} field assistant(s), "
            f"{report['businesses']} business(es)"))
        for s in report["skipped"]:
            self.stdout.write(self.style.WARNING(f"  skipped {s}"))
