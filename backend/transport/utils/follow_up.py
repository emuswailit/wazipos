# transport/utils/follow_up.py
#
# M-Pesa prompts and wallet fares start PENDING; this asks JamboPay how they ended:
#   follow_fares()             every minute (transport.tasks.follow_fares, wazi/celery.py)
#   reported(order_id)         at once, when JamboPay's callback names the payment
# Tickets sold with the fare are marked paid (or not) with it.

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from transport import models
from utils.logging import create_log

FOLLOW_DAYS = 3
BATCH = 100


def _status_of(payment):
    """JamboPay's answer, by our order number for a prompt, by JamboPay's own ref for a wallet fare."""
    from intergrations.jambopay import client as jambopay

    wallet = getattr(payment.payment_method, "title", "") == "JAMBOPAY WALLET"
    refs = [payment.psp_reference_number, None if wallet else payment.reference_number]
    for ref in refs if wallet else refs[::-1]:
        data = jambopay.transaction_status(ref) if ref else None
        if data:
            return data
    return None


def settle_fare(payment, data):
    """Apply JamboPay's final answer once. True when the fare changed."""
    status = str((data or {}).get("status") or "").upper()
    if status in ("", "PENDING"):
        return False
    with transaction.atomic():
        row = models.TicketPayment.objects.select_for_update().get(pk=payment.pk)
        if row.status != "PENDING":
            return False
        paid = status == "SUCCESS"
        row.status = "SUCCESS" if paid else "FAILED"
        row.provider_reference_number = str(data.get("providerRef") or row.provider_reference_number or "")[:50]
        row.narrative = str(data.get("description") or "")[:500] or row.narrative
        row.save(update_fields=["status", "provider_reference_number", "narrative", "updated"])
        for ticket in row.tickets.all():
            ticket.is_paid = "true" if paid else "false"
            ticket.payment_reference = row.provider_reference_number or row.psp_reference_number or ticket.payment_reference
            ticket.payment_narrative = row.narrative or ticket.payment_narrative
            ticket.save()
    create_log("info", f"Fare {row.reference_number}: {row.status}")
    return True


def follow_fares():
    since = timezone.now() - timedelta(days=FOLLOW_DAYS)
    changed = 0
    # Newest first: someone is waiting on those.
    rows = models.TicketPayment.objects.filter(
        status="PENDING", created__gte=since, payment_method__title__in=("MOBILE MONEY", "JAMBOPAY WALLET"),
    ).select_related("payment_method").order_by("-created")[:BATCH]
    for payment in rows:
        try:
            changed += bool(settle_fare(payment, _status_of(payment)))
        except Exception as e:  # noqa: BLE001 - one bad row never stops the others
            create_log("error", f"Fare {payment.reference_number} not followed: {e}")
    return changed


def settle_due(payment, data):
    """A sacco due paid straight into the sacco's wallet: SUCCESS is SETTLED. True when it changed."""
    status = str((data or {}).get("status") or "").upper()
    if status in ("", "PENDING"):
        return False
    with transaction.atomic():
        row = models.SaccoSubscriptionPayment.objects.select_for_update().get(pk=payment.pk)
        if row.status not in ("PENDING", "INITIATED"):
            return False
        row.status = ("SETTLED" if row.is_settled else "SUCCESS") if status == "SUCCESS" else "FAILED"
        row.provider_reference_number = str(data.get("providerRef") or row.provider_reference_number or "")[:50]
        row.save(update_fields=["status", "provider_reference_number", "updated"])
    return True


def follow_dues():
    from intergrations.jambopay import client as jambopay

    since = timezone.now() - timedelta(days=FOLLOW_DAYS)
    changed = 0
    for payment in models.SaccoSubscriptionPayment.objects.filter(status__in=("PENDING", "INITIATED"), created__gte=since).order_by("-created")[:BATCH]:
        try:
            changed += bool(settle_due(payment, jambopay.transaction_status(payment.psp_reference_number or payment.reference_number)))
        except Exception as e:  # noqa: BLE001
            create_log("error", f"Sacco due {payment.reference_number} not followed: {e}")
    return changed


def reported(order_id):
    """JamboPay's callback named this payment (its ref or our order number): bring the fare / due up to date now."""
    from intergrations.jambopay import client as jambopay

    order_id = str(order_id or "").strip()
    if not order_id:
        return
    match = Q(reference_number=order_id) | Q(psp_reference_number=order_id)
    fare = models.TicketPayment.objects.filter(match, status="PENDING").first()
    due = None if fare else models.SaccoSubscriptionPayment.objects.filter(match, status__in=("PENDING", "INITIATED")).first()
    if fare is None and due is None:
        return
    data = jambopay.transaction_status(order_id)
    if fare is not None:
        settle_fare(fare, data)
    else:
        settle_due(due, data)
