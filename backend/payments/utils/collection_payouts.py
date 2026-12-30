# payments/utils/collection_payouts.py
#
# Since 2026-12-30 buyers pay businesses directly (WalletCollections), so nothing new is swept
# here; it still settles what WaziPOS collected before then, released by the super admin's OTP.
# This sweep turns what has been collected into payouts on the ledger
# (payments.OrderPayouts), paid by JamboPay payout (order_payouts.run_payouts) to the payee's
# WaziPOS wallet only: the business's collection wallet or the person's own wallet (user rule,
# 2026-12-15). Payout accounts are the owner's own business, from that wallet.
#
#   source                            payee (account)                       due when
#   shop sale, no delivery            the shop (entity)                      paid; online pickup: collected
#   restaurant order, no delivery     the restaurant (entity)                paid
#   bar tab payment                   the bar / restaurant (entity)          paid
#   hotel stay payment (whole bill)   the hotel (entity)                     paid
#   booked-services bill payment      the barbershop / salon / garage / car wash  the visit is done
#     (barbershop, salon, garage,     (entity), less the attending staff member's    (counter sales:
#      car wash)                      commission -> their own WaziPOS wallet          paid)
#   WiFi package                      the hotspot owner (entity), in full    confirmed (wifi/payments.py)
#   rent                              the landlord / property (entity)       paid
#   matatu / bus / shuttle fare       the vehicle's owner (administrator)    paid
#   boda fare                         the rider (user)                       paid
#     (only fares that reached the WaziPOS collection account: vehicle-wallet,
#      sacco-wallet and rider-wallet fares are already with their owner)
#   sacco subscription                the sacco (entity)                     paid
#   agent network earnings            agents / field assistants (user wallet), once per payout cycle
#                                     super agents (collection wallet)       (network/earnings.py)
# Delivery orders and B2B orders are released by their own flows
# (order_payouts.release_goods / release_vendor). Money taken directly by a seller
# (cash, credit) never reached WaziPOS, so it is never paid out.

from datetime import timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from payments.models import OrderPayouts
from payments.utils.order_payouts import (
    OFFLINE_METHODS, _collect_all, _q, entity_destination, release_vendor, user_destination,
)
from utils.logging import create_log

LOOKBACK_DAYS = 45
BATCH = 500


def _exists(kind, oid):
    return OrderPayouts.objects.filter(order_kind=kind, order_id=str(oid)).exists()


def _pay(kind, oid, reference, seller, *, gross, payee_entity=None, payee_user=None, commission=Decimal("0"),
         payee_kind=OrderPayouts.PayeeKind.VENDOR, note=""):
    """One payout row for one collected source (once)."""
    if seller is None or (payee_entity is None and payee_user is None) or _exists(kind, oid):
        return None
    from core.demo import is_demo_entity

    if is_demo_entity(seller) or is_demo_entity(payee_entity):
        return None  # demo money stays in the WaziPOS collection account
    gross = _q(gross)
    if gross <= 0:
        return None
    commission = _q(min(commission, gross))
    # The payee's wallet, or (collect-all mode) their payout account.
    wallet, account = entity_destination(payee_entity) if payee_entity is not None else user_destination(payee_user)
    ready = bool(wallet or account)
    return OrderPayouts.objects.create(
        payee_kind=payee_kind, order_kind=kind, order_id=str(oid), order_reference=str(reference or oid)[:64],
        seller=seller, payee_entity=payee_entity, payee_user=payee_user, wallet_number=wallet or "",
        entity_account=account if payee_entity is not None else None, user_account=account if payee_entity is None else None,
        gross_amount=gross, commission_amount=commission, amount=_q(gross - commission),
        status=OrderPayouts.Status.DUE if ready else OrderPayouts.Status.NO_ACCOUNT,
        note=(note or "")[:300] if ready else ("Waiting for a payout account" if _collect_all() else "Waiting for the wallet to be opened"),
        due_at=timezone.now(),
    )


def _pct(entity):
    try:
        return Decimal(str(getattr(entity, "commission_percentage", 0) or 0))
    except Exception:
        return Decimal("0")


# ---------------------------------------------------------------- sweeps

def _paid_direct(model, order_field):
    """Orders paid straight into the business's wallet: nothing to pay on, so they never fill a batch."""
    from django.apps import apps

    from payments.utils.entity_wallets import wallet_collected_refs

    return (apps.get_model(model).objects.filter(status="SUCCESS", reference_number__in=wallet_collected_refs())
            .exclude(**{f"{order_field}__isnull": True}).values(order_field))


