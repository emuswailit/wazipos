# saccos/member_home.py
#
# "My sacco": what an ordinary person sees of the saccos they belong to, in the WaziPOS app and on
# the web, without switching to a business account or holding a staff role (Omaria, 2026-12-31).
# Routes: saccos/community_views.py. Screens: frontend components/community/SaccoCommunity.tsx.
#
#   MemberHome {brief?}              every sacco the person belongs to, and as what
#   MemberSacco {sacco}              one sacco: their roles, the sections to show, balances by fund
#   MyStatement {sacco, from?, to?}  their own payments with a running total
#   MyVehicles {sacco}               the bike they ride, the vehicles they own or work on, and dues
#   MyVehicleTakings {sacco, vehicle, from_date?, to_date?}
#   MyNotices {sacco}                messages, welfare collections, bills and refunds for them
#
# BELONGING is any of: a member (saccos.Members), a bodaboda rider, a vehicle's owner (its
# administrator), or its crew. Riders, owners and crew are transport.SaccoPersonnel rows, and need
# not be members. A vehicle kept directly under WaziPOS (no sacco) gives no sacco here.
#
# OWN RECORDS ONLY: every query starts from the signed-in user. Being an official widens nothing
# here (that is the Sacco console). A boda's fares are shown only to the rider whose own wallet
# they went to, so neither the bike's owner nor its next rider sees them.
#
# Loans (saccos/loans.py): the LOANS tab is for members where the sacco saves, and for anyone on its
# loans committee or with a loan or a guarantee.

from datetime import datetime, time, timedelta
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from saccos import activities, bills
from saccos import community as sc
from saccos.committees import on_loans_committee
from saccos.models import (
    ContributionKind,
    ContributionPlans,
    Members,
    PlanEnrollments,
    SaccoBillLines,
    SaccoBills,
    SaccoContributions,
    SaccoRefunds,
    SaccoWelfareCases,
)

ZERO = Decimal("0")
PAID = SaccoContributions.Status.SUCCESS
SLOTS = ("administrator", "driver", "standby_driver", "conductor", "standby_conductor")
CREW = ("driver", "standby_driver", "conductor", "standby_conductor")
BODA = "Bodaboda"
DUES_PAID = ("SUCCESS", "SETTLED")
DUES_LABEL = "Vehicle dues"


# ---------------------------------------------------------------- who the person is at a sacco

def _people(user):
    from transport.models import SaccoPersonnel

    return SaccoPersonnel.objects.filter(user=user, is_active="true", entity__entity_type=sc.SACCO_TYPE)


def _my_vehicles(people):
    """The vehicles these personnel rows are on (owner, driver, conductor or standby), sacco by sacco."""
    from transport.models import Vehicles

    ids = [p.pk for p in people]
    if not ids:
        return []
    q = Q()
    for slot in SLOTS:
        q |= Q(**{f"{slot}__in": ids})
    rows = Vehicles.objects.filter(q).select_related("entity", "driver__user", "administrator__user").distinct().order_by("registration")
    at = {p.pk: p.entity_id for p in people}
    return [v for v in rows if any(at.get(getattr(v, f"{s}_id")) == v.entity_id for s in SLOTS)]


def _slots(vehicle, ids):
    return [s for s in SLOTS if getattr(vehicle, f"{s}_id") in ids]


def _roles(member, people, vehicles):
    """MEMBER, RIDER, OWNER, CREW: any of them, in this order."""
    ids = {p.pk for p in people}
    slots = [(v.vehicle_type, s) for v in vehicles for s in _slots(v, ids)]
    types = {str(p.personnel_type or "").upper() for p in people}
    out = ["MEMBER"] if member else []
    if "BODABODA" in types or any(kind == BODA and s in CREW for kind, s in slots):
        out.append("RIDER")
    if any(s == "administrator" for _, s in slots):
        out.append("OWNER")
    if types & {"DRIVER", "CONDUCTOR"} or any(kind != BODA and s in CREW for kind, s in slots):
        out.append("CREW")
    return out


