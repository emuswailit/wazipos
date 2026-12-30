# aiconsole/engine.py — how a console question is answered and paid for.
#
#   Tiers     ECONOMY  claude-haiku-5-5   quick, cheapest
#             STANDARD claude-sonnet-5-5  everyday work (default)
#             ADVANCED claude-opus-5-5    hardest reasoning, long documents, careful analysis
#   Tools     Anthropic's server tools only, the same set on every request (a fixed tool list keeps
#             the transcript's thinking blocks valid and the prompt cache warm): web search, web
#             fetch, and code execution (Python in a sandbox: data, charts, spreadsheets, Word/PDF
#             files). Code execution is free alongside the web tools; web search is USD 10 per
#             1,000. A chat keeps its container, so files made earlier are still there.
#   Files     uploads live at Anthropic (Files API) and are referenced by id: images as image
#             blocks, PDF / text as document blocks, everything else (xlsx, docx, csv…) is put in
#             the code container. Files the AI makes are saved as ConsoleFile rows to download.
#   Live      the answer streams in a Celery worker; partial text and activity are kept in the
#             cache (LIVE_KEY) so the app shows it as it's written.
#   Charging  USD from Anthropic's usage (assistant.engine.PRICES) + web searches -> KES at
#             ASSISTANT_USD_KES -> x AI_CONSOLE_MARKUP -> tokens (1 token = KES 1). Before a
#             question the payer must hold its estimate (the most it can cost: prompt counted by
#             count_tokens + a full-length answer + a few searches). A person can't spend more than
#             AI_CONSOLE_DAILY_CAP tokens a day. A failed answer isn't charged.
#   Scale up  the model can call request_stronger_model. If the payer's tokens cover the stronger
#             model the turn pauses (AWAITING_UPGRADE, work so far kept in pending_transcript) and
#             the person accepts (tier raised), keeps the current model, or cancels; otherwise the
#             model is told to do its best. Usage adds up across the pause and models.
#   Stop      the person can stop a running answer (CANCEL_KEY); what was already used is charged.

import json
import logging
import time
from decimal import ROUND_UP, Decimal

from decouple import config
from django.db import IntegrityError, transaction
from django.db.models import F, Sum
from django.utils import timezone

from assistant.engine import PRICES, USD_KES, cost_usd

log = logging.getLogger(__name__)

TIERS = {
    "ECONOMY": {"model": "claude-haiku-5-5", "label": "Economy", "effort": "low", "max_tokens": 8000,
                "hint": "Quick and cheapest. Good for short questions, translations and simple drafts."},
    "STANDARD": {"model": "claude-sonnet-5-5", "label": "Standard", "effort": "medium", "max_tokens": 16000,
                 "hint": "Everyday work: writing, research, files, spreadsheets and charts."},
    "ADVANCED": {"model": "claude-opus-5-5", "label": "Advanced", "effort": "medium", "max_tokens": 16000,
                 "hint": "The most capable: hard problems, long documents, careful analysis. Costs the most."},
}
FALLBACK_TIERS = ("STANDARD", "ADVANCED")  # refusals re-run server-side (fallbacks="default")
ORDER = ("ECONOMY", "STANDARD", "ADVANCED")
# Scaling up: the model may ask for a stronger one when the question needs it. The person is asked
# (accept / keep / cancel) only when the payer's tokens cover the stronger model; otherwise the tool
# answers "not possible" and the model does its best. Always in the list (a fixed tool list keeps
# thinking blocks valid and the cache warm); on Advanced it answers "already the strongest".
UPGRADE_TOOL = {
    "name": "request_stronger_model",
    "description": ("Ask the person to switch this question to a stronger model. Use it only when the question clearly "
                    "needs more than you can do well (e.g. hard multi-step reasoning, long or complex documents, serious "
                    "analysis or code), before you spend effort on it. Don't use it for ordinary questions. The person "
                    "decides; you'll get their answer as the result and then continue."),
    "input_schema": {
        "type": "object",
        "properties": {
            "target": {"type": "string", "enum": ["STANDARD", "ADVANCED"], "description": "The stronger model to switch to."},
            "reason": {"type": "string", "description": "One short sentence, to the person, on why a stronger model would answer better."},
        },
        "required": ["target", "reason"],
    },
    "eager_input_streaming": True,
}
TOOLS = [
    {"type": "web_search_20260318", "name": "web_search", "max_uses": 5},
    {"type": "web_fetch_20260318", "name": "web_fetch", "max_uses": 5},
    {"type": "code_execution_20260120", "name": "code_execution"},
    UPGRADE_TOOL,
]
WEB_SEARCH_USD = Decimal("0.01")  # USD 10 per 1,000 searches
SEARCH_ALLOWANCE = 5  # searches counted in the estimate
MAX_RESUMES = 5  # pause_turn continuations per question
MAX_PROMPT = 600_000  # a chat whose prompt is bigger must start afresh
MARKUP = Decimal(str(config("AI_CONSOLE_MARKUP", default=config("ASSISTANT_MARKUP", default="2"))))
DAILY_CAP = Decimal(str(config("AI_CONSOLE_DAILY_CAP", default="2000")))
MIN_CHARGE = Decimal("0.10")
M = Decimal("1000000")
LIVE_TTL = 15 * 60


