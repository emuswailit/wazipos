from django.apps import AppConfig


class ProductsConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'products'

    def ready(self):
        # Live catalogue pushes on product / image changes (see products/signals.py).
        from . import signals  # noqa: F401

        # One price per SKU across its stock lines (products/skus.py).
        from .skus import connect_signals

        connect_signals()

        # The stock movement log for every stock line (products/movements.py).
        from .movements import connect_signals as connect_movements

        connect_movements()
