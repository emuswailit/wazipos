# haulage/services/quotes.py: the owner's side before anyone is picked: requests near them, questions, prices.

from django.db import transaction
from django.utils import timezone

from haulage.models import HaulQuestion, HaulQuote, HaulRequest, HaulSettings
from haulage.services import duty, market, tokens
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from rides.services.common import limited

S, Q = HaulRequest.Status, HaulQuote.Status


def nearby(owner, settings=None):
    """[(request, km)] they could quote for: jobs now while checked in, later days any time."""
    settings = settings or HaulSettings.load()
    here = market.base_of(owner)
    if here is None or not market.workable(owner):
        return []
    degrees = max(settings.search_km, settings.later_km) / 90
    from django.db.models.functions import Coalesce

    rows = (HaulRequest.objects.filter(status=S.OPEN, closes_at__gt=timezone.now()).exclude(customer=owner.user)
            .exclude(pk__in=owner.quotes.filter(status=Q.DROPPED).values("request"))
            .annotate(meet=Coalesce("origin", "destination")).filter(meet__dwithin=(here, degrees)).order_by("-created")[:200])
    free, out = owner.on_duty and not market.busy(owner), []
    for r in rows:
        now = r.move_date is None
        km = round(market.metres(here, market.meet_point(r)) / 1000, 1)
        if km > (settings.search_km if now else settings.later_km) or (now and not free) or not market.vehicles_for(owner, r, settings):
            continue
        out.append((r, round(market.km_between(here, market.meet_point(r)), 1)))
    return out


def seen_by(owner, request_id):
    """An open request this owner may look at: near them, or one they already quoted for."""
    request = HaulRequest.objects.filter(pk=as_id(request_id), status=S.OPEN).select_related("customer").first()
    if request is None or request.customer_id == owner.user_id:
        raise HaulError("This request is closed", code="GONE")
    if not request.quotes.filter(owner=owner).exists() and request.pk not in [r.pk for r, _km in nearby(owner)]:
        raise HaulError("This request isn't near you", code="GONE")
    return request


def ask(user, data):
    """Ask {request, question}"""
    owner = duty.working_owner(user)
    request = seen_by(owner, data.get("request"))
    question = market.hide_contacts(data.get("question"), 300)
    if len(question) < 3:
        raise HaulError("Write your question")
    if request.questions.filter(owner=owner).count() >= 5 or limited(user, "haul-ask", 40, 86400):
        raise HaulError("You've asked enough questions about this one")
    HaulQuestion.objects.create(request=request, owner=owner, question=question)
    market.tell_customer(request, "An owner asks", question)
    return request


def send(user, data):
    """SendQuote {request, vehicle, transport, material?, trips, includes?, comes?, permit?}: again = a new price."""
    owner, settings = duty.working_owner(user), HaulSettings.load()
    seen = seen_by(owner, data.get("request"))
    transport = market.number(data.get("transport"), 100, 10_000_000, "Enter your price in shillings")
    material = market.number(data.get("material") or 0, 0, 10_000_000, "Enter the price of the material") if seen.kind in HaulRequest.MATERIALS else 0
    trips = market.number(data.get("trips") or seen.trips, 1, 50, "Enter the number of trips, 1 to 50")
    permit = data.get("permit") is True
    if seen.kind == "SAND" and not permit:
        raise HaulError("Sand needs a NEMA permit in the vehicle. Confirm that you have it.", code="PERMIT")
    with transaction.atomic():
        request = market.locked(seen.pk)
        if request.status != S.OPEN:
            raise HaulError("This request is closed", code="GONE")
        if request.move_date is None and (not owner.on_duty or market.busy(owner)):
            raise HaulError("Check in to work to quote for a job now")
        haul = next((v for v in market.vehicles_for(owner, request, settings) if v.vehicle_id == as_id(data.get("vehicle"))), None)
        if haul is None:
            raise HaulError("Choose one of your vehicles that can carry this")
        need = tokens.price(haul.vehicle, request.is_demo, settings)
        if need and tokens.missing(user, need):
            raise tokens.buy_first(need, user)
        old = request.quotes.filter(owner=owner).first()
        if old is not None and old.status in (Q.DROPPED, Q.PICKED):
            raise HaulError("You cancelled this job, so you can't quote for it again")
        quote, new = HaulQuote.objects.update_or_create(request=request, owner=owner, defaults={
            "vehicle": haul, "status": Q.SENT, "transport": transport, "material": material, "trips": trips, "has_permit": permit,
            "includes": market.hide_contacts(data.get("includes"), 300), "comes": market.hide_contacts(data.get("comes"), 60),
            "km_away": market.km_between(market.base_of(owner), market.meet_point(request)),
        })
        market.log(request, "QUOTED", by=user, note=f"KES {quote.total:,}")
        first = request.quotes.filter(status=Q.SENT).count() == 1
        market.tell_customer(request, "Your first quote is in" if first and new else "A new quote" if new else "A quote changed", f"KES {quote.total:,}, {haul.vehicle.vehicle_type.lower()} of {haul.vehicle.tonnage.normalize():f} tonnes.")
    return quote


def withdraw(user, data):
    """WithdrawQuote {request}"""
    n = HaulQuote.objects.filter(owner__user=user, request_id=as_id(data.get("request")), status=Q.SENT, request__status=S.OPEN).update(status=Q.WITHDRAWN, updated=timezone.now())
    if not n:
        raise HaulError("There is no quote to take back")
