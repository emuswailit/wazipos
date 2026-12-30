from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
import datetime
from django.shortcuts import render
from django.utils import timezone
from django.db import connections
from django.views.decorators.clickjacking import xframe_options_exempt
import json
import requests
import time
from django.http import JsonResponse
from utils.logging import create_log
from wifi.models import WifiSubscriptions, WifiTarrifs, WifiSubscriptionPayments, WifiRouters
from authentication.utils.utils import get_telco_by_phone_number, generate_reference_number, use_reference_number
from intergrations.jambopay.jambopay_check_payment_status import check_payment_status
from decouple import config
import re
import datetime
from django.db import transaction, connections
from django.utils import timezone
from django.shortcuts import render, redirect
from payments.models import JambopayAccounts
import datetime
from django.utils import timezone
from django.db import connections
from django.shortcuts import render
from django.http import JsonResponse
from django.views.decorators.clickjacking import xframe_options_exempt
import requests
from django.http import JsonResponse
from django.shortcuts import redirect
from django.urls import reverse
import urllib.parse
from payments.utils.system_till import get_jambopay_token  # cached JamboPay token


TRIAL_DONE_MESSAGE = "You've already used your free trial on this device. Pick a package below to keep browsing."


def _norm_mac(mac):
    """aa:bb:cc:dd:ee:ff, whatever the router sent (AA-BB-…, aabbcc…)."""
    raw = re.sub(r"[^0-9a-f]", "", str(mac or "").lower())
    return ":".join(raw[i:i + 2] for i in range(0, 12, 2)) if len(raw) == 12 else str(mac or "").strip().lower()


def trial_used(mac):
    """
    Has this device already had a free trial? The ONE rule, used both to hide the
    trial button on the packages page and to refuse a second trial: any past
    subscription on a free (KES 0) package, on any router.
    """
    mac = _norm_mac(mac)
    if not mac:
        return False
    variants = {mac, mac.replace(":", "-"), mac.replace(":", ""), mac.upper(), mac.replace(":", "-").upper()}
    return WifiSubscriptions.objects.filter(mac_address__in=variants, tariff_selected__price=0).exists()


def trial_tariff_for(router_obj):
    """The free package to give: this hotspot's own, else none configured."""
    if router_obj is None or not router_obj.entity_id:
        return None
    return WifiTarrifs.objects.filter(entity=router_obj.entity, price=0).first()


