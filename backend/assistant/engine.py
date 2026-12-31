# assistant/engine.py — how a question is answered and paid for.
#
#   Tiers (user decision 2026-12-12: owners choose "standard / economy", priced at 2x cost)
#       STANDARD  claude-sonnet-5-5   better answers
#       ECONOMY   claude-haiku-5-5    a fraction of the price, simpler answers
#   Loop      Messages API with this business's read-only tools (assistant/tools.py): at most
#             MAX_STEPS calls; the last one may not call tools, so there's always an answer.
#             The transcript is append-only (thinking blocks stay valid); the system prompt and
#             tool list are fixed per business type and cached, so follow-up calls are cheap.
#   Charging  after the answer, from the tokens Anthropic counted (usage): USD at PRICES ->
#             KES at ASSISTANT_USD_KES -> x ASSISTANT_MARKUP -> WaziPOS tokens (1 token = KES 1),
#             one TokenLedger SERVICE row per answer (meter AI_STANDARD / AI_ECONOMY). Before a
#             question the wallet must hold that tier's RESERVE (the most a question costs), and
#             a business can't spend more than ASSISTANT_DAILY_CAP tokens a day. There are no free
#             answers: welcome tokens pay for them like bought ones.
#             A failed answer isn't charged.

import logging
from datetime import timedelta
from decimal import ROUND_UP, Decimal

from decouple import config
from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone

log = logging.getLogger(__name__)

TIERS = {
    "STANDARD": {"model": "claude-sonnet-5-5", "label": "Standard", "effort": "low", "reserve": Decimal("40"),
                 "hint": "Best answers. Usually KES 3–15 a question."},
    "ECONOMY": {"model": "claude-haiku-5-5", "label": "Economy", "effort": "low", "reserve": Decimal("4"),
                "hint": "Simpler answers. Usually under KES 1 a question."},
}
MAX_STEPS = 6
MAX_TOKENS = 4000
# USD per million tokens: (input, output, cache read, cache write). Anthropic's list prices on
# 2026-12-12 — check https://platform.claude.com/docs/en/about-claude/pricing when they change.
# A model not listed (e.g. a refusal fallback) is priced as the dearest one here.
PRICES = {
    "claude-sonnet-5-5": (Decimal("2"), Decimal("10"), Decimal("0.10"), Decimal("2.50")),
    "claude-sonnet-5": (Decimal("2"), Decimal("10"), Decimal("0.20"), Decimal("2.50")),
    "claude-haiku-5-5": (Decimal("0.10"), Decimal("0.50"), Decimal("0.01"), Decimal("0.125")),
    "claude-opus-5-5": (Decimal("4"), Decimal("20"), Decimal("0.20"), Decimal("5")),
}
HAIKU_LONG = (Decimal("0.50"), Decimal("2.50"), Decimal("0.05"), Decimal("0.625"))  # Haiku 5.5 prompts over 100K tokens
USD_KES = Decimal(str(config("ASSISTANT_USD_KES", default="130")))
MARKUP = Decimal(str(config("ASSISTANT_MARKUP", default="2")))
DAILY_CAP = Decimal(str(config("ASSISTANT_DAILY_CAP", default="300")))
MIN_CHARGE = Decimal("0.10")
M = Decimal("1000000")


class AssistantError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- instructions

SYSTEM = """You are WaziPOS Assistant, inside the WaziPOS app, helping the owner or manager of a small Kenyan business run it.

What you do
- Answer questions about this business — its sales, stock, money, customers, staff and day-to-day running — and give practical advice for this kind of business in Kenya.
- Get every figure from the tools. Never guess or invent numbers, names or dates; if the tools don't have it, say so and say where in WaziPOS it would be recorded.
- You can read, not change. When something should be done, say exactly what to do and where in WaziPOS to do it (the menu names are fine).

What you don't do
- This assistant is for running this business. Politely decline unrelated requests (school work, coding, essays, general chat) in one sentence.
- Don't give medical, veterinary-dosage or legal rulings: point to the vet, pharmacist, agronomist or lawyer, while still sharing general good practice.

How you answer
- Short and plain. Reply in the language the user writes in (English or Swahili; Sheng is fine).
- Money in KES with thousands separators. Dates like "Mon 14 Dec".
- Lead with the answer, then at most 3 bullet points of reasons or next steps. Only use a table when comparing several items.
- Customers appear by first name only; that's on purpose."""

