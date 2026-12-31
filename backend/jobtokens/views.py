# jobtokens/views.py: POST /api/v1/job-tokens/ {action, ...}, WaziPOS admins only.
#   Overview {service, from, to} · Purchases {status, search, page} · Recheck {payment}
#   Person {user, page} · Adjust {user, tokens, note}
# People buy tokens and see their own history through aiconsole (BuyUserTokens, GetUserTokens).

import datetime
import uuid

from django.http import JsonResponse
from django.utils import timezone
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes

from aiconsole import services as console
from aiconsole.models import UserTokenLedger
from core.access import is_platform_admin
from core.responses import custom_success_message
from jobtokens import services as s

PAGE = 30


def _name(u):
    return " ".join(x for x in (u.first_name, u.last_name) if x and x != "None").title() or "WaziPOS user"


def _id(value):
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        return None


def overview(data):
    today = timezone.localdate()
    try:
        a, b = (datetime.date.fromisoformat(str(data.get(k) or today)) for k in ("from", "to"))
    except ValueError:
        raise s.TokenError("Choose the dates")
    if b < a or (b - a).days > 366:
        raise s.TokenError("Choose dates up to a year apart")
    at = lambda d: timezone.make_aware(datetime.datetime.combine(d, datetime.time.min))  # noqa: E731
    return s.figures(at(a), at(b + datetime.timedelta(days=1)), str(data.get("service") or "")[:20])


def _row(p):
    return {"id": str(p.pk), "name": _name(p.owner) if p.owner_id else "WaziPOS user", "phone": p.owner.phone if p.owner_id else "", "tokens": s.plain(p.tokens),
            "amount": str(p.amount), "status": p.status, "message": p.description or "", "reference": p.reference_number, "created": p.created.isoformat(),
            "credited": UserTokenLedger.objects.filter(idem_key=f"UTOPUP:{p.pk}").exists()}


def _bought():
    from subscriptions.models import SubscriptionPayment

    return SubscriptionPayment.objects.filter(purpose="USER_TOKENS").select_related("owner").order_by("-created")


def purchases(data):
    qs = _bought()
    if data.get("status") in ("PENDING", "SUCCESS", "FAILED"):
        qs = qs.filter(status=data["status"])
    q = str(data.get("search") or "").strip()
    if q:
        from transport.utils.fare_payments import _phone_candidates

        is_phone = sum(c.isdigit() for c in q) >= 9 and not any(c.isalpha() for c in q)
        qs = qs.filter(owner__phone__in=_phone_candidates(q)) if is_phone else qs.filter(reference_number__iexact=q)
    try:
        page = max(1, int(data.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    rows = list(qs[(page - 1) * PAGE:page * PAGE + 1])
    return {"purchases": [_row(p) for p in rows[:PAGE]], "page": page, "more": len(rows) > PAGE}


def recheck(data):
    """Ask JamboPay about a purchase still waiting; credit one that was paid but never arrived."""
    from billing.services import _recheck_topup

    p = _bought().filter(pk=_id(data.get("payment"))).first()
    if p is None:
        raise s.TokenError("Payment not found", "GONE")
    if p.status == "PENDING":
        _recheck_topup(p)
        p.refresh_from_db()
    if p.status == "SUCCESS":
        console.credit_user_topup(p)  # once, however often it is asked
    return _row(p)


def person(data):
    from authentication.models import Users

    u = Users.objects.filter(pk=_id(data.get("user"))).first()
    if u is None:
        raise s.TokenError("Person not found", "GONE")
    return u


def person_out(data):
    u = person(data)
    return {"name": _name(u), "phone": u.phone, "balance": s.plain(s.balance(u)), "expiry": s.expiry(u), **console.ledger(u, data)}


def adjust(admin, data):
    s.adjust(admin, person(data), data.get("tokens"), data.get("note"))
    return person_out({"user": data.get("user")})


ADMIN = {
    "Overview": lambda u, d: overview(d),
    "Purchases": lambda u, d: purchases(d),
    "Recheck": lambda u, d: recheck(d),
    "Person": lambda u, d: person_out(d),
    "Adjust": adjust,
}


def _no(message, code="", status=200):
    return JsonResponse({"response_code": 1, "response_message": message, "errors": [message], "code": code}, status=status)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated])
def jobTokensAPIView(request):
    if not is_platform_admin(request.user):
        return _no("WaziPOS admins only", "FORBIDDEN", 403)
    run = ADMIN.get(str(request.data.get("action") or ""))
    if run is None:
        return _no("Supplied action is unknown")
    try:
        return custom_success_message(0, "OK", run(request.user, request.data), "data")
    except s.TokenError as e:
        return _no(e.message, e.code)
