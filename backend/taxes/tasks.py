# taxes/tasks.py — tax invoices for paid sales, reminders, turnover notices, return deadlines.
from celery import shared_task


@shared_task
def tax_invoices():
    """Every 20 minutes: a tax invoice for every sale paid in the last day without one."""
    from core.tax import active
    from taxes.invoices import sweep

    if not active():
        return "taxes silent until eTIMS"  # core/tax.py
    return sweep(days=1)


@shared_task
def tax_daily():
    from core.tax import active
    from taxes.compliance import daily

    if not active():
        return "taxes silent until eTIMS"  # no invoices, reminders, turnover notices or deadlines
    return daily()
