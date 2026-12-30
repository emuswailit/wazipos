# payments/utils/escrow_pin_admin.py
#
# PINs of WaziPOS's two JamboPay accounts, for the system super admin (JamboPay screen → PIN cards):
#   ESCROW      the escrow account     WAZIPOS_SYSTEM_TILL_PIN / WAZIPOS_SYSTEM_TILL_PHONE
#   COLLECTION  the collection account WAZIPOS_COLLECTION_PIN  / WAZIPOS_COLLECTION_PHONE
# Automatic payouts (order_payouts._auto_release_escrow) leave from ONE of them: the collection
# account in collect-all mode (payments/utils/collection.collect_all_on), else the escrow. Every
# action takes {"account": "ESCROW" | "COLLECTION"} (default ESCROW). A PIN lives ONLY in
# backend/.env or is typed by the super admin: it is never stored in the database, logged,
# cached or sent back (user rule).
#
# POST /payments/admin/wallet-pin (payments/views.walletPinAdminAPIView), actions:
#   EscrowPinStatus                 escrow account, holder phone, is the .env PIN loaded (masked:
#                                   length + fingerprint), accepted / refused by JamboPay, paused,
#                                   due releases waiting
#   EscrowCheckEnvPin               ask JamboPay whether the .env PIN is right (3 checks / 15 min);
#                                   right -> releases may run (clears an earlier refusal)
#   EscrowSetPin {pin}              first PIN for the escrow's profile (typed, never stored)
#   EscrowChangePin {pin}           change it at JamboPay. If it now differs from .env, the .env PIN
#                                   is marked stale at once so it is never tried (no lock-out) and the
#                                   admin is told to put the new PIN in .env and restart
#   EscrowPauseAutoRelease          stop automatic releases (they wait for the OTP instead)
#   EscrowResumeAutoRelease         start them again

import hashlib

from decouple import config
from django.utils import timezone

from intergrations.jambopay import client as jambopay
from utils.logging import create_log

PAUSED_KEY = "wazipos:escrow:auto-release-paused"
ACTIONS = {
    "EscrowPinStatus", "EscrowCheckEnvPin", "EscrowSetPin", "EscrowChangePin",
    "EscrowPauseAutoRelease", "EscrowResumeAutoRelease",
}


def is_escrow_action(action):
    return str(action or "") in ACTIONS


# ---------------------------------------------------------------- pause (no PIN involved)

def auto_release_paused():
    """(paused, who / when) — kept in Redis, no expiry."""
    r = jambopay._redis()
    if r is None:
        return False, ""
    try:
        v = r.get(PAUSED_KEY)
    except Exception:
        return False, ""
    if not v:
        return False, ""
    return True, v.decode() if isinstance(v, bytes) else str(v)


def _set_paused(paused, who):
    r = jambopay._redis()
    if r is None:
        from payments.utils.wallet_pin_admin import PinError

        raise PinError(["Redis isn't reachable, so the pause can't be saved. Use ESCROW_AUTO_RELEASE=False in .env instead."], status=503)
    if paused:
        r.set(PAUSED_KEY, f"Paused by {who} on {timezone.localtime().strftime('%d %b %Y %H:%M')}")
    else:
        r.delete(PAUSED_KEY)


# ---------------------------------------------------------------- the two accounts

KEYS = {
    "ESCROW": ("WAZIPOS_SYSTEM_TILL_PIN", "WAZIPOS_SYSTEM_TILL_PHONE", "escrow"),
    "COLLECTION": ("WAZIPOS_COLLECTION_PIN", "WAZIPOS_COLLECTION_PHONE", "collection account"),
}


def _which(data):
    from payments.utils.wallet_pin_admin import PinError

    which = str((data or {}).get("account") or "ESCROW").upper()
    if which not in KEYS:
        raise PinError(["Choose the account: ESCROW or COLLECTION"])
    return which


def active_account():
    """The account automatic payouts leave from now."""
    from payments.utils.collection import pays_from_collection

    return "COLLECTION" if pays_from_collection() else "ESCROW"


def _pin(which):
    """The account's PIN from .env (never logged or stored)."""
    return str(config(KEYS[which][0], default="") or "").strip()


def _phone_raw(which):
    return str(config(KEYS[which][1], default="") or "").strip()


def _holder_phone(which):
    from payments.utils.wallet_pin_admin import normalise_phone

    return normalise_phone(_phone_raw(which))


