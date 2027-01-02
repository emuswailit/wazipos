from django.db import IntegrityError
from django.shortcuts import render
from rest_framework import generics, permissions, response, status, exceptions
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.throttling import AnonRateThrottle
from authentication.serializers import EntityBranchSerializer, UsersSerializer
from authentication.models import Roles
from rest_framework.parsers import MultiPartParser, FormParser
from decouple import config
from rest_framework.response import Response
from django.contrib.auth import authenticate, login
from retailers import customer_order_responses
from restaurants.restaurant_validators import validate_menu
from core import app_permissions
from employees.validators.employees_models_validators import validate_employee
from core.responses import (
    custom_json_response,
    custom_success_message,
    custom_error_response,
    custom_errors_response,
    custom_plain_response,
)
import jwt
from . import models, serializers
from rest_framework.pagination import PageNumberPagination
from . import restaurant_utils, restaurant_payment_utils
from django.http import JsonResponse
from authentication.validators import authentication_models_validators
from authentication.utils import utils
from payments.serializers import PaymentMethodsSerializer
from django.shortcuts import get_object_or_404


@api_view(["POST"])
@permission_classes([app_permissions.AdminsOnlyPermissions])
def restaurantsAdminAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetBranchCollectionAccountData":
        errors, data = restaurant_payment_utils.retrieve_branch_collection_account_data( request.user)
        if data:
        
            return custom_json_response(0, "Collection account data retrieved","data",data)
        else:
            return custom_errors_response(1, "Collection account data  not retrieved", errors)

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def restaurantsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "CreateRestaurantBranch":
        errors, restaurant_branch = restaurant_utils.create_restaurant_branch(request.data, request.user)
        if restaurant_branch:
            serializer = EntityBranchSerializer(
                restaurant_branch, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch created successfully", serializer.data, "branch"
            )
        else:
            return custom_errors_response(1, "Restaurant branch could not be created",errors)
    elif request.data["action"] == "UpdateRestaurantBranch":
        errors, restaurant_branch = restaurant_utils.update_restaurant_branch(request.data, request.user)
        if restaurant_branch:
            serializer = serializers.BranchsSerializer(
                restaurant_branch, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch updated successfully", serializer.data, "branch"
            )
        else:
            return custom_errors_response(1, "Restaurant branch could not be updated",errors)
    elif request.data["action"] == "GetRestaurantBranches":
        restaurant_branches = restaurant_utils.get_restaurants_branches(request.user)
        if restaurant_branches:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(restaurant_branches, request)
            serializer = EntityBranchSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branches retrieved", [])
    elif request.data["action"] == "CreateBranchMenu":
        errors, restaurant_menu = restaurant_utils.create_branch_menu(request.data, request.user)
        if restaurant_menu:
            serializer = serializers.MenusSerializer(
                restaurant_menu, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch menu created successfully", serializer.data, "branch_menu"
            )
        else:
            return custom_errors_response(1, "Restaurant menu not created",errors)
    elif request.data["action"] == "UpdateBranchMenu":
        errors, branch_menu = restaurant_utils.update_branch_menu(request.data, request.user)
        if branch_menu:
            serializer = serializers.MenusSerializer(
                branch_menu, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch menu updated successfully", serializer.data, "branch_menu"
            )
        else:
            return custom_errors_response(1, "Restaurant menu could not be updated",errors)
    elif request.data["action"] == "GetBranchMenus":
        errors, branch_menus = restaurant_utils.get_user_branch_menus(request.user)
        if branch_menus:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(branch_menus, request)
            serializer = serializers.MenusSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branch menus retrieved", errors)
    elif request.data["action"] == "CreateBranchMenuItem":
        errors, restaurant_menu = restaurant_utils.create_branch_menu_item(request.data, request.user)
        if restaurant_menu:
            serializer = serializers.MenuItemsSerializer(
                restaurant_menu, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch menu item created successfully", serializer.data, "branch_menu_item"
            )
        else:
            return custom_errors_response(1, "Branch menu item not created",errors)
    elif request.data["action"] == "UpdateBranchMenuItem":
        errors, branch_menu_item = restaurant_utils.update_branch_menu_item(request.data, request.user)
        if branch_menu_item:
            serializer = serializers.MenuItemsSerializer(
                branch_menu_item, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch menu item updated successfully", serializer.data, "branch_menu_item"
            )
        else:
            return custom_errors_response(1, "Restaurant menu item could not be updated",errors) 
    elif request.data["action"] == "GetBranchMenuItems":
        branch_menu_items = restaurant_utils.get_user_branch_menu_items(request.user)
        if branch_menu_items:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(branch_menu_items, request)
            serializer = serializers.MenuItemsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branch menu items retrieved", [])
    elif request.data["action"] == "CreateBranchFoodItem":
        errors, food_item = restaurant_utils.create_branch_food_item(request.data, request.user)
        if food_item:
            serializer = serializers.FoodItemSerializer(
                food_item, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch food item created successfully", serializer.data, "food_item"
            )
        else:
            return custom_errors_response(1, "Branch food item not created",errors)
    elif request.data["action"] == "UpdateBranchFoodItem":
        errors, food_item = restaurant_utils.update_branch_food_item(request.data)
        if food_item:
            serializer = serializers.FoodItemSerializer(
                food_item, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch food item updated successfully", serializer.data, "food_item"
            )
        else:
            return custom_errors_response(1, "Restaurant menu item could not be updated",errors) 
    elif request.data["action"] == "GetUserBranchFoodItems":
        food_item = restaurant_utils.get_user_branch_food_items(request.user)
        if food_item:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_item, request)
            serializer = serializers.FoodItemSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branch food items retrieved", [])
    elif request.data["action"] == "GetBranchFoodItems":
        food_item = restaurant_utils.get_branch_food_items(request.user)
        if food_item:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_item, request)
            serializer = serializers.FoodItemSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branch food items retrieved", [])
    elif request.data["action"] == "CreateBranchTable":
        errors, table = restaurant_utils.create_branch_table(request.data, request.user)
        if table:
            serializer = serializers.TablesSerializer(
                table, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch table created successfully", serializer.data, "table"
            )
        else:
            return custom_errors_response(1, "Branch table not created",errors)
    elif request.data["action"] == "UpdateBranchTable":
        errors, table = restaurant_utils.update_branch_table(request.data, request.user)
        if table:
            serializer = serializers.TablesSerializer(
                table, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Branch table updated successfully", serializer.data, "table"
            )
        else:
            return custom_errors_response(1, "Branch table not updated",errors)
    elif request.data["action"] == "UpdateBranchFoodOrder":
        errors, food_order = restaurant_utils.update_branch_food_order(request.data, request.user)
        if food_order:
            serializer = serializers.FoodOrderSerializer(
                food_order, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Food order updated successfully", serializer.data, "food_order"
            )
        else:
            return custom_errors_response(1, "Food order not updated",errors)
        
    elif request.data["action"] == "GetBodabodaBranchFoodDeliveries":
        """Get customer orders"""

        bodaboda_deliveries = restaurant_utils.get_bodaboda_deliveries(request.data, request.user)
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(bodaboda_deliveries, request)
        serializer = serializers.FoodOrderSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetUserBranchTables":
        branch_tables = restaurant_utils.get_user_branch_tables(request.user)
        if branch_tables:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(branch_tables, request)
            serializer = serializers.TablesSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No tables for entity retrieved", [])
    elif request.data["action"] == "GetUserBranchRooms":
        branch_rooms = restaurant_utils.get_user_branch_rooms(request.user)
        if branch_rooms:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(branch_rooms, request)
            serializer = serializers.RoomSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No rooms for entity retrieved", [])
    elif request.data["action"] == "CreateBarInventory":
        errors, bar_inventory = restaurant_utils.create_bar_inventory(request.data, request.user)
        if bar_inventory:
            serializer = serializers.BarInventorySerializer(
                bar_inventory, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Bar inventory created successfully", serializer.data, "bar_inventory"
            )
        else:
            return custom_errors_response(1, "Bar inventory not created",errors)
    elif request.data["action"] == "UpdateBarInventory":
        errors, bar_inventory = restaurant_utils.update_bar_inventory(request.data, request.user)
        if bar_inventory:
            serializer = serializers.BarInventorySerializer(
                bar_inventory, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Bar inventory updated successfully", serializer.data, "bar_inventory"
            )
        else:
            return custom_errors_response(1, "Bar inventory not updated",errors)  
    elif request.data["action"] == "GetBranchBarInventory":
        errors, bar_inventory = restaurant_utils.get_branch_bar_inventory(request.user)
        if bar_inventory:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(bar_inventory, request)
            serializer = serializers.BarInventorySerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No bar inventory retrieved", errors)
    elif request.data["action"] == "GetAssignedBranches":
        assigned_branches = restaurant_utils.get_assigned_branches(request.user)
        if assigned_branches:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(assigned_branches, request)
            serializer = EntityBranchSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branches retrieved", [])
    elif request.data["action"] == "GetBranchMenus":
        menus = restaurant_utils.get_branch_menus(
            request.data, request.data
        )
        if menus:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(menus, request)
            serializer = serializers.MenusSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No routes retrieved", [])
    elif request.data["action"] == "GetBranchMenuItems":
        menu_items = restaurant_utils.get_branch_menu_items(
            request.data, request.data
        )
        if menu_items:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(menu_items, request)
            serializer = serializers.MenuItemsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No menu items retrieved", [])
    elif request.data["action"] == "GetBranchInventory":
        errors, drinks = restaurant_utils.get_branch_drinks(
            request.data, request.data
        )
        if drinks:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(drinks, request)
            serializer = serializers.MenuItemsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No menu items retrieved", [])
    elif request.data["action"] == "CreateSingleFoodOrder":
        errors, food_order = restaurant_utils.create_single_food_order(request.data, request.user)
        if food_order:
            serializer = serializers.FoodOrderSerializer(
                food_order, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Food order created successfully", serializer.data, "food_order"
            )
        else:
            return custom_errors_response(1, "Food order payment could not be created", errors)
        
    elif request.data["action"] == "MakeFoodOrderPayment":
        """ Customer order payment"""
    
        errors, food_order = restaurant_utils.make_food_order_payment(
            request.data, request.user
        )
        if food_order:
            serializer =serializers.FoodOrderSerializer(
                food_order, many=False, context={"request": request}
            )
            return custom_success_message(
                0,
                "Food order payment made successfully",
                serializer.data,
                "customer_order",
            )

        if len(errors)>0:
            return custom_errors_response(1,"Customer order payment process failed",errors)
    elif request.data["action"] == "GetUserFoodOrders":
        user_tickets = restaurant_utils.get_user_food_orders(request.user, request.data)
        if user_tickets:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(user_tickets, request)
            serializer = serializers.FoodOrderSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No orders food were retrieved", [])
    elif request.data["action"] == "GetFoodOrderDetails":
        food_order = None
        try:
            food_order_id = request.data["food_order_id"]
            if models.FoodOrder.objects.filter(id=food_order_id).exists():
                food_order = models.FoodOrder.objects.filter(
                    id=food_order_id
                ).first()
                serializer = serializers.FoodOrderSerializer(
                    food_order, many=False, context={"request": request}
                )
                return customer_order_responses.custom_success_message(
                    0,
                    "Food order retrieved successfully",
                    serializer.data,
                    "food_order",
                )
            else:
                return customer_order_responses.custom_error_response(
                    1, "Food order could not be retrieved"
                )

        except KeyError:
            raise exceptions.ValidationError("Customer order ID are required")
    elif request.data["action"] == "GetFoodOrdersPayments":
        food_order_payments = restaurant_utils.get_food_order_payments(request.user, request.data)
        if food_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_order_payments, request)
            serializer = serializers.FoodOrderPaymentsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No food order payments were retrieved", [])
    elif request.data["action"] == "GetFoodOrderPaymentSettlements":
        food_order_payments = restaurant_utils.get_food_order_payment_settlements(request.user, request.data)
        if food_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_order_payments, request)
            serializer = serializers.FoodOrderPaymentSettlementsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No food order settlements retrieved", [])
    elif request.data["action"] == "CreateBarInventoryOrder":
        errors, bar_inventory_order = restaurant_utils.create_bar_inventory_order(request.data, request.user)
        if bar_inventory_order:
            serializer = serializers.BarInventoryOrderSerializer(
                bar_inventory_order, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Bar order created successfully", serializer.data, "bar_inventory_order"
            )
        else:
            return custom_errors_response(1, "Bar order not created",errors)
    elif request.data["action"] == "GetBarInventoryOrders":
        inventory_orders = restaurant_utils.get_bar_inventory_orders(request.user, request.data)
        if inventory_orders:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(inventory_orders, request)
            serializer = serializers.BarInventoryOrderSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No bar orders were retrieved", [])
    elif request.data["action"] == "GetOnlineBarInventoryOrders":
        inventory_orders = restaurant_utils.get_online_bar_inventory_orders(request.user, request.data)
        if inventory_orders:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(inventory_orders, request)
            serializer = serializers.BarInventoryOrderSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No bar orders were retrieved", [])
    elif request.data["action"] == "GetBarInventoryOrderPayments":
        inventory_order_payments = restaurant_utils.get_bar_inventory_order_payments(request.user, request.data)
        if inventory_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(inventory_order_payments, request)
            serializer = serializers.BarInventoryOrderPaymentSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No bar order payments were retrieved", [])
    elif request.data["action"] == "GetBarInventoryOrderDetails":
        bar_inventory_order = None
        try:
            bar_inventory_order_id = request.data["bar_inventory_order_id"]
            if models.BarInventoryOrder.objects.filter(id=bar_inventory_order_id).exists():
                bar_inventory_order = models.BarInventoryOrder.objects.filter(
                    id=bar_inventory_order_id
                ).first()
                serializer = serializers.BarInventoryOrderSerializer(
                    bar_inventory_order, many=False, context={"request": request}
                )
                return customer_order_responses.custom_success_message(
                    0,
                    "Bar inventory order retrieved successfully",
                    serializer.data,
                    "bar_inventory_order",
                )
            else:
                return customer_order_responses.custom_error_response(
                    1, "Bar inventory order could not be retrieved"
                )

        except KeyError:
            raise exceptions.ValidationError("Customer order ID are required")
    elif request.data["action"] == "GetBarOrderPaymentSettlements":
        food_order_payments = restaurant_utils.get_bar_order_payment_settlements(request.user, request.data)
        if food_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_order_payments, request)
            serializer = serializers.BarOrderPaymentSettlementsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No bar order settlements retrieved", [])
    elif request.data["action"] == "CheckInventoryStatusBatch":
        # Check inventory item availability
        bar_inventory=None
        bar_inventory_list=[]
        if "bar_inventory_items" in request.data and not request.data["bar_inventory_items"]=="":
            items= request.data["bar_inventory_items"]
            for item in items:
                bar_inventory_json={}
                if models.BarInventory.objects.filter(id=item).exists():
                    bar_inventory=models.BarInventory.objects.filter(id=item).first()
                    bar_inventory_json={
                        "id":bar_inventory.id,
                        "title":bar_inventory.product.title,
                        "pack_quantity": int(bar_inventory.pack_quantity),
                        "unit_quantity":int(bar_inventory.unit_quantity),
                        "pack_selling_price": float(bar_inventory.pack_selling_price),
                        "unit_selling_price":float(bar_inventory.unit_selling_price)
                    }
                    bar_inventory_list.append(bar_inventory_json)
                else:
                    pass
        if len(bar_inventory_list)>0:
            print("zikooo")
            return custom_json_response(0,"Stock status succesfully retrieved","bar_inventory",bar_inventory_list)

        else:
            print("Naumadc")
            return custom_error_response(1, "Stock status not retrieved")
    elif request.data["action"] == "CheckFoodInventoryStatusBatch":
        # Check inventory item availability
        bar_inventory=None
        food_inventory_list=[]
        if "food_inventory_items" in request.data and not request.data["food_inventory_items"]=="":
            items= request.data["food_inventory_items"]
            for item in items:
                food_inventory_json={}
                if models.FoodItem.objects.filter(id=item).exists():
                    food_inventory=models.FoodItem.objects.filter(id=item).first()
                    food_inventory_json={
                        "id":food_inventory.id,
                        "title":food_inventory.menu_item.title,
                        "quantity": int(food_inventory.quantity),
                        "price": float(food_inventory.price),
                        "preparation_date":food_inventory.preparation_date,
                        "expiry_date":food_inventory.expiry_date
                    }
                    food_inventory_list.append(food_inventory_json)
                else:
                    pass
        if len(food_inventory_list)>0:
            print("zikooo")
            return custom_json_response(0,"Food stock status succesfully retrieved","food_inventory",food_inventory_list)

        else:
            print("Naumadc")
            return custom_error_response(1, "Food stock status not retrieved")
    elif request.data["action"] == "CreateBranchAccommodationOrder":
        errors, accommodation_order = restaurant_utils.create_branch_accommodation_order(request.user, request.data)
        if accommodation_order:
            serializer = serializers.AccomodationOrderSerializer(
                accommodation_order, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Accommodation order created successfully", serializer.data, "accommodation_order"
            )
        else:
            return custom_errors_response(1, "Accommodation order not created",errors)
    elif request.data["action"] == "GetBranchAccommodationOrders":
        user_tickets = restaurant_utils.get_branch_accommodation_orders(request.user, request.data)
        if user_tickets:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(user_tickets, request)
            serializer = serializers.AccomodationOrderSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No accommodation orders retrieved", [])
    elif request.data["action"] == "GetBranchRoomBookings":
        user_tickets = restaurant_utils.get_branch_room_bookings(request.user, request.data)
        if user_tickets:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(user_tickets, request)
            serializer = serializers.RoomBookingSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No branch bookings retrieved", [])
    elif request.data["action"] == "GenerateReferenceNumber":
        """Get all entities for admin users"""
        entity = None
        if request.data["entity_id"]:
            entity_id = request.data["entity_id"]
            entity = authentication_models_validators.validate_entity(entity_id)
            if entity:
                sequence = utils.generate_reference_number(entity, request.user)
                if sequence:
                    return Response(
                        data={
                            "reference_number": sequence,
                        },
                        status=status.HTTP_200_OK,
                    )
        else:
            raise exceptions.ValidationError("Entity ID is required")
    elif request.data["action"] == "GetAccommodationOrdersPayments":
        food_order_payments = restaurant_utils.get_accommodation_order_payments(request.user, request.data)
        if food_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_order_payments, request)
            serializer = serializers.FoodOrderPaymentsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No food order payments were retrieved", [])
    elif request.data["action"] == "GetAccommodatioPaymentSettlements":
        food_order_payments = restaurant_utils.get_accommodation_payment_settlements(request.user, request.data)
        if food_order_payments:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(food_order_payments, request)
            serializer = serializers.AccomodationOrderPaymentSettlementsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No accomodation settlements were retrieved", [])
    elif request.data["action"] == "GenerateBatchReferenceNumbers":
        """Get all entities for admin users"""

        sequences = utils.generate_batch_reference_number(request.data, request.user)
        if sequences:
            return JsonResponse(
                {
                    "response_code": 0,
                    "response_message": "References succesfully generated",
                    "reference_numbers": sequences,
                }
            )
        else:
            return custom_errors_response(1, "References not retrieved", [])
    elif request.data["action"] == "GetPaymentMethods":
        payment_methods = restaurant_utils.get_payment_methods()
        if payment_methods:
            paginator = PageNumberPagination()
            page = paginator.paginate_queryset(payment_methods, request)
            serializer = PaymentMethodsSerializer(
                page, many=True, context={"request": request}
            )
            return paginator.get_paginated_response(serializer.data)
        else:
            return custom_errors_response(1, "No routes retrieved", [])
    else:
        return custom_errors_response(1, "Supplied action is unknown", [])


