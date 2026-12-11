# broadcasts/signals.py — favourites and follows stay in step.
# Favouriting a business anywhere (old Favourite buttons: FavoriteEntity / RemoveFavoriteEntity)
# follows it with app notifications only; removing a favourite stops messages. The Follow
# action (broadcasts/services.follow) records the channels the person chose.

from django.db.models.signals import m2m_changed


def _favourites_changed(sender, instance, action, reverse, pk_set, **kwargs):
    if reverse or action not in ("post_add", "post_remove") or not pk_set:
        return
    try:
        from broadcasts.services import sync_from_favourites

        sync_from_favourites(instance, pk_set, added=action == "post_add")
    except Exception as e:
        from utils.logging import create_log

        create_log("error", f"Favourites → follows sync failed for {getattr(instance, 'pk', None)}: {e}")


def connect():
    from authentication.models import Users

    m2m_changed.connect(_favourites_changed, sender=Users.favorite_entities.through, dispatch_uid="broadcasts-favourites")
