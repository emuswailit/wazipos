# haulage/services/common.py: shared by the haulage services.

from transport.utils.freelance import PASSENGER_TYPES, is_passenger
from transport.utils.goods_vehicles import GOODS_TYPES

# What a person may register on their own. Other kinds are added here (their own fields: vehicles.save).
# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# OWNER_TYPES = tuple(GOODS_TYPES)
# Matatus, shuttles and buses: services/matatus.py. Never bodabodas: they are registered under a sacco.
OWNER_TYPES = (*GOODS_TYPES, *PASSENGER_TYPES)


class HaulError(Exception):
    def __init__(self, message, errors=None, code=""):
        super().__init__(message)
        self.message = message
        self.errors = list(errors or [message])
        self.code = code


def owner_of(user):
    from haulage.models import HaulOwner

    return HaulOwner.objects.select_related("business", "user").filter(user=user).first()


def approved_owner(user):
    """The person's registration when WaziPOS has approved it, else None."""
    owner = owner_of(user)
    return owner if owner and owner.status == "APPROVED" else None


def is_own_vehicle(user, vehicle):
    """Did this person register it themselves? In the shared default entity this is the only proof."""
    row = getattr(vehicle, "haul", None)
    return bool(row and row.owner.user_id == user.pk)


def business_of(user):
    """The business this person owns and is signed in to, or None. Staff of someone else's have none."""
    entity = getattr(user, "entity", None)
    if entity is None or entity.owner_id != user.pk or str(entity.entity_type or "") == "Default":
        return None
    return entity


# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# def home_of(owner):
#     """The entity the owner's vehicles are kept in: their business, else the default entity."""
#     from authentication.utils.platform_entity import platform_entity
#
#     entity = owner.business or platform_entity()
#     if entity is None:
#         raise HaulError("WaziPOS is not fully set up yet. Try again later.")
#     return entity
# END REPLACED

def home_of(owner, kind=""):
    """The entity the owner's vehicles are kept in: their business, else the default entity.
    A matatu is always in the default entity until a sacco takes it in: a shop has no fares."""
    from authentication.utils.platform_entity import platform_entity

    entity = (None if is_passenger(kind) else owner.business) or platform_entity()
    if entity is None:
        raise HaulError("WaziPOS is not fully set up yet. Try again later.")
    return entity


def full_name(user):
    return " ".join(x.strip() for x in (user.first_name, user.middle_name, user.last_name) if x and x.strip()) or user.phone or ""
