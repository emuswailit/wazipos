# payments/utils/delivery_pay.py
#
# Vendors pay the people who deliver for them (user rule, 2026-12-30). The buyer paid the vendor
# goods + freight, so each finished delivery leg is an OrderPayouts row SELLER_PAYS: the leg's
# quote, owed by the vendor (order_payouts.record_leg_payout).
#
#   board(entity)            what is owed, grouped per rider / courier, and payments on their way
#   pay(entity, user, data)  {payouts: [ids]} for ONE rider / courier: one payout from the vendor's
#                            collection wallet to the rider's own WaziPOS wallet (a courier: its
#                            collection wallet). It is an ordinary business wallet payout: makers /
#                            checkers where set, then the owner's OTP (entity_wallets.py).
#   sync(p)                  the payout ended: PAID rows are settled and the rider told; FAILED /
#                            REJECTED / CANCELLED rows are owed again (payments/apps.py signal).
#
# A row belongs to at most one payout at a time (OrderPayouts.wallet_payout), so a delivery is
# never paid twice.

from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from payments.models import EntityWalletPayouts, OrderPayouts
from utils.logging import create_log

S = OrderPayouts.Status
CARRIERS = (OrderPayouts.PayeeKind.DELIVERY_PERSON, OrderPayouts.PayeeKind.COURIER)
MAX_ROWS = 100


def _owed(entity):
    return OrderPayouts.objects.filter(seller=entity, status=S.SELLER_PAYS, payee_kind__in=CARRIERS)


def _payee(row):
    """(key, name) of who is owed."""
    if row.payee_entity_id:
        return f"entity:{row.payee_entity_id}", row.payee_entity.title
    u = row.payee_user
    return f"user:{row.payee_user_id}", " ".join(x for x in (u.first_name, u.last_name) if x) or "Rider"


def _wallet(row):
    from payments.utils.order_payouts import _entity_wallet, _user_wallet

    return _entity_wallet(row.payee_entity) if row.payee_entity_id else _user_wallet(row.payee_user)


def board(entity):
    """GetDeliveryPay -> {owed_total, payees: [{key, name, kind, wallet_ready, amount, deliveries}], payments, paid, can_pay}."""
    from payments.utils import entity_wallets as ew

    # Bring payments on their way up to date (each asks JamboPay once).
    for p in (EntityWalletPayouts.objects.filter(entity=entity, delivery_rows__isnull=False, status=EntityWalletPayouts.Status.PROCESSING)
              .distinct().order_by("-created")[:5]):
        try:
            ew.refresh(p)
        except Exception as e:  # noqa: BLE001 - the page still opens
            create_log("error", f"Delivery payment {p.pk} not refreshed: {e}")
    payees = {}
    for r in _owed(entity).filter(wallet_payout__isnull=True).select_related("payee_entity", "payee_user").order_by("due_at", "created")[:1000]:
        if not (r.payee_entity_id or r.payee_user_id):
            continue
        key, name = _payee(r)
        g = payees.get(key)
        if g is None:
            g = payees[key] = {"key": key, "name": name, "kind": r.payee_kind, "wallet_ready": bool(_wallet(r)), "total": Decimal("0"), "deliveries": []}
        g["total"] += r.amount
        g["deliveries"].append({"id": str(r.id), "order_reference": r.order_reference, "amount": str(r.amount),
                                "done_at": (r.due_at or r.created).isoformat()})
    groups = sorted(payees.values(), key=lambda g: -g["total"])
    total = sum((g["total"] for g in groups), Decimal("0"))
    moving = (EntityWalletPayouts.objects.filter(entity=entity, delivery_rows__isnull=False).distinct()
              .select_related("wallet", "entity", "requested_by", "maker_approved_by", "checker_approved_by", "authorized_by").order_by("-created")[:20])
    wallet = ew.collection_wallet(entity)
    return {
        "owed_total": str(total),
        "payees": [{**g, "total": str(g["total"])} for g in groups],
        "payments": [ew.payout_json(p) for p in moving],
        "has_wallet": wallet is not None,
        "wallet_phone": wallet.phone if wallet is not None else None,
        "min_payment": str(ew.MIN_PAYOUT),
    }