@xframe_options_exempt
def hotspot_login_view(request):
    """
    Handles the landing page logic (GET) by looking up subscriptions natively 
    in Kenyan local time, and initializes mobile money STK checkouts (POST).
    """
    tariffs = []
    router_obj = None

    # --- 📡 FIRST HANDSHAKE SUB-BRANCH (GET) ---
    if request.method == "GET":
        mac = request.GET.get('mac', '').strip().lower()
        nas_id = request.GET.get('nas_id', '').strip()
        router_ip = request.GET.get('router_ip', '').strip()
        login_url = request.GET.get('login_url', '').strip()
        
        create_log("info", f"First Handshake GET - MAC: {mac}, NAS: {nas_id}")
        
        router_obj = WifiRouters.objects.filter(nas_id=nas_id).first() if nas_id else None
        if router_obj and router_obj.entity:
            tariffs = WifiTarrifs.objects.filter(entity=router_obj.entity).exclude(price=0).order_by('price')
        
        # 🛠️ RAW NATIVE LOCAL TIME: Fetches local time directly without UTC translation shifts
        now_local = datetime.datetime.now()
        
        # Validate unexpired access directly inside raw local database indices
        active_sub = WifiSubscriptions.objects.filter(
            mac_address=mac, 
            is_active="true", 
            valid_to__gt=now_local  # Directly evaluated against local Kenyan Time
        ).order_by('-valid_to').first()
        
        # 🔑 SUBSCRIPTION FOUND: Sync to RADIUS and log the client in instantly
        if active_sub:
            create_log("info", f"Active subscription valid until {active_sub.valid_to} matched for device: {mac}.")
            
            # FreeRADIUS month-first padding adjustment layout for single-digit days
            day = active_sub.valid_to.day
            day_str = f" {day}" if day < 10 else str(day)
            expiration_string = active_sub.valid_to.strftime(f"%b {day_str} %Y %H:%M:%S")
            
            remaining_seconds = int((active_sub.valid_to.replace(tzinfo=None) - now_local).total_seconds())
            bandwidth_limit = getattr(active_sub.tariff_selected, 'bandwidth_limit', "2M/4M")
            
            try:
                with connections['radius'].cursor() as cursor:
                    cursor.execute("DELETE FROM radcheck WHERE username = %s", [mac])
                    cursor.execute("DELETE FROM radreply WHERE username = %s", [mac])
                    
                    cursor.execute("INSERT INTO radcheck (username, attribute, op, value) VALUES (%s, 'Cleartext-Password', ':=', %s)", [mac, mac])
                    cursor.execute("INSERT INTO radcheck (username, attribute, op, value) VALUES (%s, 'Expiration', ':=', %s)", [mac, expiration_string])
                    cursor.execute("INSERT INTO radreply (username, attribute, op, value) VALUES (%s, 'Session-Timeout', '=', %s)", [mac, str(remaining_seconds)])
                    cursor.execute("INSERT INTO radreply (username, attribute, op, value) VALUES (%s, 'Mikrotik-Rate-Limit', '=', %s)", [mac, bandwidth_limit])
                create_log("info",f"URL: {login_url}")
                return render(request, 'wifi/hotspot/connecting.html', {
                    'login_url': login_url, 'username': mac, 'password': mac, 'psp_ref': '', 'nas_id': nas_id,
                    'message': 'Welcome back! Syncing your active session parameters...'
                })
            except Exception as radius_error:
                create_log("error", f"Auto-Sync FreeRADIUS GET view failure: {str(radius_error)}")
        else:
            create_log("info", "No active subscription")
        # Trial button: only when this hotspot offers a free package AND this device
        # hasn't had a trial (same rule the trial view enforces: trial_used).
        has_used_trial = trial_used(mac)
        eligible_for_trial = bool(mac) and not has_used_trial and trial_tariff_for(router_obj) is not None
        create_log("info", f"Trial check {mac}: used={has_used_trial} offered={eligible_for_trial}")
        
        # Default Fallback: No subscription active -> serve landing choice screen
        return render(request, 'wifi/hotspot/login.html', {
            'title': router_obj.title if router_obj else 'Wazi WiFi',
            'router_ip': router_ip, 'mac': mac, 'tariffs': tariffs, 'login_url': login_url, 'nas_id': nas_id, 'eligible_for_trial': eligible_for_trial,
            'message': 'Router identification error' if (nas_id and not router_obj) else ''
        })

    # --- 💳 STK PAYMENT CHECKOUT INITIALIZATION (POST) ---
    if request.method == "POST":
        tariff_id = request.POST.get('tariff')
        phone = request.POST.get('phone_number', '').strip()
        router_ip = request.POST.get('router_ip', '').strip()
        mac = request.POST.get('mac_address', '').strip().lower()
        nas_id = request.POST.get('nas_id', '').strip()
        login_url = request.POST.get('login_url', '').strip()
        
        router_obj = WifiRouters.objects.filter(nas_id=nas_id).first() if nas_id else None
        if router_obj and router_obj.entity:
            tariffs = WifiTarrifs.objects.filter(entity=router_obj.entity).exclude(price=0).order_by('price')
            
        if not router_obj or not router_obj.entity.administrator:
            query_params = urllib.parse.urlencode({
            'message': 'Router details not retrieved.',
            'login_url': login_url,
            'mac': mac,
            'nas_id': nas_id,
            'router_ip': router_ip
            })
            return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
            # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Entity administrator configuration error.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

        # No collection account: the hotspot sells nothing through WaziPOS (user rule, 2026-12-15).
        from payments.utils.entity_wallets import collection_wallet, is_demo_pay_in

        user_account = collection_wallet(router_obj.entity)
        if user_account is None and is_demo_pay_in(router_obj.entity):
            user_account = JambopayAccounts.personal(router_obj.entity.administrator)
        tariff_obj = WifiTarrifs.objects.filter(id=tariff_id).first()
        
        if not user_account or not tariff_obj:
            query_params = urllib.parse.urlencode({
            'message': ("This hotspot isn't selling WiFi through WaziPOS yet. Ask the staff for access."
                        if not user_account else 'That package was not found.'),
            'login_url': login_url,
            'mac': mac,
            'nas_id': nas_id,
            'router_ip': router_ip
            })
            return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
            # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'System account tracking failure status.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

        telco, formatted_phone_number = get_telco_by_phone_number(phone)
        reference_number = generate_reference_number(tariff_obj.entity, tariff_obj.owner)

        from payments.utils.entity_wallets import pay_in_target, route_for

        route, wallet_no = route_for(tariff_obj.entity)  # the hotspot owner's own collection wallet
        payload_data = {
            "orderId": reference_number, "amount": int(tariff_obj.price),
            "accountTo": pay_in_target(tariff_obj.entity, reference_number, wallet_no, route, amount=int(tariff_obj.price),
                                       payer=formatted_phone_number, order_kind="wifi", order_id=str(tariff_obj.pk)),
            "description": f"WiFi Sub - {mac}", "modeOfPayment": "MOBILE_MONEY",
            "provider": "Mpesa" if telco == "MPESA" else "AIRTELMONEY",
            "data": {"phoneNumber": formatted_phone_number, "serviceType": "MERCHANTPAYMENT"}, "callBackUrl": jambopay_callback_url()
        }
        if telco == "AIRTELMONEY": 
            payload_data["currency"] = "KES"

        try:
            auth_error, token = get_jambopay_token()
            if not token:
                raise RuntimeError(auth_error or "JamboPay did not issue a token")
            
            checkout_res = jambopay.post(config("JAMBOPAY_BASE_URL") + "/checkout/express", data=json.dumps(payload_data), headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "Accept": "*/*"}, timeout=10)
            result_json = checkout_res.json()
        except Exception as e:
            create_log("error", f"Payment Gateway Handshake Interrupted: {str(e)}")
            query_params = urllib.parse.urlencode({
            'message': 'Payment services offline. Please attempt again shortly.',
            'login_url': login_url,
            'mac': mac,
            'nas_id': nas_id,
            'router_ip': router_ip
            })
            return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
            # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Payment services offline. Please attempt again shortly.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

        if result_json and result_json.get("ref"):
            psp_ref = result_json["ref"]
            
            WifiSubscriptionPayments.objects.create(
                tariff=tariff_obj, reference_number=reference_number, status="PENDING",
                amount=int(tariff_obj.price), entity=tariff_obj.entity, currency="KES",
                psp_reference_number=psp_ref, telco=telco, is_settled="false",account=user_account,
                mac_address=mac, nas_id=nas_id,
            )
            use_reference_number(reference_number)

            return render(request, 'wifi/hotspot/connecting.html', {
                'login_url': login_url, 'username': mac, 'password': mac, 'psp_ref': psp_ref,
                'nas_id': nas_id, 'tariff_id': tariff_id, 'router_ip': router_ip,
                'message': 'STK Push prompt dispatched! Enter your PIN on your phone to connect.'
            })
        query_params = urllib.parse.urlencode({
        'message': 'Express transaction processing checkout drop.',
        'login_url': login_url,
        'mac': mac,
        'nas_id': nas_id,
        'router_ip': router_ip
        })
        return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
        # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Express transaction processing checkout drop.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})



