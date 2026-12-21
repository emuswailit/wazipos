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
# added up and paid as ONE payout from WaziPOS's own collection account, where token payments land
# (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT, user rule 2026-12-12; the till only while it isn't set):
# payments.OrderPayouts, kind "network_earnings", released with an OTP from the JamboPay screen. People into their user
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


def _bounty(idem, kind, amount, en, note, paid_kes=None, bounties_so_far=Decimal("0")):
    """A bounty for the agent. Held for WaziPOS when the month's budget is used up, or when the bounties on
    this business would be more than the business itself paid for tokens (farming: buying tokens to earn more)."""
    if en.onboarded_by_id is not None:
        return None  # moved to another agent: bounties not yet earned are not paid (usage share follows the business)
    reason = ""
    if budget_left() < _q(amount):
        reason = "Monthly bounty budget reached: WaziPOS reviews it"
    elif paid_kes is not None and bounties_so_far + _q(amount) > paid_kes:
        reason = f"Bounty bigger than the KES {paid_kes:,.0f} of tokens the business paid for: WaziPOS reviews it"
    return earn(idem, kind, amount, user=en.agent.user, entity=en.entity, basis=amount, note=note,
                status=S.HELD if reason else S.PENDING, hold_reason=reason)


def _insiders(en):
    """User ids who must not pay for a business's tokens: its agent, the agent's field assistants, the super agent's admins."""
    from network.services import _superagent_admins

    ids = {en.agent.user_id} if en.agent_id and en.agent.user_id else set()
    ids |= set(nm.NetworkMembership.objects.filter(agent_id=en.agent_id, role="FIELD_ASSISTANT").values_list("user_id", flat=True))
    ids |= {u.pk for u in _superagent_admins(en.super_agent)}
    return ids


def _outside_paid_kes(en, insiders):
    """KES of tokens bought for the business by anyone outside the agent's network."""
    from billing.models import TokenLedger
    from billing.pricing import TOKEN_KES

    t = (TokenLedger.objects.filter(entity=en.entity, kind=TokenLedger.Kind.TOPUP).exclude(created_by_id__in=list(insiders))
         .aggregate(t=Sum("tokens"))["t"])
    return _q(_q(t) * Decimal(str(TOKEN_KES)))


INSIDER_FLAG = "Tokens bought by its agent, field assistant or super agent"


def _insider_paid(en, insiders):
    """Someone in the agent's network bought this business's tokens: flagged for WaziPOS (no bounty until cleared)."""
    from billing.models import TokenLedger

    if not TokenLedger.objects.filter(entity=en.entity, kind=TokenLedger.Kind.TOPUP, created_by_id__in=list(insiders)).exists():
        return False
    if INSIDER_FLAG not in (en.flags or []):
        en.flags = list(en.flags or []) + [INSIDER_FLAG]
        en.save(update_fields=["flags", "updated"])
    return True


# ---------------------------------------------------------------- facts about a business

def _orders(entity, since, until=None):
    """Customer payments the business processed (each metered against its tokens)."""
    from billing.models import TokenLedger

    qs = TokenLedger.objects.filter(entity=entity, kind__in=[TokenLedger.Kind.USAGE, TokenLedger.Kind.COVERED], created__gte=since)
    if until is not None:
        qs = qs.filter(created__lt=until)
    return qs.count()


def _paid_tokens(entity):
    """Tokens the business paid for, less tokens WaziPOS took back (negative adjustments: refunds, reversed payments)."""
    from billing.models import TokenLedger

    paid = _q(TokenLedger.objects.filter(entity=entity, kind=TokenLedger.Kind.TOPUP).aggregate(t=Sum("tokens"))["t"])
    taken = _q(TokenLedger.objects.filter(entity=entity, kind=TokenLedger.Kind.ADJUST, tokens__lt=0).aggregate(t=Sum("tokens"))["t"])
    return max(Decimal("0"), paid + taken)


