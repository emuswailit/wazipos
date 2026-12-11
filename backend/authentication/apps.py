from django.apps import AppConfig




class AuthenticationConfig(AppConfig):

    name = "authentication"

    def ready(self):
        # One device at a time: a new password signs the other devices out.
        from authentication.utils import sessions

        sessions.connect_signals()

    # def ready(self):
        # from . import tasks
        # tasks.start()
