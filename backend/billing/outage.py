# billing/outage.py — a business out of tokens: its employees' devices, and getting them back.
#
# User rule (2026-12-30). Without tokens every employee's app says "Contact your administrator" and
# can only make cash sales kept on that device (billing.services.can_work_offline). The owner and
# administrator hear what is waiting on staff devices and are reminded to buy tokens. The moment
# tokens arrive every connected device is told over ws/billing/tokens/ and sends what it holds;
# devices without internet do so when they reconnect.
#
# What a device holds is what it last reported (UserSessions.unsent_*, ReportUnsentWork).

from datetime import timedelta

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from utils.logging import create_log

# A device without internet doesn't hear that tokens were bought: its sales up to this long after
# the outage are still taken (the app stops offline work after a day: utils/offlineGuard.ts).
GRACE = timedelta(hours=24)
CLOCK_SLACK = timedelta(minutes=10)
DEVICE_DAYS = 60
ONLINE_MINUTES = 10  # apps without the live link: online if they called the server this recently
LINK_SECONDS = 90  # a live link is renewed by the app's ping every 30 s


def is_employee(user, entity):
    """On the business's staff list, and not its owner or administrator. Not decided by role: shop
    staff often hold the shop's SuperAdmin role."""
    if entity is None or not getattr(user, "pk", None) or getattr(user, "is_superuser", False):
        return False
    if user.pk in (getattr(entity, "owner_id", None), getattr(entity, "administrator_id", None)):
        return False
    from employees.models import Employees

    return Employees.objects.filter(entity=entity, user=user, is_active="true").exists()


def out_of_tokens(entity):
    """Selling is paused because the tokens ran out (not because WaziPOS deactivated the business)."""
    if entity is None or getattr(entity, "is_active", True) is False:
        return False
    from billing.services import can_operate

    return not can_operate(entity)[0]


def was_out(entity, made_at=None):
    """Was the business out of tokens when this was made, or within GRACE before? From the ledger."""
    from billing import pricing
    from billing.models import TokenLedger

    now = timezone.now()
    at = made_at
    if isinstance(at, str):
        try:
            at = parse_datetime(at)
        except ValueError:
            at = None
    if at is None:
        at = now
    if timezone.is_naive(at):
        at = timezone.make_aware(at)
    at = min(at, now)
    start, end = at - GRACE, at + CLOCK_SLACK
    rows = TokenLedger.objects.filter(entity=entity)
    first_topup = rows.filter(kind=TokenLedger.Kind.TOPUP).order_by("created").values_list("created", flat=True).first()

    def out(balance, when):
        overdraft = pricing.OVERDRAFT_TOKENS if first_topup and first_topup <= when else 0
        return balance <= 0 and not balance > -overdraft

    before = rows.filter(created__lte=start).order_by("-created").values_list("balance_after", flat=True).first()
    if out(before if before is not None else 0, start):
        return True
    return any(out(b, c) for b, c in rows.filter(created__gt=start, created__lte=end).values_list("balance_after", "created"))


# ---------------------------------------------------------------- what waits on staff devices

def _link_key(session_id):
    return f"tokens-link:{session_id}"


def link_up(session_id, channel):
    """The device is connected (on connecting and on every ping). True when it wasn't before."""
    before = cache.get(_link_key(session_id))
    cache.set(_link_key(session_id), {"up": channel}, timeout=LINK_SECONDS)
    return not (before and before.get("up"))


def link_down(session_id, channel):
    """The connection closed, unless another tab of the same sign-in holds it."""
    held = cache.get(_link_key(session_id))
    if held and held.get("up") not in (None, channel):
        return
    cache.set(_link_key(session_id), {"left": timezone.now()}, timeout=ONLINE_MINUTES * 60)


def _online(sessions):
    """Ids of the sessions whose device is online now."""
    now = timezone.now()
    links = cache.get_many([_link_key(s.pk) for s in sessions])
    out = set()
    for s in sessions:
        if s.ended_at is not None:
            continue
        link = links.get(_link_key(s.pk)) or {}
        since = max(now - timedelta(minutes=ONLINE_MINUTES), link.get("left") or now - timedelta(days=1))
        if link.get("up") or (s.last_seen_at is not None and s.last_seen_at > since):
            out.add(s.pk)
    return out


def online_devices(entity):
    """Every device online now of the people working in this business: owner, administrator, employees."""
    from authentication.models import UserSessions
    from authentication.utils.sessions import describe
    from employees.models import Employees

    roles = {e.user_id: str(getattr(e.designation, "title", "") or "")
             for e in Employees.objects.filter(entity=entity, is_active="true").select_related("designation")}
    if getattr(entity, "administrator_id", None):
        roles[entity.administrator_id] = "Administrator"
    roles[entity.owner_id] = "Owner"
    # user__entity: signed in, but working in another business, is not connected to this one.
    rows = list(UserSessions.objects.filter(user_id__in=list(roles), user__entity=entity, ended_at__isnull=True)
                .select_related("user").order_by("-created"))
    online = _online(rows)
    return [{
        "id": str(s.pk), "name": person(s.user), "role": roles[s.user_id], "device": describe(s), "source": s.source,
        "signed_in_at": s.created.isoformat(),
        "waiting": s.unsent_total if s.unsent_total and s.unsent_entity_id == entity.pk else 0,
    } for s in rows if s.pk in online]


