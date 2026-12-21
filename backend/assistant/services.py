# assistant/services.py — the WaziPOS AI page's actions (POST /api/v1/assistant/ {action, ...}).
#
#   GetAssistantHome    tiers and prices, the business's token balance, free questions left,
#                       today's spend and cap, the person's chats, suggestions for this business
#                       type, and the daily check settings
#   GetAssistantChat    one chat's questions and answers (poll it while one is being worked on)
#   AskAssistant        a question (new chat or follow-up); answered in the background
#   DeleteAssistantChat remove one of your chats
#   SaveAssistantWatch  daily check on/off, its tier, SMS for urgent findings
#   RunAssistantCheck   run the daily check now
#
# Only the business's admins (owner, administrator, *SuperAdmin) and WaziPOS superusers, in the
# business they are signed in to (user.entity decides). Each person sees their own chats, plus the
# business's "Daily check" chat.

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from assistant import engine
from assistant.engine import TIERS, AssistantError
from assistant.models import AssistantChat, AssistantTurn, AssistantWatch

MAX_QUESTION = 2000
MAX_TURNS = 40
STALE = timedelta(minutes=6)

SUGGESTIONS = {
    "Farm": [
        "What needs doing on the farm today?",
        "Are any vaccinations due or not recorded?",
        "How is the lay rate this week?",
        "Which cows are giving less milk?",
        "Which monthly customers owe me money?",
        "Is my poultry project making a profit?",
    ],
    "Restaurant": [
        "How were sales this week compared to last week?",
        "What are my best and worst sellers this month?",
        "What is running low in the kitchen?",
        "How much did I spend this month?",
    ],
    "SHOP": [
        "How were sales this week compared to last week?",
        "What's running low or expiring soon?",
        "What are my best sellers this month?",
        "Who owes me money?",
        "How much did I spend this month?",
    ],
    "OTHER": [
        "How is business this week?",
        "How much did I spend this month?",
        "How many WaziPOS tokens did I use this month?",
    ],
}
SUGGESTIONS["Bar"] = SUGGESTIONS["Hotel"] = SUGGESTIONS["Restaurant"]
SUGGESTIONS["SUPPLY"] = [
    "Which orders have been waiting longest?",
    "What's running low or expiring soon?",
    "Who owes me on credit, and for how long?",
    "Which customers have stopped ordering?",
    "What were my best sellers this month?",
]
SUGGESTIONS["Hospital"] = SUGGESTIONS["Clinic"] = [
    "Where are patients waiting longest right now?",
    "Which lab and imaging orders are still pending?",
    "Are any ward doses not recorded as given?",
    "How many visits did each department see this month?",
    "How much of this month's lab and pharmacy orders is unpaid?",
]
SUGGESTIONS["WHOLESALER"] = ["What should I buy from distributors this week?"] + SUGGESTIONS["SUPPLY"]


def _entity(user):
    from billing import services as billing

    e = getattr(user, "entity", None)
    if e is None:
        raise AssistantError("Switch to one of your businesses to use WaziPOS AI")
    if e.entity_type == "Default":
        raise AssistantError("WaziPOS AI works inside a business — switch to one first")
    if not (user.is_superuser or billing.is_entity_admin(user, e)):
        raise AssistantError("Only the business's owner and administrators can use WaziPOS AI")
    return e


def _tier(value, default="STANDARD"):
    v = str(value or default).upper()
    if v not in TIERS:
        raise AssistantError("Choose Standard or Economy")
    return v


def _suggestions(entity_type):
    from assistant.tools import SHOP_LIKE, SUPPLY, WHOLESALERS

    if entity_type in SUGGESTIONS:
        return SUGGESTIONS[entity_type]
    if entity_type in WHOLESALERS:
        return SUGGESTIONS["WHOLESALER"]
    if entity_type in SUPPLY:
        return SUGGESTIONS["SUPPLY"]
    return SUGGESTIONS["SHOP"] if entity_type in SHOP_LIKE else SUGGESTIONS["OTHER"]


def _expire_stale(qs):
    qs.filter(status="PENDING", created__lt=timezone.now() - STALE).update(
        status="FAILED", error="That took too long — ask again", finished_at=timezone.now())


def _money(v):
    return str(Decimal(v or 0).quantize(Decimal("0.01")))


def turn_out(t):
    return {
        "id": str(t.pk), "question": t.question, "answer": t.answer, "status": t.status, "error": t.error,
        "tier": t.tier, "tools_used": t.tools_used or [], "tokens_charged": _money(t.tokens_charged), "free": t.free,
        "created": t.created.isoformat() if t.created else None,
        "finished_at": t.finished_at.isoformat() if t.finished_at else None,
    }


def chat_out(c):
    return {
        "id": str(c.pk), "kind": c.kind, "title": c.title or "New chat", "tier": c.tier, "turns": c.turns,
        "tokens_charged": _money(c.tokens_charged), "updated": c.updated.isoformat() if c.updated else None,
        "mine": True,
    }


