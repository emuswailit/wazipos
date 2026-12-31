from celery import shared_task


@shared_task(ignore_result=True)
def advance_ride(ride_id):
    """A rider's time to answer is up: ask the next one (services/matching.py)."""
    from rides.services.matching import advance

    advance(ride_id)


@shared_task(ignore_result=True, expires=9)
def sweep_searches():
    """Every 10 seconds: move every open search on."""
    from rides.services.matching import sweep

    sweep()


@shared_task(ignore_result=True, expires=55)
def rides_minute():
    """Every minute: follow pending payments; take riders whose phone went silent offline."""
    from rides.services import payments, riders

    payments.sweep()
    riders.sweep_silent()


@shared_task(ignore_result=True)
def forget_ride_routes():
    """Daily: delete detailed routes older than the settings say (services/privacy.py)."""
    from rides.services.privacy import forget_routes

    forget_routes()
