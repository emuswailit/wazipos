# haulage/views.py: POST {action, ...}
#
#   owner  GetMyHaulage | SaveVehicle (multipart) | SetVehicleActive | SavePlace | Submit | UseMyBusiness
#          Matatus: AddCrew | RemoveCrew | LeaveCrew | AskToJoin | CancelJoin | FindSaccos (answers with saccos)
#          Each answers with the owner's whole state (haulage/services/owners.state).
#   customer  hiring a pickup or lorry: requests, quotes, following the job, paying
#   work      an approved owner: check in and out, requests near them, quotes, their jobs
#   vendor    a business's admins: approved owners near it, and inviting them to its delivery team
#   admin  Owners | DecideOwner | Vehicles | DecideVehicle, and the running of it all (WaziPOS platform admins only)

from django.http import JsonResponse
from rest_framework import permissions
from rest_framework.decorators import api_view, parser_classes, permission_classes, throttle_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.throttling import UserRateThrottle

from core.access import is_platform_admin
from core.responses import custom_success_message
# REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
# from haulage.services import owners, review
# REPLACED 2026-12-31 (hiring pickups and lorries): earlier code, kept for reference
# from haulage.services import matatus, owners, review, saccos
from haulage.services import desk, duty, matatus, orders, owners, payments, present, quotes, requests, review, saccos, trip, vendors
from haulage.services.common import HaulError
from rides.services import maps
from rides.services.common import RideError


class HaulageThrottle(UserRateThrottle):
    scope = "haulage"
    rate = "120/min"


def _no(message, errors=None, code=""):
    return JsonResponse({"response_code": 1, "response_message": message, "errors": errors or [message], "code": code})


OWNER = {
    "GetMyHaulage": ("Your vehicles", lambda r: None),
    "SaveVehicle": ("Vehicle saved", lambda r: owners.save_vehicle(r.user, r.data, r.FILES)),
    "SetVehicleActive": ("Saved", lambda r: owners.take_off_road(r.user, r.data)),
    "SavePlace": ("Saved", lambda r: owners.save_place(r.user, r.data)),
    "Submit": ("Sent to WaziPOS", lambda r: owners.submit(r.user)),
    # matatus (services/matatus.py, services/saccos.py)
    "AddCrew": ("Added to the crew", lambda r: matatus.add_crew(r.user, r.data)),
    "RemoveCrew": ("Removed", lambda r: matatus.remove_crew(r.user, r.data)),
    "LeaveCrew": ("You left the crew", lambda r: matatus.leave_crew(r.user, r.data)),
    "AskToJoin": ("Sent to the sacco", lambda r: saccos.ask(r.user, r.data)),
    "CancelJoin": ("Request cancelled", lambda r: saccos.cancel(r.user, r.data)),
    "UseMyBusiness": ("Your vehicles moved to your business", lambda r: owners.use_business(r.user)),
}
ADMIN = {
    "Owners": ("Owners", lambda r: review.owners_list(r.data, r)),
    "DecideOwner": ("Saved", lambda r: review.decide_owner(r.user, r.data)),
    "Vehicles": ("Vehicles", lambda r: review.vehicles_list(r.data, r)),
    "DecideVehicle": ("Saved", lambda r: review.decide_vehicle(r.user, r.data)),
    "Overview": ("Overview", lambda r: desk.overview()),
    "Settings": ("Settings", lambda r: desk.settings_out()),
    "SaveSettings": ("Saved", lambda r: desk.save_settings(r.user, r.data)),
    "Jobs": ("Jobs", lambda r: desk.jobs(r.data)),
    "Job": ("Job", lambda r: desk.job(r.data, r)),
    "CloseJob": ("Closed", lambda r: desk.close_job(r.user, r.data) or desk.job(r.data, r)),
    "ClearPayment": ("Saved", lambda r: desk.clear_payment(r.user, r.data) or desk.job(r.data, r)),
    "ReturnTokens": ("Tokens given back", lambda r: desk.return_tokens(r.user, r.data) or desk.job(r.data, r)),
    "Problems": ("Problems", lambda r: desk.problems(r.data)),
    "Resolve": ("Saved", lambda r: desk.resolve(r.user, r.data)),
    "BlockOwner": ("Saved", lambda r: desk.block(r.user, r.data)),
}


def _customer(change):
    """Do it, then answer with the request as the customer sees it now."""
    return lambda r: present.for_customer(present.fresh(change(r).pk), r)