def _belong(user, sacco=None):
    """{sacco id: (sacco, member, personnel rows, vehicles)} for the person's saccos."""
    members = Members.objects.filter(user=user, isActive="true", entity__entity_type=sc.SACCO_TYPE).select_related("entity", "user")
    people = _people(user).select_related("entity")
    if sacco is not None:
        members, people = members.filter(entity=sacco), people.filter(entity=sacco)
    people = list(people)
    vehicles = _my_vehicles(people)
    out = {}
    for m in members:
        out[m.entity_id] = [m.entity, m, [], []]
    for p in people:
        out.setdefault(p.entity_id, [p.entity, None, [], []])[2].append(p)
    for v in vehicles:
        out[v.entity_id][3].append(v)
    return {k: tuple(row) for k, row in out.items() if _roles(*row[1:])}


def _ctx(user, data):
    """(sacco, member or None, personnel rows, vehicles). Raises unless the person belongs to it."""
    sacco = sc._sacco(data.get("sacco"))
    row = _belong(user, sacco).get(sacco.pk)
    if row is None:
        raise sc.SaccoError("You don't belong to this sacco")
    return row


# ---------------------------------------------------------------- what is due

def _dues(vehicle, *, mine):
    """The vehicle's sacco subscriptions. `mine`: the person may pay them (its owner; a boda's rider)."""
    from transport.utils.vehicle_money import _paid_until, _subscriptions_for, subscription_amount

    today = timezone.localdate()
    out = []
    for sub in _subscriptions_for(vehicle):
        paid_to = _paid_until(vehicle, sub)
        out.append({
            "vehicle": str(vehicle.pk), "registration": vehicle.registration, "sacco": vehicle.entity.title,
            "subscription": str(sub.pk), "title": sub.title, "schedule": sub.schedule,
            "amount": str(subscription_amount(sub, vehicle)), "paid_to": paid_to.isoformat() if paid_to else None,
            "due": paid_to is None or paid_to < today, "mine": mine,
        })
    return out


def _pays_dues(vehicle, ids):
    slots = _slots(vehicle, ids)
    return "driver" in slots if vehicle.vehicle_type == BODA else "administrator" in slots


def _my_dues(people, vehicles):
    ids = {p.pk for p in people}
    return [d for v in vehicles if v.is_active == "true" and _pays_dues(v, ids) for d in _dues(v, mine=True)]


def _dues_total(dues):
    return sum((Decimal(d["amount"]) for d in dues if d["due"]), ZERO)


# ---------------------------------------------------------------- every sacco

def home(user, data):
    """MemberHome {brief?}: the person's saccos. brief: only what the menu needs (no money)."""
    brief = sc._bool(data.get("brief"))
    mine = _belong(user)
    money = {} if brief else {r["id"]: r for r in sc.my_saccos(user, {})}
    out = []
    for sacco, member, people, vehicles in sorted(mine.values(), key=lambda r: str(r[0].title or "").lower()):
        row = {
            "id": str(sacco.pk), "title": sacco.title, "my_roles": _roles(member, people, vehicles), "is_member": member is not None,
            "vehicles_count": len(vehicles),
        }
        if not brief:
            dues = _dues_total(_my_dues(people, vehicles))
            if member:
                # Everything owed (missed periods, one-off bills, welfare), as on the sacco's own page.
                owed = bills.my_bills(user, {"sacco": str(sacco.pk)})
                days = [b["due_on"] for b in owed["bills"] if b["due_on"]]
                money[str(sacco.pk)] = {**money[str(sacco.pk)], "due_now": owed["amount_due"], "next_due_on": min(days) if days else None}
            row = {
                **(money.get(str(sacco.pk)) or {
                    **sc._sacco_json(sacco), "member_since": min(p.created for p in people).date().isoformat(), "due_now": "0",
                    "next_due_on": None, "total_paid": "0", "plans_count": 0, "is_admin": sc.is_sacco_admin(user, sacco),
                    "membership_number": None,
                }),
                **row, "dues_due": str(dues),
            }
        out.append(row)
    return out


