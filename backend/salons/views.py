# salons/views.py
#
# POST /api/v1/salons/   {action, ...}   (signed in; logic in salons/services.py)
# Clients: FindSalons · SalonPage · FreeSlots · BookAppointment · RescheduleAppointment
#   · CancelAppointment · MyAppointments · PayInvoice · RefreshSalonPayment
# Barbershop / Salon staff, in addition: SalonSummary · SalonSetup · SaveSalonSettings
#   · SaveSalonService · SaveStylist · Appointments · UpdateAppointment · Products
#   · SaveProduct · ReceiveProduct · CountProduct · UseProduct · WasteProduct
#   · Invoices · NewSale · AddInvoiceLine · VoidInvoiceLine · RecordSalonPayment

from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.throttling import UserRateThrottle

from core.responses import custom_errors_response, custom_success_message
from salons import services as sv


class SalonThrottle(UserRateThrottle):
    rate = "240/min"


def ok(msg, data, key):
    return custom_success_message(0, msg, data, key)


def fail(msg, errors):
    return custom_errors_response(1, msg, errors)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@throttle_classes([SalonThrottle])
def salonsAPIView(request):
    action = request.data.get("action")
    user, data = request.user, request.data

    # ---- clients (and staff)
    if action == "FindSalons":
        return ok("Salons", sv.find_salons(data, user), "salons")
    if action == "SalonPage":
        errors, page = sv.salon_page(data, user)
        return fail("Not found", errors) if errors else ok("Salon", page, "salon")
    if action == "FreeSlots":
        errors, out = sv.slots_for(data, user)
        return fail("No slots", errors) if errors else ok("Free slots", out, "slots")
    if action == "BookAppointment":
        errors, a = sv.book(data, user)
        return fail("Not booked", errors) if errors else ok("Booked", sv.appointment_out(a, staff=sv.is_salon_staff(user)), "appointment")
    if action == "RescheduleAppointment":
        errors, a = sv.reschedule(data, user)
        return fail("Not moved", errors) if errors else ok("Visit moved", sv.appointment_out(a, staff=sv.is_salon_staff(user)), "appointment")
    if action == "CancelAppointment":
        errors, a = sv.cancel(data, user)
        return fail("Not cancelled", errors) if errors else ok("Visit cancelled", sv.appointment_out(a, staff=sv.is_salon_staff(user)), "appointment")
    if action == "MyAppointments":
        return ok("Your visits", [sv.appointment_out(a) for a in sv.my_appointments(user)], "appointments")
    if action == "PayInvoice":
        errors, p = sv.pay_mobile_money(data, user)
        if errors:
            return fail("Payment not started", errors)
        return ok("Check the phone to enter the PIN", {"reference": p.reference_number, "status": p.status}, "payment")
    if action == "RefreshSalonPayment":
        errors, p = sv.refresh_payment(data, user)
        if errors:
            return fail("Payment not found", errors)
        inv = p.invoice
        inv.refresh_from_db()
        return ok("Payment", {"reference": p.reference_number, "status": p.status, "description": p.description, "invoice": sv.invoice_out(inv)}, "payment")

    # ---- barbershop / salon staff
    if not sv.is_salon_staff(user):
        return fail("Not a salon", ["Switch to your barbershop or salon to manage it"])
    if action == "SalonSummary":
        return ok("Today", sv.summary(user), "summary")
    if action == "SalonSetup":
        return ok("Set-up", sv.setup(user), "setup")
    if action == "SaveSalonSettings":
        errors, s = sv.save_settings(data, user)
        return fail("Not saved", errors) if errors else ok("Hours saved", sv.settings_out(s), "settings")
    if action == "SaveSalonService":
        errors, x = sv.save_service(data, user)
        return fail("Service not saved", errors) if errors else ok("Service saved", sv.service_out(x), "service")
    if action == "SaveStylist":
        errors, x = sv.save_stylist(data, user)
        return fail("Not saved", errors) if errors else ok("Saved", sv.stylist_out(x, True), "stylist")
    if action == "Appointments":
        return ok("Appointments", [sv.appointment_out(a, staff=True) for a in sv.appointments(data, user)], "appointments")
    if action == "UpdateAppointment":
        errors, a = sv.update_status(data, user)
        return fail("Not updated", errors) if errors else ok("Updated", sv.appointment_out(a, staff=True), "appointment")
    if action == "Products":
        return ok("Products", [sv.product_out(p) for p in sv.list_products(user)], "products")
    product_writes = {
        "SaveProduct": sv.save_product, "ReceiveProduct": sv.receive_product, "CountProduct": sv.count_product,
        "UseProduct": sv.use_product, "WasteProduct": lambda d, u: sv.use_product(d, u, kind="WASTE"),
    }
    if action in product_writes:
        errors, p = product_writes[action](data, user)
        return fail("Not saved", errors) if errors else ok("Saved", sv.product_out(p), "product")
    if action == "Invoices":
        return ok("Bills", [sv.invoice_out(i) for i in sv.invoices(data, user)], "invoices")
    invoice_writes = {"NewSale": sv.new_sale, "AddInvoiceLine": sv.add_line, "VoidInvoiceLine": sv.void_line, "RecordSalonPayment": sv.record_payment}
    if action in invoice_writes:
        errors, inv = invoice_writes[action](data, user)
        return fail("Bill not updated", errors) if errors else ok("Bill updated", sv.invoice_out(inv), "invoice")
    return fail("Unknown action", [f"Action {action} is unknown"])
