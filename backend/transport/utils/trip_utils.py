
from django.db import IntegrityError, transaction
from authentication.validators.authentication_models_validators import validate_user
from core.date_utils import get_formatted_from_date, get_formatted_to_date, get_today_date
from transport.models import Trip
from .. import models
from transport.utils import trip_tokens
from transport.utils.goods_vehicles import NOT_FOR_FARES, is_goods
from transport.transport_validators import validate_destination, validate_route, validate_trip, validate_vehicle, validate_sacco_vehicle
from rest_framework import exceptions
from django.db.models import Q
from django.utils import timezone
from core.date_utils import date_is_past,date_input_is_today, time_is_past_for_today


def _place(raw):
    return " ".join(str(raw or "").split())[:120]


def _may_run(user, vehicle):
    from transport.utils.matatu import on_vehicle

    return on_vehicle(user, vehicle)


def _trip_terms(details, errors):
    """{origin, destination, fare} as the conductor sent them (only the ones sent)."""
    from transport.utils.matatu import MAX_FARE, clean_fare

    out = {}
    for field, words in (("origin", "where the trip starts"), ("destination", "where the trip ends")):
        if field in details:
            out[field] = _place(details[field])
            if not out[field]:
                errors.append(f"Enter {words}")
    if "fare" in details:
        out["fare"] = clean_fare(details["fare"])
        if out["fare"] is None:
            errors.append(f"Enter the fare in whole shillings, 1 to {MAX_FARE:,.0f}")
    if out.get("origin") and out.get("origin", "").lower() == str(out.get("destination") or "").lower():
        errors.append("The trip must start and end at different places")
    return out


# REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
# def create_trip(data,user):
#     errors=[]
#     vehicle =None
#     departure_time=""
#     departure_date=""
#     expected_arrival_date=""
#     expected_arrival_time=""
#     is_active="true"
#     if not "trip_details" in data:
#         errors.append("Trip details are required")
#         return errors,None
#     if not "vehicle" in data["trip_details"] or data["trip_details"]["vehicle"]=="":
#         errors.append("Vehicle ID is required")
#     else:
#         vehicle= validate_vehicle( data["trip_details"]["vehicle"])
#     if not "route" in data["trip_details"] or data["trip_details"]["route"]=="":
#         errors.append("Route ID is required")
#     else:
#         route= validate_route( data["trip_details"]["route"])
#
#     if not "departure_date" in data["trip_details"] or data["trip_details"]["departure_date"]=="":
#         errors.append("Departure date is required")
#     else:
#         departure_date= data["trip_details"]["departure_date"]
#         print("date is past", date_is_past(departure_date))
#         print("date is today", date_input_is_today(departure_date))
#         if date_is_past(departure_date):
#             errors.append(f"{departure_date} is in the past")
#             return errors, None
#
#
#     if not "departure_time" in data["trip_details"] or data["trip_details"]["departure_time"]=="":
#         errors.append("Departure time is required")
#     else:
#         departure_time= data["trip_details"]["departure_time"]
#         print("Dep time", departure_time)
#         if date_input_is_today(departure_date):
#             """Check if date is today"""
#             print("Time is past", time_is_past_for_today(departure_time))
#             if time_is_past_for_today(departure_time):
#                 """Check if time entered is passed for today"""
#                 errors.append(f"{departure_time} is past for today")
#                 return errors, None
#
#
#
#     if  "is_active" in data["trip_details"]:
#         is_active= data["trip_details"]["is_active"]
#
#
#
#     # if not "expected_arrival_time" in data["trip_details"]:
#     #     errors.append("Expected arrival  time is required")
#     # else:
#     #     expected_arrival_time= data["trip_details"]["expected_arrival_time"]
#
#     if len(errors)>0:
#         return errors, None
#     else:
#         try:
#             # Close any open trips for vehicle
#             if Trip.objects.filter(vehicle = vehicle,is_active="true").exists():
#                 active_trips = Trip.objects.filter(vehicle = vehicle,is_active="true").all()
#
#                 for trip in active_trips:
#                     print("Active trip", trip)
#                     print("Active trip", trip.is_active)
#                     trip.is_active="false"
#                     trip.save()
#                     print("Active trip", trip.is_active)
#             # Create new trip
#             try:
#                 created = Trip.objects.create(
#                     entity=user.entity,
#                     owner=user,
#                     departure_date=departure_date,
#                     departure_time=departure_time,
#                     vehicle=vehicle,
#                     route=route,
#                     is_active=is_active
#                 )
#
#                 if created:
#                     return [], created
#                 else:
#                     errors.append("Trip could not be created")
#                     return errors, None
#             except Exception as e:
#                 errors.append(str(e))
#                 return errors, None
#         except IntegrityError as e:
#             raise exceptions.ValidationError(f"Trip for {vehicle.registration} slated for date {departure_date} departing at {departure_time} already  exists")
# END REPLACED