# ---------------------------------------------------------------- one sacco

def _sections(sacco, member, vehicles, roles):
    """The tabs to show, in order. They follow what the sacco does and what the person is there."""
    does = activities.menu_activities(sacco)  # None = nobody has picked: show everything
    out = ["OVERVIEW"]
    if member:
        out.append("BILLS")
        saves = does is None or activities.SAVINGS in does
        if saves or ContributionPlans.objects.filter(sacco=sacco, is_active=True).exists():
            out.append("SAVINGS")
        if saves or _has_loans(member, sacco):
            out.append("LOANS")
    if vehicles or set(roles) & {"RIDER", "OWNER", "CREW"}:
        out.append("VEHICLES")
    return out + ["STATEMENT", "NOTICES"]


def _has_loans(member, sacco):
    from saccos.committees import on_loans_committee

    return member.sacco_loans.exists() or member.loan_guarantees.exists() or on_loans_committee(member.user, sacco)


def _loan_counts(member, sacco):
    """What waits for this member under Loans: votes, and guarantees they were asked for."""
    from saccos.loans import votes_waiting
    from saccos.models import SaccoLoanGuarantors as G
    from saccos.models import SaccoLoans

    if not member:
        return {"votes": 0, "guarantees": 0}
    asked = G.objects.filter(member=member, status=G.Status.PENDING, loan__status=SaccoLoans.Status.PENDING_GUARANTORS).count()
    return {"votes": votes_waiting(member.user, sacco), "guarantees": asked}


def _funds(member):
    if not member:
        return []
    rows = SaccoContributions.objects.filter(member=member, status=PAID).order_by().values("narrative").annotate(s=Sum("amount"))
    by = {r["narrative"]: r["s"] or ZERO for r in rows}
    return [{"fund": k, "label": str(ContributionKind(k).label), "total": str(by[k])} for k in ContributionKind.values if k in by]


def _wallet(user):
    from payments.models import JambopayAccounts

    w = JambopayAccounts.personal(user)
    return {"status": w.status if w else "NONE", "account_number": w.account_number if w else None}


def _rides(user, roles):
    """Bolt-style rides, only while WaziPOS has them on (rides/services/access.py)."""
    if "RIDER" not in roles:
        return None
    try:
        from rides.models import Rider
        from rides.services.access import hailing_open
        from rides.services.desk import earnings

        if not hailing_open(user):
            return None
        rider = Rider.objects.filter(user=user).first()
        if rider is None:
            return {"status": "NONE", "online": False, "week_total": "0", "week_trips": 0}
        week = earnings(user, {})
        return {"status": rider.status, "online": rider.online, "week_total": week["total"], "week_trips": week["trips"]}
    except Exception:  # noqa: BLE001 - rides are an extra: the sacco page opens without them
        return None


def page(user, data):
    """MemberSacco {sacco}: the first screen. Bills and plans: MyBills and SaccoPage, members only."""
    sacco, member, people, vehicles = _ctx(user, data)
    roles = _roles(member, people, vehicles)
    dues = _my_dues(people, vehicles)
    funds = _funds(member)
    return {
        **sc._sacco_json(sacco), "my_roles": roles, "is_member": member is not None, "is_admin": sc.is_sacco_admin(user, sacco),
        "member": sc._member_json(member) if member else None, "sections": _sections(sacco, member, vehicles, roles),
        "funds": funds, "total_paid": str(sum((Decimal(f["total"]) for f in funds), ZERO)),
        "wallet": _wallet(user), "vehicles_count": len(vehicles), "bikes_only": bool(vehicles) and all(v.vehicle_type == BODA for v in vehicles),
        "dues": [d for d in dues if d["due"]], "dues_due": str(_dues_total(dues)), "rides": _rides(user, roles),
        "loans_waiting": _loan_counts(member, sacco), "on_loans_committee": member is not None and on_loans_committee(user, sacco),
    }