USAGE_KINDS = (K.USAGE_SHARE, K.TIER_BONUS, K.OVERRIDE)


def _reverse_refunded(en, paid, stamp):
    """
    Tokens were refunded / taken back after commission was earned on them: the commission on the excess is
    taken back from whoever earned it, in proportion (a CLAWBACK earning, netted from the next payout).
    Returns the tokens reversed.
    """
    excess = _q(en.commissioned_tokens - paid)
    if excess <= 0 or en.commissioned_tokens <= 0:
        return Decimal("0")
    share = excess / en.commissioned_tokens
    rows = (nm.Earnings.objects.filter(entity=en.entity, kind__in=USAGE_KINDS).exclude(status=S.CANCELLED)
            .values("user_id", "super_agent_id").annotate(t=Sum("amount")))
    for r in rows:
        amount = _q((r["t"] or 0) * share)
        if amount > 0:
            earn(f"refund:{en.id}:{r['user_id'] or r['super_agent_id']}:{stamp}", K.CLAWBACK, -amount,
                 user=user_id_obj(r["user_id"]), super_agent=sa_obj(r["super_agent_id"]), entity=en.entity,
                 note=f"{en.entity.title}: {excess:,.0f} tokens refunded after commission was paid on them")
    return excess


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
    min_paid = _q(_setting("network.activation_min_paid_kes") or 0)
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
        insiders = _insiders(en)
        if _insider_paid(en, insiders):
            continue  # flagged: WaziPOS decides
        paid = _outside_paid_kes(en, insiders)
        if _orders(en.entity, en.onboarded_at, en.onboarded_at + window) >= need and paid >= min_paid:
            en.status, en.activated_at = ES.ACTIVE, now
            en.save(update_fields=["status", "activated_at", "updated"])
            _bounty(f"act:{en.id}", K.ACTIVATION, first, en, f"{en.entity.title} activated", paid_kes=paid)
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
    min_paid = _q(_setting("network.retention_min_paid_kes") or 0)
    n = 0
    working = _chain_cache()
    for en in nm.EntityNetwork.objects.filter(status=ES.ACTIVE, retained_at__isnull=True, onboarded_at__lte=now - timedelta(days=day)).select_related("entity", "agent__user")[:2000]:
        if not working(en.agent):
            continue  # waits until the agent is active again
        insiders = _insiders(en)
        if _insider_paid(en, insiders):
            continue  # flagged: WaziPOS decides
        paid = _outside_paid_kes(en, insiders)
        if _orders(en.entity, now - timedelta(days=30)) >= need and paid > 0 and paid >= min_paid and not en.flags:
            en.status, en.retained_at = ES.RETAINED, now
            en.save(update_fields=["status", "retained_at", "updated"])
            so_far = _q(nm.Earnings.objects.filter(entity=en.entity, kind=K.ACTIVATION).exclude(status=S.CANCELLED).aggregate(t=Sum("amount"))["t"])
            _bounty(f"ret:{en.id}", K.RETENTION, rest, en, f"{en.entity.title} still trading at day {day}", paid_kes=paid, bounties_so_far=so_far)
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
    return TokenLedger.objects.filter(entity_id__in=list(ids), kind__in=["USAGE", "COVERED"],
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
            reversed_tokens = _reverse_refunded(row, _paid_tokens(en.entity), stamp)
            if reversed_tokens > 0:
                row.commissioned_tokens = row.commissioned_tokens - reversed_tokens
                basis = Decimal("0")  # nothing new to commission while it is below what was refunded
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
        if _estate_payee(e.user) is not None:
            return ""  # WaziPOS (two admins) decided who receives it; their wallet is checked when paying
        m = live_membership(e.user)
        # Earned while working, paid only while everyone above them is active (ended roles are paid out).
        if m is not None and m.status != nm.NetworkMembership.Status.PENDING:
            problem = chain_problem(m)
            if problem:
                return problem
        missing = identity_missing(e.user)
        if missing:
            return "Finish: " + ", ".join(missing)
        if taxes_active() and e.amount > 0 and Decimal(str(_setting("network.wht_pct") or 0)) > 0 and not _payee(e.user)["kra_pin"]:
            return "Add your KRA PIN in My network (needed for your withholding tax certificate)"
        return ""
    sa = e.super_agent
    # A closed super agent is still paid what it earned before closing.
    if sa.status not in (nm.SuperAgentProfile.Status.APPROVED, nm.SuperAgentProfile.Status.CLOSED):
        return f"The super agent is {sa.get_status_display().lower()}"
    from payments.utils.entity_wallets import collection_wallet

    if collection_wallet(sa.entity) is None:
        return "Open the super agent's collection wallet"
    return ""


# ---------------------------------------------------------------- cycles

def _estate_payee(user):
    """The WaziPOS user receiving this member's unpaid earnings after their death or incapacity, or None."""
    m = nm.NetworkMembership.objects.filter(user=user, payout_to__isnull=False).select_related("payout_to").order_by("-created").first()
    return m.payout_to if m is not None else None


def current_cycle(now=None):
    now = now or timezone.now()
    c = nm.PayoutCycles.objects.filter(status=nm.PayoutCycles.Status.OPEN).order_by("starts").first()
    if c is None:
        c = nm.PayoutCycles.objects.create(starts=now, ends=now + timedelta(days=int(_setting("network.payout_cycle_days"))))
    return c


def _destination_row(cp, cycle):
    """The escrow payout for a cycle payout: to the payee's wallet (waits until it is open)."""
    from payments.models import OrderPayouts
    from payments.utils.order_payouts import entity_destination, user_destination

    if cp.user_id:
        from network.services import live_membership

        payee = _estate_payee(cp.user) or cp.user
        wallet, account = user_destination(payee)
        m = live_membership(cp.user)
        seller = m.super_agent.entity if m is not None else None
        kw = {"payee_user": payee, "user_account": account}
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
        note="Network earnings" if ok else "Waiting for the wallet to be opened", due_at=timezone.now(), **kw,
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
        vat_rate, vat = Decimal("0"), Decimal("0")
        if taxes_active() and kind == "s" and nm.SuperAgentProfile.objects.filter(pk=pid, vat_registered=True).exists():
            vat_rate = Decimal(str(_setting("network.vat_pct") or 0))
            vat = _q(total * vat_rate / Decimal("100")) if total > 0 else Decimal("0")
        with transaction.atomic():
            cp = nm.CyclePayouts.objects.create(cycle=cycle, amount=total - wht + vat, gross_amount=total, wht_rate=rate, wht_amount=wht,
                                                vat_rate=vat_rate, vat_amount=vat,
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


def taxes_active():
    from core.tax import active

    return active()


def withholding(gross):
    """(rate, tax) withheld from a payout: network.wht_pct of the gross, from network.wht_threshold_kes up.
    Nothing while taxes are silent (core/tax.py): what WaziPOS pays includes any withholding tax."""
    if not taxes_active():
        return Decimal("0"), Decimal("0")
    rate = Decimal(str(_setting("network.wht_pct") or 0))
    threshold = _q(_setting("network.wht_threshold_kes"))
    if gross <= 0 or rate <= 0 or gross < threshold:
        return Decimal("0"), Decimal("0")
    return rate, _q(gross * rate / Decimal("100"))


def run_daily(now=None):
    """Celery beat (daily): carried pay, activation, retention, usage, grace, then close the cycle when it's due.
    Each run is logged (NetworkRuns); WaziPOS admins are emailed when a step fails."""
    now = now or timezone.now()
    run = nm.NetworkRuns.objects.create()
    done, errors = {}, []

    def step(name, fn):
        try:
            done[name] = fn()
        except Exception as e:  # noqa: BLE001 - one step never stops the others
            log.exception("Network %s failed: %s", name, e)
            errors.append(f"{name}: {e}"[:300])

    def fa_sweep():
        from network.services import activate_if_ready

        for m in nm.NetworkMembership.objects.filter(role="FIELD_ASSISTANT", status="PENDING").select_related("user", "agent__user", "super_agent")[:500]:
            activate_if_ready(m)

    def grace():
        from network.services import enforce_grace

        return enforce_grace()

    step("carried", ingest_carried)
    step("activation", lambda: run_activation(now))
    step("retention", lambda: run_retention(now))
    step("usage", lambda: run_usage(now))
    step("grace", grace)
    step("field_assistants", fa_sweep)

    def payouts():
        cycle = current_cycle(now)
        return close_cycle(cycle, now) if now >= cycle.ends else "not due"

    step("payouts", payouts)
    step("failed_payouts", lambda: notice_failed_payouts(now))
    step("disputes", lambda: remind_disputes(now))
    step("id_photos", lambda: purge_old_id_photos(now))
    run.finished, run.ok = timezone.now(), not errors
    run.result = {k: (v if isinstance(v, (int, str, dict, list)) or v is None else str(v)) for k, v in done.items()}
    run.errors = errors
    run.save(update_fields=["finished", "ok", "result", "errors"])
    if errors:
        try:
            from network.services import _notify, _platform_admins

            _notify(_platform_admins(), "The daily agent-network job had errors", errors + ["See Admin → Super agents → Payouts."])
        except Exception:  # noqa: BLE001
            pass
    return done


def last_run():
    r = nm.NetworkRuns.objects.first()
    if r is None:
        return None
    return {"started": r.started.isoformat(), "finished": r.finished.isoformat() if r.finished else None, "ok": r.ok,
            "errors": r.errors, "result": r.result,
            "stale": (timezone.now() - r.started) > timedelta(hours=26)}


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
                "wht_rate": str(p.wht_rate), "vat_amount": str(p.vat_amount), "status": p.status, "paid_at": p.paid_at.isoformat() if p.paid_at else None,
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
                     "wht_rate": str(p.wht_rate), "wht": str(p.wht_amount), "vat": str(p.vat_amount), "net": str(p.amount), "status": p.get_status_display(),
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
    w.writerow(["Payout date", "Cycle end", "Gross (KES)", "Withholding tax %", "Tax withheld (KES)", "VAT added (KES)", "Paid (KES)", "Status", "Paid on"])
    for x in st["payouts"]:
        w.writerow([x["date"], x["cycle_end"], x["gross"], x["wht_rate"], x["wht"], x.get("vat", "0"), x["net"], x["status"], x["paid_at"] or ""])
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
                     "status": p.get_status_display(), "paid_at": p.paid_at.date().isoformat() if p.paid_at else None,
                     "remitted_at": p.wht_remitted_at.date().isoformat() if p.wht_remitted_at else None, "remittance_ref": p.wht_remittance_ref})
    paid = [r for r in rows if r["paid_at"]]

    def total(xs):
        return str(_q(sum((Decimal(r["wht"]) for r in xs), Decimal("0"))))

    return {"rows": rows, "total_wht": total(paid), "owed_to_kra": total([r for r in paid if not r["remitted_at"]]),
            "remitted": total([r for r in paid if r["remitted_at"]]), "missing_pins": sum(1 for r in rows if not r["kra_pin"])}