def watch_out(w):
    return {
        "daily_check": w.daily_check, "tier": w.tier, "sms_urgent": w.sms_urgent,
        "last_check_on": w.last_check_on.isoformat() if w.last_check_on else None, "last_result": w.last_result,
    }


def _chats(user, e):
    from django.db.models import Q

    return AssistantChat.objects.filter(entity=e).filter(Q(user=user, kind="CHAT") | Q(kind="CHECK"))


def _chat(user, e, chat_id):
    try:
        c = _chats(user, e).filter(pk=chat_id).first()
    except Exception:  # noqa: BLE001 — not a UUID
        c = None
    if c is None:
        raise AssistantError("That chat isn't available")
    return c


# ---------------------------------------------------------------- actions

def get_home(user, data):
    from billing import services as billing

    e = _entity(user)
    w = billing.wallet_for(e)
    watch, _ = AssistantWatch.objects.get_or_create(entity=e)
    chats = list(_chats(user, e).order_by("-updated")[:50])
    return {
        "entity": {"id": str(e.pk), "title": e.title, "entity_type": e.entity_type, "demo": bool(getattr(e, "is_demo", False))},
        "tiers": [{"value": k, "label": v["label"], "hint": v["hint"], "reserve": _money(v["reserve"]),
                   "affordable": engine.affordability(e, k) is None} for k, v in TIERS.items()],
        "balance": _money(w.balance),
        "free_left": engine.free_left(e),
        "spent_today": _money(engine.spent_today(e)),
        "daily_cap": _money(engine.DAILY_CAP),
        "chats": [chat_out(c) for c in chats],
        "suggestions": _suggestions(e.entity_type),
        "watch": watch_out(watch),
    }


def get_chat(user, data):
    e = _entity(user)
    c = _chat(user, e, data.get("chat"))
    _expire_stale(AssistantTurn.objects.filter(chat=c))
    turns = list(AssistantTurn.objects.filter(chat=c).order_by("-created")[:60])[::-1]
    return {"chat": chat_out(c), "turns": [turn_out(t) for t in turns],
            "pending": any(t.status == "PENDING" for t in turns)}


def ask(user, data):
    from assistant.tasks import answer_turn

    e = _entity(user)
    q = str(data.get("question") or "").strip()
    if not q:
        raise AssistantError("Type a question")
    if len(q) > MAX_QUESTION:
        raise AssistantError(f"Keep a question under {MAX_QUESTION:,} characters")
    tier = _tier(data.get("tier"))
    with transaction.atomic():
        if data.get("chat"):
            c = _chat(user, e, data.get("chat"))
            if c.kind != "CHAT":
                raise AssistantError("Ask about the daily check in a new chat")
            c = AssistantChat.objects.select_for_update().get(pk=c.pk)
            _expire_stale(AssistantTurn.objects.filter(chat=c))
            if AssistantTurn.objects.filter(chat=c, status="PENDING").exists():
                raise AssistantError("Wait for the answer to your last question")
            if c.turns >= MAX_TURNS:
                raise AssistantError("This chat is full — start a new one")
        else:
            c = None
        reason = engine.affordability(e, tier)
        if reason:
            raise AssistantError(reason)
        if c is None:
            c = AssistantChat.objects.create(entity=e, user=user, tier=tier, title=q.split("\n")[0][:80])
        elif c.tier != tier:
            AssistantChat.objects.filter(pk=c.pk).update(tier=tier)
            c.tier = tier
        t = AssistantTurn.objects.create(chat=c, entity=e, user=user, tier=tier, question=q)
        transaction.on_commit(lambda: answer_turn.delay(str(t.pk)))
    return {"chat": chat_out(c), "turn": turn_out(t)}


def delete_chat(user, data):
    e = _entity(user)
    c = _chat(user, e, data.get("chat"))
    if c.kind != "CHAT" or c.user_id != user.pk:
        raise AssistantError("Only your own chats can be removed")
    if AssistantTurn.objects.filter(chat=c, status="PENDING", created__gte=timezone.now() - STALE).exists():
        raise AssistantError("Wait for the answer before removing this chat")
    c.delete()
    return {"deleted": True}


def save_watch(user, data):
    e = _entity(user)
    w, _ = AssistantWatch.objects.get_or_create(entity=e)

    def flag(key, current):
        v = data.get(key)
        if v is None:
            return current
        return str(v).lower() in ("1", "true", "yes", "on")

    w.daily_check = flag("daily_check", w.daily_check)
    w.sms_urgent = flag("sms_urgent", w.sms_urgent)
    if data.get("tier"):
        w.tier = _tier(data.get("tier"))
    w.save(update_fields=["daily_check", "sms_urgent", "tier", "updated"])
    return watch_out(w)


def check_now(user, data):
    from assistant.tasks import check_turn

    e = _entity(user)
    with transaction.atomic():
        t = engine.start_check(e, by=user)
        transaction.on_commit(lambda: check_turn.delay(str(t.pk)))
    return {"chat": chat_out(t.chat), "turn": turn_out(t)}