def LIVE_KEY(turn_id):
    return f"aiconsole:live:{turn_id}"


def CANCEL_KEY(turn_id):
    return f"aiconsole:cancel:{turn_id}"


class ConsoleError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


SYSTEM = """You are WaziPOS AI, an assistant inside the WaziPOS app in Kenya. Anyone can use you: shoppers, students, workers, farmers and business owners.

You can do what a capable assistant can: answer questions, explain, write and edit (letters, CVs, proposals, posts, messages), translate, plan, brainstorm, tutor, and reason through problems.
You have tools:
- web_search and web_fetch for anything current or that needs checking (prices, news, rules, how-tos). Say where facts came from.
- code_execution: a Python sandbox for numbers, data, charts and files. Use it to analyse spreadsheets and CSVs, do calculations exactly, draw charts, and make documents (Excel, Word, PowerPoint, PDF, CSV). Save any file the person should get to disk and name it clearly; it is offered to them to download. Files they upload that aren't images or PDFs are in the sandbox.

How you answer
- Reply in the language the person writes in (English or Swahili; Sheng is fine).
- Lead with the answer. Be clear and practical; use short sections or bullets when it helps, tables only when comparing.
- Money in KES with thousands separators unless asked otherwise; dates like "Mon 14 Dec 2026".
- For medical, legal or financial decisions give helpful general information and say when to see a professional.
- request_stronger_model: if a question clearly needs a more capable model than the one answering, ask for it first (the person decides). Not for ordinary questions.
- You can't see or change anything in the person's WaziPOS account (sales, wallets, orders) from here; for a business's own figures, WaziPOS AI in the business menu reads its records."""


def system_blocks():
    return [{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}]


# ---------------------------------------------------------------- money

def tokens_for(usd):
    t = (Decimal(usd) * USD_KES * MARKUP).quantize(Decimal("0.01"), rounding=ROUND_UP)
    return max(t, MIN_CHARGE)


def turn_usd(model, totals, longest, searches):
    return cost_usd(model, totals, longest) + Decimal(searches or 0) * WEB_SEARCH_USD


def _price(model):
    return PRICES.get(model) or max(PRICES.values(), key=lambda p: p[1])


def estimate_tokens(tier, prompt_tokens):
    """The most a question can cost (tokens): the whole prompt uncached, a full answer, a few searches."""
    t = TIERS[tier]
    inp, out, _cr, _cw = _price(t["model"])
    usd = (Decimal(prompt_tokens) * inp + Decimal(t["max_tokens"]) * out) / M + SEARCH_ALLOWANCE * WEB_SEARCH_USD
    return tokens_for(usd)


