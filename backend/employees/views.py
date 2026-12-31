from django.db import transaction
from django.db.utils import IntegrityError
from django.http import request
from django.shortcuts import get_object_or_404, render
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from authentication.models import Departments, Profiles, Users
from core.views import EntitySafeViewMixin
from rest_framework import generics, permissions, status, exceptions
from rest_framework.response import Response
from core import app_permissions
from . import serializers, models, utils
from rest_framework.permissions import IsAuthenticated
from rest_framework.pagination import PageNumberPagination
from core.responses import custom_error_response, custom_success_message, custom_errors_response


@api_view(["POST"])
@permission_classes([app_permissions.AdminsOnlyPermissions])
def advertsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "CreateAdvert":
        utils.validate_adverts_data(request.data, request.user)

        product = utils.create_advert(request.data, request.user)
        if product:
            serializer = serializers.AdvertsSerializer(
                product, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Advert created successfully", serializer.data, 'advert'
            )
        else:
            return custom_error_response(1, "Advert could not be created")

    elif request.data["action"] == "GetAdverts":
        """Retrieve adverts for a particular entity"""
        designations = utils.get_entity_adverts(request.user)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(designations, request)
        serializer = serializers.AdvertsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "UpdateAdvert":
        designation = utils.update_advert(request.data, request.user)
        if designation:
            serializer = serializers.AdvertsSerializer(
                designation, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Advert updated successfully", serializer.data, 'designation'
            )
        else:
            return custom_error_response(1, "Advert could not be updated")
            
    elif request.data["action"] == "AdvertDetails":
        advert = None
        try:
            advert_id = request.data["advert_id"]
            if models.Adverts.objects.filter(id=advert_id).exists():
                advert = models.Adverts.objects.filter(
                    id=advert_id).first()
                serializer = serializers.AdvertsSerializer(
                    advert, many=False, context={"request": request}
                )
                return custom_success_message(
                    0, "Advert retrieved successfully", serializer.data, 'advert'
                )
            else:
                return custom_error_response(
                    1, "Advert could not be retrieved"
                )
        except KeyError:
            raise exceptions.ValidationError("Advert ID are required")

    else:
        raise exceptions.ValidationError(
            f'Action { request.data["action"]} is unknown')


@api_view(["POST"])
@permission_classes([app_permissions.EntityOwnerPermission])
def designationsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "CreateDesignation":
        utils.validate_designation_data(request.data, request.user)

        product = utils.create_designation(request.data, request.user)
        if product:
            serializer = serializers.DesignationsSerializer(
                product, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Employee created successfully", serializer.data, 'employee'
            )
        else:
            return custom_error_response(1, "Employee could not be created")

    elif request.data["action"] == "EntityDesignations":
        """Retrieve designations for a particular entity"""
        designations = utils.get_entity_designations(request.user)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(designations, request)
        serializer = serializers.DesignationsSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "UpdateDesignation":
        designation = utils.update_designation(request.data, request.user)
        if designation:
            serializer = serializers.DesignationsSerializer(
                designation, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Designation updated successfully", serializer.data, 'designation'
            )
        else:
            return custom_error_response(1, "Designation could not be updated")
            
    elif request.data["action"] == "DesignationDetails":
        designation = None
        try:
            designation_id = request.data["designation_id"]
            if models.Designations.objects.filter(id=designation_id).exists():
                designation = models.Designations.objects.filter(
                    id=designation_id).first()
                serializer = serializers.DesignationsSerializer(
                    designation, many=False, context={"request": request}
                )
                return custom_success_message(
                    0, "Designation retrieved successfully", serializer.data, 'designation'
                )
            else:
                return custom_error_response(
                    1, "Desigantion could not be retrieved"
                )
        except KeyError:
            raise exceptions.ValidationError("Designation ID are required")

    else:
        raise exceptions.ValidationError(
            f'Action { request.data["action"]} is unknown')


def _visible_employees(user):
    """Staff records the user may open: their current business's (salaries included),
    their own, or any for platform admins (core/access.py)."""
    from django.db.models import Q
    from core.access import is_platform_admin

    if is_platform_admin(user):
        return models.Employees.objects.all()
    return models.Employees.objects.filter(Q(entity_id=user.entity_id) | Q(user=user))