def mark_wht_remitted(admin, data):
    """MarkWhtRemitted {cycle, reference}: the tax withheld on the cycle's paid payouts was paid to KRA."""
    from network.services import NetworkError

    ref = str(data.get("reference") or "").strip()
    if not ref:
        raise NetworkError("Enter the KRA payment reference (iTax payment registration number)")
    n = nm.CyclePayouts.objects.filter(cycle_id=str(data.get("cycle") or ""), status=nm.CyclePayouts.Status.PAID, wht_amount__gt=0,
                                       wht_remitted_at__isnull=True).update(wht_remitted_at=timezone.now(), wht_remittance_ref=ref[:60])
    if not n:
        raise NetworkError("Nothing to mark: no paid payouts with tax still owed in this cycle")
    return {"marked": n}


# ---------------------------------------------------------------- what people who left still owe

def debts():
    """Payees whose earnings not yet paid add up below zero (clawbacks bigger than what they still earn),
    and who no longer earn: people who left, closed super agents. WaziPOS recovers or writes them off."""
    from django.db.models import Sum

    from network.services import _name

    out = []
    open_rows = nm.Earnings.objects.filter(status__in=[S.PENDING, S.HELD])
    for r in open_rows.exclude(user__isnull=True).values("user_id").annotate(t=Sum("amount")).filter(t__lt=0):
        m = nm.NetworkMembership.objects.filter(user_id=r["user_id"]).order_by("-created").select_related("user", "super_agent__entity").first()
        if m is None or m.status != nm.NetworkMembership.Status.ENDED:
            continue
        out.append({"user": str(r["user_id"]), "super_agent": None, "name": _name(m.user), "phone": m.user.phone,
                    "network": m.super_agent.entity.title, "owed": str(_q(-r["t"])), "left": m.ended_at.isoformat() if m.ended_at else None})
    for r in open_rows.exclude(super_agent__isnull=True).values("super_agent_id").annotate(t=Sum("amount")).filter(t__lt=0):
        p = nm.SuperAgentProfile.objects.select_related("entity").filter(pk=r["super_agent_id"], status=nm.SuperAgentProfile.Status.CLOSED).first()
        if p is None:
            continue
        out.append({"user": None, "super_agent": str(p.pk), "name": p.entity.title, "phone": None, "network": p.entity.title,
                    "owed": str(_q(-r["t"])), "left": p.reviewed_at.isoformat() if p.reviewed_at else None})
    return out


