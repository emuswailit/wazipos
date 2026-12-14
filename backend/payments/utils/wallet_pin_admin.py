# payments/utils/wallet_pin_admin.py
#
# Wallet PINs through JamboPay's PIN API, two ways:
#   * manage_my_pin: any user with an open WaziPOS wallet, for THEIR OWN wallet only — the phone
#     is always their account's (POST /payments/accounts, actions Check/Set/ChangeMyWalletPin;
#     changing needs the current PIN first).
#   * manage_pin: the system super admin, for any profile by phone (below).
#
# System super admin: manage the PIN of any JamboPay wallet profile (by its phone),
# through JamboPay's PIN API. Endpoint: POST /payments/admin/wallet-pin
# (payments/views.walletPinAdminAPIView), body {"action": ..., "phone_number": ..., "pin"?: ...}:
#
#   CheckWalletPin     {phone_number}          POST  /pin/check     — does the profile have a PIN?
#   SetWalletPin       {phone_number, pin}     POST  /pin/set       — first PIN for a profile
#   ValidateWalletPin  {phone_number, pin}     POST  /pin/validate  — is this PIN right?
#   UpdateWalletPin    {phone_number, pin}     PATCH /pin/update    — change the PIN
#
# PINs are passed straight to JamboPay and never logged, stored or echoed back. Every call is
# written to the log (who, which action, which phone, the outcome — never the PIN). Validating
# is limited to 3 tries per phone per 15 minutes (shared through Redis), so nobody can lock a
# profile by guessing. Changing the system till's PIN (WAZIPOS_SYSTEM_TILL_PHONE) reminds the
# admin to update WAZIPOS_SYSTEM_TILL_PIN in backend/.env, which payouts use.

import re

from decouple import config

from intergrations.jambopay import client as jambopay
from utils.logging import create_log

ACTIONS = {
    # action: (JamboPay method, path, needs a PIN)
    "CheckWalletPin": ("POST", "/pin/check", False),
    "SetWalletPin": ("POST", "/pin/set", True),
    "ValidateWalletPin": ("POST", "/pin/validate", True),
    "UpdateWalletPin": ("PATCH", "/pin/update", True),
}
VALIDATE_TRIES = 3
VALIDATE_WINDOW = 15 * 60
_TRIES_KEY = "wazipos:wallet-pin:validate-tries:"


class PinError(Exception):
    def __init__(self, errors, status=400):
        super().__init__("; ".join(errors))
        self.errors = errors
        self.status = status


def normalise_phone(raw):
    """2547XXXXXXXX / 2541XXXXXXXX from 07…, 01…, +254…, 254…; else None."""
    digits = re.sub(r"\D", "", str(raw or ""))
    if digits.startswith("0") and len(digits) == 10:
        digits = "254" + digits[1:]
    if re.fullmatch(r"254[17]\d{8}", digits):
        return digits
    return None


def _clean_pin(raw):
    pin = str(raw or "").strip()
    if not re.fullmatch(r"\d{4}", pin):
        raise PinError(["The PIN must be 4 digits"])
    return pin


def _count_validate_try(phone):
    r = jambopay._redis()
    if r is None:
        return
    key = _TRIES_KEY + phone
    try:
        tries = int(r.incr(key))
        if tries == 1:
            r.expire(key, VALIDATE_WINDOW)
    except Exception:
        return
    if tries > VALIDATE_TRIES:
        raise PinError([
            f"Too many PIN checks for {phone}: wait 15 minutes. (This stops a profile being locked by repeated wrong PINs.)"
        ], status=429)


def _explain_status(res):
    """A plain reason when JamboPay refuses without a message."""
    text = (res.text or "")[:3000].lower()
    blocked_by_firewall = "cloudflare" in text or "<html" in text or "access denied" in text
    if res.status_code == 403 and blocked_by_firewall:
        return ("JamboPay's firewall blocked the request (HTTP 403). Ask JamboPay to allow this server's IP "
                "for the PIN API.")
    if res.status_code == 403:
        return ("JamboPay refused: WaziPOS's API credentials aren't allowed to manage wallet PINs (HTTP 403). "
                "Ask JamboPay to enable the PIN API (/pin/check, /pin/set, /pin/validate, /pin/update) for the WAZI POS client.")
    if res.status_code == 401:
        return "JamboPay rejected WaziPOS's sign-in for this request (HTTP 401). Try again shortly."
    if res.status_code == 404:
        return "JamboPay doesn't know this wallet profile (HTTP 404): open the wallet first."
    return f"JamboPay answered HTTP {res.status_code}"


