from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
import json
import requests
from decimal import Decimal
from decouple import config
from rest_framework.decorators import api_view, permission_classes
from rest_framework import permissions, exceptions
from rest_framework.pagination import PageNumberPagination
from django.contrib.auth import get_user_model

from core.responses import custom_success_message, custom_error_response
from utils.logging import create_log
from authentication.utils.utils import generate_reference_number, get_telco_by_phone_number, use_reference_number
from payments.models import PaymentMethods, UserAccounts
from .models import Subscription, SubscriptionPayment
from .serializers import SubscriptionSerializer, SubscriptionPaymentsSerializer
from .summary import build_subscription_summary
from payments.utils.system_till import get_jambopay_token  # cached JamboPay token

# Longest period a single mobile money renewal can cover.
MAX_RENEWAL_MONTHS = 12

Users = get_user_model()

@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def subscriptionsDispatcherAPIView(request):
    try:
        action = request.data["action"]
    except KeyError:
        raise exceptions.ValidationError("Action is not supplied")

    entity = request.user.entity
    if not entity:
        raise exceptions.ValidationError("User is not associated with any entity")

    # ==========================================
    # 1. GET ENTITY SUBSCRIPTIONS
    # ==========================================
    if action == "GetEntitySubscriptions":
        # 🟢 CHECK IF USER IS ADMIN (is_staff)
        if request.user.is_staff:
            # Admin: Fetch ALL subscriptions across all entities
            subscriptions = Subscription.objects.all().order_by('-created')
        else:
            # Regular User: Fetch subscriptions ONLY for their entity
            subscriptions = Subscription.objects.filter(entity=entity).order_by('-created')

        paginator = PageNumberPagination()
        paginator.page_size = request.data.get("page_size", 10) 
        paginated_subscriptions = paginator.paginate_queryset(subscriptions, request)

        if not paginated_subscriptions and paginator.page.paginator.count == 0:
            # Changed the error message slightly since it's no longer just for one entity
            return custom_error_response(1, "No subscriptions found")

        serializer = SubscriptionSerializer(paginated_subscriptions, many=True, context={"request": request})
        return custom_success_message(
            0, "Subscriptions retrieved successfully", 
            {
                "results": serializer.data, 
                "count": paginator.page.paginator.count,
                "next": paginator.get_next_link(), 
                "previous": paginator.get_previous_link(),
                # Totals for the user's own entity (same shape the WebSocket sends)
                "summary": build_subscription_summary(entity),
            }, "subscriptions"
        )
    # ==========================================
    # 2. GET ENTITY SUBSCRIPTION PAYMENTS
    # ==========================================
    elif action == "GetEntitySubscriptionPayments":
        # 🟢 CHECK IF USER IS ADMIN (is_staff)
        if request.user.is_staff:
            # Admin: Fetch ALL subscription payments across all entities
            payments = SubscriptionPayment.objects.all().order_by('-created')
        else:
            # Regular User: Fetch subscription payments ONLY for their entity
            payments = SubscriptionPayment.objects.filter(entity=entity).order_by('-created')

        paginator = PageNumberPagination()
        paginator.page_size = request.data.get("page_size", 10) 
        paginated_payments = paginator.paginate_queryset(payments, request)

        if not paginated_payments and paginator.page.paginator.count == 0:
            return custom_error_response(1, "No subscription payments found for this entity")

        serializer = SubscriptionPaymentsSerializer(paginated_payments, many=True, context={"request": request})
        return custom_success_message(
            0, "Subscription payments retrieved successfully", 
            {
                "results": serializer.data, "count": paginator.page.paginator.count,
                "next": paginator.get_next_link(), "previous": paginator.get_previous_link(),
            }, "payments"
        )

    # ==========================================
    # 3. INITIATE SUBSCRIPTION PAYMENT
    # ==========================================
    elif action == "InitiateSubscriptionPayment":
        return start_subscription_payment(
            entity, request.user, request.data.get("phone_number"), request.data.get("months", 1),
        )

    raise exceptions.ValidationError(f"Action {action} is unknown")


