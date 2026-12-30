# wifi/devices.py — Smart TVs and other devices that can't open the login page.
#
# How it works
#   A Smart TV (TV box, console, printer…) has no browser to show the captive
#   portal, so it can't tap "Pay & connect". Instead it is registered by its MAC
#   address. The router is set to try MAC login first (MikroTik hotspot
#   login-by=mac, mac-auth-mode=mac-as-username-and-password): when the TV joins
#   the WiFi, the router asks FreeRADIUS "may AA:BB:CC:DD:EE:FF in?" — and it may,
#   once a package is paid for that MAC (or the owner gives it access), until the
#   package expires. Then it drops off until the next package.
#
# How a TV is paid for (all money as for any hotspot package)
#   1. The guest, on their PHONE, opens the hotspot page → "Connect a TV or other
#      device" (/hotspots/device/): types the TV's MAC, picks a package, enters an
#      M-Pesa / Airtel number → PIN prompt → paid into the WaziPOS collection
#      account → the TV's MAC is let in → the hotspot owner is paid out (in full,
#      wifi/payments.queue_payout), exactly like a phone package.
#   2. The owner / staff in the app (WiFi → Smart TVs & devices): register the TV
#      and send the prompt to the customer's phone (ChargeWifiDevice). Same flow.
#   3. Free access (GrantWifiDevice): the owner's own TVs, hotel room TVs included
#      in the room rate, staff… — no money moves; it is recorded with a reason.
#
# App actions (POST /api/v1/wifi/, hotspot owner's staff):
#   GetWifiDevices · SaveWifiDevice {id?, label, mac_address, kind?, router?, customer_name?, customer_phone?, notes?}
#   RemoveWifiDevice {id} · ChargeWifiDevice {id, tariff, phone} · RefreshWifiDevicePayment {reference}
#   GrantWifiDevice {id, tariff? | hours?, reason} · DisconnectWifiDevice {id}

from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
import datetime
import json
import re

import requests
from decouple import config
from django.db import transaction

from utils.logging import create_log
from wifi import models as wm

HEX12 = re.compile(r"^[0-9a-f]{12}$")
MAX_GRANT_HOURS = 24 * 366


def normalize_mac(raw):
    """(errors, mac 'aa:bb:cc:dd:ee:ff', warning|None) from AA-BB-CC-DD-EE-FF, aabb.ccdd.eeff, AABBCCDDEEFF…"""
    h = re.sub(r"[^0-9a-fA-F]", "", str(raw or "")).lower()
    if not HEX12.match(h):
        return ["Enter the device's MAC address: 12 letters / numbers, e.g. A4:5E:60:12:34:56 (TV Settings → Network → About)"], None, None
    if h in ("000000000000", "ffffffffffff"):
        return ["That isn't a real MAC address"], None, None
    mac = ":".join(h[i:i + 2] for i in range(0, 12, 2))
    warning = None
    # The "locally administered" bit (2nd hex digit 2, 6, a or e): a private / random MAC
    # that can change, and then the TV would no longer be recognised.
    if int(h[1], 16) & 0b0010:
        warning = "This looks like a private (random) WiFi address. On the TV, turn off 'Private / random MAC' for this network, then read the MAC again."
    return [], mac, warning


def _now_local():
    return datetime.datetime.now()  # RADIUS Expiration and WifiSubscriptions use server local time


def active_until(entity, mac):
    sub = (
        wm.WifiSubscriptions.objects.filter(mac_address__in=[mac.lower(), mac.upper()], is_active="true", valid_to__gt=_now_local())
        .order_by("-valid_to").first()
    )
    return sub.valid_to if sub else None


def device_out(d):
    until = active_until(d.entity, d.mac_address)
    last = wm.WifiSubscriptionPayments.objects.filter(entity=d.entity, mac_address__in=[d.mac_address, d.mac_address.upper()]).order_by("-created").first()
    return {
        "id": str(d.id), "label": d.label, "kind": d.kind, "kind_label": d.get_kind_display(), "mac_address": d.mac_address.upper(),
        "router": str(d.router_id) if d.router_id else None, "router_title": d.router.title if d.router_id else None,
        "customer_name": d.customer_name, "customer_phone": d.customer_phone, "origin": d.origin, "notes": d.notes,
        "online_until": until.isoformat() if until else None, "is_connected": bool(until),
        "last_payment": {
            "reference": last.reference_number, "status": last.status, "amount": str(last.amount),
            "tariff": last.tariff.title if last.tariff_id else None, "created": last.created.isoformat() if last.created else None,
        } if last else None,
        "created": d.created.isoformat() if d.created else None,
    }


def list_devices(user):
    return wm.WifiDevice.objects.filter(entity=user.entity).select_related("router", "entity").order_by("label")


