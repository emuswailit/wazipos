# taxes/tasks.py — tax invoices for paid sales, reminders, turnover notices, return deadlines.
from celery import shared_task


@shared_task
def tax_invoices():
    """Every 20 minutes: a tax invoice for every sale paid in the last day without one."""
    from taxes.invoices import sweep

    return sweep(days=1)


@shared_task
def tax_daily():
    from taxes.compliance import daily

    return daily()
