from payments.utils.collection import collection_account, collection_account_or_none  # WaziPOS pay-in account (WAZIPOS_SYSTEM_TILL)
from intergrations.jambopay import client as jambopay  # the one door to JamboPay (token, rate limit, cool-down)
from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
# payments/utils/order_payouts.py
#
# What WaziPOS owes onward, and what sellers owe those who deliver (payments.OrderPayouts).
#
# Since 2026-12-30 (user): the buyer pays the SELLER straight into its own wallet, goods + freight.
# WaziPOS holds nothing, takes no commission and sends nothing by itself. So, per order:
#     -> no VENDOR row (the money is already with the seller);
#     -> DELIVERY_PERSON / COURIER rows are SELLER_PAYS: each leg's quote, owed by the seller once
#        the leg is done. The seller pays them from its wallet (payments/utils/delivery_pay.py).
# DUE rows are money WaziPOS itself collected (before that date, or staff commission funding,
# lending float...): the super admin releases them with an OTP (JamboPay screen -> Payouts),
# to the payee's WaziPOS wallet or, for rows made in collect-all mode, their payout account.
# A row whose payee has no open wallet waits as NO_ACCOUNT and becomes DUE once it is opened.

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
SELLER_PAYS_NOTE = "The buyer paid the seller, who pays this delivery from its wallet"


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
    """What WaziPOS holds for this order. Nothing for a demo seller: demo money terminates in the
    WaziPOS collection account and is never paid on (no vendor, leg or escrow payouts)."""
    from core.demo import is_demo_entity

    if order is not None and kind in ORDER_LINK and is_demo_entity(seller_of(kind, order)):
        return Decimal("0")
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
    """
    The business's own collection wallet number (vendors, intercity couriers), never the WaziPOS
    till itself. WaziPOS's own business (type Default) is paid into its entity account, where
    token payments terminate (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT).
    """
    if not entity:
        return ""
    from authentication.utils.platform_entity import is_platform_entity
    from payments.utils.collection import revenue_account_or_none
    from payments.utils.entity_wallets import collection_wallet

    if is_platform_entity(entity):
        number = str(revenue_account_or_none() or "").strip()
    else:
        number = str(getattr(collection_wallet(entity), "account_number", "") or "").strip()
    return number if number and number != collection_account_or_none() else ""


def _user_wallet(user):
    """The person's own WaziPOS wallet number (intracity riders / drivers)."""
    if not user:
        return ""
    from payments.models import JambopayAccounts
    from payments.utils.user_wallets import wallet_of

    wallet = wallet_of(user)
    number = str(getattr(wallet, "account_number", "") or "").strip() if wallet and wallet.status == JambopayAccounts.Status.ACTIVE else ""
    return number if number and number != collection_account_or_none() else ""


def _collect_all():
    from payments.utils.collection import collect_all_on

    return collect_all_on()


def entity_destination(entity):
    """(wallet_number, None): held money goes to the business's collection wallet only ("" while it has none).
    Collect-all mode: ("", the business's active payout account or None)."""
    if _collect_all():
        from authentication.utils.platform_entity import is_platform_entity

        if entity is not None and is_platform_entity(entity):
            return "", None  # WaziPOS's own money is already in its collection account
        return "", _entity_account(entity)
    return _entity_wallet(entity), None


