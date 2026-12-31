# haulage/services/requests.py: the customer's side. Say what to carry, compare quotes, pick one.
#
#   Guide          the vehicle size WaziPOS suggests and a guide price, before anything is posted
#   PostRequest    nearby owners are told; phone numbers typed into it are hidden
#   Pick           the owner's tokens are taken, both sides see each other's phone number, and the
#                  other owners are told the job is gone
# Owners see the place names from the start, but the exact pins only once picked.

import datetime
import secrets

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulOwner, HaulPhoto, HaulQuestion, HaulQuote, HaulRequest, HaulSettings
from haulage.services import duty, market, orders, tokens
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from rides.services.common import limited, name_of, point_from, text

S, Q = HaulRequest.Status, HaulQuote.Status
MOST_OPEN = 3
MOST_PHOTOS = 5
FARTHEST_DAY = 90
CODES = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _place(data, key, needed):
    raw = data.get(key)
    if not raw:
        if needed:
            raise HaulError("Choose where to pick up" if key == "origin" else "Choose where to deliver")
        return None, ""
    point = point_from(raw, "pickup" if key == "origin" else "destination")
    return point, market.hide_contacts(raw.get("name"), 200) or "Pinned place"


def _read(data, settings):
    """The parts of a request that decide the price."""
    from rides.services import maps

    kind = str(data.get("kind") or "")
    if kind not in HaulRequest.Kind.values:
        raise HaulError("Choose what you need carried")
    size = str(data.get("size") or "")
    if market.size_row(settings, size) is None:
        raise HaulError("Choose the vehicle size")
    origin, origin_name = _place(data, "origin", kind not in HaulRequest.MATERIALS)
    destination, destination_name = _place(data, "destination", True)
    fields = {
        "kind": kind, "size": size, "origin": origin, "origin_name": origin_name, "destination": destination, "destination_name": destination_name,
        "trips": market.number(data.get("trips") or 1, 1, 50, "Enter the number of trips, 1 to 50"),
        "helpers": market.number(data.get("helpers") or 0, 0, 20, "Enter the number of helpers, up to 20"),
        "floors": market.number(data.get("floors") or 0, 0, 40, "Enter the number of floors, up to 40"),
        "km": None, "route": "", "is_estimate": False,
    }
    if origin:
        way = maps.route(origin, destination)
        fields.update(km=way["km"], route=way["polyline"], is_estimate=way["is_estimate"])
    fields["guide"] = market.guide_price(settings, size, fields["km"], fields["trips"], fields["helpers"], fields["floors"])
    return fields


def guide(user, data):
    """Guide {kind, size, origin?, destination, trips, helpers, floors}"""
    if limited(user, "haul-guide", 60, 3600):
        raise HaulError("Too many tries. Wait a few minutes.")
    f = _read(data, HaulSettings.load())
    return {"guide": f["guide"], "km": float(f["km"]) if f["km"] is not None else None, "is_estimate": f["is_estimate"]}


def _day(value):
    """None = now."""
    if value in (None, "", "NOW"):
        return None
    try:
        d = datetime.date.fromisoformat(str(value)[:10])
    except ValueError:
        raise HaulError("Choose the day")
    if not market.today() <= d <= market.today() + datetime.timedelta(days=FARTHEST_DAY):
        raise HaulError(f"Choose a day from today to {FARTHEST_DAY} days ahead")
    return d


def closes(settings, day):
    """A job now: after some hours. A later one: at the end of its day."""
    if day is None:
        return timezone.now() + datetime.timedelta(hours=settings.open_hours)
    return timezone.make_aware(datetime.datetime.combine(day, datetime.time(23, 59)))


def post(user, data):
    """PostRequest {kind, what, size, origin?, destination, date?, trips, helpers, floors, shipment?}"""
    from core.demo import viewer_is_demo

    settings = HaulSettings.load()
    if not market.open_to(user):
        raise HaulError("Hiring a pickup or lorry isn't open yet", code="CLOSED")
    if not user.phone:
        raise HaulError("Add your phone number to your profile first: the driver will need it", code="PHONE")
    if data.get("shipment"):
        data = {**data, "kind": HaulRequest.Kind.GOODS}
    what = market.hide_contacts(data.get("what"), 1000)
    if len(what) < 5:
        raise HaulError("Say what you need carried, for example 2-bedroom house: 3 beds, fridge, sofa set")
    fields, day = _read(data, settings), _day(data.get("date"))
    if limited(user, "haul-post", 10, 86400):
        raise HaulError("You've posted several requests today. Try again tomorrow.")
    with transaction.atomic():
        type(user).objects.select_for_update().get(pk=user.pk)  # one at a time per person
        if HaulRequest.objects.filter(customer=user, status=S.OPEN).count() >= MOST_OPEN:
            raise HaulError(f"You have {MOST_OPEN} open requests already. Pick a quote or close one first.")
        shipment = orders.tie(user, data)  # a business, for one of its orders
        request = HaulRequest.objects.create(customer=user, shipment=shipment, code=_code(), is_demo=viewer_is_demo(user), what=what, move_date=day, closes_at=closes(settings, day), **fields)
        market.log(request, "POSTED", by=user)
        transaction.on_commit(lambda: tell_owners(request))
    return request