def spent_today(user):
    from aiconsole.models import ConsoleTurn

    return ConsoleTurn.objects.filter(user=user, created__date=timezone.localdate()).aggregate(s=Sum("tokens_charged"))["s"] or Decimal("0")


# ---------------------------------------------------------------- the client

def _client():
    from core.ai import AIError
    from core.ai import _client as ai_client

    try:
        return ai_client()
    except AIError as ex:
        raise ConsoleError(ex.message, ex.errors)


def _dump(block):
    return block.model_dump(mode="json", exclude_none=True)


def file_blocks(files):
    """Content blocks for uploaded files (ConsoleFile rows), images first."""
    blocks, notes = [], []
    for f in sorted(files, key=lambda f: 0 if f.kind == "IMAGE" else 1):
        if f.kind == "IMAGE":
            blocks.append({"type": "image", "source": {"type": "file", "file_id": f.anthropic_file_id}})
        elif f.kind == "DOCUMENT":
            blocks.append({"type": "document", "source": {"type": "file", "file_id": f.anthropic_file_id}, "title": f.name[:200]})
        else:
            blocks.append({"type": "container_upload", "file_id": f.anthropic_file_id})
            notes.append(f.name)
    return blocks, notes


def question_message(question, files):
    blocks, in_sandbox = file_blocks(files)
    today = timezone.localdate()
    head = f"[today {today:%a %d %b %Y}]"
    if in_sandbox:
        head += f"\n[files in your code sandbox: {', '.join(in_sandbox)}]"
    return {"role": "user", "content": blocks + [{"type": "text", "text": f"{head}\n{question}"}]}


def count_prompt(tier, transcript):
    """Tokens of the prompt as it would be sent now (count_tokens is free); a rough count if it fails."""
    try:
        _anthropic, client = _client()
        r = client.messages.count_tokens(model=TIERS[tier]["model"], system=system_blocks(), tools=TOOLS, messages=transcript)
        return int(getattr(r, "input_tokens", 0) or 0)
    except ConsoleError:
        raise
    except Exception as ex:  # noqa: BLE001 — estimate instead
        log.info("count_tokens failed (%s); estimating", ex)
        size = len(json.dumps(transcript, default=str))
        extra = 0
        for m in transcript:
            for b in (m.get("content") or []) if isinstance(m.get("content"), list) else []:
                if b.get("type") == "image":
                    extra += 1600
                elif b.get("type") in ("document", "container_upload"):
                    extra += 20000
        return size // 3 + extra + 3000


# ---------------------------------------------------------------- live progress

class Live:
    """Partial answer + activity in the cache while a turn runs (read by GetConsoleChat)."""

    def __init__(self, turn_id):
        from django.core.cache import cache

        self.cache = cache
        self.key = LIVE_KEY(turn_id)
        self.text = ""
        self.activity = []
        self.last = 0.0

    def flush(self, force=False):
        now = time.monotonic()
        if force or now - self.last > 0.7:
            self.last = now
            try:
                self.cache.set(self.key, {"text": self.text, "activity": self.activity}, LIVE_TTL)
            except Exception:  # noqa: BLE001 — progress only
                pass

    def note(self, line):
        if not self.activity or self.activity[-1] != line:
            self.activity.append(line)
            self.flush(force=True)

    def clear(self):
        try:
            self.cache.delete(self.key)
        except Exception:  # noqa: BLE001
            pass


ACTIVITY = {"web_search": "Searching the web", "web_fetch": "Reading a web page",
            "code_execution": "Running code", "bash_code_execution": "Running code",
            "text_editor_code_execution": "Working on a file"}


def _describe(block):
    name = block.get("name", "")
    inp = block.get("input") or {}
    if name == "web_search" and inp.get("query"):
        return f"Searched the web: {str(inp['query'])[:80]}"
    if name == "web_fetch" and inp.get("url"):
        return f"Read {str(inp['url'])[:90]}"
    return ACTIVITY.get(name, "Used a tool")


