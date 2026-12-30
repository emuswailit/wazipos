# aiconsole/services.py — WaziPOS AI console actions (POST /api/v1/ai-console/ {action, …}).
#
#   Everyone (signed in):
#     GetConsoleHome                       balances, who can pay, tiers, chats, token packs
#     GetConsoleChat {chat}                the chat's turns; a running answer streams via the cache
#     AskConsole {question, tier, chat?, files?: [ids], payer?: USER|ENTITY}
#     DeleteConsoleChat {chat} · RenameConsoleChat {chat, title} · DeleteConsoleFile {file}
#     GetUserTokens {page?}                the person's token history
#     BuyUserTokens {pack | amount, method: MOBILE|WALLET, phone?}
#         MOBILE: a mobile money prompt to ANY Safaricom / Airtel number (start_subscription_payment,
#                 purpose USER_TOKENS, recorded against the platform business); tokens arrive when paid.
#         WALLET: a send from the person's own WaziPOS wallet to WaziPOS's collection account; JamboPay
#                 SMSes them an OTP (ConfirmWalletTokens) — then it is tracked like a mobile payment.
#     ConfirmWalletTokens {transaction, otp} · ResendWalletTokensOtp {transaction}
#     RefreshUserTopUp {payment_id}
#     ResolveConsoleUpgrade {turn, decision: ACCEPT|REJECT|CANCEL}  the AI asked for a stronger model
#     CancelConsoleTurn {turn}             stop a running (or paused) answer; what it used is charged
#   Uploads: POST /api/v1/ai-console/upload/ (multipart "file"); downloads of files the AI made:
#   GET /api/v1/ai-console/files/<id>/.
#
# Who pays: the person's own tokens (UserTokenWallet), or — for the owner / administrators of the
# business they're working in (not the platform "Default" business) — that business's tokens.

import logging
import os
from datetime import timedelta
from decimal import Decimal

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.utils import timezone

from aiconsole import engine
from aiconsole.engine import TIERS, ConsoleError

log = logging.getLogger(__name__)

MAX_FILE_MB = 30
MAX_FILES_PER_QUESTION = 10
IMAGE_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}
TEXT_EXT = {".txt", ".md", ".markdown"}
DATA_EXT = {".csv", ".tsv", ".xlsx", ".xls", ".xlsm", ".docx", ".doc", ".pptx", ".json", ".xml", ".py", ".js", ".ts",
            ".html", ".htm", ".sql", ".yaml", ".yml", ".zip", ".rtf", ".odt", ".ods"}
WALLET_BUY_TTL = 30 * 60


def _s(x):
    return f"{Decimal(x or 0):.2f}"


def _when(d):
    return d.isoformat() if d else None


# ---------------------------------------------------------------- wallets and payers

def user_wallet(user, lock=False):
    from aiconsole.models import UserTokenWallet

    if lock:
        w, _ = UserTokenWallet.objects.get_or_create(user=user)
        return UserTokenWallet.objects.select_for_update().get(pk=w.pk)
    w, _ = UserTokenWallet.objects.get_or_create(user=user)
    return w


def business_payer(user):
    """The business whose tokens this person may spend here, or None (owner / admins, not the platform business)."""
    from authentication.utils.platform_entity import is_platform_entity
    from billing import services as billing

    e = getattr(user, "entity", None)
    if e is None or is_platform_entity(e) or getattr(e, "is_demo", False):
        return None
    try:
        return e if billing.is_entity_admin(user, e) else None
    except Exception:  # noqa: BLE001
        return None


def _entity_spendable(e):
    from billing import pricing
    from billing import services as billing

    w = billing.wallet_for(e)
    floor = -pricing.OVERDRAFT_TOKENS if w.has_topped_up else Decimal("0")
    return w.balance, w.balance - floor