def write_off(admin, data):
    """WriteOffDebt {user | super_agent, note}: the open earnings (net below zero) are cancelled as written off."""
    from network.services import NetworkError

    note = str(data.get("note") or "").strip()
    if not note:
        raise NetworkError("Say why it is written off (or how it was recovered)")
    qs = nm.Earnings.objects.filter(status__in=[S.PENDING, S.HELD])
    if data.get("user"):
        qs = qs.filter(user_id=str(data["user"]))
    elif data.get("super_agent"):
        qs = qs.filter(super_agent_id=str(data["super_agent"]))
    else:
        raise NetworkError("Pick who")
    from django.db.models import Sum

    if (qs.aggregate(t=Sum("amount"))["t"] or 0) >= 0:
        raise NetworkError("They don't owe anything")
    n = qs.update(status=S.CANCELLED, hold_reason=f"Written off: {note}"[:200])
    return {"written_off": n}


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


# ---------------------------------------------------------------- how each super agent is doing (WaziPOS admins)

def performance():
    """Per super agent: people, businesses by stage, flags, what was earned and paid, and cost per trading business."""
    from django.db.models import Count, Sum

    rows = []
    for p in nm.SuperAgentProfile.objects.exclude(status__in=["DRAFT", "REJECTED"]).select_related("entity"):
        members = p.members.exclude(status="ENDED").values("role", "status").annotate(n=Count("id"))
        count = lambda role, status=None: sum(m["n"] for m in members if m["role"] == role and (status is None or m["status"] == status))  # noqa: E731
        biz = {r["status"]: r["n"] for r in p.network_entities.values("status").annotate(n=Count("id"))}
        flagged = p.network_entities.exclude(flags=[]).count()
        people = nm.Earnings.objects.filter(user__network_memberships__super_agent=p).exclude(status=S.CANCELLED).distinct()
        earned_people = _q(people.aggregate(t=Sum("amount"))["t"])
        earned_sa = _q(p.earnings.exclude(status=S.CANCELLED).aggregate(t=Sum("amount"))["t"])
        paid = _q(nm.CyclePayouts.objects.filter(status="PAID").filter(Q(super_agent=p) | Q(user__network_memberships__super_agent=p))
                  .distinct().aggregate(t=Sum("gross_amount"))["t"])
        trading = biz.get("ACTIVE", 0) + biz.get("RETAINED", 0)
        total = sum(biz.values())
        rows.append({
            "super_agent": str(p.pk), "title": p.entity.title, "status": p.status, "is_house": p.is_house,
            "agents": count("AGENT", "ACTIVE"), "field_assistants": count("FIELD_ASSISTANT", "ACTIVE"),
            "businesses": total, "onboarded": biz.get("ONBOARDED", 0), "active": biz.get("ACTIVE", 0), "retained": biz.get("RETAINED", 0),
            "lapsed": biz.get("LAPSED", 0), "clawed_back": biz.get("CLAWED_BACK", 0), "flagged": flagged,
            "activation_rate": round(100 * trading / total, 1) if total else None,
            "earned": str(earned_people + earned_sa), "paid": str(paid),
            "cost_per_trading_business": str(_q((earned_people + earned_sa) / trading)) if trading else None,
        })
    return sorted(rows, key=lambda r: -r["businesses"])


