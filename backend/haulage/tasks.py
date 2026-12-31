from celery import shared_task


@shared_task(ignore_result=True, expires=55)
def haulage_minute():
    """Every minute: follow pending payments; close requests nobody was picked for."""
    from haulage.services import payments, requests

    payments.sweep()
    requests.expire()


@shared_task(ignore_result=True)
def haulage_midnight():
    """Owners who forgot to check out."""
    from haulage.services import duty

    duty.midnight()
