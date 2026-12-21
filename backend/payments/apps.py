import sys

from django.apps import AppConfig


class PaymentsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "payments"

    def ready(self):
        # Buyer payments into the till are held in escrow per payee (payments/utils/escrow.py).
        from payments.utils.escrow import connect_signals

        connect_signals()
        # Pay-in routes, escrow entries... get their JambopayAccounts link (payments/utils/jambopay_registry.py).
        from payments.utils.jambopay_registry import connect_signals as connect_registry

        connect_registry()
        # Every process that can pay out (gunicorn, Daphne, Celery) checks at start that the
        # system till's PIN is in backend/.env; if not, the super admin is alerted (hourly at most).
        # Skipped for management commands that don't serve or pay (migrate, shell, tests...).
        argv = " ".join(sys.argv).lower()
        if any(cmd in argv for cmd in ("makemigrations", "migrate", "collectstatic", "shell", "test", "check")):
            return
        try:
            from payments.utils.payout_core import ensure_till_pin_set

            ensure_till_pin_set("server start-up")
        except Exception:
            pass  # never stop the server from starting over an alert
