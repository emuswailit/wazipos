# ussd/views.py
#
# USSD entry point: GET or POST /api/v1/ussd/
#   sessionid | sessionId, msisdn | phoneNumber, inputs | text  ("1*2*3", "" on the first dial)
#
# Safety:
#   - Only the USSD gateway may call it once configured (.env): USSD_ALLOWED_IPS
#     (comma-separated) and/or USSD_SHARED_SECRET (header X-USSD-Secret or ?key=).
#     Until either is set every caller is accepted and a warning is logged.
#   - At most USSD_MAX_REQUESTS_PER_MINUTE requests per phone number (default 30).
#   - Inputs carry wallet PINs: they are never stored or logged. A Dials row keeps
#     only the session, the number and the menu path (first two choices).
#   - Any error ends the session with a short message instead of a server error.
# Navigation: "0" goes back one step and "98" goes to the main menu, at any depth.

import logging

from decouple import config
from django.core.cache import cache
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt

from . import models
from .ussd_utils import boda_fare_utils, bus_tickets_ussd_utils, matatu_fare_utils, parking_ussd_utils, rent_ussd_utils, ussd_utils, wallet_utils

logger = logging.getLogger("ussd")

BACK, HOME = "0", "98"
FAILED = "END Sorry, something went wrong. Please try again."


# ---------------------------------------------------------------- request checks

def _client_ip(request):
    if config("USSD_TRUST_FORWARDED", default=False, cast=bool):
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "")


def _gateway_allowed(request, params):
    allowed_ips = [ip.strip() for ip in str(config("USSD_ALLOWED_IPS", default="")).split(",") if ip.strip()]
    secret = str(config("USSD_SHARED_SECRET", default="")).strip()
    if not allowed_ips and not secret:
        logger.warning("USSD endpoint is open to any caller: set USSD_ALLOWED_IPS and/or USSD_SHARED_SECRET")
        return True
    if allowed_ips and _client_ip(request) not in allowed_ips:
        return False
    if secret and (request.headers.get("X-USSD-Secret") or params.get("key")) != secret:
        return False
    return True


def _rate_limited(msisdn):
    limit = config("USSD_MAX_REQUESTS_PER_MINUTE", default=30, cast=int)
    key = f"ussd:rate:{msisdn}"
    try:
        cache.add(key, 0, 60)
        return cache.incr(key) > limit
    except Exception:  # noqa: BLE001 - cache down: don't block the service
        return False


def _navigate(inputs):
    """Apply back (0) and home (98) to the raw input path."""
    path = []
    for token in str(inputs or "").split("*"):
        token = token.strip()
        if token == "":
            continue
        if token == HOME:
            path = []
        elif token == BACK:
            if path:
                path.pop()
        else:
            path.append(token)
    return path


def _record(sessionid, msisdn, path):
    """One row per session: the menu path only (never the inputs: they carry PINs)."""
    try:
        menu = "*".join(path[:2])
        models.Dials.objects.update_or_create(
            session=str(sessionid or "")[:100] or "unknown",
            msisdn=msisdn,
            defaults={"level": menu[:48], "last_input": f"step {len(path)}"},
        )
    except Exception:  # noqa: BLE001 - logging never breaks a session
        logger.exception("USSD dial not recorded")


# ---------------------------------------------------------------- routing

def _by_length(s, msisdn, steps):
    fn = steps.get(len(s))
    return fn(s, msisdn) if fn else None