def start_subscription_payment(entity, payer, phone, months=1, amount=None, purpose="SUBSCRIPTION", stock_take=None, tokens=0):
    """
    Send a mobile money prompt for `months` of the entity's monthly_subscription
    to `phone`, and record a PENDING SubscriptionPayment paid by `payer`.
    The Celery checker / payment WebSocket confirm it and create the Subscription.
    Used by InitiateSubscriptionPayment and by agents onboarding an entity
    (authentication/agents.py AgentRequestSubscriptionPayment).
    """
    mobile_money_phone = phone
    
    if not mobile_money_phone:
        return custom_error_response(1, "phone_number is required")

    payment_method = PaymentMethods.objects.filter(title="MOBILE MONEY").first()
    if not payment_method:
        return custom_error_response(1, "Mobile Money payment method not configured")

    # Token / subscription / stock-take money is WaziPOS's own: it is paid into the WaziPOS
    # collection account (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT, user rule 2026-12-12), not the
    # escrow till; commissions and bonuses to the agent network are paid out of it. Falls back
    # to the till (WAZIPOS_SYSTEM_TILL) only while that key is not set.
    from payments.utils.collection import revenue_account

    try:
        system_till = revenue_account()
    except Exception:
        create_log("error", "Subscription/token payment refused: no WaziPOS collection account is set")
        return custom_error_response(1, "Payments are not set up yet. Nothing was charged.")

    try:
        telco, formatted_phone_number = get_telco_by_phone_number(mobile_money_phone)
    except Exception as e:
        return custom_error_response(1, f"Invalid phone number: {str(e)}")

    try:
        months = int(months or 1)
    except (TypeError, ValueError):
        return custom_error_response(1, "months must be a whole number")
    if months < 1 or months > MAX_RENEWAL_MONTHS:
        return custom_error_response(1, f"months must be between 1 and {MAX_RENEWAL_MONTHS}")

    if amount is not None:
        # A stock take (or another one-off charge): its own agreed amount.
        import math

        amount = int(math.ceil(float(amount)))
        months = 1
        if amount <= 0:
            return custom_error_response(1, "Nothing to pay")
    else:
        monthly_amount = int(entity.monthly_subscription or 0)
        if monthly_amount <= 0:
            return custom_error_response(1, "This entity does not have a valid subscription amount configured")
        amount = monthly_amount * months

    reference_number = generate_reference_number(entity, payer)
    payload = None

    # 5. Build Payload using the System Till
    if telco == "MPESA":
        payload = json.dumps({
            "orderId": reference_number, 
            "amount": amount,
            "callBackUrl": jambopay_callback_url(),
            "accountTo": system_till,  # 🌟 Updated here
            "description": "TOPUP",
            "modeOfPayment": "MOBILE_MONEY", 
            "provider": "Mpesa",
            "data": {"phoneNumber": formatted_phone_number, "serviceType": "TOPUP"},
        })
    elif telco == "AIRTELMONEY":
        payload = json.dumps({
            "orderId": reference_number, 
            "amount": str(amount),
            "callBackUrl": jambopay_callback_url(),
            "accountTo": system_till,  # 🌟 Updated here
            "currency": "KES",
            "description": "TOPUP", 
            "modeOfPayment": "MOBILE_MONEY", 
            "provider": "AIRTELMONEY",
            "data": {"phoneNumber": formatted_phone_number, "serviceType": "TOPUP"},
        })
    else:
        return custom_error_response(1, f"Unsupported telco: {telco}")

    # 6. Authenticate with JamboPay
    auth_error, token = get_jambopay_token()
    if auth_error and not token:
        return custom_error_response(1, f"JamboPay Auth failed: {auth_error}")

    if not token:
        return custom_error_response(1, "Token not generated from JamboPay")

    # 7. Make the Checkout Call
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + (token or ""), "Accept": "*/*"}
    
    try:
        result = jambopay.post(config("JAMBOPAY_BASE_URL") + "/checkout/express", data=payload, headers=headers)
        result_json = result.json()
        create_log("info", f"result_json {result_json}")
    except Exception as e:
        create_log("error", f"Subscription checkout failed ({type(e).__name__}): {e}")
        return custom_error_response(1, jambopay.CHECKOUT_UNCONFIRMED)

    if not result_json or "ref" not in result_json:
        return custom_error_response(1, "Payment failed at JamboPay")

    # 8. Create Record (No Polling)
    try:
        sub_payment = SubscriptionPayment.objects.create(
            reference_number=reference_number, 
            psp_reference_number=result_json["ref"],
            amount=Decimal(str(amount)),
            months=months,
            purpose=purpose,
            stock_take=stock_take,
            tokens=Decimal(str(tokens or 0)),
            entity=entity,
            owner=payer, 
            status="PENDING",
            description="Waiting for PIN entry."
        )
        create_log("info", f"sub_payment created: {sub_payment.id}")
        use_reference_number(reference_number)
        try:
            from payments.utils.collection import revenue_account_or_none
            from payments.utils.entity_wallets import record_route

            from core.demo import is_demo_entity

            own = bool(revenue_account_or_none()) and system_till == revenue_account_or_none()
            record_route(reference_number, "DEMO" if is_demo_entity(entity) else ("WAZIPOS" if own else "FALLBACK"), system_till, entity=entity, amount=amount,
                         payer=mobile_money_phone, order_kind=str(purpose or "").lower()[:20])
        except Exception as e:  # noqa: BLE001 - only the record
            create_log("warning", f"Pay-in route for {reference_number} not recorded: {e}")

        # Return immediately, WebSocket will handle the rest
        return custom_success_message(
            0, "STK push initiated successfully",
            {
                "payment_id": sub_payment.id,
                "reference_number": reference_number,
                "amount": amount,
                "months": months,
                "status": "PENDING",
                "description": "Waiting for PIN entry.",
                "jambopay_response": result_json
            },
            "payment"
        )
        
    except Exception as e:
        create_log("error", str(e))
        return custom_error_response(1, f"Failed to create payment record: {str(e)}")
