# network/earnings.py — what the agent network earns, and paying it once per cycle.
#
# All rates live in authentication.SystemSettings (authentication/system_settings.py).
#
#   ACTIVATION   bounty × activation_first_pct, when a network business activates: approved (or
#                created by an agent), unflagged, and activation_min_orders customer payments within
#                activation_window_days of onboarding.
#   RETENTION    the rest of the bounty at retention_day, if it still trades (retention_min_orders in
#                the last 30 days) and has paid for tokens at least once. Otherwise it LAPSES.
#   USAGE_SHARE  agent: usage_share_y1_pct (year 1) / y2 (year 2) of the tokens the business actually
#                USES — capped by what it has paid for (gifted tokens earn nothing).
#   TIER_BONUS   agent: the tier's extra % of the same usage (tiers by active businesses).
#   OVERRIDE     super agent: override_pct of the same usage (the house super agent's stays in escrow).
#   SERVICE      agent: stocktake.agent_share_pct of a stock take paid in tokens.
#   FIELD_WORK   field assistant: days worked × rate on a paid stock take.
#   COMMISSION   agent commissions recorded before this plan (AgentCommissions), carried over.
#   CLAWBACK     negative: what a business found fake / duplicate / the agent's own had earned.
#
# Bounties and starter tokens past network.monthly_budget_kes in a month are HELD for review.
#
# CYCLES. Every network.payout_cycle_days (default 30) the open cycle closes: each payee's earnings
# that are clear (identity checks + wallet complete, membership active, business not flagged) are
# added up and paid as ONE payout from the escrow till (payments.OrderPayouts, kind
# "network_earnings", released with the till OTP like every escrow payout): people into their user
# wallet (else their payout account), super agents into their collection wallet (else their payout
# account). Totals under network.min_payout, and held earnings, carry to the next cycle.

import logging
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

from network import models as nm

log = logging.getLogger(__name__)

CENTS = Decimal("0.01")
K = nm.Earnings.Kind
S = nm.Earnings.Status
ES = nm.EntityNetwork.Status
ORDER_KIND = "network_earnings"


def _setting(key):
    from authentication.system_settings import get

    return get(key)


def _q(v):
    return Decimal(str(v or 0)).quantize(CENTS, rounding=ROUND_HALF_UP)


def earn(idem_key, kind, amount, *, user=None, super_agent=None, entity=None, basis=0, rate=0, note="", status=S.PENDING, hold_reason=""):
    """One earning, once per idem_key. Returns the row (or None when the amount is 0 / already there)."""
    amount = _q(amount)
    if amount == 0 or (user is None and super_agent is None):
        return None
    try:
        with transaction.atomic():
            return nm.Earnings.objects.create(
                idem_key=idem_key[:160], kind=kind, amount=amount, user=user, super_agent=super_agent, entity=entity,
                basis=_q(basis), rate=Decimal(str(rate or 0)).quantize(Decimal("0.001")), note=note[:300],
                status=status, hold_reason=hold_reason[:200],
            )
    except IntegrityError:
        return None


# ---------------------------------------------------------------- budget

def _month_start(now=None):
    now = timezone.localtime(now or timezone.now())
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def budget_spent(now=None):
    from billing.models import TokenLedger

    start = _month_start(now)
    bounties = nm.Earnings.objects.filter(kind__in=[K.ACTIVATION, K.RETENTION], created__gte=start).exclude(
        status=S.CANCELLED).aggregate(t=Sum("amount"))["t"] or Decimal("0")
    starters = TokenLedger.objects.filter(meter="STARTER", created__gte=start).aggregate(t=Sum("tokens"))["t"] or Decimal("0")
    return _q(bounties) + _q(starters)


def budget_left(now=None):
    return _q(_setting("network.monthly_budget_kes")) - budget_spent(now)


def _bounty(idem, kind, amount, en, note):
    if en.onboarded_by_id is not None:
        return None  # moved to another agent: bounties not yet earned are not paid (usage share follows the business)
    held = budget_left() < _q(amount)
    return earn(idem, kind, amount, user=en.agent.user, entity=en.entity, basis=amount, note=note,
                status=S.HELD if held else S.PENDING, hold_reason="Monthly bounty budget reached: WaziPOS reviews it" if held else "")


