# billing/auto_sms.py: SMS that WaziPOS sends a business's customers by itself.
#
# Booking messages (salons, garages, car washes), farm bills and receipts, sacco notices. WaziPOS
# pays the SMS provider, so each business has pricing.AUTO_SMS_FREE a month and then pays 1 token
# each, once WaziPOS sets the start date ("sms" in billing/charges.py). Until then all are free and
# only counted. When the business can't pay for one it isn't sent by SMS: the app message and email
# still go. Security codes, delivery codes and messages to the business's own admins never come here.
#
#   allowed(entity, n)   how many of n SMS may go now
#   sent(entity, n)      n were accepted by the provider: count them and take the tokens
#   send(entity, phone, text)   both, for one SMS -> errors (empty when it was sent)

from decimal import Decimal

from django.db import transaction
from django.db.models import Sum

from utils.logging import create_log

CODE = "AUTO_SMS"


def _counts(entity):
    from billing import pricing

    kind = getattr(entity, "entity_type", None)
    return entity is not None and kind not in pricing.BILLING_EXEMPT and kind != "Default" and not getattr(entity, "is_demo", False)


def sent_this_month(entity):
    from billing.models import TokenLedger
    from billing.services import _month_start

    return int(TokenLedger.objects.filter(entity=entity, meter=CODE, created__gte=_month_start()).aggregate(n=Sum("list_tokens"))["n"] or 0)


def free_left(entity):
    from billing import pricing

    return max(0, pricing.AUTO_SMS_FREE - sent_this_month(entity))


def allowed(entity, n=1):
    try:
        from billing import charges, pricing
        from billing import services as billing

        if n <= 0 or not _counts(entity) or not charges.is_on("sms"):
            return n
        free = free_left(entity)
        if n <= free:
            return n
        w = billing.current_wallet(entity)
        if billing.mode_of(entity, w) == "SETUP":
            return free
        return min(n, free + max(0, int(billing.spendable_on_service(w, CODE) // pricing.SERVICES[CODE][1])))
    except Exception as e:  # noqa: BLE001 - counting never stops a message
        create_log("error", f"Automatic SMS check failed for {entity}: {e}")
        return n


def sent(entity, n=1):
    if n <= 0 or not _counts(entity):
        return
    try:
        from billing import charges, pricing
        from billing import services as billing
        from billing.models import TokenLedger

        each = pricing.SERVICES[CODE][1]
        with transaction.atomic():
            w = billing.wallet_for(entity, lock=True)
            paid = max(0, n - free_left(entity)) if charges.is_on("sms") else 0
            take = pricing.q(each * paid)
            w.balance = pricing.q(w.balance - take)
            if take:
                w.save(update_fields=["balance", "updated"])
            # One line for SMS that follow each other, not one per member of a big sacco.
            last = TokenLedger.objects.filter(wallet=w).order_by("-created").first()
            if last is not None and last.meter == CODE and last.created >= billing._month_start():
                row = last
            else:
                row = TokenLedger(wallet=w, entity=entity, kind=TokenLedger.Kind.SERVICE, meter=CODE, tokens=Decimal("0"), list_tokens=Decimal("0"))
            row.tokens -= take
            row.list_tokens += n
            row.order_value = pricing.q(-row.tokens * pricing.TOKEN_KES)
            row.balance_after = w.balance
            count, cost = int(row.list_tokens), -row.tokens
            row.note = f"{count} automatic SMS" + ("" if cost else ": free")
            row.save()
        if take:
            transaction.on_commit(lambda: billing._maybe_alert(w.pk))
    except Exception as e:  # noqa: BLE001 - the SMS has gone; never break what follows
        create_log("error", f"Automatic SMS not counted for {entity}: {e}")


def send(entity, phone, text):
    from core.utils import send_sms

    if not allowed(entity):
        return ["No WaziPOS tokens for this SMS"]
    errors, _ = send_sms(phone, text)
    if not errors:
        sent(entity)
    return list(errors or [])
