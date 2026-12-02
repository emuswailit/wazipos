from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
# payments/utils/order_payouts.py
#
# One buyer payment, split and paid onward (payments.OrderPayouts):
#
#   buyer pays once (goods + shipping) by mobile money into the WaziPOS till
#     -> VENDOR: the goods amount (what the till took less the order's shipping,
#        less commission on B2B orders) to the seller's PayoutAccounts, due when
#        the goods are RELEASED to the delivery person (first leg picked up, or the
#        courier's office receives them); pickup orders: when the buyer collects;
#     -> DELIVERY_PERSON: each intracity leg's pay (at that person's rate) to their
#        UserPayoutAccounts, due on delivery to the buyer or to the courier's
#        dispatch office;
#     -> COURIER: the long-haul leg's pay to the courier's PayoutAccounts, due when
#        the goods are received at its dispatch office.
#
# Money the buyer paid the seller directly (cash, credit…) never reaches WaziPOS:
# no vendor payout, and delivery payouts are SELLER_PAYS (the seller pays them).
# DUE rows are paid by Celery (process_order_payouts) through JamboPay payouts;
# a row whose payee has no payout account waits as NO_ACCOUNT and becomes DUE as
# soon as one is added.

import json
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

import requests
from decouple import config
from django.db import transaction
from django.utils import timezone

from payments.models import OrderPayouts, PayoutAccounts, UserPayoutAccounts
from utils.logging import create_log

MIN_PAYOUT = Decimal("10")  # JamboPay's smallest payout
MAX_ATTEMPTS = 3
ORDER_LINK = {
    "retailer": "retailer_order", "customer": "customer_order", "food": "food_order",
    "wholesaler": "wholesaler_order", "manufacturer": "distributor_purchase_order",
}
OFFLINE_METHODS = ("CASH", "CREDIT")