def _outputs(content):
    """File ids the code made in this response (bash / text-editor results)."""
    ids = []
    for b in content:
        t = b.get("type", "")
        if t not in ("bash_code_execution_tool_result", "text_editor_code_execution_tool_result", "code_execution_tool_result"):
            continue
        res = b.get("content") or {}
        for ref in (res.get("content") or []) if isinstance(res, dict) else []:
            if isinstance(ref, dict) and ref.get("file_id"):
                ids.append(ref["file_id"])
    return ids


# ---------------------------------------------------------------- the loop

class Run:
    """What one turn has used so far (it may span several requests, models and a pause)."""

    def __init__(self, turn=None):
        self.totals = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
        self.usd = Decimal("0")
        self.searches = 0
        self.longest = 0
        self.model = ""
        if turn is not None:
            self.totals = {"input": turn.input_tokens, "output": turn.output_tokens, "cache_read": turn.cache_read_tokens,
                           "cache_write": turn.cache_write_tokens}
            self.usd = Decimal(turn.cost_usd or 0)
            self.searches = turn.web_searches or 0
            self.model = turn.model or ""

    def add(self, model, usage):
        """One request's usage (a Message usage object or snapshot), priced on the model that ran it."""
        if usage is None:
            return
        req = {"input": getattr(usage, "input_tokens", 0) or 0, "output": getattr(usage, "output_tokens", 0) or 0,
               "cache_read": getattr(usage, "cache_read_input_tokens", 0) or 0,
               "cache_write": getattr(usage, "cache_creation_input_tokens", 0) or 0}
        stu = getattr(usage, "server_tool_use", None)
        searches = int(getattr(stu, "web_search_requests", 0) or 0) if stu else 0
        longest = req["input"] + req["cache_read"] + req["cache_write"]
        for k in self.totals:
            self.totals[k] += req[k]
        self.searches += searches
        self.longest = max(self.longest, longest)
        self.usd += turn_usd(model, req, longest, searches)
        self.model = model or self.model


def _account_problem(ex):
    """True when Claude refused because of our own account (no credit, key without a workspace), not the question."""
    s = str(ex).lower()
    return getattr(ex, "status_code", None) == 402 or "credit balance" in s or "scoped to a workspace" in s


def _cancelled(turn_id):
    from django.core.cache import cache

    try:
        return bool(cache.get(CANCEL_KEY(turn_id)))
    except Exception:  # noqa: BLE001
        return False


def _upgrade_input(block):
    """(target, reason) from a request_stronger_model call, validated (its input streams eagerly)."""
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    target = str(inp.get("target") or "").upper()
    reason = str(inp.get("reason") or "").strip()[:300]
    return (target if target in ("STANDARD", "ADVANCED") else ""), reason


