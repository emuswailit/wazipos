# retailers/utils/credit_reminders.py
#
# "Send SMS reminder" on an unpaid CREDIT customer order (the user, 2026-12-30): the business's
# owner or administrator reminds the customer of the due date, before, on or after it.
#
#   status(user, order_id)   may this person send, the exact SMS, its cost, when the next is allowed
#   send(user, order_id)     sends it through Swift (core.utils.send_sms) and takes 1 WaziPOS token
#                            (billing pricing "CREDIT_REMINDER_SMS") once the SMS has gone out
#
# The text is written here, never taken from the app, and always fits ONE SMS part, which is what
# the token pays for. It can be sent again after 10 minutes (an accepted SMS can still get lost on
# the way; the user, 2026-12-30), for another token. Demo businesses send nothing.
import datetime
import re
import unicodedata
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from billing import services as billing
from core.demo import is_demo_entity
from core.utils import normalize_phone, send_sms
from retailers.models import CustomerOrderPayment, CustomerOrders
from utils.logging import create_log

SERVICE = "CREDIT_REMINDER_SMS"
COOLDOWN = datetime.timedelta(minutes=10)  # stops double taps and flooding the customer
ONE_SMS = 160


class ReminderError(Exception):
    pass


def _may_send(user, order):
    """The owner or the administrator, working in the business that made the sale."""
    e = order.entity
    return order.entity_id == getattr(user, "entity_id", None) and user.pk in (e.owner_id, e.administrator_id)


def _order(user, order_id):
    try:
        order = CustomerOrders.objects.select_related("entity", "order_number", "selected_payment_method").get(id=order_id)
    except Exception:  # DoesNotExist, or a malformed id
        raise ReminderError("Customer order not found")
    if order.entity_id != getattr(user, "entity_id", None):
        raise ReminderError("Customer order not found")
    return order


def _balance(order):
    owed = order.order_net_price_total if order.order_net_price_total is not None else order.order_price_total
    paid = CustomerOrderPayment.objects.filter(customer_order=order, status="SUCCESS").aggregate(total=Sum("amount"))["total"]
    return max(Decimal(str(owed or 0)) - Decimal(str(paid or 0)), Decimal("0")).quantize(Decimal("0.01"))


def _plain(text):
    """Plain letters only: one accent or emoji would make the SMS Unicode, and cost more parts."""
    text = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[^A-Za-z0-9 .,&'()/:+-]", " ", text).split())


def message_for(order, balance, today=None):
    today = today or timezone.localdate()
    name = (_plain(order.customer_name).split(" ")[0] or "Customer").title()[:20]
    shop = _plain(billing._name(order.entity)) or "the shop"
    ref = _plain(order.order_number.document_number if order.order_number else str(order.id)[:8])
    amount = f"{balance:,.0f}" if balance == balance.to_integral_value() else f"{balance:,.2f}"
    day = f"{order.due_date:%d %b %Y}"
    when = f"was due on {day}" if order.due_date < today else f"is due today, {day}" if order.due_date == today else f"is due on {day}"

    def text(shop, ref):
        return f"Dear {name}, your payment of KES {amount} to {shop}{ref} {when}. Kindly pay on time. Thank you."

    full = text(shop, f" for order {ref}")
    if len(full) <= ONE_SMS:
        return full
    short = text(shop, "")
    return short if len(short) <= ONE_SMS else text(shop[: len(shop) - (len(short) - ONE_SMS)].rstrip(), "")


def _problem(order, balance):
    """Why no reminder can go out for this order now (tokens and the wait aside), or None."""
    method = (order.selected_payment_method.title if order.selected_payment_method else "").strip().upper()
    if method != "CREDIT":
        return "Reminders can only be sent for credit orders"
    if str(order.is_paid).lower() == "true" or balance <= 0:
        return "This order is already paid"
    if str(order.status or "").upper() in ("CANCELLED", "CANCELED"):
        return "This order was cancelled"
    if not order.due_date:
        return "Set the due date first"
    if not order.customer_phone:
        return "This order has no customer phone number"
    if not normalize_phone(order.customer_phone):
        return "The customer's phone number is not valid"
    if is_demo_entity(order.entity):
        return "Demo businesses don't send SMS"
    return None


def status(user, order_id):
    order = _order(user, order_id)
    if not _may_send(user, order):
        return {"allowed": False}
    balance = _balance(order)
    problem = _problem(order, balance)
    last = order.last_payment_reminder_at
    waiting = bool(last and timezone.now() - last < COOLDOWN)
    return {
        "allowed": True,
        "tokens": str(billing.service_cost(order.entity, SERVICE)),
        "message": "" if problem else message_for(order, balance),
        "problem": problem or billing.service_problem(order.entity, SERVICE),
        "last_sent_at": last.isoformat() if last else None,
        "next_at": (last + COOLDOWN).isoformat() if waiting else None,
    }


def send(user, order_id):
    order = _order(user, order_id)
    if not _may_send(user, order):
        raise ReminderError("Only the business's owner or administrator can send payment reminders")
    balance = _balance(order)
    problem = _problem(order, balance) or billing.service_problem(order.entity, SERVICE)
    if problem:
        raise ReminderError(problem)

    # Claim the slot first, so a double tap or a second device never sends (or charges) twice.
    # update(), not save(): no save() side effects, and `updated` stays as it is.
    now = timezone.now()
    with transaction.atomic():
        last = CustomerOrders.objects.select_for_update().filter(pk=order.pk).values_list("last_payment_reminder_at", flat=True).first()
        if last and now - last < COOLDOWN:
            raise ReminderError(f"A reminder was just sent for this order. You can send it again after {timezone.localtime(last + COOLDOWN):%d %b %Y %H:%M}")
        CustomerOrders.objects.filter(pk=order.pk).update(last_payment_reminder_at=now)

    message = message_for(order, balance)
    errors, _result = send_sms(order.customer_phone, message)
    if errors:  # not sent: nothing charged, and they can try again at once
        CustomerOrders.objects.filter(pk=order.pk, last_payment_reminder_at=now).update(last_payment_reminder_at=last)
        create_log("error", f"Credit reminder for order {order.pk} failed: {errors}")
        raise ReminderError("The SMS could not be sent, and nothing was charged. Try again.")

    ref = order.order_number.document_number if order.order_number else str(order.pk)[:8]
    try:
        billing.charge_service(order.entity, SERVICE, f"{order.pk}:{now.isoformat()}", note=f"Payment reminder SMS, order {ref}")
    except Exception as e:  # noqa: BLE001 - the SMS has gone: never tell them it failed
        create_log("error", f"Credit reminder for order {order.pk} sent but not charged: {e}")
    create_log("info", f"Credit reminder sent for order {order.pk} by user {user.pk}")
    return {
        "customer_order": str(order.pk), "phone_number": normalize_phone(order.customer_phone), "message": message,
        "sent_at": now.isoformat(), "next_at": (now + COOLDOWN).isoformat(),
    }