@xframe_options_exempt
def check_payment_status_api(request):
    """
    Polled by connecting.html. Delegates to wifi/payments.resolve — the same path
    the background monitor and the live socket use — so a device is connected and
    the owner's payout queued exactly once, whether or not the page stays open.
    Replies {"status": "PENDING" | "SUCCESS" | "FAILED"}.
    """
    from wifi import payments as wp

    psp_ref = request.GET.get('ref', '').strip()
    mac = request.GET.get('mac', '').strip().lower()
    tariff_id = request.GET.get('tariff_id', '').strip()

    if not psp_ref:
        return JsonResponse({"status": "PENDING", "error": "Missing transaction token reference."})
    payment = WifiSubscriptionPayments.objects.select_related("tariff", "entity").filter(psp_reference_number=psp_ref).first()
    if not payment:
        return JsonResponse({"status": "PENDING", "error": "Internal tracking record not found."})

    tariff = payment.tariff or (WifiTarrifs.objects.filter(id=tariff_id).first() if tariff_id else None)
    try:
        wp.resolve(payment, mac=mac or None, tariff=tariff)
    except Exception as e:
        create_log("error", f"WiFi payment check {psp_ref}: {e}")
    payment.refresh_from_db()
    status = wp.portal_status(payment)
    if status == "PENDING" and payment.status == "SUCCESS":
        return JsonResponse({"status": "PENDING", "error": payment.activation_error or "Connecting your device"})
    return JsonResponse({"status": status})