def _messages(body):
    msg = body.get("message") if isinstance(body, dict) else None
    if isinstance(msg, (list, tuple)):
        return [str(m) for m in msg if m]
    return [str(msg)] if msg else []


_SECRET_KEYS = {"pin", "otp", "newpin", "oldpin", "currentpin", "confirmpin"}


def _safe(body):
    """JamboPay's reply without any PIN value (flags such as hasPin stay)."""
    if not isinstance(body, dict):
        return body
    return {k: v for k, v in body.items() if str(k).replace("_", "").lower() not in _SECRET_KEYS}


def manage_pin(user, data):
    """System super admin, any profile by phone. Returns (message, result) or raises PinError."""
    if not getattr(user, "is_superuser", False):
        raise PinError(["Only the system super admin can manage wallet PINs"], status=403)
    action = str((data or {}).get("action") or "").strip()
    if action not in ACTIONS:
        raise PinError([f"Unknown action. Use one of: {', '.join(ACTIONS)}"])
    phone = normalise_phone((data or {}).get("phone_number"))
    if not phone:
        raise PinError(["Enter a Kenyan phone number, e.g. 0712345678 or 254712345678"])
    pin = _clean_pin((data or {}).get("pin")) if ACTIONS[action][2] else None
    return _pin_call(action, phone, pin, getattr(user, "email", None) or user.pk)


# ---------------------------------------------------------------- a user's own wallet

# What a person may do with their own wallet's PIN (payments/views accountPaymentsAPIView).
MY_PIN_ACTIONS = {"CheckMyWalletPin", "SetMyWalletPin", "ChangeMyWalletPin"}


def my_wallet_phone(user):
    """
    The phone of the user's own JamboPay wallet profile — never one they send:
      * a WaziPOS wallet (UserWallets, active): the phone on their account;
      * else an older wallet account (payments.UserAccounts they own): its account phone.
    """
    from payments.models import UserAccounts, UserWallets
    from payments.utils.user_wallets import _msisdn

    wallet = UserWallets.objects.filter(user=user, status=UserWallets.Status.ACTIVE).exclude(account_number=None).first()
    if wallet is not None:
        phone = normalise_phone(_msisdn(getattr(user, "phone", None))[1])
        if not phone:
            raise PinError(["Your account has no valid phone number; add one to your profile first"])
        return phone
    account = UserAccounts.objects.filter(owner=user).exclude(account_number="").first()
    phone = normalise_phone(getattr(account, "account_phone", None)) if account else None
    if phone:
        return phone
    raise PinError(["Open your WaziPOS wallet first (Shopping -> My Wallet)"])


def has_pin_wallet(user):
    """Does the user have a wallet whose PIN they can manage (WaziPOS wallet or older wallet account)?"""
    try:
        my_wallet_phone(user)
        return True
    except PinError:
        return False


def manage_my_pin(user, data):
    """
    The signed-in user's own wallet PIN. The phone is taken from their account (any phone in
    the request is ignored), so people can only manage their own wallet's PIN:

      CheckMyWalletPin   {}                    does my wallet have a PIN?
      SetMyWalletPin     {pin}                 my first PIN
      ChangeMyWalletPin  {current_pin, pin}    the current PIN is checked first (/pin/validate),
                                               so a borrowed session can't change it
    Returns (message, result) or raises PinError.
    """
    action = str((data or {}).get("action") or "").strip()
    if action not in MY_PIN_ACTIONS:
        raise PinError([f"Unknown action. Use one of: {', '.join(sorted(MY_PIN_ACTIONS))}"])
    return own_phone_pin(user, my_wallet_phone(user), action, data, "own wallet")


