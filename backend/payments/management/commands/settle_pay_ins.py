"""
Pay-in statuses (payments.PayInRoutes.status): rows written before the status existed are all
PENDING. Asks JamboPay how each one ended and marks it DONE / FAILED (entity_wallets.settle_pay_in,
through intergrations/jambopay/client.transaction_status). Paybill pay-ins are marked DONE at once
(they are recorded from the confirmation). Business wallet reports count DONE pay-ins only.

    python manage.py settle_pay_ins --dry-run
    python manage.py settle_pay_ins --days 180
"""
import time

from django.core.management.base import BaseCommand
from django.utils import timezone


class Command(BaseCommand):
    help = "Settle PENDING pay-in routes by asking JamboPay how each payment ended"

    def add_arguments(self, parser):
        parser.add_argument("--days", type=int, default=180, help="Only pay-ins from the last N days (default 180)")
        parser.add_argument("--limit", type=int, default=20000, help="At most this many JamboPay lookups")
        parser.add_argument("--dry-run", action="store_true", help="Count them; change nothing")

    def handle(self, *args, **opts):
        from intergrations.jambopay import client as jambopay
        from payments.models import PayInRoutes

        since = timezone.now() - timezone.timedelta(days=opts["days"])
        pending = PayInRoutes.objects.filter(status="PENDING", created__gte=since)
        paybill = pending.filter(channel__iexact="PAYBILL")
        others = pending.exclude(channel__iexact="PAYBILL").exclude(created__gte=timezone.now() - timezone.timedelta(minutes=5))
        self.stdout.write(f"Pending: {paybill.count()} paybill, {others.count()} to ask JamboPay about")
        if opts["dry_run"]:
            return
        n = paybill.update(status="DONE", settled_at=timezone.now())
        self.stdout.write(f"Paybill pay-ins marked DONE: {n}")
        asked = 0
        for ref in others.order_by("-created").values_list("reference", flat=True)[: opts["limit"]]:
            jambopay.transaction_status(ref, max_age=0)  # settles the row when JamboPay has a final state
            asked += 1
            if asked % 50 == 0:
                self.stdout.write(f"  asked {asked}…")
                time.sleep(1)  # go easy on JamboPay
        left = PayInRoutes.objects.filter(status="PENDING", created__gte=since).count()
        self.stdout.write(self.style.SUCCESS(f"Asked JamboPay about {asked}; still pending: {left}"))
