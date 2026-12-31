from django.shortcuts import get_object_or_404
from payments.utils import user_account_payout_utils
from rest_framework.pagination import PageNumberPagination
from rest_framework import exceptions, permissions, generics, status
from intergrations.jambopay.jambopay_wallet import get_wallet_balance
from rest_framework_api_key.permissions import HasAPIKey
from rest_framework.filters import SearchFilter, OrderingFilter
from django.http import JsonResponse,HttpResponse
from rest_framework.decorators import (
    api_view,
    permission_classes,
    parser_classes,
    renderer_classes,
)
from core import app_permissions
from payments.utils import payment_utils, account_utils, admin_payout_accounts
from utils.logging import create_log

from intergrations.jambopay import integration_utils
from core.utils import send_sms
from decouple import config
from utils.logging import create_log

# from .serializers import AccountProviderSerializer, AccountProviderBranchSerializer, EntityAccountSerializer
from .validators import account_provider_validator, entity_account_validators
from core.responses import (
    custom_success_message,
    custom_error_response,
    custom_errors_response,
    custom_json_response,
)
from rest_framework.response import Response
from django.core.exceptions import ValidationError
from django.db import IntegrityError
from . import serializers, models
from rest_framework.parsers import MultiPartParser, FormParser
from core.responses import (
    custom_error_response,
    custom_success_message,
    custom_plain_response,
)
from core.app_permissions import AdminsOnlyPermissions
from .validators import quantity_discount_utils, price_discount_utils,payments_models_validators
from intergrations.jambopay import jambopay_wallet
from authentication.validators.authentication_models_validators import validate_entity

# Providers


# @api_view(["POST"])
# @permission_classes(
#     [
#         permissions.IsAuthenticated,
#     ]

# )
# def accountProvidersAPIView(request):
#     try:
#         action = request.data["action"]
#     except KeyError:
#         raise exceptions.ValidationError("Action is not supplied")
#     if request.data["action"] == "GetAccountProviders":
#         """Get all categories for users"""

#         account_providers = account_provider_validator.get_all_account_providers()
#         paginator = PageNumberPagination()
#         page = paginator.paginate_queryset(account_providers, request)
#         serializer = AccountProviderSerializer(
#             page, many=True, context={"request": request, "user": request.user}
#         )
#         return paginator.get_paginated_response(serializer.data)
#     elif request.data["action"] == "CreateAccountProviderBranch":
#         account_provider_validator.validate_account_provider_details(
#             request.data, request.user)

#         account_provider_branch = account_provider_validator.create_account_provider_branch(
#             request.data, request.user)
#         if account_provider_branch:
#             serializer = AccountProviderBranchSerializer(
#                 account_provider_branch, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0, "Account provider branch created successfully", serializer.data, 'account_provider_branch'
#             )

#         else:
#             return custom_error_response(1, "Account provider branch could not be created")
#     else:
#         raise exceptions.ValidationError(
#             f'Action { request.data["action"]} is unknown')


# Provider Branches
# @api_view(["POST"])
# @permission_classes(
#     [
#         permissions.IsAuthenticated,
#     ]

# )
# def accountProviderBranchesAPIView(request):
#     try:
#         action = request.data["action"]
#     except KeyError:
#         raise exceptions.ValidationError("Action is not supplied")
#     if request.data["action"] == "GetAccountProviderBranches":
#         """Get all branches for users"""

#         account_provider_branches = account_provider_validator.get_all_account_provider_branches(
#             request.data)
#         paginator = PageNumberPagination()
#         page = paginator.paginate_queryset(account_provider_branches, request)
#         serializer = AccountProviderBranchSerializer(
#             page, many=True, context={"request": request, "user": request.user}
#         )
#         return paginator.get_paginated_response(serializer.data)
#     elif request.data["action"] == "CreateAccountProviderBranch":
#         account_provider_validator.validate_account_provider_branch_details(
#             request.data, request.user)

#         account_provider_branch = account_provider_validator.create_account_provider_branch(
#             request.data, request.user)
#         if account_provider_branch:
#             serializer = AccountProviderBranchSerializer(
#                 account_provider_branch, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0, "Account provider branch created successfully", serializer.data, 'account_provider_branch'
#             )

#         else:
#             return custom_error_response(1, "Account provider branch could not be created")
#     elif request.data["action"] == "UpdateAccountProviderBranch":
#         account_provider_branch = account_provider_validator.validate_account_provider_branch_update_details(
#             request.data, request.user)

#         if account_provider_branch:
#             serializer = AccountProviderBranchSerializer(
#                 account_provider_branch, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0, "Account provider branch updated successfully", serializer.data, 'account_provider_branch'
#             )

#         else:
#             return custom_error_response(1, "Account provider branch could not be updated")
#     else:
#         raise exceptions.ValidationError(
#             f'Action { request.data["action"]} is unknown')


# Entity accounts
# @api_view(["POST"])
# @permission_classes(
#     [
#         permissions.IsAuthenticated,
#     ]

# )
# def entityAccountsAPIView(request):
#     try:
#         action = request.data["action"]
#     except KeyError:
#         raise exceptions.ValidationError("Action is not supplied")
#     if request.data["action"] == "GetEntityAccounts":
#         """Get entity accounts"""

#         entity_accounts = entity_account_validators.get_entity_accounts(
#             request.data, request.user)
#         paginator = PageNumberPagination()
#         page = paginator.paginate_queryset(entity_accounts, request)
#         serializer = EntityAccountSerializer(
#             page, many=True, context={"request": request, "user": request.user}
#         )
#         return paginator.get_paginated_response(serializer.data)
#     elif request.data["action"] == "CreateEntityAccount":
#         entity_account = entity_account_validators.validate_entity_account_details(
#             request.data, request.user)

#         if entity_account:
#             serializer = EntityAccountSerializer(
#                 entity_account, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0, "Entity account created successfully", serializer.data, 'entity_account'
#             )

#         else:
#             return custom_error_response(1, "Entity account could not be created")
#     elif request.data["action"] == "UpdateAccountProviderBranch":
#         account_provider_branch = account_provider_validator.validate_account_provider_branch_update_details(
#             request.data, request.user)

#         if account_provider_branch:
#             serializer = AccountProviderBranchSerializer(
#                 account_provider_branch, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0, "Account provider branch updated successfully", serializer.data, 'account_provider_branch'
#             )

#         else:
#             return custom_error_response(1, "Account provider branch could not be updated")
#     else:
#         raise exceptions.ValidationError(
#             f'Action { request.data["action"]} is unknown')


class PaymentMethodsImagesUploadAPIView(generics.RetrieveUpdateAPIView):
    """
    Update entity with banners
    """

    name = "entity-update"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.PaymentMethodsSerializer
    parser_classes = (MultiPartParser, FormParser)
    queryset = models.PaymentMethods.objects.all()
    lookup_fields = ("pk",)

    def update(self, request, *args, **kwargs):
        """
        Update entity with new images
        """
        files = request.FILES.getlist("images")
        instance = self.get_object()
        serializer_context = {
            "request": request,
        }
        serializer = serializers.PaymentMethodsSerializer(
            instance, context=serializer_context
        )
        if files:
            uploaded_files = []
            for file in files:
                content = models.PaymentMethodImages.objects.create(
                    owner=request.user,
                    image=file,
                    entity=request.user.entity,
                )
                uploaded_files.append(content)

            instance.images.add(*uploaded_files)
            context = serializer.data
            context["images"] = [file.id for file in uploaded_files]

        data = request.data
        return Response(serializer.data)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj


class PaymentMethodsCreateAPIView(generics.ListCreateAPIView):
    """
    Create paymentmethod
    """

    name = "paymentmethods-create"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.PaymentMethodsSerializer
    queryset = models.PaymentMethods.objects.all()

    def perform_create(self, serializer):
        try:
            user = self.request.user
            serializer.save(owner=user, entity_id=user.entity.id)
        except IntegrityError as e:
            raise exceptions.ValidationError("Error creating paymentmethod")

    def get_serializer_context(self):
        user_pk = self.request.user.id
        context = super(PaymentMethodsCreateAPIView, self).get_serializer_context()
        context.update(
            {
                "user_pk": user_pk,
            }
        )
        return context

    def perform_create(self, serializer):
        user = self.request.user
        serializer.save(owner=user, entity=user.entity)

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if serializer.is_valid():
            errors_messages = []
            self.perform_create(serializer)
            return Response(
                data={
                    "response_code": 0,
                    "response_message": "Payment method succesfully created",
                    "paymentmethod": serializer.data,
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
                    "response_message": "Payment method not created",
                    "paymentmethod": serializer.data,
                    "errors": errors_messages,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )


class PaymentMethodsDetailAPIView(generics.RetrieveUpdateAPIView):
    """
    PaymentMethods
    """

    name = "paymentmethods-detail"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.PaymentMethodsSerializer
    queryset = models.PaymentMethods.objects.all()
    lookup_fields = ("pk",)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj


class PaymentMethodsUpdate(generics.RetrieveUpdateAPIView):
    """
    PaymentMethods update
    """

    name = "paymentmethods-update"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.PaymentMethodsSerializer
    queryset = models.PaymentMethods.objects.all()
    lookup_fields = ("pk",)

    def update(self, request, *args, **kwargs):
        """
        Update coupon
        """
        data = request.data

        instance = self.get_object()
        serializer_context = {
            "request": request,
        }

        active = data.get("active")

        instance.active = active
        instance.save()

        serializer = serializers.PaymentMethodsSerializer(
            instance, context=serializer_context
        )
        return Response(serializer.data)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj


# Retailer price discounts


@api_view(["POST"])
@permission_classes([AdminsOnlyPermissions])
def priceDiscountsAdminAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetPriceDiscounts":
        """Get retailer price discounts"""

        retailer_price_discounts = price_discount_utils.get_retailer_price_discounts(
            request.user
        )
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(retailer_price_discounts, request)
        serializer = serializers.PriceDiscountsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "CreatePriceDiscount":
        price_discount = price_discount_utils.create_price_discount(
            request.data, request.user
        )

        if price_discount:
            serializer = serializers.PriceDiscountsSerializer(
                price_discount, many=False, context={"request": request}
            )
            return custom_success_message(
                0,
                "Price discount created successfully",
                serializer.data,
                "customer_order",
            )

        else:
            return custom_error_response(1, "Price dicount could not be created")

    elif request.data["action"] == "UpdatePriceDiscount":
        price_discount = price_discount_utils.update_price_discount(
            request.data, request.user
        )

        if price_discount:
            serializer = serializers.PriceDiscountsSerializer(
                price_discount, many=False, context={"request": request}
            )
            return custom_success_message(
                0,
                "Price discount updated successfully",
                serializer.data,
                "price_discount",
            )

        else:
            return custom_error_response(1, "Price dicount could not be created")

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')


# Retailer price discounts


@api_view(["POST"])
@permission_classes([AdminsOnlyPermissions])
def quantityDiscountsAdminAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetQuantityDiscounts":
        """Get retailer price discounts"""

        retailer_quantity_discounts = (
            quantity_discount_utils.get_retailer_quantity_discounts(request.user)
        )
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(retailer_quantity_discounts, request)
        serializer = serializers.QuantityDiscountsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "CreateQuantityDiscount":
        quantity_discount = quantity_discount_utils.create_quantity_discount(
            request.data, request.user
        )

        if quantity_discount:
            serializer = serializers.QuantityDiscountsSerializer(
                quantity_discount, many=False, context={"request": request}
            )
            return custom_success_message(
                0,
                "Quantity discount created successfully",
                serializer.data,
                "quantity_discount",
            )

        else:
            return custom_error_response(1, "Quantity dicount could not be created")

    elif request.data["action"] == "UpdateQuantityDiscount":
        quantity_discount = quantity_discount_utils.update_quantity_discount(
            request.data, request.user
        )

        if quantity_discount:
            serializer = serializers.QuantityDiscountsSerializer(
                quantity_discount, many=False, context={"request": request}
            )
            return custom_success_message(
                0,
                "Quantity discount updated successfully",
                serializer.data,
                "quantity_discount",
            )

        else:
            return custom_error_response(1, "Quantity discount could not be updated")

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')
    

# @api_view(["POST"])
# @permission_classes([permissions.AllowAny])
# def offlinePaymentsAPIView(request):
#     try:
#         action = request.data["action"]
#     except KeyError:
#         raise exceptions.ValidationError("Action is not supplied")

#     if request.data["action"] == "CreateOfflinePayment":
#         """CreateOfflinePayment"""
#         errors, offline_payment = payment_utils.create_offline_payment(request.data)
#         if offline_payment:
#             serializer = serializers.OfflinePaymentsSerializer(
#                 offline_payment, many=False, context={"request": request}
#             )
#             return custom_success_message(
#                 0,
#                 "Offline payment created successfully",
#                 serializer.data,
#                 "quantity_discount",
#             )
#         else:
#             return custom_errors_response(1, "Price dicount could not be created",errors)
  


#     else:
#         raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')

# REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
# @api_view(["POST","PUT","PATCH","GET"])
# # @permission_classes([permissions.AllowAny,])
# def offlinePaymentsAPIView(request):
#     create_log("error", request)
#     errors, offline_payment = payment_utils.create_offline_payment(request.data)
#     if offline_payment:
#         serializer = serializers.OfflinePaymentsSerializer(
#             offline_payment, many=False, context={"request": request}
#         )
#         return custom_success_message(
#             0,
#             "Offline payment created successfully",
#             serializer.data,
#             "quantity_discount",
#         )
#     else:
#         return custom_errors_response(1, "Offline payment could not be created",errors)
# END REPLACED

@api_view(["POST","PUT","PATCH"])
@permission_classes([permissions.AllowAny])
def offlinePaymentsAPIView(request):
    """JamboPay's offline payments callback: anyone can call it, only verified notices count (payments/utils/offline_callback.py)."""
    errors, offline_payment = payment_utils.create_offline_payment(request.data)
    if offline_payment:
        return custom_success_message(
            0,
            "Offline payment received",
            {"ref": offline_payment.ref, "status": offline_payment.status},
            "offline_payment",
        )
    else:
        return custom_errors_response(1, "Offline payment could not be created",errors)
    
@api_view(["POST"])
# @permission_classes([permissions.AllowAny,])
def peerToPeerPaymentsAPIView(request):
    create_log("error", request)
    errors, peer_to_peer_payment = payment_utils.create_peer_to_peer_payment(request.data)
    if peer_to_peer_payment:
        serializer = serializers.PeerToPeerPaymentsSerializer(
            peer_to_peer_payment, many=False, context={"request": request}
        )
        return custom_success_message(
            0,
            "Peer to peer payment created successfully",
            serializer.data,
            "peer_to_peer_payment",
        )
    else:
        return custom_errors_response(1, "Peer to peer payment could not be created",errors)

# Api for receiving and processing stk callbacks
@api_view(["POST"])
@permission_classes([permissions.AllowAny,])
def mpesaSTKPaymentsCallbackAPIView(request):
    create_log("error","Ok")
    create_log("error", request.data)
    return JsonResponse(
        {
            "response_code": 1,
            "response_message": "Ok",
          
        },
        status=status.HTTP_200_OK,
    )


@api_view(["POST"])
@permission_classes([permissions.AllowAny,])
def mpesaPaybillPaymentsValidationCallbackAPIView(request):
    """M-Pesa C2B validation for the WaziPOS paybill: accept (fares are matched on confirmation)."""
    if not _c2b_allowed(request):
        return JsonResponse({"ResultCode": "C2B00016", "ResultDesc": "Rejected"}, status=status.HTTP_200_OK)
    create_log("info", f"Paybill validation {request.data.get('TransID')} acc {request.data.get('BillRefNumber')}")
    return JsonResponse({"ResultCode": 0, "ResultDesc": "Accepted"}, status=status.HTTP_200_OK)


def _c2b_allowed(request):
    """Optional shared key on the registered C2B URLs (?key=MPESA_C2B_CALLBACK_KEY)."""
    from decouple import config as _cfg

    key = str(_cfg("MPESA_C2B_CALLBACK_KEY", default="") or "").strip()
    return not key or request.GET.get("key") == key


@api_view(["POST"])
@permission_classes([permissions.AllowAny,])
def mpesaPaybillPaymentsConfirmationCallbackAPIView(request):
    """
    M-Pesa C2B confirmation for the WaziPOS paybill. A payment whose account number is a
    vehicle collection account is a fare: recorded as an offline fare payment mapped to
    that vehicle (transport/utils/fare_payments.capture_paybill_payment).
    """
    if not _c2b_allowed(request):
        return JsonResponse({"ResultCode": "C2B00016", "ResultDesc": "Rejected"}, status=status.HTTP_200_OK)
    data = request.data if hasattr(request.data, "get") else {}
    try:
        from transport.utils.fare_payments import capture_paybill_payment

        payment = capture_paybill_payment(data)
        create_log("info", f"Paybill confirmation {data.get('TransID')}: {'fare ' + str(payment.vehicle) if payment else 'not a vehicle fare'}")
    except Exception as e:  # noqa: BLE001 - always acknowledge M-Pesa; investigate from the log
        create_log("error", f"Paybill confirmation {data.get('TransID')} not captured: {e}")
    return JsonResponse({"ResultCode": 0, "ResultDesc": "Accepted"}, status=status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def paymentMethodsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    if request.data["action"] == "GetSellerTakesMobileMoney":
        """{seller}: does this business take mobile money (an open business wallet)? Buyers and its own staff."""
        from authentication.models import Entities
        from core.shop_status import takes_mobile_money

        try:
            seller = Entities.objects.filter(id=request.data.get("seller") or None).first()
        except (ValueError, TypeError, ValidationError):
            seller = None
        if seller is None:
            return custom_errors_response(1, "Business not found", ["Business not found"])
        return custom_success_message(0, "Payment methods", {"takes_mobile_money": takes_mobile_money(seller)}, "seller")
    elif request.data["action"] == "GetCashlessPaymentMethods":
        """Get payment methods that exclude cash"""

        payment_methods = models.PaymentMethods.objects.all().exclude(is_offline="true")
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payment_methods, request)
        serializer = serializers.PaymentMethodsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAllPaymentMethods":
        """Get all payment methods"""

        payment_methods = models.PaymentMethods.objects.all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payment_methods, request)
        serializer = serializers.PaymentMethodsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAllowedPaymentMethods":
        """Get for PSPs where entity has a collection account"""
        allowed_payment_methods =[]
        if models.PaymentMethods.objects.filter(title="CASH").exists():
            cash =models.PaymentMethods.objects.filter(title="CASH").first()
            allowed_payment_methods.append(cash)

        # if  request.user.entity.administrator:
        if models.PayoutAccounts.objects.filter(entity=request.user.entity,is_active="true").exists():
            allowed_payment_methods = models.PaymentMethods.objects.all()
        # Mobile money only with an open business wallet, whatever the payout accounts say.
        from payments.utils.entity_wallets import takes_payments

        allowed_payment_methods = [m for m in allowed_payment_methods if str(m.title or "").strip().upper() != "MOBILE MONEY"]
        if takes_payments(request.user.entity):
            allowed_payment_methods += list(models.PaymentMethods.objects.filter(title__iexact="MOBILE MONEY"))
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(allowed_payment_methods, request)
        serializer = serializers.PaymentMethodsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')