def user_destination(user):
    """(wallet_number, None): held money goes to the person's own WaziPOS wallet only ("" while they have none).
    Collect-all mode: ("", the person's active payout account or None)."""
    if _collect_all():
        return "", _user_account(user)
    return _user_wallet(user), None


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
    commission = Decimal("0.00")  # no WaziPOS commission on orders: tokens only (user, 2026-12-30)
    # Remitted from the WaziPOS till to the vendor's own collection wallet (waits until it is open).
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
    A delivery leg earned its pay: intracity person -> their own wallet; long-haul courier ->
    its collection wallet. Once per leg. The carrier is owed the leg's QUOTE exactly (what the
    buyer paid for it), not its own rate; the SELLER pays it (SELLER_PAYS, delivery_pay.py).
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
        status, note = OrderPayouts.Status.SELLER_PAYS, SELLER_PAYS_NOTE
    elif wallet or entity_account or user_account:
        status, note = OrderPayouts.Status.DUE, ""
    else:
        status, note = OrderPayouts.Status.NO_ACCOUNT, "Waiting for the wallet to be opened"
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
    OrderPayouts.objects.filter(leg_id__in=leg_ids, wallet_payout__isnull=True).exclude(status=OrderPayouts.Status.PAID).update(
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
    """NO_ACCOUNT rows whose payee has since opened their wallet (collect-all mode: added a payout
    account) become DUE. Collect-all mode also moves DUE rows still pointing at a wallet to the
    payee's payout account (rows made before the switch)."""
    collect_all = _collect_all()
    for row in OrderPayouts.objects.filter(status=OrderPayouts.Status.NO_ACCOUNT).select_related("payee_entity", "payee_user")[:500]:
        wallet, account = entity_destination(row.payee_entity) if row.payee_entity_id else user_destination(row.payee_user)
        if wallet or account:
            row.wallet_number = wallet or ""
            row.entity_account = account if row.payee_entity_id else None
            row.user_account = account if not row.payee_entity_id else None
            row.status, row.note = OrderPayouts.Status.DUE, ""
            row.save(update_fields=["wallet_number", "entity_account", "user_account", "status", "note", "updated"])
    if not collect_all:
        return
    stale = (OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE).exclude(wallet_number__isnull=True).exclude(wallet_number="")
             .exclude(payee_kind=OrderPayouts.PayeeKind.SETTLEMENT).select_related("payee_entity", "payee_user"))
    for row in stale[:500]:
        _wallet, account = entity_destination(row.payee_entity) if row.payee_entity_id else user_destination(row.payee_user)
        row.wallet_number = ""
        row.entity_account = account if row.payee_entity_id else None
        row.user_account = account if not row.payee_entity_id else None
        if account is None:
            row.status, row.note = OrderPayouts.Status.NO_ACCOUNT, "Waiting for a payout account"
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
        from haulage.services.orders import paid_from_wallet

        paid_from_wallet(row)  # a pickup or lorry hired for the order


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
      UNKNOWN  -> after 15 min with no JamboPay reference: never authorised (the reference is
                  saved before authorising), resend. WITH a reference it may have been paid:
                  never resent, the super admin is told to check it at JamboPay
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
    elif row.psp_reference and row.updated <= timezone.now() - timedelta(minutes=15):
        # It reached JamboPay and may have been paid: only JamboPay's own answer moves it on.
        _alert_ops("outcome-unknown", "a payout's outcome is unknown",
                   f"Payout {row.reference_number} (JamboPay ref {row.psp_reference}), KES {row.amount:,.2f}, was sent to "
                   "JamboPay but its status can't be read. It may have been paid, so WaziPOS will not send it again. "
                   "Check that reference with JamboPay.")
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
    """A payout problem on WaziPOS's side: email the super admin, at most once an hour per kind."""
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


# ---------------------------------------------------------------- releasing from the till (OTP)
#
# Since 2026-12-11 payouts from the WaziPOS system till are released with the OTP JamboPay SMSes to
# the till holder (WAZIPOS_SYSTEM_TILL_PHONE), not with a PIN. Nothing leaves the till by itself:
#   DUE            owed; waiting for the system super user (JamboPay screen → Payouts)
#   AWAITING_OTP   request_till_otp: the payout was created at JamboPay ("verificationType": "OTP")
#                  and JamboPay texted an OTP to the till holder's phone
#   PROCESSING     release_till_payout(otp): authorised; the run checks it until PAID / FAILED
# "Resend OTP" (request_till_otp on an AWAITING_OTP row) starts a new attempt with a new orderId;
# the old held attempt is never authorised, so nothing is paid twice.

OTP_BATCH = 10  # payouts one "Request OTPs" asks for at once (one SMS each to the till holder)