def _route_wallet(s, msisdn):
    """6: my wallet."""
    n = len(s)
    if n == 1:
        return ussd_utils.retrieve_wallet_details(msisdn)
    sub = s[1]
    if sub == "1" or (sub == "4" and n == 2):
        return wallet_utils.wallet_payout_1(s, msisdn)
    if sub == "2":  # PIN
        if n == 2:
            return wallet_utils.wallet_manage_pin_1(s, msisdn)
        opt = s[2]
        if opt == "1" and n == 3:
            return wallet_utils.check_password_status_1(s, msisdn)
        if opt == "2":
            return {3: wallet_utils.set_password_1, 4: wallet_utils.set_password_2, 5: wallet_utils.set_password_3}.get(n, lambda *_: None)(s, msisdn)
        if opt == "3":
            return {3: wallet_utils.change_password_1, 4: wallet_utils.change_password_2, 5: wallet_utils.change_password_3, 6: wallet_utils.change_password_4}.get(n, lambda *_: None)(s, msisdn)
        return None
    if sub == "3":  # subscriptions
        if n == 2:
            return wallet_utils.wallet_subscriptions_1(s, msisdn)
        opt = s[2]
        if opt == "1":  # all subscriptions
            if n == 3:
                return wallet_utils.all_subscriptions(s, msisdn)
            if n == 4:
                return wallet_utils.all_subscriptions_subscription_options(s, msisdn)
            if s[4] == "1":
                return wallet_utils.all_subscriptions_join_pin(s, msisdn) if n == 5 else wallet_utils.all_subscriptions_join(s, msisdn)
            return None
        if opt == "2":  # my subscriptions
            if n == 3:
                return wallet_utils.my_subscriptions(s, msisdn)
            if n == 4:
                return wallet_utils.my_subscriptions_2(s, msisdn)
            action = s[4]
            table = {
                "1": {5: wallet_utils.my_subscriptions_installments_status},
                "2": {5: wallet_utils.my_subscriptions_pay_pending_installments_1, 6: wallet_utils.my_subscriptions_pay_pending_installments_2},
                "3": {5: wallet_utils.my_subscriptions_pay_all_installments_1, 6: wallet_utils.my_subscriptions_pay_all_installments_2},
                "4": {5: wallet_utils.my_subscription_pay_out_1, 6: wallet_utils.my_subscription_pay_out_2, 7: wallet_utils.my_subscription_pay_out_paybill},
                "5": {5: wallet_utils.my_subscription_opt_out_1, 6: wallet_utils.my_subscription_opt_out_2},
            }
            fn = table.get(action, {}).get(n)
            return fn(s, msisdn) if fn else None
        return None
    if sub == "5" and n == 2:
        return wallet_utils.wallet_opt_out_1(s, msisdn)
    return None


def _route_vehicles(s, msisdn):
    """7: my vehicles (owners / administrators)."""
    n = len(s)
    if n == 1:
        return ussd_utils.retrieve_user_vehicles_list(msisdn)
    if n == 2:
        return ussd_utils.handle_vehicle_options(s, msisdn)
    sub = s[2]
    if sub == "6":  # payouts from the collection wallet
        return ussd_utils.handle_vehicle_collection_payouts_1(s, msisdn)
    if n == 3:
        return {
            "1": ussd_utils.handle_get_today_collection,
            "2": ussd_utils.handle_get_collector_wallet_balance,
            "3": ussd_utils.handle_vehicle_trips,
            "4": ussd_utils.handle_list_vehicle_subscriptions,
            "5": ussd_utils.handle_show_vehicle_crew_options,
            "7": ussd_utils.handle_manage_password,
        }.get(sub, ussd_utils.handle_vehicle_options)(s, msisdn)
    choice = s[3]
    if sub == "3":  # trips
        if n == 4:
            fn = {"1": ussd_utils.handle_select_trip_route, "2": ussd_utils.handle_end_current_trip, "3": ussd_utils.handle_list_trips}.get(choice)
            return fn(s, msisdn) if fn else None
        if n == 5:
            if choice == "1" and s[4] == "1":
                return ussd_utils.handle_start_trip(s, msisdn)
            if choice == "3":
                return ussd_utils.display_trip_options(s, msisdn)
        if n == 6:
            fn = {"1": ussd_utils.get_trip_collection, "2": ussd_utils.handle_close_trip_from_trip_list}.get(s[-1])
            return fn(s, msisdn) if fn else None
        return None
    if sub == "4":  # subscriptions
        if n == 4:
            return ussd_utils.handle_list_subscription_options(s, msisdn)
        if n == 5:
            fn = {"1": ussd_utils.check_subscription_status, "2": ussd_utils.pay_sacco_subscription}.get(s[4])
            return fn(s, msisdn) if fn else None
        if n == 6:
            return ussd_utils.finalize_subscription_payment(s, msisdn)
        return None
    if sub == "5":  # crew
        if n == 4:
            fn = {"1": ussd_utils.handle_list_vehicle_crew, "2": ussd_utils.handle_add_vehicle_crew}.get(choice)
            return fn(s, msisdn) if fn else None
        if n == 5:
            fn = {"1": ussd_utils.show_selected_crew_member_details, "2": ussd_utils.handle_get_sacco_personnel_to_add_crew}.get(choice)
            return fn(s, msisdn) if fn else None
        if n == 6:
            return ussd_utils.handle_select_crew_type(s, msisdn)
        return None
    if sub == "7":  # wallet PIN
        if n == 4:
            fn = {"1": ussd_utils.check_wallet_has_set_password, "2": ussd_utils.set_wallet_pin_step1}.get(choice)
            return fn(s, msisdn) if fn else None
        if n == 5:
            return ussd_utils.set_wallet_pin_step2(s, msisdn)
    return None


