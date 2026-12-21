from django.apps import AppConfig


class SaccoConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'saccos'

    def ready(self):
        # SACCO websites (SaccoProfiles.signup_sites) may call sign-up from the browser.
        from corsheaders.signals import check_request_enabled

        from saccos.signup import allow_sacco_site_cors

        check_request_enabled.connect(allow_sacco_site_cors, dispatch_uid="saccos-signup-sites")
