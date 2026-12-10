from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
# payments/utils/order_payouts.py
#
# One buyer payment, split and paid onward (payments.OrderPayouts):
#
#   buyer pays once (goods + VAT + shipping) by mobile money into the WaziPOS till,
#   held in escrow per payee until each earns it (payments/utils/escrow.py)
#     -> VENDOR: the goods amount (what the till took less the order's shipping,
#        less commission on B2B orders) to the seller's collection wallet (else its
#        PayoutAccounts), due when
#        the goods are RELEASED to the delivery person (first leg picked up, or the
#        courier's office receives them); pickup orders: when the buyer collects;
#     -> DELIVERY_PERSON: each intracity leg's quote (what the buyer paid for it) to their
#        own user wallet (else UserPayoutAccounts), due on delivery to the buyer or to the courier's
#        dispatch office;
#     -> COURIER: the long-haul leg's quote to the courier's collection wallet (else its
#        PayoutAccounts), due when
#        the goods are received at its dispatch office.
#
# Money the buyer paid the seller directly (cash, credit…) never reaches WaziPOS:
# no vendor payout, and delivery payouts are SELLER_PAYS (the seller pays them).
# DUE rows are paid by Celery (process_order_payouts) through JamboPay payouts;
# a row whose payee has no payout account waits as NO_ACCOUNT and becomes DUE as
# soon as one is added.

import json
import uuid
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


def _entity_wallet(entity):
    """The business's own collection wallet number (vendors, intercity couriers), never the WaziPOS till itself."""
    if not entity:
        return ""
    from payments.utils.entity_wallets import collection_wallet

    wallet = collection_wallet(entity)
    number = str(getattr(wallet, "entity_account_number", "") or "").strip()
    return number if number and number != collection_account_or_none() else ""


def _user_wallet(user):
    """The person's own WaziPOS wallet number (intracity riders / drivers)."""
    if not user:
        return ""
    from payments.models import UserWallets
    from payments.utils.user_wallets import wallet_of

    wallet = wallet_of(user)
    number = str(getattr(wallet, "account_number", "") or "").strip() if wallet and wallet.status == UserWallets.Status.ACTIVE else ""
    return number if number and number != collection_account_or_none() else ""


def entity_destination(entity):
    """(wallet_number, payout_account): the collection wallet first, else the business's payout account."""
    wallet = _entity_wallet(entity)
    return (wallet, None) if wallet else ("", _entity_account(entity))


def user_destination(user):
    """(wallet_number, payout_account): the person's own wallet first, else their payout account."""
    wallet = _user_wallet(user)
    return (wallet, None) if wallet else ("", _user_account(user))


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
    # Remitted from the WaziPOS till to the vendor's own collection wallet (payout account if it has none).
    wallet, account = entity_destination(seller)
    row = OrderPayouts.objects.create(
        payee_kind=OrderPayouts.PayeeKind.VENDOR, order_kind=kind, order_id=str(order.pk), order_reference=_reference(order),
        seller=seller, shipment=shipment, payee_entity=seller, entity_account=account, wallet_number=wallet,
        gross_amount=gross, commission_amount=commission, amount=_q(gross - commission),
        status=OrderPayouts.Status.DUE if (wallet or account) else OrderPayouts.Status.NO_ACCOUNT,
        note=(note or "Goods released")[:300], due_at=timezone.now(),
    )
    _escrow_release(lambda escrow: escrow.release_vendor(kind, order, row))
    return row


def _escrow_release(fn):
    """Move the matching escrow entry from HELD to RELEASED (payments/utils/escrow.py); never blocks a payout."""
    try:
        from payments.utils import escrow

        fn(escrow)
    except Exception as e:
        create_log("error", f"Escrow release failed: {e}")


def release_goods(shipment, note=""):
    """Delivery orders: the goods were handed to the delivery person (or the courier's office)."""
    kind, order = order_of(shipment)
    return release_vendor(kind, order, shipment, note or "Goods released to the delivery person")


