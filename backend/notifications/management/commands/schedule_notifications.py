# python manage.py schedule_notifications
#
# Registers the scheduled messages with Celery beat (django_celery_beat's database
# scheduler, CELERY_BEAT_SCHEDULER): safe to run again — it updates, never duplicates.
#   daily-summaries      21:00 Africa/Nairobi  notifications.tasks.daily_summaries
#   booking-reminders    every 10 minutes      notifications.tasks.booking_reminders
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Register the daily summary email and booking reminder SMS with Celery beat."

    def handle(self, *args, **options):
        from django_celery_beat.models import CrontabSchedule, IntervalSchedule, PeriodicTask

        nightly, _ = CrontabSchedule.objects.get_or_create(
            minute="0", hour="21", day_of_week="*", day_of_month="*", month_of_year="*", timezone="Africa/Nairobi",
        )
        PeriodicTask.objects.update_or_create(
            name="daily-summaries",
            defaults={"task": "notifications.tasks.daily_summaries", "crontab": nightly, "interval": None, "enabled": True},
        )
        every10, _ = IntervalSchedule.objects.get_or_create(every=10, period=IntervalSchedule.MINUTES)
        PeriodicTask.objects.update_or_create(
            name="booking-reminders",
            defaults={"task": "notifications.tasks.booking_reminders", "interval": every10, "crontab": None, "enabled": True},
        )
        self.stdout.write(self.style.SUCCESS("Scheduled: daily-summaries (21:00), booking-reminders (every 10 min)"))