TYPE_NOTES = {
    "Farm": "This business is a farm (poultry, dairy, crops, monthly customers on standing orders). Think like a practical Kenyan farm manager: vaccination schedules, feed conversion, lay rate, milk per cow, withdrawal periods, pre-harvest intervals, cash flow from monthly customers.",
    "GeneralRetailer": "This business is a shop (duka / minimart): stock turns, best sellers, slow and expiring stock, credit customers.",
    "Grocery": "This business is a grocery: fresh stock, wastage, daily sales, suppliers.",
    "PharmaceuticalRetailer": "This business is a pharmacy: stock and expiry matter most; prescription-only rules apply.",
    "Dispensary": "This business is a dispensary: stock and expiry matter most; prescription-only rules apply.",
    "AgrovetRetailer": "This business is an agrovet selling feeds, seeds, fertiliser and vet products to farmers; seasons drive demand.",
    "Boutique": "This business is a boutique (clothes / shoes): sizes and colours, slow stock, seasons.",
    "Restaurant": "This business is a restaurant: daily sales, best and worst dishes, kitchen stock, wastage.",
    "Bar": "This business is a bar: drinks stock, best sellers, busy days.",
    "Hotel": "This business is a hotel: rooms, food and drinks on one bill, busy periods.",
}
_SUPPLY_NOTE = ("This business is a {what} selling to {buyers} on WaziPOS. Think like its sales and stock manager: "
                "fill-rate and stock-outs, expiry by batch, which {buyers} are growing, going quiet or owing on credit, "
                "and orders waiting too long.")
for _t, _what, _buyers in (
    ("GeneralWholesaler", "general wholesaler", "shops"), ("PharmaceuticalWholesaler", "pharmaceutical wholesaler", "pharmacies"),
    ("AgrovetWholesaler", "agrovet wholesaler", "agrovets"), ("GeneralDistributor", "distributor", "wholesalers"),
    ("PharmaceuticalDistributor", "pharmaceutical distributor", "wholesalers"), ("AgrovetDistributor", "agrovet distributor", "wholesalers"),
    ("GeneralManufacturer", "manufacturer", "distributors"), ("PharmaceuticalManufacturer", "pharmaceutical manufacturer", "distributors"),
    ("AgrovetManufacturer", "agrovet manufacturer", "distributors"),
):
    TYPE_NOTES[_t] = _SUPPLY_NOTE.format(what=_what, buyers=_buyers)
TYPE_NOTES["Hospital"] = TYPE_NOTES["Clinic"] = (
    "This business is a {0} running on WaziPOS: reception and queues, lab, imaging and physiotherapy, pharmacy, wards. "
    "Think like its operations manager: waiting times, pending results, prescriptions waiting, ward doses not recorded, "
    "unpaid bills, busy departments. Its tools give counts and money only; never ask for or guess patient names or "
    "clinical details, and never give medical advice about a patient.").format("hospital or clinic")
for _t in ("GeneralWholesaler", "PharmaceuticalWholesaler", "AgrovetWholesaler"):
    TYPE_NOTES[_t] += " Its reorder_plan tool says what to buy from distributors now."


def system_for(entity_type):
    note = TYPE_NOTES.get(entity_type) or f"This business is a {entity_type} on WaziPOS. Its tools show what WaziPOS records for it; for anything else say it isn't available yet."
    return [{"type": "text", "text": SYSTEM + "\n\n" + note, "cache_control": {"type": "ephemeral"}}]


def question_block(e, question):
    today = timezone.localdate()
    return {"role": "user", "content": [{"type": "text", "text": f"[{e.title} · {e.entity_type} · today {today:%a %d %b %Y}]\n{question}"}]}


# ---------------------------------------------------------------- money

def cost_usd(model, usage_totals, longest_prompt=0):
    price = PRICES.get(model) or max(PRICES.values(), key=lambda p: p[1])
    if model == "claude-haiku-5-5" and longest_prompt > 100_000:
        price = HAIKU_LONG
    inp, out, cread, cwrite = price
    u = usage_totals
    return (Decimal(u["input"]) * inp + Decimal(u["output"]) * out + Decimal(u["cache_read"]) * cread
            + Decimal(u["cache_write"]) * cwrite) / M


def tokens_for(usd):
    t = (usd * USD_KES * MARKUP).quantize(Decimal("0.01"), rounding=ROUND_UP)
    return max(t, MIN_CHARGE)


def spent_today(e):
    from billing.models import TokenLedger

    return -(TokenLedger.objects.filter(entity=e, meter__in=("AI_STANDARD", "AI_ECONOMY"),
                                        created__date=timezone.localdate()).aggregate(s=Sum("tokens"))["s"] or Decimal("0"))


def free_left(e):
    """Free answers left: none (the free trial is gone; welcome tokens pay for answers)."""
    return 0


