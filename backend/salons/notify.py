# salons/notify.py
#
# Who hears what about bookings at barbershops, salons, garages and car washes.
# Policy (notifications/signals.py): business admins get an EMAIL (+ push) for every
# booking and payment; SMS only when someone must act. Payments and payouts are
# announced from notifications/signals.py (SalonPayment SUCCESS, OrderPayouts).
#
#   event                      business admins              customer                  assigned staff
#   booked in the app          email + push + SMS (confirm) email (if they have one)  push
#   booked at the shop         email + push                 SMS (when + reference)    push
#   confirmed by the business  -                            SMS + push                -
#   moved by the client        email + push + SMS (confirm) -                         push
#   moved by the business      -                            SMS + push                push
#   cancelled by the client    email + push                 -                         push
#   cancelled by the business  -                            SMS + push                push
#   reminder (REMIND_BEFORE)   -                            SMS + push                push
#
# Customers without an account (walk-ins, phone bookings) get the SMS on the number given.

from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from core.notify import deliver_to_entity, deliver_to_users, later

REMIND_BEFORE = timedelta(hours=2)


def _when(a):
    return f"{timezone.localtime(a.starts_at):%a %d %b, %H:%M}"


def _what(a):
    return ", ".join(x.title for x in a.booked_services.all()) or "your booking"


def _vehicle(a):
    return f" for {a.vehicle_reg}" if getattr(a, "vehicle_reg", None) else ""


def _sms(a, text):
    """SMS the customer: their account's phone, else the number given at booking."""
    from billing.auto_sms import send  # the business's free SMS first, then its tokens

    phone = (a.customer.phone if a.customer_id and getattr(a.customer, "phone", None) else None) or a.customer_phone
    if not phone:
        return
    try:
        send(a.entity, phone, text[:459])
    except Exception:  # never break a booking over a message
        pass


def _customer(a, subject, lines, sms_text=None, email=False):
    if a.customer_id:
        deliver_to_users([a.customer], subject, lines, email=email, sms=False, push=True,
                         data={"type": "SALON_APPOINTMENT", "appointment": str(a.id)})
    if sms_text:
        _sms(a, sms_text)


def _staff(a, subject, body):
    st = a.stylist
    if st is not None and st.user_id:
        deliver_to_users([st.user], subject, [body], email=False, push=True,
                         data={"type": "SALON_APPOINTMENT", "appointment": str(a.id)})


def _admins(a, subject, lines, sms=False):
    deliver_to_entity(a.entity, subject, lines, email=True, push=True, sms=sms,
                      sms_text=f"WaziPOS: {subject}. {lines[0]} Open WaziPOS → Bookings.",
                      data={"type": "SALON_APPOINTMENT", "appointment": str(a.id)})


def event(kind, appointment, *, by_staff, before=None):
    """Queue the messages for one booking event (sent after the transaction commits)."""
    pk = appointment.pk
    before_txt = f"{timezone.localtime(before):%a %d %b, %H:%M}" if before else None

    def build():
        from salons.models import Appointment

        a = Appointment.objects.select_related("entity", "customer", "stylist", "stylist__user").prefetch_related("booked_services").filter(pk=pk).first()
        if not a:
            return
        biz, ref, when, what = a.entity.title, a.reference, _when(a), _what(a)
        who = a.stylist.name if a.stylist_id else None
        if kind == "booked":
            _staff(a, "New booking", f"{a.customer_name}{_vehicle(a)} · {what} · {when}")
            if by_staff:
                _admins(a, f"Booked: {a.customer_name} · {when}", [f"{a.customer_name}{_vehicle(a)} is booked for {what} on {when} (ref {ref})."])
                _customer(a, biz, [f"You're booked at {biz} on {when} (ref {ref})."],
                          sms_text=f"{biz}: you're booked for {what}{_vehicle(a)} on {when}{f' with {who}' if who else ''}. Ref {ref}.")
            else:
                _admins(a, f"New booking to confirm: {a.customer_name} · {when}",
                        [f"{a.customer_name}{_vehicle(a)} booked {what} on {when} in the app (ref {ref}).",
                         "Confirm it in WaziPOS → Bookings so the client knows."], sms=True)
                _customer(a, f"Booking {ref} at {biz}", [f"You booked {what} at {biz} on {when}. {biz} will confirm it shortly."], email=True)
        elif kind == "confirmed":
            _customer(a, biz, [f"Your booking {ref} is confirmed for {when}."],
                      sms_text=f"{biz}: your booking {ref} for {when} is confirmed.{f' {who} will attend to you.' if who else ''}")
        elif kind == "moved":
            _staff(a, "Booking moved", f"{a.customer_name}: {before_txt or ''} → {when}")
            if by_staff:
                _customer(a, biz, [f"Your booking {ref} was moved to {when}."], sms_text=f"{biz}: your booking {ref} was moved to {when}. Call them if that doesn't suit you.")
            else:
                _admins(a, f"Booking moved: {a.customer_name} → {when}",
                        [f"{a.customer_name} moved booking {ref} from {before_txt or '?'} to {when}.", "Confirm the new time in WaziPOS → Bookings."], sms=True)
        elif kind == "cancelled":
            _staff(a, "Booking cancelled", f"{a.customer_name} · {when}")
            if by_staff:
                _customer(a, biz, [f"Your booking {ref} on {when} was cancelled by {biz}."], sms_text=f"{biz}: your booking {ref} on {when} was cancelled. Book another time in WaziPOS or call them.")
            else:
                _admins(a, f"Booking cancelled: {a.customer_name} · {when}", [f"{a.customer_name} cancelled booking {ref} ({what}) on {when}."])
        elif kind == "reminder":
            _staff(a, "Coming up", f"{a.customer_name}{_vehicle(a)} · {what} · {when}")
            _customer(a, biz, [f"Reminder: {what} at {biz} on {when}."],
                      sms_text=f"Reminder: {what}{_vehicle(a)} at {biz} on {when}. Ref {ref}. Can't make it? Move it in WaziPOS or call them.")

    try:
        transaction.on_commit(lambda: later(build))
    except Exception:
        pass


def send_reminders():
    """Every few minutes: SMS clients whose live booking starts within REMIND_BEFORE (once)."""
    from salons.models import Appointment

    now = timezone.now()
    due = Appointment.objects.filter(status__in=("BOOKED", "CONFIRMED"), reminded_at__isnull=True,
                                     starts_at__gt=now, starts_at__lte=now + REMIND_BEFORE,
                                     created__lte=now - timedelta(minutes=30))
    n = 0
    for a in due[:300]:
        if Appointment.objects.filter(pk=a.pk, reminded_at__isnull=True).update(reminded_at=now):
            event("reminder", a, by_staff=True)
            n += 1
    return n
