# transport/utils/offline_payments.py
#
# WaziPOS admins: every offline fare payment and the vehicle it maps to.
# "Offline" = not collected by an STK prompt or wallet on WaziPOS: Lipa na M-Pesa
# paybill payments (captured from the M-Pesa C2B confirmation), cash, credit and any
# payment method flagged is_offline. A payment is MATCHED when it maps to a vehicle (its
# wallet) or to a sacco's collection wallet (intercity vehicles without their own);
# paybill payments whose account number matched neither are UNMATCHED for admins to map.
#
#   AdminOfflinePayments {method?: PAYBILL | CASH | OTHER | ALL, match?: MATCHED | UNMATCHED | ALL,
#                         q?, date_from?, date_to?, page?}
#   AdminMapOfflinePayment {payment, vehicle | registration}

from datetime import date
from decimal import Decimal

from django.db.models import Count, Q, Sum

from core.access import holds_platform_role
from transport import models

PAGE = 50
PAYBILL_TITLES = ("LIPA NA MPESA",)
CASH_TITLES = ("CASH",)
OTHER_TITLES = ("CREDIT",)


class OfflineError(Exception):
    pass


def _admin(user):
    if not (user and user.is_authenticated and (user.is_staff or user.is_superuser or holds_platform_role(user))):
        raise OfflineError("Only WaziPOS admins can see offline payments")


def _offline_qs():
    titles = PAYBILL_TITLES + CASH_TITLES + OTHER_TITLES
    return models.TicketPayment.objects.filter(Q(payment_method__title__in=titles) | Q(payment_method__is_offline="true"))


def _date(raw):
    try:
        return date.fromisoformat(str(raw)[:10]) if raw else None
    except ValueError:
        return None


def _row(p):
    v, acct, sacco = p.vehicle, p.collection_account, p.entity_collection_account
    title = getattr(p.payment_method, "title", "") or ""
    return {
        "id": str(p.id),
        "reference": p.reference_number,
        "method": title,
        "kind": "PAYBILL" if title in PAYBILL_TITLES else "CASH" if title in CASH_TITLES else "OTHER",
        "amount": str(p.amount),
        "status": p.status,
        "msisdn": p.msisdn or None,
        "description": p.description or None,
        "created": p.created.isoformat(),
        "matched": bool(p.vehicle_id or p.entity_collection_account_id),
        "sacco_wallet": {"account_number": sacco.account_number, "sacco": getattr(sacco.entity, "title", None)} if sacco else None,
        "vehicle": {
            "id": str(v.id), "registration": v.registration, "title": v.title,
            "sacco": getattr(v.entity, "title", None), "service_scope": getattr(v, "service_scope", None),
        } if v else None,
        "trip": str(p.trip_id) if p.trip_id else None,
        "collection_account": acct.account_number if acct else None,
        "recorded_by": f"{p.owner.first_name} {p.owner.last_name}".strip() if p.owner_id else None,
    }


def list_offline(data, user):
    _admin(user)
    qs = _offline_qs().select_related("payment_method", "vehicle__entity", "collection_account", "entity_collection_account__entity", "owner")
    method = str(data.get("method") or "ALL").upper()
    if method == "PAYBILL":
        qs = qs.filter(payment_method__title__in=PAYBILL_TITLES)
    elif method == "CASH":
        qs = qs.filter(payment_method__title__in=CASH_TITLES)
    elif method == "OTHER":
        qs = qs.exclude(payment_method__title__in=PAYBILL_TITLES + CASH_TITLES)
    match = str(data.get("match") or "ALL").upper()
    if match == "MATCHED":
        qs = qs.filter(Q(vehicle__isnull=False) | Q(entity_collection_account__isnull=False))
    elif match == "UNMATCHED":
        qs = qs.filter(vehicle=None, entity_collection_account=None)
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(
            Q(reference_number__icontains=q) | Q(msisdn__icontains=q) | Q(vehicle__registration__icontains=q)
            | Q(collection_account__account_number__icontains=q) | Q(description__icontains=q)
        )
    d_from, d_to = _date(data.get("date_from")), _date(data.get("date_to"))
    if d_from:
        qs = qs.filter(created__date__gte=d_from)
    if d_to:
        qs = qs.filter(created__date__lte=d_to)
    totals = qs.aggregate(n=Count("id"), s=Sum("amount"))
    unmatched = qs.filter(vehicle=None, entity_collection_account=None).aggregate(n=Count("id"), s=Sum("amount"))
    try:
        page = max(1, int(data.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    rows = list(qs.order_by("-created")[(page - 1) * PAGE: page * PAGE])
    return {
        "count": totals["n"] or 0,
        "total": str(totals["s"] or Decimal("0")),
        "unmatched_count": unmatched["n"] or 0,
        "unmatched_total": str(unmatched["s"] or Decimal("0")),
        # JamboPay notices that could not be verified (payments/utils/offline_callback.py): not counted above.
        "unverified": _unverified(),
        "page": page,
        "pages": max(1, -(-(totals["n"] or 0) // PAGE)),
        "results": [_row(p) for p in rows],
    }


def _unverified():
    from payments.models import OfflinePayments

    rows = OfflinePayments.objects.filter(status__in=("UNVERIFIED", "RETRY")).order_by("-created")
    return {"count": rows.count(), "results": [
        {"ref": r.ref, "receipt": r.providerRef, "account": r.accountNo, "amount": str(r.amount), "created": r.created.isoformat()} for r in rows[:20]
    ]}


def map_payment(data, user):
    """Assign (or correct) the vehicle of an offline payment."""
    from transport.utils.collection_accounts import collection_account_of
    from utils.logging import create_log

    _admin(user)
    p = _offline_qs().select_related("payment_method", "vehicle").filter(id=str(data.get("payment") or "")).first()
    if not p:
        raise OfflineError("Payment not found")
    vehicle = None
    if data.get("vehicle"):
        vehicle = models.Vehicles.objects.filter(id=str(data["vehicle"])).first()
    elif data.get("registration"):
        vehicle = models.Vehicles.objects.filter(registration=str(data["registration"]).replace(" ", "").upper()).first()
    if not vehicle:
        raise OfflineError("Vehicle not found")
    before = p.vehicle.registration if p.vehicle_id else "unmatched"
    p.vehicle, p.entity = vehicle, vehicle.entity
    p.collection_account = collection_account_of(vehicle)
    if p.collection_account is None:
        from transport.utils.collection_accounts import entity_collection_account

        p.entity_collection_account = entity_collection_account(vehicle.entity)
    p.trip = None
    p.description = (f"{p.description or ''} · mapped by {user.email or user.pk}").strip(" ·")[:256]
    p.save()
    create_log("info", f"Offline payment {p.reference_number} mapped {before} -> {vehicle.registration} by {user.pk}")
    return _row(p)