# ---------------------------------------------------------------- facts about a business

def _orders(entity, since, until=None):
    """Customer payments the business processed (each metered against its tokens)."""
    from billing.models import TokenLedger

    qs = TokenLedger.objects.filter(entity=entity, kind__in=[TokenLedger.Kind.USAGE, TokenLedger.Kind.TRIAL, TokenLedger.Kind.COVERED], created__gte=since)
    if until is not None:
        qs = qs.filter(created__lt=until)
    return qs.count()


def _paid_tokens(entity):
    from billing.models import TokenLedger

    return _q(TokenLedger.objects.filter(entity=entity, kind=TokenLedger.Kind.TOPUP).aggregate(t=Sum("tokens"))["t"])


def _approved(entity):
    from billing.services import approval_status

    return approval_status(entity) in (None, "APPROVED")


# ---------------------------------------------------------------- who may earn: only an active chain

def _chain_cache():
    """agent_id -> may earn (their membership active, super agent approved), looked up once per run."""
    from network.services import agent_chain_active

    cache = {}

    def ok(agent):
        if agent.pk not in cache:
            cache[agent.pk] = agent_chain_active(agent)
        return cache[agent.pk]
    return ok


# ---------------------------------------------------------------- activation and retention

def run_activation(now=None):
    now = now or timezone.now()
    bounty = _q(_setting("network.activation_bounty"))
    first = _q(bounty * _setting("network.activation_first_pct") / Decimal("100"))
    window = timedelta(days=int(_setting("network.activation_window_days")))
    need = int(_setting("network.activation_min_orders"))
    n = 0
    working = _chain_cache()
    for en in nm.EntityNetwork.objects.filter(status=ES.ONBOARDED).select_related("entity", "agent__user")[:2000]:
        if not working(en.agent):
            continue  # the bounty waits until the agent (and their super agent) is active again
        if en.flags or not _approved(en.entity):
            if now > en.onboarded_at + window + timedelta(days=60):
                en.status = ES.LAPSED
                en.save(update_fields=["status", "updated"])
            continue
        if _orders(en.entity, en.onboarded_at, en.onboarded_at + window) >= need:
            en.status, en.activated_at = ES.ACTIVE, now
            en.save(update_fields=["status", "activated_at", "updated"])
            _bounty(f"act:{en.id}", K.ACTIVATION, first, en, f"{en.entity.title} activated")
            n += 1
        elif now > en.onboarded_at + window:
            en.status = ES.LAPSED
            en.save(update_fields=["status", "updated"])
    return n


def run_retention(now=None):
    now = now or timezone.now()
    bounty = _q(_setting("network.activation_bounty"))
    rest = bounty - _q(bounty * _setting("network.activation_first_pct") / Decimal("100"))
    day = int(_setting("network.retention_day"))
    need = int(_setting("network.retention_min_orders"))
    n = 0
    working = _chain_cache()
    for en in nm.EntityNetwork.objects.filter(status=ES.ACTIVE, retained_at__isnull=True, onboarded_at__lte=now - timedelta(days=day)).select_related("entity", "agent__user")[:2000]:
        if not working(en.agent):
            continue  # waits until the agent is active again
        if _orders(en.entity, now - timedelta(days=30)) >= need and _paid_tokens(en.entity) > 0 and not en.flags:
            en.status, en.retained_at = ES.RETAINED, now
            en.save(update_fields=["status", "retained_at", "updated"])
            _bounty(f"ret:{en.id}", K.RETENTION, rest, en, f"{en.entity.title} still trading at day {day}")
            n += 1
        else:
            en.status = ES.LAPSED
            en.save(update_fields=["status", "updated"])
    return n


# ---------------------------------------------------------------- usage share, tier bonus, override

