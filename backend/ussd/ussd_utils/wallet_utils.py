from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
import json
import time
from payments.models import JambopayAccounts, EntitySubscriptions,EntitySubscriptionsDailyLog,UserAccountsPayouts,UserAccountsPayins
from intergrations.jambopay.jambopay_wallet import check_wallet_pin,set_wallet_pin,get_wallet_balance,validate_wallet_pin
from core.phone_number_utils import get_telco_by_phone_number
from authentication.utils.utils import generate_reference_number
from payments.utils.payment_utils import calculate_subscriptions_retention_today
from datetime import datetime
from intergrations.jambopay.jambopay_wallet import validate_wallet_pin,set_wallet_pin,change_wallet_pin
# from intergrations.jambopay.jambopay_mobile_checkout import jambopay_mobile_checkout
from intergrations.jambopay.jambopay_wallet import get_wallet_balance,check_wallet_pin, set_wallet_pin, payout_from_wallet_to_airtel,jambopay_authorize_wallet_payout,validate_wallet_pin,payout_from_wallet_to_mpesa_2,payout_from_wallet_to_mpesa,payout_from_wallet_to_till,payout_from_wallet_to_paybill,payout_from_wallet_to_bank
def get_wallet_by_msisdn(msisdn):
    if JambopayAccounts.objects.filter(kind="PERSONAL", phone=msisdn).exists():
        account = JambopayAccounts.objects.filter(kind="PERSONAL", phone=msisdn).first()
        return account
from core.date_utils import get_first_and_last_days_of_month
from intergrations.jambopay import jambopay_wallet
from payments.utils.user_account_payout_utils import getTotalAmount  # noqa: E402,F401 (kept for other callers)
from ussd.ussd_utils import payout_flow  # noqa: E402

# Manage payouts: 6*1*amount*channel*number*[extra*]pin (ussd/ussd_utils/payout_flow.py)


def get_payout_channel(channel_index, account_number):
    """Legacy channel names (kept for other callers)."""
    return {1: "JambopayWalletUser", 2: "TransferToBank", 3: "JambopayWalletUser", 4: "TillBusinessPayments", 5: "TillBusinessPayments"}.get(channel_index)


