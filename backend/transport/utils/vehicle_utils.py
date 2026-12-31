from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
from email import errors
from datetime import datetime, timedelta
from authentication.validators.authentication_models_validators import validate_user
from authentication.utils.utils import generate_reference_number
from core.date_utils import get_today_date
from intergrations.jambopay.jambopay_settlement_transfer import jambopay_settlement_wallet_transfer
from intergrations.jambopay.jambopay_check_wallet_balance import check_wallet_balance
from employees.validators.employees_models_validators import validate_employee, validate_entity_employee
from intergrations.jambopay.jambopay_create_whitelabel_account import create_white_label_account
from .. import models
from django.db import IntegrityError, transaction
from ..transport_validators import validate_destination, validate_route, validate_vehicle, validate_sacco_subscription,validate_sacco_personnel
from rest_framework import exceptions
import json
from decouple import config
from payments.models import JambopayAccounts
from django.db.models import Q
from transport.transport_validators import validate_sacco_settlement_account
from payments.validators.payments_models_validators import validate_payout_account
from authentication.models import Agents
from . import goods_vehicles, logbooks, vehicle_registry


def validate_entity_sacco_personnel(sacco_personnel_id, user, errors):
    """The personnel must belong to the user's entity and be active. Appends to errors."""
    personnel = validate_sacco_personnel(sacco_personnel_id)
    if personnel.entity_id != user.entity_id:
        errors.append(f"{personnel} is not personnel of {user.entity}")
        return None
    if personnel.is_active != "true":
        errors.append(f"{personnel} is not active")
        return None
    return personnel

# Bodabodas and tuktuks always work within a town: they must have a vehicle wallet.
ALWAYS_INTRACITY = {"Bodaboda", "Tuktuk"}
# Buses and shuttles default to intercity (their operator's collection wallet).
DEFAULT_INTERCITY = {"Bus", "Shuttle"}


def _haul_facts(vehicle):
    """What WaziPOS checked before a vehicle could be hired."""
    return (vehicle.vehicle_make, vehicle.vehicle_model, vehicle.tonnage, vehicle.logbook_name, vehicle.logbook.name)


def _haul_check(vehicle, changed=False):
    """A pickup or lorry of someone who hires it out: WaziPOS checks it, and again when it changes."""
    if goods_vehicles.is_goods(vehicle):
        from haulage.services.vehicles import needs_check

        needs_check(vehicle, changed=changed)


def default_service_scope(vehicle_type, entity, requested=None):
    """Service scope from the vehicle type, the operator and what was asked for."""
    if vehicle_type in ALWAYS_INTRACITY:
        return models.ServiceScope.INTRACITY
    if requested:
        return str(requested).upper()
    if vehicle_type in DEFAULT_INTERCITY or getattr(entity, "entity_type", "") == "TransportCompany":
        return models.ServiceScope.INTERCITY
    return models.ServiceScope.INTRACITY