def converse(turn, tier, transcript, container_id, live, run, afford, asked):
    """
    Answer the question at the end of `transcript` (appended to in place) on `tier`.
    `afford(target)` -> (ok, tokens needed) says whether the payer can cover a stronger model now;
    `asked`: the person has already decided on an upgrade for this turn (don't ask again).
    Returns a dict: {"state": DONE | UPGRADE | CANCELLED, "container_id", "outputs", "answer_from", ...}.
    """
    anthropic, client = _client()
    outputs, note = [], ""
    retried_container = False
    resumes = 0
    answer_from = len(transcript)
    while True:
        t = TIERS[tier]
        kw = dict(model=t["model"], max_tokens=t["max_tokens"], system=system_blocks(), tools=TOOLS, messages=transcript,
                  cache_control={"type": "ephemeral"}, output_config={"effort": t["effort"]})
        if container_id:
            kw["container"] = container_id
        if tier in FALLBACK_TIERS:
            kw.update(betas=["server-side-fallback-2026-07-01"], fallbacks="default")
        stopped = False
        try:
            with client.beta.messages.stream(**kw) as stream:
                try:
                    for event in stream:
                        et = getattr(event, "type", "")
                        if et == "text":
                            live.text += getattr(event, "text", "") or ""
                            live.flush()
                        elif et == "content_block_start":
                            cb = getattr(event, "content_block", None)
                            if getattr(cb, "type", "") == "server_tool_use":
                                live.note(ACTIVITY.get(getattr(cb, "name", ""), "Using a tool") + "…")
                        if _cancelled(turn.pk):
                            stopped = True
                            break
                except ValueError:
                    # Tool input the SDK couldn't parse at all (eager streaming): ask again, a few times.
                    resumes += 1
                    if resumes > MAX_RESUMES:
                        raise ConsoleError("WaziPOS AI couldn't finish this answer — try again")
                    continue
                if stopped:
                    snap = getattr(stream, "current_message_snapshot", None)
                    run.add(t["model"], getattr(snap, "usage", None))
                    return {"state": "CANCELLED", "container_id": container_id, "outputs": outputs}
                r = stream.get_final_message()
        except TypeError:
            # A package on the server is too old: anthropic itself (needs 1.0.0+), or Brotli, which unpacks
            # its replies (needs 1.2.0+: "process() takes no keyword arguments"). The traceback says which.
            log.exception("Console request failed inside the Claude library (anthropic %s): check anthropic and Brotli versions", getattr(anthropic, "__version__", "?"))
            raise ConsoleError("WaziPOS AI needs an update on the server — please tell WaziPOS support")
        except anthropic.BadRequestError as ex:
            if container_id and not retried_container and "container" in str(ex).lower():
                container_id, retried_container = "", True  # expired container: a fresh one
                continue
            if _account_problem(ex):
                log.error("WaziPOS AI is down for everyone: Anthropic account problem (credit or key), see platform.claude.com Billing: %s", ex)
                raise ConsoleError("WaziPOS AI is unavailable right now, please tell WaziPOS support")
            log.warning("Console request rejected: %s", ex)
            raise ConsoleError("The AI couldn't take this request — try a shorter question or a new chat")
        except anthropic.RateLimitError:
            raise ConsoleError("WaziPOS AI is busy right now — try again in a minute")
        except anthropic.APIConnectionError:
            raise ConsoleError("Couldn't reach WaziPOS AI — try again shortly")
        except anthropic.AuthenticationError:
            log.error("Anthropic credentials rejected")
            raise ConsoleError("WaziPOS AI isn't set up correctly yet")
        except anthropic.APIStatusError as ex:
            if _account_problem(ex):
                log.error("WaziPOS AI is down for everyone: Anthropic account problem (credit or key), see platform.claude.com Billing: %s", ex)
                raise ConsoleError("WaziPOS AI is unavailable right now, please tell WaziPOS support")
            log.warning("Anthropic API error %s: %s", getattr(ex, "status_code", None), ex)
            raise ConsoleError("WaziPOS AI couldn't answer just now — try again")
        run.add(r.model or t["model"], r.usage)
        cont = getattr(r, "container", None)
        if cont is not None and getattr(cont, "id", None):
            container_id = cont.id
        content = [_dump(b) for b in r.content]
        transcript.append({"role": "assistant", "content": content})  # kept unchanged, pauses included
        for b in content:
            if b.get("type") == "server_tool_use":
                live.note(_describe(b))
        outputs += _outputs(content)
        if _cancelled(turn.pk):
            return {"state": "CANCELLED", "container_id": container_id, "outputs": outputs}
        if r.stop_reason == "pause_turn" and resumes < MAX_RESUMES:
            resumes += 1
            continue
        calls = [b for b in content if b.get("type") == "tool_use"]
        if r.stop_reason == "tool_use" and calls:
            results, ask = [], None
            for b in calls:
                target, reason = _upgrade_input(b) if b.get("name") == UPGRADE_TOOL["name"] else ("", "")
                if b.get("name") != UPGRADE_TOOL["name"]:
                    text, err = "Unknown tool.", True
                elif tier == "ADVANCED":
                    text, err = "You are already the strongest model available. Continue and answer fully.", False
                elif asked or ask is not None:
                    text, err = "The person has already decided about a stronger model. Continue with your current model.", False
                else:
                    target = target if target and ORDER.index(target) > ORDER.index(tier) else ORDER[ORDER.index(tier) + 1]
                    ok, need = afford(target)
                    if ok:
                        ask = {"from": tier, "to": target, "reason": reason, "need": str(need)}
                        continue
                    live.note("A stronger model would help, but there aren't enough tokens for it")
                    text, err = ("A stronger model isn't possible now (not enough tokens). Continue with your current model "
                                 "and do your best; mention briefly that a stronger model could do better."), False
                block = {"type": "tool_result", "tool_use_id": b.get("id"), "content": text}
                if err:
                    block["is_error"] = True
                results.append(block)
            if ask is not None:
                ask["tool_ids"] = [b.get("id") for b in calls]
                ask["other_results"] = results
                return {"state": "UPGRADE", "upgrade": ask, "container_id": container_id, "outputs": outputs}
            transcript.append({"role": "user", "content": results})
            answer_from = len(transcript)
            live.text = ""
            live.flush(force=True)
            continue
        if r.stop_reason == "refusal":
            note = "\n\nI can't help with that request."
        elif r.stop_reason == "max_tokens":
            note = "\n\n(Answer cut short — ask me to continue.)"
        elif r.stop_reason == "pause_turn":
            note = "\n\n(I stopped partway — ask me to continue.)"
        break
    parts = [b.get("text", "") for m in transcript[answer_from - 1:] if m.get("role") == "assistant"
             for b in (m.get("content") or []) if b.get("type") == "text" and b.get("text")]
    answer = ("".join(parts).strip() + note).strip()
    return {"state": "DONE", "answer": answer or "I couldn't put an answer together — try asking differently.",
            "container_id": container_id, "outputs": outputs}


