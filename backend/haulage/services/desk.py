# haulage/services/desk.py: WaziPOS admins: the switches and prices, jobs, problems, and stopping an owner.

from django.db import transaction
from django.db.models import Count, Q as Where, Sum
from django.utils import timezone

from haulage.models import HaulOwner, HaulReport, HaulRequest, HaulSettings
from haulage.services import duty, market, present, requests, tokens
from haulage.services.common import HaulError
from haulage.services.vehicles import as_id
from rides.services.common import latlng, name_of, text

S = HaulRequest.Status
WHOLE = {  # field: (least, most)
    "search_km": (1, 300), "later_km": (1, 600), "open_hours": (1, 168), "helper": (0, 100_000), "floor": (0, 100_000),
    "free_tokens": (0, 100_000), "returns_a_month": (0, 100), "no_show_minutes": (5, 240),
}
PER_SIZE = {"tokens": (0, 100_000), "base": (0, 1_000_000), "per_km": (0, 100_000), "to_pickup": (0, 100_000), "minimum": (0, 1_000_000)}


def settings_out(s=None):
    from rides.services.maps import server_key

    s = s or HaulSettings.load()
    return {"enabled": s.enabled, "tokens_on": s.tokens_on, "sizes": s.sizes, **{k: getattr(s, k) for k in WHOLE}, "maps_ready": bool(server_key()),
            "updated_by": name_of(s.updated_by) if s.updated_by else None, "updated": s.updated.isoformat()}


def save_settings(admin, data):
    """SaveSettings {any of the fields; sizes: [{key, tokens, base, per_km, to_pickup, minimum}]}"""
    with transaction.atomic():
        HaulSettings.load()
        s = HaulSettings.objects.select_for_update().get(pk=1)
        for flag in ("enabled", "tokens_on"):
            if isinstance(data.get(flag), bool):
                setattr(s, flag, data[flag])
        for field, (low, high) in WHOLE.items():
            if field in data:
                setattr(s, field, market.number(data[field], low, high, f"Enter {field.replace('_', ' ')} from {low} to {high:,}"))
        given = {r.get("key"): r for r in data.get("sizes") or [] if isinstance(r, dict)}
        s.sizes = [{**row, **{f: market.number(given[row["key"]][f], low, high, f"Enter {f.replace('_', ' ')} from {low} to {high:,}")
                              for f, (low, high) in PER_SIZE.items() if f in given.get(row["key"], {})}} for row in s.sizes]
        s.updated_by = admin
        s.save()
    return settings_out(s)


def overview():
    today = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    rows = HaulRequest.objects.filter(is_demo=False)
    s = HaulSettings.load()
    week = rows.filter(created__gte=today - timezone.timedelta(days=6))
    return {
        "enabled": s.enabled, "tokens_on": s.tokens_on, "on_duty": HaulOwner.objects.filter(on_duty=True).count(),
        "waiting": rows.filter(status=S.OPEN).count(), "running": rows.filter(status__in=HaulRequest.WITH_OWNER).count(), "unpaid": rows.filter(status=S.DELIVERED).count(),
        "week": {"requests": week.count(), "picked": week.exclude(owner=None).count(), "done": week.filter(status__in=(S.DELIVERED, S.COMPLETED)).count(),
                 "value": week.filter(status__in=(S.DELIVERED, S.COMPLETED)).aggregate(t=Sum("price"))["t"] or 0},
        "problems": HaulReport.objects.filter(resolved=False).count(),
        "owners": [{"id": str(o.pk), "name": name_of(o.user), "busy": market.busy(o), **latlng(o.last_point)}
                   for o in HaulOwner.objects.filter(on_duty=True).exclude(last_point=None).select_related("user")[:300]],
    }


GROUPS = {"OPEN": (S.OPEN,), "RUNNING": HaulRequest.WITH_OWNER, "UNPAID": (S.DELIVERED,), "DONE": (S.COMPLETED,), "CLOSED": (S.CANCELLED, S.EXPIRED)}


def jobs(data):
    """Jobs {group, q?, page?}"""
    rows = HaulRequest.objects.select_related("customer", "owner__user").filter(status__in=GROUPS.get(str(data.get("group") or "OPEN"), (S.OPEN,)))
    q = text(data.get("q"), 60)
    if q:
        rows = rows.filter(Where(code__icontains=q) | Where(plate__icontains=q.replace(" ", "")) | Where(customer__phone__icontains=q.lstrip("+0")) | Where(owner__user__phone__icontains=q.lstrip("+0"))
                           | Where(customer__first_name__icontains=q) | Where(customer__last_name__icontains=q) | Where(owner__user__first_name__icontains=q) | Where(owner__user__last_name__icontains=q))
    page = market.number(data.get("page") or 1, 1, 10_000, "Unknown page")
    found = list(rows.annotate(n_quotes=Count("quotes", filter=Where(quotes__status="SENT")))[(page - 1) * 30:page * 30 + 1])
    return {"jobs": [{**present.row(r, "ADMIN"), "customer": name_of(r.customer), "owner": name_of(r.owner.user) if r.owner else None, "plate": r.plate, "quotes": r.n_quotes, "is_demo": r.is_demo} for r in found[:30]],
            "more": len(found) > 30}