CUSTOMER = {
    "Home": lambda r: present.customer_home(r.user),
    "Guide": lambda r: requests.guide(r.user, r.data),
    "OrderLoad": lambda r: orders.load(r.user, r.data),  # a business: filled in from its order
    "PlaceSearch": lambda r: maps.search_places(r.user, r.data),
    "PlacePoint": lambda r: maps.place_point(r.user, r.data),
    "PostRequest": _customer(lambda r: requests.post(r.user, r.data)),
    "AddPhoto": _customer(lambda r: requests.add_photo(r.user, r.data, r.FILES)),
    "Get": _customer(lambda r: _own(r)),
    "Answer": _customer(lambda r: requests.answer(r.user, r.data)),
    "Pick": _customer(lambda r: requests.pick(r.user, r.data)),
    "Cancel": _customer(lambda r: requests.close(r.user, r.data)),
    "AnswerPrice": _customer(lambda r: requests.answer_price(r.user, r.data)),
    "PayWallet": _customer(lambda r: payments.pay_wallet(r.user, r.data)),
    "ConfirmWallet": _customer(lambda r: payments.confirm_wallet(r.user, r.data)),
    "ResendOtp": _customer(lambda r: payments.resend_otp(r.user, r.data)),
    "PayMobile": _customer(lambda r: payments.pay_mobile(r.user, r.data)),
    "PayCash": _customer(lambda r: payments.pay_cash(r.user, r.data)),
    "Rate": _customer(lambda r: trip.rate(r.user, r.data)),
    "Report": _customer(lambda r: trip.report(r.user, r.data)),
}


def _own(r):
    row, side = trip.side(r.user, r.data.get("request"))
    if side != "CUSTOMER":
        raise HaulError("That request was not found", code="GONE")
    return row


def _home(change=lambda r: None):
    def run(r):
        change(r)
        owner = owners.owner_of(r.user)
        if owner is None or owner.status != "APPROVED":
            raise HaulError("WaziPOS has to approve you and your vehicle first", code="NOT_APPROVED")
        return present.owner_work(present.refreshed(owner), r)

    return run


def _look(r):
    owner = owners.owner_of(r.user)
    if owner is None:
        raise HaulError("That request was not found", code="GONE")
    try:
        row, side = trip.side(r.user, r.data.get("request"))
        if side == "OWNER":
            return present.for_owner(present.fresh(row.pk), owner, http=r)
    except HaulError:
        pass
    return present.for_owner(present.fresh(quotes.seen_by(owner, r.data.get("request")).pk), owner, http=r)


def _job(change):
    """Do it, then answer with the job as the owner sees it now."""
    return lambda r: change(r.user, r.data) and _look(r)


WORK = {
    "Home": _home(),
    "CheckIn": _home(lambda r: duty.check_in(r.user, r.data)),
    "CheckOut": _home(lambda r: duty.check_out(r.user)),
    "Position": lambda r: duty.position(r.user, r.data),
    "Get": _look,
    "Ask": _job(quotes.ask),
    "SendQuote": _job(quotes.send),
    "WithdrawQuote": _home(lambda r: quotes.withdraw(r.user, r.data)),
    "SetOff": _job(trip.set_off),
    "Arrived": _job(trip.arrived),
    "Loaded": _job(trip.loaded),
    "Delivered": _job(trip.delivered),
    "AskPrice": _job(trip.ask_price),
    "CancelJob": _home(lambda r: trip.leave(r.user, r.data)),
    "CashReceived": _job(payments.cash_received),
    "Rate": _job(trip.rate),
    "Report": _job(trip.report),
}

VENDOR = {
    "Owners": lambda r: vendors.find(r.user, r.data, r),
    "Invite": lambda r: vendors.invite(r.user, r.data),
}


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser])
@throttle_classes([HaulageThrottle])
def vendorAPIView(request):
    return _door(VENDOR, request)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser, MultiPartParser, FormParser])
@throttle_classes([HaulageThrottle])
def ownerAPIView(request):
    if request.data.get("action") == "FindSaccos":  # {q}: saccos that take matatus
        return custom_success_message(0, "Saccos", saccos.find(request.data), "saccos")
    message, run = OWNER.get(str(request.data.get("action") or ""), (None, None))
    if run is None:
        return _no("Supplied action is unknown")
    try:
        run(request)
    except HaulError as e:
        return _no(e.message, e.errors, e.code)
    return custom_success_message(0, message, owners.state(request.user, request), "haulage")


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser])
def adminAPIView(request):
    if not is_platform_admin(request.user):
        return JsonResponse({"response_code": 1, "response_message": "Not allowed", "errors": ["Only WaziPOS admins can do this"]}, status=403)
    message, run = ADMIN.get(str(request.data.get("action") or ""), (None, None))
    if run is None:
        return _no("Supplied action is unknown")
    try:
        return custom_success_message(0, message, run(request), "data")
    except HaulError as e:
        return _no(e.message, e.errors, e.code)


def _door(actions, request):
    run = actions.get(str(request.data.get("action") or ""))
    if run is None:
        return _no("Supplied action is unknown")
    try:
        return custom_success_message(0, "Done", run(request), "data")
    except (HaulError, RideError) as e:
        return _no(e.message, getattr(e, "errors", None), e.code)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser, MultiPartParser, FormParser])
@throttle_classes([HaulageThrottle])
def customerAPIView(request):
    return _door(CUSTOMER, request)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([JSONParser])
@throttle_classes([HaulageThrottle])
def workAPIView(request):
    return _door(WORK, request)