class LoginAPIView(generics.GenericAPIView):
    def get_serializer_class(self):
        return super().get_serializer_class()

    def post(self, request):
        current_employment = None
        phone_or_email = request.data.get("phone_or_email")
        password = request.data.get("password")
        user = authenticate(request, phone_or_email=phone_or_email, password=password)
        roles = []

        if user:
            # Retrieve only roles a user is currently assigned to and append to the login payload

            if user.is_staff:
                role = Roles.objects.filter(value="ADMIN").first()
                roles.append(role)

            else:
                user_roles = user.roles.all().filter(entity=user.entity)
                for user_role in user_roles:
                    roles.append(user_role)
                role = Roles.objects.filter(value="CLIENT").first()
                roles.append(role)

            login(request, user)
            decodeJTW = jwt.decode(
            user.tokens()["access"], config("SECRET_KEY"), algorithms=["HS256"]
                
            )

            return JsonResponse(
                data={
                    "tokens": user.tokens(),
                    "expires":decodeJTW['exp'],
                    "response_code": 0,
                    "response_message": "Log in was succesful",
                    "user": UsersSerializer(
                        user, many=False, context={"request": request}
                    ).data
                    # "id": user.id,
                    # "email": user.email,
                    # "first_name": user.first_name,
                    # "last_name": user.last_name,
                    # "date_of_birth": user.date_of_birth,
                    # "phone": user.phone,
                    # "is_staff": user.is_staff,
                    # "is_verified": user.is_verified,
                    # "is_active": user.is_active,
                    # "entity": user.entity.id,
                    # "entity_title": user.entity.title,
                    # 'roles':  RolesSerializer(roles,  many=True).data,
                },
                status=status.HTTP_200_OK,
            )

        else:
            return JsonResponse(
                data={
                    "response_code": 1,
                    "response_message": "Invalid credentials",
                },
                status=status.HTTP_200_OK,
            )