@api_view(["POST"])
@permission_classes([AdminsOnlyPermissions])
def paymentProvidersAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "CreatePaymentServiceProviderProfile":
        """Create jambopay user profile"""
        errors, profile = jambopay_wallet.create_jambopay_user_profile(
        request.data, request.user
        )
        if len(errors) > 0:
            return custom_errors_response(1, "Profile not created", errors)
        elif profile:
            return custom_json_response(
                0, "Profile created successfuly", "profile", profile
            )
  
    elif request.data["action"] == "CheckCollectionAccountBalance":
        """Check collection account balance"""
       
        psp = None
        if "psp" in request.data and not request.data["psp"]=="":
            psp = payments_models_validators.validate_psp_exists(request.data["psp"])
            if psp:
                if psp.psp_title=="JAMBOPAY":
                    errors, balance = jambopay_wallet.get_wallet_balance(
                         request.data
                            )
                    if len(errors) > 0:
                        return custom_errors_response(1, "Wallet balance not retrieved", errors)
                    if balance:
                        return custom_json_response(
                            0, "Wallet balance retrieved successfuly", "balance", balance
                        )
                                
                else:
                    print("To do")
                
            else:
                return custom_error_response(1,"Payment service provider with provided ID does not exist")

        else:
            return custom_error_response(1,"Payment service provider ID is required")


    elif request.data["action"] == "CreatePaymentServiceProviderAccount":
        """Create user Jambopay Wallet"""
        psp = None
        if "psp" in request.data and not request.data["psp"]=="":
            psp = payments_models_validators.validate_psp_exists(request.data["psp"])
            if psp:
                if psp.psp_title=="JAMBOPAY":
                    errors, account = jambopay_wallet.create_user_jambopay_profile_account(
                    request.data, request.user
                        )
                    if len(errors) > 0:
                        return custom_errors_response(1, "Profile account not retrieved", errors)
                    if account:
                        return custom_json_response(
                            0, "Profile account created successfuly", "profile", account
                        )                           
                else:
                    print("To do")
                
            else:
                return custom_error_response(1,"Payment service provider with provided ID does not exist")

        else:
            return custom_error_response(1,"Payment service provider ID is required")
    elif request.data["action"] == "CreateEntityPayoutAccount":
        """Create psp payout account"""
        errors, payout_account = integration_utils.create_payout_account(
            request.data, request.user
                )
        if len(errors) > 0:
            return custom_errors_response(1, "Payout account not created", errors)
        if payout_account:
            serializer= serializers.PayoutAccountsSerializer(payout_account,many=False).data
            return custom_success_message(
                0, "Payout account created successfuly", serializer,"payout_account", 
            )  

     
        
    elif request.data["action"] == "GetCurrencies":
        """Create user Jambopay Wallet"""
        psp = None
        if "psp" in request.data and not request.data["psp"]=="":
            psp = payments_models_validators.validate_psp_exists(request.data["psp"])
            if psp:
                if psp.psp_title=="JAMBOPAY":
                    errors, currencies = jambopay_wallet.get_currencies(
                        )
                    if len(errors) > 0:
                        return custom_errors_response(1, "Currencies not retrieved", errors)
                    if currencies:
                        return custom_json_response(
                            0, "PCurrencies retrieved sucessfully", "currencies", currencies
                        )                           
                else:
                    print("To do")
                
            else:
                return custom_error_response(1,"Payment service provider with provided ID does not exist")

        else:
            return custom_error_response(1,"Payment service provider ID is required")
    elif request.data["action"] == "GetEntityPSPCollectionAccounts":
        """Get entity PSP accounts"""
        errors =[]
        entity=None
        psp_accounts=None
        if request.user.is_staff:
            # User is staff, use entity in request
            if not "entity" in request.data or request.data['entity']=="":
                errors.append("Entity ID is required")
                return custom_errors_response(1,"Accounts not retrieved",errors)
            else:
                entity= validate_entity(request.data['entity'])
                psp_accounts = models.EntityPSPCollectionAccount.objects.filter(entity=entity).all()
        else:
            # User not staff, Entity is logged in user's entity'
            entity = request.user.entity   
            # Return only accounts belonging to this user   
            psp_accounts = models.EntityPSPCollectionAccount.objects.filter(entity=entity,owner=request.user).all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(psp_accounts, request)
        serializer = serializers.EntityPSPCollectionAccountSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAccountProviders":
        """Get all account providers"""

        account_providers = account_provider_validator.get_all_account_providers()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(account_providers, request)
        serializer = serializers.PaymentServicesProviderSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAccountProviderBranches":
        """Get all account provider branches"""

        account_provider_branches = account_provider_validator.get_all_account_provider_branches()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(account_provider_branches, request)
        serializer = serializers.PaymentServicesProviderBranchSerializer(
            page, many=True, context={"request": request, "user": request.user}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetPayoutAccounts":
        """Get entity payout accounts"""
        errors =[]
        entity=None
        payout_accounts=None
  
            # Return only accounts belonging to this user   
        payout_accounts = models.PayoutAccounts.objects.filter(entity=request.user.entity,owner=request.user).all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payout_accounts, request)
        serializer = serializers.PayoutAccountsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)


    elif request.data["action"] == "GetAllPaymentServicesProviders":
        """Get entity PSP accounts"""
        errors =[]
        entity=None
        psps=None

            # Return only accounts belonging to this user   
        psps = models.PaymentServicesProvider.objects.all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(psps, request)
        serializer = serializers.PaymentServicesProviderSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "PayEntityRegistrationFee":
        """Pay entity registration fee"""

        errors, payment = jambopay_wallet.pay_entity_registration_fee(
            request.data, request.user
        )
        if len(errors) > 0:
            return custom_errors_response(1, "Payment not initiated", errors)
        if payment:
            return custom_plain_response(0, "Payment initiated successfuly","")
        else:
            return custom_error_response(1), "Payment was not initiated"
    elif request.data["action"] == "CustomerOrderPayment":
        """Customer to entity mobile money payment"""
        psp = None
        if "psp" in request.data and not request.data["psp"]=="":
            psp = payments_models_validators.validate_psp_exists(request.data["psp"])
            if psp:
                if psp.psp_title=="JAMBOPAY":
                    errors, payment = jambopay_wallet.customer_order_payment(
                        request.data, request.user
                        )
                    if len(errors) > 0:
                        return custom_errors_response(1, "Customer payment not initiated", errors)
                    if payment:
                        return custom_plain_response(0, "Customer payment initiated successfuly","")                          
                else:
                    print("To do")
                    
            else:
                return custom_error_response(1,"Payment service provider with provided ID does not exist")

        else:
            return custom_error_response(1,"Payment service provider ID is required")

    
        
    elif request.data["action"] == "GetAllPaymentMethods":
        """Get all payment methods"""

        payment_methods = models.PaymentMethods.objects.all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payment_methods, request)
        serializer = serializers.PaymentMethodsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetAllBanks":
        """Get all banks"""

        payment_methods = models.PaymentServicesProvider.objects.filter(psp_type="BANK").all()
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payment_methods, request)
        serializer = serializers.PaymentServicesProviderSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')

