import datetime
import pyotp
import requests
import json
import http
from rest_framework import exceptions
from ..signals import generate_key
from authentication.models import Users
from core.utils import send_sms
from decouple import config

from . import utils
from utils.logging import create_log
from intergrations.jambopay.jambopay_create_user_profile import create_jambopay_profile
from payments.models import JambopayAccounts,PaymentServicesProvider
from payments.utils.user_wallets import record_wallet
from authentication.models import Entities

# from intergrations.jambopay_wallet import create_jambopay_user_profile


def create_user_jambopay_wallet_account(user_obj):
    """
    After the phone code is confirmed: open the person's WaziPOS wallet on that phone the one way
    (payments/utils/user_wallets). JamboPay is never asked which accounts the phone holds.
    """
    from payments.utils import user_wallets

    try:
        phone, _profile, profile_errors = user_wallets.ensure_profile(user_obj, msisdn=user_obj.phone)
        number = user_wallets.open_account(phone, f"{user_obj.first_name} {user_obj.last_name}".strip(), "WaziPOS wallet", profile_errors)
    except user_wallets.WalletError as e:
        return list(e.errors), None
    user_obj.is_jp_profile_updated = True
    user_obj.save(update_fields=["is_jp_profile_updated"])
    return [], record_wallet(user_obj, number, phone=phone)


def send_password(user, password):
    errors, _sent = send_sms(user.phone, f"Your Wazipos secret is {password}")
    return not errors

def send_new_password(user):
    from core.utils import  generate_password
    generated_password = generate_password()
    user.set_password(generated_password)
    user.save()
    message =f"Your Wazipos secret is {generated_password} .Keep it yor secret. Do NOT share with any person"
    errors, sent = send_sms(user.phone, message)
    return user

def send_sms_code(user):
    print("User at code", user)
    time_otp = None
    if user.phone_otp_verified == "true":
        raise exceptions.ValidationError("Phone number is already OTP verified")
    # Time based otp

    if user.key:
        time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
        time_otp = time_otp.now()
        print("User has key", user.key)
    else:
        print("User no key")
        user.key = generate_key()
        print("New generated  key", user.key)
        user.save()
        time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
        time_otp = time_otp.now()

    errors, _sent = send_sms(user.phone, f"Wazipos verification code is {time_otp}")
    return not errors

    # result_data =
    # print('user_phone_number', user_phone_number)
    # client.messages.create(
    #     body="Your verification code is "+time_otp,
    #     from_=twilio_phone,
    #     to=user_phone_number
    # )
    # return Response(status=200)


def verify_otp(user, data):
    if user.phone_otp_verified == "true":
        raise exceptions.ValidationError("User is phone number already verified")

    validate = None
    otp = data["otp"]
    try:
        validate = user.authenticate(int(otp))
        print("Validate",validate)
        if validate:
            user.phone_otp_verified = "true"
            user.save()
            # User wallets are opened separately (open to all, no entity needed).
            return True

        else:
            print("OTP  vefification  failed", user)
            return False
    except Exception as e:
        print("Should print")
        print("error at verify otp", str(e))


def verify_corporate_user_otp(data):
    user =None
    otp = None
    errors =[]
    validate = None
    if "phone" in data and not data["phone"]=="":
        if Users.objects.filter(phone=data["phone"]).exists():
            user = Users.objects.filter(phone=data["phone"]).first()
            if user.phone_otp_verified=="true":
                print("at OTP",user.phone_otp_verified)
                errors.append("Phone number is already OTP verified")
                return errors,None
        else:
            errors.append("User with provided phone number does not exists")
            return errors,None
            
    else:
        errors.append("Phone number is required")
        return errors, None

    if "otp" in data and not data["otp"]=="":
        otp = data["otp"]
    else:
        errors.append("OTP is required") 
        return errors, None

    try:
        validate = user.authenticate(int(otp))
        print("Validate",validate)
        if validate:
            user.phone_otp_verified = "true"
            user.is_verified="true"
            user.is_profile_verified=True   
            user.save()

            if  user.entity.entity_type=="HOSPITAL":
                return [], user
            else:
                errors, account= create_user_jambopay_wallet_account(user)
                # errors,user = utils.create_user_account(user)
                # print("at create acc",errors)
                # print("at create acc",user)
                if account:
                    new_user=send_new_password(user)
                    if new_user:
  
                        return [], user
                    else:
                        errors.append("Error occurred while sending sms")
                        return errors,new_user
                else:
                    return errors, None
        else:
            errors.append("OTP not verified")
            return errors, None
    except Exception as e:
        print("Should print")
        print("error at verify otp", str(e))
        return str(e), None


def generate_otp(user):
    time_otp = None
    if user.phone_otp_verified == "true":
        raise exceptions.ValidationError("Phone number is already OTP verified")
    # Time based otp

    if user.key:
        time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
        time_otp = time_otp.now()
        print("User has key", user.key)
    else:
        print("User no key")
        user.key = generate_key()
        print("New generated  key", user.key)
        user.save()
    time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
    time_otp = time_otp.now()

    return time_otp


def send_corporate_user_sms_code(data):
    errors =[]
    user = None
    if "phone" in data and not data["phone"]=="":
        if Users.objects.filter(phone=data["phone"]).exists():
            user = Users.objects.filter(phone=data["phone"]).first()
        else:
            errors.append("User with provided phone number not found")
            return errors,None
    else:
        errors.append("Phone number is required")
        return errors, None

    time_otp = None
    if user.phone_otp_verified == "true":
        errors.append("Phone number is already OTP verified")
        return errors, None
    # Time based otp
    else:
        if user.key:
            time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
            time_otp = time_otp.now()
            print("User has key", user.key)
        else:
            print("User no key")
            user.key = generate_key()
            print("New generated  key", user.key)
            user.save()
    time_otp = pyotp.TOTP(user.key, interval=300, digits=4)
    time_otp = time_otp.now()
    message =f"WaziPOS verification code id {time_otp}"
    errors, sent = send_sms(user.phone, message)
    print("errrors",errors)
    print("sent",sent)
    if not errors:
        return None, user
    else:
        return ["An error occurred"],None

# ==========================================================
# Customer order payment reminders (utils SendSMS action)
# ==========================================================

def send_customer_order_payment_reminder(customer_order_id, user):
    """
    Kept for app versions that still call the SendSMS action. The rules (owner or
    administrator only, 1 token per SMS, one per order every 12 hours) and the text are
    in retailers/utils/credit_reminders.py. Returns (errors, result).
    """
    from retailers.utils import credit_reminders

    try:
        result = credit_reminders.send(user, customer_order_id)
    except credit_reminders.ReminderError as e:
        return [str(e)], None
    return [], {**result, "next_reminder_at": result["next_at"]}