# ---------------------------------------------------------------- delivery legs

def record_leg_payout(leg):
    """
    A delivery leg earned its pay: intracity person -> their user payout account;
    long-haul courier -> its entity payout account. Once per leg. The carrier is paid
    the leg's QUOTE exactly (what the buyer paid for it, held in escrow), not its own rate.
    """
    from logistics.models import ShipmentLeg
    from payments.utils.escrow import leg_quote

    quote = _q(leg_quote(leg))
    if quote <= 0:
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
        # Intercity courier: its entity collection wallet, once it receives the goods.
        payee_entity, payee_user = leg.provider, None
        wallet, entity_account = entity_destination(leg.provider)
        user_account = None
        payee_kind = OrderPayouts.PayeeKind.COURIER
    else:
        # Intracity rider / driver: their own user wallet, once they deliver.
        if not leg.agent_id:
            return None
        payee_entity, payee_user = None, leg.agent.user
        wallet, user_account = user_destination(leg.agent.user)
        entity_account = None
        payee_kind = OrderPayouts.PayeeKind.DELIVERY_PERSON
    # WaziPOS holds the shipping only if the buyer paid through the till.
    funded = till_paid(kind, order) >= _q(shipment.total_cost)
    if not funded:
        status, note = OrderPayouts.Status.SELLER_PAYS, "The buyer paid the seller directly; the seller pays this delivery"
    elif wallet or entity_account or user_account:
        status, note = OrderPayouts.Status.DUE, ""
    else:
        status, note = OrderPayouts.Status.NO_ACCOUNT, "Waiting for a payout account"
    row = OrderPayouts.objects.create(
        payee_kind=payee_kind, order_kind=kind, order_id=str(order.pk), order_reference=_reference(order),
        seller=shipment.entity, shipment=shipment, leg=leg, payee_entity=payee_entity, payee_user=payee_user,
        entity_account=entity_account, user_account=user_account, wallet_number=wallet,
        gross_amount=quote, amount=quote, status=status, note=note, due_at=timezone.now(),
    )
    _escrow_release(lambda escrow: escrow.release_leg(leg, row))
    return row


def mark_legs_paid_manually(leg_ids, reference):
    """Admin paid delivery legs outside WaziPOS (MarkDeliveryPayoutPaid): their payout rows are paid too."""
    OrderPayouts.objects.filter(leg_id__in=leg_ids).exclude(status=OrderPayouts.Status.PAID).update(
        status=OrderPayouts.Status.PAID, psp_reference=str(reference)[:120], paid_at=timezone.now(), note="Paid manually",
    )


# ---------------------------------------------------------------- paying out

def _destination(row, account):
    """
    (kind, number, ref) for payout_core.create from the payee's payout account, or None when
    it can't be paid automatically. ref: the paybill number (PAYBILL) or bank code (BANK).
    A WALLET account is paid automatically only for a person (their own WaziPOS wallet).
    """
    kind = str(account.account_type or "").upper()
    if kind == "MOBILE":
        return "MOBILE", account.account_number, None
    if kind == "PAYBILL":
        return "PAYBILL", account.account_number, account.business_number or account.account_number
    if kind == "TILL":
        return "TILL", account.account_number, None
    if kind == "BANK":
        return "BANK", account.account_number, account.account_code
    if kind == "WALLET" and row.payee_user_id is not None:
        return "WALLET", account.account_number, None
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
    """NO_ACCOUNT rows whose payee has since opened a wallet or added a payout account become DUE."""
    order_money = (OrderPayouts.PayeeKind.VENDOR, OrderPayouts.PayeeKind.COURIER, OrderPayouts.PayeeKind.DELIVERY_PERSON)
    for row in OrderPayouts.objects.filter(status=OrderPayouts.Status.NO_ACCOUNT).select_related("payee_entity", "payee_user")[:500]:
        wallet = ""
        if row.payee_kind in order_money:
            wallet = _entity_wallet(row.payee_entity) if row.payee_entity_id else _user_wallet(row.payee_user)
        account = None if wallet or not row.payee_entity_id else _entity_account(row.payee_entity)
        user_account = None if wallet or not row.payee_user_id else _user_account(row.payee_user)
        if wallet or account or user_account:
            row.wallet_number, row.entity_account, row.user_account = wallet, account, user_account
            row.status, row.note = OrderPayouts.Status.DUE, ""
            row.save(update_fields=["wallet_number", "entity_account", "user_account", "status", "note", "updated"])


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