@api_view(["POST"])
@permission_classes([app_permissions.AdminsOnlyPermissions])
def employeesAdminAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "CreateEmployee":
        # Staff join the signed-in user's entity: only that entity's super admin
        # (or a platform admin) may add them — never an agent.
        from authentication.utils.admin_users import can_add_employees

        if not can_add_employees(request.user, request.user.entity):
            return custom_errors_response(
                1, "Employee could not be created",
                ["Only the business's super admin can add employees to it"],
            )
        errors = []
        errors = utils.validate_employee_data(request.data, request.user)
        # Employees are paid (sales commission, deliveries) into a USER payout
        # account: one is set up with the employee unless they already have one.
        from payments.models import UserPayoutAccounts
        from payments.utils import admin_payout_accounts as pa

        person = Users.objects.filter(id=(request.data.get("employee_details") or {}).get("user_id") or None).first()
        payout_details = dict(request.data.get("payout_account_details") or {})
        payout_details.pop("is_verified", None)
        if person and not errors:
            has_account = UserPayoutAccounts.objects.filter(user=person, is_active="true").exists()
            if payout_details:
                payout_errors, _ = pa._validate(payout_details, owner_user=person)
                errors += [f"Payout account: {e}" for e in payout_errors]
            elif not has_account:
                errors.append("Add the employee's payout account (where their commission and pay go)")

        if len(errors) > 0:
            return custom_errors_response(
                1, "Employee could not be created", errors
            )
        else:
            with transaction.atomic():
                employee = utils.create_employee(request.data, request.user)
                if employee and payout_details:
                    payout_errors, _ = pa.save_user_payout_account({"payout_account_details": payout_details}, employee.user)
                    if payout_errors:
                        transaction.set_rollback(True)
                        return custom_errors_response(1, "Employee could not be created", [f"Payout account: {e}" for e in payout_errors])
            if employee:
                serializer = serializers.EmployeesSerializer(
                    employee, many=False, context={"request": request}
                )
                return custom_success_message(
                    0, "Employee created successfully", serializer.data, 'employee'
                )
            else:
                return custom_error_response(1, "Employee could not be created")
                
    elif request.data["action"] == "CreateCorporateEmployee":
        errors, employee = utils.create_corporate_employee(request.data, request.user)
        if employee:
            serializer = serializers.EmployeesSerializer(
                employee, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Employee created successfully", serializer.data, 'employee'
            )
        else:
            return custom_errors_response(
                1, "Employee could not be created", errors
            )

    # 🌟 UPDATED: Delivery Persons now fetched from Employees
    elif request.data["action"] == "GetEntityDeliveryPersons":
        """Retrieve delivery staff for a particular entity"""
        
        entity_id = request.data.get("entity")
        from core.access import can_manage_entity

        if not can_manage_entity(request.user, entity_id):
            raise exceptions.PermissionDenied("You can't see this business's staff")

        # We query the Employees model directly using the new can_deliver flag
        employees = models.Employees.objects.filter(
            entity_id=entity_id,
            can_deliver=True,
            is_active="true"
        )

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(employees, request)
        serializer = serializers.EmployeesSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)

    elif request.data["action"] == "GetAllEmployees":
        """Retrieve all employees"""

        employees = utils.get_all_employees(request.user, request.data)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(employees, request)
        serializer = serializers.EmployeesSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
        
    elif request.data["action"] == "RetrieveEntityEmployees":
        """Retrieve employees for a particular entity"""
        employees = utils.get_entity_employees(request.user, request.data)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(employees, request)
        serializer = serializers.EmployeesSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
        
    elif request.data["action"] == "RetrieveEntityEmployeesById":
        """Retrieve employees for a particular entity by ID"""
        from core.access import can_manage_entity

        if not can_manage_entity(request.user, request.data.get("entity")):
            raise exceptions.PermissionDenied("You can't see this business's staff")
        employees = utils.get_entity_employees_by_id(request.data)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(employees, request)
        serializer = serializers.EmployeesSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
        
    elif request.data["action"] == "RetrieveOwnedEmployees":
        """Retrieve employees for a particular user"""
        employees = utils.get_owned_employees(request.user)

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(employees, request)
        serializer = serializers.EmployeesSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
        
    elif request.data["action"] == "UpdateEmployee":
        errors, employee = utils.update_employee(request.data, request.user)
        if employee:
            serializer = serializers.EmployeesSerializer(
                employee, many=False, context={"request": request}
            )
            return custom_success_message(
                0, "Employee updated successfully", serializer.data, 'employee'
            )
        else:
            return custom_errors_response(1, "Employee could not be updated", errors)
            
    elif request.data["action"] == "EmployeeDetails":
        employee = None
        try:
            employee_id = request.data["employee"]
            if employee_id:
                if _visible_employees(request.user).filter(id=employee_id).exists():
                    employee = _visible_employees(request.user).filter(
                        id=employee_id).first()
                    serializer = serializers.EmployeesSerializer(
                        employee, many=False, context={"request": request}
                    )
                    return custom_success_message(
                        0, "Employee retrieved successfully", serializer.data, 'employee'
                    )
                else:
                    return custom_error_response(
                        1, "No employee exists for supplied ID"
                    )
        except KeyError:
            raise exceptions.ValidationError("Employee ID are required")
    
    else:
        raise exceptions.ValidationError(
            f'Action { request.data["action"]} is unknown')


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def employeesJointAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "EmployeeDetails":
        employee = None
        try:
            employee_id = request.data["employee"]
            if _visible_employees(request.user).filter(id=employee_id).exists():
                employee = _visible_employees(request.user).filter(
                    id=employee_id).first()
                serializer = serializers.EmployeesSerializer(
                    employee, many=False, context={"request": request}
                )
                return custom_success_message(
                    0, "Employee retrieved successfully", serializer.data, 'employee'
                )
            else:
                return custom_error_response(
                    1, "Employee could not be retrieved"
                )
        except KeyError:
            raise exceptions.ValidationError("Employee ID are required")
            
    elif request.data["action"] == "CurrentUserEmployment":
        employee = None
        try:
            if models.Employees.objects.filter(user=request.user, is_active='true').exists():
                employee = models.Employees.objects.filter(
                    user=request.user, is_active='true').first()
                serializer = serializers.EmployeesSerializer(
                    employee, many=False, context={"request": request}
                )
                return custom_success_message(
                    0, f"You are an active employee at {request.user.entity.title}", serializer.data, 'employee'
                )
            else:
                return custom_error_response(
                    1, f"You are not actively employed currently."
                )
        except KeyError:
            raise exceptions.ValidationError("Employee ID are required")
            
    else:
        raise exceptions.ValidationError(
            f'Action { request.data["action"]} is unknown')


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def agentsOnlyAPIView(request):
    if not request.user.is_agent:
        raise exceptions.ValidationError("Not authorized")
    else:
        pass
        
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    # ... [rest of your agents logic] ...
    
    else:
        raise exceptions.ValidationError(
            f'Action { request.data["action"]} is unknown')