@transaction.atomic
def create_vehicle(data, user, logbook=None):
    errors =[]
    title=""
    route_id=""
    seats=0 
    administrator = None
    driver = None
    conductor = None
    collector =None
    registration =""
    crewsArr=[]
    sacco_subscriptions_arr=[]
    payout_accounts_arr=[]
    psp=None
    validated_routes = []

    route =None
    if not "vehicle_details" in data:
        errors.append("Vehicle details are required")
        return errors,None

    if not "registration" in data["vehicle_details"] or data["vehicle_details"]["registration"]=="":
         errors.append("Registration number is required")
    else:
        registration =  data["vehicle_details"]["registration"]
    
    
    # Bodabodas and tuktuks have no fixed routes and are usually collected by their rider.
    vtype_requested = str(data["vehicle_details"].get("vehicle_type") or "").strip()
    is_town_vehicle = vtype_requested in ALWAYS_INTRACITY

    # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    # if not data["vehicle_details"].get("routes"):
    #     if not is_town_vehicle:
    #         errors.append("Atleast 2 routes are required (from and to)")
    # else:
    # END REPLACED
    # Saved routes are optional: the conductor sets each trip's origin, destination and fare.
    if data["vehicle_details"].get("routes"):
        route_ids = data["vehicle_details"]["routes"]
        if len(route_ids)>0:
            for route_id in route_ids:
                route = validate_route(route_id)
                validated_routes.append(route)

    if not "administrator" in data["vehicle_details"] or data["vehicle_details"]["administrator"]=="":
         errors.append("Administrator  ID is required")
    else:
        administrator_id =  data["vehicle_details"]["administrator"]
        administrator = validate_entity_sacco_personnel(administrator_id, user, errors)

    if not "driver" in data["vehicle_details"] or data["vehicle_details"]["driver"]=="":
        #  errors.append("Administrator  ID is required")
        pass
    else:
        driver_id =  data["vehicle_details"]["driver"]
        driver = validate_entity_sacco_personnel(driver_id, user, errors)
        if driver and models.Vehicles.objects.filter(driver=driver).exists():
            errors.append(f"{driver} is already attached to vehicle {models.Vehicles.objects.filter(driver=driver).first()}")

    if not "collector" in data["vehicle_details"] or data["vehicle_details"]["collector"]=="":
        if driver and driver.user and is_town_vehicle:
            collector = driver.user
        elif not is_town_vehicle and not goods_vehicles.is_goods_type(vtype_requested):
            errors.append("Fare collector  ID is required")
    else:
        collector_id =  data["vehicle_details"]["collector"]
        collector = validate_user(collector_id)
        if not collector.entity ==user.entity:
            errors.append(f"Selected user is not a member of {user.entity}")

    if not "conductor" in data["vehicle_details"] or data["vehicle_details"]["conductor"]=="":
        #  errors.append("Administrator  ID is required")
        pass
    else:
        conductor_id =  data["vehicle_details"]["conductor"]
        conductor = validate_sacco_personnel(conductor_id)

    if "seats" in  data["vehicle_details"]:
        seats=int(data["vehicle_details"]["seats"])

    if "title" in  data["vehicle_details"]:
        title=data["vehicle_details"]["title"]

    if "crew_members" in data["vehicle_details"]:
        crew_ids = data["vehicle_details"]["crew_members"]
        for id in crew_ids:
            crew = validate_sacco_personnel(id)
                
            crewsArr.append(crew)

    if "sacco_subscriptions" in data["vehicle_details"]:
        subscription_ids = data["vehicle_details"]["sacco_subscriptions"]
        for id in subscription_ids:
            subscription = validate_sacco_subscription(id, user)
                
            sacco_subscriptions_arr.append(subscription)

    # No separate payout accounts: the vehicle's collection account also pays out.

    # The owner's name as in the logbook (it may be a bank's), and the logbook itself.
    errors += logbooks.check(data["vehicle_details"].get("logbook_name"), logbook)
    # Make and model of any vehicle; pickups and lorries also need the tonnes they carry.
    type_asked = str(data["vehicle_details"].get("vehicle_type") or "").strip()
    make_errors, make_fields = goods_vehicles.read(data["vehicle_details"], type_asked)
    errors += make_errors
    if goods_vehicles.is_goods_type(type_asked):
        seats, validated_routes, conductor = 0, [], None  # no passengers

    if len(errors)>0:
        return errors, None
    # One registration, one active entity (refusals are flagged, so return rather than raise).
    errors, previous_holders = vehicle_registry.check_new_registration(registration, user.entity, user)
    if errors:
        return errors, None
    else:
        try:
            vehicle = models.Vehicles.objects.create(
                **make_fields,
                seats=seats, 
                title=title, 
                registration=registration, 
                administrator=administrator, 
                entity=user.entity,
                driver=driver,
                conductor=conductor,
                collector=collector,
                owner=user,
                )
            
            if vehicle:
                logbooks.save(vehicle, data["vehicle_details"].get("logbook_name"), logbook)
                vehicle_registry.record_moves(vehicle, previous_holders, user)
                if len(validated_routes)>0:
                    for route in validated_routes:
                        vehicle.routes.add(route)

                if len(crewsArr)>0:
                    for crew in crewsArr:
                        vehicle.crew_members.add(crew)

                if len(sacco_subscriptions_arr)>0:
                    for subscription in sacco_subscriptions_arr:
                        vehicle.sacco_subscriptions.add(subscription)

                # Service scope + the Vehicle Collection Account (required for intracity,
                # optional for intercity: vehicle_details.collection_account = true).
                from transport.utils.collection_accounts import needs_collection_account, schedule_collection_account, wants

                vtype = str(data["vehicle_details"].get("vehicle_type") or "").strip()
                if vtype and vtype not in models.VehicleType.values:
                    raise exceptions.ValidationError(f"Vehicle type must be one of {', '.join(models.VehicleType.values)}")
                scope = default_service_scope(vtype, vehicle.entity, data["vehicle_details"].get("service_scope"))
                if scope not in models.ServiceScope.values:
                    raise exceptions.ValidationError("Service scope must be INTRACITY or INTERCITY")
                vehicle.vehicle_type = vtype or vehicle.vehicle_type
                vehicle.service_scope = scope
                vehicle.save(update_fields=["vehicle_type", "service_scope"])
                from transport.utils.collection_accounts import rider_paid

                if needs_collection_account(vehicle, wants(data["vehicle_details"])):
                    schedule_collection_account(vehicle)
                elif not rider_paid(vehicle) and not goods_vehicles.is_goods(vehicle):
                    # Intercity without its own wallet: fares go to the sacco's collection wallet.
                    from transport.utils.collection_accounts import schedule_entity_collection_account

                    schedule_entity_collection_account(vehicle.entity)
                _haul_check(vehicle)
                return [], vehicle
            else:
                errors.append("Vehicle not created")
                return errors, None


        except IntegrityError as e:
            raise exceptions.ValidationError(f"{str(e)}")

       