# ---------------------------------------------------------------- statement

def _day(raw, label):
    return sc._date(raw, label) if raw else None


def _dues_payments(user, sacco):
    from transport.models import SaccoSubscriptionPayment

    return SaccoSubscriptionPayment.objects.filter(owner=user, entity=sacco).select_related("sacco_subscription", "vehicle")


def _in_out(amount):
    return {"paid_in": str(max(amount, ZERO)), "paid_back": str(max(-amount, ZERO))}


def statement(user, data):
    """
    MyStatement {sacco, from?, to?}: what they paid the sacco and what it paid back (refunds), oldest
    first with a running total. Only money that arrived. Vehicle dues count when they paid them.
    Transaction fees are shown apart: they never reach the sacco.
    """
    sacco, member, _people_, _vehicles = _ctx(user, data)
    start, end = _day(data.get("from"), "From"), _day(data.get("to"), "To")
    if start and end and start > end:
        start, end = end, start
    entries = []
    if member:
        groups = {}
        for c in SaccoContributions.objects.filter(member=member, sacco=sacco, status=PAID).select_related(*sc._ROW).order_by("created"):
            groups.setdefault(sc._payment_key(c), []).append(c)
        for rows in groups.values():
            p = sc._group_json(rows)
            entries.append({
                "id": p["id"], "at": min(c.created for c in rows), "title": p["plan_title"] or p["purpose"] or p["narrative_label"],
                "detail": ", ".join(dict.fromkeys(s["title"] for s in p["shares"])) if len(p["shares"]) > 1 else str(p["narrative_label"]),
                "fund": rows[0].narrative if len({c.narrative for c in rows}) == 1 else "SEVERAL", "method": p["method"],
                "reference": p["reference"], "fee": Decimal(p["fee"]), "amount": Decimal(p["amount"]),
                "split": [(c.narrative, c.amount) for c in rows],
            })
    for d in _dues_payments(user, sacco).filter(status__in=DUES_PAID):
        reg = d.vehicle.registration if d.vehicle_id else ""
        entries.append({
            "id": str(d.pk), "at": d.created, "title": f"{getattr(d.sacco_subscription, 'title', None) or DUES_LABEL} {reg}".strip(),
            "detail": DUES_LABEL, "fund": "DUES", "method": "DUES", "reference": d.provider_reference_number or d.reference_number,
            "fee": ZERO, "amount": d.amount, "split": [("DUES", d.amount)],
        })
    entries.sort(key=lambda e: (e["at"], e["id"]))
    running, opening, lines, by_fund, fees = ZERO, ZERO, [], {}, ZERO
    for e in entries:
        on = timezone.localtime(e["at"]).date()
        if end and on > end:
            break
        running += e["amount"]
        if start and on < start:
            opening = running
            continue
        fees += e["fee"]
        for fund, amount in e.pop("split"):
            by_fund[fund] = by_fund.get(fund, ZERO) + amount
        amount = e.pop("amount")
        lines.append({**e, "at": e["at"].isoformat(), "fee": str(e["fee"]), "amount": str(amount), **_in_out(amount), "balance": str(running)})
    names = {**{k: str(ContributionKind(k).label) for k in ContributionKind.values}, "DUES": DUES_LABEL}
    return {
        "sacco": {"id": str(sacco.pk), "title": sacco.title, "registration_number": sc.ensure_profile(sacco).registration_number},
        "name": sc._name(user), "membership_number": member.membershipNumber if member else None,
        "from": start.isoformat() if start else None, "to": end.isoformat() if end else None,
        "opening": str(opening), "closing": str(running), "fees": str(fees),
        "paid_in": str(sum((Decimal(x["paid_in"]) for x in lines), ZERO)), "paid_back": str(sum((Decimal(x["paid_back"]) for x in lines), ZERO)),
        "by_fund": [{"fund": k, "label": names[k], "total": str(by_fund[k])} for k in names if k in by_fund], "lines": lines,
    }