class MenuItemCreateAPIView(generics.GenericAPIView):
    """
    Create new menu item
    """

    name = "room-create"
    permission_classes = (app_permissions.EntityEmployeePermission,)
    serializer_class = serializers.MenuItemsSerializer
    parser_classes = (MultiPartParser, FormParser)

    def post(self, request):
        errors_messages=[]
        menu_id=""
        menu = None
        files =[]

        title = request.POST.get("title", "")
        if not title or title=="":
            raise exceptions.ValidationError("Room title is required")
        
        menu_id = request.POST.get("menu", "")
        if not menu_id or menu_id=="":
            raise exceptions.ValidationError("Menu ID is required")
        else:
            menu = validate_menu(menu_id)

        description = request.POST.get("description", "")

        employee=validate_employee(request.user)
        if not employee.current_branch:
            raise exceptions.ValidationError("Employee details not updated")
        else:
            pass

        if (
                models.MenuItem.objects.filter(
                    entity=request.user.entity,
                    branch=employee.current_branch,
                    title__icontains=title
                ).count()
                > 0
            ):
                raise exceptions.ValidationError(
                    f"Menu item  named {title} already exists at {employee.current_branch}")
        files = request.FILES.getlist("images")
        if files:
            request.data.pop("images")
            serializer_context = {
                "request": request,
            }

            serializer = serializers.MenuItemsSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    branch=employee.current_branch,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    raise exceptions.ValidationError(exc)
                item = models.MenuItem.objects.get(id=serializer.data["id"])
                errors_messages = []

                uploaded_files = []
                for file in files:
                    content = models.MenuItemImages.objects.create(
                        owner=request.user,
                        image=file,
                        menu_item=item,
                        entity=request.user.entity,
                    )
                    uploaded_files.append(content)

                item.images.add(*uploaded_files)
                item.save()
                context = serializer.data
                                
                arr =[]
                # context["images"] = [file.id for file in uploaded_files]
                # context["images"] = [file.id for file in uploaded_files]
                # context["images"] = [image for image in uploaded_files]
                ls= serializers.ProductImageSerializer(item.images,context={'request': request}, many=True).data,
                context["images"] =arr

                errors_messages = []
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Menu item created",
                        "menu_item": serializers.MenuItemsSerializer(item,context={'request': request}).data,
                        "errors": errors_messages,
                    },
                    status=status.HTTP_201_CREATED,
                )
                # context["images"] = [file.id for file in uploaded_files]

                # errors_messages = []
                # return Response(
                #     data={
                #         "response_code": 0,
                #         "response_message": "Menu item succesfully created",
                #         "menu_item": serializer.data,
                #         "errors": errors_messages,
                #     },
                #     status=status.HTTP_201_CREATED,
                # )
            else:
                default_errors = serializer.errors  # default errors dict
                errors_messages = []
                for field_name, field_errors in default_errors.items():
                    for field_error in field_errors:
                        error_message = "%s: %s" % (field_name, field_error)
                        errors_messages.append(error_message)

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Menu item not created",
                        "menu_item": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_400_BAD_REQUEST,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:

            serializer_context = {
                "request": request,
            }

            serializer = serializers.RoomSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    branch=employee.current_branch,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    raise exceptions.ValidationError(
                        f"Menu item named {title} already exists"
                    )

                user_data = serializer.data
                # Retrieve user from database
                errors_messages = []
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Room succesfully created",
                        "menu_item": serializer.data,
                        "errors": errors_messages,
                    },
                    status=status.HTTP_201_CREATED,
                )
            else:
                default_errors = serializer.errors  # default errors dict
                errors_messages = []
                for field_name, field_errors in default_errors.items():
                    for field_error in field_errors:
                        error_message = "%s: %s" % (field_name, field_error)
                        errors_messages.append(error_message)

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Room not created",
                        "menu_item": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_400_BAD_REQUEST,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )



class MenuItemUpdateAPIView(generics.RetrieveUpdateAPIView):
    """
    Update menu item images
    """

    name = "menuitem-detail"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.MenuItemsSerializer
    parser_classes = (MultiPartParser, FormParser)
    queryset = models.MenuItem.objects.all()
    lookup_fields = ("pk",)

    def update(self, request, *args, **kwargs):
        """
        Update menu item with new images
        """
        files =[]
        menu = None

        menuitem_id = self.kwargs.get("pk")

        if  "images" in request.data:
            files = request.FILES.getlist("images")

        menuitem_id = self.kwargs.get("pk")
        instance = self.get_object()
        serializer_context = {
            "request": request,
        }
        if "description" in request.data:
            instance.description=request.data["description"]
            instance.save()

        if "menu" in request.data:
            menu = validate_menu(request.data["menu"])
            instance.menu=menu
            instance.save()

        serializer = serializers.MenuItemsSerializer(instance, context=serializer_context)
        if models.MenuItemImages.objects.filter(menu_item_id=menuitem_id).count() > 5:
            raise exceptions.ValidationError(
                "Not more than 5 profile pictures allowed. "
            )
        if files and len(files) > 5:
            raise exceptions.ValidationError("Not more than 5 images can be uploaded")
        else:
            uploaded_files = []
            for file in files:
                content = models.MenuItemImages.objects.create(
                    image=file,
                    menu_item=instance,
                    owner=request.user,
                    entity=request.user.entity
                )
                uploaded_files.append(content)

            instance.images.add(*uploaded_files)
            context = serializer.data
            context["images"] = [file.id for file in uploaded_files]

            return Response(
                data={
                    "response_code": 0,
                    "response_message": "Image uploaded succesfully",
                    "menu_item": serializer.data,
                },
                status=status.HTTP_200_OK,
            )
            # return Response(serializer.data)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj


