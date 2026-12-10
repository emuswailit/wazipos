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

        # The demo sandbox: demo data never mixes with real businesses (core/demo.py).
        from core.demo import connect_signals as connect_demo_fence

        connect_demo_fence()

        # A vendor closed for the day takes no orders from buyers (core/shop_status.py).
        from core.shop_status import connect_signals as connect_shop_status

        connect_shop_status()