def pay(entity, user, data):
    """PayDeliveries {payouts: [ids]} -> the EntityWalletPayouts asked for (not released yet)."""
    from payments.utils import entity_wallets as ew
    from payments.utils.order_payouts import _q

    ids = [str(i) for i in (data.get("payouts") or [])][:MAX_ROWS]
    if not ids:
        raise ew.EntityWalletError("Pick the deliveries to pay")
    with transaction.atomic():
        rows = list(_owed(entity).select_for_update(of=("self",)).select_related("payee_entity", "payee_user").filter(id__in=ids))
        if len(rows) != len(set(ids)) or any(r.wallet_payout_id for r in rows):
            raise ew.EntityWalletError("Some of these deliveries are already paid or being paid. Refresh and try again.")
        if len({_payee(r)[0] for r in rows}) != 1:
            raise ew.EntityWalletError("Pay one rider or courier at a time")
        first, name = rows[0], _payee(rows[0])[1]
        number = _wallet(first)
        if not number:
            raise ew.EntityWalletError(f"{name} has no open WaziPOS wallet yet. Ask them to open it, then pay.")
        total = _q(sum((r.amount for r in rows), Decimal("0")))
        # Wallet payouts are whole shillings: round up, so nobody is paid less than they earned.
        amount = total.to_integral_value(rounding="ROUND_CEILING")
        count = len(rows)
        p = ew.request_payout(
            {"amount": str(amount), "narration": f"{entity.title}: {count} deliver{'y' if count == 1 else 'ies'}"}, user, entity,
            destination=("WALLET", number, None, name[:140], None),
        )
        OrderPayouts.objects.filter(id__in=[r.id for r in rows]).update(
            wallet_payout=p, note="Being paid by the seller", updated=timezone.now())
    return p


def sync(p):
    """The wallet payout ended: settle its deliveries, or put them back on what is owed. Idempotent."""
    P = EntityWalletPayouts.Status
    if p.status not in (P.SUCCESS, P.FAILED, P.REJECTED, P.CANCELLED):
        return 0
    from payments.utils.order_payouts import SELLER_PAYS_NOTE, _on_paid

    with transaction.atomic():
        rows = list(OrderPayouts.objects.select_for_update().filter(wallet_payout=p, status=S.SELLER_PAYS))
        if not rows:
            return 0
        ids, now = [r.id for r in rows], timezone.now()
        if p.status != P.SUCCESS:
            return OrderPayouts.objects.filter(id__in=ids).update(wallet_payout=None, note=SELLER_PAYS_NOTE, updated=now)
        # update(): no per-row notice; the rider gets one message for the whole payment.
        OrderPayouts.objects.filter(id__in=ids).update(
            status=S.PAID, paid_at=now, wallet_number=str(p.destination_number)[:64], reference_number=p.reference_number,
            psp_reference=p.psp_reference, note="Paid by the seller from its wallet", updated=now)
        paid = list(OrderPayouts.objects.filter(id__in=ids).select_related("payee_user", "payee_entity", "seller"))
        for r in paid:
            _on_paid(r)
    _tell_paid(p, paid)
    return len(paid)


def _tell_paid(p, rows):
    from core.notify import deliver_to_entity, deliver_to_users, later, parties, party, party_name

    first = rows[0]
    payee = first.payee_user if first.payee_user_id else first.payee_entity
    both = parties(first.seller, party(payee, "Rider"))
    refs = ", ".join(r.order_reference for r in rows[:5]) + (f" and {len(rows) - 5} more" if len(rows) > 5 else "")
    subject = f"{first.seller.title} paid you KES {p.amount:,.0f}"
    text = f"{first.seller.title} paid {party_name(payee, 'Rider')} KES {p.amount:,.0f} into your WaziPOS wallet for order {refs}. Reference: {p.psp_reference or p.reference_number or '-'}"
    channels = dict(email=True, sms=True, push=True, sms_text=f"WaziPOS: {text}"[:300], data={"type": "payout", "payout": str(p.pk)})
    if first.payee_user_id:
        later(lambda: deliver_to_users([first.payee_user], subject, [text, *both], **channels))
    else:
        later(lambda: deliver_to_entity(first.payee_entity, subject, [text, *both], **channels))


def connect_signals():
    """After any save of a business wallet payout (every way it can end), sync its deliveries."""
    from django.db.models.signals import post_save

    def _saved(sender, instance, **kwargs):
        try:
            with transaction.atomic():
                sync(instance)
        except Exception as e:  # noqa: BLE001 - never blocks the payout itself; the page syncs again
            create_log("error", f"Deliveries of wallet payout {instance.pk} not settled: {e}")

    post_save.connect(_saved, sender=EntityWalletPayouts, dispatch_uid="delivery-pay-sync", weak=False)