def agent_active_count(agent, now=None):
    from billing.models import TokenLedger

    now = now or timezone.now()
    ids = nm.EntityNetwork.objects.filter(agent=agent, status__in=[ES.ACTIVE, ES.RETAINED]).values_list("entity_id", flat=True)
    return TokenLedger.objects.filter(entity_id__in=list(ids), kind__in=["USAGE", "TRIAL", "COVERED"],
                                      created__gte=now - timedelta(days=30)).values("entity_id").distinct().count()


def agent_tier(agent, now=None):
    count = agent_active_count(agent, now)
    tier = None
    for t in sorted(_setting("network.tiers") or [], key=lambda x: x["min_active"]):
        if count >= int(t["min_active"]):
            tier = t
    return tier, count


def run_usage(now=None):
    """Usage share (agent), tier bonus (agent) and override (super agent) since the last run."""
    from billing.models import TokenLedger
    from billing.pricing import TOKEN_KES

    now = now or timezone.now()
    y1, y2 = _setting("network.usage_share_y1_pct"), _setting("network.usage_share_y2_pct")
    override = _setting("network.override_pct")
    tiers = {}
    n = 0
    working = _chain_cache()
    qs = nm.EntityNetwork.objects.filter(status__in=[ES.ACTIVE, ES.RETAINED]).select_related("entity", "agent__user", "super_agent")
    for en in qs[:5000]:
        if en.flags:
            continue
        since = en.usage_counted_to or en.onboarded_at
        used = -(TokenLedger.objects.filter(entity=en.entity, kind=TokenLedger.Kind.USAGE, created__gte=since, created__lt=now)
                 .aggregate(t=Sum("tokens"))["t"] or Decimal("0"))
        room = max(Decimal("0"), _paid_tokens(en.entity) - en.commissioned_tokens)
        basis = _q(min(_q(used), room))
        age = now - en.onboarded_at
        pct = y1 if age < timedelta(days=365) else (y2 if age < timedelta(days=730) else Decimal("0"))
        stamp = now.strftime("%Y%m%d%H%M")
        with transaction.atomic():
            row = nm.EntityNetwork.objects.select_for_update().get(pk=en.pk)
            row.usage_counted_to = now
            row.commissioned_tokens = row.commissioned_tokens + basis
            row.save(update_fields=["usage_counted_to", "commissioned_tokens", "updated"])
            if basis <= 0:
                continue
            kes = basis * Decimal(str(TOKEN_KES))
            agent_user = en.agent.user
            # Usage while the agent is off is counted (so it is never paid later) but earns nothing.
            if pct > 0 and agent_user is not None and working(en.agent):
                earn(f"use:{en.id}:{stamp}", K.USAGE_SHARE, kes * pct / 100, user=agent_user, entity=en.entity, basis=kes, rate=pct,
                     note=f"{pct}% of {basis:,.0f} tokens used by {en.entity.title}")
                if en.agent_id not in tiers:
                    tiers[en.agent_id] = agent_tier(en.agent, now)[0]
                tier = tiers[en.agent_id]
                if tier and Decimal(str(tier["bonus_pct"])) > 0:
                    bonus = Decimal(str(tier["bonus_pct"]))
                    earn(f"tier:{en.id}:{stamp}", K.TIER_BONUS, kes * bonus / 100, user=agent_user, entity=en.entity, basis=kes, rate=bonus,
                         note=f"{tier['name']} tier: +{bonus}% of {en.entity.title}'s usage")
            if override > 0 and not en.super_agent.is_house and en.super_agent.status == nm.SuperAgentProfile.Status.APPROVED:
                earn(f"ovr:{en.id}:{stamp}", K.OVERRIDE, kes * override / 100, super_agent=en.super_agent, entity=en.entity, basis=kes,
                     rate=override, note=f"{override}% of {en.entity.title}'s usage")
            n += 1
    return n


# ---------------------------------------------------------------- services and carried-over pay

