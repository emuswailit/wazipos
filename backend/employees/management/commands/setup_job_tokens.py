"""
One-off, when job tokens start (user rule, 2026-12-12): adverts already live count as posted, and
applications already sent keep their CVs and contacts open, so nobody pays for what they had.

    python manage.py setup_job_tokens [--dry-run]
"""

from django.core.management.base import BaseCommand
from django.db.models import Q
from django.utils import timezone

from employees.models import Adverts, JobApplications


class Command(BaseCommand):
    help = "Mark existing live adverts as posted and existing applications' CVs as open (no tokens taken)."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **opts):
        now = timezone.now()
        adverts = Adverts.objects.filter(posted_at__isnull=True).filter(~Q(status="DRAFT"))
        apps = JobApplications.objects.filter(cv_unlocked_at__isnull=True)
        n_ads, n_apps = adverts.count(), apps.count()
        if not opts["dry_run"]:
            adverts.update(posted_at=now)
            apps.update(cv_unlocked_at=now)
        self.stdout.write(f"{'Would mark' if opts['dry_run'] else 'Marked'} {n_ads} advert(s) posted and {n_apps} application(s) open.")
