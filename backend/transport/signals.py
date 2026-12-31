# transport/signals.py — keeps a sacco's riders and members linked to deliveries and
# Community (transport/utils/people_links.py). Registered in TransportConfig.ready().
from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver

from transport.models import SaccoPersonnel, Vehicles


@receiver(pre_save, sender=SaccoPersonnel)
def _remember_type(sender, instance, **kwargs):
    instance._old_type = None
    if instance.pk:
        instance._old_type = SaccoPersonnel.objects.filter(pk=instance.pk).values_list("personnel_type", flat=True).first()


@receiver(post_save, sender=SaccoPersonnel)
def _link_person(sender, instance, **kwargs):
    from django.db import transaction

    from transport.utils.people_links import sync_personnel

    old = getattr(instance, "_old_type", None)
    transaction.on_commit(lambda: sync_personnel(instance, old_type=old if old != instance.personnel_type else None))
    # A new bodaboda rider gets their own wallet, however they were registered (utils/rider_wallets.py).
    new_rider = instance.personnel_type == "BODABODA" and (kwargs.get("created") or old != "BODABODA")
    if new_rider and instance.user_id and not kwargs.get("raw") and not getattr(instance.entity, "is_demo", False):
        from transport.utils.rider_wallets import start

        transaction.on_commit(lambda: start(instance.user), robust=True)


def _rider_wallet(sender, instance, **kwargs):
    """A boda rider's wallet just opened: it becomes their payout account."""
    if str(instance.status) != "ACTIVE" or not instance.account_number:
        return
    if instance.kind != "PERSONAL" or not instance.holder_id:
        return
    if not SaccoPersonnel.objects.filter(user_id=instance.holder_id, personnel_type="BODABODA", is_active="true").exists():
        return
    from django.db import transaction

    from transport.utils.people_links import wallet_as_payout

    transaction.on_commit(lambda: wallet_as_payout(instance.holder))


def _connect_wallets():
    from payments.models import JambopayAccounts

    post_save.connect(_rider_wallet, sender=JambopayAccounts, dispatch_uid="transport_rider_wallet_payout")


_connect_wallets()


@receiver(post_save, sender=Vehicles)
def _rider_plate(sender, instance, **kwargs):
    from django.db import transaction

    from transport.utils.people_links import sync_vehicle

    if instance.driver_id or instance.standby_driver_id:
        transaction.on_commit(lambda: sync_vehicle(instance))
