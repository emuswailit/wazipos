# rides/views.py: four doors, each an action-based POST like the rest of WaziPOS.
#
#   passenger  hailing (any signed-in user, once hailing is switched on)
#   rider      a boda rider's own desk
#   admin      WaziPOS platform admins only
#   shared     the public "share my trip" link (no sign-in, one trip, by its secret token)

from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes, throttle_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.throttling import AnonRateThrottle

from core.access import is_platform_admin
from core.responses import custom_success_message
from django.http import JsonResponse
from rides.models import Ride, RideSettings
from rides.services import admin_data, desk, fares, maps, matching, payments, present, reports, riders, trip
from rides.services.access import can_hail
from rides.services.common import RideError, name_of


def _answer(actions, request):
    action = str(request.data.get("action") or "")
    run = actions.get(action)
    if run is None:
        return JsonResponse({"response_code": 1, "response_message": "Supplied action is unknown", "errors": ["Supplied action is unknown"], "code": ""})
    try:
        return custom_success_message(0, "OK", run(request.user, request.data), "data")
    except RideError as e:
        return JsonResponse({"response_code": 1, "response_message": e.message, "errors": [e.message], "code": e.code})


# ---------------------------------------------------------------- passenger

def _mine(ride):
    return present.for_passenger(ride) if ride else None


def _config(user, _data):
    from core.demo import viewer_is_demo
    from transport.utils.app_fares import _wallet

    s = RideSettings.load()
    return {
        "open": can_hail(user), "testing": can_hail(user) and not s.enabled, "search": bool(maps.server_key()), "demo": viewer_is_demo(user),
        "has_wallet": bool(_wallet(user)), "phone": user.phone, "emergency_number": s.emergency_number, "rates": fares.rates_of(s),
        "ride": _mine(trip.open_ride(user)), "is_rider": riders.can_be_rider(user), "name": name_of(user),
    }


def _my_ride(user, data):
    """GetRide {ride}: also moves a search or a pending payment on, so neither waits for Celery."""
    ride, role = reports.my_ride(user, data.get("ride"))
    if ride.status == Ride.Status.SEARCHING:
        matching.advance(ride.pk)
    elif ride.status == Ride.Status.ENDED:
        p = ride.payments.exclude(method="CASH").select_related("wallet_transaction").first()
        if p:
            payments.released_elsewhere(p)
            payments.refresh(p)
    ride = Ride.objects.select_related("rider__user", "passenger", "sacco").get(pk=ride.pk)
    return present.for_passenger(ride) if role == "PASSENGER" else present.for_rider(ride)


def _history(user, data):
    rows, page = admin_data._page(Ride.objects.filter(passenger=user).select_related("rider__user").prefetch_related("ratings"), data)
    return {"rides": [present.receipt_row(r, "PASSENGER") for r in rows], **page}


def _again(ride):
    return _mine(Ride.objects.select_related("rider__user", "passenger", "sacco").get(pk=ride.pk))


PASSENGER = {
    "Config": _config,
    "Nearby": riders.nearby,
    "PlaceSearch": maps.search_places,
    "PlacePoint": maps.place_point,
    "Quote": fares.quote,
    "RequestRide": lambda u, d: _again(trip.request(u, d)),
    "GetRide": _my_ride,
    "CancelRide": lambda u, d: _again(trip.passenger_cancel(u, d)),
    "MyPosition": trip.passenger_position,
    "QuoteChange": trip.quote_change,
    "ChangeDestination": lambda u, d: _again(trip.change_destination(u, d)),
    "ShareTrip": lambda u, d: {"token": trip.share(u, d)},
    "PayWallet": lambda u, d: present.payment_out(payments.pay_wallet(u, d)),
    "ConfirmWallet": lambda u, d: _again(payments.confirm_wallet(u, d).ride),
    "ResendOtp": lambda u, d: present.payment_out(payments.resend_otp(u, d)),
    "PayMobile": lambda u, d: _again(payments.pay_mobile(u, d).ride),
    "PayCash": lambda u, d: _again(payments.choose_cash(u, d)),
    "RateRide": lambda u, d: {"rated": bool(reports.rate(u, d))},
    "ReportProblem": lambda u, d: {"report": str(reports.report(u, d).id)},
    "Emergency": lambda u, d: {"report": str(reports.emergency(u, d).id), "number": reports.emergency_number()},
    "MyRides": _history,
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def passengerAPIView(request):
    return _answer(PASSENGER, request)


# ---------------------------------------------------------------- rider

def _rider_history(user, data):
    rows, page = admin_data._page(Ride.objects.filter(rider__user=user).select_related("passenger").prefetch_related("ratings"), data)
    return {"rides": [present.receipt_row(r, "RIDER") for r in rows], **page}


def _then_home(fn):
    def run(user, data):
        fn(user, data)
        return desk.home(user)
    return run


RIDER = {
    "Home": lambda u, d: desk.home(u),
    "GoOnline": _then_home(riders.go_online),
    "GoOffline": _then_home(lambda u, d: riders.go_offline(u)),
    "Position": riders.save_position,
    "AnswerOffer": _then_home(matching.answer),
    "Arrived": _then_home(trip.rider_arrived),
    "StartRide": _then_home(trip.start),
    "EndRide": _then_home(trip.end),
    "CancelRide": _then_home(trip.rider_cancel),
    "CashReceived": _then_home(payments.cash_received),
    "GetRide": _my_ride,
    "RateRide": lambda u, d: {"rated": bool(reports.rate(u, d))},
    "ReportProblem": lambda u, d: {"report": str(reports.report(u, d).id)},
    "Emergency": lambda u, d: {"report": str(reports.emergency(u, d).id), "number": reports.emergency_number()},
    "Earnings": desk.earnings,
    "MyRides": _rider_history,
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def riderAPIView(request):
    return _answer(RIDER, request)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def papersAPIView(request):
    """Licence, insurance and photo (multipart)."""
    def save(user, data):
        riders.save_papers(user, data, request.FILES)
        return desk.home(user)

    return _answer({"SavePapers": save}, request)


# ---------------------------------------------------------------- admin

ADMIN = {
    "Live": admin_data.live,
    "Overview": admin_data.overview,
    "Trips": admin_data.trips,
    "Trip": admin_data.trip,
    "TripRoute": admin_data.route,
    "CloseRide": lambda u, d: admin_data.trip(u, {"ride": trip.admin_close(u, d).pk}),
    "ClearPayment": lambda u, d: admin_data.trip(u, {"ride": payments.clear(u, d).pk}),
    "Riders": admin_data.riders,
    "Rider": admin_data.rider,
    "SetRiderStatus": admin_data.set_rider,
    "CheckPassport": admin_data.check_passport,
    "ConfirmPassport": admin_data.confirm_passport,
    "Reports": admin_data.reports,
    "HandleReport": lambda u, d: admin_data._report_row(reports.handle(u, d)),
    "Settings": admin_data.settings_out,
    "SaveSettings": admin_data.save_settings,
    "SaveArea": admin_data.save_area,
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def adminAPIView(request):
    if not is_platform_admin(request.user):
        return JsonResponse({"response_code": 1, "response_message": "WaziPOS admins only", "errors": ["WaziPOS admins only"], "code": "FORBIDDEN"}, status=403)
    return _answer(ADMIN, request)


# ---------------------------------------------------------------- the shared link

class SharedTripThrottle(AnonRateThrottle):
    rate = "60/min"
    scope = "shared_trip"


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
@throttle_classes([SharedTripThrottle])
def sharedAPIView(request):
    return _answer({"Trip": lambda _u, d: trip.shared(d.get("token"))}, request)