def _code():
    while True:
        code = "HL" + "".join(secrets.choice(CODES) for _ in range(6))
        if not HaulRequest.objects.filter(code=code).exists():
            return code


def tell_owners(request):
    from utils.logging import create_log

    try:
        found = market.owners_near(request, HaulSettings.load())
        market.log(request, "OWNERS_TOLD", note=str(len(found)))
        when = "now" if request.move_date is None else f"on {request.move_date:%d %b}"
        for owner, km in found:
            market.tell_owner(owner, f"{request.get_kind_display()} {when}", f"{request.origin_name or 'You choose where to load'} to {request.destination_name}, {km:g} km from you. Send your price.", request=request)
    except Exception as e:  # noqa: BLE001 - it is posted; owners also see it in their list
        create_log("error", f"Haul request {request.code}: owners not told: {type(e).__name__}: {e}")


def add_photo(user, data, files):
    """AddPhoto (multipart) {request, photo}"""
    from haulage.services.vehicles import _photo

    if files.get("photo") is None:
        raise HaulError("Choose a photo")
    picture = _photo(files["photo"])
    with transaction.atomic():
        request = market.locked(data.get("request"), customer=user, status=S.OPEN)
        if request.photos.count() >= MOST_PHOTOS:
            raise HaulError(f"Up to {MOST_PHOTOS} photos")
        HaulPhoto.objects.create(request=request, photo=picture)
    return request


def answer(user, data):
    """Answer {question, answer}: every owner looking at the request sees it."""
    row = HaulQuestion.objects.filter(pk=as_id(data.get("question")), request__customer=user, request__status=S.OPEN).select_related("request", "owner__user").first()
    if row is None:
        raise HaulError("That question was not found", code="GONE")
    row.answer = market.hide_contacts(data.get("answer"), 300)
    if not row.answer:
        raise HaulError("Write your answer")
    row.save(update_fields=["answer"])
    market.tell_owner(row.owner, "Your question was answered", row.answer, request=row.request)
    return row.request


def pick(user, data):
    """Pick {quote}: the job is theirs."""
    settings = HaulSettings.load()
    seen = HaulQuote.objects.filter(pk=as_id(data.get("quote")), request__customer=user).values_list("request_id", "owner_id").first()
    if seen is None:
        raise HaulError("That quote was not found", code="GONE")
    try:
        with transaction.atomic():
            # The owner first, so two customers can't pick the same one at once.
            owner = HaulOwner.objects.select_for_update().get(pk=seen[1])
            request = market.locked(seen[0], customer=user)
            quote = HaulQuote.objects.select_related("vehicle__vehicle").get(pk=as_id(data["quote"]))
            if request.status != S.OPEN:
                raise HaulError("You already picked someone, or this request is closed", code="GONE")
            total = market.number(data.get("total") or quote.total, 1, 100_000_000, "That quote changed")
            if quote.status != Q.SENT or not market.workable(owner) or quote.vehicle not in market.vehicles_for(owner, request, settings):
                raise HaulError("This owner can't take the job any more. Pick another quote.", code="QUOTE_GONE")
            if total != quote.total:
                raise HaulError(f"The owner changed the price to KES {quote.total:,}. Look at it again before you pick.", code="CHANGED")
            if request.move_date is None and (not owner.on_duty or market.busy(owner)):
                raise HaulError("This owner is on another job now. Pick another quote.", code="QUOTE_GONE")
            request.quote, request.owner, request.vehicle, request.plate = quote, owner, quote.vehicle, quote.vehicle.vehicle.registration
            request.price, request.trips = quote.total, quote.trips
            request.start_code = f"{secrets.randbelow(10000):04d}"
            request.status, request.confirmed_at = S.CONFIRMED, timezone.now()
            request.picks += 1
            request.save()
            tokens.charge(request, by=user)
            orders.picked(request, user)
            HaulQuote.objects.filter(pk=quote.pk).update(status=Q.PICKED, updated=timezone.now())
            others = list(request.quotes.filter(status=Q.SENT).exclude(pk=quote.pk).select_related("owner__user"))
            request.quotes.filter(pk__in=[o.pk for o in others]).update(status=Q.LOST, updated=timezone.now())
            if request.move_date is None:
                duty.lapse(owner, keep=quote.pk)
            market.log(request, "PICKED", by=user, note=f"KES {quote.total:,}")
            when = "Go now" if request.move_date is None else f"On {request.move_date:%d %b}"
            market.tell_owner(owner, "You got the job", f"{when}: {request.origin_name or request.destination_name}, KES {request.price:,}. Call {name_of(user)} to agree the details.", request=request)
            market.sms(owner.user, f"you got job {request.code}, KES {request.price:,}. {name_of(user)}, {user.phone}. Open the app for the place.")
            for o in others:
                market.tell_owner(o.owner, "Someone else was picked", f"{request.get_kind_display()} to {request.destination_name}. Your tokens weren't touched.", request=None)
    except HaulError as e:
        if e.code != "TOKENS":
            raise
        # The customer sees nothing about tokens; the owner has time to buy some.
        row = HaulQuote.objects.select_related("owner__user", "request").get(pk=as_id(data["quote"]))
        market.tell_owner(row.owner, "A customer wants to pick you", "You have too few tokens for this job. Buy tokens now so that they can.", 600, row.request)
        raise HaulError("This owner can't take the job just yet. We've told them. Try again in 10 minutes, or pick another quote.", code="WAIT")
    return request