class RoomCreateAPIView(generics.GenericAPIView):
    """
    Create new room
    """

    name = "room-create"
    permission_classes = (app_permissions.EntityEmployeePermission,)
    serializer_class = serializers.RoomSerializer
    parser_classes = (MultiPartParser, FormParser)

    def post(self, request):
        errors_messages=[]

        title = request.POST.get("title", "")
        if not title or title=="":
            raise exceptions.ValidationError("Room title is required")
        
        price = float(request.POST.get("price", 0.00))
        if not price or price==0.00:
            raise exceptions.ValidationError("Room price is required")
        
        occupancy = int(request.POST.get("occupancy", 0))
        if not occupancy or occupancy==0:
            raise exceptions.ValidationError("Room occupancy is required")
        
        is_available = request.POST.get("is_available", "")
        free_wifi = request.POST.get("free_wifi", "")
        free_parking = request.POST.get("free_parking", "")
        free_cancellation = request.POST.get("free_cancellation", "")


        employee=validate_employee(request.user)
        print("Employee", employee)
        print("Employee current branch", employee.current_branch)
        if not employee.current_branch:
            raise exceptions.ValidationError("employee details not updated")
        else:
            pass

        if (
                models.Room.objects.filter(
                    entity=request.user.entity,
                    branch=employee.current_branch,
                    title__icontains=title
                  
                ).count()
                > 0
            ):
                raise exceptions.ValidationError(
                    f"Room named {title} already exists at {employee.current_branch}")
        files = request.FILES.getlist("room_images")
        if files:
            request.data.pop("room_images")
            serializer_context = {
                "request": request,
            }

            serializer = serializers.RoomSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    branch=employee.current_branch,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    raise exceptions.ValidationError(exc)
                item = models.Room.objects.get(id=serializer.data["id"])
                errors_messages = []

                uploaded_files = []
                for file in files:
                    content = models.RoomImages.objects.create(
                        owner=request.user,
                        image=file,
                        room=item,
                        entity=request.user.entity,
                    )
                    uploaded_files.append(content)

                item.room_images.add(*uploaded_files)
                context = serializer.data
                context["room_images"] = [file.id for file in uploaded_files]

                errors_messages = []
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Room succesfully created",
                        "room": serializer.data,
                        "errors": errors_messages,
                    },
                    status=status.HTTP_201_CREATED,
                )
            else:
                default_errors = serializer.errors  # default errors dict
                errors_messages = []
                for field_name, field_errors in default_errors.items():
                    for field_error in field_errors:
                        error_message = "%s: %s" % (field_name, field_error)
                        errors_messages.append(error_message)

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Room not created",
                        "room": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_400_BAD_REQUEST,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:

            serializer_context = {
                "request": request,
            }

            serializer = serializers.RoomSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    branch=employee.current_branch,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    raise exceptions.ValidationError(
                        f"Room named {title} already exists"
                    )

                user_data = serializer.data
                # Retrieve user from database
                errors_messages = []
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Room succesfully created",
                        "room": serializer.data,
                        "errors": errors_messages,
                    },
                    status=status.HTTP_201_CREATED,
                )
            else:
                default_errors = serializer.errors  # default errors dict
                errors_messages = []
                for field_name, field_errors in default_errors.items():
                    for field_error in field_errors:
                        error_message = "%s: %s" % (field_name, field_error)
                        errors_messages.append(error_message)

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Room not created",
                        "room": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_400_BAD_REQUEST,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )


class RoomUpdateAPIView(generics.RetrieveUpdateAPIView):
    """
    Update menu item images
    """

    name = "branch-room-update"
    permission_classes = (app_permissions.EntityEmployeePermission,)
    serializer_class = serializers.RoomSerializer
    parser_classes = (MultiPartParser, FormParser)
    queryset = models.Room.objects.all()
    lookup_fields = ("pk",)

    def update(self, request, *args, **kwargs):
        """
        Update menu item with new images
        """
        price =0.00
        files=[]

        room_id = self.kwargs.get("pk")

        if  "room_images" in request.data:
            files = request.FILES.getlist("room_images")

        instance = self.get_object()

        if "price" in request.data and not request.data["price"]=="":
            price=float(request.data["price"])
            if price <=0.00:
                raise exceptions.ValidationError("Room price cannot be zero")
            else:
                instance.price=price
                instance.save()
        serializer_context = {
            "request": request,
        }

        if "free_cancellation" in request.data and not request.data["free_cancellation"]=="":
            instance.free_cancellation=request.data["free_cancellation"]
            instance.save()

        if "free_parking" in request.data and not request.data["free_parking"]=="":
            instance.free_parking=request.data["free_parking"]
            instance.save()

        if "free_breakfast" in request.data and not request.data["free_breakfast"]=="":
            instance.free_breakfast=request.data["free_breakfast"]
            instance.save()


        if "free_wifi" in request.data and not request.data["free_wifi"]=="":
            instance.free_wifi=request.data["free_wifi"]
            instance.save()

        if "description" in request.data and not request.data["description"]=="":
            instance.description=request.data["description"]
            instance.save()

        if "title" in request.data and not request.data["title"]=="":
            instance.title=request.data["title"]
            instance.save()


        serializer = serializers.RoomSerializer(instance, context=serializer_context)
        if models.RoomImages.objects.filter(room_id=room_id).count() > 5:
            raise exceptions.ValidationError(
                "Not more than 5 room pictures allowed. "
            )
        if files and len(files) > 5:
            raise exceptions.ValidationError("Not more than 5 images can be uploaded")
        else:
            uploaded_files = []
            for file in files:
                content = models.RoomImages.objects.create(
                    image=file,
                    room=instance,
                    owner=request.user,
                    entity=request.user.entity
                )
                uploaded_files.append(content)

            instance.room_images.add(*uploaded_files)
            context = serializer.data
            context["room_images"] = [file.id for file in uploaded_files]

            return Response(
                data={
                    "response_code": 0,
                    "response_message": "Room details updated succesfully",
                    "room": serializer.data,
                },
                status=status.HTTP_200_OK,
            )
            # return Response(serializer.data)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj



