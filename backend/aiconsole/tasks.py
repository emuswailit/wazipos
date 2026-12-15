# aiconsole/tasks.py — answers are worked out off the request (web searches and code can take minutes).

from celery import shared_task


@shared_task(time_limit=900, soft_time_limit=870)
def console_answer(turn_id):
    from aiconsole.engine import run_turn

    run_turn(turn_id)


@shared_task
def console_cleanup():
    """Daily: delete uploads never sent in a question (Anthropic Files API) after a day."""
    from aiconsole.services import cleanup_unsent_files

    return cleanup_unsent_files()
