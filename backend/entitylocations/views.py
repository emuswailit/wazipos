import json
from utils.logging import create_log
from rest_framework.response import Response
from rest_framework import generics, permissions, status, exceptions
from rest_framework.exceptions import ValidationError
from .models import Locations,BodaLocations,WifiLocations,PropertyLocations
from .serializers import LocationsSerializer,LocationsGeofeatureSerializer,BodaLocationsSerializer,NearbyBodaSerializer
from rest_framework.decorators import api_view, permission_classes, parser_classes
from django.contrib.gis.db.models.functions import Distance
from rest_framework.pagination import PageNumberPagination
from django.contrib.gis.geos import Point
from django.contrib.gis.geos import *
from core.responses import custom_success_message, custom_error_response
from core import app_permissions
from django.contrib.gis.geos import fromstr
from django.contrib.gis.measure import D
from retailers.models import RetailerReceipts
from retailers.serializers import RetailerReceiptsSerializer
from authentication.models import Entities
from transport.models import SaccoPersonnel
from authentication.validators.authentication_models_validators import (
    validate_entity,
    verify_category_exists,
    validate_user
)
from products.validators.product_models_validator import validate_product, validate_category
from transport.transport_validators import validate_sacco_personnel
from . import serializers
from core.market_search import on_market_q  # online market: open collection accounts only
from core.demo import can_see, viewer_is_demo
from properties.models import Property
def _may_manage_entity_location(user, entity):
    """
    Entity locations price deliveries and route shoppers, so only the entity's
    own users (or platform admins) may set them.
    """
    from payments.utils.admin_payout_accounts import is_platform_admin

    return bool(entity) and (is_platform_admin(user) or getattr(user, "entity_id", None) == entity.id)


def _save_entity_location(entity, latitude, longitude):
    """Create or move the entity's single location. Returns (error, location)."""
    try:
        lat, lng = float(latitude), float(longitude)
    except (TypeError, ValueError):
        return "Enter a valid latitude and longitude", None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
        return "Enter a valid latitude and longitude", None
    location, _ = Locations.objects.update_or_create(
        entity=entity,
        defaults={"point": Point(lng, lat, srid=4326)},
    )
    return None, location


