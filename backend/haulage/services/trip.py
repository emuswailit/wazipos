# haulage/services/trip.py: a confirmed job, from setting off to delivered, then stars and problems.
#
#   with a pickup point      CONFIRMED -> ON_WAY -> ARRIVED (pickup) -> LOADED (customer's code) -> DELIVERED
#   sand and stones          CONFIRMED -> ON_WAY -> ARRIVED (customer's place) -> DELIVERED (customer's code)
# Payment is due at DELIVERED (services/payments.py). A bigger job than described: the owner asks
# for a new price and the customer accepts it first; no more tokens are taken.

import datetime
import secrets

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from haulage.models import HaulOwner, HaulQuote, HaulRating, HaulReport, HaulRequest, HaulSettings
from haulage.services import market, orders, requests
from haulage.services.common import HaulError
from rides.services.common import limited, text

S = HaulRequest.Status
RATE_DAYS = 14
SAND_FROM, SAND_TO = 6, 18      # sand is moved between 6 am and 6 pm only (NEMA)
NOT_THERE = "The customer is not there"   # the owner's reason on the app's cancel sheet


def _mine(user, data, *statuses):
    request = market.locked(data.get("request"), owner__user=user)
    if statuses and request.status not in statuses:
        raise HaulError("This job has moved on. Pull down to refresh.", code="GONE")
    return request


def _code(request, user, given):
    if limited(user, f"haul-code:{request.pk}", 8, 900):
        raise HaulError("Too many wrong codes. Wait 15 minutes, or call the customer.")
    if not secrets.compare_digest(str(given or "").strip().encode(), request.start_code.encode()):
        raise HaulError("That isn't the customer's code. Ask them to read it from their screen.", code="WRONG_CODE")


def set_off(user, data):
    """SetOff {request}"""
    with transaction.atomic():
        request = _mine(user, data, S.CONFIRMED)
        if request.move_date and request.move_date > market.today():
            raise HaulError(f"This job is on {request.move_date:%d %B}")
        if request.kind == "SAND" and not SAND_FROM <= timezone.localtime().hour < SAND_TO:
            raise HaulError("Sand can only be moved between 6 am and 6 pm")
        request.status, request.left_at = S.ON_WAY, timezone.now()
        try:
            with transaction.atomic():
                request.save()
        except IntegrityError:
            raise HaulError("Finish the job you are on first")
        market.log(request, "ON_WAY", by=user)
        market.tell_customer(request, "Your vehicle is on the way", f"{request.plate}. Follow it on the map.")
    return request


def arrived(user, data):
    """Arrived {request}"""
    with transaction.atomic():
        request = _mine(user, data, S.ON_WAY)
        request.status, request.arrived_at = S.ARRIVED, timezone.now()
        request.save()
        market.log(request, "ARRIVED", by=user)
        market.tell_customer(request, "Your vehicle is here", f"Check the number plate {request.plate}, then read out your code.")
    return request


def loaded(user, data):
    """Loaded {request, code}: the customer's code shows it is the right vehicle."""
    with transaction.atomic():
        request = _mine(user, data, S.ARRIVED)
        if request.origin is None:
            raise HaulError("Tap Delivered for this job")
        _code(request, user, data.get("code"))
        request.status, request.loaded_at = S.LOADED, timezone.now()
        request.save()
        orders.loaded(request)
        market.log(request, "LOADED", by=user)
        market.tell_customer(request, "Your load is on the road", f"To {request.destination_name}.")
    return request


def delivered(user, data):
    """Delivered {request, code?}: for a business's order, the code its buyer got."""
    with transaction.atomic():
        request = _mine(user, data, S.LOADED, S.ARRIVED)
        if request.status == S.ARRIVED:
            if request.origin is not None:
                raise HaulError("Load first, with the customer's code")
            _code(request, user, data.get("code"))
        if request.new_price is not None:
            raise HaulError("The customer has to answer your new price first")
        orders.delivered(request, user, data.get("code"))
        request.status, request.delivered_at = S.DELIVERED, timezone.now()
        request.save()
        requests.clear_place(request.owner)
        market.log(request, "DELIVERED", by=user)
        market.tell_customer(request, "Delivered", f"KES {request.price:,} is due to the owner.")
    return request


