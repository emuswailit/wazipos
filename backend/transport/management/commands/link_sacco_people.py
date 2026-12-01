# python manage.py link_sacco_people
#
# Links the sacco people who were added before the automatic links
# (transport/utils/people_links.py): every BODABODA rider gets their sacco's delivery
# profile, every MEMBER / INVESTOR of a sacco its Community membership. Safe to re-run.
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Link existing boda riders to deliveries and sacco members to Community"

    def handle(self, *args, **opts):
        from transport.models import SaccoPersonnel
        from transport.utils.people_links import MEMBER_TYPES, RIDER, link_member, link_rider

        riders = members = failed = 0
        qs = SaccoPersonnel.objects.filter(personnel_type__in=[RIDER, *MEMBER_TYPES]).exclude(user=None).select_related("entity", "user", "owner")
        for p in qs.iterator():
            try:
                if p.personnel_type == RIDER:
                    link_rider(p)
                    riders += 1
                else:
                    if link_member(p) is not None:
                        members += 1
            except Exception as e:  # noqa: BLE001
                failed += 1
                self.stderr.write(f"{p.pk}: {e}")
        self.stdout.write(self.style.SUCCESS(f"Riders linked: {riders} · members linked: {members} · failed: {failed}"))
