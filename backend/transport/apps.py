from django.apps import AppConfig


class TransportConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'transport'

    def ready(self):
        # Riders -> deliveries, members -> Community (transport/utils/people_links.py).
        from transport import signals  # noqa: F401