def _hold_due():
    """The run no longer sends: due payouts wait for the till OTP. Tell the super admin (hourly).
    OFF for now (the user, 2026-12-17): PAYOUT_DUE_CHECK=True in .env turns it back on.
    Due payouts are untouched either way: they still wait in JamboPay → Payouts."""
    if not config("PAYOUT_DUE_CHECK", default=False, cast=bool):
        return 0
    from django.db.models import Sum

    note = "Waiting to be released with the till OTP (JamboPay screen → Payouts)"
    due = OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT)
    due.exclude(note=note).filter(note__in=["", None]).update(note=note)
    count = due.count()
    if count:
        total = due.aggregate(t=Sum("amount"))["t"] or 0
        _alert_ops("awaiting-otp", f"{count} payout(s) waiting for the till OTP",
                   f"{count} payout(s), KES {total:,.2f} in all, are due from the WaziPOS system till.\n\n"
                   "Open WaziPOS → JamboPay → Payouts, tap Request OTP and enter the code JamboPay sends to the till holder's phone.")
    return 0


def _plan(row):
    """(dest, account, wallet, narration) for a row; dest None when it can't be paid automatically."""
    account = row.entity_account or row.user_account
    wallet = row.wallet_number
    narration = f"WaziPOS {row.get_payee_kind_display().lower()} {row.order_reference}"
    dest = ("WALLET", wallet, None) if wallet else (_destination(row, account) if account else None)
    return dest, account, wallet, narration


def _paid_into(row):
    """The WaziPOS account the buyer's money for this row went into (PayInRoutes), or "" when not
    recorded: money collected under an earlier rule (escrow, collect-all) is paid from where it is."""
    from django.db.models import Q

    from payments.models import PayInRoutes

    oid, ref = str(getattr(row, "order_id", "") or ""), str(getattr(row, "order_reference", "") or "")
    if not (oid or ref):
        return ""
    match = Q(order_kind=getattr(row, "order_kind", ""), order_id=oid) if oid else Q()
    if ref:
        match |= Q(reference=ref)
    return (PayInRoutes.objects.filter(match, route__in=("ESCROW", "COLLECT", "FALLBACK")).exclude(status="FAILED")
            .order_by("-created").values_list("account_to", flat=True).first() or "").strip()


def source_of(row):
    """The account this payout leaves from: its own source, else the WaziPOS account that took the
    buyer's money, else WaziPOS's collection account."""
    return str(getattr(row, "source_account", "") or "").strip() or _paid_into(row) or collection_account()


def source_of_or_none(row):
    try:
        return source_of(row)
    except Exception:  # noqa: BLE001 - till not configured
        return None


def source_label(row):
    return "the WaziPOS collection account" if str(getattr(row, "source_account", "") or "").strip() else "the WaziPOS system till"


def request_till_otp(row_id, who=""):
    """
    DUE (or AWAITING_OTP: resend) -> create the payout at JamboPay with OTP verification; JamboPay
    texts the OTP to the till holder. Returns (errors, row).
    """
    from authentication.utils.platform_entity import platform_entity
    from payments.utils import payout_core

    with transaction.atomic():
        row = OrderPayouts.objects.select_for_update().filter(
            id=row_id or None, status__in=[OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP]
        ).first()
        if row is None:
            return ["Only a due payout (or one waiting for its OTP) can be sent an OTP"], None
        if row.amount < MIN_PAYOUT:
            return [f"JamboPay pays out from KES {MIN_PAYOUT}"], None
        dest, account, wallet, narration = _plan(row)
        if dest is None:
            row.status = OrderPayouts.Status.FAILED if account else OrderPayouts.Status.NO_ACCOUNT
            row.note = f"{account.account_type} accounts are paid manually" if account else "Waiting for the wallet to be opened"
            row.save(update_fields=["status", "note", "updated"])
            return [row.note], row
        # A new attempt: a new orderId; any earlier held attempt is abandoned (never authorised).
        row.reference_number = payout_core.new_order_id(platform_entity())
        row.psp_reference = None
        row.attempts += 1
        row.save(update_fields=["reference_number", "psp_reference", "attempts", "updated"])

    kind, number, ref = dest
    try:
        psp_ref = payout_core.create(
            source_of(row), row.amount, kind, number, ref, row.reference_number, narration,
            name=None if wallet else getattr(account, "account_name", None), verification="OTP",
        )
    except payout_core.PayoutUnreachable:
        OrderPayouts.objects.filter(id=row.id).update(status=OrderPayouts.Status.DUE, reference_number=None, note="JamboPay could not be reached; request the OTP again", updated=timezone.now())
        return ["Could not reach JamboPay. Try again shortly."], None
    except payout_core.PayoutError as e:
        reason = "; ".join(m for m in e.errors if m) or "Payout not accepted"
        refused = _source_refused(reason)
        note = (f"JamboPay refused to pay out from {source_label(row)} ({reason}). JamboPay must allow payouts from it for our API credentials."
                if refused else reason)
        OrderPayouts.objects.filter(id=row.id).update(status=OrderPayouts.Status.DUE, reference_number=None, note=note[:300], updated=timezone.now())
        return [note], None
    OrderPayouts.objects.filter(id=row.id).update(
        status=OrderPayouts.Status.AWAITING_OTP, psp_reference=psp_ref[:120],
        note=f"OTP sent to the phone of the holder of {source_label(row)}: enter it to release"[:300], updated=timezone.now(),
    )
    create_log("info", f"Till payout {row.reference_number}: OTP requested by {who} (ref {psp_ref})")
    row.refresh_from_db()
    return [], row


