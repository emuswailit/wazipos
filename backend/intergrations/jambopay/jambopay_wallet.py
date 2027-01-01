from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
import requests
from decouple import config
from transport.models import TicketPayment
from core.responses import custom_error_response
import json
from payments.models import PaymentMethods,JambopayAccounts,JambopayUserProfiles
from utils.logging import create_log
from authentication.models import Entities, UserDocuments
from authentication.validators.authentication_models_validators import (
    validate_entity,
    validate_user,
)
from rest_framework import exceptions
from retailers.validators import model_validators
from retailers.models import CustomerOrderPayment
from django.db import transaction
from payments.validators import payments_models_validators


# from authentication.utils.utils import use_reference_number
token =None

from intergrations.jambopay.get_jp_token import get_auth_token  # the one cached JamboPay token


def _safe_json(res):
    """
    JamboPay's reply as a dict. An empty or non-JSON reply (e.g. a 403 with no body, an HTML error
    page) becomes {"statusCode": <HTTP status>, "message": [reason]} so callers' usual
    `"message" in result` / `"statusCode" in result` checks treat it as an error instead of crashing.
    """
    try:
        data = res.json()
        if isinstance(data, dict):
            return data
        return {"data": data}
    except ValueError:
        status = getattr(res, "status_code", 0)
        reason = ("JamboPay refused the request (HTTP 403): this API isn't enabled for WaziPOS's credentials"
                  if status == 403 else f"JamboPay answered HTTP {status} without details")
        return {"statusCode": status, "message": [reason]}


def legacy_money_token(fn_name):
    """
    The OLD wallet-to-wallet / direct payout helpers in this module never move money: every
    payout goes through the one payout core (payments/utils/payout_core.py — the payout ledger
    for the system till, user_wallets.py for people's own wallets). There is no switch to turn
    them back on; they always refuse.
    """
    try:
        from utils.logging import create_log

        create_log("warning", f"Legacy JamboPay money move {fn_name}() refused: payouts go through payments/utils/payout_core.py")
    except Exception:
        pass
    raise RuntimeError(f"{fn_name}: legacy JamboPay money moves are disabled; payouts go through payments/utils/payout_core.py")





def get_currencies():
    token =None
    headers = {
        "Authorization": "Bearer " + (token or ""),
    }
    result = jambopay.get(
        config(f"JAMBOPAY_BASE_URL") + f"/settings/currencies",
        headers=headers,
    )
    result_json = _safe_json(result)

    return [], result_json



@transaction.atomic
def create_own_jambopay_user_profile(user):
    errors=[]
    token = get_auth_token()
    payload = {
        "firstName": user.first_name,
        "lastName": user.last_name,
        "identityNumber": data.identifier_number,
        "identityType": data.identifier_type,
        "phoneNumber": user.phone,
        "gender": user.gender,
        "dateOfBirth": user.date_of_birth.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "county": "N/A",
        "physicalAddress": "N/A",
        "email": user.email,
    }

    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": "Bearer " + (token or ""),
    }
    result = jambopay.post(
        config("JAMBOPAY_BASE_URL") + "/wallet/profile", data=payload, headers=headers
    )
    profile = _safe_json(result)
    if "firstName" in profile and "lastName" in profile and "identityNumber" in profile:
        user.is_jp_profile_updated = True
        user.save()

        return [], profile
    else:
        
        for i in profile["message"]:
            errors.append(i)
        return errors, None



