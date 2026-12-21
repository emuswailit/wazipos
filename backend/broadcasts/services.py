# broadcasts/services.py — business messages to staff and followers (see broadcasts/models.py).
#
# POST /api/v1/broadcasts/ {action}
#
# Everyone (customers, staff):
#   FindBusinesses {q?, type?}                 businesses to follow, with whether they're followed
#   Follow {entity, allow_push, allow_sms, allow_email, source?}   follow + consent (also a favourite)
#   Unfollow {entity}                          stop all messages; leaves favourites
#   FollowStatus {entity} · MyFollows
#   Inbox {page?, unread?, q?} · InboxMessage {id} (marks it read) · UnreadCount
#   MarkRead {ids?[] | all} · HideMessage {id} · ReportMessage {id, reason?, stop?}
# A business's admins (owner, administrator, super admins of the current business):
#   BroadcastHome                              audience sizes, SMS price, tokens, recent broadcasts
#   Broadcasts {status?} · BroadcastDetail {id}   results: reached / read / reported, per channel
#   AudiencePeople {q?, kind?}                 staff + followers to pick from (names only)
#   BroadcastProducts {q?}                     the business's products (SKUs) with pictures
#   SaveBroadcast {id?, title, body, send_push, send_sms, send_email, sms_text?, audience,
#                 selected_users[], products[] (SKU ids), link_url?, link_label?, remove_image?}
#                 + optional file "image" (multipart)
#   EstimateBroadcast {same as SaveBroadcast, or id}   who it would reach, SMS tokens
#   SendBroadcast {id, scheduled_for?}         now, or at a time (up to 90 days ahead)
#   UnscheduleBroadcast {id} · CopyBroadcast {id} · DeleteBroadcast {id} (drafts only)
#
# Who gets what:
#   staff (active employees + the business's admins): inbox + live/phone notification,
#       SMS and email when the broadcast uses them (work messages need no opt-in).
#   followers: inbox always (they follow); phone notification / SMS / email only for the
#       channels they consented to (Follow.allow_*). Stopped follows get nothing.
#   The sender is left out. Nobody sees another person's phone number or email.
# Costs: app notifications and email are free; SMS costs WaziPOS tokens per part per
#   person (billing pricing "BROADCAST_SMS"), charged when it goes out. Demo businesses
#   send to the inbox only (no SMS / email, nothing charged).

import json
from datetime import datetime, time, timedelta
from html import escape

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from authentication.models import Entities, Users
from broadcasts.models import Broadcast, Delivery, Follow
from utils.logging import create_log

NOT_FOLLOWABLE = ("Default", "Bank")
MAX_PER_DAY = 10  # broadcasts a business may send (or schedule) per day
MAX_SELECTED = 5000
MAX_SCHEDULE_DAYS = 90
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_PRODUCTS = 6
SMS_STOP_NOTE = " Stop: WaziPOS app > Following"
PAGE_SIZE = 30


# ---------------------------------------------------------------- small helpers

def _yes(v):
    return v is True or str(v).strip().lower() in ("true", "1", "yes", "on")


def _list(v):
    """A list from JSON (multipart sends strings) or a real list."""
    if v in (None, ""):
        return []
    if isinstance(v, (list, tuple)):
        return list(v)
    try:
        out = json.loads(v)
        return out if isinstance(out, list) else []
    except Exception:
        return [x for x in str(v).split(",") if x.strip()]


def _api_url():
    from authentication.utils.admin_users import API_URL

    return API_URL


def _abs(file_field):
    """An absolute URL for a stored file (emails and phones need the full address)."""
    try:
        url = file_field.url if file_field else None
    except Exception:
        return None
    if not url:
        return None
    return url if url.startswith("http") else f"{_api_url()}{url}"


def _name(user):
    if user is None:
        return ""
    parts = [str(getattr(user, a, "") or "").strip() for a in ("first_name", "last_name")]
    return " ".join(p for p in parts if p and p != "None").title() or "Someone"


def _logo(entity):
    try:
        logo = entity.logos.order_by("-created").first()
        return _abs(logo.logo) if logo else None
    except Exception:
        return None


def business_out(entity):
    return {
        "id": str(entity.id),
        "title": entity.title,
        "entity_type": entity.entity_type,
        "town": getattr(entity, "town", None),
        "logo": _logo(entity),
    }


def _is_demo(entity):
    return bool(getattr(entity, "is_demo", False))


# ---------------------------------------------------------------- who may send

def current_business(user):
    entity = getattr(user, "entity", None) if getattr(user, "entity_id", None) else None
    if entity is None or entity.entity_type in NOT_FOLLOWABLE:
        return None
    return entity


def can_send(user, entity):
    if entity is None or user is None:
        return False
    if getattr(user, "is_superuser", False):
        return True
    from core.notify import entity_admins

    return any(u.pk == user.pk for u in entity_admins(entity))