@transaction.atomic
def create_vehicle_by_agent(data, user, logbook=None):
    errors =[]
    title=""
    route_id=""
    seats=0 
    administrator = None
    driver = None
    conductor = None
    registration =""
    crewsArr=[]
    sacco_subscriptions_arr=[]
    payout_accounts_arr=[]
    psp=None
    validated_routes = []
    agent = None

    route =None
    if not "vehicle_details" in data:
        errors.append("Vehicle details are required")
        return errors,None

    if not "registration" in data["vehicle_details"] or data["vehicle_details"]["registration"]=="":
         errors.append("Registration number is required")
    else:
        registration =  data["vehicle_details"]["registration"]
    
    
    # REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    # if not "routes" in data["vehicle_details"] or data["vehicle_details"]["routes"]=="":
    #      errors.append("Atleast 2 routes are required (from and to)")
    # else:
    if data["vehicle_details"].get("routes"):  # optional, as in create_vehicle
        route_ids = data["vehicle_details"]["routes"]
        if len(route_ids)>0:
            for route_id in route_ids:
                route = validate_route(route_id)
                validated_routes.append(route)

    if not "administrator_id" in data["vehicle_details"] or data["vehicle_details"]["administrator_id"]=="":
         errors.append("Administrator  ID is required")
    else:
        administrator_id =  data["vehicle_details"]["administrator_id"]
        administrator = validate_sacco_personnel(administrator_id)

    if not "driver_id" in data["vehicle_details"] or data["vehicle_details"]["driver_id"]=="":
        #  errors.append("Administrator  ID is required")
        pass
    else:
        driver_id =  data["vehicle_details"]["driver_id"]
        driver = validate_sacco_personnel(driver_id)

    if not "conductor_id" in data["vehicle_details"] or data["vehicle_details"]["conductor_id"]=="":
        #  errors.append("Administrator  ID is required")
        pass
    else:
        conductor_id =  data["vehicle_details"]["conductor_id"]
        conductor = validate_sacco_personnel(conductor_id)
    if not "agent_id" in data["vehicle_details"] or data["vehicle_details"]["agent_id"]=="":
        errors.append("Administrator  ID is required")
        return errors, None
    else:
        agent_id =  data["vehicle_details"]["agent_id"]
        if Agents.objects.filter(id=agent_id).exists():
            agent = Agents.objects.filter(id=agent_id).first()

    if "seats" in  data["vehicle_details"]:
        seats=int(data["vehicle_details"]["seats"])

    if "title" in  data["vehicle_details"]:
        title=data["vehicle_details"]["title"]

    if "crew_members" in data["vehicle_details"]:
        crew_ids = data["vehicle_details"]["crew_members"]
        for id in crew_ids:
            crew = validate_sacco_personnel(id)
                
            crewsArr.append(crew)

    if "sacco_subscriptions" in data["vehicle_details"]:
        subscription_ids = data["vehicle_details"]["sacco_subscriptions"]
        for id in subscription_ids:
            subscription = validate_sacco_subscription(id, user)
                
            sacco_subscriptions_arr.append(subscription)

    # No separate payout accounts: the vehicle's collection account also pays out.

    # The owner's name as in the logbook (it may be a bank's), and the logbook itself.
    errors += logbooks.check(data["vehicle_details"].get("logbook_name"), logbook)
    # Make and model of any vehicle; pickups and lorries also need the tonnes they carry.
    type_asked = str(data["vehicle_details"].get("vehicle_type") or "").strip()
    make_errors, make_fields = goods_vehicles.read(data["vehicle_details"], type_asked)
    errors += make_errors
    if goods_vehicles.is_goods_type(type_asked):
        seats, validated_routes, conductor = 0, [], None  # no passengers

    if len(errors)>0:
        return errors, None
    # One registration, one active entity (refusals are flagged, so return rather than raise).
    errors, previous_holders = vehicle_registry.check_new_registration(registration, user.entity, user)
    if errors:
        return errors, None
    else:
        try:
            vehicle = models.Vehicles.objects.create(
                **make_fields,
                seats=seats, 
                title=title, 
                registration=registration, 
                administrator=administrator, 
                entity=user.entity,
                driver=driver,
                conductor=conductor,
                owner=user,
                agent=agent
                )
            
            if vehicle:
                logbooks.save(vehicle, data["vehicle_details"].get("logbook_name"), logbook)
                vehicle_registry.record_moves(vehicle, previous_holders, user)
                if len(validated_routes)>0:
                    for route in validated_routes:
                        vehicle.routes.add(route)

                if len(crewsArr)>0:
                    for crew in crewsArr:
                        vehicle.crew_members.add(crew)

                if len(sacco_subscriptions_arr)>0:
                    for subscription in sacco_subscriptions_arr:
                        vehicle.sacco_subscriptions.add(subscription)

                # Service scope + the Vehicle Collection Account (required for intracity,
                # optional for intercity: vehicle_details.collection_account = true).
                from transport.utils.collection_accounts import needs_collection_account, schedule_collection_account, wants

                vtype = str(data["vehicle_details"].get("vehicle_type") or "").strip()
                if vtype and vtype not in models.VehicleType.values:
                    raise exceptions.ValidationError(f"Vehicle type must be one of {', '.join(models.VehicleType.values)}")
                scope = default_service_scope(vtype, vehicle.entity, data["vehicle_details"].get("service_scope"))
                if scope not in models.ServiceScope.values:
                    raise exceptions.ValidationError("Service scope must be INTRACITY or INTERCITY")
                vehicle.vehicle_type = vtype or vehicle.vehicle_type
                vehicle.service_scope = scope
                vehicle.save(update_fields=["vehicle_type", "service_scope"])
                from transport.utils.collection_accounts import rider_paid

                if needs_collection_account(vehicle, wants(data["vehicle_details"])):
                    schedule_collection_account(vehicle)
                elif not rider_paid(vehicle) and not goods_vehicles.is_goods(vehicle):
                    # Intercity without its own wallet: fares go to the sacco's collection wallet.
                    from transport.utils.collection_accounts import schedule_entity_collection_account

                    schedule_entity_collection_account(vehicle.entity)
                _haul_check(vehicle)
                return [], vehicle
            else:
                errors.append("Vehicle not created")
                return errors, None


        except IntegrityError as e:
            raise exceptions.ValidationError(f"{str(e)}")

       