ROUTES = {
    # 1: matatu fare
    "1": lambda s, m: _by_length(s, m, {1: matatu_fare_utils.pay_matatu_fare2_1, 2: matatu_fare_utils.pay_matatu_fare2_2, 3: matatu_fare_utils.pay_matatu_fare2_3, 4: matatu_fare_utils.pay_matatu_fare2_4, 5: matatu_fare_utils.pay_matatu_fare2_5}),
    # 2: bus tickets
    "2": lambda s, m: _by_length(s, m, {i: getattr(bus_tickets_ussd_utils, f"bus_tickets_step_{i}") for i in range(1, 9)}),
    # 3: boda fare
    "3": lambda s, m: _by_length(s, m, {1: boda_fare_utils.pay_boda_fare_1, 2: boda_fare_utils.pay_boda_fare_2, 3: boda_fare_utils.pay_boda_fare_3, 4: boda_fare_utils.pay_boda_fare_4}),
    # 4: rent
    "4": lambda s, m: _by_length(s, m, {1: rent_ussd_utils.rent_1, 2: rent_ussd_utils.rent_2, 3: rent_ussd_utils.rent_3, 4: rent_ussd_utils.rent_4}),
    # 5: parking
    "5": lambda s, m: _by_length(s, m, {1: parking_ussd_utils.parking_1, 2: parking_ussd_utils.parking_2, 3: parking_ussd_utils.parking_3}),
    # 6: my wallet
    "6": _route_wallet,
    # 7: my vehicles
    "7": _route_vehicles,
    # 8: conductor ticketing
    "8": lambda s, m: _by_length(s, m, {
        1: lambda s_, m_: ussd_utils.handle_retrieve_conductor_vehicle_and_trip_details(s_, m_),
        2: ussd_utils.request_number_of_seats_to_pay,
        3: ussd_utils.handle_select_payment_method_conductor,
        4: ussd_utils.handle_enter_mobile_money_phone_number,
        5: ussd_utils.handle_finalize_conductor_ticket,
    }),
}


def _reply(text):
    text = str(text or "").strip()
    if not (text.startswith("CON") or text.startswith("END")):
        text = f"END {text}" if text else FAILED
    return HttpResponse(text, content_type="text/plain; charset=utf-8")


@csrf_exempt
def index(request):
    params = request.GET if request.method == "GET" else request.POST
    sessionid = params.get("sessionid") or params.get("sessionId") or ""
    msisdn = str(params.get("msisdn") or params.get("phoneNumber") or "").strip()
    inputs = params.get("inputs") if params.get("inputs") is not None else params.get("text", "")

    if not _gateway_allowed(request, params):
        logger.warning("USSD request refused from %s", _client_ip(request))
        return HttpResponse("END Not allowed", status=403, content_type="text/plain")
    if not msisdn:
        return _reply("END Phone number missing.")
    if _rate_limited(msisdn):
        return _reply("END Too many requests. Please wait a minute and dial again.")

    path = _navigate(inputs)
    _record(sessionid, msisdn, path)
    try:
        if not path:
            return _reply(ussd_utils.generate_step_1_response_1(msisdn))
        route = ROUTES.get(path[0])
        response = route(path, msisdn) if route else None
        return _reply(response or ussd_utils.generate_step_1_response_1(msisdn))
    except Exception:  # noqa: BLE001 - never a server error mid-session
        # Inputs are not logged: they carry wallet PINs.
        logger.exception("USSD menu %s failed for %s (step %s)", "*".join(path[:2]), msisdn[-4:], len(path))
        return _reply(FAILED)