def sender_business(user):
    """(errors, entity) for a business-side action."""
    entity = current_business(user)
    if entity is None:
        return ["Switch to your business to send messages"], None
    if not can_send(user, entity):
        return ["Only the business's owner and admins send broadcasts"], None
    return [], entity


# ---------------------------------------------------------------- audience

def _staff_users(entity):
    from core.notify import entity_admins
    from employees.models import Employees

    people = {u.pk: u for u in entity_admins(entity)}
    for emp in Employees.objects.filter(entity=entity, is_active="true").select_related("user"):
        if emp.user_id and emp.user is not None:
            people.setdefault(emp.user_id, emp.user)
    return [u for u in people.values() if getattr(u, "is_active", True)]


def _active_follows(entity):
    return Follow.objects.filter(entity=entity, stopped_at__isnull=True).select_related("user")


def _has_phone(user):
    from core.utils import normalize_phone

    return bool(normalize_phone(str(getattr(user, "phone", "") or "")))


def _has_email(user):
    from authentication.utils.admin_users import has_real_email

    try:
        return has_real_email(user)
    except Exception:
        return False


def _has_device(user):
    token = getattr(user, "notification_token", None)
    return bool(token) and token != "None"


def pool(entity):
    """Everyone the business may message: {user_id: person}, staff first."""
    people = {}
    for u in _staff_users(entity):
        people[u.pk] = {"user": u, "reason": "STAFF", "push": True, "sms": True, "email": True}
    for f in _active_follows(entity):
        if f.user_id in people or not getattr(f.user, "is_active", True):
            continue
        people[f.user_id] = {"user": f.user, "reason": "FOLLOWER", "push": f.allow_push, "sms": f.allow_sms, "email": f.allow_email}
    return people


def recipients(b, sender=None):
    """The people a broadcast goes to, with the channels each may get."""
    people = pool(b.entity)
    if b.audience == Broadcast.Audience.STAFF:
        chosen = {k: v for k, v in people.items() if v["reason"] == "STAFF"}
    elif b.audience == Broadcast.Audience.FOLLOWERS:
        chosen = {k: v for k, v in people.items() if v["reason"] == "FOLLOWER"}
    elif b.audience == Broadcast.Audience.SELECTED:
        wanted = {str(x) for x in (b.selected_users or [])}
        chosen = {k: v for k, v in people.items() if str(k) in wanted}
    else:
        chosen = people
    sender_id = getattr(sender, "pk", None) or b.owner_id
    chosen.pop(sender_id, None)
    demo = _is_demo(b.entity)
    out = []
    for p in chosen.values():
        u = p["user"]
        out.append({
            **p,
            "push": bool(b.send_push and p["push"]),
            "sms": bool(b.send_sms and p["sms"] and not demo and _has_phone(u)),
            "email": bool(b.send_email and p["email"] and not demo and _has_email(u)),
        })
    return out


# ---------------------------------------------------------------- SMS wording and cost

def sms_message(b):
    text = (b.sms_text or "").strip() or f"{b.title}. {b.body}".strip()
    text = " ".join(text.split())
    prefix = f"{b.entity.title}: "
    room = 459 - len(prefix) - len(SMS_STOP_NOTE)
    if len(text) > room:
        text = text[: room - 3].rstrip() + "..."  # plain dots: "…" would force the costlier Unicode SMS
    return f"{prefix}{text}{SMS_STOP_NOTE}"