def affordability(e, tier):
    """None when this business can ask a question now, else why not."""
    from billing import services as billing

    if free_left(e) > 0:
        return None
    if spent_today(e) >= DAILY_CAP:
        return f"Today's limit of {DAILY_CAP:,.0f} tokens on the assistant is used up. It resets at midnight."
    w = billing.wallet_for(e)
    room = billing.spendable_on_service(w, "AI_")  # welcome tokens past their limit are for orders
    need = TIERS[tier]["reserve"]
    if need > room:
        if w.balance >= need:
            return billing.welcome_limit_message(e, w)
        alt = " Economy needs much less." if tier == "STANDARD" and TIERS["ECONOMY"]["reserve"] <= room else ""
        return (f"A {TIERS[tier]['label'].lower()} question needs up to {need:,.0f} WaziPOS tokens; {e.title} has {w.balance:,.2f}. "
                f"Top up from Billing.{alt}")
    return None


def charge(turn):
    """Take the answer's price from the business (or record it as free). Idempotent per turn."""
    from billing import pricing
    from billing import services as billing
    from billing.models import TokenLedger

    e = turn.entity
    price = tokens_for(Decimal(turn.cost_usd))
    free = free_left(e) > 0
    key = f"AI:{turn.pk}"
    try:
        with transaction.atomic():
            w = billing.wallet_for(e, lock=True)
            take = Decimal("0") if free else price
            w.balance = pricing.q(w.balance - take)
            w.save(update_fields=["balance", "updated"])
            TokenLedger.objects.create(
                wallet=w, entity=e, kind=TokenLedger.Kind.SERVICE,
                meter=f"AI_{turn.tier}", tokens=-take, list_tokens=price, balance_after=w.balance,
                order_value=pricing.q(take * pricing.TOKEN_KES), reference=str(turn.pk), idem_key=key,
                note=("Assistant (free in your first month)" if free else f"Assistant: {TIERS[turn.tier]['label'].lower()} answer")[:255],
            )
    except IntegrityError:
        return
    type(turn).objects.filter(pk=turn.pk).update(tokens_charged=take, free=free)
    if not free:
        transaction.on_commit(lambda: billing._maybe_alert(w.pk))


# ---------------------------------------------------------------- the loop

def _client():
    from core.ai import _client as ai_client
    from core.ai import AIError

    try:
        return ai_client()
    except AIError as ex:
        raise AssistantError(ex.message, ex.errors)


def _dump(block):
    return block.model_dump(mode="json", exclude_none=True)


def converse(user, e, tier, transcript, *, max_steps=MAX_STEPS):
    """Run the tool loop on `transcript` (ending with the user's question). Appends to it in place.
    Returns (answer text, tools used, usage totals, model, longest prompt)."""
    from assistant import tools

    anthropic, client = _client()
    t = TIERS[tier]
    defs = tools.definitions(e.entity_type)
    totals = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
    used, longest, model, answer = [], 0, t["model"], ""
    for step in range(max_steps):
        kw = dict(model=t["model"], max_tokens=MAX_TOKENS, system=system_for(e.entity_type), tools=defs,
                  messages=transcript, cache_control={"type": "ephemeral"}, output_config={"effort": t["effort"]})
        if step == max_steps - 1:
            kw["tool_choice"] = {"type": "none"}  # last call: answer with what has been read
        if tier == "STANDARD":
            kw.update(betas=["server-side-fallback-2026-07-01"], fallbacks="default")
        try:
            r = client.beta.messages.create(**kw)
        except anthropic.RateLimitError:
            raise AssistantError("The assistant is busy right now — try again in a minute")
        except anthropic.APIConnectionError:
            raise AssistantError("Couldn't reach the assistant — try again shortly")
        except anthropic.AuthenticationError:
            log.error("Anthropic credentials rejected")
            raise AssistantError("The assistant isn't set up correctly yet")
        except anthropic.APIStatusError as ex:
            log.warning("Anthropic API error %s: %s", getattr(ex, "status_code", None), ex)
            raise AssistantError("The assistant couldn't answer just now — try again")
        u = r.usage
        totals["input"] += u.input_tokens or 0
        totals["output"] += u.output_tokens or 0
        totals["cache_read"] += getattr(u, "cache_read_input_tokens", 0) or 0
        totals["cache_write"] += getattr(u, "cache_creation_input_tokens", 0) or 0
        longest = max(longest, (u.input_tokens or 0) + (getattr(u, "cache_read_input_tokens", 0) or 0) + (getattr(u, "cache_creation_input_tokens", 0) or 0))
        model = r.model or model
        transcript.append({"role": "assistant", "content": [_dump(b) for b in r.content]})
        if r.stop_reason == "refusal":
            answer = "I can't help with that one. Ask me about your business — sales, stock, money, customers or how to run it."
            break
        calls = [b for b in r.content if getattr(b, "type", "") == "tool_use"]
        if r.stop_reason == "tool_use" and calls:
            results = []
            for b in calls:
                out, err = tools.run(user, e, b.name, b.input)
                used.append(b.name)
                block = {"type": "tool_result", "tool_use_id": b.id, "content": out}
                if err:
                    block["is_error"] = True
                results.append(block)
            transcript.append({"role": "user", "content": results})  # all results of one turn together
            continue
        answer = "".join(getattr(b, "text", "") for b in r.content if getattr(b, "type", "") == "text").strip()
        if r.stop_reason == "max_tokens":
            answer += "\n\n(Answer cut short — ask me to continue.)"
        break
    return answer or "I couldn't put an answer together — try asking a narrower question.", used, totals, model, longest