# ---------------------------------------------------------------- payouts that failed

def notice_failed_payouts(now=None):
    """Escrow payouts that failed for good (all retries used): marked FAILED here, payee and admins told once."""
    from network.services import _notify, _platform_admins, _superagent_admins

    now = now or timezone.now()
    n = 0
    qs = nm.CyclePayouts.objects.filter(status=nm.CyclePayouts.Status.DUE, order_payout__status="FAILED", failure_noticed_at__isnull=True)
    for cp in qs.select_related("user", "super_agent__entity", "order_payout")[:200]:
        cp.status, cp.failure_noticed_at = nm.CyclePayouts.Status.FAILED, now
        cp.save(update_fields=["status", "failure_noticed_at"])
        who = [cp.user] if cp.user_id else _superagent_admins(cp.super_agent)
        _notify(who, "Your network earnings payout failed", [
            f"KES {cp.amount:,.2f} could not be paid: {cp.order_payout.note or 'the wallet refused it'}.",
            "Check that your WaziPOS wallet is open and active. WaziPOS will retry it or add it to your next payout.",
        ], sms=True)
        n += 1
    if n:
        _notify(_platform_admins(), f"{n} network payout(s) failed", ["Retry them or return them to the next cycle: Admin → Super agents → Payouts."])
    return n