@transaction.atomic
@transaction.atomic
def update_vehicle(data, user, logbook=None):
    errors =[]
    title=""
    is_active=""
    administrator=""
    conductor_id = None
    driver_id = None
    administrator_id = None
    route =None
    description =""
    crewsArr=[]
    routesArr =[]
    sacco_subscriptions_arr = []
    payout_accounts_arr = []
    if not "vehicle_details" in data:
        errors.append("Vehicle details are required")
        return errors,None
    
    if not "id" in data["vehicle_details"] or data["vehicle_details"]["id"]=="":
         errors.append("Vehicle ID are required")
         return errors, None
    else:
   
        vehicle = validate_vehicle( data["vehicle_details"]["id"])
        if vehicle.entity_id != user.entity_id:
            return [f"Vehicle {vehicle} does not belong to {user.entity}"], None
        # Cannot reactivate a registration another entity has taken over since (checked
        # before any change is saved; the refusal is flagged).
        if str(data["vehicle_details"].get("is_active", "")).lower() == "true" and vehicle.is_active != "true":
            reactivation_errors = vehicle_registry.check_reactivation(vehicle, user)
            if reactivation_errors:
                return reactivation_errors, None
        # The logbook name or file can be added or replaced alone; leaving both out changes nothing.
        logbook_errors = logbooks.check(data["vehicle_details"].get("logbook_name"), logbook, required=False)
        if logbook_errors:
            return logbook_errors, None
        make_errors, make_fields = goods_vehicles.read(data["vehicle_details"], vehicle.vehicle_type, required=False)
        if make_errors:
            return make_errors, None
        before = _haul_facts(vehicle)
        logbooks.save(vehicle, data["vehicle_details"].get("logbook_name"), logbook)
        if make_fields:
            for field, value in make_fields.items():
                setattr(vehicle, field, value)
            vehicle.save(update_fields=[*make_fields, "updated"])
        _haul_check(vehicle, changed=logbook is not None or before != _haul_facts(vehicle))

    if "seats" in  data["vehicle_details"] :
        seats=int(data["vehicle_details"]["seats"])
        vehicle.seats=seats
        vehicle.save()


    if "administrator" in  data["vehicle_details"] and not data["vehicle_details"]["administrator"]=="":
        administrator_id = data["vehicle_details"]["administrator"]
        if administrator_id:
            administrator=validate_entity_sacco_personnel(administrator_id, user, errors)
            if administrator:
                vehicle.administrator=administrator
                vehicle.save()

    if "driver" in  data["vehicle_details"]  and not data["vehicle_details"]["driver"]=="":
        driven_vehicles=None
        driver_id = data["vehicle_details"]["driver"]
        if driver_id:
            driver=validate_entity_sacco_personnel(driver_id, user, errors)
            if not driver:
                pass
            elif models.Vehicles.objects.filter(driver=driver).exists():
                # Revoke all other conducting roles
                driven_vehicles = models.Vehicles.objects.filter(driver=driver).all()
                for veh in driven_vehicles:
                    veh.driver= None
                    veh.save()
            if driver:
                vehicle.driver=driver
                vehicle.save()

    if "conductor" in  data["vehicle_details"]  and not data["vehicle_details"]["conductor"]=="":
        conducted_vehicles=None
        conductor_id = data["vehicle_details"]["conductor"]
        if conductor_id:
            conductor=validate_entity_sacco_personnel(conductor_id, user, errors)
            if not conductor:
                pass
            elif models.Vehicles.objects.filter(conductor=conductor).exists():
                # Revoke all other conducting roles
                conducted_vehicles = models.Vehicles.objects.filter(conductor=conductor).all()
                for veh in conducted_vehicles:
                    veh.conductor= None
                    veh.save()
            if conductor:
                vehicle.conductor=conductor
                vehicle.save()


    if "collector" in  data["vehicle_details"]  and not data["vehicle_details"]["collector"]=="":
        collector_id = data["vehicle_details"]["collector"]
        if collector_id:
            collector=validate_user(collector_id)
            if JambopayAccounts.objects.filter(kind="PERSONAL", holder=collector).exists():
                account =JambopayAccounts.objects.filter(kind="PERSONAL", holder=collector).first()
            else:
                 errors.append(f"User has no existing wallet account")
                 
            if not vehicle.entity == collector.entity:
                errors.append(f"User is not set as a member of {vehicle.entity}")
            else:
                vehicle.collector=collector
                vehicle.save()
                           

    if "title" in  data["vehicle_details"]  and not data["vehicle_details"]["title"]=="":
        title=data["vehicle_details"]["title"]
        vehicle.title=title
        vehicle.save()

    if "is_active" in  data["vehicle_details"]:
        is_active=str(data["vehicle_details"]["is_active"]).lower()
        vehicle.is_active=is_active
        vehicle.save()

    # if "crew_members" in data["vehicle_details"]:
    #     vehicle.crew_members.clear()
    #     crew_ids = data["vehicle_details"]["crew_members"]
    #     for id in crew_ids:
    #         crew = validate_sacco_personnel(id)      
    #         crewsArr.append(crew)

    if "routes" in data["vehicle_details"]:
        vehicle.routes.clear()
        route_ids = data["vehicle_details"]["routes"]
        for id in route_ids:
            route = validate_route(id)      
            routesArr.append(route)

    if "sacco_subscriptions" in data["vehicle_details"]:
        vehicle.sacco_subscriptions.clear()
        sacco_subscription_ids = data["vehicle_details"]["sacco_subscriptions"]
        for id in sacco_subscription_ids:
            sacco_subscription = validate_sacco_subscription(id,user)      
            sacco_subscriptions_arr.append(sacco_subscription)

    # No separate payout accounts: the vehicle's collection account also pays out.
    
    # Update crew
    if len(crewsArr)>0:
        vehicle.crew_members.clear()         
        for item in crewsArr:
            vehicle.crew_members.add(item)

    # Update routes
    if len(routesArr)>0:
        vehicle.routes.clear()        
        for route in routesArr:
            vehicle.routes.add(route)

    # Update subscriptions
    if len(sacco_subscriptions_arr)>0: 
        vehicle.sacco_subscriptions.clear()        
        for subscription in sacco_subscriptions_arr:
            vehicle.sacco_subscriptions.add(subscription)
   

    # Service scope: intracity vehicles must have a Vehicle Collection Account; intercity
    # vehicles get one when asked for (vehicle_details.collection_account = true).
    if "service_scope" in data["vehicle_details"]:
        scope = str(data["vehicle_details"]["service_scope"] or "").upper()
        if scope not in models.ServiceScope.values:
            errors.append("Service scope must be INTRACITY or INTERCITY")
        elif scope != vehicle.service_scope:
            vehicle.service_scope = scope
            vehicle.save(update_fields=["service_scope"])
    if not errors:
        from transport.utils.collection_accounts import collection_account_of, needs_collection_account, rider_paid, schedule_collection_account, wants

        if needs_collection_account(vehicle, wants(data["vehicle_details"])):
            if not collection_account_of(vehicle):
                schedule_collection_account(vehicle)
        elif not collection_account_of(vehicle) and not rider_paid(vehicle) and not goods_vehicles.is_goods(vehicle):
            # Intercity without its own wallet: fares go to the sacco's collection wallet.
            from transport.utils.collection_accounts import schedule_entity_collection_account

            schedule_entity_collection_account(vehicle.entity)

    if len(errors)>0:
        return errors, None
    else:
        return [], vehicle
    


