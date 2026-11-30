# notifications/tasks.py — scheduled messages (registered by `manage.py schedule_notifications`).
from celery import shared_task


@shared_task
def daily_summaries():
    """21:00: the day's summary email to every business's admins (notifications/daily.py)."""
    from notifications.daily import send_daily_summaries

    return send_daily_summaries()


@shared_task
def booking_reminders():
    """Every 10 minutes: reminder SMS for bookings starting within 2 hours (salons/notify.py)."""
    from salons.notify import send_reminders

    return send_reminders()