def run_turn(turn_id):
    """Celery: answer one pending question, save it, charge it."""
    from assistant.models import AssistantChat, AssistantTurn

    turn = AssistantTurn.objects.select_related("chat", "entity", "user").filter(pk=turn_id, status="PENDING").first()
    if turn is None:
        return
    chat, e, user = turn.chat, turn.entity, turn.user
    if user is None:
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error="The person who asked no longer exists")
        return
    user.entity = e  # in memory only: the tools read the business the question was asked in
    transcript = list(chat.transcript or []) + [question_block(e, turn.question)]
    try:
        answer, used, totals, model, longest = converse(user, e, turn.tier, transcript)
    except AssistantError as ex:
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error=ex.message[:300], finished_at=timezone.now())
        return
    except Exception:  # noqa: BLE001
        log.exception("Assistant turn %s failed", turn.pk)
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error="Something went wrong — try again", finished_at=timezone.now())
        return
    usd = cost_usd(model, totals, longest)
    with transaction.atomic():
        c = AssistantChat.objects.select_for_update().get(pk=chat.pk)
        c.transcript = transcript  # only a finished exchange is kept: the transcript stays valid
        c.turns += 1
        if not c.title:
            c.title = turn.question.strip().split("\n")[0][:80]
        c.save(update_fields=["transcript", "turns", "title", "updated"])
        AssistantTurn.objects.filter(pk=turn.pk).update(
            status="DONE", answer=answer, tools_used=used, model=model, input_tokens=totals["input"], output_tokens=totals["output"],
            cache_read_tokens=totals["cache_read"], cache_write_tokens=totals["cache_write"], cost_usd=usd, finished_at=timezone.now())
        turn.cost_usd = usd
        charge(turn)
        AssistantChat.objects.filter(pk=c.pk).update(tokens_charged=(Decimal(c.tokens_charged) + Decimal(
            AssistantTurn.objects.get(pk=turn.pk).tokens_charged)))


# ---------------------------------------------------------------- daily check
#
# Opt-in (AssistantWatch.daily_check). Each morning the assistant reads the business as its
# owner, with a fresh conversation, and lists what is due or not recorded. Findings go to the
# business's admins by push and email; by SMS too when something must be done today (and the
# business allows it). Each check is a turn in the business's "Daily check" chat (that chat's
# transcript is never grown) and is charged like a question. Demo businesses never get SMS.

CHECK_QUESTION = "Daily check"
CHECK_PROMPT = """Daily check. Look over this business with your tools as of today and list what needs attention:
- things due or overdue: vaccinations, treatments, tasks, bills to chase, low or expiring stock, anything on a schedule;
- things that should have been recorded in WaziPOS but weren't: e.g. no egg or milk records yesterday, a vaccination on the schedule with no record, sales or stock counts missing.
At most 5 items, the most important first, each one line saying what to do and where in WaziPOS to do or record it.
Start your reply with exactly one word on its own line:
URGENT if any item must be done today to avoid loss or harm,
NOTE if there are items but none is urgent,
NOTHING if all is in order (then add one short line saying so)."""
CHECK_STEPS = 8


def start_check(e, by=None):
    """Create the pending check turn for this business, or raise AssistantError saying why not."""
    from assistant.models import AssistantChat, AssistantTurn, AssistantWatch

    owner = getattr(e, "owner", None) or by
    if owner is None:
        raise AssistantError("This business has no owner to check for")
    watch, _ = AssistantWatch.objects.get_or_create(entity=e)
    tier = watch.tier if watch.tier in TIERS else "ECONOMY"
    reason = affordability(e, tier)
    if reason:
        raise AssistantError(reason)
    chat = AssistantChat.objects.filter(entity=e, kind="CHECK").first()
    if chat is None:
        chat = AssistantChat.objects.create(entity=e, user=owner, kind="CHECK", title="Daily check", tier=tier)
    if AssistantTurn.objects.filter(chat=chat, status="PENDING", created__gte=timezone.now() - timedelta(minutes=6)).exists():
        raise AssistantError("A check is already running — the result will show here in a minute")
    return AssistantTurn.objects.create(chat=chat, entity=e, user=owner, tier=tier, question=CHECK_QUESTION)


