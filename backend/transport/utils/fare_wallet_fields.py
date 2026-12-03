# transport/utils/fare_wallet_fields.py
#
# TicketPayment.collection_account / .entity_collection_account link a fare to the vehicle's or
# sacco's own wallet it was paid into (so the payout ledger never pays it out again). They need
# transport/models.py with the fields AND its migration applied (python manage.py makemigrations
# transport && python manage.py migrate transport). Until both are in place:
#   * fares are still recorded, just without the link (fare_kwargs drops the two fields);
#   * the fares payout sweep pauses (payments/utils/collection_payouts.py), so no fare can be
#     paid out twice; a warning is logged at most once an hour saying what to run.

import threading
import time

FIELDS = ("collection_account", "entity_collection_account")
_lock = threading.Lock()
_state = {"ready": None, "checked_at": 0.0}
_RECHECK = 300  # seconds: picks up a migration applied while the process runs


def ready():
    """True when TicketPayment has both fields in the model AND as database columns."""
    now = time.time()
    if _state["ready"] is True or (_state["ready"] is False and now - _state["checked_at"] < _RECHECK):
        return _state["ready"]
    with _lock:
        ok = False
        try:
            from django.db import connection

            from transport.models import TicketPayment

            names = {f.name for f in TicketPayment._meta.get_fields()}
            if all(f in names for f in FIELDS):
                with connection.cursor() as cursor:
                    columns = {c.name for c in connection.introspection.get_table_description(cursor, TicketPayment._meta.db_table)}
                ok = all(f"{f}_id" in columns for f in FIELDS)
        except Exception:
            ok = False
        _state["ready"], _state["checked_at"] = ok, now
        return ok


def fare_kwargs(**links):
    """The wallet links for TicketPayment.objects.create(...), or {} until the fields exist."""
    return {k: v for k, v in links.items() if k in FIELDS} if ready() else {}


def warn_not_ready(where):
    """Log (at most once an hour) that the fields are missing and what to run."""
    from utils.logging import create_log

    try:
        from intergrations.jambopay import client as jambopay

        r = jambopay._redis()
        if r is not None and not r.set("wazipos:warn:fare-wallet-fields", 1, nx=True, ex=3600):
            return
    except Exception:
        pass
    create_log(
        "warning",
        f"{where}: TicketPayment has no collection_account / entity_collection_account yet, so fare payouts are "
        "paused (no fare can be paid twice). Deploy transport/models.py, then run: python manage.py makemigrations "
        "transport && python manage.py migrate transport, and restart gunicorn, Daphne and Celery.",
    )