# What a Bar entity's staff may do (drinks, bar merchandise, tabs, supplies).
BAR_STAFF_ACTIONS = {
    "GetDrinks", "SaveDrink", "ReceiveDrinks", "CountDrink", "WasteDrink",
    "GetBarTabs", "OpenBarTab", "AddToBarTab", "VoidBarItem", "CloseBarTab", "CancelBarTab", "PayBarTab", "RefreshBarPayment",
    "SearchCatalogue", "GetSupplies", "GetSupplyMovements", "ReceiveSupplies", "UseSupplies", "CountSupplies", "UpdateSupply",
}
# Hotels: one bill per stay (restaurants/services/accommodation.py).
HOTEL_BILL_ACTIONS = {
    "GetHotelServices", "SaveHotelService", "GetInHouseStays", "AddStayCharge", "VoidStayCharge",
    "ChargeFoodToRoom", "ChargeTabToRoom", "RemoveFromRoom",
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def diningAPIView(request):
    """
    Dining service (restaurants/services/dining.py) — a restaurant is an entity
    of type Restaurant.
    Customers: GetRestaurants, GetRestaurantMenu, GetFoodDeliveryOptions,
      PlaceFoodOrder, PayFoodOrder, RefreshFoodPayment, GetMyFoodOrders, CancelMyFoodOrder.
    Restaurant staff (working in the restaurant): GetMyMenu, SaveMenuItem,
      SaveTable, GetRestaurantOrders, UpdateFoodOrderStatus, RecordFoodPayment.
    Delivery persons are assigned via logistics DispatchOrder {food_order, agent}.
    """
    from core.responses import custom_errors_response
    from restaurants.services import dining as d

    action = request.data.get("action")
    ok = lambda msg, data, key: custom_success_message(0, msg, data, key)
    fail = lambda msg, errors: custom_errors_response(1, msg, errors)

    # Writes made offline (services/diningOutbox): only from the business admin's device, and
    # sent only while the business has tokens (billing.services.offline_problem).
    if str(request.data.get("offline") or "").lower() in ("true", "1"):
        from billing.services import offline_problem

        problem = offline_problem(request.user, getattr(request.user, "entity", None), request.data.get("made_at"))
        if problem:
            return fail("Not sent", [problem])

    # ---- customers
    if action == "GetRestaurants":
        return ok("Restaurants", d.list_restaurants(request.data, request.user), "restaurants")
    if action == "GetRestaurantMenu":
        errors, menu = d.restaurant_menu(request.data.get("entity"), request)
        return fail("Menu not found", errors) if errors else ok("Menu", menu, "menu")
    if action == "GetFoodDeliveryOptions":
        from logistics.views import _option_out

        errors, options, kg = d.food_delivery_options({**request.data, "_user": request.user})
        if errors:
            return fail("No delivery options", errors)
        return ok("Delivery options", {"options": [_option_out(o) for o in options], "chargeable_weight_kg": str(kg)}, "delivery")
    if action == "PlaceFoodOrder":
        errors, order = d.place_order(request.data, request.user)
        return fail("Order not placed", errors) if errors else ok("Order placed", d.order_out(order, request), "food_order")
    if action == "PayFoodOrder":
        errors, payment = d.pay_mobile_money(request.data, request.user)
        if errors:
            return fail("Payment not started", errors)
        return ok("Check your phone to enter your PIN", {"reference": payment.reference_number, "status": payment.status}, "payment")
    if action == "RefreshFoodPayment":
        errors, payment = d.refresh_payment(request.data, request.user)
        if errors:
            return fail("Payment not found", errors)
        order = payment.food_order
        order.refresh_from_db()
        return ok("Payment", {"reference": payment.reference_number, "status": payment.status, "description": payment.description, "order": d.order_out(order, request)}, "payment")
    if action == "GetMyFoodOrders":
        return ok("Your orders", [d.order_out(o, request, for_customer=True) for o in d.my_orders(request.user)], "food_orders")
    if action == "CancelMyFoodOrder":
        errors, order = d.cancel_my_order(request.data, request.user)
        return fail("Not cancelled", errors) if errors else ok("Order cancelled", d.order_out(order, request), "food_order")

    # ---- custom recipes (customer side)
    from restaurants.services import recipes as rc

    if action == "GetRestaurantIngredients":
        return ok("Ingredients", rc.list_ingredients(request.data.get("entity")), "ingredients")
    if action == "RequestCustomRecipe":
        errors, recipe = rc.request_recipe(request.data, request.user)
        return fail("Request not sent", errors) if errors else ok("Request sent to the kitchen", rc.recipe_out(recipe), "recipe")
    if action == "GetMyCustomRecipes":
        return ok("Your custom recipes", [rc.recipe_out(r) for r in rc.my_recipes(request.user)], "recipes")
    if action == "CancelCustomRecipe":
        errors, recipe = rc.cancel_recipe(request.data, request.user)
        return fail("Not cancelled", errors) if errors else ok("Request cancelled", rc.recipe_out(recipe), "recipe")
    if action == "GetRecipeDeliveryOptions":
        from logistics.views import _option_out

        errors, options, kg = rc.recipe_delivery_options(request.data, request.user)
        if errors:
            return fail("No delivery options", errors)
        return ok("Delivery options", {"options": [_option_out(o) for o in options], "chargeable_weight_kg": str(kg)}, "delivery")
    if action == "AcceptRecipeQuote":
        errors, recipe, order = rc.accept_quote(request.data, request.user)
        if errors:
            return fail("Not accepted", errors)
        return ok("Order placed", {"recipe": rc.recipe_out(recipe), "food_order": d.order_out(order, request)}, "accepted")

    # ---- accommodation, hotels only (services/accommodation.py): guests
    from restaurants.services import accommodation as acc

    if action == "GetHotelRooms":
        errors, out = acc.hotel_rooms(request.data, request)
        return fail("Rooms not found", errors) if errors else ok("Rooms", out, "hotel_rooms")
    if action == "BookRoom":
        errors, booking = acc.book_room(request.data, request.user)
        return fail("Room not booked", errors) if errors else ok("Room booked", acc.booking_out(booking, request), "room_booking")
    if action == "GetMyRoomBookings":
        return ok("Bookings", [acc.booking_out(x, request) for x in acc.my_bookings(request.user)], "room_bookings")
    if action == "CancelMyRoomBooking":
        errors, booking = acc.cancel_my_booking(request.data, request.user)
        return fail("Booking not cancelled", errors) if errors else ok("Booking cancelled", acc.booking_out(booking, request), "room_booking")
    if action in ("PayRoomBooking", "RefreshRoomPayment"):
        errors, payment = (acc.pay_mobile_money if action == "PayRoomBooking" else acc.refresh_payment)(request.data, request.user)
        if errors:
            return fail("Payment not started" if action == "PayRoomBooking" else "Payment not found", errors)
        payment.booking.refresh_from_db()
        return ok("Check your phone" if action == "PayRoomBooking" else "Payment", {
            "reference": payment.reference_number, "status": payment.status, "description": payment.description,
            "booking": acc.booking_out(payment.booking, request),
        }, "payment")

    # ---- staff. Bar ⊂ Restaurant ⊂ Hotel: a Bar gets drinks, bar merchandise, tabs
    # and supplies only; a Restaurant adds food; a Hotel adds rooms, services and the
    # guest's one bill.
    if not d.is_bar_staff(request.user):
        return fail("Not a restaurant", ["Switch to your restaurant, bar or hotel to manage it"])
    if not d.is_restaurant_staff(request.user) and action not in BAR_STAFF_ACTIONS:
        return fail("Not for bars", ["Bars sell drinks and other bar items. Food, tables and rooms are for restaurants and hotels."])

    # ---- the guest's one bill (folio), hotels only: services, food and drinks on the room
    if action in HOTEL_BILL_ACTIONS:
        if not acc.is_hotel_staff(request.user):
            return fail("Not a hotel", ["Room bills are for hotels. Switch to your hotel to manage them."])
        if action == "GetHotelServices":
            return ok("Services", [acc.service_out(x) for x in acc.list_services(request.user)], "services")
        if action == "SaveHotelService":
            errors, svc = acc.save_service(request.data, request.user)
            return fail("Service not saved", errors) if errors else ok("Service saved", acc.service_out(svc), "service")
        if action == "GetInHouseStays":
            return ok("In house", [acc.booking_out(x, request) for x in acc.in_house_stays(request.user)], "room_bookings")
        writes = {
            "AddStayCharge": acc.add_charge, "VoidStayCharge": acc.void_charge, "ChargeFoodToRoom": acc.charge_food_to_room,
            "ChargeTabToRoom": acc.charge_tab_to_room, "RemoveFromRoom": acc.remove_from_room,
        }
        errors, booking = writes[action](request.data, request.user)
        return fail("Bill not updated", errors) if errors else ok("Bill updated", acc.booking_out(booking, request), "room_booking")

    # ---- accommodation, hotels only: staff (a restaurant has no rooms)
    if action in ("GetRooms", "SaveRoom", "GetRoomBookings", "UpdateRoomBooking", "RecordRoomPayment"):
        if not acc.is_hotel_staff(request.user):
            return fail("Not a hotel", ["Rooms and stays are for hotels. Switch to your hotel to manage them."])
        if action == "GetRooms":
            return ok("Rooms", [acc.room_out(r, request) for r in acc.list_rooms(request.user)], "rooms")
        if action == "SaveRoom":
            errors, room = acc.save_room(request.data, request.FILES, request.user)
            return fail("Room not saved", errors) if errors else ok("Room saved", acc.room_out(room, request), "room")
        if action == "GetRoomBookings":
            return ok("Bookings", [acc.booking_out(x, request) for x in acc.hotel_bookings(request.data, request.user)], "room_bookings")
        errors, booking = (acc.update_booking if action == "UpdateRoomBooking" else acc.record_payment)(request.data, request.user)
        return fail("Booking not updated", errors) if errors else ok("Booking updated", acc.booking_out(booking, request), "room_booking")
    if action == "GetMyMenu":
        errors, menu = d.restaurant_menu(request.user.entity_id, request, staff=True)
        return fail("Menu not found", errors) if errors else ok("Menu", menu, "menu")
    if action == "SaveMenuItem":
        errors, item = d.save_menu_item(request.data, request.FILES, request.user)
        return fail("Dish not saved", errors) if errors else ok("Dish saved", d.menu_item_out(item, request), "menu_item")
    if action == "SaveTable":
        errors, table = d.save_table(request.data, request.user)
        return fail("Table not saved", errors) if errors else ok("Table saved", d.table_out(table), "table")
    if action == "GetRestaurantOrders":
        return ok("Orders", [d.order_out(o, request) for o in d.restaurant_orders(request.data, request.user)], "food_orders")
    if action == "UpdateFoodOrderStatus":
        errors, order = d.update_status(request.data, request.user)
        return fail("Status not changed", errors) if errors else ok("Order updated", d.order_out(order, request), "food_order")
    if action == "GetMyIngredients":
        return ok("Ingredients", rc.list_ingredients(request.user.entity_id, staff=True), "ingredients")
    if action == "ImportStarterIngredients":
        errors, added = rc.import_starter_ingredients(request.user)
        if errors:
            return fail("Nothing imported", errors)
        return ok(f"{added} ingredient{'s' if added != 1 else ''} added", rc.list_ingredients(request.user.entity_id, staff=True), "ingredients")
    if action == "SaveIngredient":
        errors, item = rc.save_ingredient(request.data, request.user)
        return fail("Ingredient not saved", errors) if errors else ok("Ingredient saved", rc.ingredient_out(item), "ingredient")
    if action == "GetRecipeRequests":
        return ok("Custom recipe requests", [rc.recipe_out(r, for_customer=False) for r in rc.restaurant_recipes(request.data, request.user)], "recipes")
    if action == "QuoteCustomRecipe":
        errors, recipe = rc.quote_recipe(request.data, request.user)
        return fail("Not priced", errors) if errors else ok("Price sent to the customer", rc.recipe_out(recipe), "recipe")
    if action == "DeclineCustomRecipe":
        errors, recipe = rc.decline_recipe(request.data, request.user)
        return fail("Not declined", errors) if errors else ok("Request declined", rc.recipe_out(recipe), "recipe")
    # ---- drinks (bar): bottles & tots, bar tabs
    from restaurants.services import bar as b
    from restaurants.services import supplies as sp

    if action == "GetDrinks":
        return ok("Drinks", [b.drink_out(x) for x in b.list_drinks(request.user)], "drinks")
    drink_writes = {"SaveDrink": b.save_drink, "ReceiveDrinks": b.receive_drinks, "CountDrink": b.count_drink, "WasteDrink": b.waste_drink}
    if action in drink_writes:
        errors, drink = drink_writes[action](request.data, request.user)
        return fail("Not saved", errors) if errors else ok("Saved", b.drink_out(drink), "drink")
    if action == "GetBarTabs":
        return ok("Tabs", [b.tab_out(t) for t in b.list_tabs(request.data, request.user)], "tabs")
    tab_writes = {"OpenBarTab": b.open_tab, "AddToBarTab": b.add_to_tab, "VoidBarItem": b.void_item, "CloseBarTab": b.close_tab, "CancelBarTab": b.cancel_tab}
    if action in tab_writes:
        errors, tab = tab_writes[action](request.data, request.user)
        return fail("Not saved", errors) if errors else ok("Saved", b.tab_out(tab), "tab")
    if action == "PayBarTab":
        errors, tab, payment = b.pay_tab(request.data, request.user)
        if errors:
            return fail("Payment not taken", errors)
        if payment:
            return ok("Check the customer's phone for the mobile money prompt", {"tab": b.tab_out(tab), "reference": payment.reference_number}, "payment")
        return ok("Payment recorded", {"tab": b.tab_out(tab), "reference": None}, "payment")
    if action == "RefreshBarPayment":
        errors, payment = b.refresh_tab_payment(request.data, request.user)
        if errors:
            return fail("Payment not found", errors)
        return ok("Payment", {"status": payment.status, "description": payment.desc, "tab": b.tab_out(payment.bar_inventory_order)}, "payment")

    # ---- supplies (food stock, cleaning, utilities, packaging)
    if action == "SearchCatalogue":
        return ok("Products", sp.search_catalogue(request.data.get("q")), "products")
    if action == "GetSupplies":
        return ok("Stock", [sp.stock_out(x) for x in sp.list_supplies(request.user)], "supplies")
    if action == "GetSupplyMovements":
        return ok("Movements", [sp.movement_out(m) for m in sp.movements(request.data, request.user)], "movements")
    supply_writes = {"ReceiveSupplies": sp.receive, "UseSupplies": sp.use, "CountSupplies": sp.count, "UpdateSupply": sp.update_item}
    if action in supply_writes:
        errors, stock = supply_writes[action](request.data, request.user)
        return fail("Not saved", errors) if errors else ok("Saved", sp.stock_out(stock), "supply")

    # ---- walk-in customers at the counter: food and drinks on one pad (services/qr_menu.py)
    if action in ("GetWalkInMenu", "PlaceWalkInOrder", "GetWalkInOrder", "PayWalkInOrder", "RefreshWalkInPayment"):
        from restaurants.services import qr_menu as qm

        if not d.is_restaurant_staff(request.user):
            return fail("Not allowed", ["Switch to your restaurant to serve walk-in customers"])
        entity = request.user.entity
        if action == "GetWalkInMenu":
            errors, menu = qm.menu(str(entity.id), None, request)
            if not errors:
                menu["tables"] = [d.table_out(t) for t in models.Table.objects.filter(entity=entity).order_by("title")]
            return fail("Menu not found", errors) if errors else ok("Menu", menu, "menu")
        if action == "PlaceWalkInOrder":
            errors, token = qm.place(request.data, entity, request.user)
            if errors:
                return fail("Order not placed", errors)
        else:
            token = request.data.get("token")
        payment = None
        if action in ("PayWalkInOrder", "RefreshWalkInPayment"):
            errors, payment = (qm.staff_pay if action == "PayWalkInOrder" else qm.staff_refresh)(request.data, request.user)
            if errors:
                return fail("Payment not taken", errors)
        errors, out = qm.status(token, entity)
        if not errors and payment:
            out["payment"] = payment
        return fail("Order not found", errors) if errors else ok("Order", out, "order")

    if action == "RecordFoodPayment":
        errors, order = d.record_cash(request.data, request.user)
        return fail("Payment not recorded", errors) if errors else ok("Payment recorded", d.order_out(order, request), "food_order")
    raise exceptions.ValidationError(f"Action {action} is unknown")


class GuestMenuThrottle(AnonRateThrottle):
    """The QR menu is open to guests: cap requests per address."""

    rate = "90/min"


class GuestOrderThrottle(AnonRateThrottle):
    """Placing orders / asking for payment prompts from the QR menu."""

    scope = "guest_order"
    rate = "12/min"

    def allow_request(self, request, view):
        if request.data.get("action") not in ("PlaceOrder", "PayOrder"):
            return True
        return super().allow_request(request, view)


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
@throttle_classes([GuestMenuThrottle, GuestOrderThrottle])
def publicMenuAPIView(request):
    """
    The page a restaurant's QR code opens (no sign-in) — services/qr_menu.py.
    GetMenu {entity, table?} · PlaceOrder {entity, table?, service, customer_name,
    customer_phone, notes, items[{menu_item, quantity}], drinks[{drink, unit, quantity}]}
    · GetOrder {token} · PayOrder {token, bill, mobile_money_phone} · RefreshPayment {token, reference}
    """
    from core.responses import custom_errors_response
    from restaurants.services import qr_menu as qm

    action = request.data.get("action")
    ok = lambda msg, data, key: custom_success_message(0, msg, data, key)
    fail = lambda msg, errors: custom_errors_response(1, msg, errors)

    if action == "GetMenu":
        errors, menu = qm.menu(request.data.get("entity"), request.data.get("table"), request)
        return fail("Menu not found", errors) if errors else ok("Menu", menu, "menu")
    if action == "PlaceOrder":
        entity = qm.restaurant(request.data.get("entity"))
        if not entity:
            return fail("Order not placed", ["Restaurant not found"])
        errors, token = qm.place(request.data, entity, None)
        if errors:
            return fail("Order not placed", errors)
        errors, out = qm.status(token)
        return fail("Order not found", errors) if errors else ok("Order placed", out, "order")
    if action == "GetOrder":
        errors, out = qm.status(request.data.get("token"))
        return fail("Order not found", errors) if errors else ok("Order", out, "order")
    if action == "PayOrder":
        errors, payment = qm.guest_pay(request.data)
        return fail("Payment not started", errors) if errors else ok("Check your phone", payment, "payment")
    if action == "RefreshPayment":
        errors, payment = qm.guest_refresh_payment(request.data)
        return fail("Payment not found", errors) if errors else ok("Payment", payment, "payment")
    raise exceptions.ValidationError(f"Action {action} is unknown")