def _fp(which):
    """Same fingerprint as payout_core._pin_fp for the active account (never the PIN itself)."""
    return hashlib.sha256(f"{_phone_raw(which)}:{_pin(which)}".encode()).hexdigest()[:24]


def _mark(which, key_prefix, value=None, ttl=None):
    """Set (value) or read (value None) a Redis mark for this account's .env PIN."""
    r = jambopay._redis()
    if r is None:
        return None
    try:
        if value is None:
            v = r.get(key_prefix + _fp(which))
            return v.decode() if isinstance(v, bytes) else v
        r.set(key_prefix + _fp(which), value, ex=ttl)
    except Exception:
        return None
    return None


def _account_number(which):
    from payments.utils import collection as c

    if which == "COLLECTION":
        return c.platform_collection_wallet()
    return (c.platform_escrow_wallet() or str(config(c.COLLECTION_ACCOUNT_KEY, default="") or "").strip()
            or c._recorded("ESCROW"))


def account_of_phone(phone):
    """Which of the two accounts (ESCROW / COLLECTION) this normalised phone holds, or None."""
    for which in KEYS:
        if phone and _holder_phone(which) == phone:
            return which
    return None


def _describe(which):
    from payments.utils import payout_core

    return payout_core.describe_till_pin(KEYS[which][0])


# ---------------------------------------------------------------- status

def _due(which):
    from django.db.models import Q, Sum

    from payments.models import OrderPayouts
    from payments.utils.collection import REVENUE_PAYOUT_KINDS
    from payments.utils.order_payouts import AUTO_RELEASE_KINDS, COLLECT_ALL_DELIBERATE, MIN_PAYOUT

    number = _account_number(which)
    due = OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, amount__gte=MIN_PAYOUT)
    if which == "COLLECTION":
        due = (due.exclude(payee_kind__in=COLLECT_ALL_DELIBERATE).exclude(order_kind__in=REVENUE_PAYOUT_KINDS)
               .filter(Q(entity_account__isnull=False) | Q(user_account__isnull=False)))
    else:
        due = due.filter(payee_kind__in=AUTO_RELEASE_KINDS)
    if number:
        due = due.filter(Q(source_account__isnull=True) | Q(source_account="") | Q(source_account=number))
    return due.count(), due.aggregate(n=Sum("amount"))["n"] or 0


def status(which="ESCROW"):
    from payments.utils import payout_core
    from payments.utils.payout_core import _PIN_BAD_KEY, _PIN_OK_KEY

    label = KEYS[which][2]
    pin_key, phone_key = KEYS[which][0], KEYS[which][1]
    number = _account_number(which)
    phone = _holder_phone(which)
    loaded = bool(_pin(which))
    refused = _mark(which, _PIN_BAD_KEY) if loaded else None
    accepted = bool(_mark(which, _PIN_OK_KEY)) if loaded else False
    paused, paused_note = auto_release_paused()
    env_on = payout_core.escrow_auto_release_on()
    active = active_account() == which
    count, total = _due(which) if active else (0, 0)
    if not number:
        where = "Admin → Entity accounts" if which == "ESCROW" else "the WaziPOS business (manage.py wazipos_collection_account)"
        state, text = "NO_ESCROW", f"No WaziPOS {label} is recorded. Record it on {where}."
    elif not active:
        state, text = "INACTIVE", (f"Automatic payouts leave from the {KEYS[active_account()][2]} now, not this account. "
                                   "Its PIN can still be set, changed and checked here.")
    elif not env_on:
        state, text = "OFF", "Automatic payouts are switched off in .env (ESCROW_AUTO_RELEASE=False)."
    elif not loaded:
        state, text = "NO_PIN", f"No PIN in .env ({pin_key}): payouts wait for the OTP."
    elif refused:
        state, text = "REFUSED", f"Stopped: {refused}"
    elif paused:
        state, text = "PAUSED", paused_note
    else:
        state, text = "ON", f"Due payouts go out of the {label} by themselves every 2 minutes."
    return {
        "account": which,
        "active": active,
        "pin_key": pin_key,
        "phone_key": phone_key,
        "state": state,
        "state_text": text,
        "escrow_account": number,
        "holder_phone": phone,
        "auto_release_env": env_on,
        "paused": paused,
        "pin_loaded": loaded,
        # Masked: length, digits only, and a fingerprint that changes when the PIN changes. Never the PIN.
        "pin_description": _describe(which) if loaded else "",
        "pin_accepted": accepted,
        "pin_refused": refused or "",
        "due_count": count,
        "due_total": str(total),
    }