# Personnel slots on a vehicle and the personnel types that may fill them.
PERSONNEL_SLOTS = {
    "driver": {"DRIVER", "BODABODA"},
    "standby_driver": {"DRIVER", "BODABODA"},
    "conductor": {"CONDUCTOR"},
    "standby_conductor": {"CONDUCTOR"},
}


def _attachment_details(data):
    details = data.get("attachment_details") or {}
    role = str(details.get("role") or "driver").lower()
    if role not in PERSONNEL_SLOTS:
        raise exceptions.ValidationError(f"Role must be one of {', '.join(PERSONNEL_SLOTS)}")
    if not details.get("vehicle"):
        raise exceptions.ValidationError("Vehicle ID is required")
    return details, role


@transaction.atomic
def attach_vehicle_personnel(data, user):
    """Attach a sacco personnel (e.g. a boda boda rider) to a vehicle of the same entity.

    attachment_details: {vehicle, sacco_personnel, role: driver|standby_driver|conductor|standby_conductor}
    A personnel already in that role on another vehicle must be detached there first."""
    details, role = _attachment_details(data)
    errors = []
    vehicle = validate_vehicle(details["vehicle"])
    if vehicle.entity_id != user.entity_id:
        return [f"Vehicle {vehicle} does not belong to {user.entity}"], None
    if vehicle.is_active != "true":
        return [f"Vehicle {vehicle} is not active"], None
    if not details.get("sacco_personnel"):
        return ["Sacco personnel ID is required"], None
    personnel = validate_entity_sacco_personnel(details["sacco_personnel"], user, errors)
    if errors:
        return errors, None
    if personnel.personnel_type not in PERSONNEL_SLOTS[role]:
        return [f"{personnel} is a {personnel.personnel_type or 'personnel with no type'} and cannot be the {role.replace('_', ' ')}"], None

    elsewhere = models.Vehicles.objects.filter(**{role: personnel}).exclude(id=vehicle.id).first()
    if elsewhere:
        return [f"{personnel} is already the {role.replace('_', ' ')} of {elsewhere}. Detach them there first."], None

    setattr(vehicle, role, personnel)
    vehicle.save(update_fields=[role, "updated"])
    vehicle.crew_members.add(personnel)
    # Bodabodas/tuktuks: the rider collects the fares unless someone else was set.
    if role == "driver" and vehicle.vehicle_type in ALWAYS_INTRACITY and not vehicle.collector_id and personnel.user_id:
        vehicle.collector = personnel.user
        vehicle.save(update_fields=["collector", "updated"])
    return [], vehicle


