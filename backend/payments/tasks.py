from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint

import json

from celery import Celery
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from . import models
import requests
import time
from django.conf import settings
from rest_framework.exceptions import APIException
from payments.models import EntitySubscriptionsPayouts,EntitySubscriptionsDailyLog
from core.date_utils import get_first_and_last_days_of_month
from datetime import datetime, timedelta,date
from authentication.utils.utils import generate_reference_number,use_reference_number
from intergrations.jambopay.jambopay_wallet import jambopay_wallet_checkout
from utils.logging import create_log
from payments.utils.payment_utils import get_service_charge
from core.utils import send_sms
from utils.logging import create_log
from intergrations.jambopay.jambopay_wallet import get_wallet_balance
from intergrations.jambopay.jambopay_check_payment_status import jambopay_check_payment_status
import math
from decouple import config
from wifi.models import WifiSubscriptionPayments
from wholesalers.models import RetailerOrderPayments
from rest_framework import status
import json
from payments.utils.system_till import get_jambopay_token  # cached JamboPay token

# from datetime import datetime
# from apscheduler.schedulers.background import BackgroundScheduler
# from intergrations.jambopay_wallet import get_auth_token
# from payments.models import Payments
# import requests
# from decouple import config


# def start():
#     scheduler = BackgroundScheduler()
#     scheduler.add_job(check_jambopay_payment_status, "interval", seconds=30)
#     scheduler.start()



#             return result_json
#     else:
#         print("No pending payments")
app = Celery()
channel_layer = get_channel_layer()


@app.task
def process_daily_entity_subscriptions():
    print("Loggingggg")
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    installments_this_month = 0
    # Personal wallets carrying product subscriptions (JambopayAccounts.entity_subscriptions).
    all_accounts = models.JambopayAccounts.objects.filter(kind="PERSONAL", entity_subscriptions__isnull=False).distinct()
    for account in all_accounts:
        subscriptions=[]
        balance =0.00
        subscriptions = account.entity_subscriptions.all()
        if len(subscriptions)<1:
            print("No subscriptions")
        else:
            payload = {
            "account_number": account.account_number
            }

            errors, balance_json =get_wallet_balance(payload)
            if balance_json and float(balance_json['balance'])>0:
                balance =float(balance_json['balance'])
                today=datetime.now()
                month =today.strftime('%B') 
                for subscription in subscriptions:
                    successful_installments_this_month = models.EntitySubscriptionsDailyLog.objects.filter(entity=subscription.entity,account_from=account,created__gte=first_day_this_month,status="SUCCESS",month=month).count()
                    if successful_installments_this_month>=subscription.total_installments:
                            print("User is fully subscribed")
                    else:
                        #Account has sufficient balance
                        if balance>=subscription.scheduled_installment_amount:
                            log = models.EntitySubscriptionsDailyLog.objects.create(entity=subscription.entity,entity_subscription=subscription,account_from=account,status="SUCCESS",month=month)
                            print("log",log.status)
                        else:
                            log = models.EntitySubscriptionsDailyLog.objects.create(entity=subscription.entity,entity_subscription=subscription,account_from=account,status="FAILED",month=month)
                            print("log",log.status)
            else:
                for subscription in subscriptions:
                    log = models.EntitySubscriptionsDailyLog.objects.create(entity=subscription.entity,entity_subscription=subscription,account_from=account,status="FAILED",month=month)
                    print("log",log.status)
                
                
      
def get_user_account_payins_today():
    
    qs = models.UserAccountsPayins.objects.filter(
            status="INITIATED"
        ).all().order_by("-created")

    return qs