def create_trip(data,user):
    """
    Start a trip: {vehicle, origin, destination, fare, route?, departure_date?, departure_time?}.
    The conductor sets origin, destination and fare; a saved route alone also works (its stops
    carry the fares). Without a departure it leaves now. The vehicle's open trip is closed.
    """
    errors = []
    details = data.get("trip_details")
    if not details:
        return ["Trip details are required"], None
    if not details.get("vehicle"):
        return ["Pick the vehicle"], None
    vehicle = validate_vehicle(details["vehicle"])
    if not _may_run(user, vehicle):
        return [f"You are not on {vehicle.registration}'s crew"], None
    if is_goods(vehicle):
        return [NOT_FOR_FARES.format(registration=vehicle.registration)], None
    route = validate_route(details["route"]) if details.get("route") else None
    sent = {k: v for k, v in details.items() if k in ("origin", "destination", "fare") and v not in (None, "")}
    terms = _trip_terms(sent, errors)
    if not errors and not route:
        missing = [k for k in ("origin", "destination", "fare") if k not in terms]
        if missing:
            errors.append(f"Enter the trip's {', '.join(missing)}")
    if not errors and ("origin" in terms) != ("destination" in terms):
        errors.append("Enter both where the trip starts and where it ends")

    now = timezone.localtime()
    departure_date = details.get("departure_date") or now.date().isoformat()
    departure_time = details.get("departure_time")
    if details.get("departure_date") and date_is_past(departure_date):
        errors.append(f"{departure_date} is in the past")
    elif departure_time and date_input_is_today(departure_date) and time_is_past_for_today(departure_time):
        errors.append(f"{departure_time} is past for today")
    if errors:
        return errors, None
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # with transaction.atomic():
    #     # One open trip per vehicle: two phones starting at once wait for each other here.
    #     models.Vehicles.objects.select_for_update(of=("self",)).get(pk=vehicle.pk)
    #     Trip.objects.filter(vehicle=vehicle, is_active="true").update(is_active="false", updated=timezone.now())
    #     created = Trip.objects.create(
    #         entity=vehicle.entity, owner=user, vehicle=vehicle, route=route, is_active=details.get("is_active") or "true",
    #         departure_date=departure_date, departure_time=departure_time or now.time().replace(microsecond=0), **terms,
    #     )
    # END REPLACED
    try:
        with transaction.atomic():
            # One open trip per vehicle: two phones starting at once wait for each other here.
            models.Vehicles.objects.select_for_update(of=("self",)).get(pk=vehicle.pk)
            Trip.objects.filter(vehicle=vehicle, is_active="true").update(is_active="false", updated=timezone.now())
            created = Trip.objects.create(
                entity=vehicle.entity, owner=user, vehicle=vehicle, route=route, is_active=details.get("is_active") or "true",
                departure_date=departure_date, departure_time=departure_time or now.time().replace(microsecond=0), **terms,
            )
            trip_tokens.charge(created, user, from_me=details.get("tokens_from") == "ME")
    except trip_tokens.TripTokenError as e:  # nothing changed: the trip before is still open
        trip_tokens.ask_owner(vehicle)
        return [str(e)], None
    created.refresh_from_db()  # dates and times as dates and times, not the text that was sent
    return [], created

def get_current_trip(data,user):
    errors=[]
    vehicle= None
    vehicle_id=""
    trip = None
    registration_id=None
    if not "registration" in data or data["registration"] =="":
        errors.append("Vehicle registration number is required")
        return errors, None
    else:
        registration_id=data["registration"]
        vehicle = validate_sacco_vehicle(registration_id, user)

    if vehicle:
        if Trip.objects.filter(vehicle=vehicle, is_active="true").exists():
            trip = Trip.objects.filter(vehicle=vehicle, is_active="true").first()
        
    return [], trip
        
# REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
# @transaction.atomic
# def update_trip(data, user):
#     errors =[]
#     title=""
#     trip_id=""
#     trip =None
#     vehicle =None
#     description =""
#     departure_date=""
#     if not "trip_details" in data:
#         errors.append("Trip details are required")
#         return errors,None
#
#     if not "trip_id" in data["trip_details"] or data["trip_details"]["trip_id"]=="":
#          errors.append("Trip ID are required")
#          return errors, None
#     else:
#         trip = validate_trip( data["trip_details"]["trip_id"])
#
#     if "vehicle" in  data["trip_details"]:
#         vehicle =validate_vehicle(data["trip_details"]["vehicle"])
#         trip.vehicle=vehicle
#         trip.save()
#
#     if "departure_date" in  data["trip_details"]:
#         departure_date =data["trip_details"]["departure_date"]
#         trip.departure_date=departure_date
#         trip.save()
#
#     if "departure_time" in  data["trip_details"]:
#         departure_time =data["trip_details"]["departure_time"]
#         trip.departure_time=departure_time
#         trip.save()
#
#     if "is_active" in  data["trip_details"]:
#         is_active =data["trip_details"]["is_active"]
#         trip.is_active=is_active
#         trip.save()
#
#     return [],trip
# END REPLACED