def _shop_sales(since):
    """Shop (customer) orders without delivery: paid in-store, or picked up online once collected."""
    from retailers.models import CustomerOrders

    qs = (
        CustomerOrders.objects.filter(is_paid="true", shipment__isnull=True)
        .exclude(status="CANCELLED")
        .exclude(pk__in=_paid_direct("retailers.CustomerOrderPayment", "customer_order_id"))
        .filter(Q(paid_at__gte=since) | Q(paid_at__isnull=True, created__gte=since))
        .filter(Q(fulfilment__isnull=True) | Q(fulfilment__stage="COLLECTED"))
        .select_related("entity")
    )
    n = 0
    for order in qs[:BATCH]:
        if release_vendor("customer", order, None, "Sold in the shop" if not hasattr(order, "fulfilment") else "Collected by the customer"):
            n += 1
    return n


def _restaurant_orders(since):
    """Restaurant food orders without delivery (dine-in, take-away, QR menu): paid."""
    from restaurants.models import FoodOrder

    n = 0
    qs = FoodOrder.objects.filter(is_paid="true", shipment__isnull=True, created__gte=since).exclude(
        pk__in=_paid_direct("restaurants.FoodOrderPayment", "food_order_id"))
    for order in qs.select_related("entity")[:BATCH]:
        if release_vendor("food", order, None, "Paid at the restaurant"):
            n += 1
    return n


def _per_payment(model, kind, since, seller_of, *, method_field="payment_method", settled=("is_settled", False), commission=False,
                 payee_kind=OrderPayouts.PayeeKind.VENDOR, user_payee=False, note="", exclude=None):
    """Sources paid payment by payment (tabs, stays, WiFi, rent, fares, sacco subscriptions)."""
    qs = model.objects.filter(status="SUCCESS", created__gte=since)
    if settled:
        qs = qs.filter(**{settled[0]: settled[1]})
    if method_field:
        qs = qs.exclude(**{f"{method_field}__title__in": OFFLINE_METHODS})
    for rule in ([exclude] if isinstance(exclude, dict) else (exclude or [])):
        qs = qs.exclude(**rule)
    # Paid into the business's own collection wallet: already with the business.
    if hasattr(model, "reference_number"):
        from payments.utils.entity_wallets import wallet_collected_refs

        qs = qs.exclude(reference_number__in=wallet_collected_refs())
    n = 0
    for p in qs.order_by("created")[:BATCH]:
        seller, payee = seller_of(p)
        if seller is None or payee is None:
            continue
        row = _pay(
            kind, p.pk, getattr(p, "reference_number", None), seller, gross=Decimal(str(p.amount or 0)),
            payee_entity=None if user_payee else payee, payee_user=payee if user_payee else None,
            commission=_q(Decimal(str(p.amount or 0)) * _pct(seller) / Decimal("100")) if commission else Decimal("0"),
            payee_kind=payee_kind, note=note,
        )
        if row:
            n += 1
    return n


def _salon_payments(since):
    """
    Bills at barbershops, salons, garages and car washes, payment by payment, once the
    visit is over (counter sales at once): who did the work is known only then.
    The attending staff member's commission (commission_pct of the SERVICES share of the
    payment) goes to their user payout account (kind "salon_staff"); the rest to the
    business's payout account (kind "salon_payment").
    """
    from salons.models import SalonPayment
    from payments.utils.entity_wallets import wallet_collected_refs

    qs = (
        SalonPayment.objects.filter(status="SUCCESS", created__gte=since, is_settled=False)
        .exclude(payment_method__title__in=OFFLINE_METHODS)
        .exclude(reference_number__in=wallet_collected_refs())
        .filter(Q(invoice__appointment__isnull=True) | ~Q(invoice__appointment__status__in=("BOOKED", "CONFIRMED", "IN_SERVICE")))
        .select_related("entity", "invoice__appointment__stylist__user")
    )
    n = 0
    for p in qs.order_by("created")[:BATCH]:
        gross = _q(Decimal(str(p.amount or 0)))
        inv = p.invoice
        a = inv.appointment if inv and inv.appointment_id else None
        st = a.stylist if a and a.stylist_id else None
        staff_share = Decimal("0")
        if st is not None and st.user_id and Decimal(str(st.commission_pct or 0)) > 0 and a.status == "COMPLETED":
            lines = [l for l in inv.lines.all() if not l.is_void]
            total = sum((Decimal(str(l.amount or 0)) for l in lines), Decimal("0"))
            services = sum((Decimal(str(l.amount or 0)) for l in lines if l.kind == "SERVICE"), Decimal("0"))
            if total > 0 and services > 0:
                staff_share = _q(gross * services / total * min(Decimal(str(st.commission_pct)), Decimal("100")) / Decimal("100"))
        if staff_share > 0:
            _pay("salon_staff", p.pk, p.reference_number, p.entity, gross=staff_share, payee_user=st.user,
                 payee_kind=OrderPayouts.PayeeKind.EMPLOYEE_COMMISSION,
                 note=f"{st.commission_pct:g}% of services · {a.reference}")
        note = "Booked services bill paid" + (f" (less {staff_share} to {st.name})" if staff_share > 0 else "")
        if gross - staff_share <= 0:
            # All of it was the staff member's: nothing for the business, the payment is done.
            SalonPayment.objects.filter(pk=p.pk).update(is_settled=True)
            n += 1
        elif _pay("salon_payment", p.pk, p.reference_number, p.entity, gross=gross - staff_share, payee_entity=p.entity, note=note):
            n += 1
    return n