WALLET_ACTIONS = {
    "GetMyWallet", "OpenMyWallet", "ReopenMyWallet", "TopUpMyWallet", "RequestWalletPayout",
    "AuthorizeWalletPayout", "CancelWalletPayout", "RefreshWalletTransaction", "ResendWalletPayoutOtp",
    # My Wallet overview + full activity (payments/utils/wallet_summary.py).
    "GetMyWalletSummary", "GetMyWalletActivity",
    # "Get paid": a prompt on somebody else's phone that pays into the caller's wallet.
    "AskWalletPayment",
    # The caller's accounts as WaziPOS knows them, no JamboPay listing (payments/utils/my_jambopay_accounts.py).
    "GetMyJambopayAccounts",
}
# The signed-in business's own collection wallet (payments/utils/entity_wallets.py).
# Opening (administrator's IPRS-verified ID + mobile-money number), maker / checker, and
# payouts released by the administrator with a JamboPay OTP.
from payments.utils.entity_wallets import ACTIONS as ENTITY_WALLET_ACTIONS  # noqa: E402
from payments.utils.my_jambopay_account import ACTIONS as MY_JP_ACCOUNT_ACTIONS  # noqa: E402
# Optional payout reminders on a wallet (payments/utils/payout_reminders.py).
from payments.utils.payout_reminders import ACTIONS as PAYOUT_REMINDER_ACTIONS  # noqa: E402


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def entityPayoutAccountsAPIView(request):
    """
    The signed-in business's payout accounts, for its super admin (Profile page):
    GetEntityPayoutAccounts, SaveEntityPayoutAccount (create / update),
    SetEntityPayoutAccountActive. One account per business is active.
    """
    action = request.data.get("action")
    if not action:
        raise exceptions.ValidationError("Action is not supplied")
    if action == "GetEntityPayoutAccounts":
        errors = admin_payout_accounts.entity_payout_manager_errors(request.user)
        if errors:
            return custom_errors_response(1, "Payout accounts not retrieved", errors)
        accounts = admin_payout_accounts.entity_list_payout_accounts(request.user)
        return custom_success_message(
            0, "Payout accounts retrieved",
            serializers.PayoutAccountsSerializer(accounts, many=True, context={"request": request}).data,
            "payout_accounts",
        )
    if action in ("SaveEntityPayoutAccount", "SetEntityPayoutAccountActive"):
        handler = (
            admin_payout_accounts.entity_save_payout_account if action == "SaveEntityPayoutAccount"
            else admin_payout_accounts.entity_set_payout_account_active
        )
        errors, account = handler(request.data, request.user)
        if account:
            return custom_success_message(
                0, "Payout account saved",
                serializers.PayoutAccountsSerializer(account, many=False).data, "payout_account",
            )
        return custom_errors_response(1, "Payout account not saved", errors)
    raise exceptions.ValidationError(f"Action {action} is unknown")


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def wazipossettlementAPIView(request):
    """
    WaziPOS admins (Profile page): WaziPOS's bank accounts and settling money from the
    collection account to the active one (payments/utils/wazipos_settlement.py).
    GetWaziposSettlement, SaveWaziposBankAccount, SetWaziposBankAccountActive, SettleToBank,
    CheckWaziposPayout (check / retry one payout to WaziPOS now).
    """
    from payments.utils import wazipos_settlement as ws

    action = request.data.get("action")
    if not action:
        raise exceptions.ValidationError("Action is not supplied")
    if action == "GetWaziposSettlement":
        errors, data = ws.summary(request.user)
        if errors:
            return custom_errors_response(1, "Settlement details not retrieved", errors)
        data["payout_accounts"] = serializers.PayoutAccountsSerializer(ws.list_accounts(), many=True, context={"request": request}).data
        return custom_success_message(0, "Settlement details retrieved", data, "settlement")
    if action in ("SaveWaziposBankAccount", "SetWaziposBankAccountActive"):
        handler = ws.save_account if action == "SaveWaziposBankAccount" else ws.set_active
        errors, account = handler(request.data, request.user)
        if account:
            return custom_success_message(0, "Bank account saved", serializers.PayoutAccountsSerializer(account, many=False).data, "payout_account")
        return custom_errors_response(1, "Bank account not saved", errors)
    if action == "CheckWaziposPayout":
        errors, row = ws.check_settlement(request.data, request.user)
        if row:
            from payments.utils.order_payouts import payout_out

            return custom_success_message(0, "Payout checked", payout_out(row), "payout")
        return custom_errors_response(1, "Payout not checked", errors)
    if action == "CancelWaziposPayout":
        errors, n = ws.cancel(request.data, request.user)
        if errors:
            return custom_errors_response(1, "Not cancelled", errors)
        return custom_success_message(0, f"{n} payout(s) cancelled", {"cancelled": n}, "result")
    if action in ("RequestWaziposPayoutOtp", "ReleaseWaziposPayout"):
        # OTP release: JamboPay texts the code to the paying account's holder; the admin enters it.
        handler = ws.request_otp if action == "RequestWaziposPayoutOtp" else ws.release
        errors, row = handler(request.data, request.user)
        if row:
            from payments.utils.order_payouts import payout_out

            return custom_success_message(0, "OTP sent" if action == "RequestWaziposPayoutOtp" else "Released", payout_out(row), "payout")
        return custom_errors_response(1, "Not done", errors)
    if action == "SettleToBank":
        errors, row = ws.settle(request.data, request.user)
        if row:
            from payments.utils.order_payouts import payout_out

            return custom_success_message(0, "Settlement queued", payout_out(row), "payout")
        return custom_errors_response(1, "Not settled", errors)
    raise exceptions.ValidationError(f"Action {action} is unknown")


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def accountPaymentsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "UserAccountBalance":
        errors, balance = account_utils.retrieve_user_account_balance(request.data, request.user)
        if balance:
          
            return custom_json_response(0, "Account balance sucessfully retrieved","balance",balance)
        else:
            return custom_errors_response(1, "Accont balance not retrieved", errors)
    if request.data["action"] == "UserAccountStatus":
        errors, balance = account_utils.retrieve_user_account_status(request.data, request.user)
        if balance:
          
            return custom_json_response(0, "Account balance sucessfully retrieved","balance",balance)
        else:
            return custom_errors_response(1, "Accont balance not retrieved", errors)
    elif request.data["action"] in ENTITY_WALLET_ACTIONS:
        from payments.utils import entity_wallets

        try:
            message, payload, key = entity_wallets.handle(request.data["action"], request.data, request.user)
            return custom_success_message(0, message, payload, key)
        except entity_wallets.EntityWalletError as e:
            return custom_errors_response(1, e.message, e.errors)
    elif request.data["action"] in PAYOUT_REMINDER_ACTIONS:
        from payments.utils import payout_reminders

        try:
            message, payload, key = payout_reminders.handle(request.data["action"], request.data, request.user)
            return custom_success_message(0, message, payload, key)
        except payout_reminders.ReminderError as e:
            return custom_errors_response(1, e.message, e.errors)
    elif request.data["action"] in ("CheckMyWalletPin", "SetMyWalletPin", "ChangeMyWalletPin"):
        # The caller's own wallet PIN; the phone always comes from their account
        # (payments/utils/wallet_pin_admin.manage_my_pin). PINs are never logged or returned.
        from payments.utils.wallet_pin_admin import PinError, manage_my_pin

        try:
            message, result = manage_my_pin(request.user, request.data)
        except PinError as e:
            return custom_errors_response(1, e.errors[0] if e.errors else "Not done", e.errors)
        return custom_success_message(0, message, result, "wallet_pin")
    elif request.data["action"] in MY_JP_ACCOUNT_ACTIONS:
        # One JamboPay account on the caller's own confirmed phones (payments/utils/my_jambopay_account.py).
        from payments.utils import my_jambopay_account

        try:
            message, payload, key = my_jambopay_account.handle(request.user, request.data)
        except my_jambopay_account.AccountError as e:
            # JamboPay's exact reply goes last, marked, so the account page can show it as it came.
            return custom_errors_response(1, str(e), [*e.errors, *([f"JAMBOPAY_RAW:{e.raw}"] if e.raw else [])])
        except Exception as e:  # noqa: BLE001 — never log the answer (personal details)
            log_text = f"{request.data['action']} failed: {type(e).__name__}: {str(e)[:200]}"
            create_log("error", log_text)
            return custom_errors_response(
                1, "Your JamboPay account could not be opened just now", [f"Something went wrong on our side ({type(e).__name__}). Try again shortly."]
            )
        return custom_success_message(0, message, payload, key)
    elif request.data["action"] in WALLET_ACTIONS:
        # The caller's own JamboPay wallet (payments/utils/user_wallets.py). Open to every user.
        from payments.utils import user_wallets

        try:
            action = request.data["action"]
            if action == "GetMyWallet":
                return custom_success_message(0, "Wallet", user_wallets.my_wallet(request.user), "wallet")
            if action == "GetMyJambopayAccounts":
                # Never a phone from the request: only the caller's own confirmed numbers.
                from payments.utils.my_jambopay_accounts import my_jambopay_accounts

                try:
                    data = my_jambopay_accounts(request.user)
                except Exception as e:  # noqa: BLE001 — never log the answer (personal details)
                    create_log("error", f"GetMyJambopayAccounts failed: {type(e).__name__}")
                    return custom_errors_response(1, "Your JamboPay accounts could not be read just now", ["Try again shortly."])
                return custom_success_message(0, "Your JamboPay accounts", data, "jambopay_accounts")
            if action in ("GetMyWalletSummary", "GetMyWalletActivity"):
                from payments.utils import wallet_summary

                try:
                    if action == "GetMyWalletSummary":
                        return custom_success_message(0, "Wallet summary", wallet_summary.wallet_summary(request.user, request.data), "summary")
                    return custom_success_message(0, "Wallet activity", wallet_summary.wallet_activity(request.user, request.data), "activity")
                except wallet_summary.WalletSummaryError as e:
                    return custom_errors_response(1, str(e), [str(e)])
            if action == "OpenMyWallet":
                user_wallets.open_wallet(request.data, request.user)
                return custom_success_message(0, "Your wallet is open", user_wallets.my_wallet(request.user), "wallet")
            if action == "ReopenMyWallet":
                user_wallets.reopen_wallet(request.data, request.user)
                return custom_success_message(0, "Your wallet is reopened", user_wallets.my_wallet(request.user), "wallet")
            handler = {
                "TopUpMyWallet": user_wallets.top_up,
                "AskWalletPayment": user_wallets.ask_payment,
                "RequestWalletPayout": user_wallets.request_payout,
                "AuthorizeWalletPayout": user_wallets.authorize_payout,
                "CancelWalletPayout": user_wallets.cancel_payout,
                "ResendWalletPayoutOtp": user_wallets.resend_payout_otp,
                "RefreshWalletTransaction": user_wallets.refresh_transaction,
            }[action]
            tx = handler(request.data, request.user)
            return custom_success_message(0, tx.note or "Done", user_wallets.transaction_json(tx), "transaction")
        except user_wallets.WalletError as e:
            return custom_errors_response(1, str(e), e.errors)
    elif request.data["action"] == "GetMyPayoutAccounts":
        accounts = admin_payout_accounts.list_user_payout_accounts(request.user)
        return custom_success_message(
            0, "Payout accounts", serializers.UserPayoutAccountsSerializer(accounts, many=True).data, "payout_accounts"
        )
    elif request.data["action"] == "SaveMyPayoutAccount":
        errors, account = admin_payout_accounts.save_user_payout_account(request.data, request.user)
        if account:
            return custom_success_message(
                0, "Payout account saved", serializers.UserPayoutAccountsSerializer(account).data, "payout_account"
            )
        return custom_errors_response(1, "Payout account not saved", errors)
    elif request.data["action"] == "CreateEntityBankingAccount":
        errors, entity_banking_account = account_utils.create_entity_banking_account(request.data, request.user)
        if entity_banking_account:
            serializer =serializers.BankClientEntitySerializer(entity_banking_account,many=False).data
            return custom_success_message(0, "Entity baning account sucessfully created",serializer,"user_account")
        else:
            return custom_errors_response(1, "Entity banking account  not created", errors)
    elif request.data["action"] == "GetEntityBankingAccount":
        errors, account = account_utils.get_entity_banking_account(request.data, request.user)
        if account:
                serializer =serializers.BankClientEntitySerializer(account,many=False).data
                return custom_success_message(0, "Banking account sucessfully retrieved",serializer,"account")
        else:
            return custom_errors_response(1, "Entity banking account not retrieved", errors)
        
    elif request.data["action"] == "GetUserAccountPayins":
        """Get pay ins for user account"""
        errors =[]
        entity=None
        psp_accounts=[]
        user_acccount_payins = (
            payment_utils.get_user_account_payins(request.user)
        )

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(user_acccount_payins, request)
        serializer = serializers.UserAccountsPayinsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetUserAccountPayouts":
        """Get pay ins for user account"""
        errors =[]
        entity=None
        psp_accounts=[]
        user_acccount_payins = (
            payment_utils.get_user_account_payins(request.user)
        )

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(user_acccount_payins, request)
        serializer = serializers.UserAccountsPayinsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)

    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def walletPinAdminAPIView(request):
    """
    System super admin only: check / set / validate / update the PIN of any JamboPay wallet
    profile by phone (payments/utils/wallet_pin_admin.py). PINs are never logged or returned.
    """
    from payments.utils import escrow_pin_admin
    from payments.utils.wallet_pin_admin import PinError, manage_pin

    try:
        if escrow_pin_admin.is_escrow_action(request.data.get("action")):
            # The WaziPOS escrow's PIN card (automatic escrow releases): payments/utils/escrow_pin_admin.py
            message, result = escrow_pin_admin.manage(request.user, request.data)
        else:
            message, result = manage_pin(request.user, request.data)
    except PinError as e:
        return Response({"response_code": 1, "response_message": "Not done", "errors": e.errors}, status=e.status)
    return custom_success_message(0, message, result, "wallet_pin")