def payment_failed_view(request):
    """
    Renders the custom fallback error screen when transactions break.
    """
    return render(request, 'wifi/hotspot/payment_failed.html', {
        'message': request.GET.get('message', 'Transaction processing dropped.'),
        'login_url': request.GET.get('login_url', ''),
        'mac': request.GET.get('mac', ''),
        'nas_id': request.GET.get('nas_id', ''),
        'router_ip': request.GET.get('router_ip', '')
    })

# Strict regex to validate any MAC address format uniformly
MAC_REGEX = re.compile(r'^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$|^([0-9A-Fa-f]{12})$')

@xframe_options_exempt
def hotspot_trial_view(request):
    """
    Handles localized 20-minute trial subscription records generation workflow routines.
    Enforces identical raw local time checks to completely block reuse loops.
    """
    if request.method != "POST":
        return redirect('hotspots:login')

    mac = request.POST.get('mac_address', '').strip().lower()
    nas_id = request.POST.get('nas_id', '').strip()
    router_ip = request.POST.get('router_ip', '').strip()
    login_url = request.POST.get('login_url', '').strip()

    if not mac or not MAC_REGEX.match(mac):
        query_params = urllib.parse.urlencode({
        'message': 'Invalid device mac identifier hardware properties.',
        'login_url': login_url,
        'mac': mac,
        'nas_id': nas_id,
        'router_ip': router_ip
        })
        return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
        # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Invalid device mac identifier hardware properties.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

    tariffs = []
    router_obj = WifiRouters.objects.filter(nas_id=nas_id).first() if nas_id else None
    if router_obj and router_obj.entity:
        tariffs = WifiTarrifs.objects.filter(entity=router_obj.entity).order_by('price')

    # Paid packages only on the page we send back (the free one isn't sold).
    paid_tariffs = [t for t in tariffs if t.price and t.price > 0]

    # Same rule as the packages page: one free trial per device. If the button was
    # still on screen (old page, Back button), say so and show the packages.
    if trial_used(mac):
        create_log("info", f"Trial refused for {mac}: already used")
        return render(request, 'wifi/hotspot/login.html', {
            'tariffs': paid_tariffs, 'nas_id': nas_id, 'mac': mac, 'router_ip': router_ip, 'login_url': login_url,
            'title': router_obj.title if router_obj else 'Wazi WiFi',
            'eligible_for_trial': False, 'trial_done': True,
            'message': TRIAL_DONE_MESSAGE,
        })

    trial_tariff = trial_tariff_for(router_obj)

    if not trial_tariff:
        return render(request, 'wifi/hotspot/login.html', {
            'tariffs': paid_tariffs, 'nas_id': nas_id, 'mac': mac, 'router_ip': router_ip, 'login_url': login_url,
            'title': router_obj.title if router_obj else 'Wazi WiFi',
            'eligible_for_trial': False,
            'message': "This hotspot doesn't offer a free trial. Pick a package below.",
        })

    # 🛠️ NATIVE LOCAL TIME ANCHORS: Disabling UTC offset operations completely
    trial_minutes = 20
    trial_speed = "1M/2M"
    now_local = datetime.datetime.now()
    expiry_local = now_local + datetime.timedelta(minutes=trial_minutes)
    
    session_timeout_seconds = trial_minutes * 60
    
    day = expiry_local.day
    day_str = f" {day}" if day < 10 else str(day)
    expiration_string = expiry_local.strftime(f"%b {day_str} %Y %H:%M:%S")

    subscription = None
    try:
        with transaction.atomic(using='default'):
            subscription = WifiSubscriptions.objects.create(
                entity=getattr(trial_tariff, 'entity', None), tariff_selected=trial_tariff,
                mac_address=mac, username=mac, password=mac, payment=None,
                owner=getattr(trial_tariff, 'owner', None), valid_from=now_local, valid_to=expiry_local, is_active="true"
            )
        create_log("success", f"Trial Profile Saved: {subscription}")
    except Exception as local_error:
        create_log("error", f"Main DB trial save failure: {str(local_error)}")
        query_params = urllib.parse.urlencode({
        'message': 'Internal database storage tracking processing pipeline processing failure.',
        'login_url': login_url,
        'mac': mac,
        'nas_id': nas_id,
        'router_ip': router_ip
        })
        return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
        # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Internal database storage tracking processing pipeline processing failure.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

    try:
        with connections['radius'].cursor() as cursor:
            cursor.execute("DELETE FROM radcheck WHERE username = %s", (mac,))
            cursor.execute("DELETE FROM radreply WHERE username = %s", (mac,))
            cursor.execute("INSERT INTO radcheck (username, attribute, op, value) VALUES (%s, 'Cleartext-Password', ':=', %s)", (mac, mac))
            cursor.execute("INSERT INTO radcheck (username, attribute, op, value) VALUES (%s, 'Expiration', ':=', %s)", (mac, expiration_string))
            cursor.execute("INSERT INTO radreply (username, attribute, op, value) VALUES (%s, 'Session-Timeout', '=', %s)", (mac, str(session_timeout_seconds)))
            cursor.execute("INSERT INTO radreply (username, attribute, op, value) VALUES (%s, 'Mikrotik-Rate-Limit', '=', %s)", (mac, trial_speed))
    except Exception as radius_error:
        if subscription:
            subscription.delete()
        create_log("error", f"FreeRADIUS Remote engine trial sync failed: {str(radius_error)}")
        query_params = urllib.parse.urlencode({
        'message': 'Radius profile injection timeout. Access not updated.',
        'login_url': login_url,
        'mac': mac,
        'nas_id': nas_id,
        'router_ip': router_ip
        })
        return redirect(f"{reverse('hotspots:payment_failed')}?{query_params}")
        # return render(request, 'wifi/hotspot/payment_failed.html', {'message': 'Radius profile injection timeout. Access not updated.', 'login_url': login_url, 'mac': mac, 'nas_id': nas_id, 'router_ip': router_ip})

    return render(request, 'wifi/hotspot/connecting.html', {
        'login_url': login_url, 'username': mac, 'password': mac, 'psp_ref': '', 'nas_id': nas_id,
        'message': 'Free trial access granted! Establishing your session...'
    })