@transaction.atomic
def detach_vehicle_personnel(data, user):
    """attachment_details: {vehicle, role}. Clears that role on the vehicle."""
    details, role = _attachment_details(data)
    vehicle = validate_vehicle(details["vehicle"])
    if vehicle.entity_id != user.entity_id:
        return [f"Vehicle {vehicle} does not belong to {user.entity}"], None
    personnel = getattr(vehicle, role)
    if not personnel:
        return [f"Vehicle {vehicle} has no {role.replace('_', ' ')}"], None
    setattr(vehicle, role, None)
    fields = [role, "updated"]
    if role == "driver" and personnel.user_id and vehicle.collector_id == personnel.user_id:
        vehicle.collector = None
        fields.append("collector")
    vehicle.save(update_fields=fields)
    vehicle.crew_members.remove(personnel)
    return [], vehicle


def get_vehicle_registration_flags(user):
    return vehicle_registry.flags_for_entity(user.entity)


def get_entity_vehicles(user):
    vehicles = []
    if models.Vehicles.objects.filter(entity=user.entity).exists():
        vehicles = models.Vehicles.objects.filter(entity=user.entity).all()
        return vehicles
    else:
        return None

def get_user_vehicles(user):
    vehicles = []
    if models.Vehicles.objects.filter(owner=user, entity=user.entity).exists():
        vehicles = models.Vehicles.objects.filter(owner=user,entity=user.entity).all()
        return vehicles
    else:
        return None
    

