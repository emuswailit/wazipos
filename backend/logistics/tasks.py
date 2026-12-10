from celery import Celery

app = Celery()


@app.task
def sweep_delivery_offers():
    """Expire unanswered delivery offers and ask the next delivery people (logistics/utils/dispatch_offers.py)."""
    from logistics.utils.dispatch_offers import sweep

    return sweep()


@app.task
def close_duty_day():
    """Close shifts left open from earlier days (everyone checks in again each day) (logistics/utils/duty.py)."""
    from logistics.utils.duty import close_day

    return close_day()


@app.task
def rate_delivery_companies():
    """Re-rate delivery companies and bodaboda saccos from their active, verified riders (logistics/utils/duty.py)."""
    from logistics.utils.duty import rate_all

    return rate_all()