def stock_take_paid_in_tokens(st):
    """A stock take paid with tokens: the agent's service share (field assistants are paid their days separately)."""
    if st.agent_id is None or st.agent.user_id is None:
        return None
    pct = _setting("stocktake.agent_share_pct")
    fee = _q(st.fee)
    return earn(f"svc:st:{st.id}", K.SERVICE, fee * pct / 100, user=st.agent.user, entity=st.entity, basis=fee, rate=pct,
                note=f"Stock take at {st.entity.title}")


def ingest_carried():
    """Agent commissions (AgentCommissions) and stocktaker pay (StockTakeAssignments) still owed become earnings."""
    from authentication.models import AgentCommissions
    from stocktakes.models import StockTakeAssignments

    n = 0
    for c in AgentCommissions.objects.filter(status="PENDING", amount__gt=0).select_related("agent__user", "entity")[:2000]:
        if c.agent.user_id and earn(f"ac:{c.id}", K.COMMISSION, c.amount, user=c.agent.user, entity=c.entity, basis=c.payment_amount,
                                    rate=c.percentage, note="Commission"):
            n += 1
    qs = StockTakeAssignments.objects.filter(payout_status="PENDING", days_worked__gt=0, stock_take__is_paid=True,
                                             stock_take__status__in=["SUBMITTED", "APPLIED"]).select_related("onboarder__user", "stock_take__entity")
    for a in qs[:2000]:
        if earn(f"st:{a.id}", K.FIELD_WORK, a.amount_due, user=a.onboarder.user, entity=a.stock_take.entity,
                note=f"{a.days_worked} day(s) counting at {a.stock_take.entity.title}"):
            n += 1
    return n


# ---------------------------------------------------------------- holds

def _hold_reason(e):
    """Why this earning can't be paid this cycle, or ''."""
    from network.services import chain_problem, identity_missing, live_membership

    if e.entity_id and nm.EntityNetwork.objects.filter(entity_id=e.entity_id).exclude(flags=[]).exists():
        return "The business is under review"
    if e.user_id:
        m = live_membership(e.user)
        # Earned while working, paid only while everyone above them is active (ended roles are paid out).
        if m is not None and m.status != nm.NetworkMembership.Status.PENDING:
            problem = chain_problem(m)
            if problem:
                return problem
        missing = identity_missing(e.user)
        if missing:
            return "Finish: " + ", ".join(missing)
        return ""
    sa = e.super_agent
    if sa.status != nm.SuperAgentProfile.Status.APPROVED:
        return f"The super agent is {sa.get_status_display().lower()}"
    from payments.utils.entity_wallets import collection_wallet

    if collection_wallet(sa.entity) is None:
        return "Open the super agent's collection wallet"
    return ""


# ---------------------------------------------------------------- cycles

def current_cycle(now=None):
    now = now or timezone.now()
    c = nm.PayoutCycles.objects.filter(status=nm.PayoutCycles.Status.OPEN).order_by("starts").first()
    if c is None:
        c = nm.PayoutCycles.objects.create(starts=now, ends=now + timedelta(days=int(_setting("network.payout_cycle_days"))))
    return c


def _destination_row(cp, cycle):
    """The escrow payout for a cycle payout: wallet first, else the payout account."""
    from payments.models import OrderPayouts
    from payments.utils.order_payouts import entity_destination, user_destination

    if cp.user_id:
        wallet, account = user_destination(cp.user)
        from network.services import live_membership

        m = live_membership(cp.user)
        seller = m.super_agent.entity if m is not None else None
        kw = {"payee_user": cp.user, "user_account": account}
    else:
        wallet, account = entity_destination(cp.super_agent.entity)
        seller = cp.super_agent.entity
        kw = {"payee_entity": cp.super_agent.entity, "entity_account": account}
    if seller is None:
        from network.services import house_super_agent

        h = house_super_agent()
        seller = h.entity if h else None
    if seller is None:
        return None
    ok = bool(wallet or account)
    return OrderPayouts.objects.create(
        payee_kind=OrderPayouts.PayeeKind.AGENT_COMMISSION, order_kind=ORDER_KIND, order_id=str(cp.id),
        order_reference=f"Network earnings to {cycle.ends:%d %b %Y}"[:64], seller=seller, wallet_number=wallet or "",
        gross_amount=cp.amount, commission_amount=0, amount=cp.amount,
        status=OrderPayouts.Status.DUE if ok else OrderPayouts.Status.NO_ACCOUNT,
        note="Network earnings" if ok else "Waiting for a wallet or payout account", due_at=timezone.now(), **kw,
    )


