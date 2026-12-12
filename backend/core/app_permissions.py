from distutils import errors
from rest_framework import permissions
from rest_framework import exceptions, status
from rest_framework.exceptions import NotAuthenticated, NotAcceptable
from django.shortcuts import get_object_or_404
from authentication.models import Profiles
from rest_framework.response import Response
from employees.models import Employees
from utils.logging import create_log


from rest_framework import permissions
from rest_framework import exceptions
from employees.models import Employees
from subscriptions.models import Subscription
from django.utils import timezone
from core.responses import custom_error_response
from core import access


class EntitySubscriptionPermission(permissions.BasePermission):
    """May this business work today? WaziPOS Tokens (billing/services.can_operate):
    old subscription, free month, set-up / awaiting approval, or token balance."""

    def has_permission(self, request, view):
        if not request.user.is_authenticated:
            raise exceptions.ValidationError("Please log in")
        if request.user.is_superuser:
            return True
        entity = request.user.entity
        try:
            from billing.services import can_operate, reason_for

            ok, reason = can_operate(entity)
            # Staff get a polite "contact your business admin"; owners/admins the full reason.
            reason = reason_for(request.user, entity, reason)
        except Exception:
            ok = Subscription.objects.filter(entity=entity, end_date__gte=timezone.now()).exists()
            reason = f"{getattr(entity, 'title', 'This business')} has no active subscription"
        if ok:
            return True
        raise exceptions.ValidationError(reason)




# from authentication.models import Entity,  Subscriptions
from employees.serializers import Users
# from payments.models import Subscriptions


class MedicineRolesOnly(permissions.BasePermission):
    """Clinical staff roles, held in the business the user is working in now."""

    def has_permission(self, request, view):
        allowed_roles = ["PharmaceuticalRetailerPharmaceuticalTechnologist",
                         "ClinicNurse", "PharmaceuticalRetailerNurse"]
        if not request.user.is_authenticated:
            raise exceptions.ValidationError("Not authenticated")
        if access.holds_any(request.user, allowed_roles):
            return True
        raise exceptions.ValidationError("Not authorized to carry out this operation")


class PharmacyRolesOnly(permissions.BasePermission):
    """Only employees whose facilities are either clinics or hospitals"""

    def has_permission(self, request, view):
        roles = []
        role = "PHARMACY"
        if request.user.is_authenticated:
            if Profiles.objects.filter(owner=request.user).count() > 0:
                profile = Profiles.objects.filter(owner=request.user).first()
                print(profile)
                if profile:
                    for x in profile.roles.all():
                        roles.append(x.title)
                        print(roles)
                    if role not in roles:
                        raise exceptions.ValidationError(
                            "You are not permitted to access this service"
                        )

                    else:
                        return True
            else:
                raise exceptions.ValidationError("No profile")

        else:
            raise exceptions.ValidationError("Not authenticated")


class AdminsOnlyPermissions(permissions.BasePermission):
    """Allow selected array of roles to access a resource"""

    def has_permission(self, request, view):
        allowed_roles = [
            "GeneralDistributorSuperAdmin",
            "HospitalSuperAdmin",
            "RestaurantSuperAdmin",
            "HotelSuperAdmin",
            "GeneralRetailerSuperAdmin",
            "PharmaceuticalRetailerSuperAdmin",
            "AgrovetRetailerSuperAdmin",
            "BoutiqueSuperAdmin",
            "GrocerySuperAdmin",
            "DispensarySuperAdmin",
            "ClinicSuperAdmin",
            "GeneralWholesalerSuperAdmin",
            "PharmaceuticalWholesalerSuperAdmin",
            "AgrovetWholesalerSuperAdmin",
            "AgrovetDistributorSuperAdmin",
            "AgrovetManufacturerSuperAdmin",
            "PharmaceuticalDistributorSuperAdmin",
            "PharmaceuticalManufacturerSuperAdmin",
            "GeneralManufacturerSuperAdmin",
            "PublisherSuperAdmin",
            "Admin",
            "TransportSuperAdmin",
            "RealtySuperAdmin",
            # Sacco owners manage the sacco's payout account (where members pay).
            "SaccoSuperAdmin",
        ]
        user = request.user
        if not user or not user.is_authenticated:
            raise exceptions.ValidationError("Please log in")
        # WaziPOS staff, or the admin of the business they are working in now. Roles from
        # their other businesses don't count, and a SuperAdmin role must match this
        # business's type (core/access.py).
        if access.is_platform_admin(user) or access.holds_any(user, allowed_roles):
            return True
        raise exceptions.ValidationError(["Not authorized"])