def sms_parts(text):
    """SMS parts: 160 / 153 per part in GSM-7, 70 / 67 when other characters are used."""
    n = len(text or "")
    if n == 0:
        return 0
    unicode = any(ord(c) > 127 for c in text)
    single, multi = (70, 67) if unicode else (160, 153)
    return 1 if n <= single else -(-n // multi)


def sms_price():
    from billing import pricing

    return pricing.SERVICES.get("BROADCAST_SMS", ("", 0))[1]


def estimate_for(b, sender=None):
    from billing import services as billing

    people = recipients(b, sender)
    parts = sms_parts(sms_message(b)) if b.send_sms else 0
    sms_people = sum(1 for p in people if p["sms"])
    units = sms_people * parts
    cost = billing.service_cost(b.entity, "BROADCAST_SMS") * units if units else 0
    return {
        "recipients": len(people),
        "staff": sum(1 for p in people if p["reason"] == "STAFF"),
        "followers": sum(1 for p in people if p["reason"] == "FOLLOWER"),
        "inbox": len(people),
        "push": sum(1 for p in people if p["push"]),
        "push_devices": sum(1 for p in people if p["push"] and _has_device(p["user"])),
        "sms": sms_people,
        "email": sum(1 for p in people if p["email"]),
        "sms_text": sms_message(b) if b.send_sms else "",
        "sms_parts": parts,
        "sms_tokens": str(cost),
        "token_problem": billing.service_problem(b.entity, "BROADCAST_SMS", units=units) if units else None,
        "demo": _is_demo(b.entity),
    }


# ---------------------------------------------------------------- output

def product_out(sku):
    p = sku.product
    img = None
    try:
        pi = p.product_images.order_by("created").first()
        if pi:
            img = _abs(pi.thumbnail) or _abs(pi.image)
    except Exception:
        img = None
    return {
        "sku": str(sku.id),
        "product": str(p.id),
        "title": sku.label,
        "price": str(sku.selling_price) if sku.selling_price is not None else None,
        "image": img,
    }


def broadcast_out(b, *, full=False):
    out = {
        "id": str(b.id),
        "title": b.title,
        "body": b.body if full else b.body[:160],
        "image": _abs(b.image),
        "products": b.products or [],
        "link_url": b.link_url,
        "link_label": b.link_label,
        "send_push": b.send_push,
        "send_sms": b.send_sms,
        "send_email": b.send_email,
        "sms_text": b.sms_text,
        "audience": b.audience,
        "audience_label": b.get_audience_display(),
        "selected_users": [str(x) for x in (b.selected_users or [])],
        "status": b.status,
        "status_label": b.get_status_display(),
        "scheduled_for": b.scheduled_for.isoformat() if b.scheduled_for else None,
        "sent_at": b.sent_at.isoformat() if b.sent_at else None,
        "created": b.created.isoformat(),
        "created_by": _name(b.owner),
        "sent_by": _name(b.sent_by) if b.sent_by_id else None,
        "note": b.note,
        "recipients_count": b.recipients_count,
        "push_count": b.push_count,
        "sms_count": b.sms_count,
        "email_count": b.email_count,
        "sms_parts": b.sms_parts,
        "tokens_charged": str(b.tokens_charged),
    }
    if b.status in (Broadcast.Status.SENT, Broadcast.Status.SENDING):
        agg = b.deliveries.aggregate(read=Count("id", filter=Q(read_at__isnull=False)), reported=Count("id", filter=Q(reported_at__isnull=False)))
        out["read_count"] = agg["read"]
        out["reported_count"] = agg["reported"]
    return out


def delivery_out(d, *, full=False):
    b = d.broadcast
    out = {
        "id": str(d.id),
        "title": b.title,
        "snippet": " ".join(b.body.split())[:140],
        "image": _abs(b.image) or next((p.get("image") for p in (b.products or []) if p.get("image")), None),
        "business": business_out(b.entity),
        "sent_at": (b.sent_at or d.created).isoformat(),
        "read": d.read_at is not None,
        "reason": d.reason,
        "products_count": len(b.products or []),
    }
    if full:
        out.update({
            "body": b.body,
            "products": b.products or [],
            "link_url": b.link_url,
            "link_label": b.link_label,
            "reported": d.reported_at is not None,
            "channels": {"push": d.pushed, "sms": d.sms_sent, "email": d.emailed},
        })
    return out


def follow_out(f):
    return {
        "business": business_out(f.entity),
        "following": f.stopped_at is None,
        "allow_push": f.allow_push,
        "allow_sms": f.allow_sms,
        "allow_email": f.allow_email,
        "since": (f.consented_at or f.created).isoformat(),
    }


# ---------------------------------------------------------------- following (customers)

def _followable(entity_id, user):
    from core.demo import can_see

    e = Entities.objects.filter(id=entity_id).first() if entity_id else None
    if e is None or e.entity_type in NOT_FOLLOWABLE or not can_see(e, user):
        return None
    return e


def follow(data, user):
    entity = _followable(data.get("entity"), user)
    if entity is None:
        return ["Business not found"], None
    push, sms, email = _yes(data.get("allow_push", True)), _yes(data.get("allow_sms")), _yes(data.get("allow_email"))
    if sms and not _has_phone(user):
        return ["Add your phone number to your profile to get SMS"], None
    if email and not _has_email(user):
        return ["Add your email address to your profile to get emails"], None
    now = timezone.now()
    with transaction.atomic():
        f, _ = Follow.objects.select_for_update().get_or_create(user=user, entity=entity)
        f.allow_push, f.allow_sms, f.allow_email = push, sms, email
        f.source = str(data.get("source") or f.source or "app")[:40]
        f.consented_at = now
        f.stopped_at = None
        f.save()
        user.favorite_entities.add(entity)
    create_log("info", f"Follow {user.pk} -> {entity.pk}: push={push} sms={sms} email={email}")
    return [], f


def unfollow(data, user):
    f = Follow.objects.filter(user=user, entity_id=data.get("entity")).select_related("entity").first()
    if f is None:
        return ["You don't follow this business"], None
    with transaction.atomic():
        if f.stopped_at is None:
            f.stopped_at = timezone.now()
            f.save(update_fields=["stopped_at", "updated"])
        user.favorite_entities.remove(f.entity)
    return [], f


def follow_status(data, user):
    f = Follow.objects.filter(user=user, entity_id=data.get("entity")).select_related("entity").first()
    if f is None:
        e = _followable(data.get("entity"), user)
        if e is None:
            return ["Business not found"], None
        return [], {"business": business_out(e), "following": False, "allow_push": True, "allow_sms": False, "allow_email": False, "since": None}
    return [], follow_out(f)


def my_follows(user):
    rows = Follow.objects.filter(user=user, stopped_at__isnull=True).select_related("entity")
    return sorted((follow_out(f) for f in rows), key=lambda r: r["business"]["title"].lower())


def find_businesses(data, user):
    from core.demo import viewer_is_demo

    q = str(data.get("q") or "").strip()
    qs = Entities.objects.exclude(entity_type__in=NOT_FOLLOWABLE).filter(is_demo=viewer_is_demo(user))
    if data.get("type"):
        qs = qs.filter(entity_type=data.get("type"))
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(town__icontains=q))
    rows = list(qs.order_by("title")[:40])
    following = set(Follow.objects.filter(user=user, entity__in=rows, stopped_at__isnull=True).values_list("entity_id", flat=True))
    return [{**business_out(e), "following": e.id in following} for e in rows]