def _q(v):
    return Decimal(str(v or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


# ---------------------------------------------------------------- orders

def order_of(shipment):
    """(kind, order) a shipment carries."""
    for kind, link in ORDER_LINK.items():
        if getattr(shipment, f"{link}_id", None):
            return kind, getattr(shipment, link)
    return None, None


SELLER_FIELD = {"customer": "entity", "food": "entity", "retailer": "wholesaler", "wholesaler": "distributor", "manufacturer": "manufacturer"}


def seller_of(kind, order):
    field = SELLER_FIELD.get(kind)
    return getattr(order, field, None) if field else None


def _reference(order):
    for f in ("order_number", "reference_number", "document_number", "number"):
        v = getattr(order, f, None)
        if v:
            return str(v)[:64]
    return str(order.pk)[:8].upper()


def _till_payments(kind, order):
    """
    The order's successful payments that WaziPOS collected (mobile money / cards), not ones
    the seller took directly, nor ones paid into the seller's own collection wallet.
    """
    qs = _till_payments_raw(kind, order)
    if qs is None:
        return None
    from payments.utils.entity_wallets import wallet_collected_refs

    field = "reference_number" if kind in ("customer", "food") else "pay_in_reference_number"
    return qs.exclude(**{f"{field}__in": wallet_collected_refs()})


def _till_payments_raw(kind, order):
    if kind == "customer":
        from retailers.models import CustomerOrderPayment

        return CustomerOrderPayment.objects.filter(customer_order=order, status="SUCCESS").exclude(payment_method__title__in=OFFLINE_METHODS)
    if kind == "food":
        from restaurants.models import FoodOrderPayment

        return FoodOrderPayment.objects.filter(food_order=order, status="SUCCESS").exclude(payment_method__title__in=OFFLINE_METHODS)
    if kind == "retailer":
        from wholesalers.models import RetailerOrderPayments

        return RetailerOrderPayments.objects.filter(retailer_order=order, status="SUCCESS").exclude(pay_in_reference_number__isnull=True).exclude(pay_in_reference_number="")
    if kind == "wholesaler":
        from distributors.models import DistributorPayments

        return DistributorPayments.objects.filter(wholesaler_order=order, status="SUCCESS").exclude(pay_in_reference_number__isnull=True).exclude(pay_in_reference_number="")
    if kind == "manufacturer":
        from manufacturers.models import ManufacturerOrderPayments

        return ManufacturerOrderPayments.objects.filter(order=order, status="SUCCESS").exclude(pay_in_reference_number__isnull=True).exclude(pay_in_reference_number="")
    return None


def till_paid(kind, order):
    qs = _till_payments(kind, order)
    if qs is None:
        return Decimal("0")
    return _q(sum((Decimal(str(p.amount or 0)) for p in qs), Decimal("0")))


def _mark_source_settled(kind, order):
    """The vendor was paid: the order's till payments are settled (legacy settlement tasks skip them)."""
    qs = _till_payments(kind, order)
    if qs is None:
        return
    now = timezone.now()
    if kind == "customer":
        qs.update(is_validated=True)
    elif kind == "retailer":
        qs.update(is_settled="true")
    elif kind in ("wholesaler", "manufacturer"):
        qs.update(is_settled=True, settled_at=now)
    elif kind == "food":
        qs.update(is_settled=True)


def _entity_account(entity):
    return PayoutAccounts.objects.filter(entity=entity, is_active="true").first() if entity else None


def _user_account(user):
    return UserPayoutAccounts.objects.filter(user=user, is_active="true").first() if user else None


# ---------------------------------------------------------------- vendor

def release_vendor(kind, order, shipment=None, note=""):
    """
    The goods left the seller (released to the delivery person, or collected):
    the goods share of what WaziPOS collected becomes due to the seller. Once per order.
    """
    if order is None or kind not in ORDER_LINK:
        return None
    existing = OrderPayouts.objects.filter(payee_kind=OrderPayouts.PayeeKind.VENDOR, order_kind=kind, order_id=str(order.pk)).first()
    if existing:
        return existing
    seller = seller_of(kind, order)
    paid = till_paid(kind, order)
    if not seller or paid <= 0:
        return None  # the seller took the money directly
    shipping = _q(shipment.total_cost) if shipment is not None else Decimal("0")
    gross = _q(paid - min(paid, shipping))
    pct = Decimal(str(getattr(seller, "commission_percentage", 0) or 0)) if kind in ("retailer", "wholesaler", "manufacturer") else Decimal("0")
    commission = _q(gross * pct / Decimal("100"))
    account = _entity_account(seller)
    return OrderPayouts.objects.create(
        payee_kind=OrderPayouts.PayeeKind.VENDOR, order_kind=kind, order_id=str(order.pk), order_reference=_reference(order),
        seller=seller, shipment=shipment, payee_entity=seller, entity_account=account,
        gross_amount=gross, commission_amount=commission, amount=_q(gross - commission),
        status=OrderPayouts.Status.DUE if account else OrderPayouts.Status.NO_ACCOUNT,
        note=(note or "Goods released")[:300], due_at=timezone.now(),
    )


def release_goods(shipment, note=""):
    """Delivery orders: the goods were handed to the delivery person (or the courier's office)."""
    kind, order = order_of(shipment)
    return release_vendor(kind, order, shipment, note or "Goods released to the delivery person")


# ---------------------------------------------------------------- delivery legs

def record_leg_payout(leg):
    """
    A delivery leg earned its pay: intracity person -> their user payout account;
    long-haul courier -> its entity payout account. Once per leg.
    """
    from logistics.models import ShipmentLeg

    if not leg.cost or Decimal(str(leg.cost)) <= 0:
        return None
    existing = OrderPayouts.objects.filter(leg=leg).first()
    if existing:
        return existing
    shipment = leg.shipment
    kind, order = order_of(shipment)
    if order is None:
        return None
    courier = leg.kind == ShipmentLeg.Kind.TRANSIT
    if courier:
        payee_entity, payee_user = leg.provider, None
        entity_account, user_account = _entity_account(leg.provider), None
        payee_kind = OrderPayouts.PayeeKind.COURIER
    else:
        if not leg.agent_id:
            return None
        payee_entity, payee_user = None, leg.agent.user
        entity_account, user_account = None, _user_account(leg.agent.user)
        payee_kind = OrderPayouts.PayeeKind.DELIVERY_PERSON
    # WaziPOS holds the shipping only if the buyer paid through the till.
    funded = till_paid(kind, order) >= _q(shipment.total_cost)
    if not funded:
        status, note = OrderPayouts.Status.SELLER_PAYS, "The buyer paid the seller directly; the seller pays this delivery"
    elif entity_account or user_account:
        status, note = OrderPayouts.Status.DUE, ""
    else:
        status, note = OrderPayouts.Status.NO_ACCOUNT, "Waiting for a payout account"
    return OrderPayouts.objects.create(
        payee_kind=payee_kind, order_kind=kind, order_id=str(order.pk), order_reference=_reference(order),
        seller=shipment.entity, shipment=shipment, leg=leg, payee_entity=payee_entity, payee_user=payee_user,
        entity_account=entity_account, user_account=user_account,
        gross_amount=_q(leg.cost), amount=_q(leg.cost), status=status, note=note, due_at=timezone.now(),
    )


def mark_legs_paid_manually(leg_ids, reference):
    """Admin paid delivery legs outside WaziPOS (MarkDeliveryPayoutPaid): their payout rows are paid too."""
    OrderPayouts.objects.filter(leg_id__in=leg_ids).exclude(status=OrderPayouts.Status.PAID).update(
        status=OrderPayouts.Status.PAID, psp_reference=str(reference)[:120], paid_at=timezone.now(), note="Paid manually",
    )


# ---------------------------------------------------------------- paying out

def _payload(account, amount, reference, narration):
    """JamboPay payout body for an entity / user payout account, or None when the type can't be paid automatically."""
    kind = str(account.account_type or "").upper()
    base = {
        "amount": int(amount),
        "accountFrom": collection_account(),
        "orderId": reference,
        "callBackUrl": jambopay_callback_url(),
        "narration": narration[:60],
    }
    if kind == "MOBILE":
        return {**base, "provider": "MOMO_B2C", "payTo": {"accountRef": account.account_number, "accountNumber": account.account_number}}
    if kind == "PAYBILL":
        return {**base, "provider": "MOMO_B2B", "payTo": {"accountRef": account.business_number or account.account_number, "accountNumber": account.account_number}}
    if kind == "TILL":
        return {**base, "provider": "MOMO_B2B", "payTo": {"accountNumber": account.account_number}}
    if kind == "BANK":
        return {**base, "provider": "BANK", "payTo": {"accountRef": account.account_number, "accountNumber": account.account_number, "bankCode": account.account_code}}
    return None


def _jambopay_reason(body):
    """JamboPay's message as plain text (it sends a string or a list of strings)."""
    msg = (body or {}).get("message") or (body or {}).get("error") if isinstance(body, dict) else None
    if isinstance(msg, (list, tuple)):
        msg = "; ".join(str(m) for m in msg if m)
    return str(msg or "Payout not accepted")


def _source_refused(reason):
    """JamboPay refused to debit the paying account itself (a permission problem, not the payee's details)."""
    text = str(reason or "").lower()
    return "not allowed to transact" in text or "not authorized to transact" in text or "not authorised to transact" in text


def _refresh_accounts():
    """NO_ACCOUNT rows whose payee has since added a payout account become DUE."""
    for row in OrderPayouts.objects.filter(status=OrderPayouts.Status.NO_ACCOUNT).select_related("payee_entity", "payee_user")[:500]:
        account = _entity_account(row.payee_entity) if row.payee_entity_id else None
        user_account = _user_account(row.payee_user) if row.payee_user_id else None
        if account or user_account:
            row.entity_account, row.user_account = account, user_account
            row.status, row.note = OrderPayouts.Status.DUE, ""
            row.save(update_fields=["entity_account", "user_account", "status", "note", "updated"])


def _on_paid(row):
    from payments.utils.collection_payouts import COLLECTION_KINDS, on_paid

    if row.order_kind in COLLECTION_KINDS:
        on_paid(row)
        return
    if row.order_kind == "credit_float":
        from credit.services import float_withdrawal_paid

        float_withdrawal_paid(row)
        return
    if row.payee_kind == OrderPayouts.PayeeKind.EMPLOYEE_COMMISSION:
        from shopguard.services import commission_paid_out

        commission_paid_out(row)
        return
    if row.payee_kind == OrderPayouts.PayeeKind.VENDOR:
        from django.apps import apps

        model = {
            "customer": "retailers.CustomerOrders", "food": "restaurants.FoodOrder",
            "retailer": "wholesalers.RetailerOrders", "wholesaler": "distributors.WholesalerOrders",
            "manufacturer": "manufacturers.DistributorPurchaseOrders",
        }.get(row.order_kind)
        order = apps.get_model(model).objects.filter(pk=row.order_id).first() if model else None
        if order is not None:
            _mark_source_settled(row.order_kind, order)
    elif row.leg_id:
        from logistics.models import ShipmentLeg

        ShipmentLeg.objects.filter(id=row.leg_id).update(
            is_settled=True, settled_at=row.paid_at, pay_out_reference_number=(row.psp_reference or row.reference_number),
        )


# JamboPay's words for a payout's state (fetch_transaction upper-cases them).
PAYOUT_PAID = {"SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID"}
PAYOUT_FAILED = {"FAILED", "FAILURE", "CANCELLED", "CANCELED", "REVERSED", "DECLINED", "REJECTED", "EXPIRED"}


def payout_lookup(row, token):
    """
    Ask JamboPay about one payout. JamboPay's own reference (row.psp_reference, from
    the /payout reply) is tried first, then our orderId (row.reference_number).
    Returns (state, tx, looked_up_by) with state PAID | FAILED | PENDING | UNKNOWN.
    """
    from payments.utils.system_till import fetch_transaction

    for label, ref in (("JamboPay ref", row.psp_reference), ("orderId", row.reference_number)):
        if not ref:
            continue
        tx = fetch_transaction(ref, token)
        raw = str((tx or {}).get("status") or "").upper()
        if not raw:
            continue
        if raw in PAYOUT_PAID:
            return "PAID", tx, f"{label} {ref}"
        if raw in PAYOUT_FAILED:
            return "FAILED", tx, f"{label} {ref}"
        return "PENDING", tx, f"{label} {ref}"
    return "UNKNOWN", None, None


def apply_payout_status(row, token):
    """
    Bring a PROCESSING payout up to date from JamboPay (the payouts job and the
    "Check payout status" button both use this). Returns the state found.
      PAID     -> PAID, source marked settled
      FAILED   -> DUE again under a fresh reference (FAILED after MAX_ATTEMPTS)
      PENDING  -> stays PROCESSING; JamboPay's own status kept in the note
                  (e.g. "awaiting authorization")
      UNKNOWN  -> after 15 min with no JamboPay reference: never registered, resend
    """
    state, tx, by = payout_lookup(row, token)
    raw = str((tx or {}).get("status") or "").upper()
    desc = str((tx or {}).get("description") or (tx or {}).get("message") or "")[:200]
    create_log(
        "info",
        f"Payout {row.reference_number} ({row.order_kind} {row.order_reference}) at JamboPay "
        f"via {by or 'orderId/ref'}: {raw or 'not found'}{(' - ' + desc) if desc else ''}",
    )
    if state == "PAID":
        row.status, row.paid_at = OrderPayouts.Status.PAID, timezone.now()
        row.psp_reference = str(tx.get("providerRef") or tx.get("ref") or row.psp_reference or "")[:120]
        row.note = ""
        row.save(update_fields=["status", "paid_at", "psp_reference", "note", "updated"])
        _on_paid(row)
    elif state == "FAILED":
        # Confirmed failure: a retry gets a fresh reference.
        row.status = OrderPayouts.Status.DUE if row.attempts < MAX_ATTEMPTS else OrderPayouts.Status.FAILED
        row.note = (f"JamboPay: {raw}" + (f" - {desc}" if desc else ""))[:300]
        row.reference_number, row.psp_reference = None, None
        row.save(update_fields=["status", "note", "reference_number", "psp_reference", "updated"])
    elif state == "PENDING":
        note = (f"JamboPay: {raw}" + (f" - {desc}" if desc else ""))[:300]
        if note != row.note:
            row.note = note
            row.save(update_fields=["note", "updated"])
    elif not row.psp_reference and row.updated <= timezone.now() - timedelta(minutes=15):
        # JamboPay never registered it: send again under a new reference.
        row.status = OrderPayouts.Status.DUE if row.attempts < MAX_ATTEMPTS else OrderPayouts.Status.FAILED
        row.reference_number, row.note = None, "Payout not registered at JamboPay; retrying"
        row.save(update_fields=["status", "reference_number", "note", "updated"])
    return state


def _poll_processing(token):
    stale = timezone.now() - timedelta(minutes=2)
    for row in OrderPayouts.objects.filter(status=OrderPayouts.Status.PROCESSING, updated__lte=stale)[:200]:
        try:
            apply_payout_status(row, token)
        except Exception as e:  # one bad row never stops the others
            create_log("error", f"Payout status check {row.reference_number}: {e}")


def _till_pin():
    """
    PIN of the paying account (the WaziPOS system till, payments/utils/collection.py):
    JamboPay holds every payout until it is authorised with it. Only ever read from
    backend/.env (JAMBOPAY_COLLECTION_PIN) — never logged, stored or hard-coded.
    """
    return str(config("JAMBOPAY_COLLECTION_PIN", default="") or "").strip()


def _authorize(ref, pin, token):
    """
    POST /wallet/transaction/authorize {"otp": <PIN>, "ref": <JamboPay ref>, "verificationType": "PIN"}.
    Returns (ok, reason). Raises on network errors (outcome unknown).
    """
    res = jambopay.post(
        config("JAMBOPAY_BASE_URL") + "/wallet/transaction/authorize",
        data=json.dumps({"otp": pin, "ref": ref, "verificationType": "PIN"}),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "Accept": "*/*"}, timeout=30,
    )
    try:
        body = res.json() if res.content else {}
    except ValueError:
        body = {}
    if res.status_code >= 400:
        return False, _jambopay_reason(body) if body else f"HTTP {res.status_code}"
    return True, ""


_PIN_OK_KEY = "wazipos:till-pin:ok:"
_PIN_BAD_KEY = "wazipos:till-pin:bad:"
_PIN_OK_TTL = 6 * 3600


def _pin_fingerprint(phone, pin):
    import hashlib

    return hashlib.sha256(f"{phone}:{pin}".encode()).hexdigest()[:24]  # never the PIN itself


def _pin_ready(token, pin):
    """
    Is JAMBOPAY_COLLECTION_PIN right for the till's JamboPay profile (WAZIPOS_SYSTEM_TILL_PHONE)?
    Asked of JamboPay with POST /pin/validate {"phoneNumber", "pin"} before any payout is sent,
    so a wrong PIN stops the run once instead of failing every payout. Returns (ok, reason).

    A good answer is remembered for 6 hours. A wrong PIN is remembered until the PIN (or phone)
    in .env changes, so it is never tried again by itself (JamboPay may lock the profile after
    repeated wrong PINs). Without WAZIPOS_SYSTEM_TILL_PHONE the check is skipped and the PIN is
    only tested by /wallet/transaction/authorize.
    """
    phone = str(config("WAZIPOS_SYSTEM_TILL_PHONE", default="") or "").strip()
    if not phone:
        return True, ""
    r = jambopay._redis()
    fp = _pin_fingerprint(phone, pin)
    if r is not None:
        try:
            if r.get(_PIN_OK_KEY + fp):
                return True, ""
            bad = r.get(_PIN_BAD_KEY + fp)
            if bad:
                return False, bad.decode() if isinstance(bad, bytes) else str(bad)
        except Exception:
            pass
    try:
        res = jambopay.post(
            config("JAMBOPAY_BASE_URL") + "/pin/validate",
            data=json.dumps({"phoneNumber": phone, "pin": pin}),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "Accept": "*/*"}, timeout=30,
        )
        body = res.json() if res.content else {}
    except Exception as e:
        # Couldn't ask (JamboPay down / busy): don't send payouts this run; try again next run.
        return False, f"the PIN check couldn't reach JamboPay ({type(e).__name__})"
    if res.status_code in (429, 503) and isinstance(body, dict) and body.get("error_code"):
        return False, "JamboPay is busy; payouts wait for the next run"
    if res.status_code >= 400 or (isinstance(body, dict) and "statusCode" in body):
        reason = f"JamboPay says the till's PIN is wrong ({_jambopay_reason(body)})"
        if r is not None:
            try:
                r.set(_PIN_BAD_KEY + fp, reason, ex=30 * 24 * 3600)
            except Exception:
                pass
        create_log("error", f"Order payouts stopped: {reason}. Fix JAMBOPAY_COLLECTION_PIN in backend/.env.")
        try:
            jambopay._alert_admin(
                "WaziPOS ALERT: payouts stopped - the system till's PIN (JAMBOPAY_COLLECTION_PIN) was refused by JamboPay. Fix it in .env.",
                "WaziPOS ALERT: payouts stopped — till PIN refused",
                f"Payouts from the system till have stopped: {reason}.\n\n"
                "Set the right PIN in backend/.env (JAMBOPAY_COLLECTION_PIN) and restart Celery. "
                "The wrong PIN is not tried again, so the till is not locked.",
            )
        except Exception:
            pass
        return False, reason
    if r is not None:
        try:
            r.set(_PIN_OK_KEY + fp, 1, ex=_PIN_OK_TTL)
        except Exception:
            pass
    return True, ""