@transaction.atomic
def create_jambopay_user_profile(data, admin):
    errors = []
    # Only admins can create user profiles
    # if not admin.is_staff:
    #     errors.append("Not authorized")
    #     return errors, None
    # Check if user ID is supplied and retrive user from db
    if "user" in data:
        user = validate_user(data["user"])
        if JambopayUserProfiles.objects.filter(user=user).exists():
            errors.append("User has already created a profile at Jambopay")
            return errors, None
        # Check if user is verified
        if not user.is_verified:
            errors.append("User is not verified")
            return errors, None
    else:
        errors.append("User ID is required")
        return errors, None

    document = None

    # if UserDocuments.objects.filter(is_verified="true", owner=user).exists():
    #     document = UserDocuments.objects.filter(is_verified="true", owner=user).first()
    # else:
    #     errors.append("User has no verified KYC documents")
    #     return errors, None
    token = get_auth_token()
    payload = {
        "firstName": user.first_name,
        "lastName": user.last_name,
        "identityNumber": user.identifier_number,
        "identityType": user.identifier_type,
        "phoneNumber": user.phone,
        "gender": user.gender,
        "dateOfBirth": user.date_of_birth.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "county": "N/A",
        "physicalAddress": "N/A",
        "email": user.email,
    }

    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": "Bearer " + (token or ""),
    }
    result = jambopay.post(
        config("JAMBOPAY_BASE_URL") + "/wallet/profile", data=payload, headers=headers
    )
    profile = _safe_json(result)
    if "firstName" in profile and "lastName" in profile and "identityNumber" in profile:
        user.is_jp_profile_updated = True
        user.save()
        # User profile succesfully created
        # created = JambopayUserProfiles.objects.create(
        #     psp_id=data["psp"],
        #     user=user,
        #     profile_id=profile["id"]
        # )
        return [], profile
    else:
        
        for i in profile["message"]:
            errors.append(i)
        return errors, None
    

def get_wallet_balance(data):
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
        "accountNo": data['account_number']
    })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/balance",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json



def create_user_jambopay_profile_account(data, user):
    query_user = None
    query_entity=None
    profile = None
    errors = []
    if "psp" in data and not data["psp"]=="":
            psp = payments_models_validators.validate_psp_exists(data["psp"])

    # if not user.is_staff:
    #     errors.append("Not authorised")
    #     return errors, None
        
    if not "entity" in data or data["entity"] == "":
        errors.append("Entity ID is required")
        return errors, None
    else:
        query_entity = validate_entity(data["entity"])
    if JambopayAccounts.objects.filter(kind="BUSINESS", entity=query_entity, account_number__isnull=False, status__in=JambopayAccounts.USABLE).exists():
        errors.append("Entity already has a Jambopay account")
        return errors, None
        
    
    if not "user" in data or data["user"] == "":
        errors.append("User ID is required")
        return errors, None
    else:
        query_user = validate_user(data["user"])

    if not "currency" in data or data["currency"] == "":
        errors.append("Currency is required")
        return errors, None
    
    if not query_entity.owner==query_user:
        errors.append("Selected user is not owner of selected entity")
        return errors, None
    
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    data=json.dumps({
        "currency": "KES",
        "phoneNumber": query_user.phone, 
        "name": query_entity.title,
        "description": "Nachao Account",
        "accountNo": config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"), 
        "accountType": "Individual"
    })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/account",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "accountNo" in result_json:
        from payments.utils.entity_wallets import record_business_wallet

        created = record_business_wallet(query_entity, query_user, result_json["accountNo"], result_json.get("name"), query_user.phone)

        
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)

            return errors, None


@transaction.atomic
def create_whitelabel_profile(user):
    errors = []
 
    # Check if user ID is supplied and retrive user from db
    if "user" in data:
        user = validate_user(data["user"])
        if JambopayUserProfiles.objects.filter(user=user).exists():
            errors.append("User has already created a profile at Jambopay")
            return errors, None
        # Check if user is verified
        if not user.is_verified:
            errors.append("User is not verified")
            return errors, None
    else:
        errors.append("User ID is required")
        return errors, None

    document = None

    if UserDocuments.objects.filter(is_verified="true", owner=user).exists():
        document = UserDocuments.objects.filter(is_verified="true", owner=user).first()
    else:
        errors.append("User has no verified KYC documents")
        return errors, None
    token = get_auth_token()
    data = {
        "firstName": user.first_name,
        "lastName": user.last_name,
        "identityNumber": document.document_number,
        "identityType": document.document_type,
        "phoneNumber": user.phone,
        "gender": user.gender,
        "dateOfBirth": user.date_of_birth.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "county": user.county.title,
        "physicalAddress": user.constituency.title,
        "email": user.email,
    }

    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": "Bearer " + (token or ""),
    }
    result = jambopay.post(
        config("JAMBOPAY_BASE_URL") + "/wallet/profile", data=data, headers=headers
    )
    profile = _safe_json(result)
    if "firstName" in profile and "lastName" in profile and "identityNumber" in profile:
        # User profile succesfully created
        created = JambopayUserProfiles.objects.create(
            psp_id=data["psp"],
            user=user,
            profile_id=profile["id"]
        )
        return [], profile
    else:
        
        for i in profile["message"]:
            errors.append(i)
        return errors, None