def _verdict(text):
    lines = [l.strip() for l in (text or "").strip().splitlines()]
    head = (lines[0].strip("*#: ").upper() if lines else "")
    for word in ("URGENT", "NOTE", "NOTHING"):
        if head.startswith(word):
            return word, "\n".join(lines[1:]).strip()
    return "NOTE", (text or "").strip()


def run_check(turn_id):
    """Celery: work out one daily check, save and charge it, and tell the business."""
    from assistant.models import AssistantChat, AssistantTurn, AssistantWatch
    from core.notify import deliver_to_entity

    turn = AssistantTurn.objects.select_related("chat", "entity", "user").filter(pk=turn_id, status="PENDING").first()
    if turn is None:
        return
    e, user = turn.entity, turn.user
    if user is None:
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error="This business has no owner to check for")
        return
    user.entity = e  # in memory only
    transcript = [question_block(e, CHECK_PROMPT)]
    try:
        answer, used, totals, model, longest = converse(user, e, turn.tier, transcript, max_steps=CHECK_STEPS)
    except AssistantError as ex:
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error=ex.message[:300], finished_at=timezone.now())
        return
    except Exception:  # noqa: BLE001
        log.exception("Assistant check %s failed", turn.pk)
        AssistantTurn.objects.filter(pk=turn.pk).update(status="FAILED", error="Something went wrong — try again", finished_at=timezone.now())
        return
    verdict, body = _verdict(answer)
    usd = cost_usd(model, totals, longest)
    with transaction.atomic():
        AssistantTurn.objects.filter(pk=turn.pk).update(
            status="DONE", answer=f"{verdict}\n{body}".strip(), tools_used=used, model=model, input_tokens=totals["input"],
            output_tokens=totals["output"], cache_read_tokens=totals["cache_read"], cache_write_tokens=totals["cache_write"],
            cost_usd=usd, finished_at=timezone.now())
        turn.cost_usd = usd
        charge(turn)
        took = AssistantTurn.objects.get(pk=turn.pk).tokens_charged
        c = AssistantChat.objects.select_for_update().get(pk=turn.chat_id)
        c.turns += 1
        c.tokens_charged = Decimal(c.tokens_charged) + Decimal(took)
        c.save(update_fields=["turns", "tokens_charged", "updated"])
        watch, _ = AssistantWatch.objects.get_or_create(entity=e)
        AssistantWatch.objects.filter(pk=watch.pk).update(last_check_on=timezone.localdate(), last_result=verdict)
    if verdict == "NOTHING":
        return
    items = [l for l in body.splitlines() if l.strip()]
    urgent = verdict == "URGENT"
    sms = urgent and watch.sms_urgent and not getattr(e, "is_demo", False)
    first = items[0].lstrip("-*•0123456789. ") if items else "Open WaziPOS AI to see today's check."
    try:
        deliver_to_entity(
            e, f"{'Urgent: ' if urgent else ''}today on {e.title}", items + ["Open WaziPOS AI in the app for the full check."],
            email=True, push=True, sms=sms, sms_text=f"{e.title}: {first}"[:250],
            data={"screen": "assistant", "chat": str(turn.chat_id)})
    except Exception:  # noqa: BLE001
        log.exception("Daily check %s: telling %s failed", turn.pk, e.pk)


def daily_checks():
    """Celery beat: start today's check for every business that asked for one."""
    from assistant.models import AssistantWatch
    from assistant.tasks import check_turn

    today = timezone.localdate()
    started = 0
    for w in (AssistantWatch.objects.filter(daily_check=True, entity__is_demo=False).exclude(last_check_on=today)
              .select_related("entity", "entity__owner")):
        try:
            turn = start_check(w.entity)
        except AssistantError as ex:
            log.info("Daily check skipped for %s: %s", w.entity_id, ex.message)
            AssistantWatch.objects.filter(pk=w.pk).update(last_check_on=today, last_result="SKIPPED")
            continue
        AssistantWatch.objects.filter(pk=w.pk).update(last_check_on=today)
        check_turn.apply_async((str(turn.pk),), countdown=(started % 60) * 5)  # spread over ~5 minutes
        started += 1
    return started