def own_phone_pin(user, phone, action, data, what):
    """
    The PIN of a JamboPay profile on one of the user's OWN phones. Callers must have proved the
    phone is the user's (account phone or an SMS-confirmed additional phone); `action` is one of
    MY_PIN_ACTIONS. Changing still needs the current PIN first.
    """
    if action not in MY_PIN_ACTIONS:
        raise PinError([f"Unknown action. Use one of: {', '.join(sorted(MY_PIN_ACTIONS))}"])
    who = f"{getattr(user, 'email', None) or user.pk} ({what})"
    if action == "CheckMyWalletPin":
        return _pin_call("CheckWalletPin", phone, None, who)
    if action == "SetMyWalletPin":
        return _pin_call("SetWalletPin", phone, _clean_pin((data or {}).get("pin")), who)
    new_pin = _clean_pin((data or {}).get("pin"))
    current = str((data or {}).get("current_pin") or "").strip()
    if not current:
        raise PinError(["Enter your current PIN"])
    current = _clean_pin(current)
    if current == new_pin:
        raise PinError(["The new PIN must be different from the current one"])
    try:
        _pin_call("ValidateWalletPin", phone, current, who)
    except PinError as e:
        if e.status == 429:
            raise
        raise PinError(["Your current PIN is not right"] + [m for m in e.errors if m], status=400)
    return _pin_call("UpdateWalletPin", phone, new_pin, who)


# ---------------------------------------------------------------- JamboPay

def _pin_call(action, phone, pin, who):
    """One JamboPay PIN call for `phone`. Returns (message, result) or raises PinError."""
    method, path, needs_pin = ACTIONS[action]
    payload = {"phoneNumber": phone}
    if needs_pin:
        payload["pin"] = pin
    if action == "ValidateWalletPin":
        _count_validate_try(phone)

    try:
        res = jambopay.request(method, path, json=payload, headers={"Content-Type": "application/json"})
    except Exception as e:
        create_log("error", f"Wallet PIN {action} for {phone} by {who}: JamboPay unreachable ({type(e).__name__})")
        raise PinError(["JamboPay could not be reached. Try again shortly."], status=503)
    try:
        body = res.json() if res.content else {}
    except ValueError:
        body = {}

    # JamboPay answers errors with an HTTP error and/or {"statusCode", "message": [...]}.
    failed = res.status_code >= 400 or (isinstance(body, dict) and "statusCode" in body and action != "CheckWalletPin")
    if failed:
        reasons = _messages(body) or [_explain_status(res)]
        snippet = (res.text or "")[:300].replace("\n", " ")
        create_log(
            "warning",
            f"Wallet PIN {action} for {phone} by {who}: refused, HTTP {res.status_code} ({'; '.join(reasons)[:200]}) body: {snippet}",
        )
        raise PinError(reasons, status=400 if res.status_code < 500 else 502)

    create_log("info", f"Wallet PIN {action} for {phone} by {who}: OK")
    if action in ("SetWalletPin", "UpdateWalletPin"):
        from payments.utils.payout_core import remember_pin_set

        remember_pin_set(phone)  # payouts from this profile no longer ask "set your PIN first"
    if action == "ValidateWalletPin":
        r = jambopay._redis()
        if r is not None:
            try:
                r.delete(_TRIES_KEY + phone)  # a right PIN resets the count
            except Exception:
                pass

    result = {"phone_number": phone, "jambopay": _safe(body)}
    till_phone = normalise_phone(config("WAZIPOS_SYSTEM_TILL_PHONE", default=""))
    if till_phone == phone and action in ("SetWalletPin", "UpdateWalletPin"):
        result["note"] = (
            "This is the system till's profile. Payouts from the till are released with an OTP (since 2026-12-11), "
            "so this PIN isn't used for them."
        )
    messages = {
        "CheckWalletPin": "PIN status checked",
        "SetWalletPin": "PIN set",
        "ValidateWalletPin": "The PIN is correct",
        "UpdateWalletPin": "PIN changed",
    }
    return messages[action], result