# ---------------------------------------------------------------- vehicles

def _own_fares(user, vehicle, slots):
    """The fares this person may see: the whole vehicle's for its owner and crew; on a boda, only
    those paid to the rider's own wallet and the cash they recorded. None: none of them."""
    from transport.models import TicketPayment
    from transport.utils.fares import RIDER_WALLET_MARK

    qs = TicketPayment.objects.filter(vehicle=vehicle, entity_id=vehicle.entity_id)
    if vehicle.vehicle_type != BODA:
        return qs
    if not set(slots) & {"driver", "standby_driver"}:
        return None
    mine = Q(owner=user, payment_method__title__iexact="CASH")
    account = _wallet(user)["account_number"]
    if account:
        mark = f"{RIDER_WALLET_MARK} {account}"
        mine |= Q(description=mark) | Q(description__startswith=f"{mark} ")
    return qs.filter(mine)


def _between(qs, start, end):
    """created__date over the local days start..end, as an indexable range."""
    tz = timezone.get_current_timezone()
    first = timezone.make_aware(datetime.combine(start, time.min), tz)
    return qs.filter(created__gte=first, created__lt=timezone.make_aware(datetime.combine(end + timedelta(days=1), time.min), tz))


def vehicles(user, data):
    """MyVehicles {sacco}: the same shape as the crew desk's vehicles (transport/utils/console.py),
    with today's and this week's takings and the sacco's dues."""
    from transport.models import Trip
    from transport.utils.console import _wallet as vehicle_wallet
    from transport.utils.matatu import _totals, pay_details, trip_out

    _sacco, _member, people, mine = _ctx(user, data)
    ids = {p.pk for p in people}
    today = timezone.localdate()
    monday = today - timedelta(days=today.weekday())
    out = []
    for v in mine:
        slots = _slots(v, ids)
        fares = _own_fares(user, v, slots)
        trip = Trip.objects.filter(vehicle=v, is_active="true").select_related("route").order_by("-created").first()
        wallet = vehicle_wallet(v)
        holder = v.vehicle_type != BODA and (wallet.get("holder") or ("administrator" in slots and str(user.pk))) == str(user.pk)
        rider = v.driver.user if v.driver_id and v.driver.user_id else None
        out.append({
            "id": str(v.pk), "registration": v.registration, "title": v.title, "vehicle_type": v.vehicle_type,
            "make": v.vehicle_make, "model": v.vehicle_model, "service_scope": v.service_scope, "seats": v.seats,
            "is_active": v.is_active == "true", "my_roles": slots,
            "driver_name": sc._name(rider) if rider and rider.pk != user.pk else None,
            "current_trip": trip_out(trip),
            # Balance and payouts are the holder's alone; the others see only whether it has a wallet.
            "wallet": {**{k: wallet.get(k) for k in ("status", "account_number")}, "is_holder": holder},
            "pay": pay_details(v),
            "takings": {"today": _totals(_between(fares, today, today)), "week": _totals(_between(fares, monday, today))} if fares is not None else None,
            "dues": _dues(v, mine=_pays_dues(v, ids)) if v.is_active == "true" else [],
        })
    return out


def takings(user, data):
    """MyVehicleTakings {sacco, vehicle, from_date?, to_date?}: one vehicle's fares, today unless dates are given."""
    from transport.utils.matatu import LIST_LIMIT, _rows, _totals, payment_out

    _sacco, _member, people, mine = _ctx(user, data)
    vehicle = next((v for v in mine if str(v.pk) == str(data.get("vehicle") or "").lower()), None)
    fares = _own_fares(user, vehicle, _slots(vehicle, {p.pk for p in people})) if vehicle else None
    if fares is None:
        raise sc.SaccoError("You can't see this vehicle's takings")
    today = timezone.localdate()
    start = _day(data.get("from_date"), "From") or today
    end = _day(data.get("to_date"), "To") or max(today, start)
    if start > end:
        start, end = end, start
    fares = _between(fares, start, end)
    return {
        "vehicle": {"id": str(vehicle.pk), "registration": vehicle.registration}, "from_date": start.isoformat(), "to_date": end.isoformat(),
        "totals": _totals(fares), "payments": [payment_out(p) for p in _rows(fares)[:LIST_LIMIT]],
    }