@api_view(["POST"])
@permission_classes([AdminsOnlyPermissions])
def adminsPaymentsAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")
    if request.data["action"] == "CreateBranchCollectionAccount":
        errors, collection_account = payment_utils.create_branch_collection_account(request.data, request.user)
        if collection_account:
            serializer =serializers.BranchCollectionAccountSerializer(collection_account,many=False).data
            return custom_success_message(0, "Collection account sucessfully updated",serializer,"payout_accounts")
        else:
            return custom_errors_response(1, "Collection account  not be created", errors)
    elif request.data["action"] == "CreateUserAccount":
        errors, user_account = payment_utils.create_user_account(request.data, request.user)
        if user_account:
            serializer =serializers.UserAccountSerializer(user_account,many=False).data
            return custom_success_message(0, "User account sucessfully created",serializer,"user_account")
        else:
            return custom_errors_response(1, "User account  not created", errors)
    elif request.data["action"] == "CreateUserAccountAdmin":
        errors, user_account = payment_utils.create_user_account_admin(request.data, request.user)
        if user_account:
            serializer =serializers.UserAccountSerializer(user_account,many=False).data
            return custom_success_message(0, "User account sucessfully created",serializer,"user_account")
        else:
            return custom_errors_response(1, "User account  not created", errors)
        
    elif request.data["action"] == "GetEntityCollectionAccountData":
        errors, data = payment_utils.retrieve_branch_collection_account_data( request.user)
        if data:
        
            return custom_json_response(0, "Collection account data retrieved","data",data)
        else:
            return custom_errors_response(1, "Collection account data  not retrieved", errors)

    elif request.data["action"] == "GetEntityPSPCollectionAccountsById":
        """Get entity PSP accounts"""
        errors =[]
        entity=None
        psp_accounts=[]
        if request.user.is_staff:
            # User is staff, use entity in request
            if not "entity" in request.data or request.data['entity']=="":
                errors.append("Entity ID is required")
                return custom_errors_response(1,"Accounts not retrieved",errors)
            else:
                entity= validate_entity(request.data['entity'])
                psp_accounts = models.EntityPSPCollectionAccount.objects.filter(entity=entity).all()

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(psp_accounts, request)
        serializer = serializers.EntityPSPCollectionAccountSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "GetUserAccounts":
        """Get user accounts"""
      
        user_accounts = models.JambopayAccounts.objects.filter(kind="PERSONAL").order_by("-created")

        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(user_accounts, request)
        serializer = serializers.UserAccountSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)
    elif request.data["action"] == "UpdatePayoutAccount":
        """Get entity payout accounts"""
        errors, payout_account = payment_utils.update_payout_account(request.data,request.user)
        if payout_account:
            serializer =serializers.PayoutAccountsSerializer(payout_account,many=False).data
            return custom_success_message(0, "Payout account successfully updated",serializer,"payout_account")
        else:
            return custom_errors_response(1, "Payout account  not updated", errors)
    elif request.data["action"] == "CreatePayoutAccount":
        """Get entity payout accounts"""
        errors, payout_account = payment_utils.create_payout_account(request.data,request.user)
        if payout_account:
            serializer =serializers.PayoutAccountsSerializer(payout_account,many=False).data
            return custom_success_message(0, "Payout account sucessfully updated",serializer,"payout_accounts")
        else:
            return custom_errors_response(1, "Payout account  not be created", errors)
    elif request.data["action"] == "GetEntityPayoutAccounts":
        """Get entity payout accounts"""
        payout_accounts =[]
        if models.PayoutAccounts.objects.filter(entity=request.user.entity,owner=request.user).exists():    
            payout_accounts = models.PayoutAccounts.objects.filter(entity=request.user.entity).all()  
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(payout_accounts, request)
        serializer = serializers.PayoutAccountsSerializer(
            page, many=True, context={"request": request}
        )
        return paginator.get_paginated_response(serializer.data)

    # ---- Platform admin: payout accounts of every entity ----
    elif request.data["action"] == "AdminGetPayoutAccounts":
        payout_accounts = admin_payout_accounts.admin_list_payout_accounts(request.data, request.user)
        serializer = serializers.PayoutAccountsSerializer(
            payout_accounts, many=True, context={"request": request}
        )
        return custom_success_message(
            0, "Payout accounts retrieved", serializer.data, "payout_accounts"
        )
    elif request.data["action"] in ("AdminCreatePayoutAccount", "AdminUpdatePayoutAccount"):
        creating = request.data["action"] == "AdminCreatePayoutAccount"
        handler = (
            admin_payout_accounts.admin_create_payout_account if creating
            else admin_payout_accounts.admin_update_payout_account
        )
        errors, payout_account = handler(request.data, request.user)
        if payout_account:
            serializer = serializers.PayoutAccountsSerializer(payout_account, many=False).data
            return custom_success_message(
                0, f"Payout account {'created' if creating else 'updated'}",
                serializer, "payout_account",
            )
        return custom_errors_response(
            1, f"Payout account not {'created' if creating else 'updated'}", errors
        )

    # ---- System super user only: payouts from the system till (payments/utils/till_payouts_admin.py) ----
    elif request.data["action"] in (
        "SuperuserGetTillPayouts", "SuperuserPayOutNow", "SuperuserRetryTillPayout", "SuperuserRetryAllFailedPayouts",
        "SuperuserCheckTillSetup", "SuperuserRequestTillOtp", "SuperuserRequestTillOtps", "SuperuserReleaseTillPayout",
        "SuperuserGetPayIns",
    ):
        from payments.utils import till_payouts_admin as tpa

        action = request.data["action"]
        try:
            if action == "SuperuserCheckTillSetup":
                return custom_success_message(0, "Till setup checked", tpa.check_till_setup(request.user, request.data), "till_setup")
            if action == "SuperuserGetPayIns":
                return custom_success_message(0, "Pay-ins", tpa.pay_ins(request.user, request.data), "pay_ins")
            if action == "SuperuserGetTillPayouts":
                return custom_success_message(0, "Payouts", tpa.overview(request.user, request.data), "till_payouts")
            handler = {
                "SuperuserPayOutNow": tpa.pay_out_now,
                "SuperuserRetryTillPayout": tpa.retry,
                "SuperuserRetryAllFailedPayouts": tpa.retry_all_failed,
                # Releasing from the till with the OTP JamboPay texts to the till holder (2026-12-11).
                "SuperuserRequestTillOtp": tpa.request_otp,
                "SuperuserRequestTillOtps": tpa.request_otps,
                "SuperuserReleaseTillPayout": tpa.release,
            }[action]
            message = handler(request.user, request.data)
        except tpa.TillPayoutError as e:
            return custom_errors_response(1, e.errors[0] if e.errors else "Not done", e.errors)
        return custom_success_message(0, message, tpa.overview(request.user, request.data), "till_payouts")

    # ---- System super user only: the WaziPOS collection account linked to the platform business ----
    elif request.data["action"] in ("SuperuserGetWaziposCollectionLink", "SuperuserCreateWaziposCollectionAccount"):
        from payments.utils import wazipos_collection_link as wcl

        try:
            if request.data["action"] == "SuperuserGetWaziposCollectionLink":
                return custom_success_message(0, "WaziPOS collection account", wcl.get_link(request.user, request.data), "link")
            return custom_success_message(0, "WaziPOS collection account recorded", wcl.create_link(request.user, request.data), "link")
        except wcl.LinkError as e:
            return custom_errors_response(1, e.message, e.errors)

    # ---- System super user only: every JamboPay wallet account and its balance ----
    elif request.data["action"] == "SuperuserGetJambopayAccounts":
        # AdminsOnlyPermissions also admits entity super admins: check is_superuser here.
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see JamboPay accounts"])
        from payments.utils.jambopay_accounts import jambopay_accounts_report

        try:
            errors, report = jambopay_accounts_report()
        except Exception as e:
            # Super admin only: show the cause on screen instead of a bare "ref" (full trace in the log).
            create_log("error", f"SuperuserGetJambopayAccounts failed: {type(e).__name__}: {e}")
            import logging

            logging.getLogger("wazipos.api").exception("SuperuserGetJambopayAccounts failed")
            return custom_errors_response(1, "JamboPay accounts not retrieved", [f"{type(e).__name__}: {str(e)[:300]}"])
        if report is None:
            return custom_errors_response(1, "JamboPay accounts not retrieved", errors)
        report["errors"] = errors
        return custom_success_message(0, "JamboPay accounts retrieved", report, "jambopay")
    # ---- System super user only: the main tenant's own JamboPay profile (GET /wallet/profile) ----
    elif request.data["action"] == "SuperuserGetJambopayTenantProfile":
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see the JamboPay tenant profile"])
        from payments.utils.jambopay_tenant_profile import tenant_profile

        errors, profile = tenant_profile()
        if profile is None:
            return custom_errors_response(1, "JamboPay profile not retrieved", errors)
        return custom_success_message(0, "JamboPay profile retrieved", profile, "profile")
    elif request.data["action"] == "SuperuserGetJambopayTenantAccounts":
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see the JamboPay tenant accounts"])
        from payments.utils.jambopay_tenant_profile import tenant_accounts

        try:
            errors, report = tenant_accounts()
        except Exception as e:  # noqa: BLE001
            create_log("error", f"SuperuserGetJambopayTenantAccounts failed: {type(e).__name__}: {e}")
            return custom_errors_response(1, "JamboPay tenant accounts not retrieved", [f"{type(e).__name__}: {str(e)[:300]}"])
        if report is None:
            return custom_errors_response(1, "JamboPay tenant accounts not retrieved", errors)
        return custom_success_message(0, "JamboPay tenant accounts retrieved", report, "tenant_accounts")
    elif request.data["action"] in ("PlatformTopUpInfo", "PlatformTopUp", "PlatformTopUpStatus"):
        # Top up WaziPOS's own wallets (the IPRS wallet) by mobile money: payments/utils/platform_topup.py
        from payments.utils import platform_topup

        fn, message = {
            "PlatformTopUpInfo": (platform_topup.info, "Top-up details"),
            "PlatformTopUp": (platform_topup.top_up, "Payment prompt sent: enter your M-Pesa PIN"),
            "PlatformTopUpStatus": (platform_topup.top_up_status, "Top-up status"),
        }[request.data["action"]]
        try:
            result = fn(request.user, request.data)
        except platform_topup.TopUpError as e:
            return custom_errors_response(1, e.message, e.errors)
        except Exception as e:  # noqa: BLE001
            create_log("error", f"{request.data['action']} failed: {type(e).__name__}: {e}")
            return custom_errors_response(1, "Top-up failed", [f"{type(e).__name__}: {str(e)[:200]}"])
        return custom_success_message(0, message, result, "topup")
    elif request.data["action"] == "SuperuserGetJambopayAccountByPhone":
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see JamboPay account details"])
        from payments.utils.jambopay_tenant_profile import accounts_by_phone

        try:
            errors, report = accounts_by_phone(request.data.get("phone"))
        except Exception as e:  # noqa: BLE001
            create_log("error", f"SuperuserGetJambopayAccountByPhone failed: {type(e).__name__}")
            return custom_errors_response(1, "JamboPay account not retrieved", [f"{type(e).__name__}: {str(e)[:300]}"])
        if report is None:
            return custom_errors_response(1, "JamboPay account not retrieved", errors)
        return custom_success_message(0, "JamboPay account retrieved", report, "account_details")
    elif request.data["action"] == "SuperuserGetDbAccounts":
        # WaziPOS's own records of JamboPay accounts with balances: scope ENTITY (businesses, vehicles,
        # WaziPOS's own) or USER (people's wallets). payments/utils/db_accounts_admin.py.
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see these accounts"])
        from payments.utils.db_accounts_admin import db_accounts

        try:
            errors, report = db_accounts(request.data.get("scope"), request.data.get("q"), request.data.get("status"))
        except Exception as e:  # noqa: BLE001
            create_log("error", f"SuperuserGetDbAccounts failed: {type(e).__name__}: {e}")
            return custom_errors_response(1, "Accounts not retrieved", [f"{type(e).__name__}: {str(e)[:300]}"])
        if report is None:
            return custom_errors_response(1, "Accounts not retrieved", errors)
        return custom_success_message(0, "Accounts retrieved", report, "db_accounts")
    elif request.data["action"] == "SuperuserSetWaziposAccount":
        # Record an existing JamboPay account as WaziPOS's collection or escrow account, on the WaziPOS
        # business (payments/utils/wazipos_collection_link.record_platform_account). Super admin only.
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can set WaziPOS's accounts"])
        from payments.utils.wazipos_collection_link import LinkError, record_platform_account

        try:
            message = record_platform_account(request.data.get("number"), escrow=bool(request.data.get("escrow")), phone=request.data.get("phone"))
        except LinkError as e:
            return custom_errors_response(1, e.message, e.errors)
        create_log("info", f"WaziPOS {'escrow' if request.data.get('escrow') else 'collection'} account set by {request.user.pk}: {message}")
        return custom_success_message(0, message, {"message": message}, "result")
    elif request.data["action"] == "SuperuserGetDbAccountActivity":
        # One account's last 20 pay-ins and 20 payouts, as WaziPOS recorded them. Display only.
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can see these accounts"])
        from payments.utils.db_accounts_admin import account_activity

        errors, report = account_activity(request.data.get("account"))
        if report is None:
            return custom_errors_response(1, "Activity not retrieved", errors)
        return custom_success_message(0, "Activity retrieved", report, "activity")
    elif request.data["action"] == "SuperuserCheckJambopayBalance":
        if not request.user.is_superuser:
            return custom_errors_response(1, "Not allowed", ["Only the system super admin can check JamboPay balances"])
        from payments.utils.jambopay_tenant_profile import live_balance

        try:
            errors, balance = live_balance(request.data.get("account_number"))
        except Exception as e:  # noqa: BLE001
            create_log("error", f"SuperuserCheckJambopayBalance failed: {type(e).__name__}")
            return custom_errors_response(1, "Balance not retrieved", [f"{type(e).__name__}: {str(e)[:300]}"])
        if balance is None:
            return custom_errors_response(1, "Balance not retrieved", errors)
        return custom_success_message(0, "Balance retrieved", balance, "balance")
    elif request.data["action"] == "CheckJambopayProfileExistsByPhone":
        # Our own records only: JamboPay is never asked which accounts a phone holds.
        exists = payment_utils.check_jambopay_profile_exists_by_phone(request.data)
        if exists:
        
            return custom_errors_response(0, "Profile exists",[])
        else:
            return custom_errors_response(1, "Profile does not exist", [])
    elif request.data["action"] == "UserAccountToAirtel":
        errors, account_to_airtel = user_account_payout_utils.user_account_to_airtel(request.data, request.user)
        if account_to_airtel:
            return custom_json_response(0,"Payout to Airtel Money successful", "account_to_airtel", account_to_airtel)
        else:
            return custom_errors_response(1, "Payout to Airtel Money failed", errors)
    elif request.data["action"] == "UserAccountToMpesa":
        errors, collection_to_mpesa = user_account_payout_utils.user_account_to_mpesa_payout(request.data, request.user)
        if collection_to_mpesa:
            return custom_json_response(0,"User account payout to mpessa successful", "collection_to_mpesa", collection_to_mpesa)
        else:
            return custom_errors_response(1, "User account payout to mpesa not sucessful", errors)
    elif request.data["action"] == "UserAccountToBank":
        errors, account_to_bank = user_account_payout_utils.user_account_to_bank(request.data, request.user)
        if account_to_bank:
            return custom_json_response(0,"Payout to bank successful", "collection_to_bank", account_to_bank)
        else:
            return custom_errors_response(1, "Payout to bank not sucessful", errors)
    elif request.data["action"] == "UserAccountToTill":
        errors, account_to_till = user_account_payout_utils.user_account_to_till(request.data, request.user)
        if account_to_till:
            return custom_json_response(0,"Payout to till successful", "account_to_till", account_to_till)
        else:
            return custom_errors_response(1, "Payout to till not sucessful", errors)
    elif request.data["action"] == "UserAccountToPaybill":
        errors, account_to_paybill = user_account_payout_utils.user_account_to_paybill(request.data, request.user)
        if account_to_paybill:
            return custom_json_response(0,"Payout to paybill successful", "account_to_paybill", account_to_paybill)
        else:
            return custom_errors_response(1, "Payout to till not sucessful", errors)
    elif request.data["action"] == "CheckUserAccountPinStatus":
        errors, message = user_account_payout_utils.check_user_account_pin_status(request.user)
        if message:
            return custom_json_response(0,message, "user_account", None)
        else:
            return custom_errors_response(1, "User account pin check not sucessful", errors)
    elif request.data["action"] == "SetUserAccountPin":
        errors, message = user_account_payout_utils.set_user_account_pin(request.user,request.data)
        if message:
            return custom_json_response(0,message, "user_account", None)
        else:
            return custom_errors_response(1, "User account pin check not sucessful", errors)
    elif request.data["action"] == "ChangeUserAccountPin":
        errors, message = user_account_payout_utils.change_user_account_pin(request.user,request.data)
        if message:
            return custom_json_response(0,message, "user_account", None)
        else:
            return custom_errors_response(1, "User account pin check not sucessful", errors)
    elif request.data["action"] == "CreateEntityRegistrationFeePayment":
        errors, payment = payment_utils.create_entity_registration_fee_payment(request.user,request.data)
        if payment:
            serializer =serializers.EntityRegistrationFeePaymentsSerializer(payment,many=False).data
            return custom_success_message(0, "Registration payment sucessfully created",serializer,"registration_payment")
        else:
            return custom_errors_response(1, "Registration payment not created", errors)
    else:
        raise exceptions.ValidationError(f'Action { request.data["action"]} is unknown')
    