def request_till_otps(limit=OTP_BATCH, who=""):
    """Request OTPs for the oldest due payouts (up to `limit`). Returns (sent, errors)."""
    sent, errors = 0, []
    ids = list(OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT).order_by("due_at", "created").values_list("id", flat=True)[:limit])
    for row_id in ids:
        errs, row = request_till_otp(row_id, who)
        if errs:
            errors.extend(errs[:1])
        elif row is not None:
            sent += 1
    return sent, errors


def release_till_payout(row_id, otp, who=""):
    """AWAITING_OTP -> authorise with the OTP the till holder received -> PROCESSING. Returns (errors, row)."""
    from payments.utils import payout_core

    otp = str(otp or "").strip()
    if not otp.isdigit():
        return ["Enter the OTP JamboPay sent to the till holder's phone"], None
    row = OrderPayouts.objects.filter(id=row_id or None, status=OrderPayouts.Status.AWAITING_OTP).exclude(psp_reference=None).first()
    if row is None:
        return ["This payout is not waiting for an OTP"], None
    dest, _, _, _ = _plan(row)
    kind = dest[0] if dest else None
    # Claim it, so a double tap can't authorise twice.
    if not OrderPayouts.objects.filter(id=row.id, status=OrderPayouts.Status.AWAITING_OTP, psp_reference=row.psp_reference).update(
        status=OrderPayouts.Status.PROCESSING, note="Releasing…", updated=timezone.now()
    ):
        return ["This payout is already being released"], None
    try:
        payout_core.authorize(row.psp_reference, otp, account_from=source_of(row), kind=kind, verification="OTP")
    except payout_core.PayoutUnreachable:
        # Unknown outcome: stays PROCESSING; the run asks JamboPay how it ended (never re-sent blindly).
        OrderPayouts.objects.filter(id=row.id).update(note="JamboPay could not be reached while releasing; checking its status", updated=timezone.now())
        return ["Could not reach JamboPay; the payout will be checked shortly"], None
    except payout_core.PayoutError as e:
        reason = "; ".join(m for m in e.errors if m) or "Wrong or expired OTP"
        OrderPayouts.objects.filter(id=row.id).update(
            status=OrderPayouts.Status.AWAITING_OTP, note=f"Not released: {reason}. Check the OTP, or resend it."[:300], updated=timezone.now()
        )
        return [f"Not released: {reason}"], None
    OrderPayouts.objects.filter(id=row.id).update(note="Released with the till OTP; waiting for JamboPay to confirm", updated=timezone.now())
    create_log("info", f"Till payout {row.reference_number}: released with OTP by {who}")
    row.refresh_from_db()
    return [], row