def failed_payouts():
    from network.services import _name

    out = []
    for cp in (nm.CyclePayouts.objects.filter(status=nm.CyclePayouts.Status.FAILED)
               .select_related("user", "super_agent__entity", "order_payout", "cycle")[:200]):
        out.append({"id": str(cp.id), "payee": _name(cp.user) if cp.user_id else cp.super_agent.entity.title,
                    "amount": str(cp.amount), "cycle_end": cp.cycle.ends.isoformat(),
                    "reason": cp.order_payout.note if cp.order_payout_id else "", "order_status": cp.order_payout.status if cp.order_payout_id else None,
                    "noticed": cp.failure_noticed_at.isoformat() if cp.failure_noticed_at else None})
    return out


def retry_failed_payout(admin, data):
    """RetryNetworkPayout {cycle_payout}: the escrow payout is tried again (it failed, so nothing was paid)."""
    from network.services import NetworkError
    from payments.utils.order_payouts import retry_payout

    cp = nm.CyclePayouts.objects.filter(id=str(data.get("cycle_payout") or ""), status=nm.CyclePayouts.Status.FAILED).select_related("order_payout").first()
    if cp is None or cp.order_payout_id is None:
        raise NetworkError("No failed payout")
    errs = retry_payout(str(cp.order_payout_id))
    if errs:
        raise NetworkError(errs[0])
    cp.status, cp.failure_noticed_at = nm.CyclePayouts.Status.DUE, None
    cp.save(update_fields=["status", "failure_noticed_at"])
    return {"retried": True}


