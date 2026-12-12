# assistant/tasks.py — answers are worked out off the request (a question may take a minute).

from celery import shared_task


@shared_task(time_limit=300, soft_time_limit=270)
def answer_turn(turn_id):
    from assistant.engine import run_turn

    run_turn(turn_id)


@shared_task(time_limit=360, soft_time_limit=330)
def check_turn(turn_id):
    from assistant.engine import run_check

    run_check(turn_id)


@shared_task
def assistant_daily_checks():
    from assistant.engine import daily_checks

    return daily_checks()