# Automatic escrow releases (user rule, 2026-12-17). Payouts from the WaziPOS ESCROW that a system
# event made due go out by themselves, released with the escrow's PIN (payout_core.release_from_escrow):
#   VENDOR            goods released to the delivery person / collected -> the seller's wallet
#   DELIVERY_PERSON   delivery done -> the rider's / driver's own wallet
#   COURIER           courier leg done -> the courier's collection wallet
# Only to WaziPOS wallets (order-payout rule: held money goes to wallets only). Everything else, and
# anything from WaziPOS's own collection account, stays deliberate: Request OTP -> enter the OTP.
# Off with ESCROW_AUTO_RELEASE=False; without WAZIPOS_SYSTEM_TILL_PIN nothing changes (OTP as before).
AUTO_RELEASE_KINDS = (
    OrderPayouts.PayeeKind.VENDOR, OrderPayouts.PayeeKind.DELIVERY_PERSON, OrderPayouts.PayeeKind.COURIER,
)
AUTO_RELEASE_BATCH = 30
# Collect-all mode pays everything owed to businesses and people automatically, except these.
COLLECT_ALL_DELIBERATE = (
    OrderPayouts.PayeeKind.AGENT_COMMISSION, OrderPayouts.PayeeKind.STOCKTAKER, OrderPayouts.PayeeKind.SETTLEMENT,
)


def _auto_release_escrow():
    """Send due escrow releases now. Returns how many were sent. Stops at the first PIN refusal."""
    from django.db.models import Q

    from authentication.utils.platform_entity import platform_entity
    from payments.utils import payout_core

    if not payout_core.escrow_auto_release_on() or not payout_core.till_pin():
        return 0
    collect_all = _collect_all()
    from payments.utils.escrow_pin_admin import auto_release_paused

    if auto_release_paused()[0]:
        return 0  # paused by the super admin (JamboPay screen → Escrow PIN)
    escrow = collection_account_or_none()
    if not escrow:
        return 0
    if payout_core.till_pin_refused():
        return 0  # a refused PIN is never retried by itself (it could lock the escrow)
    ok, reason = payout_core.till_pin_ready()
    if not ok:
        return 0
    if collect_all:
        # Collect-all mode: every payout owed to a business or person goes out by itself, to its
        # payout account. Commissions, bonuses and WaziPOS's own settlement stay deliberate (OTP).
        from payments.utils.collection import REVENUE_PAYOUT_KINDS

        rows = (
            OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT)
            .exclude(payee_kind__in=COLLECT_ALL_DELIBERATE).exclude(order_kind__in=REVENUE_PAYOUT_KINDS)
            .filter(Q(source_account__isnull=True) | Q(source_account="") | Q(source_account=escrow))
            .filter(Q(entity_account__isnull=False) | Q(user_account__isnull=False))
        )
    else:
        rows = (
            OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, payee_kind__in=AUTO_RELEASE_KINDS, amount__gte=MIN_PAYOUT)
            .filter(Q(source_account__isnull=True) | Q(source_account="") | Q(source_account=escrow))
            .exclude(wallet_number__isnull=True).exclude(wallet_number="")
        )
    rows = rows.order_by("due_at", "created").values_list("id", flat=True)[:AUTO_RELEASE_BATCH]
    sent = 0
    for row_id in list(rows):
        with transaction.atomic():
            row = OrderPayouts.objects.select_for_update(skip_locked=True).filter(id=row_id, status=OrderPayouts.Status.DUE).first()
            if row is None:
                continue
            dest, account, wallet, narration = _plan(row)
            if dest is None or (dest[0] != "WALLET" and not collect_all) or source_of(row) != escrow:
                continue  # not payable, or its money is in another WaziPOS account (released by OTP)
            # Marked first: a crash after JamboPay took it never sends it twice (the run looks it up by orderId).
            row.reference_number = payout_core.new_order_id(platform_entity())
            row.psp_reference = None
            row.attempts += 1
            row.status = OrderPayouts.Status.PROCESSING
            row.note = ("Paid out automatically from the WaziPOS collection account" if collect_all
                        else "Released automatically from the WaziPOS escrow")
            row.save(update_fields=["reference_number", "psp_reference", "attempts", "status", "note", "updated"])
        kind, number, ref = dest

        def save_ref(created_ref, row_id=row.id):
            # Before authorising: from here on the payout may be paid, so it is never resent blindly.
            if not OrderPayouts.objects.filter(id=row_id, status=OrderPayouts.Status.PROCESSING).update(
                psp_reference=created_ref[:120], updated=timezone.now()
            ):
                raise payout_core.PayoutError("The payout changed while it was being sent")

        try:
            psp_ref = payout_core.release_from_escrow(row.amount, kind, number, ref, row.reference_number, narration,
                                                      name=getattr(account, "account_name", None), on_created=save_ref)
        except payout_core.PayoutUnreachable as e:
            # Stays PROCESSING. With JamboPay's ref saved it may have been paid: the run only asks how it
            # ended. Without one it was never authorised, and is sent again after 15 min.
            create_log("error", f"Escrow payout {row.reference_number}: outcome unknown ({e}); checking its status")
            break  # JamboPay is having trouble: leave the rest for the next run
        except payout_core.EscrowPinRefused as e:
            OrderPayouts.objects.filter(id=row.id).update(
                status=OrderPayouts.Status.DUE, reference_number=None, psp_reference=None,
                note="Waiting: the escrow PIN was refused. Release it with the OTP, or fix the PIN.", updated=timezone.now(),
            )
            payout_core.mark_till_pin_refused(f"JamboPay refused the escrow PIN ({e.reason})")
            break
        except payout_core.PayoutError as e:
            reason = "; ".join(m for m in e.errors if m) or "Payout not accepted"
            OrderPayouts.objects.filter(id=row.id).update(
                status=OrderPayouts.Status.DUE if row.attempts < MAX_ATTEMPTS else OrderPayouts.Status.FAILED,
                reference_number=None, psp_reference=None, note=f"Automatic release refused: {reason}"[:300], updated=timezone.now(),
            )
            if _source_refused(reason):
                break  # the escrow itself is refused: the rest would be too
            continue
        create_log("info", f"Escrow payout {row.reference_number} ({row.get_payee_kind_display()} {row.order_reference}) released automatically (ref {psp_ref})")
        sent += 1
    return sent