@api_view(["POST"])
@permission_classes([IsAuthenticated])
@parser_classes([JSONParser, MultiPartParser, FormParser])
def expressStaffAPIView(request):
    """Express "add a person" (employees/express.py). JSON, or multipart for SubmitExpressDetails."""
    from . import express as ex

    data = request.data
    if hasattr(data, "dict"):
        data = data.dict()
    action = str(data.get("action") or "")
    try:
        if action == "GetExpressOptions":
            return custom_success_message(0, "Options", ex.options(request.user, data, request), "options")
        if action == "SearchExpressEntities":
            return custom_success_message(0, "Businesses", ex.search_entities(request.user, data), "entities")
        if action == "GetExpressOnboardings":
            return custom_success_message(0, "Onboardings", ex.list_onboardings(request.user, data, request), "onboardings")
        if action == "CheckExpressId":
            return custom_success_message(0, "ID checked", ex.check_id(request.user, data, request), "onboarding")
        if action == "SubmitExpressDetails":
            return custom_success_message(0, "Code sent to the phone", ex.submit_details(request.user, data, request.FILES, request), "onboarding")
        if action == "ResendExpressCode":
            return custom_success_message(0, "A new code was sent", ex.resend_code(request.user, data, request), "onboarding")
        if action == "ConfirmExpressCode":
            return custom_success_message(0, "Phone confirmed — person added", ex.confirm_code(request.user, data, request), "onboarding")
        if action == "ReadExpressIdPhoto":
            return custom_success_message(0, "Photo read", ex.read_id_photo(request.user, data, request.FILES, request), "id_check")
        if action == "RetryExpressWallet":
            return custom_success_message(0, "Wallet", ex.retry_wallet(request.user, data, request), "onboarding")
        if action == "ResendExpressEmail":
            return custom_success_message(0, "Email link sent again", ex.resend_email(request.user, data, request), "onboarding")
        if action == "CancelExpressOnboarding":
            return custom_success_message(0, "Onboarding cancelled", ex.cancel(request.user, data, request), "onboarding")
    except ex.ExpressError as e:
        return custom_errors_response(1, e.message, e.errors)
    raise exceptions.ValidationError(f"Action {action} is unknown")