def search_vehicle_by_registration(data):
    errors =[]
    registration =""
    if not "registration" in data or data["registration"]=="":
        errors.append("Vehicle registration number is required")
        return errors, None
    else:
        registration = data["registration"]
   
    if models.Vehicles.objects.filter(
            Q(registration__iexact=registration.upper())
        ).exists():
        vehicle = models.Vehicles.objects.filter(
            Q(registration__iexact=registration.upper())
        ).first()
        return [], vehicle
    else:
        return ["No vehicle with supplied registration number in the system"], None
    
def get_trip_details(data):
    errors =[]
    trip =""
    if not "trip" in data or data["trip"]=="":
        errors.append("Trip ID is required")
        return errors, None
    else:
        trip = data["trip"]
   
    if models.Trip.objects.filter(
           id=trip
        ).exists():
        trip = models.Trip.objects.filter(
           id=trip
        ).first()
        return [], trip
    else:
        return ["No trip with supplied ID in the system"], None

def filter_all_vehicle_by_registration(data):
    vehicles =[]
    registration =""
    if not "registration" in data or data["registration"]=="":
        return []
    else:
        registration = data["registration"]
   
    if models.Vehicles.objects.filter(
            Q(registration__icontains=registration.upper())
        ).exists():
        vehicles = models.Vehicles.objects.filter(
            Q(registration__icontains=registration.upper())
        ).all()
    return vehicles
  
    
def filter_entity_vehicle_by_registration(data,user):
    vehicles =[]
    registration =""
    if not "registration" in data or data["registration"]=="":
        return []
    else:
        registration = data["registration"]
   
    if models.Vehicles.objects.filter(entity=user.entity).filter(
            Q(registration__icontains=registration.upper())
        ).exists():
        vehicles = models.Vehicles.objects.filter(entity=user.entity).filter(
            Q(registration__icontains=registration.upper())
        ).all()
    return vehicles
 


# def get_vehicle_collection_account(data,user):
#     errors=[]
#     registration =""
#     vehicle =None

#     if not "registration" in data or data["registration"]=="":
#         errors.append("Vehicle registration number is required")
#         return errors, None
#     else:
#         registration=data["registration"]
#         if models.Vehicles.objects.filter(registration=registration,entity=user.entity).exists():
#             vehicle = models.Vehicles.objects.filter(registration=registration,entity=user.entity).exists()
#         else:
#             errors.append("No vehicle with provided registration exists")
#             return errors, None


