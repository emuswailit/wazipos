# rides/services/access.py: who may use what.

from core.access import is_platform_admin
from rides.models import RideSettings


def hailing_open(user):
    """
    The switch on the admin page. While it is off, WaziPOS admins can hail to try it, and an
    approved rider can go online for them, but nobody else can hail.
    """
    if RideSettings.load().enabled or is_platform_admin(user):
        return True
    from rides.models import Rider

    return Rider.objects.filter(user=user, status=Rider.Status.APPROVED).exists()


def can_hail(user):
    return RideSettings.load().enabled or is_platform_admin(user)