# ---------------------------------------------------------------- actions

def manage(user, data):
    """Returns (message, result) or raises PinError."""
    from payments.utils.payout_core import _PIN_BAD_KEY
    from payments.utils.wallet_pin_admin import PinError, _clean_pin, _pin_call

    if not getattr(user, "is_superuser", False):
        raise PinError(["Only the system super admin manages these PINs"], status=403)
    action = str((data or {}).get("action") or "")
    which = _which(data)
    label = KEYS[which][2]
    who = getattr(user, "email", None) or user.pk
    if action == "EscrowPinStatus":
        return "PIN", status(which)

    if action == "EscrowPauseAutoRelease":
        _set_paused(True, who)
        create_log("info", f"Automatic payouts paused by {who}")
        return "Automatic payouts paused", status(which)
    if action == "EscrowResumeAutoRelease":
        _set_paused(False, who)
        create_log("info", f"Automatic payouts resumed by {who}")
        return "Automatic payouts resumed", status(which)

    phone = _holder_phone(which)
    if not phone:
        raise PinError([f"Set {KEYS[which][1]} in backend/.env to the phone of the {label}'s JamboPay profile, then restart."])

    if action == "EscrowCheckEnvPin":
        pin = _pin(which)
        if not pin:
            raise PinError([f"There is no PIN in backend/.env ({KEYS[which][0]}) to check."])
        try:
            _pin_call("ValidateWalletPin", phone, pin, who)
        except PinError as e:
            if e.status in (400,):  # JamboPay said no: never try this PIN again by itself
                reason = f"JamboPay refused the {label} PIN in .env ({'; '.join(e.errors)[:150]})"
                if which == active_account():
                    from payments.utils import payout_core

                    payout_core.mark_till_pin_refused(reason)
                else:
                    _mark(which, _PIN_BAD_KEY, reason, 30 * 24 * 3600)
            raise
        _accept_env_pin(which)
        return "The PIN in .env is right" + (": automatic payouts can run" if which == active_account() else ""), status(which)

    if action in ("EscrowSetPin", "EscrowChangePin"):
        new_pin = _clean_pin((data or {}).get("pin"))
        _pin_call("SetWalletPin" if action == "EscrowSetPin" else "UpdateWalletPin", phone, new_pin, who)
        result = escrow_pin_changed(phone, new_pin == _pin(which), which)
        result.update(status(which))
        return ("PIN set" if action == "EscrowSetPin" else "PIN changed"), result

    raise PinError([f"Unknown action. Use one of: {', '.join(sorted(ACTIONS))}"])


def _accept_env_pin(which):
    from payments.utils.payout_core import _PIN_BAD_KEY, _PIN_OK_KEY, _PIN_OK_TTL

    r = jambopay._redis()
    if r is None:
        return
    try:
        r.delete(_PIN_BAD_KEY + _fp(which))
        r.set(_PIN_OK_KEY + _fp(which), 1, ex=_PIN_OK_TTL)
    except Exception:
        pass


def escrow_pin_changed(phone, same_as_env, which=None):
    """
    The PIN of one of the two accounts' profiles was set / changed at JamboPay (here or on the
    general PIN panel). `same_as_env`: the new PIN equals the one in .env (compared in memory only).
    """
    from payments.utils.payout_core import _PIN_BAD_KEY

    which = which or account_of_phone(phone) or "ESCROW"
    pin_key = KEYS[which][0]
    if same_as_env:
        _accept_env_pin(which)
        return {"note": "The new PIN matches backend/.env" + (": automatic payouts can run." if which == active_account() else ".")}
    if _pin(which):
        # The .env PIN is now the old one: never try it (it would be refused, and retries can lock the profile).
        _mark(which, _PIN_BAD_KEY, f"the {KEYS[which][2]} PIN was changed in WaziPOS; put the new PIN in backend/.env "
                                   f"({pin_key}) and restart", 30 * 24 * 3600)
    create_log("info", f"{KEYS[which][2].capitalize()} PIN for {phone} changed; .env still has the old one")
    return {"note": f"Now put the new PIN in backend/.env as {pin_key} and restart gunicorn, daphne and celery. "
                    "Until then automatic payouts from it wait (the old PIN is never tried)."}