def create_whitelabel_account(user,psp):
    errors =[]
    token = get_auth_token()
    
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    data=json.dumps({
        "currency": "KES",
        "phoneNumber": user.phone, 
        "name": user.entity.title,
        "description": "Nachao Account",
        "accountNo": config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"), 
        "accountType": "Individual"
    })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/account",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "accountNo" in result_json:
        from payments.utils.entity_wallets import record_business_wallet

        created = record_business_wallet(user.entity, user.entity.owner or user, result_json["accountNo"], result_json.get("name"), user.phone)

        
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)

            return errors, None

def pay_entity_registration_fee(data, user):
    errors = []
    if not "entity" in data or data["entity"] == "":
        errors.append("Entity ID is required")
        return errors, None

    entity = validate_entity(data["entity"])
    if not entity.plan:
        errors.append("Entity has no plan")
        return errors, None
    # reference_number = generate_reference_number(entity, user)
    token = get_auth_token()
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    if reference_number:
        data = json.dumps(
            {
                "orderId": f"{reference_number}",
                "amount": f"{float(entity.plan.registration_fee)}",
                "callBackUrl": jambopay_callback_url(),
                "accountTo": collection_account(),
                "description": "Merchant payment",
                "modeOfPayment": "MOBILE_MONEY",
                "provider": "Mpesa",
                "data": {
                    "serviceType": config("JAMBOPAY_SERVICE_TYPE_1"),
                    "phoneNumber": f"{user.phone}",
                },
            }
        )

        result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/checkout/express",
            data=data,
            headers=headers,
        )
        result_json = _safe_json(result)
        print("RESULT JSON", result_json)
        payment_method = PaymentMethods.objects.filter(title="MPESA").first()
        default_entity = Entities.objects.filter(entity_type="DEFAULT").first()
        # payment = CustomerOrderPayment.objects.create(
        #     paying_entity=entity,
        #     receiving_entity=default_entity,
        #     payment_method=payment_method,
        #     reference_number=reference_number,
        #     psp_reference_number=result_json["ref"],
        #     provider_reference_number="",
        #     amount=float(entity.plan.registration_fee),
        #     narration="REGISTRATION",
        #     currency=result_json["currency"],
        #     owner=user,
        #     entity=default_entity,
        #     status="PENDING",
        # )
        return errors, result_json
    else:
        return errors, None



@transaction.atomic
def customer_order_payment(data,user):
    print("DaTA",data)
    payment_method=None
    default_entity=None
    payment_method=None
    if Entities.objects.filter(entity_type="DEFAULT").exists():
        default_entity=Entities.objects.filter(entity_type="DEFAULT").first()
    query_entity=None
    query_order=None
    phone_number=""
    errors=[""]
    payment =None
    psp_id=""
    if not "phone_number" in data or data["phone_number"] == "":
        errors.append("Phone number required")
        return errors, None
    else:
        phone_number = data["phone_number"]
    
    if not "payment_method" in data or data["payment_method"] == "":
        errors.append("Payment method ID required")
        return errors, None
    else:
        payment_method = data["payment_method"]

    if not "entity" in data or data["entity"] == "":
        errors.append("Entity ID is required")
        return errors, None
    else:
        query_entity = validate_entity(data["entity"])
    if not "psp" in data or data["psp"] == "":
        errors.append("PSP ID is required")
        return errors, None
    else:
        psp_id = data["psp"]
    
    if not "order" in data or data["order"] == "":
        errors.append("Order ID is required")
        return errors, None
    else:
        query_order=model_validators.validate_customer_order(data["order"])

    token = get_auth_token()
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    from payments.utils.entity_wallets import EntityWalletError, collection_target

    try:  # straight into the shop's own collection wallet
        account_to = collection_target(query_order.entity, query_order.document_number, order=query_order,
                                       amount=int(query_order.order_net_price_total), payer=phone_number)
    except EntityWalletError as e:
        return [e.message], None
    data = json.dumps({
        "orderId": query_order.document_number,
        "amount": int(query_order.order_net_price_total),
        "callBackUrl": jambopay_callback_url(),
        "accountTo":  account_to,
        "description": "Merchant payment",
        "modeOfPayment": "MOBILE_MONEY",
        "provider": "Mpesa",
        "data": {
            "phoneNumber": phone_number,
            "serviceType": "MERCHANTPAYMENT"
        }
        })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/checkout/express",
            data=data,
            headers=headers,
        )


    result_json=_safe_json(result)
    if "ref" in result_json:
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)
            return errors, None