def _device(data, user):
    return wm.WifiDevice.objects.filter(id=data.get("id"), entity=user.entity).select_related("router", "entity").first() if data.get("id") else None


def save_device(data, user):
    """Returns (errors, device, warning)."""
    get = lambda k: str(data.get(k) or "").strip()
    d = None
    if get("id"):
        d = _device(data, user)
        if not d:
            return ["Device not found"], None, None
    errors, mac, warning = normalize_mac(get("mac_address") or (d.mac_address if d else ""))
    if errors:
        return errors, None, None
    clash = wm.WifiDevice.objects.filter(entity=user.entity, mac_address=mac)
    if d:
        clash = clash.exclude(id=d.id)
    if clash.exists():
        return [f"{mac.upper()} is already registered as {clash.first().label}"], None, None
    label = get("label")
    if len(label) < 2:
        return ["Name the device, e.g. Room 12 TV"], None, None
    router = wm.WifiRouters.objects.filter(id=get("router"), entity=user.entity).first() if get("router") else None
    kind = get("kind").upper() or "SMART_TV"
    if kind not in wm.WifiDevice.Kind.values:
        kind = "OTHER"
    old_mac = d.mac_address if d else None
    d = d or wm.WifiDevice(entity=user.entity, owner=user, registered_by=user, origin="STAFF")
    d.label, d.kind, d.mac_address, d.router = label[:120], kind, mac, router or d.router
    d.customer_name = get("customer_name")[:120] or None
    d.customer_phone = get("customer_phone")[:30] or None
    d.notes = get("notes")[:300] or None
    d.save()
    if old_mac and old_mac != mac and active_until(d.entity, old_mac):
        warning = (warning + " " if warning else "") + "The old MAC still has time on it until its package ends."
    return [], d, warning


def remove_device(data, user):
    d = _device(data, user)
    if not d:
        return ["Device not found"]
    if active_until(d.entity, d.mac_address):
        return ["This device is online. Disconnect it first, then remove it."]
    d.delete()
    return []


# ---------------------------------------------------------------- paying for a device