def close_cycle(cycle, now=None):
    """Add up each payee's clear earnings into one payout; the rest carries over."""
    now = now or timezone.now()
    minimum = _q(_setting("network.min_payout"))
    candidates = nm.Earnings.objects.filter(status__in=[S.PENDING, S.HELD], created__lt=cycle.ends).select_related(
        "user", "super_agent__entity")
    groups = {}
    for e in candidates:
        reason = _hold_reason(e)
        if reason:
            if e.status != S.HELD or e.hold_reason != reason[:200]:
                e.status, e.hold_reason = S.HELD, reason[:200]
                e.save(update_fields=["status", "hold_reason", "updated"])
            continue
        if e.status == S.HELD and e.hold_reason.startswith("Monthly bounty budget"):
            continue  # WaziPOS releases budget holds by hand
        groups.setdefault(("u", e.user_id) if e.user_id else ("s", e.super_agent_id), []).append(e)
    made = 0
    for (kind, pid), rows in groups.items():
        total = _q(sum((r.amount for r in rows), Decimal("0")))
        if total < minimum:
            nm.Earnings.objects.filter(pk__in=[r.pk for r in rows]).update(status=S.PENDING, hold_reason="")
            continue
        rate, wht = withholding(total)
        with transaction.atomic():
            cp = nm.CyclePayouts.objects.create(cycle=cycle, amount=total - wht, gross_amount=total, wht_rate=rate, wht_amount=wht,
                                                user_id=pid if kind == "u" else None, super_agent_id=pid if kind == "s" else None)
            row = _destination_row(cp, cycle)
            cp.order_payout = row
            cp.save(update_fields=["order_payout"])
            nm.Earnings.objects.filter(pk__in=[r.pk for r in rows]).update(status=S.PAYING, cycle=cycle, payout=cp, hold_reason="")
        made += 1
    cycle.status, cycle.closed_at = nm.PayoutCycles.Status.CLOSED, now
    cycle.save(update_fields=["status", "closed_at"])
    nm.PayoutCycles.objects.create(starts=cycle.ends, ends=cycle.ends + timedelta(days=int(_setting("network.payout_cycle_days"))))
    log.info("Network cycle %s closed: %s payout(s)", cycle.pk, made)
    return made


def withholding(gross):
    """(rate, tax) withheld from a payout: network.wht_pct of the gross, from network.wht_threshold_kes up."""
    rate = Decimal(str(_setting("network.wht_pct") or 0))
    threshold = _q(_setting("network.wht_threshold_kes"))
    if gross <= 0 or rate <= 0 or gross < threshold:
        return Decimal("0"), Decimal("0")
    return rate, _q(gross * rate / Decimal("100"))


def run_daily(now=None):
    """Celery beat (daily): carried pay, activation, retention, usage, then close the cycle when it's due."""
    now = now or timezone.now()
    done = {}
    for name, fn in (("carried", ingest_carried), ("activation", lambda: run_activation(now)),
                     ("retention", lambda: run_retention(now)), ("usage", lambda: run_usage(now))):
        try:
            done[name] = fn()
        except Exception as e:  # noqa: BLE001 - one step never stops the others
            log.exception("Network %s failed: %s", name, e)
    try:
        from network.services import enforce_grace

        done["grace"] = enforce_grace()
    except Exception as e:  # noqa: BLE001
        log.warning("Network grace sweep failed: %s", e)
    try:
        from network.services import activate_if_ready

        for m in nm.NetworkMembership.objects.filter(role="FIELD_ASSISTANT", status="PENDING").select_related("user", "agent__user", "super_agent")[:500]:
            activate_if_ready(m)
    except Exception as e:  # noqa: BLE001
        log.warning("Field assistant activation sweep failed: %s", e)
    cycle = current_cycle(now)
    if now >= cycle.ends:
        done["payouts"] = close_cycle(cycle, now)
    return done