def _payer(user, choice):
    """("USER", None) or ("ENTITY", entity) — the business only when it is allowed to pay."""
    e = business_payer(user)
    choice = str(choice or "").upper()
    if choice == "ENTITY":
        if e is None:
            raise ConsoleError("Only the owner or an administrator of a business can use its tokens here")
        return "ENTITY", e
    return "USER", None


def _tier(value):
    t = str(value or "STANDARD").upper()
    if t not in TIERS:
        raise ConsoleError("Pick Economy, Standard or Advanced")
    return t


# ---------------------------------------------------------------- home

def _chat_row(c):
    return {"id": str(c.pk), "title": c.title or "New chat", "tier": c.tier, "turns": c.turns,
            "tokens_charged": _s(c.tokens_charged), "updated": _when(c.updated)}


def _packs():
    from billing import pricing

    cat = pricing.catalogue("Default")
    return {k: cat[k] for k in ("token_kes", "packs", "custom", "test_discount_pct")}


def get_home(user, data):
    from aiconsole.models import ConsoleChat

    w = user_wallet(user)
    e = business_payer(user)
    biz = None
    if e is not None:
        bal, spendable = _entity_spendable(e)
        biz = {"id": str(e.pk), "title": e.title, "balance": _s(bal), "spendable": _s(spendable)}
    from payments.utils.user_wallets import wallet_of

    uw = wallet_of(user)
    wallet = {"open": bool(uw and uw.account_number and uw.status in ("ACTIVE", "REOPEN")),
              "account": uw.account_number if uw else None}
    return {
        "balance": _s(w.balance),
        "business": biz,
        "wallet": wallet,
        "phone": getattr(user, "phone", "") or "",
        "spent_today": _s(engine.spent_today(user)),
        "daily_cap": _s(engine.DAILY_CAP),
        "markup": str(engine.MARKUP),
        "tiers": [{"value": k, "label": v["label"], "hint": v["hint"], "model": v["model"]} for k, v in TIERS.items()],
        "chats": [_chat_row(c) for c in ConsoleChat.objects.filter(user=user)[:60]],
        "pricing": _packs(),
        "limits": {"max_file_mb": MAX_FILE_MB, "max_files": MAX_FILES_PER_QUESTION},
    }


# ---------------------------------------------------------------- chats

def _own_chat(user, chat_id):
    from aiconsole.models import ConsoleChat

    c = ConsoleChat.objects.filter(pk=str(chat_id or "") or None, user=user).first()
    if c is None:
        raise ConsoleError("That chat does not exist")
    return c


def _file_row(f):
    return {"id": str(f.pk), "name": f.name, "kind": f.kind, "mime": f.mime, "size": f.size, "origin": f.origin}


def _turn_row(t, outputs_by_id):
    row = {
        "id": str(t.pk), "question": t.question, "files": t.files or [], "answer": t.answer, "activity": t.activity or [],
        "outputs": [outputs_by_id[o] for o in (t.outputs or []) if o in outputs_by_id],
        "status": t.status, "error": t.error, "tier": t.tier, "payer": t.payer, "web_searches": t.web_searches,
        "tokens_charged": _s(t.tokens_charged), "created": _when(t.created), "finished_at": _when(t.finished_at),
    }
    if t.status == "PENDING":
        live = cache.get(engine.LIVE_KEY(t.pk)) or {}
        row["answer"] = live.get("text", "")
        row["activity"] = live.get("activity", []) or (t.activity or [])
        row["stopping"] = bool(cache.get(engine.CANCEL_KEY(t.pk)))
    if t.status == "AWAITING_UPGRADE":
        up = t.upgrade or {}
        row["upgrade"] = {"from": up.get("from"), "to": up.get("to"), "reason": up.get("reason", ""), "need": _s(up.get("need") or 0),
                          "used": _s(engine.tokens_for(Decimal(t.cost_usd)) if t.cost_usd else 0),
                          "from_label": engine.TIERS.get(up.get("from"), {}).get("label", ""),
                          "to_label": engine.TIERS.get(up.get("to"), {}).get("label", "")}
    return row