def initiate_jambopay_settlement(data):
    errors =[]
    settlement=None

    token = legacy_money_token("initiate_jambopay_settlement")
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/transaction/transfer",
            data=data,
            headers=headers,
        )


    result_json=_safe_json(result)
    print("settlement result",result_json)
    if "ref" in result_json:
        settlement=result_json
        return [], settlement
    elif result_json["message"]:
        for m in result_json["message"]:
            errors.append(m)
        return errors, None


    # if len(errors)>0:
    #     return errors, None
    # else:
    #     return [], settlement


def jambopay_wallet_checkout(data):
    token = get_auth_token()
    print("dataa",data)

    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    data=json.dumps(data)
   
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/checkout/express",
            data=data,
            headers=headers,
        )
    print("res", result)
    result_json=_safe_json(result)
    # Paid straight from a person's WaziPOS wallet (My Wallet) or a business's collection wallet
    # (business wallet reports): recorded against that wallet. Never fails the payment.
    try:
        from payments.utils.business_wallet_summary import record_purchase
        from payments.utils.user_wallets import record_wallet_purchase

        payload = json.loads(data)
        if record_wallet_purchase(payload, result_json) is None:
            record_purchase(payload, result_json)
    except Exception:  # noqa: BLE001
        pass
    return result_json
  
def jambopay_authorize_transaction(otp, ref):
    token = legacy_money_token("jambopay_authorize_transaction")
    data = {
        "otp": otp,
        "ref": ref,  
        "verificationType":"PIN"
        }

    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    data=json.dumps(data)
   
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/transaction/authorize",
            data=data,
            headers=headers,
        )
   
    result_json=_safe_json(result)
    print("res", result_json)
    return result_json

def jambopay_authorize_wallet_payout(otp, ref):
    # Payouts are released with the OTP JamboPay SMSes to the holder (2026-12-11), never a PIN.
    errors = []
    token = legacy_money_token("jambopay_authorize_wallet_payout")
    payload = json.dumps({
        "otp": otp,
        "ref": ref,
        "verificationType":"OTP"
        })

    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }

    try:
        jambopay.post(
                config("JAMBOPAY_BASE_URL") + "/payout/authorize",
                data=payload,
                headers=headers,
            )
        print("At authorize payout",otp+ref)
        return "OK"
    except Exception as e:
        print("Error", str(e))
        return "ERROR"
    # return result
    # result_json=_safe_json(result)
    # print("rs", result)
    # if "message" in result_json:
    #     for i in result_json["message"]:
    #         errors.append(i)
    #     return errors, None
    # else :
    #     return [],result_json 


   
#     result_json=_safe_json(result)
#     print("res", result_json)
#     return result_json

def payout_commission(amount,account_from,user,pin):
    from authentication.utils.utils import generate_reference_number
    import math
    commision_percent =0.5
    commission_amount = math.ceil(amount * commision_percent/100)
    reference_number = generate_reference_number(user.entity,user)
    token =None
    payload = json.dumps({
    "callbackUrl": config("PEER_TO_PEER_TRANSFER_CALLBACK"),
    "amount": commission_amount,
    "accountTo": collection_account(),
    "accountFrom":account_from, 
    "orderId": reference_number,
    "verificationType":"PIN",
  
    })

    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/transaction/transfer",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)
    print("payout comm", result_json)

    if result_json and "ref" in result_json:
        payload1 = json.dumps({
        "otp": pin,
        "ref": result_json['ref'], 
        "verificationType":"PIN"
        })
        result1 = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/transaction/authorize",
            data=payload1,
            headers=headers,
        )
        result_json1=result1.json()
        print("commision", result_json1)


    # print("waalet to airtel result", result_json)
    # if "message" in result_json:
    #     for i in result_json["message"]:
    #         errors.append(i)
    #     return errors, None
    # else :
    #     return [],result_json

