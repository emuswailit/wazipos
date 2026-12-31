"""One registration number, one active entity.

A vehicle (e.g. a boda boda) may be registered in several entities over its life, but
only one entity may hold it active at a time. Adding a registration that is still
active elsewhere is refused and flagged; adding one the other entity has deactivated is
allowed and flagged as a move. Reactivating a registration that has since become active
in another entity is refused and flagged too."""

import re

from django.db.models import Value
from django.db.models.functions import Replace, Upper

from .. import models

Flag = models.VehicleRegistrationFlagStatus


def normalize_registration(registration):
    """'kmea 123a' / 'KMEA-123A' -> 'KMEA123A'."""
    return re.sub(r"[\s\-]", "", str(registration or "")).upper()


def _with_normalized_registration(queryset):
    return queryset.annotate(
        normalized_registration=Upper(
            Replace(Replace("registration", Value(" "), Value("")), Value("-"), Value(""))
        )
    )


def vehicles_with_registration(registration):
    """Every vehicle, in any entity, carrying this registration (spaces/dashes ignored)."""
    return _with_normalized_registration(models.Vehicles.objects.select_related("entity")).filter(
        normalized_registration=normalize_registration(registration)
    )


def _flag(registration, status, entity, holder, user, vehicle=None):
    return models.VehicleRegistrationFlags.objects.create(
        registration=normalize_registration(registration),
        status=status,
        entity=entity,
        holding_entity=holder.entity,
        holding_vehicle=holder,
        vehicle=vehicle,
        owner=user,
    )


def _shared(entity):
    """WaziPOS's default entity: many private owners keep their pickups and lorries there (haulage/)."""
    return str(getattr(entity, "entity_type", "") or "") == "Default"


def _where(vehicle):
    """Never the name of a private owner."""
    return "another owner" if _shared(vehicle.entity) else str(vehicle.entity)


def check_new_registration(registration, entity, user):
    """Before adding a vehicle to `entity`. Returns (errors, previous_holders).

    Errors when the entity already has this registration, or another entity holds it
    active (that attempt is flagged BLOCKED). previous_holders are the other entities'
    deactivated vehicles: pass them to record_moves() once the vehicle is created."""
    holders = list(vehicles_with_registration(registration).select_for_update(of=("self",)))
    reg = normalize_registration(registration)

    # REPLACED 2026-12-31 (pickups and lorries): in the shared default entity each owner counts alone
    # if any(v.entity_id == entity.id for v in holders):
    if _shared(entity):
        if any(v.entity_id == entity.id and v.owner_id == user.pk for v in holders):
            return [f"Vehicle {reg} is already one of your vehicles"], []
    elif any(v.entity_id == entity.id for v in holders):
        return [f"Vehicle {reg} is already registered in {entity}"], []

    active_elsewhere = [v for v in holders if v.is_active == "true"]
    if active_elsewhere:
        holder = active_elsewhere[0]
        _flag(registration, Flag.BLOCKED, entity, holder, user)
        return [
            f"Vehicle {reg} is active under {_where(holder)}. "
            + ("They must take it off the road before you can add it." if _shared(entity) or _shared(holder.entity)
               else f"It must be deactivated there before it can be added to {entity}.")
        ], []

    return [], holders


def record_moves(vehicle, previous_holders, user):
    """Flag the registration as MOVED from each entity that had deactivated it."""
    for holder in previous_holders:
        _flag(vehicle.registration, Flag.MOVED, vehicle.entity, holder, user, vehicle=vehicle)


def check_reactivation(vehicle, user):
    """Before setting an inactive vehicle active again. Returns errors (flagged when refused)."""
    holder = (
        vehicles_with_registration(vehicle.registration)
        .select_for_update(of=("self",))
        # REPLACED 2026-12-31 (pickups and lorries): the other owner may share the default entity
        # .exclude(entity_id=vehicle.entity_id)
        .exclude(pk=vehicle.pk)
        .filter(is_active="true")
        .first()
    )
    if not holder:
        return []
    _flag(vehicle.registration, Flag.REACTIVATION_BLOCKED, vehicle.entity, holder, user, vehicle=vehicle)
    return [f"Vehicle {vehicle.registration} is now active under {_where(holder)} and cannot be reactivated here"]


def flags_for_entity(entity):
    """Flags raised by this entity or against vehicles it holds."""
    from django.db.models import Q

    return models.VehicleRegistrationFlags.objects.filter(
        Q(entity=entity) | Q(holding_entity=entity)
    ).select_related("entity", "holding_entity", "holding_vehicle", "vehicle")