class MedicsOnlyPermissions(permissions.BasePermission):
    """Allow selected array of roles to access a resource"""

    def has_permission(self, request, view):
        allowed_roles = ["PHARMACY_SUPER_ADMIN", "MEDICINE"]
        if not request.user.is_authenticated:
            raise exceptions.ValidationError("Please log in")
        if access.holds_any(request.user, allowed_roles):
            return True
        raise exceptions.ValidationError("Not authorized")


class VerifiedEntitiesPermissions(permissions.BasePermission):
    """Allow selected only verified companies"""

    def has_permission(self, request, view):

        if request.user.is_authenticated:
            if request.user.entity.is_verified:
                return True
            else:
                raise exceptions.ValidationError(
                    f"{ request.user.entity.title} IS NOT VERIFIED"
                )

        else:
            raise exceptions.ValidationError("Please log in")


class RetailPharmacyUsersOnly(permissions.BasePermission):
    """Only employees whose facilities are either clinics or hospitals"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            return request.user.entity.company_type == "RETAIL"
        else:
            raise exceptions.ValidationError("Retail pharmacy users only")


class DistributorEmployeesOnlyPermission(permissions.BasePermission):
    """Only employees whose entities are distributors"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.entity.company_type == "DISTRIBUTOR":
                return True
            else:
                raise NotAcceptable("Not permitted")


class ManufacturerEmployeesOnlyPermission(permissions.BasePermission):
    """Only employees whose entities are manufacturers"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.entity.company_type == "MANUFACTURER":
                return True
            else:
                raise NotAcceptable("Not permitted")


class ClinicUsersOnlyPermission(permissions.BasePermission):
    """Only employees whose facilities are either clinics or hospitals"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.entity.company_type == "RETAILER":
                return True
            elif request.user.entity.company_type == "CLINIC":
                return True
            else:
                raise NotAcceptable("Hospital employees only")


class EntityAdministratorPermission(permissions.BasePermission):
    """Entity administrator permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            return request.user.is_administrator
        else:
            raise NotAcceptable("Administrators only")


class EntitySuperintendentPermission(permissions.BasePermission):
    """Entity superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            print(request.user.role)
            return request.user.is_pharmacist and request.user.is_superintendent
        else:
            raise NotAcceptable("Superintendents only")


class ClinicSuperintendentPermission(permissions.BasePermission):
    """Medical superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            print(request.user.role)
            return request.user.is_prescriber and request.user.is_superintendent
        else:
            raise NotAcceptable("Med Sups only")


class SubscribedOrStaffPermission(permissions.BasePermission):
    """Subscribed or Staff permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            print(request.user.entity.is_subscribed)

            if request.user.entity.is_subscribed or request.user.is_staff:
                return True
            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to view this content: admins or subscribed users only",
                    }
                )


class ConsultationPermission(permissions.BasePermission):
    """Permissions for users who can create consultations: doctors and clinical officers"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            user = request.user
            if not user.cadre:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not registered as a professional",
                    }
                )

            if user.cadre.cluster == "CONSULTATION":
                return True
            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to view this content",
                    }
                )


class NonProfessionalsPermission(permissions.BasePermission):
    """Only users not registered as professionals can access"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            if request.user.is_professional == False:
                return True
            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You have already created your professional profile in the system",
                    }
                )


class ProfessionalsOnlyPermission(permissions.BasePermission):
    """Only users registered as professionals can access"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            if request.user.is_professional == True:
                return True
            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You have not created your professional profile in the system",
                    }
                )


# class IsSubscribedPermission(permissions.BasePermission):
#     """Subscribed Only permissions"""

#     def has_permission(self, request, view):
#         if request.user.is_authenticated:

#             if (
#                 Subscriptions.objects.filter(
#                     entity=request.user.entity, is_active=True
#                 ).count()
#                 > 0
#             ):
#                 return True
#             else:
#                 raise exceptions.ValidationError(
#                     "You have company has no running subscription. Subscribe to continue using the service"
#                 )


class PharmacistPermission(permissions.BasePermission):
    """Pharmacist permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.cadre:
                if request.user.cadre.cluster == "PHARMACY":
                    return True
                else:
                    raise NotAcceptable(
                        "Pharmacists or Pharmaceutical Technologists only"
                    )
        else:
            raise NotAcceptable("Pharmacists only")


