from django.apps import AppConfig


class SaccoConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'saccos'

    def ready(self):
        # SACCO websites (SaccoProfiles.signup_sites) may call sign-up from the browser.
        from corsheaders.signals import check_request_enabled

        from saccos.signup import allow_sacco_site_cors
        from saccos.whitelabel import allow_site_cors

        check_request_enabled.connect(allow_sacco_site_cors, dispatch_uid="saccos-signup-sites")
        # White-label SACCO sites may call the rest of what they need (sign-in, saccos, wallet).
        check_request_enabled.connect(allow_site_cors, dispatch_uid="saccos-whitelabel-sites")