def get_chat(user, data):
    from aiconsole.models import ConsoleFile, ConsoleTurn

    c = _own_chat(user, data.get("chat"))
    turns = list(ConsoleTurn.objects.filter(chat=c).order_by("created"))
    # A turn stuck for 16 minutes (worker died) is failed so the chat can go on; nothing was charged.
    stale = timezone.now() - timedelta(minutes=16)
    for t in turns:
        if t.status == "AWAITING_UPGRADE" and (t.started_at or t.created) < timezone.now() - timedelta(hours=24):
            _cancel_awaiting(t, "Not answered within a day — cancelled")  # left unanswered: charge what was used
            t.refresh_from_db()
        if t.status == "PENDING" and (t.started_at or t.created) < stale:
            ConsoleTurn.objects.filter(pk=t.pk, status="PENDING").update(status="FAILED", error="Took too long — try again", finished_at=timezone.now())
            t.status, t.error = "FAILED", "Took too long — try again"
    out_ids = [o for t in turns for o in (t.outputs or [])]
    outputs = {str(f.pk): _file_row(f) for f in ConsoleFile.objects.filter(pk__in=out_ids, user=user, deleted=False)} if out_ids else {}
    return {"chat": _chat_row(c), "turns": [_turn_row(t, outputs) for t in turns], "pending": any(t.status == "PENDING" for t in turns),
            "awaiting": any(t.status == "AWAITING_UPGRADE" for t in turns),
            "long": c.last_input_tokens > 150_000}


def ask(user, data):
    from aiconsole.models import ConsoleChat, ConsoleFile, ConsoleTurn
    from aiconsole.tasks import console_answer

    question = str(data.get("question") or "").strip()
    file_ids = [str(x) for x in (data.get("files") or []) if x][:MAX_FILES_PER_QUESTION]
    if not question and not file_ids:
        raise ConsoleError("Type a question or attach a file")
    if len(question) > 20000:
        raise ConsoleError("That's too long for one message — attach it as a file instead")
    tier = _tier(data.get("tier"))
    payer, entity = _payer(user, data.get("payer"))
    files = list(ConsoleFile.objects.filter(pk__in=file_ids, user=user, deleted=False, origin="UPLOAD")) if file_ids else []
    if len(files) != len(set(file_ids)):
        raise ConsoleError("One of the attached files is gone — attach it again")

    chat = _own_chat(user, data.get("chat")) if data.get("chat") else None
    if chat and ConsoleTurn.objects.filter(chat=chat, status="PENDING", created__gte=timezone.now() - timedelta(minutes=16)).exists():
        raise ConsoleError("Wait for the answer to finish first")
    if chat and ConsoleTurn.objects.filter(chat=chat, status="AWAITING_UPGRADE").exists():
        raise ConsoleError("Answer the question about a stronger model first (or cancel it)")
    if engine.spent_today(user) >= engine.DAILY_CAP:
        raise ConsoleError(f"Today's limit of {engine.DAILY_CAP:,.0f} tokens on WaziPOS AI is used up. It resets at midnight.")

    # What the question can cost at most, against what the payer holds.
    transcript = list(chat.transcript or []) if chat else []
    prompt = engine.count_prompt(tier, transcript + [engine.question_message(question or "See the attached file(s).", files)])
    if prompt > engine.MAX_PROMPT:
        raise ConsoleError("This chat has grown too long. Start a new chat (you can attach what you need again).")
    need = engine.estimate_tokens(tier, prompt)
    if payer == "ENTITY":
        _bal, spendable = _entity_spendable(entity)
        if spendable < need:
            raise ConsoleError(f"This question can cost up to {need:,.2f} tokens; {entity.title} has {_bal:,.2f}. "
                               "Top up from Billing, pick a cheaper tier or start a new chat.")
    else:
        w = user_wallet(user)
        if w.balance < need:
            raise ConsoleError(f"This question can cost up to {need:,.2f} tokens; you have {w.balance:,.2f}. "
                               "Buy tokens, pick a cheaper tier or start a new chat.", ["NEED_TOKENS"])

    if chat is None:
        chat = ConsoleChat.objects.create(user=user, tier=tier)
    elif chat.tier != tier:
        ConsoleChat.objects.filter(pk=chat.pk).update(tier=tier)
    turn = ConsoleTurn.objects.create(
        chat=chat, user=user, payer=payer, entity=entity, tier=tier, question=question or "See the attached file(s).",
        files=[{"id": str(f.pk), "name": f.name, "kind": f.kind} for f in files], started_at=timezone.now(),
    )
    console_answer.delay(str(turn.pk))
    return {"chat": _chat_row(chat), "turn": str(turn.pk), "estimate": _s(need)}