@xframe_options_exempt
def hotspot_device_view(request):
    """
    "Connect a TV or other device" — from the guest's PHONE on the hotspot page.
    A Smart TV can't open this page itself: the guest types the TV's MAC, picks a
    package and pays by mobile money; the router then logs the TV in by its MAC
    (wifi/devices.py). GET: the form. POST: register the device and send the prompt.
    """
    from wifi import devices as dv

    src = request.POST if request.method == "POST" else request.GET
    nas_id = src.get('nas_id', '').strip()
    ctx = {
        'nas_id': nas_id, 'router_ip': src.get('router_ip', '').strip(), 'login_url': src.get('login_url', '').strip(),
        'mac': src.get('mac', '').strip(), 'device_mac': src.get('device_mac', '').strip(), 'label': src.get('label', '').strip(),
        'phone': src.get('phone_number', '').strip(), 'message': '', 'warning': '',
    }
    router_obj = WifiRouters.objects.filter(nas_id=nas_id).select_related('entity').first() if nas_id else None
    tariffs = WifiTarrifs.objects.filter(entity=router_obj.entity).exclude(price=0).order_by('price') if router_obj and router_obj.entity_id else []
    ctx.update({'title': router_obj.title if router_obj else 'Wazi WiFi', 'tariffs': tariffs})
    if not router_obj:
        ctx['message'] = 'Open this page from the WiFi login page of the hotspot.'
        return render(request, 'wifi/hotspot/device.html', ctx)
    if request.method != "POST":
        return render(request, 'wifi/hotspot/device.html', ctx)

    tariff_obj = WifiTarrifs.objects.filter(id=request.POST.get('tariff'), entity=router_obj.entity).first()
    errors, device, warning = dv.portal_register(router_obj.entity, router_obj, ctx['device_mac'], ctx['label'])
    if not errors:
        # The guest's own phone can't be "the TV" (that would just pay for the phone).
        phone_mac = ctx['mac'].lower().replace('-', ':')
        if phone_mac and phone_mac == device.mac_address:
            errors = ["That's this phone's address. Read the MAC on the TV: Settings → Network → About / Status."]
    if not errors:
        errors, payment = dv.start_stk(router_obj.entity, router_obj, tariff_obj, ctx['phone'], device.mac_address)
    if errors:
        ctx['message'] = errors[0]
        ctx['warning'] = warning or ''
        return render(request, 'wifi/hotspot/device.html', ctx)
    return render(request, 'wifi/hotspot/device_waiting.html', {
        **ctx, 'psp_ref': payment.psp_reference_number, 'device_mac': device.mac_address.upper(), 'label': device.label,
        'tariff': tariff_obj, 'warning': warning or '',
    })
