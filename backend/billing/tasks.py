# billing/tasks.py — welcome tokens: reminders before they expire, and expiry (daily).
from celery import shared_task


@shared_task
def billing_daily():
    from billing.services import welcome_daily

    return welcome_daily()