def on_paid(row):
    """payments.collection_payouts.on_paid for kind network_earnings: the cycle payout and its earnings are paid."""
    from authentication.models import AgentCommissions
    from stocktakes.models import StockTakeAssignments

    cp = nm.CyclePayouts.objects.filter(pk=row.order_id).first()
    if cp is None:
        return
    now = row.paid_at or timezone.now()
    cp.status, cp.paid_at = nm.CyclePayouts.Status.PAID, now
    cp.save(update_fields=["status", "paid_at"])
    rows = list(cp.earnings.all())
    nm.Earnings.objects.filter(payout=cp).update(status=S.PAID)
    ac = [r.idem_key[3:] for r in rows if r.idem_key.startswith("ac:")]
    st = [r.idem_key[3:] for r in rows if r.idem_key.startswith("st:")]
    if ac:
        AgentCommissions.objects.filter(pk__in=ac, status="PENDING").update(status="PAID", paid_at=now)
    if st:
        StockTakeAssignments.objects.filter(pk__in=st, payout_status="PENDING").update(
            payout_status="PAID", paid_at=now, payout_reference=(row.psp_reference or row.reference_number or "")[:120])


# ---------------------------------------------------------------- clawback and releases (WaziPOS)

def clawback(admin, data):
    """ClawBack {entity_network, reason}: the business was fake / a duplicate / the agent's own."""
    from network.services import NetworkError

    en = nm.EntityNetwork.objects.select_related("entity", "agent__user", "super_agent").filter(id=str(data.get("entity_network") or "")).first()
    if en is None:
        raise NetworkError("Not found")
    reason = str(data.get("reason") or "").strip()
    if not reason:
        raise NetworkError("Say why")
    with transaction.atomic():
        en.status, en.note = ES.CLAWED_BACK, f"Clawed back: {reason}"[:300]
        en.save(update_fields=["status", "note", "updated"])
        rows = nm.Earnings.objects.filter(entity=en.entity).exclude(kind=K.CLAWBACK).exclude(status=S.CANCELLED)
        rows.filter(status__in=[S.PENDING, S.HELD]).update(status=S.CANCELLED, hold_reason=f"Clawed back: {reason}"[:200])
        for payee in rows.filter(status__in=[S.PAYING, S.PAID]).values("user_id", "super_agent_id").annotate(t=Sum("amount")):
            if payee["t"] and payee["t"] > 0:
                earn(f"claw:{en.id}:{payee['user_id'] or payee['super_agent_id']}", K.CLAWBACK, -payee["t"],
                     user=user_id_obj(payee["user_id"]), super_agent=sa_obj(payee["super_agent_id"]), entity=en.entity,
                     note=f"Clawback: {reason}")
    return en


def user_id_obj(uid):
    if not uid:
        return None
    from authentication.models import Users

    return Users.objects.filter(pk=uid).first()


def sa_obj(sid):
    return nm.SuperAgentProfile.objects.filter(pk=sid).first() if sid else None


def release_hold(admin, data):
    """ReleaseEarning {earning}: WaziPOS lets a held earning (e.g. over budget) go into the next payout."""
    from network.services import NetworkError

    e = nm.Earnings.objects.filter(id=str(data.get("earning") or ""), status=S.HELD).first()
    if e is None:
        raise NetworkError("No held earning")
    e.status, e.hold_reason = S.PENDING, ""
    e.note = (e.note + f" · released by {admin.email}")[:300]
    e.save(update_fields=["status", "hold_reason", "note", "updated"])
    return e


# ---------------------------------------------------------------- what people see

def earning_out(e):
    return {"id": str(e.id), "kind": e.kind, "kind_label": e.get_kind_display(), "amount": str(e.amount), "status": e.status,
            "status_label": e.get_status_display(), "hold_reason": e.hold_reason, "entity": e.entity.title if e.entity_id else "",
            "basis": str(e.basis), "rate": str(e.rate), "note": e.note, "created": e.created.isoformat(),
            "payee": (e.user.email if e.user_id else e.super_agent.entity.title)}