def update_entity_subscription_installments(payment):
    first_day_this_month, last_day_this_month, days_in_month = get_first_and_last_days_of_month(datetime.now())
    today=datetime.now()
    month =today.strftime('%B') 
    successfull_installments = EntitySubscriptionsDailyLog.objects.filter(month=month,created__gte=first_day_this_month,status="SUCCESS",entity_subscription=payment.entity_subscription).count() 

    if successfull_installments >=payment.entity_subscription.total_installments:
        return
    else:
        pending_subscriptions = payment.entity_subscription.total_installments
        payable_subscriptions = int(math.floor(float(payment.amount)/float(payment.entity_subscription.scheduled_installment_amount)))
        print("payable_subscriptions",payable_subscriptions)
        if payable_subscriptions<pending_subscriptions:
            for x in range(payable_subscriptions):
                created =EntitySubscriptionsDailyLog.objects.create(entity=payment.entity,status="SUCCESS",entity_subscription=payment.entity_subscription,month=month,account_from=payment.account)
                delete =EntitySubscriptionsDailyLog.objects.filter(entity=payment.entity,status="FAILED",entity_subscription=payment.entity_subscription,month=month,account_from=payment.account).first()
                delete.delete()

        else:
            for x in range(pending_subscriptions):
                created =EntitySubscriptionsDailyLog.objects.create(entity=payment.entity,status="SUCCESS",entity_subscription=payment.entity_subscription,month=month,account_from=payment.account)
            if EntitySubscriptionsDailyLog.objects.filter(entity=payment.entity,status="FAILED",entity_subscription=payment.entity_subscription,month=month,account_from=payment.account).exists():
                deletes =EntitySubscriptionsDailyLog.objects.filter(entity=payment.entity,status="FAILED",entity_subscription=payment.entity_subscription,month=month,account_from=payment.account).all()
                for x in range(deletes.count()):
                    x.delete()
                    
@app.task
def check_user_account_pay_in_status():
    payment =None

   
    payments = get_user_account_payins_today()
    
    if len(payments) > 0:
        for payment in payments:
          
            errors, result_json= jambopay_check_payment_status(payment.ref)
            print("errors",errors)
            print("result_json",result_json)
            if result_json and result_json["status"] == "SUCCESS":
               
                payment.provider_reference_number = result_json["providerRef"]
                payment.status = result_json["status"]
                payment.description = result_json["description"]
                payment.save()
                
                if payment.entity_subscription:
                    update_entity_subscription_installments(payment)
                
            elif result_json and result_json["status"]=="FAILED":
                print("RESULT JSON",result_json)
                payment.status="FAILED"
                payment.description=result_json['description']
                payment.save()

            else:

                return errors
       
    
    else:
        print("No pending user account to sync")

@app.task
def check_entity_registration_fee_payment_status():
    print("Checking entity registration fee payments ")
    token=None
    entity_registration_fee_payments = models.EntityRegistrationFeePayments.objects.filter(status="INITIATED").all()
    if len(entity_registration_fee_payments) > 0 and token:
        for payment in entity_registration_fee_payments:
            
            headers = {
                "Authorization": "Bearer " + (token or ""),
            }
            print("REF", payment.psp_reference_number)
            result = jambopay.get(
                config(f"JAMBOPAY_BASE_URL")
                + f"/wallet/transaction/{payment.psp_reference_number}",
                headers=headers,
            )
            result_json = result.json()
            print("Result", result_json)
            if result_json and result_json["status"] == "SUCCESS":
                payment.provider_reference_number = result_json["providerRef"]
                payment.status = result_json["status"]
                payment.save()
                payment.entity.registration_fee_paid="true"
                payment.entity.is_subscribed=True
                payment.entity.save()
            else:
                payment.status = result_json["status"]
                payment.save()

            return result_json
    else:
        print("No pending entity registration fee payments")

# Poll transaction for status
@app.task
def process_wifi_payments():
    """
    Retired: payouts run only from process_order_payouts (every 2 minutes, wazi/celery.py).
    Kept so a stale schedule pointing here does nothing instead of failing.
    """
    return "payouts run from process_order_payouts"


@app.task
def process_order_payouts():
    """Pay out what buyers' order payments owe vendors, delivery persons and couriers (payments/utils/order_payouts.py)."""
    from payments.utils.order_payouts import run_payouts

    return run_payouts()


@app.task
def process_retailer_order_payments():
    """
    Retired: payouts run only from process_order_payouts (every 2 minutes, wazi/celery.py).
    Kept so a stale schedule pointing here does nothing instead of failing.
    """
    return "payouts run from process_order_payouts"


# ── JamboPay accounts screen (system super user): every 5 minutes while it is open ──
from celery import shared_task  # noqa: E402


@shared_task
def send_payout_reminders():
    """Daily: optional payout reminders on wallets (payments/utils/payout_reminders.py)."""
    from payments.utils.payout_reminders import send_due_reminders

    return send_due_reminders()


@shared_task
def refresh_jambopay_accounts(force=False):
    """Build the JamboPay accounts report and send it to open screens (payments/utils/jambopay_accounts_live.py)."""
    from payments.utils.jambopay_accounts_live import run_refresh

    return run_refresh(force=force)
