# network/tasks.py — the agent network's daily run (activation, retention, usage share, cycle payouts).
from celery import shared_task


@shared_task
def network_daily():
    from network.earnings import run_daily

    return run_daily()