def _save_outputs(client, turn, file_ids):
    """ConsoleFile rows for files the code made (name / type from Anthropic's metadata)."""
    import os

    from aiconsole.models import ConsoleFile

    saved = []
    for fid in dict.fromkeys(file_ids):
        try:
            meta = client.files.retrieve_metadata(fid)
            name = os.path.basename(str(getattr(meta, "filename", "") or "file")) or "file"
            row, _ = ConsoleFile.objects.get_or_create(anthropic_file_id=fid, defaults={
                "user": turn.user, "chat": turn.chat, "origin": ConsoleFile.Origin.GENERATED,
                "kind": ConsoleFile.Kind.IMAGE if str(getattr(meta, "mime_type", "")).startswith("image/") else ConsoleFile.Kind.DATA,
                "name": name[:255], "mime": str(getattr(meta, "mime_type", "") or "")[:120], "size": int(getattr(meta, "size_bytes", 0) or 0),
            })
            saved.append(str(row.pk))
        except Exception as ex:  # noqa: BLE001 — the answer still stands
            log.warning("Console output %s not saved: %s", fid, ex)
    return saved


# ---------------------------------------------------------------- charging

def charge(turn):
    """Take the answer's price from whoever pays. Idempotent per turn. Returns tokens taken."""
    from billing import pricing
    from billing import services as billing
    from billing.models import TokenLedger

    from aiconsole.models import ConsoleTurn, UserTokenLedger
    from aiconsole.services import user_wallet

    if Decimal(turn.cost_usd or 0) <= 0:
        return Decimal("0")  # stopped before anything was used
    price = tokens_for(Decimal(turn.cost_usd))
    key = f"AIC:{turn.pk}"
    label = TIERS.get(turn.tier, TIERS["STANDARD"])["label"]
    try:
        with transaction.atomic():
            if turn.payer == ConsoleTurn.Payer.ENTITY and turn.entity_id:
                w = billing.wallet_for(turn.entity, lock=True)
                w.balance = pricing.q(w.balance - price)
                w.save(update_fields=["balance", "updated"])
                TokenLedger.objects.create(
                    wallet=w, entity=turn.entity, kind=TokenLedger.Kind.SERVICE, meter=f"AI_CONSOLE_{turn.tier}"[:30],
                    tokens=-price, list_tokens=price, balance_after=w.balance, order_value=pricing.q(price * pricing.TOKEN_KES),
                    reference=str(turn.pk), idem_key=key, created_by=turn.user,
                    note=f"WaziPOS AI console: {label.lower()} answer"[:255],
                )
                transaction.on_commit(lambda: billing._maybe_alert(w.pk))
            else:
                w = user_wallet(turn.user, lock=True)
                w.balance = pricing.q(w.balance - price)
                w.save(update_fields=["balance", "updated"])
                UserTokenLedger.objects.create(
                    wallet=w, user=turn.user, kind=UserTokenLedger.Kind.USAGE, meter=f"AI_CONSOLE_{turn.tier}"[:30],
                    tokens=-price, list_tokens=price, balance_after=w.balance, reference=str(turn.pk), idem_key=key,
                    note=f"WaziPOS AI: {label.lower()} answer"[:255],
                )
    except IntegrityError:
        return Decimal("0")
    ConsoleTurn.objects.filter(pk=turn.pk).update(tokens_charged=price)
    return price