def waiting_devices(entity):
    """Employees' devices whose latest report says they hold unsent work for this business."""
    from authentication.models import UserSessions
    from authentication.utils.sessions import describe
    from employees.models import Employees

    skip = {getattr(entity, "owner_id", None), getattr(entity, "administrator_id", None)}
    ids = [u for u in Employees.objects.filter(entity=entity).values_list("user_id", flat=True) if u not in skip]
    if not ids:
        return []
    seen, out = set(), []
    since = timezone.now() - timedelta(days=DEVICE_DAYS)
    rows = list(UserSessions.objects.filter(user_id__in=ids, unsent_reported_at__isnull=False, created__gte=since)
                .select_related("user").order_by("-unsent_reported_at"))
    connected = _online(rows)
    for s in rows:
        key = (s.user_id, s.device_id or s.user_agent)  # the same device signed in again: its latest report
        if key in seen:
            continue
        seen.add(key)
        if not s.unsent_total or s.unsent_entity_id != entity.pk:
            continue
        out.append({
            "id": str(s.pk), "name": person(s.user), "device": describe(s), "total": s.unsent_total,
            "items": s.unsent_items or [], "reported_at": s.unsent_reported_at.isoformat(),
            "online": s.pk in connected, "signed_out": s.ended_at is not None,
        })
    return out


def person(user):
    n = " ".join(x for x in (getattr(user, "first_name", ""), getattr(user, "last_name", "")) if x).strip().title()
    return n or "A staff member"


def _what(items):
    return ", ".join(f"{i.get('count')} {i.get('label') or i.get('key') or 'items'}" for i in items if i.get("count")) or "unsent work"


def remind(entity):
    """Owner and administrator: what waits on staff devices; buy tokens to receive it. Once a day."""
    if not out_of_tokens(entity):
        return False
    devices = waiting_devices(entity)
    if not devices or not cache.add(f"tokens-waiting:{entity.pk}", 1, timeout=int(timedelta(hours=23).total_seconds())):
        return False
    from billing.services import _name
    from core.notify import deliver_to_users, later

    total = sum(d["total"] for d in devices)
    people = {u.pk: u for u in (entity.owner, getattr(entity, "administrator", None)) if u is not None}
    lines = [
        f"{_name(entity)} is out of WaziPOS tokens, and {total} record{'' if total == 1 else 's'} "
        f"{'is' if total == 1 else 'are'} waiting on staff devices.",
        *[f"{d['name']} ({d['device']}): {_what(d['items'])}." for d in devices[:20]],
        "Buy tokens in the app (Billing). Connected devices then send everything by themselves; "
        "the others send it when they are back online.",
    ]
    later(lambda: deliver_to_users(
        list(people.values()), f"{_name(entity)}: buy tokens to receive {total} waiting record{'' if total == 1 else 's'}",
        lines, email=True, push=True, data={"type": "billing"},
    ))
    return True


def remind_daily():
    from authentication.models import Entities, UserSessions

    ids = UserSessions.objects.filter(unsent_total__gt=0, unsent_entity__isnull=False).values_list("unsent_entity_id", flat=True).distinct()
    for entity in Entities.objects.filter(pk__in=list(ids)):
        try:
            remind(entity)
        except Exception as e:  # noqa: BLE001 — one business must not stop the rest
            create_log("error", f"Waiting-work reminder for {entity.pk} failed: {e}")


# ---------------------------------------------------------------- live (ws/billing/tokens/)

def staff_group(entity_id):
    return f"tokens-staff-{entity_id}"


def admin_group(entity_id):
    return f"tokens-admin-{entity_id}"


def watches(user, entity):
    """Sees the devices online and what waits on staff devices: the owner and the administrator."""
    return entity is not None and user.pk in (entity.owner_id, getattr(entity, "administrator_id", None))


def tokens_state(user_id, with_devices):
    from authentication.models import Users
    from billing.services import can_operate

    user = Users.objects.select_related("entity").filter(pk=user_id).first()
    entity = getattr(user, "entity", None)
    if entity is None:
        return None
    out = {"event": "tokens", "entity": str(entity.pk), "can_operate": can_operate(entity)[0]}
    if with_devices:
        out["devices"] = waiting_devices(entity)
        out["online"] = online_devices(entity)
    return out


def _send(group, kind):
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        layer = get_channel_layer()
        if layer is not None:
            async_to_sync(layer.group_send)(group, {"type": kind})
    except Exception as e:  # noqa: BLE001 — live news must never break a payment or a report
        create_log("error", f"Tokens live update failed: {e}")


def _ledger_saved(sender, instance, created, **kwargs):
    """Tokens in, or just run out: every connected device of the business hears it at once."""
    if not created or kwargs.get("raw") or not (instance.tokens > 0 or instance.balance_after <= 0):
        return
    entity_id = instance.entity_id
    transaction.on_commit(lambda: _send(staff_group(entity_id), "tokens.changed"))


def _session_saved(sender, instance, created, update_fields=None, **kwargs):
    """A device reported what it holds unsent."""
    if created or not update_fields or "unsent_total" not in update_fields or instance.unsent_entity_id is None:
        return
    entity_id, total, user_id = instance.unsent_entity_id, instance.unsent_total, instance.user_id

    def run():
        _send(admin_group(entity_id), "tokens.changed")
        if not total:
            return
        try:
            from authentication.models import Entities, Users

            entity = Entities.objects.filter(pk=entity_id).first()
            if is_employee(Users.objects.filter(pk=user_id).first(), entity):
                remind(entity)
        except Exception as e:  # noqa: BLE001 — the report itself is saved
            create_log("error", f"Waiting-work reminder for {entity_id} failed: {e}")

    transaction.on_commit(run)


def connect_signals():
    from django.apps import apps
    from django.db.models.signals import post_save

    post_save.connect(_ledger_saved, sender=apps.get_model("billing.TokenLedger"), dispatch_uid="tokens-live-ledger")
    post_save.connect(_session_saved, sender=apps.get_model("authentication.UserSessions"), dispatch_uid="tokens-live-unsent")