class PrescriberPermission(permissions.BasePermission):
    """Prescriber permissions: doctors and clinical officers"""

    def has_permission(self, request, view):
        errors = []
        if request.user.is_authenticated:
            if request.user.is_prescriber:
                if request.user.cadre.cluster == "CONSULTATION":
                    return True
                else:
                    errors.append("Prescribers only")
                    raise NotAcceptable(errors)
            else:
                errors.append("Permission denied")
                return Response(
                    data={
                        "errors": errors,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )


class IsMyEntityObjectPermission(permissions.BasePermission):
    """
    Object-level permission to only allow owners of an object to edit it.
    Assumes the model instance has an `owner` attribute.
    """

    def has_object_permission(self, request, view, obj):
        # Read permissions are allowed to any request,

        print(f"Hapa")
        return True


class MyCustomPermission(permissions.BasePermission):
    message = "You are not allowed here"

    def has_permission(self, request, view):
        return False


# class IsOwner(MyCustomPermission):
#     """
#     User can only access objects they are owner
#     """

#     def has_object_permission(self, request, view, obj):
#         # Read permissions are allowed to any request,
#         if request.user.is_authenticated:
#             print("objeee")
#             return obj.owner == request.user
#         else:
#             raise NotAcceptable("Please log in")


class IsOwner(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        if request.user.is_authenticated:
            print("objeee")
            return obj.owner == request.user
        else:
            raise NotAcceptable("Please log in")


class EntityObjectPermission(permissions.BasePermission):
    """
    User can only access objects for their entity
    """

    def has_object_permission(self, request, view, obj):
        if request.user.is_authenticated:
            if request.user.entity_id and getattr(obj, "entity_id", None) == request.user.entity_id:
                return True
            else:
                raise exceptions.ValidationError("Not authorized")

        else:
            raise exceptions.ValidationError("Please log in")


class ClientPermission(permissions.BasePermission):
    """Prescriber permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            return request.user.is_client
        else:
            raise NotAcceptable("Clients only")


class EntityEmployeePermission(permissions.BasePermission):
    """Entity employee permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if Employees.objects.filter(user=request.user, entity=request.user.entity, is_active='true').exists():
                return True
            else:
                return False
        else:
            raise NotAcceptable("Employees only")


class WholesaleEmployeesOnlyPermission(permissions.BasePermission):
    """Entity owner permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            return request.user.entity.company_type == "WHOLESALE"
        else:
            raise NotAcceptable("Wholesalers only")


class EntityOwnerPermission(permissions.BasePermission):
    """Entity owner permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            # print(f"User entity {request.user.id}")
            # print(f"Owner ID {request.user.entity.owner.id} ")
            if request.user.is_verified == "false":
                raise exceptions.ValidationError(
                    f'{request.user.first_name} is not verified')
            if request.user.entity.owner == request.user:

                return True
            else:
                raise NotAcceptable("Not authorized")

        else:
            raise NotAcceptable("Not authorized")


class CourierPermission(permissions.BasePermission):
    """Courier permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            return request.user.is_courier
        else:
            raise NotAcceptable("Couriers only")


class EntitySuperintendentPermission(permissions.BasePermission):
    """Entity Superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.is_superintendent:
                return True

            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to access this!",
                    }
                )
        else:
            raise NotAcceptable("Please log in")


class RetailSuperintendentPermission(permissions.BasePermission):
    """Retail Entity Superintendent permissions"""

    def has_object_permission(self, request, view, obj):
        if request.user.is_authenticated:
            if (
                request.user.is_superintendent
                and request.user.entity.company_type == "RetailPharmacy"
            ):
                return True

            else:
                return False
        else:
            raise NotAcceptable("Please log in")


class WholesaleSuperintendentPermission(permissions.BasePermission):
    """Wholesale Entity Superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if (
                request.user.is_superintendent
                and request.user.entity.company_type == "BulkPharmacy"
            ):
                return True

            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to access this!",
                    }
                )
        else:
            raise NotAcceptable(
                {"response_code": 1, "response_message": "Please log in"}
            )


class ClinicSuperintendentPermission(permissions.BasePermission):
    """Entity Superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:

            if (
                request.user.is_superintendent
                and request.user.entity.company_type == "Clinic"
            ):
                return True

            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to access this!",
                    }
                )
        else:
            raise NotAcceptable(
                {"response_code": 1, "response_message": "Please log in"}
            )


class PharmacySuperintendentPermission(permissions.BasePermission):
    """Entity Superintendent permissions"""

    def has_permission(self, request, view):
        if request.user.is_authenticated:
            if request.user.entity.company_type != "RetailPharmacy":
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to access this!",
                    }
                )

            if (
                request.user.is_superintendent
                and request.user.entity.company_type == "RetailPharmacy"
            ):
                return True
            else:
                raise NotAcceptable(
                    {
                        "response_code": 1,
                        "response_message": "You are not authorized to access this!",
                    }
                )
        else:
            raise NotAcceptable(
                {"response_code": 1, "response_message": "Please log in"}
            )

class AdminRoleOnly(permissions.BasePermission):
    """
    WaziPOS platform administrators only: is_staff or is_superuser. The "Admin"
    role alone does not count. Same rule as
    authentication.utils.admin_users.is_platform_admin.
    """

    message = "Only administrators can do this."

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            raise exceptions.ValidationError("Please log in")
        if user.is_staff or user.is_superuser:
            return True
        raise exceptions.ValidationError(["Only administrators can do this."])