def _agent_commissions(since):
    from authentication.models import AgentCommissions

    n = 0
    for c in AgentCommissions.objects.filter(status="PENDING", created__gte=since, amount__gt=0).select_related("agent__user", "entity")[:BATCH]:
        if _pay("agent_commission", c.pk, f"Commission {str(c.pk)[:8]}", c.entity, gross=c.amount, payee_user=c.agent.user,
                payee_kind=OrderPayouts.PayeeKind.AGENT_COMMISSION, note="Commission on a subscription you brought in"):
            n += 1
    return n


def _stocktaker_pay(since):
    from stocktakes.models import StockTakeAssignments

    n = 0
    qs = StockTakeAssignments.objects.filter(
        payout_status="PENDING", days_worked__gt=0, stock_take__is_paid=True,
        stock_take__status__in=["SUBMITTED", "APPLIED"], updated__gte=since,
    ).select_related("onboarder__user", "stock_take__entity")
    for a in qs[:BATCH]:
        if _pay("stocktaker_pay", a.pk, f"Stock take {str(a.stock_take_id)[:8]}", a.stock_take.entity, gross=a.amount_due,
                payee_user=a.onboarder.user, payee_kind=OrderPayouts.PayeeKind.STOCKTAKER, note=f"{a.days_worked} day(s) counting"):
            n += 1
    return n


def _sweep_start():
    """
    Pay-ins before PAYOUT_SWEEP_FROM (YYYY-MM-DD, set it to the go-live date) are never
    swept — they may already have been paid by hand — and never older than LOOKBACK_DAYS.
    """
    from datetime import date, datetime, time

    from decouple import config

    since = timezone.now() - timedelta(days=LOOKBACK_DAYS)
    raw = str(config("PAYOUT_SWEEP_FROM", default="") or "").strip()
    if raw:
        try:
            start = timezone.make_aware(datetime.combine(date.fromisoformat(raw[:10]), time.min))
            since = max(since, start)
        except ValueError:
            create_log("error", f"PAYOUT_SWEEP_FROM={raw!r} is not a date (YYYY-MM-DD)")
    return since