def jambopay_check_wallet_payment_status(psp_reference_number):
    errors = []
    description = "NA"
    # The shared, cached status check (one JamboPay call however many ask; spaced while pending).
    result = jambopay.status_response(psp_reference_number)
    result_json = _safe_json(result)

      
    return result_json

def payout_from_wallet_to_mpesa(account_from, account_ref, account_number, amount, reference_number,user,pin):
    
    token = legacy_money_token("payout_from_wallet_to_mpesa")

    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    payload = json.dumps({
        "amount": amount,
        "accountFrom": account_from,
        "orderId": reference_number,
        "provider": "MOMO_B2C",
        "payTo": {
            "accountRef": account_ref,
            "accountNumber": account_number
        },
        "callBackUrl": jambopay_callback_url(),
        "narration": "Send Money to MPesa",
        "verificationType":"PIN"
        })

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to mpesa result", result_json)
    if "message" in result_json:
       
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        # payout_commission(amount,account_from,user,pin)
        return [],result_json
    
def payout_from_wallet_to_mpesa_2(data):
    
    token = legacy_money_token("payout_from_wallet_to_mpesa_2")

    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }


    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to mpesa result", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        # payout_commission(amount,account_from,user,pin)
        return [],result_json

def payout_from_wallet_to_bank(account_from, account_number, account_ref, amount, bank_code, reference_number):
    
    token = legacy_money_token("payout_from_wallet_to_bank")
    payload = json.dumps({
        "amount": amount,
        "accountFrom": account_from,
        "orderId": reference_number,
        "provider": "BANK",
        "payTo": {
            "accountRef": account_ref,
            "accountNumber":account_number,
            "bankCode": bank_code,
        },
        "callBackUrl": jambopay_callback_url(),
        "narration": "Wallet account withdrawal to bank",
        "verificationType":"PIN"
   
    })
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to bank result", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json
def payout_from_wallet_to_bank_2(payload):
    
    token = legacy_money_token("payout_from_wallet_to_bank_2")

    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to bank result", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json
    
def payout_from_wallet_to_till(account_from, account_number, amount, reference_number):
    
    token = legacy_money_token("payout_from_wallet_to_till")
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    payload = json.dumps({
        "amount": amount,
        "accountFrom": account_from,
        "orderId":reference_number,
        "provider": "MOMO_B2B",
        "payTo": {
            "accountNumber": account_number
        },
        "callBackUrl": jambopay_callback_url(),
        "narration": "Wallet to MPesa Till NO.",  
        "verificationType":"PIN"
        })

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to bank result", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json
    
def payout_from_wallet_to_paybill(payload):
    
    token = legacy_money_token("payout_from_wallet_to_paybill")

    # payload = json.dumps({
    #         "amount": amount,
    #         "accountFrom": account_from,
    #         "orderId": reference_number,
    #         "provider": "MOMO_B2B",
    #         "payTo": {
    #             "accountRef": account_number,
    #             "accountNumber": paybill_number
    #         },
    #         "callBackUrl": jambopay_callback_url(),
    #         "narration": "Wallet account withdrawal to pay bill",
    #           "verificationType":"PIN"
    #     })
    # print("payload at paybill", payload)
    # errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)
    print("result at paybill", result_json)

    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json