def _uuid(value):
    import uuid

    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


def _own_turn(user, turn_id):
    from aiconsole.models import ConsoleTurn

    tid = _uuid(turn_id)
    t = ConsoleTurn.objects.select_related("chat", "entity", "user").filter(pk=tid, user=user).first() if tid else None
    if t is None:
        raise ConsoleError("Question not found")
    return t


def _cancel_awaiting(t, why="Cancelled by you"):
    with transaction.atomic():
        from aiconsole.models import ConsoleTurn

        if not ConsoleTurn.objects.select_for_update().filter(pk=t.pk, status="AWAITING_UPGRADE").exists():
            return
        engine.finish_cancelled(t, engine.Run(t))
        ConsoleTurn.objects.filter(pk=t.pk).update(error=why)


def resolve_upgrade(user, data):
    """The person's answer to "use a stronger model?": ACCEPT (switch and go on), REJECT (go on as is), CANCEL."""
    from aiconsole.models import ConsoleTurn
    from aiconsole.tasks import console_answer

    t = _own_turn(user, data.get("turn"))
    decision = str(data.get("decision") or "").upper()
    if decision not in ("ACCEPT", "REJECT", "CANCEL"):
        raise ConsoleError("Choose upgrade, keep or cancel")
    if t.status != "AWAITING_UPGRADE":
        raise ConsoleError("This question isn't waiting for a decision any more")
    if decision == "CANCEL":
        _cancel_awaiting(t)
        return {"turn": str(t.pk), "status": "CANCELLED"}
    up = dict(t.upgrade or {})
    tier = t.tier
    if decision == "ACCEPT":
        tier = up.get("to") if up.get("to") in engine.TIERS else t.tier
        need = Decimal(str(up.get("need") or 0))
        if engine.spent_today(user) + need > engine.DAILY_CAP:
            raise ConsoleError(f"The stronger model could pass today's limit of {engine.DAILY_CAP:,.0f} tokens. Keep the current model or cancel.")
        if t.payer == "ENTITY" and t.entity_id:
            bal, room = _entity_spendable(t.entity)
            if room < need:
                raise ConsoleError(f"The stronger model can cost up to {need:,.2f} tokens; {t.entity.title} has {bal:,.2f}. "
                                   "Top up from Billing, keep the current model or cancel.")
        elif user_wallet(user).balance < need:
            raise ConsoleError(f"The stronger model can cost up to {need:,.2f} tokens; you have {user_wallet(user).balance:,.2f}. "
                               "Buy tokens, keep the current model or cancel.", ["NEED_TOKENS"])
    up["decided"] = decision
    n = ConsoleTurn.objects.filter(pk=t.pk, status="AWAITING_UPGRADE").update(
        status="PENDING", tier=tier, upgrade=up, started_at=timezone.now(), error="")
    if not n:
        raise ConsoleError("This question isn't waiting for a decision any more")
    console_answer.delay(str(t.pk))
    return {"turn": str(t.pk), "status": "PENDING", "tier": tier}