def sync_from_favourites(user, entity_ids, added):
    """Users.favorite_entities changed outside this app (old Favourite buttons)."""
    if added:
        for eid in entity_ids:
            f, created = Follow.objects.get_or_create(user=user, entity_id=eid, defaults={"source": "favourite", "consented_at": timezone.now()})
            if not created and f.stopped_at is not None:
                f.stopped_at, f.consented_at, f.source = None, timezone.now(), "favourite"
                f.save(update_fields=["stopped_at", "consented_at", "source", "updated"])
    else:
        Follow.objects.filter(user=user, entity_id__in=list(entity_ids), stopped_at__isnull=True).update(stopped_at=timezone.now())


# ---------------------------------------------------------------- inbox (everyone)

def _inbox_qs(user):
    return (Delivery.objects.filter(user=user, hidden_at__isnull=True, broadcast__status=Broadcast.Status.SENT)
            .select_related("broadcast", "broadcast__entity"))


def inbox(data, user):
    qs = _inbox_qs(user)
    if _yes(data.get("unread")):
        qs = qs.filter(read_at__isnull=True)
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(broadcast__title__icontains=q) | Q(broadcast__body__icontains=q) | Q(broadcast__entity__title__icontains=q))
    if data.get("entity"):
        qs = qs.filter(broadcast__entity_id=data.get("entity"))
    try:
        page = max(1, int(data.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    start = (page - 1) * PAGE_SIZE
    rows = list(qs[start:start + PAGE_SIZE + 1])
    return {
        "messages": [delivery_out(d) for d in rows[:PAGE_SIZE]],
        "page": page,
        "has_more": len(rows) > PAGE_SIZE,
        "unread": unread_count(user),
    }


def unread_count(user):
    return _inbox_qs(user).filter(read_at__isnull=True).count()


def inbox_message(data, user):
    d = _inbox_qs(user).filter(id=data.get("id")).first() if data.get("id") else None
    if d is None:
        return ["Message not found"], None
    if d.read_at is None:
        d.read_at = timezone.now()
        d.save(update_fields=["read_at"])
    out = delivery_out(d, full=True)
    f = Follow.objects.filter(user=user, entity=d.broadcast.entity).first()
    out["follow"] = follow_out(f) if f else None
    out["unread"] = unread_count(user)
    return [], out


def mark_read(data, user):
    qs = _inbox_qs(user).filter(read_at__isnull=True)
    if not _yes(data.get("all")):
        qs = qs.filter(id__in=_list(data.get("ids")))
    Delivery.objects.filter(id__in=list(qs.values_list("id", flat=True))).update(read_at=timezone.now())
    return unread_count(user)


def hide_message(data, user):
    n = Delivery.objects.filter(user=user, id=data.get("id"), hidden_at__isnull=True).update(hidden_at=timezone.now())
    return [] if n else ["Message not found"]


def report_message(data, user):
    d = Delivery.objects.filter(user=user, id=data.get("id")).select_related("broadcast", "broadcast__entity").first()
    if d is None:
        return ["Message not found"], None
    d.reported_at = timezone.now()
    d.report_reason = str(data.get("reason") or "")[:200]
    d.save(update_fields=["reported_at", "report_reason"])
    create_log("warning", f"Broadcast {d.broadcast_id} from {d.broadcast.entity_id} reported by {user.pk}: {d.report_reason}")
    if _yes(data.get("stop", True)):
        unfollow({"entity": d.broadcast.entity_id}, user)
    return [], d


# ---------------------------------------------------------------- business side

def home(user, entity):
    from billing import services as billing

    people = pool(entity)
    staff = [p for p in people.values() if p["reason"] == "STAFF" and p["user"].pk != user.pk]
    followers = [p for p in people.values() if p["reason"] == "FOLLOWER"]
    try:
        balance = str(billing.wallet_for(entity).balance)
    except Exception:
        balance = None
    recent = Broadcast.objects.filter(entity=entity).select_related("owner", "sent_by")[:100]
    return {
        "business": business_out(entity),
        "audience": {
            "staff": len(staff),
            "followers": len(followers),
            "followers_push": sum(1 for p in followers if p["push"]),
            "followers_sms": sum(1 for p in followers if p["sms"]),
            "followers_email": sum(1 for p in followers if p["email"]),
        },
        "sms_price": str(sms_price()),
        "tokens": balance,
        "demo": _is_demo(entity),
        "limits": {"per_day": MAX_PER_DAY, "schedule_days": MAX_SCHEDULE_DAYS, "products": MAX_PRODUCTS, "title": 80, "body": 2000, "sms": 459},
        "broadcasts": [broadcast_out(b) for b in recent],
    }


def list_broadcasts(data, entity):
    qs = Broadcast.objects.filter(entity=entity).select_related("owner", "sent_by")
    if data.get("status"):
        qs = qs.filter(status=data.get("status"))
    return [broadcast_out(b) for b in qs[:200]]


def detail(data, entity):
    b = Broadcast.objects.filter(entity=entity, id=data.get("id")).select_related("owner", "sent_by").first()
    if b is None:
        return ["Broadcast not found"], None
    out = broadcast_out(b, full=True)
    rows = list(b.deliveries.select_related("user")[:1000])
    out["deliveries"] = sorted(
        (
            {
                "name": _name(d.user),
                "reason": d.reason,
                "read": d.read_at is not None,
                "read_at": d.read_at.isoformat() if d.read_at else None,
                "push": d.pushed,
                "sms": d.sms_sent,
                "email": d.emailed,
                "reported": d.reported_at is not None,
            }
            for d in rows
        ),
        key=lambda r: (r["read"], r["name"].lower()),
    )
    if b.status in (Broadcast.Status.DRAFT, Broadcast.Status.SCHEDULED, Broadcast.Status.FAILED):
        out["estimate"] = estimate_for(b)
    return [], out


def audience_people(data, user, entity):
    kind = str(data.get("kind") or "").upper()
    q = str(data.get("q") or "").strip().lower()
    out = []
    for uid, p in pool(entity).items():
        if uid == user.pk or (kind in ("STAFF", "FOLLOWER") and p["reason"] != kind):
            continue
        name = _name(p["user"])
        if q and q not in name.lower():
            continue
        u = p["user"]
        out.append({
            "id": str(uid),
            "name": name,
            "reason": p["reason"],
            # What this person can get from the business (consent + having a phone / email / the app).
            "push": bool(p["push"]),
            "has_app": _has_device(u),
            "sms": bool(p["sms"] and _has_phone(u)),
            "email": bool(p["email"] and _has_email(u)),
        })
    return sorted(out, key=lambda r: (r["reason"] != "STAFF", r["name"].lower()))


def products(data, entity):
    from products.models import StockKeepingUnit

    qs = StockKeepingUnit.objects.filter(entity=entity, is_active=True).select_related("product", "variant")
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(product__title__icontains=q) | Q(code__icontains=q))
    return [product_out(s) for s in qs.order_by("product__title")[:40]]


def _fill(b, data, files, entity):
    """Copy the editable fields from the request onto b. Returns errors."""
    errors = []
    title = str(data.get("title") or "").strip()
    body = str(data.get("body") or "").strip()
    if not title:
        errors.append("Give the message a title")
    elif len(title) > 80:
        errors.append("Keep the title within 80 characters")
    if not body:
        errors.append("Write the description")
    elif len(body) > 2000:
        errors.append("Keep the description within 2000 characters")
    b.title, b.body = title[:80], body[:2000]

    b.send_push = _yes(data.get("send_push", True))
    b.send_sms = _yes(data.get("send_sms"))
    b.send_email = _yes(data.get("send_email"))
    if not (b.send_push or b.send_sms or b.send_email):
        errors.append("Pick at least one way to send it: app notification, SMS or email")
    b.sms_text = str(data.get("sms_text") or "").strip()[:459]

    audience = str(data.get("audience") or Broadcast.Audience.FOLLOWERS).upper()
    if audience not in Broadcast.Audience.values:
        errors.append("Pick who gets it")
    b.audience = audience
    selected = [str(x) for x in _list(data.get("selected_users"))][:MAX_SELECTED]
    if audience == Broadcast.Audience.SELECTED:
        allowed = {str(k) for k in pool(entity)}
        selected = [x for x in selected if x in allowed]
        if not selected:
            errors.append("Pick at least one person")
    b.selected_users = selected if audience == Broadcast.Audience.SELECTED else []

    link = str(data.get("link_url") or "").strip()
    if link and not (link.startswith("https://") or link.startswith("http://") or link.startswith("/")):
        errors.append("The button link must start with https:// (or be an app path like /salons)")
    b.link_url = link[:300]
    b.link_label = str(data.get("link_label") or "").strip()[:40] if link else ""

    if "products" in data:
        from products.models import StockKeepingUnit

        ids = [str(x) for x in _list(data.get("products"))][:MAX_PRODUCTS]
        if ids:
            skus = {str(s.id): s for s in StockKeepingUnit.objects.filter(entity=entity, id__in=ids).select_related("product", "variant")}
            b.products = [product_out(skus[i]) for i in ids if i in skus]
        else:
            b.products = []

    img = files.get("image") if files else None
    if img is not None:
        ctype = str(getattr(img, "content_type", "") or "")
        if not ctype.startswith("image/"):
            errors.append("The picture must be an image (JPG or PNG)")
        elif img.size > MAX_IMAGE_BYTES:
            errors.append("The picture is too big (5 MB at most)")
        else:
            b.image = img
    elif _yes(data.get("remove_image")):
        b.image = None
    return errors


EDITABLE = (Broadcast.Status.DRAFT, Broadcast.Status.SCHEDULED, Broadcast.Status.FAILED)


def save(data, files, user, entity):
    if data.get("id"):
        b = Broadcast.objects.filter(entity=entity, id=data.get("id")).first()
        if b is None:
            return ["Broadcast not found"], None
        if b.status not in EDITABLE:
            return ["A sent message can't be changed; copy it to send a new one"], None
    else:
        b = Broadcast(entity=entity, owner=user)
    errors = _fill(b, data, files, entity)
    if errors:
        return errors, None
    if b.status == Broadcast.Status.FAILED:
        b.status, b.note = Broadcast.Status.DRAFT, ""
    b.save()
    return [], b


def estimate(data, files, user, entity):
    if data.get("id") and not data.get("title"):
        b = Broadcast.objects.filter(entity=entity, id=data.get("id")).first()
        if b is None:
            return ["Broadcast not found"], None
    else:
        b = Broadcast(entity=entity, owner=user)
        _fill(b, data, None, entity)  # an estimate never refuses: it shows what would happen
    return [], estimate_for(b, user)


def _day_bounds(when):
    local = timezone.localtime(when)
    start = timezone.make_aware(datetime.combine(local.date(), time.min), timezone.get_current_timezone())
    return start, start + timedelta(days=1)


def _sends_on(entity, when, exclude_id=None):
    start, end = _day_bounds(when)
    qs = Broadcast.objects.filter(entity=entity).filter(
        Q(status__in=[Broadcast.Status.SENT, Broadcast.Status.SENDING], sent_at__gte=start, sent_at__lt=end)
        | Q(status=Broadcast.Status.SCHEDULED, scheduled_for__gte=start, scheduled_for__lt=end)
    )
    if exclude_id:
        qs = qs.exclude(id=exclude_id)
    return qs.count()


def send(data, user, entity):
    b = Broadcast.objects.filter(entity=entity, id=data.get("id")).select_related("entity").first()
    if b is None:
        return ["Broadcast not found"], None
    if b.status not in EDITABLE:
        return ["This message has already gone out"], None
    now = timezone.now()
    when = None
    if data.get("scheduled_for"):
        when = parse_datetime(str(data.get("scheduled_for")))
        if when is None:
            return ["Pick a valid date and time"], None
        if timezone.is_naive(when):
            when = timezone.make_aware(when, timezone.get_current_timezone())
        if when < now + timedelta(minutes=1):
            return ["Pick a time in the future (or send it now)"], None
        if when > now + timedelta(days=MAX_SCHEDULE_DAYS):
            return [f"Schedule it within {MAX_SCHEDULE_DAYS} days"], None
    if _sends_on(entity, when or now, exclude_id=b.id) >= MAX_PER_DAY:
        return [f"A business can send {MAX_PER_DAY} broadcasts a day; pick another day"], None
    est = estimate_for(b, user)
    if est["recipients"] == 0:
        return ["No one to send it to yet: add staff, or ask customers to follow your business"], None
    if est["token_problem"]:
        return [est["token_problem"]], None

    b.sent_by = user
    b.note = ""
    if when:
        b.status, b.scheduled_for = Broadcast.Status.SCHEDULED, when
        b.save(update_fields=["status", "scheduled_for", "sent_by", "note", "updated"])
        create_log("info", f"Broadcast {b.pk} scheduled for {when.isoformat()} by {user.pk}")
        return [], b
    b.status, b.scheduled_for = Broadcast.Status.SENDING, None
    b.save(update_fields=["status", "scheduled_for", "sent_by", "note", "updated"])
    queue(b.pk)
    return [], b


def unschedule(data, user, entity):
    b = Broadcast.objects.filter(entity=entity, id=data.get("id"), status=Broadcast.Status.SCHEDULED).first()
    if b is None:
        return ["Only a scheduled message can be taken off the schedule"], None
    b.status, b.scheduled_for, b.cancelled_by = Broadcast.Status.DRAFT, None, user
    b.save(update_fields=["status", "scheduled_for", "cancelled_by", "updated"])
    return [], b


def copy(data, user, entity):
    src = Broadcast.objects.filter(entity=entity, id=data.get("id")).first()
    if src is None:
        return ["Broadcast not found"], None
    b = Broadcast.objects.create(
        entity=entity, owner=user, title=src.title, body=src.body, image=src.image.name if src.image else None,
        products=src.products, link_url=src.link_url, link_label=src.link_label, send_push=src.send_push,
        send_sms=src.send_sms, send_email=src.send_email, sms_text=src.sms_text, audience=src.audience,
        selected_users=src.selected_users,
    )
    return [], b


def delete(data, entity):
    n, _ = Broadcast.objects.filter(entity=entity, id=data.get("id"), status=Broadcast.Status.DRAFT).delete()
    return [] if n else ["Only drafts can be deleted (sent messages stay on record)"]


# ---------------------------------------------------------------- sending

def queue(pk):
    """Send after the transaction commits: Celery when it is up, else a background thread."""
    def go():
        try:
            from broadcasts.tasks import send_broadcast

            send_broadcast.delay(str(pk))
        except Exception as e:
            create_log("warning", f"Broadcast {pk}: Celery unavailable ({e}); sending on a thread")
            import threading

            from django.db import close_old_connections

            def run():
                try:
                    deliver(pk)
                finally:
                    close_old_connections()

            threading.Thread(target=run, daemon=True).start()

    transaction.on_commit(go)


def claim_due(now=None):
    """Scheduled broadcasts whose time has come, switched to SENDING (each claimed once)."""
    now = now or timezone.now()
    ids = []
    for pk in Broadcast.objects.filter(status=Broadcast.Status.SCHEDULED, scheduled_for__lte=now).values_list("id", flat=True)[:50]:
        if Broadcast.objects.filter(id=pk, status=Broadcast.Status.SCHEDULED).update(status=Broadcast.Status.SENDING):
            ids.append(pk)
    return ids


def stop_link(delivery):
    from django.core import signing

    token = signing.dumps({"d": str(delivery.id)}, salt="broadcast-stop")
    return f"{_api_url()}/api/v1/broadcasts/stop?t={token}"


def _email_html(b, delivery):
    from core.email_layout import branded_html, button, paragraph

    parts = [f"<p style='margin:0 0 6px;color:#6b7a99;font-size:12px'>From {escape(b.entity.title)}</p>"]
    img = _abs(b.image)
    if img:
        parts.append(f"<img src='{escape(img)}' alt='' style='width:100%;max-width:516px;border-radius:12px;margin:0 0 12px'>")
    parts.append(paragraph(b.body))
    for p in b.products or []:
        pic = f"<img src='{escape(p['image'])}' alt='' width='56' height='56' style='border-radius:8px;object-fit:cover'>" if p.get("image") else ""
        price = f"KES {escape(str(p['price']))}" if p.get("price") else ""
        parts.append(
            "<table role='presentation' style='width:100%;border:1px solid #e1e8f5;border-radius:10px;margin:0 0 8px'><tr>"
            f"<td style='padding:8px;width:64px'>{pic}</td><td style='padding:8px'><b>{escape(p.get('title') or '')}</b>"
            f"<div style='color:#2a6ff3'>{price}</div></td></tr></table>"
        )
    if b.link_url.startswith("http"):
        parts.append(button(b.link_label or "Open", b.link_url))
    if delivery.reason != "STAFF":
        parts.append(f"<p style='margin:14px 0 0;font-size:12px'><a href='{escape(stop_link(delivery))}' style='color:#6b7a99'>Stop messages from {escape(b.entity.title)}</a></p>")
    reason = "you work here" if delivery.reason == "STAFF" else f"you follow {b.entity.title} on WaziPOS"
    return branded_html(b.title, "".join(parts), f"You get this because {reason}.")


def _live(user_ids, b, deliveries_by_user):
    try:
        import uuid

        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        from notifications.consumers import alerts_group

        layer = get_channel_layer()
        if layer is None:
            return
        for uid in user_ids:
            d = deliveries_by_user[uid]
            alert = {
                "id": uuid.uuid4().hex,
                "title": f"{b.entity.title}: {b.title}",
                "body": " ".join(b.body.split())[:180],
                "lines": [b.body[:500]],
                "data": {"type": "broadcast", "message": str(d.id), "entity": str(b.entity_id)},
                "created": timezone.now().isoformat(),
            }
            async_to_sync(layer.group_send)(alerts_group(uid), {"type": "alert.created", "alert": alert})
            async_to_sync(layer.group_send)(alerts_group(uid), {"type": "inbox.updated", "message": str(d.id)})
    except Exception as e:
        create_log("error", f"Broadcast {b.pk} live alerts failed: {e}")


def deliver(pk):
    """Send one broadcast (status SENDING). Safe to call twice: deliveries are unique."""
    from billing import services as billing
    from core.notify import notify_entity
    from core.utils import send_email, send_push_notification, send_sms

    b = Broadcast.objects.filter(id=pk).select_related("entity", "owner", "sent_by").first()
    if b is None or b.status != Broadcast.Status.SENDING:
        return
    people = recipients(b, b.sent_by)
    text = sms_message(b) if b.send_sms else ""
    parts = sms_parts(text) if text else 0
    units = sum(1 for p in people if p["sms"]) * parts
    if units:
        problem = billing.service_problem(b.entity, "BROADCAST_SMS", units=units)
        if problem:
            b.status, b.note = Broadcast.Status.FAILED, problem[:300]
            b.save(update_fields=["status", "note", "updated"])
            notify_entity(b.entity, "Broadcast not sent", [f"“{b.title}” was not sent: {problem}"], email=True, push=True)
            return
    if not people:
        b.status, b.note = Broadcast.Status.FAILED, "No one to send it to"
        b.save(update_fields=["status", "note", "updated"])
        return

    Delivery.objects.bulk_create(
        [Delivery(broadcast=b, user=p["user"], reason=p["reason"]) for p in people], ignore_conflicts=True, batch_size=500
    )
    by_user = {d.user_id: d for d in Delivery.objects.filter(broadcast=b)}
    b.status, b.sent_at = Broadcast.Status.SENT, timezone.now()
    b.recipients_count = len(people)
    b.save(update_fields=["status", "sent_at", "recipients_count", "updated"])

    _live([p["user"].pk for p in people if p["push"]], b, by_user)

    push_n = sms_n = email_n = 0
    sms_ok_users = 0
    title = f"{b.entity.title}: {b.title}"[:120]
    body = " ".join(b.body.split())[:180]
    changed = []
    for p in people:
        u, d = p["user"], by_user.get(p["user"].pk)
        if d is None:
            continue
        if p["push"] and _has_device(u):
            try:
                errs, _ = send_push_notification(u.notification_token, title, body, {"type": "broadcast", "message": str(d.id)})
                d.pushed = not errs
            except Exception:
                d.pushed = False
            push_n += int(d.pushed)
        if p["sms"]:
            try:
                errs, _ = send_sms(str(u.phone), text)
                d.sms_sent = not errs
            except Exception:
                d.sms_sent = False
            if d.sms_sent:
                sms_n += 1
                sms_ok_users += 1
        if p["email"]:
            try:
                stop = f"\n\nStop messages: {stop_link(d)}" if d.reason != "STAFF" else ""
                errs, sent = send_email(to=u.email, subject=f"{b.entity.title} · {b.title}",
                                        body=f"{b.title}\n\n{b.body}{stop}", html_body=_email_html(b, d))
                d.emailed = bool(sent) and not errs
            except Exception:
                d.emailed = False
            email_n += int(d.emailed)
        changed.append(d)
    Delivery.objects.bulk_update(changed, ["pushed", "sms_sent", "emailed"], batch_size=500)

    charged = 0
    if sms_ok_users and parts:
        row = billing.charge_service(b.entity, "BROADCAST_SMS", reference=f"broadcast:{b.pk}", units=sms_ok_users * parts,
                                     note=f"Broadcast SMS: {sms_ok_users} people × {parts} part(s)")
        charged = abs(row.tokens) if row is not None else 0
    b.push_count, b.sms_count, b.email_count, b.sms_parts, b.tokens_charged = push_n, sms_n, email_n, parts, charged
    b.save(update_fields=["push_count", "sms_count", "email_count", "sms_parts", "tokens_charged", "updated"])
    create_log("info", f"Broadcast {b.pk} sent to {len(people)} (push {push_n}, sms {sms_n}, email {email_n}, tokens {charged})")


def _stop_delivery(token):
    from django.core import signing

    try:
        data = signing.loads(token, salt="broadcast-stop", max_age=60 * 60 * 24 * 365)
    except Exception:
        return None
    return Delivery.objects.filter(id=data.get("d")).select_related("broadcast__entity").first()


def stop_link_business(token):
    """The business a 'Stop messages' link is for (None when the link is bad)."""
    d = _stop_delivery(token)
    return d.broadcast.entity.title if d else None


def stop_from_email(token):
    """The signed 'Stop messages' link in a broadcast email. Returns (ok, business title)."""
    d = _stop_delivery(token)
    if d is None:
        return False, None
    entity = d.broadcast.entity
    Follow.objects.filter(user_id=d.user_id, entity=entity, stopped_at__isnull=True).update(
        stopped_at=timezone.now(), allow_email=False, allow_sms=False, allow_push=False
    )
    try:
        Users.objects.get(pk=d.user_id).favorite_entities.remove(entity)
    except Exception:
        pass
    return True, entity.title

