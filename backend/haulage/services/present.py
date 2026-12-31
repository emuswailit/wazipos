# haulage/services/present.py: what each side is shown. Before the pick: no phone numbers, plates or exact pins.

from django.utils import timezone

from haulage.models import HaulOwner, HaulQuote, HaulRequest, HaulSettings
from haulage.services import market, orders, payments, quotes, tokens
from rides.services.common import first_of, latlng, minutes_for, name_of, road_km
from transport.utils.goods_vehicles import GOODS_TYPES

S, Q = HaulRequest.Status, HaulQuote.Status
iso = lambda d: d.isoformat() if d else None  # noqa: E731


def _link(request_http, url):
    return request_http.build_absolute_uri(url) if request_http and url else url


def _place(point, name, exact):
    if point is None:
        return None
    at = latlng(point) if exact else {"latitude": round(point.y, 2), "longitude": round(point.x, 2)}  # about a kilometre
    return {**at, "name": name}


def sizes(settings):
    return [{"key": s["key"], "up_to": s["up_to"]} for s in settings.sizes]


def _base(r, exact, http):
    return {
        "id": str(r.pk), "code": r.code, "status": r.status, "status_label": r.get_status_display(), "kind": r.kind, "kind_label": r.get_kind_display(),
        "what": r.what, "size": r.size, "trips": r.trips, "helpers": r.helpers, "floors": r.floors,
        "origin": _place(r.origin, r.origin_name, exact), "destination": _place(r.destination, r.destination_name, exact),
        "date": iso(r.move_date), "km": float(r.km) if r.km is not None else None, "is_estimate": r.is_estimate, "guide": r.guide,
        "photos": [_link(http, p.photo.url) for p in r.photos.all()], "created": iso(r.created), "closes_at": iso(r.closes_at), "is_demo": r.is_demo,
        "questions": [{"id": str(q.pk), "question": q.question, "answer": q.answer} for q in r.questions.all()],
    }


def _vehicle(haul, http, plate=False):
    v = haul.vehicle
    return {
        "id": str(v.pk), "vehicle_type": v.vehicle_type, "vehicle_make": v.vehicle_make, "vehicle_model": v.vehicle_model,
        "tonnage": f"{v.tonnage.normalize():f}" if v.tonnage is not None else None, "photo": _link(http, v.photo.url) if v.photo else None,
        **({"registration": v.registration} if plate else {}),
    }


def _done(owner):
    return owner.jobs.filter(status__in=(S.DELIVERED, S.COMPLETED)).count()


def _quote(q, http):
    return {
        "id": str(q.pk), "status": q.status, "total": q.total, "transport": q.transport, "material": q.material, "trips": q.trips,
        "includes": q.includes, "comes": q.comes, "km_away": float(q.km_away) if q.km_away is not None else None, "has_permit": q.has_permit,
        "owner": {"name": first_of(q.owner.user), "rating": q.owner.rating, "ratings": q.owner.rating_count, "jobs": _done(q.owner)},
        "vehicle": _vehicle(q.vehicle, http), "updated": iso(q.updated),
    }


def _job(r, http):
    """The part both sides share once a quote is picked."""
    if r.owner_id is None:
        return {}
    owner, target = r.owner, r.destination if r.status == S.LOADED or r.origin is None else r.origin
    here = owner.last_point if r.status in HaulRequest.MOVING else None
    km = road_km(here, target) if here else None
    last = r.payments.first()
    return {
        "price": r.price, "new_price": r.new_price, "new_price_reason": r.new_price_reason, "plate": r.plate, "vehicle": _vehicle(r.vehicle, http, plate=True) if r.vehicle_id else None,
        "route": r.route, "method": r.method, "comes": r.quote.comes if r.quote_id else "", "includes": r.quote.includes if r.quote_id else "",
        "position": latlng(here), "seen_seconds": int((timezone.now() - owner.last_seen_at).total_seconds()) if here and owner.last_seen_at else None,
        "km_left": km, "minutes_left": None if km is None or r.status == S.ARRIVED else minutes_for(km),
        "confirmed_at": iso(r.confirmed_at), "arrived_at": iso(r.arrived_at), "delivered_at": iso(r.delivered_at), "completed_at": iso(r.completed_at), "cleared": bool(r.cleared_reason),
        "payment": {"id": str(last.pk), "method": last.method, "status": last.status, "amount": last.amount, "message": last.message, "reference": last.reference} if last else None,
    }


def _ended(r):
    return {"cancelled_by": r.cancelled_by, "cancel_reason": r.cancel_reason}


def _stars(r, who):
    row = next((x for x in r.ratings.all() if x.by == who), None)
    return {"stars": row.stars, "comment": row.comment} if row else None


def fresh(pk):
    return (HaulRequest.objects.select_related("customer", "owner__user", "owner__business", "vehicle__vehicle__entity", "quote", "shipment__entity")
            .prefetch_related("photos", "questions", "ratings", "payments").get(pk=pk))