def cancel_turn(user, data):
    """Stop a question: a running answer stops at its next step (what it used is charged); a paused one ends now."""
    t = _own_turn(user, data.get("turn"))
    if t.status == "AWAITING_UPGRADE":
        _cancel_awaiting(t)
        return {"turn": str(t.pk), "status": "CANCELLED"}
    if t.status != "PENDING":
        raise ConsoleError("This answer has already finished")
    cache.set(engine.CANCEL_KEY(t.pk), 1, 30 * 60)
    return {"turn": str(t.pk), "status": "STOPPING"}


def delete_chat(user, data):
    from aiconsole.models import ConsoleFile

    c = _own_chat(user, data.get("chat"))
    ids = list(ConsoleFile.objects.filter(chat=c, deleted=False).values_list("anthropic_file_id", flat=True))
    ConsoleFile.objects.filter(chat=c).update(deleted=True)
    c.delete()
    _delete_remote(ids)
    return {"deleted": True}


def rename_chat(user, data):
    c = _own_chat(user, data.get("chat"))
    title = str(data.get("title") or "").strip()[:120]
    if not title:
        raise ConsoleError("Enter a name")
    c.title = title
    c.save(update_fields=["title", "updated"])
    return _chat_row(c)


def _delete_remote(file_ids):
    if not file_ids:
        return
    try:
        _a, client = engine._client()
    except ConsoleError:
        return
    for fid in file_ids:
        try:
            client.files.delete(fid)
        except Exception as ex:  # noqa: BLE001
            log.info("Console file %s not deleted at Anthropic: %s", fid, ex)


# ---------------------------------------------------------------- files

def classify(name, mime):
    """(kind, mime to send) for an upload, or ConsoleError when it isn't supported."""
    ext = os.path.splitext(name or "")[1].lower()
    mime = (mime or "").lower()
    if mime in IMAGE_TYPES or ext in (".jpg", ".jpeg", ".png", ".gif", ".webp"):
        m = mime if mime in IMAGE_TYPES else {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
                                                ".gif": "image/gif", ".webp": "image/webp"}[ext]
        return "IMAGE", m
    if mime == "application/pdf" or ext == ".pdf":
        return "DOCUMENT", "application/pdf"
    if ext in TEXT_EXT or mime == "text/plain":
        return "DOCUMENT", "text/plain"
    if ext in DATA_EXT:
        return "DATA", mime or "application/octet-stream"
    raise ConsoleError("That file type isn't supported. Use images, PDF, Word, Excel, PowerPoint, CSV or text files.")


def upload(user, f):
    from aiconsole.models import ConsoleFile

    if f is None:
        raise ConsoleError("Pick a file")
    if f.size > MAX_FILE_MB * 1024 * 1024:
        raise ConsoleError(f"Files can be up to {MAX_FILE_MB} MB")
    name = os.path.basename(str(f.name or "file"))[:255] or "file"
    kind, mime = classify(name, getattr(f, "content_type", ""))
    _a, client = engine._client()
    try:
        up = client.files.upload(file=(name, f.read(), mime))
    except Exception as ex:  # noqa: BLE001
        log.warning("Console upload failed: %s", ex)
        raise ConsoleError("The file couldn't be uploaded — try again")
    row = ConsoleFile.objects.create(user=user, origin=ConsoleFile.Origin.UPLOAD, kind=kind, name=name, mime=mime,
                                     size=f.size, anthropic_file_id=up.id)
    return _file_row(row)


def delete_file(user, data):
    from aiconsole.models import ConsoleFile

    f = ConsoleFile.objects.filter(pk=str(data.get("file") or "") or None, user=user, deleted=False).first()
    if f is None:
        raise ConsoleError("That file does not exist")
    if f.chat_id and f.origin == "UPLOAD":
        raise ConsoleError("This file is part of a chat; delete the chat to remove it")
    f.deleted = True
    f.save(update_fields=["deleted"])
    _delete_remote([f.anthropic_file_id])
    return {"deleted": True}