def payout_from_wallet_to_airtel(payload):
    
    token = legacy_money_token("payout_from_wallet_to_airtel")
    # payload = json.dumps({
    #     "amount": amount,
    #     "accountFrom": account_from,
    #     "orderId": reference_number,
    #     "provider": "MOMO_B2C",
    #     "payTo": {
    #         "accountRef": account_ref,
    #         "accountNumber": account_number,
    #     },
    #     "callBackUrl": jambopay_callback_url(),
    #     "narration": "Payout to Airtel Money",
    #       "verificationType":"PIN"
    #     })
    print("waalet to airtel data", payload)
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/payout",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)

    print("waalet to airtel result", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json
    


def check_wallet_pin(phoneNumber):
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
        "phoneNumber":phoneNumber
    })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/pin/check",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    print("rs", result_json)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json    
    
def set_wallet_pin(phoneNumber, pin):
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
        "phoneNumber": phoneNumber,
        "pin": pin
        })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/pin/set",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "message" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json  
    
def validate_wallet_pin(phoneNumber, pin):
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
        "phoneNumber": phoneNumber,
        "pin": pin
        })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/pin/validate",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "statusCode" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],result_json["message"]



def change_wallet_pin(phoneNumber, pin):
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
        "phoneNumber": phoneNumber,
        "pin": pin
        })
    result = jambopay.patch(
            config("JAMBOPAY_BASE_URL") + "/pin/update",
            data=data,
            headers=headers,
        )
    result_json=_safe_json(result)
    create_log("error",result_json)
    if "statusCode" in result_json:
        for i in result_json["message"]:
            errors.append(i)
        return errors, None
    else :
        return [],"Pin updated succesfully"  

def iprs_verify(idNumber):
    # Switched off (settings.IPRS_ENABLED): never asked, never paid for.
    from django.conf import settings as django_settings

    if not getattr(django_settings, "IPRS_ENABLED", False):
        return ["IPRS checks are switched off"], None
    # Paid per lookup: the same ID at most 5 times a day, plus the platform's daily budget.
    from core.rate_limits import daily_budget, hit

    limited = hit("iprs-id", idNumber, [(86400, 5)]) or daily_budget("iprs")
    if limited:
        return [limited], None
    token = get_auth_token()
    errors=[]
    headers = {
        "Content-Type": "application/json",
         "Authorization": "Bearer " + (token or ""),
        
    }
    data=json.dumps({
    "idNumber": idNumber
    })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/iprs/verify",
            data=data,
            headers=headers,
        )
    # Never print or log the reply: it is the person's register entry.
    return iprs_result(result.status_code, _safe_json(result))


def iprs_result(http_status, body):
    """
    (errors, record) from an /iprs/verify reply. JamboPay's documented error is
    {"status": 404, "message": [..]} (older ones say "statusCode"). Callers check the record's fields.
    """
    if http_status == 429 or http_status >= 500:
        return ["The ID register could not be reached. Try again in a few minutes."], None
    if http_status >= 400 or "statusCode" in body or str(body.get("status", "")).strip().isdigit():
        message = body.get("message") or "No record was found for that ID number"
        return [str(m) for m in message if m] if isinstance(message, list) else [str(message)], None
    return [], body


def mpesa_checkout(amount,phone_number, reference_number):
    errors =[]
    token = get_auth_token()
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }
    
    data = json.dumps({
        "orderId": reference_number,
        "amount": amount,
        "callBackUrl": jambopay_callback_url(),
        "accountTo":  collection_account(),
        "description": "Merchant payment",
        "modeOfPayment": "MOBILE_MONEY",
        "provider": "Mpesa",
        "data": {
            "phoneNumber": phone_number,
            "serviceType": "MERCHANTPAYMENT"
        }
        })
    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/checkout/express",
            data=data,
            headers=headers,
        )


    result_json=_safe_json(result)
    if "ref" in result_json:
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)
            return errors, None


def create_white_label_account(account_name,account_type, description, phone):
    errors =[]
    token = get_auth_token()
    payload=json.dumps({
                    "currency": "KES",
                    "phoneNumber": phone, 
                    "name": account_name,
                    "description": description,
                    "accountNo": config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"), 
                    "accountType":account_type
                })
    headers = {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + (token or ""),
    }

    result = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/wallet/account",
            data=payload,
            headers=headers,
        )
    result_json=_safe_json(result)
    if "accountNo" in result_json:
        
        return [], result_json
    else:
        if "message" in result_json:
            for m in result_json["message"]:
                errors.append(m)

            return errors, None