def _fail(row_id, note, notify=True):
    OrderPayouts.objects.filter(id=row_id).update(status=OrderPayouts.Status.FAILED, note=note[:300], updated=timezone.now())
    if notify:
        # Bulk update fires no signal: tell the payee here (notifications/signals.py).
        try:
            from notifications.signals import notify_payout

            notify_payout(OrderPayouts.objects.get(id=row_id))
        except Exception as e:
            create_log("error", f"Payout failure notice for {row_id} failed: {e}")


def _alert_ops(kind, subject, text):
    """A payout problem on WaziPOS's side: SMS + email the super admin, at most once an hour per kind."""
    r = jambopay._redis()
    if r is not None:
        try:
            if not r.set(f"wazipos:payout-alert:{kind}", 1, nx=True, ex=3600):
                return
        except Exception:
            pass
    try:
        jambopay._alert_admin(f"WaziPOS ALERT: {subject}"[:150], f"WaziPOS ALERT: {subject}", text)
    except Exception as e:
        create_log("error", f"Payout alert not sent: {e}")


def _send_due(token=None):
    """
    Send every DUE payout from the WaziPOS system till through the one payout core
    (payments/utils/payout_core.py): create (verificationType PIN), then authorise with the
    till's PIN (WAZIPOS_SYSTEM_TILL_PIN). `token` is unused (the shared client holds the token).
    """
    from payments.utils import payout_core

    pin = payout_core.till_pin()
    ok, reason = payout_core.till_pin_ready(pin)
    if not ok:
        # Nothing is sent or failed: payouts stay DUE (and say why) until the PIN is right.
        create_log("error", f"Order payouts not sent this run: {reason}")
        OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE).exclude(note=reason[:300]).update(note=reason[:300])
        return 0

    sent = 0
    for row_id in list(OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT).values_list("id", flat=True)[:100]):
        with transaction.atomic():
            row = OrderPayouts.objects.select_for_update(skip_locked=True).filter(id=row_id, status=OrderPayouts.Status.DUE).first()
            if not row:
                continue
            account = row.entity_account or row.user_account
            wallet = row.wallet_number
            narration = f"WaziPOS {row.get_payee_kind_display().lower()} {row.order_reference}"
            # One stable orderId per payout row: a retry never creates a second payout.
            # A new orderId for every new attempt (row id + random part, so JamboPay never sees the
            # same orderId twice, even after a refusal or an admin Retry). While an attempt is in
            # flight it is stored and reused, so an unknown outcome is checked, never paid twice.
            if not row.reference_number:
                from authentication.utils.platform_entity import platform_entity
                from payments.utils.payout_core import new_order_id

                # Paid by WaziPOS from its till: an orderId from the reference register for the platform business.
                row.reference_number = new_order_id(platform_entity())
            # Order money goes wallet-to-wallet (vendor / courier collection wallet, rider's wallet).
            dest = ("WALLET", wallet, None) if wallet else (_destination(row, account) if account else None)
            if dest is None:
                row.status = OrderPayouts.Status.FAILED if account else OrderPayouts.Status.NO_ACCOUNT
                row.note = f"{account.account_type} accounts are paid manually" if account else "Waiting for a payout account"
                row.save(update_fields=["status", "note", "reference_number", "updated"])
                continue
            row.status = OrderPayouts.Status.PROCESSING
            row.attempts += 1
            row.save(update_fields=["status", "attempts", "reference_number", "updated"])

        kind, number, ref = dest
        try:
            psp_ref = payout_core.create(
                collection_account(), row.amount, kind, number, ref, row.reference_number, narration,
                name=None if wallet else getattr(account, "account_name", None),  # BANK: payTo.accountRef is the holder's name
            )
        except payout_core.PayoutUnreachable as e:
            # Unknown outcome: stays PROCESSING under the same reference; the next run asks
            # JamboPay before ever sending again.
            create_log("error", f"Order payout {row.reference_number}: {e}")
            continue
        except payout_core.PayoutError as e:
            reason = "; ".join(m for m in e.errors if m) or "Payout not accepted"
            create_log("error", f"Order payout {row.reference_number} not accepted: {reason}")
            # JamboPay won't let these credentials move money out of the till: retrying can't
            # help until that is fixed at JamboPay, so stop at once.
            refused = _source_refused(reason)
            final = refused or row.attempts >= MAX_ATTEMPTS
            note = (
                f"JamboPay refused to pay out from the WaziPOS system till ({reason}). "
                "JamboPay must allow payouts from it for our API credentials; then press Retry."
                if refused else reason
            )
            if final:
                OrderPayouts.objects.filter(id=row_id).update(reference_number=None)
                # Our side (the till / JamboPay permissions): alert WaziPOS, don't trouble the payee.
                _fail(row_id, note, notify=not refused)
                if refused:
                    _alert_ops("source-refused", "payouts from the system till are refused by JamboPay",
                               f"JamboPay refused to pay out from the WaziPOS system till: {reason}.\n\n"
                               "JamboPay must allow payouts from it for our API credentials. Failed payouts can then be retried from the JamboPay screen.")
            else:
                OrderPayouts.objects.filter(id=row_id).update(
                    status=OrderPayouts.Status.DUE, reference_number=None, note=note[:300], updated=timezone.now(),
                )
            continue

        OrderPayouts.objects.filter(id=row_id).update(psp_reference=psp_ref[:120], updated=timezone.now())
        try:
            payout_core.authorize(psp_ref, account_from=collection_account(), kind=kind)  # the till: WAZIPOS_SYSTEM_TILL_PIN
        except payout_core.PayoutUnreachable as e:
            # Unknown outcome: stays PROCESSING; the next run asks JamboPay how it ended.
            create_log("error", f"Order payout {row.reference_number}: authorise ref {psp_ref} failed ({e})")
            continue
        except payout_core.PayoutError as e:
            # A wrong PIN must not be tried again and again (JamboPay may lock the till): stop here.
            reason = "; ".join(m for m in e.errors if m)
            create_log("error", f"Order payout {row.reference_number}: JamboPay refused to authorise ref {psp_ref}: {reason}")
            _fail(row_id, f"JamboPay didn't authorise the payout (ref {psp_ref}): {reason}. Check WAZIPOS_SYSTEM_TILL_PIN, then press Retry.", notify=False)
            _alert_ops("authorise-refused", "payouts from the system till are not being authorised",
                       f"JamboPay didn't authorise payout {row.order_reference} (ref {psp_ref}): {reason}.\n\n"
                       "Check WAZIPOS_SYSTEM_TILL_PIN in backend/.env and that the till's JamboPay profile releases payouts "
                       "with its PIN, then retry the failed payouts from the JamboPay screen. Payees were not told.")
            continue
        sent += 1
    return sent


def run_payouts():
    """Celery: collected pay-ins -> payouts; accounts added -> DUE; check payouts in flight; send what's due."""
    from payments.utils.collection_payouts import sweep_collections
    from payments.utils.system_till import get_jambopay_token

    sweep_collections()
    _escrow_release(lambda escrow: escrow.sweep())  # paid delivery orders: escrow held before any release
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
        "account": row.wallet_number or ((row.entity_account or row.user_account).account_number if (row.entity_account_id or row.user_account_id) else None),
        "to_wallet": bool(row.wallet_number),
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