def _send_due(token):
    sent = 0
    pin = _till_pin()
    if pin:
        ok, reason = _pin_ready(token, pin)
        if not ok:
            # Payouts stay DUE (nothing is failed or sent) until the PIN is right.
            create_log("error", f"Order payouts not sent this run: {reason}")
            return 0
    for row_id in list(OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT).values_list("id", flat=True)[:100]):
        with transaction.atomic():
            row = OrderPayouts.objects.select_for_update(skip_locked=True).filter(id=row_id, status=OrderPayouts.Status.DUE).first()
            if not row:
                continue
            account = row.entity_account or row.user_account
            narration = f"WaziPOS {row.get_payee_kind_display().lower()} {row.order_reference}"
            # One stable orderId per payout row: a retry never creates a second payout.
            row.reference_number = row.reference_number or f"WZPO{row.id.hex[:16].upper()}"
            payload = _payload(account, row.amount, row.reference_number, narration) if account else None
            to_wallet = bool(account) and payload is None and str(account.account_type).upper() == "WALLET" and row.payee_user_id is not None
            if to_wallet:
                # A person paid into their own WaziPOS wallet (payments/utils/user_wallets.py).
                payload = {"wallet": account.account_number}
            if payload is None:
                row.status = OrderPayouts.Status.FAILED if account else OrderPayouts.Status.NO_ACCOUNT
                row.note = f"{account.account_type} accounts are paid manually" if account else "Waiting for a payout account"
                row.save(update_fields=["status", "note", "reference_number", "updated"])
                continue
            if not pin and not to_wallet:
                # Without the till's PIN JamboPay would hold the payout unauthorised: don't start it.
                row.status = OrderPayouts.Status.FAILED
                row.note = "Payouts from the system till need its PIN: set JAMBOPAY_COLLECTION_PIN in backend/.env, then press Retry"
                row.reference_number = None
                row.save(update_fields=["status", "note", "reference_number", "updated"])
                continue
            row.status = OrderPayouts.Status.PROCESSING
            row.attempts += 1
            row.save(update_fields=["status", "attempts", "reference_number", "updated"])
        if "wallet" in payload:
            from payments.utils.user_wallets import transfer_into_wallet

            try:
                body = transfer_into_wallet(payload["wallet"], row.amount, row.reference_number, narration)
            except Exception as e:
                create_log("error", f"Order payout {row.reference_number} to wallet: {e}")
                continue
            if body is None:
                OrderPayouts.objects.filter(id=row_id).update(
                    status=OrderPayouts.Status.FAILED, note="Wallet payouts need JAMBOPAY_COLLECTION_PIN; pay this one manually",
                    updated=timezone.now(),
                )
                continue
        else:
            try:
                res = jambopay.post(
                    config("JAMBOPAY_BASE_URL") + "/payout", data=json.dumps(payload),
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "Accept": "*/*"}, timeout=30,
                )
                body = res.json() if res.content else {}
            except Exception as e:
                # Unknown outcome (timeout…): stays PROCESSING under the same reference;
                # the next run asks JamboPay before ever sending again.
                create_log("error", f"Order payout {row.reference_number}: {e}")
                continue
            if body.get("ref"):
                # JamboPay holds the payout until the paying account's PIN authorises it.
                ref = str(body["ref"])
                OrderPayouts.objects.filter(id=row_id).update(psp_reference=ref[:120], updated=timezone.now())
                try:
                    ok, reason = _authorize(ref, pin, token)
                except Exception as e:
                    # Unknown outcome: stays PROCESSING; the next run asks JamboPay how it ended.
                    create_log("error", f"Order payout {row.reference_number}: authorise ref {ref} failed ({type(e).__name__})")
                    continue
                if not ok:
                    # A wrong PIN must not be tried again and again (JamboPay may lock the till): stop here.
                    create_log("error", f"Order payout {row.reference_number}: JamboPay refused to authorise ref {ref}: {reason}")
                    OrderPayouts.objects.filter(id=row_id).update(
                        status=OrderPayouts.Status.FAILED,
                        note=f"JamboPay didn't authorise the payout (ref {ref}): {reason}. Check JAMBOPAY_COLLECTION_PIN, then press Retry."[:300],
                        updated=timezone.now(),
                    )
                    try:
                        from notifications.signals import notify_payout

                        notify_payout(OrderPayouts.objects.get(id=row_id))
                    except Exception as e:
                        create_log("error", f"Payout failure notice for {row_id} failed: {e}")
                    continue
        if body.get("ref"):
            OrderPayouts.objects.filter(id=row_id).update(psp_reference=str(body["ref"])[:120], updated=timezone.now())
            sent += 1
        else:
            create_log("error", f"Order payout {row.reference_number} not accepted: {body}")
            reason = _jambopay_reason(body)
            # JamboPay won't let these credentials move money out of the paying account:
            # retrying can't help until that is fixed at JamboPay, so stop at once.
            refused = _source_refused(reason)
            final = refused or row.attempts >= MAX_ATTEMPTS
            OrderPayouts.objects.filter(id=row_id).update(
                status=OrderPayouts.Status.FAILED if final else OrderPayouts.Status.DUE,
                reference_number=None,
                note=(
                    f"JamboPay refused to pay out from the WaziPOS collection account ({reason}). "
                    "JamboPay must allow payouts from it for our API credentials; then press Retry."
                    if refused else reason
                )[:300],
                updated=timezone.now(),
            )
            if final:
                # Bulk update fires no signal: tell the payee here (notifications/signals.py).
                try:
                    from notifications.signals import notify_payout

                    notify_payout(OrderPayouts.objects.get(id=row_id))
                except Exception as e:
                    create_log("error", f"Payout failure notice for {row_id} failed: {e}")
    return sent


