# charities/tasks.py - follow donations and payouts (wazi/celery.py beat).

from celery import shared_task


@shared_task
def reconcile_charity_money():
    """Every two minutes: pending donations and payouts to received / paid / failed."""
    from charities.services import reconcile

    reconcile()