def return_failed_payout(admin, data):
    """ReturnNetworkPayout {cycle_payout}: a failed payout's earnings go back into the next cycle; the escrow row is closed for good."""
    from network.services import NetworkError
    from payments.models import OrderPayouts

    cp = nm.CyclePayouts.objects.filter(id=str(data.get("cycle_payout") or ""), status=nm.CyclePayouts.Status.FAILED).first()
    if cp is None:
        raise NetworkError("No failed payout")
    with transaction.atomic():
        n = OrderPayouts.objects.filter(pk=cp.order_payout_id, status=OrderPayouts.Status.FAILED).update(
            note=RETURNED_NOTE, updated=timezone.now())
        if cp.order_payout_id and not n:
            raise NetworkError("The escrow payout is no longer failed (it may be retrying): refresh")
        cp.status = nm.CyclePayouts.Status.RETURNED
        cp.save(update_fields=["status"])
        back = nm.Earnings.objects.filter(payout=cp, status=S.PAYING).update(status=S.PENDING, payout=None, cycle=None, hold_reason="")
    return {"returned": back}


RETURNED_NOTE = "Returned to the network payout cycle: do not retry"


# ---------------------------------------------------------------- withholding tax statement (per payee, per year)

def wht_statement(year, *, user=None, super_agent=None):
    """Every payout to one payee in a year with the tax withheld and when WaziPOS paid it to KRA."""
    year = int(year)
    owner = {"user": user} if user is not None else {"super_agent": super_agent}
    rows = list(nm.CyclePayouts.objects.filter(**owner, status=nm.CyclePayouts.Status.PAID, paid_at__year=year)
                .select_related("cycle").order_by("paid_at"))
    payee = _payee(user, super_agent)
    total = lambda f: str(_q(sum((getattr(r, f) for r in rows), Decimal("0"))))  # noqa: E731
    return {"year": year, "payee": payee,
            "rows": [{"paid_at": r.paid_at.date().isoformat(), "cycle_end": r.cycle.ends.date().isoformat(), "gross": str(r.gross_amount),
                      "wht_rate": str(r.wht_rate), "wht": str(r.wht_amount), "net": str(r.amount),
                      "remitted_at": r.wht_remitted_at.date().isoformat() if r.wht_remitted_at else None,
                      "remittance_ref": r.wht_remittance_ref} for r in rows],
            "totals": {"gross": total("gross_amount"), "wht": total("wht_amount"), "net": total("amount")}}