def for_customer(r, http=None):
    if r.status == S.DELIVERED:  # the app asks every few seconds: follow the payment here
        last = r.payments.select_related("wallet_transaction").first()
        if last is not None:
            payments.released_elsewhere(last)
            payments.refresh(last)
            r = fresh(r.pk)
    out = {**_base(r, True, http), **_job(r, http), **_ended(r), "order": orders.card(r, "CUSTOMER")}
    if r.status == S.OPEN:
        rows = r.quotes.filter(status=Q.SENT).select_related("owner__user", "vehicle__vehicle")
        out["quotes"] = sorted((_quote(q, http) for q in rows), key=lambda q: q["total"])
    if r.owner_id:
        o = r.owner
        out["owner"] = {"name": name_of(o.user), "phone": o.user.phone, "rating": o.rating, "jobs": _done(o)}
        out["start_code"] = r.start_code if r.status in (S.CONFIRMED, S.ON_WAY, S.ARRIVED) else None
        out["can_pay_wallet"] = r.status == S.DELIVERED and not r.shipment_id and payments.wallet_for(r)[0] is not None
    out["my_rating"] = _stars(r, "CUSTOMER")
    return out


def for_owner(r, owner, km=None, http=None):
    mine = r.owner_id == owner.pk
    out = {**_base(r, mine, http), "customer": {"name": name_of(r.customer), "phone": r.customer.phone} if mine else {"name": first_of(r.customer), "phone": None}, "order": orders.card(r, "OWNER", mine)}
    if mine:
        out.update(_job(r, http), **_ended(r), my_rating=_stars(r, "OWNER"))
    else:
        settings, q = HaulSettings.load(), r.quotes.filter(owner=owner).select_related("owner__user", "vehicle__vehicle").first()
        out.update(km_away=km if km is not None else market.km_between(market.base_of(owner), market.meet_point(r)), my_quote=_quote(q, http) if q else None,
                   others=r.quotes.filter(status=Q.SENT).exclude(owner=owner).count(),
                   vehicles=[{**_vehicle(v, http, plate=True), "tokens": tokens.price(v.vehicle, r.is_demo, settings)} for v in market.vehicles_for(owner, r, settings)])
    return out


def row(r, side):
    """One line of a list."""
    return {"id": str(r.pk), "code": r.code, "status": r.status, "status_label": r.get_status_display(), "kind": r.kind, "kind_label": r.get_kind_display(), "what": r.what[:120],
            "origin": r.origin_name, "destination": r.destination_name, "date": iso(r.move_date), "price": r.price, "created": iso(r.created),
            **({"quotes": r.quotes.filter(status=Q.SENT).count() if r.status == S.OPEN else 0} if side == "CUSTOMER" else {})}


def customer_home(user):
    """What the customer's page opens with."""
    from payments.utils.user_wallets import USABLE, wallet_of
    from rides.services.maps import server_key

    s, wallet = HaulSettings.load(), wallet_of(user)
    rows = HaulRequest.objects.filter(customer=user)
    live = rows.filter(status__in=(S.OPEN, *HaulRequest.WITH_OWNER, S.DELIVERED))
    return {
        "open": market.open_to(user), "testing": not s.enabled, "search": bool(server_key()), "phone": user.phone, "has_wallet": bool(wallet and wallet.status in USABLE),
        "sizes": sizes(s), "materials": list(HaulRequest.MATERIALS), "live": [row(r, "CUSTOMER") for r in live[:20]], "past": [row(r, "CUSTOMER") for r in rows.exclude(pk__in=live.values("pk"))[:30]],
    }


def owner_work(owner, http=None):
    """The owner's work page: on duty or not, requests near them, their jobs, their tokens."""
    from core.demo import is_demo_entity

    s = HaulSettings.load()
    vehicles = [v for v in owner.vehicles.filter(status="APPROVED", vehicle__is_active="true", vehicle__vehicle_type__in=GOODS_TYPES).select_related("vehicle__entity")]
    main = owner.duty_vehicle or (vehicles[0] if vehicles else None)
    near = sorted(quotes.nearby(owner, s), key=lambda x: (x[0].move_date is not None, x[1]))[:40]
    seen = {r.pk for r, _km in near}
    waiting = HaulRequest.objects.filter(status=S.OPEN, quotes__owner=owner, quotes__status=Q.SENT).exclude(pk__in=seen)[:20]
    jobs = owner.jobs.filter(status__in=(*HaulRequest.WITH_OWNER, S.DELIVERED)).order_by("move_date", "confirmed_at")

    def offer(r, km):
        q = r.quotes.filter(owner=owner).first()
        return {**row(r, "OWNER"), "km_away": km, "my_price": q.total if q and q.status == Q.SENT else None}

    return {
        "open": s.enabled, "blocked": owner.blocked_reason or "Contact WaziPOS" if owner.blocked else None,
        "on_duty": owner.on_duty, "since": iso(owner.on_duty_since), "duty_vehicle": str(owner.duty_vehicle.vehicle_id) if owner.duty_vehicle_id else None,
        "busy": market.busy(owner), "rating": owner.rating, "done": _done(owner), "has_place": market.base_of(owner) is not None,
        "requests": [offer(r, km) for r, km in near] + [offer(r, market.km_between(market.base_of(owner), market.meet_point(r))) for r in waiting],
        "jobs": [row(r, "OWNER") for r in jobs[:20]], "past": [row(r, "OWNER") for r in owner.jobs.filter(status__in=(S.COMPLETED, S.CANCELLED))[:30]],
        "tokens": tokens.for_owner(owner.user, main.vehicle, is_demo_entity(main.vehicle.entity)) if main else None,
        "search_km": s.search_km,
    }


def refreshed(owner):
    return HaulOwner.objects.select_related("user", "duty_vehicle__vehicle").get(pk=owner.pk)