# ---------------------------------------------------------------- one turn (Celery)

def afford_for(turn, run):
    """afford(target) for converse: can the payer cover a stronger model on top of what's used so far?"""
    from aiconsole.services import _entity_spendable, user_wallet

    def afford(target):
        need = estimate_tokens(target, max(run.longest, 1000)) + (tokens_for(run.usd) if run.usd > 0 else Decimal("0"))
        if spent_today(turn.user) + need > DAILY_CAP:
            return False, need
        if turn.payer == "ENTITY" and turn.entity_id:
            _bal, room = _entity_spendable(turn.entity)
        else:
            room = user_wallet(turn.user).balance
        return room >= need, need

    return afford


def _save_usage(turn_pk, run, **extra):
    from aiconsole.models import ConsoleTurn

    ConsoleTurn.objects.filter(pk=turn_pk).update(
        model=run.model, input_tokens=run.totals["input"], output_tokens=run.totals["output"],
        cache_read_tokens=run.totals["cache_read"], cache_write_tokens=run.totals["cache_write"],
        web_searches=run.searches, cost_usd=run.usd, **extra)


def finish_cancelled(turn, run):
    """Stopped by the person: the chat isn't grown; what was used is charged (nothing if nothing was)."""
    from aiconsole.models import ConsoleChat
    with transaction.atomic():
        _save_usage(turn.pk, run, status="CANCELLED", error="Stopped by you", finished_at=timezone.now(),
                    pending_transcript=[], pending_container="")
        turn.cost_usd = run.usd
        took = charge(turn)
        if took:
            ConsoleChat.objects.filter(pk=turn.chat_id).update(tokens_charged=F("tokens_charged") + took)


