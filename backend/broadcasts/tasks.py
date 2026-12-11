# broadcasts/tasks.py — sending broadcasts (broadcasts/services.py).
#   send_broadcast(pk)       one "send now" broadcast (queued after the request commits)
#   send_due_broadcasts()    every minute (wazi/celery.py): scheduled ones whose time has come

from celery import shared_task

from utils.logging import create_log


@shared_task
def send_broadcast(pk):
    from broadcasts.services import deliver

    try:
        deliver(pk)
    except Exception as e:
        create_log("error", f"Broadcast {pk} failed: {e}")
        from broadcasts.models import Broadcast

        Broadcast.objects.filter(id=pk, status=Broadcast.Status.SENDING, sent_at__isnull=True).update(
            status=Broadcast.Status.FAILED, note=f"Sending failed: {e}"[:300]
        )


@shared_task
def send_due_broadcasts():
    from broadcasts.services import claim_due

    for pk in claim_due():
        send_broadcast(pk)