def sweep_collections():
    """Celery (with run_payouts): every collected pay-in becomes a payout to its payee, once."""
    since = _sweep_start()
    done = {}
    steps = [("shop_sales", lambda: _shop_sales(since)), ("restaurant_orders", lambda: _restaurant_orders(since))]

    def add(name, fn):
        steps.append((name, fn))

    try:
        from restaurants.models import BarInventoryOrderPayment, RoomBookingPayment

        add("bar", lambda: _per_payment(BarInventoryOrderPayment, "bar_payment", since,
                                        lambda p: (p.bar_inventory_order.entity, p.bar_inventory_order.entity) if p.bar_inventory_order_id else (None, None),
                                        note="Bar tab paid"))
        add("stay", lambda: _per_payment(RoomBookingPayment, "stay_payment", since,
                                         lambda p: (p.booking.entity, p.booking.entity) if p.booking_id else (None, None), note="Stay paid"))
    except ImportError:
        pass
    try:
        from salons.models import SalonPayment

        add("salon", lambda: _salon_payments(since))
    except ImportError:
        pass
    # WiFi packages are paid out by wifi/payments.py (monitor_wifi_payments): the full
    # amount JamboPay confirms it received, no commission. Not swept here.
    try:
        from properties.models import PropertyUnitPayments

        add("rent", lambda: _per_payment(PropertyUnitPayments, "rent_payment", since, lambda p: (p.entity, p.entity),
                                         settled=None, note="Rent paid"))
    except ImportError:
        pass
    try:
        from transport.models import SaccoSubscriptionPayment, TicketPayment

        def fare_payee(p):
            from transport.utils.collection_accounts import holder_of

            v = p.vehicle
            person = holder_of(v) if v else None
            return (v.entity, person) if person is not None else (None, None)

        # Fares paid into a vehicle's own collection wallet are already there: never paid again. That needs
        # TicketPayment's wallet-link fields (model + migration); until then fare payouts pause safely.
        def _fares():
            from transport.utils import fare_wallet_fields

            if not fare_wallet_fields.ready():
                fare_wallet_fields.warn_not_ready("Collection payouts sweep (fares)")
                return 0
            return _per_payment(TicketPayment, "fare_payment", since, fare_payee, user_payee=True,
                                payee_kind=OrderPayouts.PayeeKind.FARE, note="Fares collected",
                                exclude=[{"collection_account__isnull": False}, {"entity_collection_account__isnull": False},
                                         {"description__startswith": "Rider wallet"}])

        add("fares", _fares)
        add("sacco", lambda: _per_payment(SaccoSubscriptionPayment, "sacco_payment", since,
                                          lambda p: (p.sacco_subscription.entity, p.sacco_subscription.entity) if p.sacco_subscription_id else (None, None),
                                          note="Sacco subscription paid"))
    except ImportError:
        pass
    # Agent commissions and stocktakers' pay are no longer paid one by one: the agent network adds
    # them up per payout cycle (network/earnings.py, kind "network_earnings").

    for name, fn in steps:
        try:
            done[name] = fn()
        except Exception as e:  # one broken source never stops the others
            create_log("error", f"Collection payouts sweep ({name}) failed: {e}")
    return done


# ---------------------------------------------------------------- paid out

def on_paid(row):
    """The payout went through: mark the source settled (legacy jobs then skip it)."""
    now = row.paid_at or timezone.now()
    kind, oid = row.order_kind, row.order_id
    try:
        if kind == "bar_payment":
            from restaurants.models import BarInventoryOrderPayment as M

            M.objects.filter(pk=oid).update(is_settled=True)
        elif kind == "stay_payment":
            from restaurants.models import RoomBookingPayment as M

            M.objects.filter(pk=oid).update(is_settled=True)
        elif kind == "salon_payment":
            from salons.models import SalonPayment as M

            M.objects.filter(pk=oid).update(is_settled=True)
        elif kind == "wifi_payment":
            from wifi.models import WifiSubscriptionPayments as M

            M.objects.filter(pk=oid).update(is_settled="true")
        elif kind == "fare_payment":
            from transport.models import TicketPayment as M

            M.objects.filter(pk=oid).update(is_settled=True)
        elif kind == "sacco_payment":
            from transport.models import SaccoSubscriptionPayment as M

            M.objects.filter(pk=oid).update(is_settled=True)
        elif kind == "agent_commission":
            from authentication.models import AgentCommissions as M

            M.objects.filter(pk=oid, status="PENDING").update(status="PAID", paid_at=now)
        elif kind == "network_earnings":
            from network.earnings import on_paid as network_paid

            network_paid(row)
        elif kind == "stocktaker_pay":
            from stocktakes.models import StockTakeAssignments as M

            M.objects.filter(pk=oid, payout_status="PENDING").update(
                payout_status="PAID", paid_at=now, payout_reference=(row.psp_reference or row.reference_number or "")[:120],
            )
    except Exception as e:
        create_log("error", f"Marking {kind} {oid} settled failed: {e}")


COLLECTION_KINDS = {"token_topup", "bar_payment", "stay_payment", "salon_payment", "salon_staff", "wifi_payment", "rent_payment", "fare_payment", "sacco_payment", "agent_commission", "stocktaker_pay", "network_earnings"}


def paid_manually(kind, ids, reference):
    """An admin paid these outside WaziPOS: their payout rows are paid too, so nobody is paid twice."""
    OrderPayouts.objects.filter(order_kind=kind, order_id__in=[str(i) for i in ids]).exclude(
        status__in=[OrderPayouts.Status.PAID, OrderPayouts.Status.PROCESSING],
    ).update(status=OrderPayouts.Status.PAID, paid_at=timezone.now(), psp_reference=str(reference or "")[:120], note="Paid manually")