def run_payouts():
    """Celery: collected pay-ins -> payouts; accounts added -> DUE; check payouts in flight; send what's due."""
    from payments.utils.collection_payouts import sweep_collections
    from payments.utils.system_till import get_jambopay_token

    sweep_collections()
    _refresh_accounts()
    if not OrderPayouts.objects.filter(status__in=[OrderPayouts.Status.DUE, OrderPayouts.Status.PROCESSING]).exists():
        return 0
    error, token = get_jambopay_token()
    if error:
        create_log("error", f"Order payouts: {error}")
        return 0
    _poll_processing(token)
    return _send_due(token)


# ---------------------------------------------------------------- reading

def payout_out(row):
    payee = row.payee_entity.title if row.payee_entity_id else (
        " ".join(x for x in (row.payee_user.first_name, row.payee_user.last_name) if x) or str(row.payee_user) if row.payee_user_id else None
    )
    return {
        "id": str(row.id),
        "payee_kind": row.payee_kind,
        "payee_kind_label": row.get_payee_kind_display(),
        "payee": payee,
        "order_kind": row.order_kind,
        "order_reference": row.order_reference,
        "seller": row.seller.title if row.seller_id else None,
        "gross_amount": str(row.gross_amount),
        "commission_amount": str(row.commission_amount),
        "amount": str(row.amount),
        "status": row.status,
        "status_label": row.get_status_display(),
        "note": row.note,
        "account": (row.entity_account or row.user_account).account_number if (row.entity_account_id or row.user_account_id) else None,
        "reference_number": row.reference_number,
        "psp_reference": row.psp_reference,
        "due_at": row.due_at.isoformat() if row.due_at else None,
        "paid_at": row.paid_at.isoformat() if row.paid_at else None,
    }


def list_payouts(data, *, entity=None, user=None, admin=False):
    """Admin: every payout; others: what they are owed (their entity's, or their own as a delivery person)."""
    qs = OrderPayouts.objects.select_related("payee_entity", "payee_user", "seller", "entity_account", "user_account")
    if not admin:
        from django.db.models import Q

        qs = qs.filter(Q(payee_entity=entity) | Q(payee_user=user)) if entity else qs.filter(payee_user=user)
    if data.get("status"):
        qs = qs.filter(status=data["status"])
    if data.get("payee_kind"):
        qs = qs.filter(payee_kind=data["payee_kind"])
    return [payout_out(r) for r in qs[:500]]


def retry_payout(row_id):
    """Admin: a FAILED payout (confirmed failed, so nothing was paid) goes back to DUE."""
    n = OrderPayouts.objects.filter(id=row_id or None, status=OrderPayouts.Status.FAILED).update(
        status=OrderPayouts.Status.DUE, attempts=0, reference_number=None, psp_reference=None, note="Retry requested", updated=timezone.now(),
    )
    return [] if n else ["Only failed payouts can be retried"]