# ---------------------------------------------------------------- notices

NOTICE_LIMIT = 60


def _messages(user, sacco):
    from broadcasts.models import Delivery

    rows = Delivery.objects.filter(user=user, broadcast__entity=sacco, hidden_at=None).select_related("broadcast").order_by("-created")[:NOTICE_LIMIT]
    return [{"id": f"message-{d.pk}", "kind": "MESSAGE", "title": d.broadcast.title, "body": " ".join(d.broadcast.body.split())[:240],
             "at": d.broadcast.sent_at or d.created, "unread": d.read_at is None, "message": str(d.pk), "section": None} for d in rows]


def _member_notices(member, sacco):
    from saccos.welfare import case_title

    out = []
    cases = SaccoWelfareCases.objects.filter(sacco=sacco, created__gte=member.created).select_related("member__user")
    for c in cases[:NOTICE_LIMIT]:
        out.append({"id": f"welfare-{c.pk}", "kind": "WELFARE", "title": case_title(c), "at": c.created, "section": "BILLS" if c.status == "OPEN" else None,
                    "body": f"Each member gives KES {c.amount_per_member:,.0f} by {c.due_on:%d %b %Y}." if c.status == "OPEN" else "This collection has closed."})
    lines = SaccoBillLines.objects.filter(member=member, bill__sacco=sacco, amount__gt=0).select_related("bill").order_by("-created")
    for line in lines[:NOTICE_LIMIT]:
        b = line.bill
        cancelled = b.status == SaccoBills.Status.CANCELLED
        out.append({"id": f"bill-{line.pk}", "kind": "BILL", "title": b.title, "at": b.updated if cancelled else line.created,
                    "body": f"Cancelled. {b.note}".strip() if cancelled else f"KES {line.amount:,.0f}, due {b.due_on:%d %b %Y}.",
                    "section": "BILLS" if b.status == SaccoBills.Status.OPEN else None})
    joined = set(PlanEnrollments.objects.filter(member=member, status=PlanEnrollments.Status.ACTIVE).values_list("plan_id", flat=True))
    for p in ContributionPlans.objects.filter(sacco=sacco, is_active=True, created__gte=member.created)[:NOTICE_LIMIT]:
        amount = f"KES {p.amount:,.0f} {str(p.get_frequency_display()).lower()}. " if p.amount else ""
        out.append({"id": f"plan-{p.pk}", "kind": "PLAN", "title": f"New plan: {p.title}", "at": p.created, "section": "SAVINGS",
                    "body": f"{amount}{'You are on it.' if p.pk in joined else 'You can join it.'}"})
    done = {"SUCCESS": "Paid to you", "FAILED": "Not paid", "REJECTED": "Declined", "CANCELLED": "Cancelled"}
    for r in SaccoRefunds.objects.filter(member=member, sacco=sacco).select_related("payout")[:NOTICE_LIMIT]:
        out.append({"id": f"refund-{r.pk}", "kind": "REFUND", "title": f"Refund of KES {r.amount:,.0f}", "at": r.created, "section": "STATEMENT",
                    "body": f"{r.get_fund_display()}: {done.get(str(r.payout.status), 'being processed').lower()}."})
    return out


def notices(user, data):
    """MyNotices {sacco}: what the sacco sent this person or asked of them, newest first."""
    sacco, member, _p, _v = _ctx(user, data)
    rows = _messages(user, sacco) + (_member_notices(member, sacco) if member else [])
    rows.sort(key=lambda n: n["at"], reverse=True)
    return [{"unread": False, "message": None, **n, "at": n["at"].isoformat()} for n in rows[:NOTICE_LIMIT]]
