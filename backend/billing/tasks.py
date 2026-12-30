# billing/tasks.py — welcome and bought tokens: reminders before they expire, and expiry (daily).
from celery import shared_task


@shared_task
def billing_daily():
    from billing.services import low_balance_daily, topup_daily, welcome_daily

    out = {"welcome": welcome_daily(), "topups": topup_daily()}
    low_balance_daily()  # after the expiries, which can bring a balance down
    from billing.outage import remind_daily

    remind_daily()  # work waiting on staff devices of businesses out of tokens
    return out
