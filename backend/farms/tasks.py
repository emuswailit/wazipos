# farms/tasks.py - the farm's morning brief (wazi/celery.py beat, 06:00).

from celery import shared_task


@shared_task
def farm_morning_brief():
    """Each farm's admins: today's tasks, vaccinations, temperature, egg / milk drops, withdrawals, restocking."""
    from authentication.models import Entities
    from farms.insights import morning_brief

    sent = 0
    for e in Entities.objects.filter(entity_type="Farm", is_active=True, is_demo=False):
        sent += 1 if morning_brief(e) else 0
    return sent


@shared_task
def farm_monthly_bills():
    """Monthly customers whose bill day is today: one bill for every delivery before today (SMS + email)."""
    from farms.accounts import run_monthly_bills

    return run_monthly_bills()


@shared_task
def farm_bill_reminders():
    """Open bills: a reminder 3 days before the due date, on it, and while overdue; admins get the defaulters."""
    from farms.accounts import run_reminders

    return run_reminders()
