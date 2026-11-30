# saccos/tasks.py - scheduled sacco contributions (wazi/celery.py beat).

from celery import shared_task


@shared_task
def sacco_due_requests():
    """Daily: prepare due contributions for members on scheduled payments and text them."""
    from saccos.community import send_scheduled_requests

    return send_scheduled_requests()


@shared_task
def reconcile_sacco_payments():
    """Every few minutes: follow pending sacco payments to paid / failed."""
    from saccos.community import reconcile_pending

    reconcile_pending()