def _send_due(token=None):
    """Due escrow releases go out by themselves (above); every other due payout waits for its OTP."""
    try:
        _auto_release_escrow()
    except Exception as e:  # noqa: BLE001 - never stops the run
        create_log("error", f"Automatic escrow releases: {e}")
    return _hold_due()


def run_payouts():
    """Celery: collected pay-ins -> payouts; accounts added -> DUE; check payouts in flight; send what's due.
    One run at a time (the 2-minute run, a pay-in that just succeeded, the JamboPay screen)."""
    from django.core.cache import cache

    lock = "wazipos:payout-run:lock"
    if not cache.add(lock, 1, 600):
        return 0  # another run is going; it (or the next) picks this up
    try:
        return _run_payouts()
    finally:
        cache.delete(lock)


def _run_payouts():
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
        "source_account": source_of_or_none(row),
        "from_wazipos_account": bool(str(getattr(row, "source_account", "") or "").strip()),
        "reference_number": row.reference_number,
        "psp_reference": row.psp_reference,
        # The seller has started paying it from its own wallet.
        "being_paid": bool(row.status == OrderPayouts.Status.SELLER_PAYS and row.wallet_payout_id),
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
    """Admin: a FAILED payout (confirmed failed, so nothing was paid) goes back to DUE.
    Network payouts whose earnings were returned to the next cycle are never retried (they'd be paid twice)."""
    from network.models import CyclePayouts

    if CyclePayouts.objects.filter(order_payout_id=row_id or None, status=CyclePayouts.Status.RETURNED).exists():
        return ["Its earnings went back into the next network payout: it can't be retried"]
    n = OrderPayouts.objects.filter(id=row_id or None, status=OrderPayouts.Status.FAILED).update(
        status=OrderPayouts.Status.DUE, attempts=0, reference_number=None, psp_reference=None, note="Retry requested", updated=timezone.now(),
    )
    return [] if n else ["Only failed payouts can be retried"]