def _found(pk):
    if not HaulRequest.objects.filter(pk=as_id(pk)).exists():
        raise HaulError("That job was not found", code="GONE")
    return present.fresh(as_id(pk))


def job(data, http=None):
    r = _found(data.get("request"))
    return {
        **present._base(r, True, http), **present._job(r, http), **present._ended(r), "cleared_reason": r.cleared_reason,
        "customer": {"name": name_of(r.customer), "phone": r.customer.phone},
        "owner": {"id": str(r.owner.pk), "user": str(r.owner.user_id), "name": name_of(r.owner.user), "phone": r.owner.user.phone, "blocked": r.owner.blocked} if r.owner else None,
        "quotes": [{**present._quote(q, http), "status_label": q.get_status_display()} for q in r.quotes.select_related("owner__user", "vehicle__vehicle")],
        "events": [{"kind": e.kind, "note": e.note, "by": name_of(e.by) if e.by else None, "at": e.at.isoformat()} for e in r.events.select_related("by")],
        "payments": [{"id": str(p.pk), "method": p.get_method_display(), "status": p.get_status_display(), "amount": p.amount, "reference": p.reference, "is_extra": p.is_extra, "created": p.created.isoformat()} for p in r.payments.all()],
        "ratings": [{"by": x.by, "stars": x.stars, "comment": x.comment} for x in r.ratings.all()],
        "reports": [_report(x) for x in r.reports.select_related("raised_by", "handled_by")],
        "tokens_charged": bool(r.owner_id and r.confirmed_at and tokens.was_charged(r)) and not r.events.filter(kind="TOKENS_BACK", at__gte=r.confirmed_at).exists(),
    }


def _reason(data, what):
    reason = text(data.get("reason"), 300)
    if len(reason) < 5:
        raise HaulError(what)
    return reason


def close_job(admin, data):
    """CloseJob {request, reason}: an open or running job. The owner's tokens come back."""
    reason = _reason(data, "Say why you are closing it")
    with transaction.atomic():
        r = market.locked(data.get("request"))
        if r.status not in (S.OPEN, *HaulRequest.WITH_OWNER):
            raise HaulError("This job is already over")
        requests.end(r, S.CANCELLED, "ADMIN", reason, by=admin, admin=admin)
        market.tell_customer(r, "WaziPOS closed your request", reason)


def clear_payment(admin, data):
    """ClearPayment {request, reason}: settled between them, or let go."""
    reason = _reason(data, "Say why no payment is needed")
    with transaction.atomic():
        r = market.locked(data.get("request"), status=S.DELIVERED)
        r.status, r.completed_at, r.cleared_reason = S.COMPLETED, timezone.now(), reason
        r.save()
        market.log(r, "PAYMENT_CLEARED", by=admin, note=reason)


def return_tokens(admin, data):
    """ReturnTokens {request}"""
    with transaction.atomic():
        if tokens.give_back(market.locked(data.get("request")), admin=admin) is None:
            raise HaulError("There are no tokens to give back for this job")


def _report(x):
    return {"id": str(x.pk), "request": str(x.request_id), "code": x.request.code, "kind": x.kind, "kind_label": x.get_kind_display(), "details": x.details, "resolved": x.resolved, "outcome": x.outcome,
            "raised_by": name_of(x.raised_by) if x.raised_by else "WaziPOS", "phone": x.raised_by.phone if x.raised_by else None,
            "handled_by": name_of(x.handled_by) if x.handled_by else None, "created": x.created.isoformat()}


def problems(data):
    """Problems {resolved?}"""
    rows = HaulReport.objects.filter(resolved=data.get("resolved") is True).select_related("request", "raised_by", "handled_by")
    return {"problems": [_report(x) for x in rows[:100]]}


def resolve(admin, data):
    """Resolve {report, outcome}"""
    outcome = text(data.get("outcome"), 1000)
    if len(outcome) < 5:
        raise HaulError("Write what was done")
    row = HaulReport.objects.filter(pk=as_id(data.get("report"))).select_related("request").first()
    if row is None:
        raise HaulError("That problem was not found")
    row.resolved, row.outcome, row.handled_by, row.handled_at = True, outcome, admin, timezone.now()
    row.save()
    market.log(row.request, "RESOLVED", by=admin, note=outcome)


def block(admin, data):
    """BlockOwner {owner, on, reason?}: no new work for them. A job under way is finished first."""
    owner = HaulOwner.objects.filter(pk=as_id(data.get("owner"))).select_related("user").first()
    if owner is None:
        raise HaulError("That owner was not found")
    on = data.get("on") is True
    reason = _reason(data, "Say why: the owner sees it") if on else ""
    HaulOwner.objects.filter(pk=owner.pk).update(blocked=on, blocked_reason=reason)
    if on:
        duty.check_out(owner=owner, forced=True)
        owner.quotes.filter(status="SENT", request__status=S.OPEN).update(status="LAPSED", updated=timezone.now())
    market.tell_owner(owner, "WaziPOS paused your work" if on else "You can work again", reason or "Check in to get requests.")