def summary(qs):
    """{totals, next_payout, recent[], payouts[]} for a set of earnings (a person's or a super agent's)."""
    cycle = current_cycle()
    totals = {s: str(_q(qs.filter(status=s).aggregate(t=Sum("amount"))["t"])) for s in (S.PENDING, S.HELD, S.PAYING, S.PAID)}
    by_kind = {row["kind"]: str(_q(row["t"])) for row in qs.exclude(status=S.CANCELLED).values("kind").annotate(t=Sum("amount"))}
    pay_ids = qs.exclude(payout__isnull=True).values_list("payout_id", flat=True).distinct()
    payouts = [{"id": str(p.id), "amount": str(p.amount), "gross_amount": str(p.gross_amount or p.amount), "wht_amount": str(p.wht_amount),
                "wht_rate": str(p.wht_rate), "status": p.status, "paid_at": p.paid_at.isoformat() if p.paid_at else None,
                "cycle_end": p.cycle.ends.isoformat()} for p in nm.CyclePayouts.objects.filter(pk__in=list(pay_ids)).select_related("cycle")[:24]]
    return {
        "totals": totals, "by_kind": by_kind,
        "next_payout": {"date": cycle.ends.isoformat(), "cycle_days": int(_setting("network.payout_cycle_days")),
                        "min_payout": str(_setting("network.min_payout"))},
        "recent": [earning_out(e) for e in qs.select_related("entity", "user", "super_agent__entity")[:200]],
        "payouts": payouts,
    }


# ---------------------------------------------------------------- statements and the tax report

def _period(data):
    """(start, end) dates from {from, to} (YYYY-MM-DD); default: the last 30 days."""
    from datetime import date

    def parse(v):
        try:
            return date.fromisoformat(str(v)[:10]) if v else None
        except ValueError:
            return None

    end = parse((data or {}).get("to")) or timezone.localdate()
    start = parse((data or {}).get("from")) or end - timedelta(days=30)
    if start > end:
        start, end = end, start
    if (end - start).days > 366:
        start = end - timedelta(days=366)
    return start, end


def _payee(user=None, super_agent=None):
    if super_agent is not None:
        return {"name": super_agent.entity.title, "kra_pin": super_agent.kra_pin or None, "kind": "Super agent"}
    from network.services import _name

    m = nm.NetworkMembership.objects.filter(user=user).order_by("-created").first()
    return {"name": _name(user), "kra_pin": (m.kra_pin if m else "") or None,
            "kind": m.get_role_display() if m else "Network member"}


def statement(data, *, user=None, super_agent=None):
    """An earnings statement for a period: every earning, every payout (gross, tax withheld, paid) and totals."""
    start, end = _period(data)
    rng = {"created__date__gte": start, "created__date__lte": end}
    owner = {"user": user} if user is not None else {"super_agent": super_agent}
    rows = list(nm.Earnings.objects.filter(**owner, **rng).exclude(status=S.CANCELLED).select_related("entity").order_by("created"))
    pays = list(nm.CyclePayouts.objects.filter(**owner, created__date__gte=start, created__date__lte=end).select_related("cycle").order_by("created"))

    def total(xs):
        return _q(sum((x for x in xs), Decimal("0")))

    paid = [p for p in pays if p.status == nm.CyclePayouts.Status.PAID]
    return {
        "payee": _payee(user, super_agent),
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "lines": [{"date": e.created.date().isoformat(), "kind": e.get_kind_display(), "business": e.entity.title if e.entity_id else "",
                   "note": e.note, "amount": str(e.amount), "status": e.get_status_display()} for e in rows],
        "payouts": [{"date": p.created.date().isoformat(), "cycle_end": p.cycle.ends.date().isoformat(), "gross": str(p.gross_amount or p.amount),
                     "wht_rate": str(p.wht_rate), "wht": str(p.wht_amount), "net": str(p.amount), "status": p.get_status_display(),
                     "paid_at": p.paid_at.date().isoformat() if p.paid_at else None} for p in pays],
        "totals": {
            "earned": str(total(e.amount for e in rows if e.amount > 0)),
            "clawed_back": str(total(-e.amount for e in rows if e.amount < 0)),
            "held": str(total(e.amount for e in rows if e.status == S.HELD)),
            "paid_gross": str(total(p.gross_amount or p.amount for p in paid)),
            "tax_withheld": str(total(p.wht_amount for p in paid)),
            "paid_net": str(total(p.amount for p in paid)),
        },
    }