def set_mandatory_entity_subscription_to_all_entity_accounts(entity_subscrition):
    subscribers = []
    if models.JambopayAccounts.objects.filter(kind="PERSONAL", status__in=models.JambopayAccounts.CURRENT, holder__entity=entity_subscrition.entity).exists():
        subscribers = models.JambopayAccounts.objects.filter(kind="PERSONAL", status__in=models.JambopayAccounts.CURRENT, holder__entity=entity_subscrition.entity).all()
        for i in subscribers:
            i.entity_subscriptions.add(entity_subscrition)
            i.save()

            message = f"Admin at {entity_subscrition.entity} has added your account {i} to {entity_subscrition} subscription"

            errors, sent = send_sms(i.phone or i.holder.phone, message)


class EntitySubscriptionsCreateAPIView(generics.GenericAPIView):
    """
    Create new entity subscription
    """

    name = "sacco-subscription-create"
    permission_classes = (app_permissions.AdminsOnlyPermissions,)
    serializer_class = serializers.EntitySubscriptionsSerializer
    parser_classes = (MultiPartParser, FormParser)

    def post(self, request):
        title = request.POST.get("title", None)

        # if not preparation:
        #     raise exceptions.ValidationError("Preparation is required")
        if not title:
            raise exceptions.ValidationError("Title is required")
        if request.user.entity and title:
            if (
                models.EntitySubscriptions.objects.filter(
                    entity=request.user.entity,
                    title__icontains=title,
                ).count()
                > 0
            ):
                existing =models.EntitySubscriptions.objects.filter(
                    entity=request.user.entity,
                    title__icontains=title,
                ).first()
                print("Existing", existing)
                return Response(
                    data={
                        "response_code": 1,
                        "response_message": f"Subscription named {title} for this entity already exists",
                        
                    },
                    status=status.HTTP_200_OK,
                )
                
        files = request.FILES.getlist("banners")
        if files:
            request.data.pop("banners")
            serializer_context = {
                "request": request,
            }

            serializer = serializers.EntitySubscriptionsSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    raise exceptions.ValidationError(exc)
                item = models.EntitySubscriptions.objects.get(id=serializer.data["id"])
                errors_messages = []

                uploaded_files = []
                for file in files:
                    content = models.EntitySubscriptionsBanners.objects.create(
                        owner=request.user,
                        banner=file,
                        subscription=item,
                        entity=request.user.entity,
                    )
                    uploaded_files.append(content)

                item.banners.add(*uploaded_files)
                item.save()
                context = serializer.data
                arr =[]

                ls= serializers.EntitySubscriptionsBannersSerializer(item.banners,context={'request': request}, many=True).data,
                context["banners"] =arr

                errors_messages = []
                if item.mandatory=="true":
                    set_mandatory_entity_subscription_to_all_entity_accounts(item)
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Entity subscription succesfully created",
                        "entity_subscription": serializers.EntitySubscriptionsSerializer(item,context={'request': request}).data,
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
                        create_log("errors", error_message)
                        errors_messages.append(error_message)

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Entity subscription not created",
                        "product": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_200_OK,
                    },
                    status=status.HTTP_200_OK,
                )
        else:

            serializer_context = {
                "request": request,
            }

            serializer = serializers.EntitySubscriptionsSerializer(
                data=request.data, context=serializer_context
            )
            # serializer.is_valid(raise_exception=   True)
            if serializer.is_valid():
                try:
                    serializer.save(owner=request.user,
                                    entity=request.user.entity)
                except IntegrityError as exc:
                    create_log("error", str(exc))
                    raise exceptions.ValidationError(
                        str(exc)
                    )

                user_data = serializer.data
                item = models.EntitySubscriptions.objects.get(id=serializer.data["id"])
                if item.mandatory=="true":
                    set_mandatory_entity_subscription_to_all_entity_accounts(item)
                # Retrieve user from database
                errors_messages = []
                return Response(
                    data={
                        "response_code": 0,
                        "response_message": "Entity subscription succesfully created",
                        "entity_subscription": serializer.data,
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
                        create_log("error", error_message)
                        errors_messages.append(error_message)

                

                return Response(
                    data={
                        "response_code": 1,
                        "response_message": "Entity subscription not created",
                        "product": serializer.data,
                        "errors": errors_messages,
                        "status": status.HTTP_400_BAD_REQUEST,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )


class EntitySubscriptionsListAPIView(generics.ListAPIView):
    """
    Subscriptions listing
    """

    name = "entity-subscriptions-list"
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = serializers.EntitySubscriptionsSerializer
    queryset = models.EntitySubscriptions.objects.all()
    filter_backends = (SearchFilter,)

    # Searching and filtering
    search_fields = (
        "title",
        "description",

    )
    ordering_fields = ("title", "description", "id")
    ordering = ["title"]

    def get_queryset(self):
        if self.request.user.is_staff:
            return super().get_queryset().all()
        else:
            # Non-staff see only their own entity's subscriptions.
            return self.queryset.filter(
                entity=self.request.user.entity
            )

class EntitySubscriptionsUpdateAPIView(generics.RetrieveUpdateAPIView):
    """
    Update entity subscription witth banners

    """

    name = "entity-subscriptions-update"
    permission_classes = (app_permissions.AdminsOnlyPermissions,)
    serializer_class = serializers.EntitySubscriptionsSerializer
    parser_classes = (MultiPartParser, FormParser)
    queryset = models.EntitySubscriptions.objects.all()
    lookup_fields = ("pk",)

    def update(self, request, *args, **kwargs):
        """
        Update subscription with new banners
        """
        files = request.FILES.getlist("banners")
        instance = self.get_object()
        serializer_context = {
            "request": request,
        }
        serializer = serializers.EntitySubscriptionsSerializer(
            instance, context=serializer_context
        )
        if files:
            uploaded_files = []
            for file in files:
                content = models.EntitySubscriptionsBanners.objects.create(
                    owner=request.user,
                    banner=file,
                    entity=request.user.entity,
                    subscription=instance,
                )
                uploaded_files.append(content)

            instance.banners.add(*uploaded_files)
            instance.save()
            context = serializer.data
            context["banners"] = [file.id for file in uploaded_files]
            print('Created', content)

        data = request.data
        

        if "is_active" in data:
            is_active = data.get("is_active", None)
            if is_active:
                instance.is_active = is_active
                instance.save()


        return Response(serializer.data)

    def get_object(self):
        queryset = self.get_queryset()
        filter = {}
        for field in self.lookup_fields:
            filter[field] = self.kwargs[field]

        obj = get_object_or_404(queryset, **filter)
        self.check_object_permissions(self.request, obj)
        return obj

@api_view(["POST", "GET"])
@permission_classes([permissions.AllowAny])
def jambopayCallbackAPIView(request):
    """
    POST /api/v1/payments/jambopay/callback — JamboPay's payment / payout results.
    Logged (reference and status, no phone numbers) and used as a trigger: ONE status check
    is asked of JamboPay (transaction_status(force=True), on a background thread), whose
    answer every socket and reconciler then reads from the shared cache instead of polling.
    The callback itself is never trusted: a forged one costs at most one check per order per
    30 seconds and marks nothing paid.
    """
    data = request.data if hasattr(request, "data") else {}
    try:
        ref = str(data.get("orderId") or data.get("ref") or data.get("reference") or "").strip()[:64]
        status_ = data.get("status")
        create_log("info", f"JamboPay callback: ref={ref} status={status_}")
        if ref:
            from intergrations.jambopay import client as jambopay_client

            r = jambopay_client._redis()
            fresh = True
            if r is not None:
                try:
                    fresh = bool(r.set(f"wazipos:jambopay:callback:{ref}", 1, nx=True, ex=30))
                except Exception:
                    fresh = True
            if fresh:
                import threading

                def check(order_id=ref):
                    from django.db import connection

                    try:
                        jambopay_client.transaction_status(order_id, force=True)
                        from saccos.community import payment_reported

                        payment_reported(order_id)  # sacco payments and joining fees, also ones that timed out
                        from transport.utils.follow_up import reported

                        reported(order_id)  # fares and vehicles' sacco dues
                    finally:
                        connection.close()  # this thread's own database connection

                threading.Thread(target=check, name="jambopay-callback-check", daemon=True).start()
    except Exception:
        pass
    return JsonResponse({"received": True})