#         if models.VehicleCollectionAccount.objects.filter(account_name=registration, entity=user.entity).exists():
#             collection_account= models.VehicleCollectionAccount.objects.filter(account_name=registration,entity=user.entity).first()
#             return [], collection_account
#         else:
#             errors.append(f"Account for vehicle {registration} not found ")
#             return errors, None

        
@transaction.atomic
def create_vehicle_sacco_subscription(data,user):
    errors =[]
    title=""
    amount=0.00
    description=""
    schedule=""
    is_active="true"
    per_crew="false"
    sacco_settlement_account = None

    if not "subscription_details" in data:
        errors.append("Subscription details are required")
        return errors,None
    
    if data["subscription_details"].get("sacco_settlement_account"):
        sacco_settlement_account = validate_sacco_settlement_account(data["subscription_details"]["sacco_settlement_account"])


    if not "title" in data["subscription_details"]  or data["subscription_details"]["title"]=="":
        errors.append("Title is required")
    else:
        title =data["subscription_details"]["title"]

    if models.SaccoSubscription.objects.filter(title=title.upper(),entity=user.entity).exists():
        errors.append(f"Subscription with similar title exists for {user.entity}")
        return errors,None

    
    if str(data["subscription_details"].get("amount") or "").strip() == "":
        errors.append("Amount is required")
    else:
        amount = float(data["subscription_details"]["amount"])
        if amount <= 0:
            errors.append("Amount must be more than 0")
    


    if  "description" in data["subscription_details"]:
        description = data["subscription_details"]["description"]

    if  "schedule" in data["subscription_details"]:
        schedule = str(data["subscription_details"]["schedule"] or "").upper()
    if schedule not in models.ScheduleOptions.values:
        errors.append(f"Schedule must be one of {', '.join(models.ScheduleOptions.values)}")

    if  "is_active" in data["subscription_details"]:
        is_active = str(data["subscription_details"]["is_active"]).lower()

    if  "per_crew" in data["subscription_details"]:
        per_crew = str(data["subscription_details"]["per_crew"]).lower()

    if len(errors)>0:
        return errors, None
    else:
        # Paid straight into the sacco's collection wallet (transport/utils/vehicle_money.py).
        created= models.SaccoSubscription.objects.create(
            entity=user.entity,
            repayment_amount=amount,
            title=title,
            schedule=schedule,
            description=description,
            owner=user,
            per_crew=per_crew,
            is_active = is_active,
            sacco_settlement_account=sacco_settlement_account
        )
        if created:
            return [], created
        else:
            errors.append("Subscription could not be created")
            return errors, None

def update_vehicle_sacco_subscription(data,user):
    errors =[]
    title=""
    amount=0.00
    subscription=None
    is_active =""
    per_crew = ""
    sacco_settlement_account = None
    if not "subscription_details" in data:
        errors.append("Subscription details are required")
        return errors,None
    
    if not "subscription_id" in data["subscription_details"] or data["subscription_details"]["subscription_id"]=="":
        errors.append("Subscription ID  is required")
        return errors, None
    else:
        print("subscription_details","iko")
        subscription=validate_sacco_subscription(data["subscription_details"]["subscription_id"], user)
        
    
    if  "title" in data["subscription_details"]:
        title =data["subscription_details"]["title"]
        subscription.title=title
        subscription.save()
    
    
    if  "amount" in data["subscription_details"]:
        amount = float(data["subscription_details"]["amount"])
        if amount <= 0:
            return ["Amount must be more than 0"], None
        subscription.repayment_amount=amount
        subscription.save()

    if "description" in data["subscription_details"]:
        description = data["subscription_details"]["description"]
        subscription.description=description
        subscription.save()

    if "schedule" in data["subscription_details"]:
        schedule = str(data["subscription_details"]["schedule"] or "").upper()
        if schedule not in models.ScheduleOptions.values:
            return [f"Schedule must be one of {', '.join(models.ScheduleOptions.values)}"], None
        subscription.schedule=schedule
        subscription.save()
    
    if  "is_active" in data["subscription_details"]:
        is_active = data["subscription_details"]["is_active"]
        subscription.is_active=is_active
        subscription.save()

    if  "per_crew" in data["subscription_details"]:
        per_crew = data["subscription_details"]["per_crew"]
        subscription.per_crew=per_crew
        subscription.save()

    if  data["subscription_details"].get("sacco_settlement_account"):
        sacco_settlement_account_id = data["subscription_details"]["sacco_settlement_account"]
        sacco_settlement_account = validate_sacco_settlement_account(sacco_settlement_account_id)
        subscription.sacco_settlement_account=sacco_settlement_account
        subscription.save()


    if len(errors)>0:
        return errors, None
    else:
        return [], subscription


@transaction.atomic
def create_vehicle_subscription_payment(data,user):
    """The vehicle's collection wallet pays the sacco subscription (transport/utils/vehicle_money.py): step 1, then {otp_ref, otp}."""
    from transport.utils.vehicle_money import pay_vehicle_subscription

    return pay_vehicle_subscription(data, user)