def _wallet_payout(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    if not account or not account.account_number:
        return "END You have no wallet on this number."
    retained = 0
    try:
        if account.entity_subscriptions.exists():
            retained = calculate_subscriptions_retention_today(msisdn) or 0
    except Exception:  # noqa: BLE001 - subscriptions are advisory here
        retained = 0
    from decimal import Decimal

    return payout_flow.step(splitted, 2, account.account_number, msisdn, f"Wallet {account.account_number}", "WaziPOS wallet payout", retained=Decimal(str(retained)))


def wallet_payout_1(splitted, msisdn):
    return _wallet_payout(splitted, msisdn)


wallet_payout_2 = wallet_payout_3 = wallet_payout_4 = wallet_payout_5 = wallet_payout_6 = wallet_payout_1


#mManage password
def wallet_manage_pin_1(splitted, msisdn):
        
        account = get_wallet_by_msisdn(msisdn)
        response = f"CON Manage pin for account {account.account_number}\n"
        response +="1. Password status \n"
        response +="2. Set password \n"
        response +="3. Change password \n"
        return response

def check_password_status_1(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    errors, result_json = check_wallet_pin(msisdn)

    if result_json:
        if result_json["status"]==True:
            resp = "Pin is set for your wallet"
        else:
            resp = "Pin is not set for your wallet"

        response = f"END Password status for account {account}\n"
        response +=resp
        return response
    else:
        response = f"END Password status for account {account}\n"
        for index, val in enumerate(errors):      
            response +=f"{val}\n" 
        return response


def set_password_1(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response = f"CON Set pin for account {account}\n"
    response +="Enter memorable 4 digit pin"
    return response

def set_password_2(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response = f"CON Set pin for account {account}\n"
    response +="Confirm your 4 digit pin"
    return response

def set_password_3(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    entry_1 = splitted[4]
    # entry_2 = splitted[5]

    if not entry_1.isnumeric():
        response = f"END Set pin for account {account}\n"
        response ="Pin can oly be numbers."
        return response
        
    else:
        errors, result = set_wallet_pin(msisdn,entry_1)
        if result:
            response = f"END Set pin for account {account}\n"
            response +=f"Pin is sucessfuly set as {entry_1}\n"
            response +="Your pin is your secret. Dont share with anyone\n"
            return response
        elif errors:
            response = f"END Set pin for account {account}\n"
            for index, val in enumerate(errors):      
                response +=f"{val}\n" 
            return response

def change_password_1(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response = f"CON Change pin for account {account}\n"
    response +="Enter current pin"
    return response

def change_password_2(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response = f"CON Change pin for account {account}\n"
    response +="Enter new pin"
    return response

def change_password_3(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response = f"CON Change pin for account {account}\n"
    response +="Confirm new pin"
    return response


def change_password_4(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    if not splitted[4] ==splitted[5]:
        response = f"END New pin not matching"
        return response
    else:
        json_resp = validate_wallet_pin(msisdn,splitted[3])
        print("resp",json_resp)
        if "status" in json_resp and json_resp['status']==True:
            print("resp",json_resp) 
            change_pin_response= change_wallet_pin(msisdn,splitted[4])
            print("change_pin_response",change_pin_response)
            if  not "statusCode" in change_pin_response:
                print("change_pin_response",change_pin_response)
                response = f"EN Change pin for account {account}\n"
                response +="Pin sucessfully changed"
                return response
            else:
                response =f"END Pin change failed"
                return response

        else:
            response ="END You entered wrong old pin. Please try again"
            return response



def wallet_subscriptions_1(splitted, msisdn):
    response = f"CON Wallet Subscriptions \n"
    response +="1. Available Subscriptions \n"
    response +="2. My Subscriptions \n"
    return response



# Opt Out


def wallet_opt_out_1(splitted, msisdn):
    response = "END handle wallet opt out"
    return response

# Subscriptions
def get_entity_subscriptions(msisdn):
    account = get_wallet_by_msisdn(msisdn)
    subscriptions = EntitySubscriptions.objects.filter(entity=account.holder.entity,is_active="true").all()
    return subscriptions

def all_subscriptions(splitted, msisdn):
    response = f"CON Select subscriptions to view options\n"
    subscriptions = get_entity_subscriptions(msisdn)
    if len(subscriptions)>0:
        
        for index, val in enumerate(subscriptions):
                        
            response +=f"{str(index+1)}. {val.title}-{val.scheduled_installment_amount} - ({val.schedule})\n"
        return response
    else:
        response ="END Your entity has no subscriptions set"
        return response

def all_subscriptions_subscription_options(splitted, msisdn):
    
    subscriptions = get_entity_subscriptions(msisdn)
    selected_subscription_index =int(splitted[3])-1
    
    selected_subscription = subscriptions[selected_subscription_index]
    response = f"CON {selected_subscription.title} \n"
    if selected_subscription:
        response =f"CON You selected {selected_subscription.title} at {selected_subscription.scheduled_installment_amount} {selected_subscription.schedule}\n"
        response +="1. Join Now \n"
        
        return response
    else:
        response =f"No subscription selected"

def all_subscriptions_join_pin(splitted,msisdn):
    subscriptions = get_entity_subscriptions(msisdn)
    selected_subscription_index =int(splitted[3])-1
    
    selected_subscription = subscriptions[selected_subscription_index]
    if selected_subscription:
        response= f"CON Join {selected_subscription.title} \n"
        response += f"Enter your pin to confirm"
        return response
    else:
        response = "END No such subscription"

def all_subscriptions_join(splitted, msisdn):
    
    validation = validate_wallet_pin(msisdn, splitted[-1])
    if "status" in validation and validation['status']==True:
        response = f"CON New subscription\n"
        account = get_wallet_by_msisdn(msisdn)
        subscriptions = get_entity_subscriptions(msisdn)
        selected_subscription_index =int(splitted[3])-1
        selected_subscription = subscriptions[selected_subscription_index]
        if selected_subscription in account.entity_subscriptions.all():
            response =f"END You are already subscribed to {selected_subscription.title}"
            return response
        else:
            account.entity_subscriptions.add(selected_subscription)
            account.save()
            response =f"END You successfully joined {selected_subscription.title} at {selected_subscription.scheduled_installment_amount} {selected_subscription.schedule}\n"
            return response
    else:
        response =f"END Pin validation in failed"
        return response

def my_subscriptions(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)
    response =f"CON Select subscription to view options\n"
    if len(account.entity_subscriptions.all())>0:
        for index, val in enumerate(account.entity_subscriptions.all()):
                        
            response +=f"{str(index+1)}. {val.title}-{val.scheduled_installment_amount}({val.schedule})\n"
        return response
    else:
        response = "END you have no subscriptions"
    return response


def my_subscriptions_2(splitted, msisdn):
    account = get_wallet_by_msisdn(msisdn)

    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        response = f"CON {selected_subscription.title} \n"
        response +="1. Installments Status \n"
        response +="2. Pay Pending Installments \n"
        response +="3. Pay All Installments \n"
        response +="4. Pay Out \n"
        response +="5. Quit \n"
        return response
    else:
        response="END Invalid choice"
        return response

def my_subscriptions_installments_status(splitted, msisdn):
    response=""
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        response= f"END {selected_subscription}\n"
        successful_instalments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="SUCCESS",entity_subscription=selected_subscription).count() 
        if successful_instalments>0:
            pending_installments=selected_subscription.total_installments-successful_instalments
            response += f"END You have {successful_instalments} succesful installments worthy KES {float(successful_instalments)*float(selected_subscription.scheduled_installment_amount)}. {pending_installments} installments worthy KES {float(pending_installments)*float(selected_subscription.scheduled_installment_amount)} to go \n"
            return response
        else:
            response+="END You have no installment yet"
            return response
    else:
        response="END Invalid choice"
        return response
    
def my_subscriptions_pay_pending_installments_1(splitted, msisdn):
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        pending_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="FAILED",entity_subscription=selected_subscription).count() 
        if pending_installments>0:
            pending_installments_value =(float(pending_installments)*float(selected_subscription.scheduled_installment_amount))+ (float(pending_installments)*float(selected_subscription.service_charge))
            response = f"CON {selected_subscription.title} \n"
            response +=f"Pay KES {pending_installments_value} for pending {pending_installments} installments \n"
            response +="Reply with 1 to pay using this phone number or enter new number"
            return response
    else:
        response="END Invalid choice"
        return response
    
def my_subscriptions_pay_pending_installments_2(splitted, msisdn):
    phone_number = msisdn
    formatted_phone_number=None
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1

    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        pending_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="FAILED",entity_subscription=selected_subscription).count() 
        if pending_installments>0:
            pending_installments_value =(float(pending_installments)*float(selected_subscription.scheduled_installment_amount))+ (float(pending_installments)*float(selected_subscription.service_charge))

        else:
            response="END You have no pending installments"
            return response
        
    if not splitted[-1] =="1":
        phone_number=splitted[-1]
    else:
        pass
    telco, formatted_phone_number=get_telco_by_phone_number(phone_number)
    reference_number=generate_reference_number(account.holder.entity,account.holder)
    if telco=="MPESA":
        payload = json.dumps({
            "orderId": reference_number,
            "amount": int(pending_installments_value),
            "callBackUrl": jambopay_callback_url(),
            "accountTo":  account.account_number,
            "description": "Merchant payment",
            "modeOfPayment": "MOBILE_MONEY",
            "provider": "Mpesa",
            "data": {
                "phoneNumber": formatted_phone_number,
                "serviceType": "MERCHANTPAYMENT"
            }
            })
    elif telco=="AIRTELMONEY":
        payload = json.dumps({
            "orderId": reference_number,
            "amount": int(pending_installments_value),
            "callBackUrl": jambopay_callback_url(),
            "accountTo":account.account_number, 
            "currency":"KES",
            "description": "TOPUP",
            "modeOfPayment": "MOBILE_MONEY",
            "provider": "AIRTELMONEY",
            "data": {
                "phoneNumber": formatted_phone_number,
                "serviceType": "MERCHANTPAYMENT" 
            }
            })
    # print("Result payload", payload)
    if payload:
        errors=[]
        result_json=None
        # errors, result_json = jambopay_mobile_checkout(payload)
        if  result_json:
            created = UserAccountsPayins.objects.create(
                entity_subscription=selected_subscription,
                account=account,
                reference_number=reference_number,
                payin_account_number = formatted_phone_number,
                payin_account_type=telco,
                rrn=result_json['rrn'],
                ref=result_json['ref'],
                status="INITIATED",
                narrative="SUBSCRIPTION",
                amount=pending_installments_value,
                entity=account.holder.entity,
                owner=account.holder
            )
            response=f"END Payment has been initiated on {formatted_phone_number}. Enter pin when prompted to complete"
            return response
        else:
            response="END Payment process failed. Please try again"
            return response
        
        
def my_subscription_opt_out_1(splitted,msisdn):
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]  
        response = f"CON Opt out of {selected_subscription}\n"
        response +="Enter pin to confirm"
        return response
    else:
        response = "END Invalid choice"
        return response

def my_subscription_opt_out_2(splitted,msisdn):
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]  
        json_resp = validate_wallet_pin(msisdn,splitted[-1])
        print("resp",json_resp)
        if "status" in json_resp and json_resp['status']==True:
            account.entity_subscriptions.remove(selected_subscription)
            response ="END You have opted out succesfully"
            return response
        else:
            response = "END You have entered wrong pin"
            return response

     


def my_subscriptions_pay_all_installments_1(splitted, msisdn):
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        successfull_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="SUCCESS",entity_subscription=selected_subscription).count() 
        pending_installments = selected_subscription.total_installments - successfull_installments
        if pending_installments>0:
            pending_installments_value =(float(pending_installments)*float(selected_subscription.scheduled_installment_amount))+ (float(pending_installments)*float(selected_subscription.service_charge))
            response = f"CON {selected_subscription.title} \n"
            response +=f"Pay KES {pending_installments_value} for {pending_installments} installments \n"
            response +="Reply with 1 to pay using this phone number or enter another"
            return response
    else:
        response="END Invalid choice"
        return response
    
def my_subscriptions_pay_all_installments_2(splitted, msisdn):
    phone_number = msisdn
    formatted_phone_number=None
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1

    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        successful_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="SUCCESS",entity_subscription=selected_subscription).count() 
        pending_installments = selected_subscription.total_installments - successful_installments
        
        if pending_installments>0:
            pending_installments_value =(float(pending_installments)*float(selected_subscription.scheduled_installment_amount))+ (float(pending_installments)*float(selected_subscription.service_charge))

    if not splitted[-1] =="1":
        phone_number=splitted[-1]
    else:
        phone_number=msisdn
    telco, formatted_phone_number=get_telco_by_phone_number(phone_number)
    print("telco",telco)
    print("formatted_phone_number",formatted_phone_number)
    reference_number=generate_reference_number(account.holder.entity,account.holder)
    if telco=="MPESA":
        payload = json.dumps({
            "orderId": reference_number,
            "amount": int(pending_installments_value),
            "callBackUrl": jambopay_callback_url(),
            "accountTo":  account.account_number,
            "description": "Merchant payment",
            "modeOfPayment": "MOBILE_MONEY",
            "provider": "Mpesa",
            "data": {
                "phoneNumber": formatted_phone_number,
                "serviceType": "MERCHANTPAYMENT"
            }
            })
    elif telco=="AIRTELMONEY":
        payload = json.dumps({
            "orderId": reference_number,
            "amount": int(pending_installments_value),
            "callBackUrl": jambopay_callback_url(),
            "accountTo":account.account_number, 
            "currency":"KES",
            "description": "TOPUP",
            "modeOfPayment": "MOBILE_MONEY",
            "provider": "AIRTELMONEY",
            "data": {
                "phoneNumber": formatted_phone_number,
                "serviceType": "MERCHANTPAYMENT" 
            }
            })
    # print("Result payload", payload)
    if payload:
        errors=[]
        result_json=None
        # errors, result_json = jambopay_mobile_checkout(payload)
        print("errors",errors)
        print("result_json",result_json)
        if  result_json:
            created = UserAccountsPayins.objects.create(
                entity_subscription=selected_subscription,
                account=account,
                reference_number=reference_number,
                payin_account_number = formatted_phone_number,
                payin_account_type=telco,
                rrn=result_json['rrn'],
                ref=result_json['ref'],
                status="INITIATED",
                narrative="SUBSCRIPTION",
                amount=pending_installments_value,
                entity=account.holder.entity,
                owner=account.holder
            )
            response=f"END Payment has been initiated on {formatted_phone_number}. Enter pin when prompted to complete"
            return response
        else:
            response="END Payment process failed. Please try again"
            return response
        


def my_subscription_pay_out_1(splitted,msisdn):
    selected_subscription=None
    amount_to_payout=0.00
    service_charge=0.00
    balance=0.00
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    account = get_wallet_by_msisdn(msisdn)
   
    payload = {
            "account_number": account.account_number
        }

    errors, balance_json = get_wallet_balance(payload)
    if balance_json:
        balance = balance_json["balance"]
    today=datetime.now()
    month =today.strftime('%B') 
    subscriptions = account.entity_subscriptions.all()
    selected_subscription_index = int(splitted[3])-1
    if selected_subscription_index< len(subscriptions):
        selected_subscription = subscriptions[selected_subscription_index]
        amount_to_payout = selected_subscription.principal_amount
        service_charge= selected_subscription.service_charge
       
    successfull_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="SUCCESS",entity_subscription=selected_subscription).count() 
    if successfull_installments==selected_subscription.total_installments and balance>(amount_to_payout+service_charge):
       
       
        if selected_subscription.payout_account_type =="AIRTELMONEY" or selected_subscription.payout_account_type =="MPESA" or selected_subscription.payout_account_type =="TILL": 
            # JamboPay SMSes the OTP that confirms it (next step).
            return payout_flow.prepare_subscription_payout(account.account_number, msisdn, selected_subscription, None)
        elif selected_subscription.payout_account_type =="PAYBILL":
            response =f"CON Pay KES {amount_to_payout} for {selected_subscription} to Paybill {selected_subscription.payout_account_number} \n"
            response +="Enter your account number (National ID)"
            return response
        else:
            response="END subscription payout account is not set"
            return response

    else:
        response=f"END You only have {successfull_installments}. Pay up all subscriptions to continue"
        return response

def _selected_subscription(account, splitted):
    try:
        index = int(splitted[3]) - 1
    except (TypeError, ValueError, IndexError):
        return None
    subscriptions = list(account.entity_subscriptions.all())
    return subscriptions[index] if 0 <= index < len(subscriptions) else None


def my_subscription_pay_out_2(splitted, msisdn):
    """6*3*2*s*4*x: x is the OTP (mobile / till) or the paybill account number."""
    account = get_wallet_by_msisdn(msisdn)
    if not account:
        return "END You have no wallet on this number."
    subscription = _selected_subscription(account, splitted)
    if not subscription:
        return "END Invalid option."
    if str(subscription.payout_account_type or "").upper() == "PAYBILL":
        return payout_flow.prepare_subscription_payout(account.account_number, msisdn, subscription, splitted[5])
    return payout_flow.send_subscription_payout(account.account_number, msisdn, splitted[5])


def create_user_account_payout(account,reference_number,result,payout_account_number,payout_account_type,narrative,selected_subscription):
    created =UserAccountsPayouts.objects.create(
        account_from=account,
        reference_number=reference_number,
        ref=result["ref"],
        payout_account_number=payout_account_number,
        payout_account_type=payout_account_type,
        entity_subscription=selected_subscription,
        narrative=narrative,
        owner=account.holder,
        entity=account.holder.entity

    )

    return created

def my_subscription_pay_out_paybill(splitted, msisdn):
    """6*3*2*s*4*account*otp: paybill subscription payouts."""
    account = get_wallet_by_msisdn(msisdn)
    if not account:
        return "END You have no wallet on this number."
    subscription = _selected_subscription(account, splitted)
    if not subscription:
        return "END Invalid option."
    return payout_flow.send_subscription_payout(account.account_number, msisdn, splitted[6])
