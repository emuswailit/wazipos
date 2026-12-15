# billing/signals.py — meter WaziPOS Tokens from successful order payments.
#
# Wired to the payment models (orders are paid from many code paths: tills,
# mobile money callbacks, reconcilers, credit). When a payment turns SUCCESS
# the SELLING business is charged for that order (billing.services.meter),
# after the transaction commits and never inside the payment flow's errors.
#
#   retailers.CustomerOrderPayment      shop / pharmacy sales    RETAIL_SALE
#   restaurants.FoodOrderPayment        restaurant / hotel food  FOOD_ORDER
#   restaurants.RoomBookingPayment      hotel stays              ROOM_STAY
#   wholesalers.RetailerOrderPayments   wholesaler -> retailer   WHOLESALE_SALE
#   distributors.DistributorPayments    distributor -> wholesaler DISTRIBUTOR_SALE
#   manufacturers.ManufacturerOrderPayments  manufacturer -> distributor MANUFACTURER_SALE
#   transport.TicketPayment             fares / tickets          TRANSPORT_TICKET
#   transport.JourneyBookingPayments    journey bookings         TRANSPORT_BOOKING
#   transport.TransferBookingPayments   transfer bookings        TRANSPORT_BOOKING
#   hospitals.*OrderPayments            lab / radiology / physio / prescription orders  HOSPITAL_SERVICE
#
# Hospital clinical work has no payment of its own: each record is charged a flat
# amount when it is created (WATCHED_CREATED): visits, appointments, consultations,
# admissions and visitor tickets.

import logging

from django.db import transaction
from django.db.models.signals import post_save, pre_save

log = logging.getLogger(__name__)

# label: (meter, order attr on payment, seller attr on order)
WATCHED = {
    "retailers.CustomerOrderPayment": ("RETAIL_SALE", "customer_order", "entity"),
    "restaurants.FoodOrderPayment": ("FOOD_ORDER", "food_order", "entity"),
    "restaurants.RoomBookingPayment": ("ROOM_STAY", "booking", "entity"),
    "salons.SalonPayment": ("SALON_SALE", "invoice", "entity"),
    "wholesalers.RetailerOrderPayments": ("WHOLESALE_SALE", "retailer_order", "wholesaler"),
    "distributors.DistributorPayments": ("DISTRIBUTOR_SALE", "wholesaler_order", "distributor"),
    "manufacturers.ManufacturerOrderPayments": ("MANUFACTURER_SALE", "order", "manufacturer"),
    # order attr None: the payment itself is the sale; the seller is its entity.
    "transport.TicketPayment": ("TRANSPORT_TICKET", None, "entity"),
    "transport.JourneyBookingPayments": ("TRANSPORT_BOOKING", None, "entity"),
    "transport.TransferBookingPayments": ("TRANSPORT_BOOKING", None, "entity"),
    "hospitals.LaboratoryOrderPayments": ("HOSPITAL_SERVICE", "laboratory_order", "entity"),
    "hospitals.RadiologyOrderPayments": ("HOSPITAL_SERVICE", "radiology_order", "entity"),
    "hospitals.PhysiotherapyOrderPayments": ("HOSPITAL_SERVICE", "physiotherapy_order", "entity"),
    "hospitals.PrescriptionOrderPayments": ("HOSPITAL_SERVICE", "prescription_order", "entity"),
}

# Records charged a flat amount when created (no payment of their own): label -> meter.
WATCHED_CREATED = {
    "hospitals.Visit": "HOSPITAL_VISIT",
    "hospitals.Appointments": "HOSPITAL_APPOINTMENT",
    "hospitals.Consultation": "HOSPITAL_CONSULTATION",
    "hospitals.Admission": "HOSPITAL_ADMISSION",
    "hospitals.VisitorTickets": "HOSPITAL_VISITOR",
}


def _remember(sender, instance, **kwargs):
    if instance.pk:
        instance._bill_old_status = sender.objects.filter(pk=instance.pk).values_list("status", flat=True).first()
    else:
        instance._bill_old_status = None


def _paid(sender, instance, created, **kwargs):
    now = str(getattr(instance, "status", "") or "").upper()
    before = str(getattr(instance, "_bill_old_status", "") or "").upper()
    if now != "SUCCESS" or (not created and before == "SUCCESS"):
        return
    label = sender._meta.label
    meter_code, order_attr, seller_attr = WATCHED[label]
    pk = instance.pk

    def run():
        try:
            from billing.services import meter

            p = sender.objects.filter(pk=pk).first()
            order = (getattr(p, order_attr, None) if order_attr else p) if p else None
            if not order:
                return
            seller = getattr(order, seller_attr, None) or getattr(p, "receiving_entity", None) or getattr(p, "entity", None)
            # A hotel's food orders are billed as food; its own entity type decides nothing here.
            # Sales made offline (on the business admin's device) are free: recorded at 0 tokens.
            free = "Sold offline: free" if getattr(order, "sold_offline", False) else None
            meter(seller, meter_code, getattr(p, "amount", 0) or 0, f"{label}:{pk}", order_ref=str(order.pk), free=free)
        except Exception as e:  # never break a payment
            log.exception("token metering failed for %s %s", label, pk)
            try:
                from utils.logging import create_log

                create_log("error", f"Token metering failed for {label} {pk}: {e}")
            except Exception:
                pass

    transaction.on_commit(run)


def _created(sender, instance, created, **kwargs):
    if not created or kwargs.get("raw", False):
        return
    label = sender._meta.label
    meter_code = WATCHED_CREATED[label]
    pk, entity_id = instance.pk, getattr(instance, "entity_id", None)

    def run():
        try:
            from authentication.models import Entities
            from billing.services import meter

            entity = Entities.objects.filter(pk=entity_id).first()
            meter(entity, meter_code, 0, f"{label}:{pk}", order_ref=f"{label}:{pk}")
        except Exception as e:  # never break the clinical record
            log.exception("token metering failed for %s %s", label, pk)
            try:
                from utils.logging import create_log

                create_log("error", f"Token metering failed for {label} {pk}: {e}")
            except Exception:
                pass

    transaction.on_commit(run)


def connect():
    from django.apps import apps

    for label in WATCHED_CREATED:
        try:
            m = apps.get_model(label)
        except LookupError:
            continue
        post_save.connect(_created, sender=m, dispatch_uid=f"bill-created-{label}")

    for label in WATCHED:
        try:
            m = apps.get_model(label)
        except LookupError:
            continue
        pre_save.connect(_remember, sender=m, dispatch_uid=f"bill-status-{label}")
        post_save.connect(_paid, sender=m, dispatch_uid=f"bill-{label}")
