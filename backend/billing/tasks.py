# billing/tasks.py — every kind of token: reminders before they expire, and expiry (daily).
from celery import shared_task


@shared_task
def billing_daily():
    from billing.services import low_balance_daily, topup_daily, welcome_daily

    out = {"welcome": welcome_daily(), "topups": topup_daily()}
    from aiconsole import lots

    out["personal"] = lots.daily()  # people's own tokens
    from billing import charges

    out["new_charges"] = charges.tell_daily()  # charges with a start date still to come
    low_balance_daily()  # after the expiries, which can bring a balance down
    from billing.outage import remind_daily

    remind_daily()  # work waiting on staff devices of businesses out of tokens
    return out
