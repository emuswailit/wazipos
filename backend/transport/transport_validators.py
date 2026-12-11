import contextvars
from contextlib import contextmanager

from .models import Tickets
from rest_framework import exceptions
from . import models
from authentication.utils.utils import use_reference_number

# While an operator or crew request runs (transport/access.py), every id it names must be
# one of that business's own: routes, fares, trips, vehicles, crew, accounts, transfers,
# journeys. Outside such a request (passenger fares, USSD, tasks) nothing is narrowed.
_ENTITY_SCOPE = contextvars.ContextVar("transport_entity_scope", default=None)


@contextmanager
def scoped_to(entity_id):
    token = _ENTITY_SCOPE.set(str(entity_id) if entity_id else None)
    try:
        yield
    finally:
        _ENTITY_SCOPE.reset(token)


def _scoped(qs):
    entity_id = _ENTITY_SCOPE.get()
    return qs.filter(entity_id=entity_id) if entity_id else qs


def _one(model, label, **lookup):
    row = _scoped(model.objects.filter(**lookup)).first()
    if row is None:
        raise exceptions.ValidationError(f"{label} with supplied ID does not exist")
    return row


def check_ticket_with_reference(reference_number):
    ticket =None
    if Tickets.objects.filter(reference_number=reference_number).exists():
        ticket=Tickets.objects.filter(reference_number=reference_number).first()
        return ticket
    else:
        return None
def validate_reference_number(reference_number):
    if Tickets.objects.filter(reference_number=reference_number).exists():
        use_reference_number(reference_number)
        raise exceptions.ValidationError("Reference number already used")
    else:
        return reference_number


def validate_route(route_id):
    return _one(models.OperationRoutes, "Route", id=route_id)


def validate_destination(destination_id):
    return _one(models.Destinations, "Destination", id=destination_id)

def validate_trip(trip_id):
    return _one(models.Trip, "Trip", id=trip_id)


def validate_charge(charge_id,user):
    if models.Charges.objects.filter(id=charge_id,entity=user.entity).exists():
        return models.Charges.objects.filter(id=charge_id,entity=user.entity).first()
    else:
        raise exceptions.ValidationError("Charge with supplied ID does not exist")
    
def validate_vehicle(vehicle_id):
    return _one(models.Vehicles, "Vehicle", id=vehicle_id)
    
def validate_sacco_vehicle(vehicle_id, user):
    if models.Vehicles.objects.filter(registration=vehicle_id.upper(), entity=user.entity,is_active="true").exists():
        return models.Vehicles.objects.filter(registration=vehicle_id, entity=user.entity,is_active="true").first()
    else:
        raise exceptions.ValidationError("Vehicle with supplied ID does not exist")

def validate_sacco_subscription(subscription_id,user):
    if models.SaccoSubscription.objects.filter(id=subscription_id,entity=user.entity).exists():
        return models.SaccoSubscription.objects.filter(id=subscription_id,entity=user.entity).first()
    else:
        raise exceptions.ValidationError("Subscription with supplied ID does not exist")

def validate_sacco_personnel(sacco_personnel_id):
    return _one(models.SaccoPersonnel, "Sacco personnel", id=sacco_personnel_id)
    
def validate_sacco_settlement_account(id):
    return _one(models.SaccoSettlementAccount, "Sacco settlement account", id=id)
    
def validate_transfer_point(id):
    return _one(models.TransferPoints, "Transfer point", id=id)
    
def validate_transfer(id):
    return _one(models.Transfers, "Transfer", id=id)
    
def validate_journey(id):
    return _one(models.Journies, "Journey", id=id)