from django.apps import AppConfig


class TaxesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "taxes"
    verbose_name = "Tax (VAT, KRA PIN, invoices)"

    def ready(self):
        # Every new business gets its (empty) tax profile, so the VAT check on each sale finds it.
        from django.db.models.signals import post_save

        from authentication.models import Entities

        def _profile(sender, instance, created, **kwargs):
            if created:
                from taxes.models import EntityTaxProfile

                try:
                    EntityTaxProfile.objects.get_or_create(entity=instance)
                except Exception:  # noqa: BLE001 - never block creating a business
                    pass

        post_save.connect(_profile, sender=Entities, dispatch_uid="taxes_profile_on_entity_create", weak=False)