def wht_statement_html(st):
    from django.utils.html import escape

    p = st["payee"]
    lines = "".join(
        f"<tr><td>{escape(r['paid_at'])}</td><td>{escape(r['cycle_end'])}</td><td class=n>{escape(r['gross'])}</td><td class=n>{escape(r['wht_rate'])}%</td>"
        f"<td class=n>{escape(r['wht'])}</td><td class=n>{escape(r['net'])}</td>"
        f"<td>{escape(r['remitted_at'] or 'not yet')}{(' · ' + escape(r['remittance_ref'])) if r['remittance_ref'] else ''}</td></tr>"
        for r in st["rows"]) or "<tr><td colspan=7>No payouts this year.</td></tr>"
    t = st["totals"]
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Withholding tax statement {st['year']}</title>
<style>body{{font-family:Arial,sans-serif;margin:32px;color:#111}}table{{border-collapse:collapse;width:100%;font-size:13px}}
td,th{{border:1px solid #ccc;padding:6px;text-align:left}}.n{{text-align:right}}small{{color:#555}}</style></head><body>
<h2>Withholding tax statement, {st['year']}</h2>
<p><b>From:</b> Wazipos Commercial Technologies (WaziPOS), the withholder<br>
<b>To:</b> {escape(p['name'])} ({escape(p['kind'])}) · KRA PIN {escape(p['kra_pin'] or 'not given')}</p>
<table><tr><th>Paid on</th><th>Cycle to</th><th class=n>Gross (KES)</th><th class=n>Rate</th><th class=n>Tax withheld (KES)</th><th class=n>Paid to you (KES)</th><th>Paid to KRA</th></tr>
{lines}
<tr><th colspan=2>Total</th><th class=n>{t['gross']}</th><th></th><th class=n>{t['wht']}</th><th class=n>{t['net']}</th><th></th></tr></table>
<p><small>This statement lists the tax WaziPOS withheld from your network earnings and paid to KRA. The official withholding
certificate is the one iTax issues when WaziPOS files the withholding return; ask WaziPOS for it if it hasn't reached you.
Print or save this page as PDF.</small></p></body></html>"""


# ---------------------------------------------------------------- disputes past their reply target

def remind_disputes(now=None):
    from network.services import _notify, _platform_admins

    now = now or timezone.now()
    days = int(_setting("network.dispute_reply_days") or 5)
    late = nm.Disputes.objects.filter(status=nm.Disputes.Status.OPEN, created__lt=now - timedelta(days=days)).filter(
        Q(last_reminded_at__isnull=True) | Q(last_reminded_at__lt=now - timedelta(hours=20)))
    rows = list(late.select_related("raised_by")[:50])
    if not rows:
        return 0
    from network.services import _name

    _notify(_platform_admins(), f"{len(rows)} network dispute(s) waiting over {days} days",
            [f"{d.get_kind_display()} from {_name(d.raised_by)}, raised {d.created:%d %b}" for d in rows[:15]]
            + ["Answer them under Admin → Super agents → Disputes."])
    nm.Disputes.objects.filter(pk__in=[d.pk for d in rows]).update(last_reminded_at=now)
    return len(rows)


# ---------------------------------------------------------------- data retention: ID photos of people who left

def purge_old_id_photos(now=None):
    """
    ID photos (UserDocuments, national ID) of people who left the agent network more than
    network.id_photo_retention_years ago, and who no longer need them anywhere on WaziPOS: no live
    network role, no business owned, no active job, no WaziPOS wallet, not WaziPOS staff. Files and rows
    are deleted (Data Protection Act: kept no longer than needed). They redo the photos if they come back.
    """
    from authentication.models import Entities, UserDocuments, Users
    from employees.models import Employees
    from payments.models import JambopayAccounts

    now = now or timezone.now()
    years = int(_setting("network.id_photo_retention_years") or 7)
    cutoff = now - timedelta(days=365 * years)
    left = (nm.NetworkMembership.objects.filter(status="ENDED", ended_at__lt=cutoff).values_list("user_id", flat=True).distinct())
    candidates = (Users.objects.filter(pk__in=list(left[:2000]), is_staff=False, is_superuser=False)
                  .exclude(pk__in=nm.NetworkMembership.objects.exclude(status="ENDED").values("user_id"))
                  .exclude(pk__in=nm.NetworkMembership.objects.filter(ended_at__gte=cutoff).values("user_id"))
                  .exclude(pk__in=Entities.objects.filter(owner__isnull=False).values("owner_id"))
                  .exclude(pk__in=Employees.objects.filter(is_active="true").values("user_id"))
                  .exclude(pk__in=JambopayAccounts.objects.filter(kind="PERSONAL").values("holder_id")))
    n = 0
    for doc in UserDocuments.objects.filter(owner_id__in=list(candidates.values_list("pk", flat=True)[:500]), document_type="NationalId")[:1000]:
        for f in (doc.document, doc.thumbnail):
            try:
                if f and f.name:
                    f.delete(save=False)
            except Exception as e:  # noqa: BLE001 - the row still goes
                log.warning("ID photo %s not deleted from storage: %s", doc.pk, e)
        doc.delete()
        n += 1
    return n