def statement_csv(st):
    import csv
    import io

    f = io.StringIO()
    w = csv.writer(f)
    p = st["payee"]
    w.writerow(["WaziPOS agent network earnings statement"])
    w.writerow(["Payee", p["name"], p["kind"]])
    w.writerow(["KRA PIN", p["kra_pin"] or "not given"])
    w.writerow(["Period", st["period"]["from"], st["period"]["to"]])
    w.writerow([])
    w.writerow(["Date", "Earning", "Business", "Details", "Amount (KES)", "Status"])
    for x in st["lines"]:
        w.writerow([x["date"], x["kind"], x["business"], x["note"], x["amount"], x["status"]])
    w.writerow([])
    w.writerow(["Payout date", "Cycle end", "Gross (KES)", "Withholding tax %", "Tax withheld (KES)", "Paid (KES)", "Status", "Paid on"])
    for x in st["payouts"]:
        w.writerow([x["date"], x["cycle_end"], x["gross"], x["wht_rate"], x["wht"], x["net"], x["status"], x["paid_at"] or ""])
    w.writerow([])
    t = st["totals"]
    for label, key in (("Earned", "earned"), ("Clawed back", "clawed_back"), ("Held", "held"), ("Paid out (gross)", "paid_gross"),
                       ("Tax withheld", "tax_withheld"), ("Paid out (net)", "paid_net")):
        w.writerow([label, t[key]])
    return f.getvalue()


def wht_report(data):
    """Tax withheld per payee for a cycle (or a period of payouts), for filing on iTax."""
    from network.services import _name

    qs = nm.CyclePayouts.objects.select_related("user", "super_agent__entity", "cycle").filter(wht_amount__gt=0)
    if data.get("cycle"):
        qs = qs.filter(cycle_id=str(data["cycle"]))
    else:
        start, end = _period(data)
        qs = qs.filter(created__date__gte=start, created__date__lte=end)
    rows = []
    for p in qs.order_by("created"):
        payee = _payee(p.user, None) if p.user_id else _payee(None, p.super_agent)
        rows.append({"payee": payee["name"], "kind": payee["kind"], "kra_pin": payee["kra_pin"], "cycle_end": p.cycle.ends.date().isoformat(),
                     "gross": str(p.gross_amount), "wht_rate": str(p.wht_rate), "wht": str(p.wht_amount), "net": str(p.amount),
                     "status": p.get_status_display(), "paid_at": p.paid_at.date().isoformat() if p.paid_at else None})
    paid = [r for r in rows if r["paid_at"]]
    return {"rows": rows, "total_wht": str(_q(sum((Decimal(r["wht"]) for r in paid), Decimal("0")))),
            "missing_pins": sum(1 for r in rows if not r["kra_pin"])}


def wht_csv(rep):
    import csv
    import io

    f = io.StringIO()
    w = csv.writer(f)
    w.writerow(["Payee", "Kind", "KRA PIN", "Cycle end", "Gross (KES)", "Rate %", "Tax withheld (KES)", "Paid (KES)", "Status", "Paid on"])
    for r in rep["rows"]:
        w.writerow([r["payee"], r["kind"], r["kra_pin"] or "", r["cycle_end"], r["gross"], r["wht_rate"], r["wht"], r["net"], r["status"], r["paid_at"] or ""])
    w.writerow([])
    w.writerow(["Tax withheld on paid payouts", rep["total_wht"]])
    return f.getvalue()