@api_view(["GET", "POST"])
@permission_classes([permissions.IsAuthenticated])
def locationsAPIView(request):
    """
    GET: entity locations as GeoJSON (signed-in users).
    POST {"entity", "latitude", "longitude"}: set / move an entity's location
    (its own users or platform admins only).
    """
    if request.method == "GET":
        # Demo businesses only for Demo mode (core/demo.py).
        locations = Locations.objects.select_related("entity").filter(entity__is_demo=viewer_is_demo(request.user))
        serializer = LocationsGeofeatureSerializer(locations, many=True)
        return Response(serializer.data)

    entity = Entities.objects.filter(id=request.data.get("entity")).first()
    if not _may_manage_entity_location(request.user, entity):
        return custom_error_response(1, "You can only set your own business location")
    error, location = _save_entity_location(entity, request.data.get("latitude"), request.data.get("longitude"))
    if error:
        return custom_error_response(1, error)
    return custom_success_message(
        0, "Entity location saved", LocationsGeofeatureSerializer(location).data, "entity_location"
    )


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def locations_filters_api_view(request):
    stripped = 0.00
    stringified = 0.00
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "GetLocationsWithDistances":
        category = None

        """Retrieve body systems"""
        entities = []
        near_by = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]
        # category_id = request.data["category"]
        # category = verify_category_exists(category_id)

        user_location = Point(longitude, latitude, srid=4326)
        
        dist = Distance("point", user_location)
       
        entities = (
            Locations.objects.filter(on_market_q("entity__"), entity__is_demo=viewer_is_demo(request.user))
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in entities:
            print("LOC",loc.point)
           
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00
                if float(loc.farness) <float(10.00):
                    near_by.append(loc)
                else:
                    pass

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(near_by, request)
        serializer = LocationsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    
    elif request.data["action"] == "GetAdjacentPharmacies":
        category = None

        """Retrieve adjacent pharmacies"""
        entities = []
        near_by = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]
        # category_id = request.data["category"]
        # category = verify_category_exists(category_id)

        user_location = Point(longitude, latitude, srid=4326)
        
        dist = Distance("point", user_location)
       
        entities = (
            Locations.objects.filter(on_market_q("entity__"), entity__entity_type="PharmaceuticalRetailer", entity__is_demo=viewer_is_demo(request.user))
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in entities:
            print("LOC",loc.point)
           
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00
                #     if float(farness_in_km) <float(10.00):
                #         near_by.append(loc)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(entities, request)
        serializer = LocationsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    
    if request.data["action"] == "GetRetailersWithDistancesSellingProduct":
        category = None

        """Retrieve products"""
        entities = []
        near_by = []
        all_receipts = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]
        product_id = request.data["product"]
        print("product_id", product_id)
        product = validate_product(request.data["product"])
        print("product", product)


        user_location = Point(longitude, latitude, srid=4326)
        
        dist = Distance("point", user_location)
       
        entities = (
            Locations.objects.filter(entity__entity_type__in=["GeneralRetailer", "PharmaceuticalRetailer", "AgrovetRetailer", "Boutique", "Grocery", "Dispensary"], entity__is_demo=viewer_is_demo(request.user)).filter(on_market_q("entity__"))
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in entities:
            print("LOC",loc.point)
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00  
            if loc.farness < 5.00:
           
                if RetailerReceipts.objects.filter(product=product, entity=loc.entity,current_unit_quantity__gte=1).exists():
                    all_receipts+= RetailerReceipts.objects.filter(product=product, entity=loc.entity,current_unit_quantity__gte=1).all()
                    # all_receipts.append(receipt)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(all_receipts, request)
        serializer = RetailerReceiptsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAdjacentShopsByCategory":
        """Retrieve shops selling products in the given category, nearest first."""

        coords = request.data.get("coords") or {}
        latitude = coords.get("latitude")
        longitude = coords.get("longitude")
        category_id = request.data.get("category")

        if latitude is None or longitude is None:
            raise exceptions.ValidationError(
                "coords.latitude and coords.longitude are required"
            )
        if not category_id:
            raise exceptions.ValidationError("category is required")

        category = validate_category(category_id)
        user_location = Point(float(longitude), float(latitude), srid=4326)

        # Distinct entities with at least one receipt for a product in
        # the requested category. `distinct()` replaces the old O(n²)
        # `if receipt.entity in entities` loop.
        entity_ids = (
            RetailerReceipts.objects
            .filter(on_market_q("entity__"), product__category=category, entity__is_demo=viewer_is_demo(request.user))
            .values_list("entity_id", flat=True)
            .distinct()
        )

        if not entity_ids:
            raise exceptions.ValidationError("No receipts for this category")

        # Nearest location per entity, with farness set in km.
        locations = []
        for entity_id in entity_ids:
            loc = (
                Locations.objects
                .filter(entity_id=entity_id)
                .annotate(distance=Distance("point", user_location))
                .order_by("distance")
                .first()
            )
            if loc is None:
                continue
            loc.farness = round(loc.distance.m / 1000, 2)
            locations.append(loc)

        if not locations:
            return Response(
                data={
                    "response_code": 1,
                    "response_message": "No shops retrieved",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Sort by farness across the whole set before paginating — otherwise
        # the page you get back is whichever slice of the unsorted list the
        # paginator happens to hand you.
        locations.sort(key=lambda l: l.farness)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(locations, request)
        serializer = LocationsSerializer(
            page,
            many=True,
            context={"request": request, "user": request.user},
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "GetAdjacentShopsByProduct":
        entities = []
        category = None

        """Retrieve shops that sell a product"""
        entities = []
        locations = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]
        product_id = request.data["product"]
        product = validate_product(product_id)

        user_location = Point(longitude, latitude, srid=4326)
        dist = Distance("point", user_location)
        if RetailerReceipts.objects.filter(product=product).exists():
            retailer_receipts_for_product = RetailerReceipts.objects.filter(
                on_market_q("entity__"), product=product, entity__is_demo=viewer_is_demo(request.user)
            ).all()

            for receipt in retailer_receipts_for_product:
                # Check if entity is already in the list if list has items
                if len(entities) > 0:
                    if receipt.entity in entities:
                        pass
                    else:
                        entities.append(receipt.entity)
                else:
                    # List is empty, just add item into it
                    entities.append(receipt.entity)
            if len(entities) > 0:
                for entity in entities:
                    if (
                        Locations.objects.filter(entity=entity)
                        .annotate(distance=Distance("point", user_location))
                        .exists()
                    ):
                        location = (
                            Locations.objects.filter(entity=entity)
                            .annotate(distance=Distance("point", user_location))
                            .order_by("distance")
                            .first()
                        )
                        locations.append(location)
                    else:
                        print(entity)

                if len(locations) > 0:
                    for loc in locations:
                        loc.point=fromstr(loc.point)
                        loc.farness = loc.distance
                        stringified = str(loc.farness)
                        stripped = stringified.rstrip(stringified[-1])
                        # loc.farness=stripped
                        print("stripped", stripped)
                        print("stringified", stringified)
                        print("farness", loc.farness)
                        if stripped:
                            farness_in_km = float(stripped) / float(1000.00)
                            loc.farness = round(farness_in_km, 2)

                        else:
                            loc.farness = 0.00
                    
                    
                    if len(locations) > 0:
                        paginator = PageNumberPagination()
                        page = paginator.paginate_queryset(locations, request)
                        serializer = LocationsSerializer(
                            page,
                            many=True,
                            context={"request": request, "user": request.user},
                        )
                        return paginator.get_paginated_response(serializer.data)
                    else:
                        return Response(
                            data={
                                "response_code": 1,
                                "response_message": "No shops retrieved",
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )

                else:
                    raise exceptions.ValidationError(
                        "No nearby entities selling this product"
                    )
            else:
                raise exceptions.ValidationError("No entities")
        else:
            raise exceptions.ValidationError("No receipts")
    elif request.data["action"] == "GetShopLocation":
        entities = []
        category = None

        """Get shop location"""
        entities = []
        locations = []
        validated_entity = None

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]
        entity_id = request.data["entity"]
        entity = validate_entity(entity_id)

        user_location = Point(longitude, latitude, srid=4326)
        dist = Distance("point", user_location)
        if Entities.objects.filter(id=entity.id).exists():
            validated_entity = Entities.objects.filter(id=entity.id).first()
            if validated_entity is not None and not can_see(validated_entity, request.user):
                validated_entity = None  # a demo business outside Demo mode (or the reverse)

            if validated_entity:
                if (
                    Locations.objects.filter(entity=validated_entity)
                    .annotate(distance=Distance("point", user_location))
                    .order_by("distance")
                    .exists()
                ):
                    location = (
                        Locations.objects.filter(entity=validated_entity)
                        .annotate(distance=Distance("point", user_location))
                        .order_by("distance")
                        .first()
                    )
                    locations.append(location)
                else:
                    print(entity)

                if len(locations) > 0:
                    print("Ziko", locations)
                    for loc in locations:
                        loc.farness = loc.distance
                        if len(locations) > 0:
                            paginator = PageNumberPagination()
                            page = paginator.paginate_queryset(locations, request)
                            serializer = LocationsSerializer(
                                page,
                                many=True,
                                context={"request": request, "user": request.user},
                            )
                            return paginator.get_paginated_response(serializer.data)
                        else:
                            return Response(
                                data={
                                    "response_code": 1,
                                    "response_message": "No shops retrieved",
                                },
                                status=status.HTTP_400_BAD_REQUEST,
                            )

                else:
                    raise exceptions.ValidationError(
                        "No nearby entities selling this product"
                    )
            else:
                raise exceptions.ValidationError("No entity")
        else:
            raise exceptions.ValidationError("No receipts")

    elif request.data["action"] in ("AddEntityLocation", "SetEntityLocation"):
        # Create or move an entity's location: its own users or platform admins only.
        entity = Entities.objects.filter(id=request.data.get("entity")).first()
        if not _may_manage_entity_location(request.user, entity):
            return custom_error_response(1, "You can only set your own business location")
        coords = request.data.get("location") or {}
        error, entity_location = _save_entity_location(entity, coords.get("latitude"), coords.get("longitude"))
        if error:
            return custom_error_response(1, error)
        serializer = LocationsSerializer(entity_location, many=False, context={"request": request})
        return custom_success_message(0, "Entity location saved", serializer.data, "entity_location")

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')


@api_view(["POST"])
@permission_classes(
    [
        permissions.IsAuthenticated,
    ]
)
def locations_filters_api_view_staff(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetEntityLocationById":
        """Retrieve entity point by id"""

        entity_id = request.data["entity"]
        entity = None
        location = None
        entity = validate_entity(entity_id)
        if Locations.objects.filter(entity_id=entity_id).exists():
            location = Locations.objects.filter(entity_id=entity_id).first()
            serializer = LocationsSerializer(
                location, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Entity location  sucessfuly retrieved", serializer.data, "location"
            )
        else:
            return custom_error_response(1, "Entity location not retrieved")

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated,])
def bodaLocationsAPIView(request):
    stripped = 0.00
    stringified = 0.00
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "GetBodaLocationsWithDistances":
        category = None

        """Retrieve boda locations"""
        bodas = []
        near_by = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]


        user_location = Point(longitude, latitude, srid=4326)
        print("User Location",user_location)
        dist = Distance("point", user_location)
        print("dist", dist)
        bodas = (
            BodaLocations.objects.filter(is_active="true")
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in bodas:
            print("LOC",loc.point)
           
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00
                #     if float(farness_in_km) <float(10.00):
                #         near_by.append(loc)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(bodas, request)
        # Riders' names, phones and emails are not for every signed-in user (NearbyBodaSerializer).
        serializer = NearbyBodaSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "SetBodaLocation":
        boda_location = None
        sacco_personnel = None
        created = None

        if SaccoPersonnel.objects.filter(user=request.user,personnel_type="BODABODA", is_active="true").exists():
            sacco_personnel=SaccoPersonnel.objects.filter(user=request.user,personnel_type="BODABODA", is_active="true").first()
        else:
            return custom_error_response(1,"You are not registered as bodaboda.")
        
        latitude = request.data["location"]["latitude"]
        longitude = request.data["location"]["longitude"]

        #    Check if location is already set
        if BodaLocations.objects.filter(boda=sacco_personnel,owner=request.user,is_active="true").exists():
            boda_location =  BodaLocations.objects.filter(boda=sacco_personnel,owner=request.user,is_active="true").first()
            # point = fromstr(f"POINT({longitude} {latitude})", srid=4326)
            # boda_location.point=point
            boda_location.is_active = "false"
            boda_location.save()
        else:
            pass

        if latitude and not latitude==None and longitude and not longitude==None:
            point = fromstr(f"POINT({longitude} {latitude})", srid=4326)
            print("point", point)
            created = BodaLocations.objects.create(boda=sacco_personnel, point=point,owner=request.user,is_active="true")
            # Their delivery profile (logistics DeliveryAgent) moves too (transport/utils/people_links.py).
            from transport.utils.people_links import sync_location

            sync_location(request.user, point)

            if created:
                serializer = BodaLocationsSerializer(
                    created, many=False, context={"request": request}
                )
                return custom_success_message(
                    0,
                    "Boda location set successfully",
                    serializer.data,
                    "boda_location",
                )

            else:
                return custom_error_response(1, "Entity location could not be created")
        else:
            return custom_error_response(1, "Location coordinates are not valid")
    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')
    
@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated,])
def wifiLocationsAPIView(request):
    stripped = 0.00
    stringified = 0.00
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetWifiLocationsWithDistances":
        category = None

        """Retrieve wifi locations"""
        wifis = []
        near_by = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]


        user_location = Point(longitude, latitude, srid=4326)
        print("User Location",user_location)
        dist = Distance("point", user_location)
        print("dist", dist)
        wifis = (
            WifiLocations.objects.filter(is_active="true")
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in wifis:
            print("LOC",loc.point)
           
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00
                #     if float(farness_in_km) <float(10.00):
                #         near_by.append(loc)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(wifis, request)
        serializer = serializers.WifiLocationsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "SetWifiLocation":
        wifi_location = None

        created = None
        title = None
        if not request.user.entity.entity_type == "InternetServiceProvider":
            return custom_error_response(1,"You are not registered as an ISP, you cannot set wifi locations.")
        
        if not "title" in request.data or  request.data["title"]=="":
            return custom_error_response(1,"Wifi location title is required.")
        title = request.data["title"].upper()
        
        if not "location" in request.data or not "latitude" in request.data["location"] or not "longitude" in request.data["location"]:
            return custom_error_response(1,"Wifi location coordinates are required.")


        
        latitude = request.data["location"]["latitude"]
        longitude = request.data["location"]["longitude"]


        if latitude and not latitude==None and longitude and not longitude==None:
            point = fromstr(f"POINT({longitude} {latitude})", srid=4326)
            print("point", point)
            created = WifiLocations.objects.create(entity=request.user.entity, point=point,owner=request.user,is_active="true",title=title)

            if created:
                serializer = serializers.WifiLocationsSerializer(
                    created, many=False, context={"request": request}
                )
                return custom_success_message(
                    0,
                    "Wifi location set successfully",
                    serializer.data,
                    "wifi_location",
                )

            else:
                return custom_error_response(1, "Wifi location could not be created")
        else:
            return custom_error_response(1, "Location coordinates are not valid")
    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')



@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated,])
def propertiesLocationsAPIView(request):
    stripped = 0.00
    stringified = 0.00
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetPropertyLocationsWithDistances":
        category = None

        """Retrieve property locations"""
        wifis = []
        near_by = []
        print("request.data", request.data)

        latitude = request.data["coords"]["latitude"]
        longitude = request.data["coords"]["longitude"]


        user_location = Point(longitude, latitude, srid=4326)
       
        dist = Distance("point", user_location)
        print("dist", dist)
        wifis = (
            PropertyLocations.objects.filter(is_active="true")
            .annotate(distance=Distance("point", user_location))
            .order_by("distance")
        )
        for loc in wifis:
            print("LOC",loc.point)
           
            if loc.distance:
                loc.point=fromstr(loc.point)
                loc.farness = loc.distance
                stringified = str(loc.farness)
                stripped = stringified.rstrip(stringified[-1])
                # loc.farness=stripped
                print("stripped", stripped)
                print("stringified", stringified)
                print("farness", loc.farness)
                if stripped:
                    farness_in_km = float(stripped) / float(1000.00)
                    loc.farness = round(farness_in_km, 2)

                else:
                    loc.farness = 0.00
                #     if float(farness_in_km) <float(10.00):
                #         near_by.append(loc)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(wifis, request)
        serializer = serializers.PropertyLocationsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "SetPropertyLocation":
   

        created = None
        property_id = None
        if not request.user.entity.entity_type == "Realty":
            return custom_error_response(1,"You are not registered as an Realtor, you cannot set property locations.")
        
        if not "property_id" in request.data or  request.data["property_id"]=="":
            return custom_error_response(1,"Property ID is required.")
        else:
            property_id = request.data["property_id"]
            if Property.objects.filter(id=property_id).exists():
                property= Property.objects.filter(id=property_id).first()
                if PropertyLocations.objects.filter(property=property,is_active="true").exists():
                    return custom_error_response(1,"Location for this property is already set.")
            else:
                return custom_error_response(1,"Property with provided ID does not exist.")

        
        if not "location" in request.data or not "latitude" in request.data["location"] or not "longitude" in request.data["location"]:
            return custom_error_response(1,"Property location coordinates are required.")



        latitude = request.data["location"]["latitude"]
        longitude = request.data["location"]["longitude"]

        if latitude and not latitude==None and longitude and not longitude==None:
            point = fromstr(f"POINT({longitude} {latitude})", srid=4326)
            print("point", point)
            created = PropertyLocations.objects.create(entity=request.user.entity,property=property, point=point,owner=request.user,is_active="true")

            if created:
                serializer = serializers.PropertyLocationsSerializer(
                    created, many=False, context={"request": request}
                )
                return custom_success_message(
                    0,
                    "Property location set successfully",
                    serializer.data,
                    "property_location",
                )

            else:
                return custom_error_response(1, "Property location could not be created")
        else:
            return custom_error_response(1, "Location coordinates are not valid")
    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')

