from django.apps import AppConfig




class AuthenticationConfig(AppConfig):

    name = "authentication"

    def ready(self):
        # Encrypted personal details: lookups, saves and serializers everywhere (authentication/pii.py).
        from authentication import pii

        pii.install()

        # One device at a time: a new password signs the other devices out.
        from authentication.utils import sessions

        sessions.connect_signals()

    # def ready(self):
        # from . import tasks
        # tasks.start()