def start_stk(entity, router, tariff, phone, mac):
    """
    Mobile money prompt for a package for `mac` — into the WaziPOS collection account,
    recorded as a WifiSubscriptionPayments row (mac_address = the device) so the payment
    monitor (wifi/payments.monitor) lets the device in and pays the hotspot owner out,
    exactly as for a phone. Returns (errors, payment).
    """
    from authentication.utils.utils import generate_reference_number, get_telco_by_phone_number, use_reference_number
    from payments.utils.collection import jambopay_callback_url
    from payments.utils.system_till import get_jambopay_token

    if not tariff or tariff.entity_id != entity.id:
        return ["Pick a package"], None
    if tariff.price <= 0:
        return ["Free packages can't be bought — use 'Give access' instead"], None
    if str(getattr(tariff, "is_active", "true")) == "false":
        return ["That package isn't on sale"], None
    from payments.utils.entity_wallets import collection_wallet, offline_only_message, takes_payments

    if not takes_payments(entity):  # no collection account: no WiFi sales through WaziPOS
        return [offline_only_message(entity)], None
    account = collection_wallet(entity)  # where the sale is paid into
    try:
        telco, formatted = get_telco_by_phone_number(phone)
    except Exception as e:
        return [f"Check the phone number ({e})"], None
    if telco not in ("MPESA", "AIRTELMONEY"):
        return ["Use an M-Pesa or Airtel Money number"], None
    reference = generate_reference_number(entity, tariff.owner)
    from payments.utils.entity_wallets import pay_in_target, route_for

    route, wallet_no = route_for(entity)  # the hotspot owner's own collection wallet
    account_to = pay_in_target(entity, reference, wallet_no, route, amount=int(tariff.price),
                               payer=formatted, order_kind="wifi_device", order_id=str(tariff.pk))
    payload = {
        "orderId": reference, "amount": int(tariff.price), "accountTo": account_to,
        "description": f"WiFi TV - {mac}", "modeOfPayment": "MOBILE_MONEY",
        "provider": "Mpesa" if telco == "MPESA" else "AIRTELMONEY",
        "data": {"phoneNumber": formatted, "serviceType": "MERCHANTPAYMENT"}, "callBackUrl": jambopay_callback_url(),
    }
    if telco == "AIRTELMONEY":
        payload["currency"] = "KES"
    try:
        err, token = get_jambopay_token()
        if not token:
            raise RuntimeError(err or "no token")
        res = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/checkout/express", data=json.dumps(payload),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "Accept": "*/*"}, timeout=12,
        )
        result = res.json()
    except Exception as e:
        create_log("error", f"WiFi device STK for {mac}: {e}")
        return ["Payments are offline — try again shortly"], None
    if not (result and result.get("ref")):
        return ["The payment prompt could not be sent — check the number and try again"], None
    payment = wm.WifiSubscriptionPayments.objects.create(
        tariff=tariff, reference_number=reference, status="PENDING", amount=int(tariff.price), entity=entity, currency="KES",
        psp_reference_number=result["ref"], telco=telco, is_settled="false", account=account,
        mac_address=mac, nas_id=(router.nas_id if router else None), description=f"WiFi TV - {mac}",
    )
    use_reference_number(reference)
    create_log("info", f"WiFi device {mac}: prompt {reference} for {tariff.title}")
    return [], payment


def charge_device(data, user):
    """Staff send a prompt to the customer's phone for a package for this device."""
    d = _device(data, user)
    if not d:
        return ["Device not found"], None
    tariff = wm.WifiTarrifs.objects.filter(id=data.get("tariff"), entity=user.entity).first() if data.get("tariff") else None
    phone = str(data.get("phone") or d.customer_phone or "").strip()
    if len(re.sub(r"\D", "", phone)) < 9:
        return ["Enter the M-Pesa / Airtel number to send the prompt to"], None
    if phone and not d.customer_phone:
        d.customer_phone = phone[:30]
        d.save(update_fields=["customer_phone", "updated"])
    return start_stk(user.entity, d.router, tariff, phone, d.mac_address)


def refresh_payment(data, user):
    from wifi import payments as wp

    p = wm.WifiSubscriptionPayments.objects.filter(reference_number=data.get("reference"), entity=user.entity).select_related("tariff").first() if data.get("reference") else None
    if not p:
        return ["Payment not found"], None
    wp.resolve(p, mac=p.mac_address, tariff=p.tariff)
    p.refresh_from_db()
    return [], p


def grant_device(data, user):
    """Free access (no money): the owner's own / hotel room TVs, staff. Returns (errors, device)."""
    from wifi.payments import _expiry, radius_allow, radius_expiration

    d = _device(data, user)
    if not d:
        return ["Device not found"], None
    reason = str(data.get("reason") or "").strip()
    if len(reason) < 3:
        return ["Say why it's free, e.g. Included in room rate"], None
    tariff = wm.WifiTarrifs.objects.filter(id=data.get("tariff"), entity=user.entity).first() if data.get("tariff") else None
    now = _now_local()
    if tariff:
        until = _expiry(tariff, now)
    else:
        try:
            hours = int(data.get("hours") or 0)
        except (TypeError, ValueError):
            hours = 0
        if not 1 <= hours <= MAX_GRANT_HOURS:
            return ["Pick a package or how many hours (1 hour to 1 year)"], None
        until = now + datetime.timedelta(hours=hours)
    current = active_until(d.entity, d.mac_address)
    if current and current.replace(tzinfo=None) > now:
        # Extend from the end of the time it already has.
        until = current.replace(tzinfo=None) + (until - now)
    with transaction.atomic():
        wm.WifiSubscriptions.objects.create(
            entity=user.entity, tariff_selected=tariff, mac_address=d.mac_address, username=d.mac_address, password=d.mac_address,
            payment=None, owner=user, valid_from=now, valid_to=until, is_active="true",
        )
        radius_allow(d.mac_address, radius_expiration(until), int((until - now).total_seconds()))
    create_log("info", f"WiFi device {d.mac_address} ({d.label}) given free access until {until} by user {user.pk}: {reason}")
    d.notes = (f"Free access until {until:%d %b %H:%M}: {reason}" + (f" · {d.notes}" if d.notes else ""))[:300]
    d.save(update_fields=["notes", "updated"])
    return [], d


def disconnect_device(data, user):
    from wifi.payments import radius_block

    d = _device(data, user)
    if not d:
        return ["Device not found"], None
    wm.WifiSubscriptions.objects.filter(mac_address__in=[d.mac_address, d.mac_address.upper()], is_active="true").update(is_active="false")
    radius_block(d.mac_address)
    create_log("info", f"WiFi device {d.mac_address} ({d.label}) disconnected by user {user.pk}")
    return [], d


# ---------------------------------------------------------------- the captive portal (guest's phone)

def portal_register(entity, router, raw_mac, label):
    """The guest adds their TV from the hotspot page. Returns (errors, device, warning)."""
    errors, mac, warning = normalize_mac(raw_mac)
    if errors:
        return errors, None, None
    d = wm.WifiDevice.objects.filter(entity=entity, mac_address=mac).first()
    if not d:
        d = wm.WifiDevice.objects.create(
            entity=entity, owner=getattr(entity, "owner", None), router=router, mac_address=mac, origin="SELF",
            label=(str(label or "").strip() or "Smart TV")[:120], kind="SMART_TV",
        )
    return [], d, warning