@transaction.atomic
def update_trip(data, user):
    """{trip_id, origin?, destination?, fare?, vehicle?, departure_date?, departure_time?, is_active?}. Payments already made keep the fare they were paid at."""
    details = data.get("trip_details")
    if not details:
        return ["Trip details are required"], None
    if not details.get("trip_id"):
        return ["Trip ID is required"], None
    trip = validate_trip(details["trip_id"])
    if trip.vehicle_id and not _may_run(user, trip.vehicle):
        return [f"You are not on {trip.vehicle.registration}'s crew"], None
    # REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    # errors = []
    # terms = _trip_terms(details, errors)
    if details.get("cancel"):
        return _cancel_trip(trip)
    errors = []
    terms = _trip_terms(details, errors)
    if trip.vehicle_id and trip_tokens.price(trip.vehicle):  # each trip is paid for: another one is started, not written over this one
        if details.get("is_active") == "true" and trip.is_active != "true":
            errors.append("This trip has ended. Start a new one")
        moved = any(f in terms and terms[f] != getattr(trip, f) for f in ("origin", "destination")) or str(details.get("vehicle") or trip.vehicle_id) != str(trip.vehicle_id)
        if moved and models.TicketPayment.objects.filter(trip=trip, status__in=("SUCCESS", "SETTLED")).exists():
            errors.append("This trip already has fares. Start a new trip instead")
    if details.get("vehicle"):
        trip.vehicle = validate_vehicle(details["vehicle"])
        if not _may_run(user, trip.vehicle):
            errors.append(f"You are not on {trip.vehicle.registration}'s crew")
    if errors:
        return errors, None
    for field, value in terms.items():
        setattr(trip, field, value)
    for field in ("departure_date", "departure_time", "is_active"):
        if details.get(field):
            setattr(trip, field, details[field])
    trip.save()
    trip.refresh_from_db()
    return [], trip

def _cancel_trip(trip):
    """Started by mistake: closed again, and the tokens it took come back. Never once it has a fare."""
    trip = Trip.objects.select_for_update(of=("self",)).get(pk=trip.pk)
    problem = trip_tokens.may_cancel(trip)
    if problem:
        return [problem], None
    trip.is_active, trip.cancelled_at = "false", timezone.now()
    trip.save(update_fields=["is_active", "cancelled_at", "updated"])
    if trip.vehicle_id:
        trip_tokens.give_back(trip)
    return [], trip


def get_entity_trips(user, data):


    qs = models.Trip.objects.filter(
            entity=user.entity, 
        ).filter(Q(created__gte=get_formatted_from_date(data), created__lte=get_formatted_to_date(data))).all().order_by('-created')

   
    return qs

def search_entity_trips_by_vehicle(data, user):
    errors=[]
    vehicle=""
    vehicle_id=""
    if not "registration" in data or data["registration"] =="":
        errors.append("Vehicle registration number is required")
        return errors, None
    else:
        vehicle_id = data["registration"].replace(" ", "").upper()
        if models.Vehicles.objects.filter(registration=vehicle_id, entity=user.entity).exists():
            vehicle=models.Vehicles.objects.filter(registration=vehicle_id, entity=user.entity).first()
        else:
           errors.append("No vehicle found with provided registration number")
           return errors,None
    
    if models.Trip.objects.filter(vehicle=vehicle, departure_date__gte=get_today_date(),is_active="true").exists():
        return  [], models.Trip.objects.filter(vehicle=vehicle, departure_date__gte=get_today_date(),is_active="true")
    else:
        return [],None

def search_entity_trips(user, data):
    errors =[]
    destination=None
    qs=[]
    if not "destination_id" in data:
        raise exceptions.ValidationError("Destination ID is required")
    else:
        destination =validate_destination(data["destination_id"])

    print("DEST",destination)
    if destination:
        if models.Trip.objects.filter(
                route=destination.route,
            ).filter(Q(created__gte=get_formatted_from_date(data), created__lte=get_formatted_to_date(data))).exists():
            return  models.Trip.objects.filter(
                    route=destination.route,
                ).filter(Q(created__gte=get_formatted_from_date(data), created__lte=get_formatted_to_date(data))).all()

        
        else:
            return []
    else: 
        return []
    
  
def search_all_trips(user, data):
    errors =[]
    destination=None
    qs=[]
    if not "destination_id" in data:
        raise exceptions.ValidationError("Destination ID is required")
    else:
        destination =validate_destination(data["destination_id"])

    print("DEST",destination)
    if destination:
        if models.Trip.objects.filter(
                route=destination.route,
            ).filter(Q(created__gte=get_formatted_from_date(data), created__lte=get_formatted_to_date(data))).exists():
            return  models.Trip.objects.filter(
                    route=destination.route,
                ).filter(Q(created__gte=get_formatted_from_date(data), created__lte=get_formatted_to_date(data))).all()

        
        else:
            return []
    else: 
        return []