def run_turn(turn_id):
    """Celery: answer one pending question (or carry on after the person decided about an upgrade)."""
    from django.core.cache import cache

    from aiconsole.models import ConsoleChat, ConsoleFile, ConsoleTurn

    turn = ConsoleTurn.objects.select_related("chat", "user", "entity").filter(pk=turn_id, status="PENDING").first()
    if turn is None:
        return
    if turn.user is None:
        ConsoleTurn.objects.filter(pk=turn.pk).update(status="FAILED", error="The person who asked no longer exists")
        return
    chat = turn.chat
    up = dict(turn.upgrade or {})
    if _cancelled(turn.pk):  # stopped while still queued
        finish_cancelled(turn, Run(turn) if turn.pending_transcript else Run())
        cache.delete(CANCEL_KEY(turn.pk))
        return
    resuming = bool(turn.pending_transcript) and up.get("decided") in ("ACCEPT", "REJECT")
    run = Run(turn if resuming else None)
    files = list(ConsoleFile.objects.filter(pk__in=[f.get("id") for f in (turn.files or [])], user=turn.user, deleted=False))
    if resuming:
        transcript = list(turn.pending_transcript)
        container_id = turn.pending_container or chat.container_id
        if up["decided"] == "ACCEPT":
            msg = f"The person approved: you are now running as the {TIERS[turn.tier]['label']} model. Continue and answer fully."
        else:
            msg = "The person chose to stay on the current model. Answer as well as you can with it; don't ask again."
        results = list(up.get("other_results") or []) + [
            {"type": "tool_result", "tool_use_id": tid, "content": msg} for tid in (up.get("tool_ids") or [])]
        transcript.append({"role": "user", "content": results})
    else:
        transcript = list(chat.transcript or []) + [question_message(turn.question, files)]
        container_id = chat.container_id
    live = Live(turn.pk)
    live.text = ""
    live.activity = list(turn.activity or []) if resuming else []
    live.flush(force=True)
    try:
        out = converse(turn, turn.tier, transcript, container_id, live, run, afford_for(turn, run), asked=resuming)
    except ConsoleError as ex:
        _save_usage(turn.pk, run, status="FAILED", error=ex.message[:300], finished_at=timezone.now())
        live.clear()
        return
    except Exception:  # noqa: BLE001
        log.exception("Console turn %s failed", turn.pk)
        _save_usage(turn.pk, run, status="FAILED", error="Something went wrong — try again", finished_at=timezone.now())
        live.clear()
        return
    try:
        _a, client = _client()
        outputs = (list(turn.outputs or []) if resuming else []) + (_save_outputs(client, turn, out["outputs"]) if out["outputs"] else [])
    except ConsoleError:
        outputs = list(turn.outputs or [])

    if out["state"] == "CANCELLED":
        ConsoleTurn.objects.filter(pk=turn.pk).update(outputs=outputs, activity=live.activity[:40])
        finish_cancelled(turn, run)
        cache.delete(CANCEL_KEY(turn.pk))
        live.clear()
        return

    if out["state"] == "UPGRADE":
        # Pause: keep the work so far, ask the person (in the app, plus a push if they've left the screen).
        ask = out["upgrade"]
        _save_usage(turn.pk, run, status="AWAITING_UPGRADE", upgrade=ask, pending_transcript=transcript,
                    pending_container=(out["container_id"] or "")[:120], outputs=outputs, activity=live.activity[:40])
        live.clear()
        try:
            from core.notify import deliver_to_users

            deliver_to_users([turn.user], "WaziPOS AI: use a stronger model?", [
                f"Your question needs the {TIERS[ask['to']]['label']} model: {ask['reason'] or 'it would answer better'}",
                f"It can cost up to {Decimal(ask['need']):,.2f} tokens. Open WaziPOS AI to allow it, keep the current model, or cancel."],
                email=False, push=True, data={"screen": "aiConsole", "chat": str(chat.pk)})
        except Exception:  # noqa: BLE001 — the in-app notice is enough
            pass
        return

    with transaction.atomic():
        c = ConsoleChat.objects.select_for_update().get(pk=chat.pk)
        c.transcript = transcript  # only a finished exchange is kept: the transcript stays valid
        c.container_id = (out["container_id"] or "")[:120]
        c.turns += 1
        c.last_input_tokens = min(run.longest, 2_000_000_000)
        c.tier = turn.tier
        if not c.title:
            c.title = turn.question.strip().split("\n")[0][:80] or (files[0].name[:80] if files else "New chat")
        c.save(update_fields=["transcript", "container_id", "turns", "last_input_tokens", "title", "tier", "updated"])
        if files:
            ConsoleFile.objects.filter(pk__in=[f.pk for f in files], chat__isnull=True).update(chat=c)
        _save_usage(turn.pk, run, status="DONE", answer=out["answer"], activity=live.activity[:40], outputs=outputs,
                    finished_at=timezone.now(), pending_transcript=[], pending_container="")
        turn.cost_usd = run.usd
        took = charge(turn)
        ConsoleChat.objects.filter(pk=c.pk).update(tokens_charged=F("tokens_charged") + took)
    live.clear()