def close(user, data):
    """CancelRequest {request, reason?}: free until the load is on the vehicle."""
    reason = text(data.get("reason"), 300)
    with transaction.atomic():
        request = market.locked(data.get("request"), customer=user)
        if request.status in (S.CANCELLED, S.EXPIRED):
            return request
        if request.status not in (S.OPEN, S.CONFIRMED, S.ON_WAY, S.ARRIVED):
            raise HaulError("It's too late to cancel. Report a problem instead.")
        end(request, S.CANCELLED, "CUSTOMER", reason, by=user)
    return request


def end(request, status, who, reason="", by=None, admin=None):
    """Closed without being done. Call it with the request locked."""
    owner = request.owner
    if owner is not None and request.status != S.OPEN:
        tokens.give_back(request, admin=admin)
        if who in ("CUSTOMER", "ADMIN"):
            market.tell_owner(owner, "The job was cancelled", f"Job {request.code}. {reason}".strip(), request=request)
            market.sms(owner.user, f"job {request.code} was cancelled. Don't go.")
        clear_place(owner)
        orders.released(request)
    waiting = list(request.quotes.filter(status=Q.SENT).select_related("owner__user"))
    request.quotes.filter(status=Q.SENT).update(status=Q.LOST, updated=timezone.now())
    for q in waiting:
        market.tell_owner(q.owner, "The request was closed", f"{request.get_kind_display()} to {request.destination_name}.")
    request.status, request.cancelled_at, request.cancelled_by, request.cancel_reason = status, timezone.now(), who, reason
    request.save()
    market.log(request, status, by=by, note=reason)


def clear_place(owner):
    """Off duty and the job is over: we no longer know where they are."""
    HaulOwner.objects.filter(pk=owner.pk, on_duty=False).update(last_point=None)


def expire():
    """Celery, every minute: requests nobody was picked for."""
    n = 0
    for pk in HaulRequest.objects.filter(status=S.OPEN, closes_at__lt=timezone.now()).values_list("pk", flat=True)[:200]:
        with transaction.atomic():
            request = market.locked(pk)
            if request.status == S.OPEN:
                end(request, S.EXPIRED, "", "")
                market.tell_customer(request, "Your request closed", "Nobody was picked in time. Post it again if you still need it.")
                n += 1
    return n


def answer_price(user, data):
    """AnswerPrice {request, price, accept}: the owner asked for more because the job is bigger than described."""
    with transaction.atomic():
        request = market.locked(data.get("request"), customer=user)
        if request.new_price is None or request.status not in HaulRequest.WITH_OWNER:
            raise HaulError("There is no new price to answer")
        if str(data.get("price")) != str(request.new_price):
            raise HaulError("The owner changed the price again. Look at it first.", code="CHANGED")
        yes, asked = data.get("accept") is True, request.new_price
        if yes:
            request.price = asked
        request.new_price, request.new_price_reason = None, ""
        request.save()
        market.log(request, "PRICE_AGREED" if yes else "PRICE_REFUSED", by=user, note=f"KES {asked:,}")
        market.tell_owner(request.owner, "New price agreed" if yes else "New price refused", f"Job {request.code} is KES {request.price:,}.", request=request)
    return request
