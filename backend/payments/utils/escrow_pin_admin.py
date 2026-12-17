# payments/utils/escrow_pin_admin.py
#
# The WaziPOS escrow's PIN, for the system super admin (JamboPay screen → Escrow PIN card).
# Automatic escrow releases (order_payouts._auto_release_escrow) are released with the escrow's
# PIN. The PIN lives ONLY in backend/.env (WAZIPOS_SYSTEM_TILL_PIN) or is typed by the super
# admin: it is never stored in the database, logged, cached or sent back (user rule).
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


# ---------------------------------------------------------------- status

def _holder_phone():
    from payments.utils.wallet_pin_admin import normalise_phone

    return normalise_phone(config("WAZIPOS_SYSTEM_TILL_PHONE", default=""))


def _pin_accepted():
    """The .env PIN was accepted by JamboPay recently (payout_core's 6-hour OK mark)."""
    from payments.utils import payout_core

    r = jambopay._redis()
    if r is None or not payout_core.till_pin():
        return False
    try:
        return bool(r.get(payout_core._PIN_OK_KEY + payout_core._pin_fp()))
    except Exception:
        return False


def status():
    from django.db.models import Q, Sum

    from payments.models import OrderPayouts
    from payments.utils import payout_core
    from payments.utils.collection import collection_account_or_none
    from payments.utils.order_payouts import AUTO_RELEASE_KINDS, MIN_PAYOUT

    escrow = collection_account_or_none()
    phone = _holder_phone()
    loaded = bool(payout_core.till_pin())
    refused = payout_core.till_pin_refused()
    paused, paused_note = auto_release_paused()
    env_on = payout_core.escrow_auto_release_on()
    due = OrderPayouts.objects.filter(status=OrderPayouts.Status.DUE, payee_kind__in=AUTO_RELEASE_KINDS, amount__gte=MIN_PAYOUT)
    if escrow:
        due = due.filter(Q(source_account__isnull=True) | Q(source_account="") | Q(source_account=escrow))
    agg = due.aggregate(n=Sum("amount"))
    if not escrow:
        state, text = "NO_ESCROW", "No WaziPOS escrow account is recorded. Record it under Admin → Entity accounts."
    elif not env_on:
        state, text = "OFF", "Automatic releases are switched off in .env (ESCROW_AUTO_RELEASE=False)."
    elif not loaded:
        state, text = "NO_PIN", "No escrow PIN in .env (WAZIPOS_SYSTEM_TILL_PIN): releases wait for the OTP."
    elif refused:
        state, text = "REFUSED", f"Stopped: {refused}"
    elif paused:
        state, text = "PAUSED", paused_note
    else:
        state, text = "ON", "Due escrow releases go out by themselves every 2 minutes."
    return {
        "state": state,
        "state_text": text,
        "escrow_account": escrow,
        "holder_phone": phone,
        "auto_release_env": env_on,
        "paused": paused,
        "pin_loaded": loaded,
        # Masked: length, digits only, and a fingerprint that changes when the PIN changes. Never the PIN.
        "pin_description": payout_core.describe_till_pin() if loaded else "",
        "pin_accepted": _pin_accepted(),
        "pin_refused": refused or "",
        "due_count": due.count(),
        "due_total": str(agg["n"] or 0),
    }


# ---------------------------------------------------------------- actions

def manage(user, data):
    """Returns (message, result) or raises PinError."""
    from payments.utils import payout_core
    from payments.utils.wallet_pin_admin import PinError, _clean_pin, _pin_call

    if not getattr(user, "is_superuser", False):
        raise PinError(["Only the system super admin manages the escrow PIN"], status=403)
    action = str((data or {}).get("action") or "")
    who = getattr(user, "email", None) or user.pk
    if action == "EscrowPinStatus":
        return "Escrow PIN", status()

    if action == "EscrowPauseAutoRelease":
        _set_paused(True, who)
        create_log("info", f"Automatic escrow releases paused by {who}")
        return "Automatic releases paused", status()
    if action == "EscrowResumeAutoRelease":
        _set_paused(False, who)
        create_log("info", f"Automatic escrow releases resumed by {who}")
        return "Automatic releases resumed", status()

    phone = _holder_phone()
    if not phone:
        raise PinError(["Set WAZIPOS_SYSTEM_TILL_PHONE in backend/.env to the phone of the escrow's JamboPay profile, then restart."])

    if action == "EscrowCheckEnvPin":
        pin = payout_core.till_pin()
        if not pin:
            raise PinError(["There is no escrow PIN in backend/.env (WAZIPOS_SYSTEM_TILL_PIN) to check."])
        try:
            _pin_call("ValidateWalletPin", phone, pin, who)
        except PinError as e:
            if e.status in (400,):  # JamboPay said no: never try this PIN again by itself
                payout_core.mark_till_pin_refused(f"JamboPay refused the escrow PIN in .env ({'; '.join(e.errors)[:150]})")
            raise
        _accept_env_pin()
        return "The PIN in .env is right: automatic releases can run", status()

    if action in ("EscrowSetPin", "EscrowChangePin"):
        new_pin = _clean_pin((data or {}).get("pin"))
        _pin_call("SetWalletPin" if action == "EscrowSetPin" else "UpdateWalletPin", phone, new_pin, who)
        same = new_pin == payout_core.till_pin()
        result = escrow_pin_changed(phone, same)
        result.update(status())
        return ("PIN set" if action == "EscrowSetPin" else "PIN changed"), result

    raise PinError([f"Unknown action. Use one of: {', '.join(sorted(ACTIONS))}"])


def _accept_env_pin():
    from payments.utils import payout_core

    r = jambopay._redis()
    if r is None:
        return
    try:
        r.delete(payout_core._PIN_BAD_KEY + payout_core._pin_fp())
        r.set(payout_core._PIN_OK_KEY + payout_core._pin_fp(), 1, ex=payout_core._PIN_OK_TTL)
    except Exception:
        pass


def escrow_pin_changed(phone, same_as_env):
    """
    The escrow profile's PIN was set / changed at JamboPay (here or on the general PIN panel).
    `same_as_env`: the new PIN equals the one in .env (compared in memory only).
    """
    from payments.utils import payout_core

    if same_as_env:
        _accept_env_pin()
        return {"note": "The new PIN matches backend/.env: automatic releases can run."}
    r = jambopay._redis()
    if r is not None and payout_core.till_pin():
        try:
            # The .env PIN is now the old one: never try it (it would be refused, and retries can lock the profile).
            r.set(payout_core._PIN_BAD_KEY + payout_core._pin_fp(),
                  "the escrow PIN was changed in WaziPOS; put the new PIN in backend/.env (WAZIPOS_SYSTEM_TILL_PIN) and restart",
                  ex=30 * 24 * 3600)
        except Exception:
            pass
    create_log("info", f"Escrow PIN for {phone} changed; .env still has the old one: automatic releases wait")
    return {"note": "Now put the new PIN in backend/.env as WAZIPOS_SYSTEM_TILL_PIN and restart gunicorn, daphne and "
                    "celery. Until then automatic releases wait (the old PIN is never tried)."}