def ask_price(user, data):
    """AskPrice {request, price, reason}: more trips or a bigger load than the customer described."""
    price, reason = market.number(data.get("price"), 100, 10_000_000, "Enter the new price in shillings"), text(data.get("reason"), 300)
    if len(reason) < 5:
        raise HaulError("Say why the price changes")
    with transaction.atomic():
        request = _mine(user, data, *HaulRequest.WITH_OWNER)
        if price == request.price:
            raise HaulError("That is the price already")
        request.new_price, request.new_price_reason = price, reason
        request.save()
        market.log(request, "PRICE_ASKED", by=user, note=f"KES {price:,}: {reason}")
        market.tell_customer(request, "The owner asks for a new price", f"KES {price:,} instead of KES {request.price:,}: {reason}")
    return request


def leave(user, data):
    """
    CancelJob {request, reason}: the owner can't do it. The request opens again with the quotes that
    were there. Their tokens are not given back, unless they waited and the customer wasn't there.
    """
    reason, settings = text(data.get("reason"), 300), HaulSettings.load()
    if len(reason) < 3:
        raise HaulError("Say why")
    with transaction.atomic():
        request = _mine(user, data, S.CONFIRMED, S.ON_WAY, S.ARRIVED)
        owner, now = request.owner, timezone.now()
        if reason == NOT_THERE:
            wait = datetime.timedelta(minutes=settings.no_show_minutes)
            if request.status != S.ARRIVED or now - request.arrived_at < wait:
                raise HaulError(f"Wait {settings.no_show_minutes} minutes after you arrive, and call the customer, before you leave")
            requests.end(request, S.CANCELLED, "NO_SHOW", NOT_THERE, by=user)  # their tokens come back
            market.tell_customer(request, "Your vehicle left", "The driver waited and couldn't find you. Post the request again if you still need it.")
            return request
        HaulQuote.objects.filter(pk=request.quote_id).update(status=HaulQuote.Status.DROPPED, updated=now)
        requests.clear_place(owner)
        orders.released(request)
        market.log(request, "OWNER_LEFT", by=user, note=reason)
        market.sms(request.customer, f"the owner cancelled job {request.code}. Pick another quote in the app.")
        market.tell_customer(request, "The owner cancelled", f"{reason}. Your request is open again: pick another quote.")
        request.status, request.owner, request.vehicle, request.quote = S.OPEN, None, None, None
        request.plate, request.start_code, request.price, request.new_price, request.new_price_reason = "", "", None, None, ""
        request.confirmed_at = request.left_at = request.arrived_at = None
        request.closes_at = max(request.closes_at, requests.closes(settings, request.move_date))
        request.save()
        request.quotes.filter(status=HaulQuote.Status.LOST).update(status=HaulQuote.Status.SENT, updated=now)
        transaction.on_commit(lambda: requests.tell_owners(request))
    return request


# ---------------------------------------------------------------- afterwards

def side(user, request_id):
    """(request, CUSTOMER | OWNER): only the two people on it."""
    from haulage.services.vehicles import as_id

    request = HaulRequest.objects.filter(pk=as_id(request_id)).select_related("customer", "owner__user", "vehicle__vehicle").first()
    if request is not None and request.customer_id == user.pk:
        return request, "CUSTOMER"
    if request is not None and request.owner_id and request.owner.user_id == user.pk:
        return request, "OWNER"
    raise HaulError("That request was not found", code="GONE")


def rate(user, data):
    """Rate {request, stars, comment?}"""
    request, who = side(user, data.get("request"))
    if request.status not in (S.DELIVERED, S.COMPLETED):
        raise HaulError("You can rate once the job is done")
    if timezone.now() - request.delivered_at > datetime.timedelta(days=RATE_DAYS):
        raise HaulError("It's too late to rate this job")
    stars = market.number(data.get("stars"), 1, 5, "Give 1 to 5 stars")
    try:
        with transaction.atomic():
            HaulRating.objects.create(request=request, by=who, stars=stars, comment=text(data.get("comment"), 500))
            if who == "CUSTOMER":
                HaulOwner.objects.filter(pk=request.owner_id).update(rating_total=F("rating_total") + stars, rating_count=F("rating_count") + 1)
    except IntegrityError:
        raise HaulError("You already rated this job")
    return request


def report(user, data):
    """Report {request, kind, details}"""
    request, _who = side(user, data.get("request"))
    kind, details = str(data.get("kind") or ""), str(data.get("details") or "").strip()
    if kind not in HaulReport.Kind.values or kind == "TOKENS":
        raise HaulError("Choose what went wrong")
    if len(details) < 5:
        raise HaulError("Tell us what happened")
    if limited(user, "haul-report", 10, 86400):
        raise HaulError("You've sent several reports today. We're looking at them.")
    market.open_report(request, kind, details, by=user)
    return request