def download(user, file_id):
    """(bytes, name, mime) of a file the AI made (uploads can't be downloaded back from Anthropic)."""
    from aiconsole.models import ConsoleFile

    f = ConsoleFile.objects.filter(pk=file_id, user=user, deleted=False, origin="GENERATED").first()
    if f is None:
        raise ConsoleError("That file does not exist")
    _a, client = engine._client()
    try:
        body = client.files.download(f.anthropic_file_id).read()
    except Exception as ex:  # noqa: BLE001
        log.warning("Console download %s failed: %s", f.pk, ex)
        raise ConsoleError("The file couldn't be fetched — try again")
    return body, f.name, f.mime or "application/octet-stream"


def cleanup_unsent_files():
    from aiconsole.models import ConsoleFile

    old = ConsoleFile.objects.filter(origin="UPLOAD", chat__isnull=True, deleted=False, created__lt=timezone.now() - timedelta(days=1))
    ids = list(old.values_list("anthropic_file_id", flat=True)[:500])
    ConsoleFile.objects.filter(anthropic_file_id__in=ids).update(deleted=True)
    _delete_remote(ids)
    return len(ids)


# ---------------------------------------------------------------- tokens: history

def ledger(user, data):
    from aiconsole.models import UserTokenLedger

    try:
        page = max(1, int(data.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    qs = UserTokenLedger.objects.filter(user=user)
    rows = qs[(page - 1) * 30: page * 30]
    return {"page": page, "count": qs.count(), "results": [
        {"id": str(r.pk), "kind": r.kind, "tokens": _s(r.tokens), "balance_after": _s(r.balance_after),
         "note": r.note, "created": _when(r.created)} for r in rows]}


# ---------------------------------------------------------------- tokens: buying

def _pack(data):
    from billing import pricing

    code = str(data.get("pack") or "").strip().upper()
    if code and code != "CUSTOM":
        p = pricing.pack(code)
        if not p:
            raise ConsoleError("Pick a token pack")
        return p
    try:
        kes = Decimal(str(data.get("amount")))
    except Exception:
        raise ConsoleError("Enter how much to pay")
    if not kes.is_finite() or kes != kes.to_integral_value():
        raise ConsoleError("Enter whole shillings")
    if kes < pricing.MIN_CUSTOM_KES or kes > pricing.MAX_CUSTOM_KES:
        raise ConsoleError(f"Pay between KES {pricing.MIN_CUSTOM_KES:,.0f} and KES {pricing.MAX_CUSTOM_KES:,.0f}")
    return pricing.custom_pack_paid(kes)


def _platform():
    from authentication.utils.platform_entity import platform_entity

    e = platform_entity()
    if e is None:
        raise ConsoleError("Token sales aren't set up yet. Nothing was charged.")
    return e


def buy(user, data):
    method = str(data.get("method") or "MOBILE").upper()
    p = _pack(data)
    if method == "WALLET":
        return _buy_from_wallet(user, p)
    from payments.utils.collection import revenue_account_or_none
    from subscriptions.views import start_subscription_payment

    from billing.services import platform_payout_account

    phone = str(data.get("phone") or "").strip()
    if not phone:
        raise ConsoleError("Enter the M-Pesa or Airtel Money number to pay from")
    wazipos, account = platform_payout_account()
    if not revenue_account_or_none() and (wazipos is None or account is None):
        raise ConsoleError("WaziPOS can't take token payments right now. Nothing was charged. Please contact WaziPOS support.")
    resp = start_subscription_payment(_platform(), user, phone, amount=p["pay_kes"], purpose="USER_TOKENS", tokens=p["tokens"])
    body = getattr(resp, "data", None) or {}
    if str(body.get("response_code")) != "0":
        raise ConsoleError("Payment not started", [body.get("response_message") or "The payment prompt could not be sent"])
    pay = body.get("payment") or {}
    return {"method": "MOBILE", "payment_id": str(pay.get("payment_id")), "reference_number": pay.get("reference_number"),
            "kes": _s(p["pay_kes"]), "tokens": _s(p["tokens"]), "bonus": _s(p["bonus"]), "status": "PENDING"}


def _wallet_err(e):
    from payments.utils.user_wallets import WalletError

    if isinstance(e, WalletError):
        errs = list(getattr(e, "errors", None) or [str(e)])
        raw = getattr(e, "raw", None)
        if raw:
            errs.append(f"JAMBOPAY_RAW:{raw}")
        return ConsoleError(str(e), errs)
    return e


def _buy_from_wallet(user, p):
    """Step 1: ask JamboPay to send the price from the person's wallet to WaziPOS's collection account (OTP)."""
    from payments.utils import user_wallets
    from payments.utils.collection import revenue_account_or_none

    account = revenue_account_or_none()
    if not account:
        raise ConsoleError("Paying for tokens from a wallet isn't set up yet. Pay by mobile money instead.")
    try:
        tx = user_wallets.start_payout(user, p["pay_kes"], "WALLET", account, None, "WaziPOS tokens",
                                       narration=f"WaziPOS tokens ({p['tokens']:,.0f})",
                                       note=f"Enter the OTP sent to your phone to buy {p['tokens']:,.0f} tokens")
    except Exception as e:  # noqa: BLE001
        raise _wallet_err(e)
    cache.set(f"aiconsole:wbuy:{tx.pk}", {"user": str(user.pk), "tokens": str(p["tokens"]), "kes": str(p["pay_kes"])}, WALLET_BUY_TTL)
    return {"method": "WALLET", "transaction": str(tx.pk), "status": "AWAITING_OTP", "kes": _s(p["pay_kes"]), "tokens": _s(p["tokens"]),
            "bonus": _s(p["bonus"])}


def confirm_wallet(user, data):
    """Step 2: the OTP releases the send; the tokens arrive once JamboPay confirms it (like a mobile payment)."""
    from payments.utils import user_wallets
    from subscriptions.models import SubscriptionPayment

    tx_id = str(data.get("transaction") or "")
    parked = cache.get(f"aiconsole:wbuy:{tx_id}")
    if not parked or parked.get("user") != str(user.pk):
        raise ConsoleError("This purchase has expired. Start again.")
    try:
        tx = user_wallets.authorize_payout({"transaction": tx_id, "otp": data.get("otp")}, user)
    except Exception as e:  # noqa: BLE001
        raise _wallet_err(e)
    cache.delete(f"aiconsole:wbuy:{tx_id}")
    try:
        pay = SubscriptionPayment.objects.create(
            reference_number=tx.reference_number, amount=Decimal(parked["kes"]), months=1, purpose="USER_TOKENS",
            tokens=Decimal(parked["tokens"]), entity=_platform(), owner=user, status="PENDING",
            description="Paid from your WaziPOS wallet — confirming.", psp_reference_number=(tx.psp_reference or "")[:120] or None,
        )
    except IntegrityError:
        raise ConsoleError("This purchase was already confirmed")
    return {"method": "WALLET", "payment_id": str(pay.pk), "reference_number": pay.reference_number, "status": "PENDING",
            "kes": _s(pay.amount), "tokens": _s(pay.tokens)}


def resend_wallet_otp(user, data):
    from payments.utils import user_wallets

    tx_id = str(data.get("transaction") or "")
    parked = cache.get(f"aiconsole:wbuy:{tx_id}")
    if not parked or parked.get("user") != str(user.pk):
        raise ConsoleError("This purchase has expired. Start again.")
    try:
        user_wallets.resend_payout_otp({"transaction": tx_id}, user)
    except Exception as e:  # noqa: BLE001
        raise _wallet_err(e)
    cache.set(f"aiconsole:wbuy:{tx_id}", parked, WALLET_BUY_TTL)
    return {"transaction": tx_id, "status": "AWAITING_OTP"}


def refresh_topup(user, data):
    from billing.services import _recheck_topup
    from subscriptions.models import SubscriptionPayment

    p = SubscriptionPayment.objects.filter(pk=str(data.get("payment_id") or "") or None, owner=user, purpose="USER_TOKENS").first()
    if p is None:
        raise ConsoleError("That purchase does not exist")
    if p.status == "PENDING" and (timezone.now() - p.created).total_seconds() > 15:
        _recheck_topup(p)
    return {"payment_id": str(p.pk), "status": p.status, "description": p.description, "tokens": _s(p.tokens), "kes": _s(p.amount),
            "balance": _s(user_wallet(user).balance)}


def credit_user_topup(payment):
    """A USER_TOKENS payment succeeded: credit the person's tokens once (pack bonus as its own row)."""
    from billing import pricing

    from aiconsole.models import UserTokenLedger

    tokens = Decimal(str(payment.tokens or 0)) or Decimal(str(payment.amount or 0))
    paid = pricing.q(payment.amount)
    bonus = max(Decimal("0"), pricing.q(tokens - paid / pricing.TOKEN_KES))
    base = pricing.q(tokens - bonus)
    user = payment.owner
    if user is None:
        return None
    try:
        with transaction.atomic():
            if UserTokenLedger.objects.filter(idem_key=f"UTOPUP:{payment.pk}").exists():
                return None
            w = user_wallet(user, lock=True)
            w.balance = pricing.q(w.balance + base)
            UserTokenLedger.objects.create(wallet=w, user=user, kind=UserTokenLedger.Kind.TOPUP, tokens=base, balance_after=w.balance,
                                           reference=payment.reference_number or "", idem_key=f"UTOPUP:{payment.pk}", payment=payment,
                                           note=f"Paid KES {paid:,.0f}")
            if bonus > 0:
                w.balance = pricing.q(w.balance + bonus)
                UserTokenLedger.objects.create(wallet=w, user=user, kind=UserTokenLedger.Kind.BONUS, tokens=bonus, balance_after=w.balance,
                                               reference=payment.reference_number or "", idem_key=f"UBONUS:{payment.pk}", payment=payment,
                                               note="Pack bonus")
            w.has_topped_up = True
            w.save()
    except IntegrityError:
        return None
    # Mobile money normally lands in WaziPOS's own collection account; only if it fell back to the
    # escrow till (no collection account set) is it paid on to the WAZIPOS business's payout account.
    try:
        from payments.models import OrderPayouts, PayInRoutes
        from payments.utils.collection_payouts import _pay

        from billing.services import platform_payout_account

        if PayInRoutes.objects.filter(reference=str(payment.reference_number or "")[:64], route=PayInRoutes.Route.FALLBACK).exists():
            wazipos, _account = platform_payout_account()
            if wazipos is not None:
                _pay("token_topup", payment.pk, payment.reference_number, wazipos, gross=paid,
                     payee_entity=wazipos, payee_kind=OrderPayouts.PayeeKind.VENDOR, note="WaziPOS AI tokens bought")
    except Exception as ex:  # noqa: BLE001 — the tokens are already credited
        log.error("User token top-up %s payout not queued: %s", payment.pk, ex)
    try:
        from core.notify import deliver_to_users, parties, party, party_name

        deliver_to_users([user], "Payment receipt · WaziPOS AI tokens added",
                         [f"{party_name(user, 'You')} paid WaziPOS KES {paid:,.0f}: {tokens:,.2f} tokens are in your WaziPOS AI balance.",
                          *parties(party(user, "You"), party("WaziPOS", business=True)), f"Reference: {payment.reference_number or '-'}"],
                         email=True, push=True)
    except Exception:  # noqa: BLE001 — a notice only
        pass
    return w
