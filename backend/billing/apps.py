from django.apps import AppConfig


class BillingConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "billing"
    verbose_name = "WaziPOS Tokens (pay-per-use billing)"

    def ready(self):
        # Meter tokens from successful order payments (billing/signals.py).
        from billing import signals

        signals.connect()
        # Out of tokens: staff devices told live when tokens arrive (billing/outage.py).
        from billing import outage

        outage.connect_signals()
