# notifications/daily.py
#
# The evening email to every business's admins (super admins, owner, administrator):
# today's sales by kind, money paid out to them, money waiting, WaziPOS tokens, and —
# for barbershops, salons, garages and car washes — today's visits and tomorrow's book.
# Email only (no SMS): owners with full-time jobs read it after work.
#
# Sales come from the billing ledger (billing.TokenLedger): every paid order / bill /
# ticket on WaziPOS is recorded there with its value (kinds USAGE / TRIAL / COVERED), so
# one query covers shops, restaurants, hotels, salons, wholesale, transport, hospitals…
# Bar tabs and WiFi packages are not billed per sale, so they are counted directly.
# Businesses with nothing to report get no email.
#
# Run: notifications.tasks.daily_summaries (Celery beat, 21:00 Africa/Nairobi —
# `python manage.py schedule_notifications` registers it).

from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.db.models import Count, Sum
from django.utils import timezone

from core.notify import deliver_to_entity, money
from utils.logging import create_log

ZERO = Decimal("0")


def _day_bounds(day):
    start = timezone.make_aware(datetime.combine(day, time.min))
    return start, start + timedelta(days=1)


def _sales(start, end):
    """{entity_id: [(label, count, value), ...]} from the billing ledger + unbilled sources."""
    from billing import pricing
    from billing.models import TokenLedger
    from billing.services import USAGE_KINDS

    out = defaultdict(list)
    rows = (
        TokenLedger.objects.filter(kind__in=USAGE_KINDS, created__gte=start, created__lt=end)
        .values("entity_id", "meter").annotate(n=Count("id"), value=Sum("order_value"))
    )
    for r in rows:
        label = pricing.METERS.get(r["meter"], (r["meter"] or "Sales",))[0]
        out[r["entity_id"]].append((label, r["n"], r["value"] or ZERO))

    for label, model_path in (("Bar tabs", "restaurants.BarInventoryOrderPayment"), ("WiFi packages", "wifi.WifiSubscriptionPayments")):
        try:
            from django.apps import apps

            M = apps.get_model(model_path)
            for r in (M.objects.filter(status__iexact="SUCCESS", created__gte=start, created__lt=end)
                      .values("entity_id").annotate(n=Count("id"), value=Sum("amount"))):
                out[r["entity_id"]].append((label, r["n"], r["value"] or ZERO))
        except Exception:  # noqa: BLE001 - optional apps
            pass
    return out


def _payouts(start, end):
    """{entity_id: {"paid": Decimal, "paid_n": int, "waiting": Decimal}}."""
    from payments.models import OrderPayouts

    out = defaultdict(lambda: {"paid": ZERO, "paid_n": 0, "waiting": ZERO, "no_account": False})
    for r in (OrderPayouts.objects.filter(payee_entity__isnull=False, status=OrderPayouts.Status.PAID, paid_at__gte=start, paid_at__lt=end)
              .values("payee_entity_id").annotate(n=Count("id"), total=Sum("amount"))):
        out[r["payee_entity_id"]]["paid"] = r["total"] or ZERO
        out[r["payee_entity_id"]]["paid_n"] = r["n"]
    for r in (OrderPayouts.objects.filter(payee_entity__isnull=False, status__in=(OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.PROCESSING,
                                                                                   OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT))
              .values("payee_entity_id", "status").annotate(total=Sum("amount"))):
        out[r["payee_entity_id"]]["waiting"] += r["total"] or ZERO
        if r["status"] == OrderPayouts.Status.NO_ACCOUNT:
            out[r["payee_entity_id"]]["no_account"] = True
    return out


def _bookings(day):
    """{entity_id: {"done": n, "no_show": n, "tomorrow": n}} for bookings businesses."""
    try:
        from salons.models import Appointment
    except ImportError:
        return {}
    start, end = _day_bounds(day)
    t_start, t_end = _day_bounds(day + timedelta(days=1))
    out = defaultdict(lambda: {"done": 0, "no_show": 0, "tomorrow": 0})
    for r in Appointment.objects.filter(starts_at__gte=start, starts_at__lt=end).values("entity_id", "status").annotate(n=Count("id")):
        if r["status"] == "COMPLETED":
            out[r["entity_id"]]["done"] += r["n"]
        elif r["status"] == "NO_SHOW":
            out[r["entity_id"]]["no_show"] += r["n"]
    for r in (Appointment.objects.filter(starts_at__gte=t_start, starts_at__lt=t_end, status__in=("BOOKED", "CONFIRMED"))
              .values("entity_id").annotate(n=Count("id"))):
        out[r["entity_id"]]["tomorrow"] = r["n"]
    return out


def summary_lines(entity, day, sales, payouts, bookings, wallet=None):
    lines = [f"Here is {entity.title}'s day on WaziPOS — {day:%A %d %B %Y}."]
    total = sum((v for _, _, v in sales), ZERO)
    count = sum(n for _, n, _ in sales)
    if sales:
        lines.append(f"Sales: {money(total)} from {count} payment{'s' if count != 1 else ''}.")
        for label, n, value in sorted(sales, key=lambda x: -x[2]):
            lines.append(f"  • {label}: {n} · {money(value)}")
    else:
        lines.append("No sales recorded today.")
    if bookings:
        b = bookings
        lines.append(f"Visits: {b['done']} done" + (f", {b['no_show']} no-show" if b["no_show"] else "") + f". Tomorrow: {b['tomorrow']} booked.")
    if payouts:
        if payouts["paid_n"]:
            lines.append(f"Paid into your WaziPOS wallet today: {money(payouts['paid'])} ({payouts['paid_n']} payout{'s' if payouts['paid_n'] != 1 else ''}).")
        if payouts["waiting"] > 0:
            lines.append(f"Still to come to you: {money(payouts['waiting'])}.")
        if payouts["no_account"]:
            lines.append("Some money is waiting because your collection wallet is not open — open it in WaziPOS (Profile → Business wallet).")
    if wallet is not None:
        lines.append(f"WaziPOS tokens left: {wallet.balance:,.2f}.")
    lines.append("Open WaziPOS for the full reports.")
    return lines


def send_daily_summaries(day=None):
    """Email today's summary to every business with something to report. Returns how many."""
    from authentication.models import Entities
    from billing.services import wallet_for

    day = day or timezone.localdate()
    start, end = _day_bounds(day)
    sales = _sales(start, end)
    payouts = _payouts(start, end)
    bookings = _bookings(day)
    ids = set(sales) | {k for k, v in payouts.items() if v["paid_n"] or v["waiting"] > 0} | {k for k, v in bookings.items() if any(v.values())}
    sent = 0
    for entity in Entities.objects.filter(id__in=ids).exclude(is_active=False):
        try:
            try:
                wallet = wallet_for(entity)
            except Exception:  # noqa: BLE001
                wallet = None
            lines = summary_lines(entity, day, sales.get(entity.id, []), payouts.get(entity.id), bookings.get(entity.id), wallet)
            total = sum((v for _, _, v in sales.get(entity.id, [])), ZERO)
            deliver_to_entity(entity, f"{entity.title} · today {money(total)} · {day:%d %b}", lines, email=True, sms=False, push=False)
            sent += 1
        except Exception as e:  # noqa: BLE001 - one business never stops the rest
            create_log("error", f"Daily summary for {entity.pk} failed: {e}")
    return sent
