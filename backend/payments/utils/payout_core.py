# payments/utils/payout_core.py
#
# THE single source of truth for moving money OUT of any JamboPay wallet / till. Every payout —
# the payout ledger paying from the WaziPOS system till (order_payouts.py), a person paying out
# of their own wallet (user_wallets.py), charity, vehicle, sacco and USSD payouts — goes through:
#
#   create(account_from, amount, kind, number, ref, reference, narration)
#        MOBILE / TILL / PAYBILL / BANK -> POST /payout
#        WALLET (another JamboPay wallet) -> POST /wallet/transaction/transfer
#        "verificationType": "OTP" for every wallet a PERSON releases (users, businesses,
#        charities, vehicles, saccos: JamboPay SMSes an OTP to the account holder's phone), and
#        "PIN" only for the WaziPOS system till, which the payout ledger releases automatically
#        with WAZIPOS_SYSTEM_TILL_PIN (no person is there to type an OTP). Returns JamboPay's ref
#   authorize(ref, pin, account_from, kind, verification)
#        POST /payout/authorize {"otp": <PIN>, "ref": ref}
#        (WALLET transfers: /wallet/transaction/authorize {"otp", "ref", "verificationType": "PIN"})
#   require_pin_set(phone)
#        POST /pin/check: a profile with no wallet PIN can't release payouts -> PinNotSet
#   till_pin() / till_pin_ready(): the system till's PIN (WAZIPOS_SYSTEM_TILL_PIN), checked once
#        with /pin/validate before payouts are sent.
#
# Requests go through intergrations/jambopay/client.py, the one door to JamboPay: it holds the
# single shared bearer token (client.get_token, keyed by the client credentials), the rate limit
# and the cool-down. Nothing here signs in to JamboPay by itself.

import hashlib
import json

from decouple import config

from intergrations.jambopay import client as jambopay
from utils.logging import create_log

SEND_TYPES = {"MOBILE", "TILL", "PAYBILL", "BANK", "WALLET"}
# Where a held payout is released, by how it was created:
#   /payout (MOBILE / TILL / PAYBILL / BANK)  -> /payout/authorize
#   /wallet/transaction/transfer (WALLET)     -> /wallet/transaction/authorize
PAYOUT_AUTHORIZE_PATH = "/payout/authorize"
TRANSFER_AUTHORIZE_PATH = "/wallet/transaction/authorize"


def authorize_path(kind):
    return TRANSFER_AUTHORIZE_PATH if str(kind or "").upper() == "WALLET" else PAYOUT_AUTHORIZE_PATH
PIN_NOT_SET = "PIN_NOT_SET"  # error code the apps use to offer "Set your PIN"


class PayoutError(Exception):
    """JamboPay refused (nothing was moved). `code` is set for errors the apps act on."""

    def __init__(self, message, errors=None, code=None):
        super().__init__(message)
        self.errors = errors or [message]
        self.code = code


class PayoutUnreachable(Exception):
    """JamboPay could not be reached: the outcome is UNKNOWN (never treat it as failed and resend)."""


class PinNotSet(PayoutError):
    def __init__(self):
        super().__init__(
            "Set your wallet PIN first",
            ["Set your wallet PIN first: Profile → Wallet → Wallet PIN. Payouts from a wallet are released with its PIN.", PIN_NOT_SET],
            code=PIN_NOT_SET,
        )


# ---------------------------------------------------------------- JamboPay

def _call(path, body):
    """POST through the shared client. Returns (status, body). Raises PayoutUnreachable on network errors."""
    try:
        res = jambopay.request(
            "POST", path, data=json.dumps(body),
            headers={"Content-Type": "application/json", "Accept": "*/*"}, timeout=30,
        )
    except Exception as e:
        create_log("error", f"Payout {path}: JamboPay unreachable ({type(e).__name__})")
        raise PayoutUnreachable(f"JamboPay could not be reached ({type(e).__name__})")
    try:
        data = res.json() if res.content else {}
    except ValueError:
        data = {"message": (res.text or "")[:200]}
    return res.status_code, data if isinstance(data, dict) else {"message": str(data)[:200]}


def reasons(body, fallback):
    """JamboPay's message(s) as a list of plain strings."""
    msg = (body or {}).get("message") or (body or {}).get("error") if isinstance(body, dict) else None
    if isinstance(msg, (list, tuple)):
        return [str(m) for m in msg if m] or [fallback]
    return [str(msg)] if msg else [fallback]


# ---------------------------------------------------------------- orderIds

def new_order_id(entity=None, user=None, fallback_prefix="WZPO"):
    """
    A fresh orderId for ONE payout attempt, issued by the reference register
    (authentication/utils/utils.generate_reference_number: the business's code + a number,
    unique across WaziPOS and recorded in ReferenceNumbers) and marked used at once. So a payout
    never reuses its order's reference (e.g. TES00007) or any other reference, and every retry
    gets a new one. `entity` is the paying business (default: the user's, else the platform
    business). Only if the register can't issue one is a random reference used instead.
    """
    try:
        from authentication.utils.platform_entity import platform_entity
        from authentication.utils.utils import generate_reference_number, use_reference_number

        entity = entity or getattr(user, "entity", None) or platform_entity()
        user = user or getattr(entity, "owner", None)
        if entity is None or user is None:
            raise ValueError("no business / user to issue the reference for")
        ref = generate_reference_number(entity, user)
        use_reference_number(ref)
        return ref
    except Exception as e:
        import uuid

        create_log("warning", f"Payout orderId not issued by the reference register ({type(e).__name__}: {e}); using a random one")
        return f"{fallback_prefix}{uuid.uuid4().hex[:16].upper()}"


# ---------------------------------------------------------------- create + authorise

def _network(phone):
    """'MPESA' / 'AIRTELMONEY' / None for a Kenyan mobile number (core/phone_number_utils.py)."""
    try:
        from core.phone_number_utils import get_telco_by_phone_number

        telco, _msisdn = get_telco_by_phone_number(str(phone or "").replace(" ", "").lstrip("+")) or (None, "")
        return telco
    except Exception:
        return None


def _payout_amount(kind, amount, number=None):
    """
    As in JamboPay's examples:
      M-Pesa  20      (a number)        Airtel Money  "10"  (a string)
      bank    "10"    till  "10"        paybill       10.0
    """
    whole = int(amount)
    if kind == "PAYBILL":
        return float(whole)
    if kind == "MOBILE" and _network(number) == "MPESA":
        return whole
    return str(whole)


VERIFICATIONS = {"PIN", "OTP"}


def _verification(value, account_from=None):
    """Explicit "PIN" / "OTP", else: the system till -> PIN (automatic ledger), everyone else -> OTP."""
    if value is None:
        return "PIN" if (account_from is not None and _is_till(account_from)) else "OTP"
    v = str(value).upper()
    if v not in VERIFICATIONS:
        raise PayoutError("Unknown verification type")
    return v


def create(account_from, amount, kind, number, ref, reference, narration, name=None, verification=None):
    """
    Ask JamboPay to move `amount` out of `account_from`. Held until authorize(ref, pin).
    `ref`: the paybill number for PAYBILL, the bank code for BANK, else unused.
    `name`: the receiving account holder's name — for BANK it is JamboPay's payTo.accountRef
    (falls back to the account number when unknown).
    Returns JamboPay's ref. Raises PayoutError (refused) or PayoutUnreachable (unknown outcome).
    `verification`: default OTP (JamboPay SMSes an OTP to the paying account holder's phone,
    authorize(ref, otp) takes it); the system till always uses PIN (WAZIPOS_SYSTEM_TILL_PIN).

    /payout bodies, as JamboPay documents them (amount as a string):
      BANK {"amount": "10", "accountFrom": <paying account>, "orderId": ..., "provider": "BANK",
            "payTo": {"accountRef": <holder name>, "accountNumber": <bank account>, "bankCode": "11"},
            "callBackUrl": ..., "narration": ..., "verificationType": "PIN"}
      TILL {"amount": "10", "accountFrom": ..., "orderId": ..., "provider": "MOMO_B2B",
            "payTo": {"accountNumber": <till no.>}, "callBackUrl": ..., "narration": ..., "verificationType": "PIN"}
      PAYBILL {"amount": 10.0, "accountFrom": ..., "orderId": ..., "provider": "MOMO_B2B",
            "payTo": {"accountRef": <account at the paybill>, "accountNumber": <paybill no.>},
            "callBackUrl": ..., "narration": ..., "verificationType": "PIN"}
      MOBILE (M-Pesa / Airtel Money) {"amount": 20 (M-Pesa) | "10" (Airtel), "accountFrom": ..., "orderId": ...,
            "provider": "MOMO_B2C", "payTo": {"accountRef": <recipient's name>, "accountNumber": <phone>},
            "callBackUrl": ..., "narration": ..., "verificationType": "PIN"}
    Callers pass `number` = the account at the paybill and `ref` = the paybill number.
    """
    from payments.utils.collection import jambopay_callback_url

    kind = str(kind or "").upper()
    verification = _verification(verification, account_from)
    if kind not in SEND_TYPES:
        raise PayoutError("That account can't be paid from a wallet")
    if kind == "WALLET":
        path, body = "/wallet/transaction/transfer", {
            "amount": int(amount),
            "accountFrom": account_from,
            "accountTo": number,
            "orderId": reference,
            "callbackUrl": jambopay_callback_url(),
            "narration": str(narration or "")[:60],
            "verificationType": verification,
        }
    else:
        # The receiving account holder's name (JamboPay's accountRef for bank and mobile).
        holder = str(name).strip()[:60] if name and str(name).strip() else number
        provider, pay_to = {
            # M-Pesa / Airtel Money: accountRef = the recipient's name (their number when unknown).
            "MOBILE": ("MOMO_B2C", {"accountRef": holder, "accountNumber": number}),
            "TILL": ("MOMO_B2B", {"accountNumber": number}),
            # accountNumber = the PAYBILL (business) number, accountRef = the account at that paybill.
            "PAYBILL": ("MOMO_B2B", {"accountRef": number, "accountNumber": str(ref or "")}),
            "BANK": ("BANK", {"accountRef": holder, "accountNumber": number, "bankCode": str(ref or "")}),
        }[kind]
        path, body = "/payout", {
            # Amount as in JamboPay's /payout examples (see _payout_amount).
            "amount": _payout_amount(kind, amount, number),
            "accountFrom": account_from,
            "orderId": reference,
            "provider": provider,
            "payTo": pay_to,
            "callBackUrl": jambopay_callback_url(),
            "narration": str(narration or "")[:60],
            "verificationType": verification,
        }
    status, data = _call(path, body)
    if not data.get("ref"):
        raise PayoutError("Not started", reasons(data, "JamboPay did not accept the payout"))
    return str(data["ref"])


def _is_till(account_from):
    from payments.utils.collection import collection_account_or_none

    till = collection_account_or_none()
    return bool(till) and str(account_from or "").strip() == till


def authorize(ref, pin=None, account_from=None, kind=None, verification=None):
    """
    Release a payout with the paying account holder's PIN. Raises PayoutError / PayoutUnreachable.
    `kind` as given to create(): WALLET transfers are released at /wallet/transaction/authorize,
    every other payout at /payout/authorize.

    Whose PIN:
      * from the WaziPOS system till (account_from == WAZIPOS_SYSTEM_TILL): always the till's
        PIN from backend/.env (WAZIPOS_SYSTEM_TILL_PIN); a PIN passed in is ignored;
      * from anyone else's wallet: only the PIN the person typed (`pin`). It never falls back
        to the till's PIN.
    verification="OTP" (business collection wallets): `pin` is the OTP JamboPay sent to the
    wallet's phone when the payout was created with verification="OTP".
    """
    # The till is released with its .env PIN; every other account with the OTP JamboPay sent
    # (`pin` carries the OTP for those).
    if account_from is not None and _is_till(account_from):
        verification = "PIN"
    verification = _verification(verification, account_from) if verification is not None else "OTP"
    if verification == "OTP":
        otp = str(pin or "").strip()
        if not otp.isdigit():
            raise PayoutError("Enter the OTP sent to the wallet's phone")
        path = authorize_path(kind)
        body = {"otp": otp, "ref": str(ref)} if path == PAYOUT_AUTHORIZE_PATH else {"otp": otp, "ref": str(ref), "verificationType": "OTP"}
        status, data = _call(path, body)
        if status >= 400 or ("statusCode" in data) or (data.get("message") and not data.get("ref") and not data.get("status")):
            raise PayoutError("Not authorised", reasons(data, "Wrong or expired OTP, or JamboPay refused it"))
        return data
    if account_from is not None and _is_till(account_from):
        pin = till_pin()
        if not pin:
            raise PayoutError("Payouts from the system till need its PIN: set WAZIPOS_SYSTEM_TILL_PIN in backend/.env")
    pin = str(pin or "").strip()
    if not pin.isdigit():
        raise PayoutError("Enter your wallet PIN")
    path = authorize_path(kind)
    if path == PAYOUT_AUTHORIZE_PATH:
        # JamboPay's /payout/authorize body is exactly {"otp", "ref"}: the PIN goes in "otp".
        body = {"otp": pin, "ref": str(ref)}
    else:
        body = {"otp": pin, "ref": str(ref), "verificationType": "PIN"}
    status, data = _call(path, body)
    refused = status >= 400 or ("statusCode" in data) or (data.get("message") and not data.get("ref") and not data.get("status"))
    if refused:
        raise PayoutError("Not authorised", reasons(data, "Wrong PIN, or JamboPay refused it"))
    return data


# ---------------------------------------------------------------- is a PIN set?

_HAS_PIN_KEY = "wazipos:wallet-pin:set:"
_HAS_PIN_TTL = 24 * 3600


def _has_pin_from(body):
    """JamboPay's /pin/check reply -> True / False, or None when it doesn't say clearly."""
    if not isinstance(body, dict):
        return None
    for k, v in body.items():
        key = str(k).lower()
        if isinstance(v, bool) and ("pin" in key or key in ("exists", "isset", "status", "set")):
            return v
    text = " ".join(reasons(body, "")).lower()
    if any(s in text for s in ("no pin", "not set", "pin not found", "does not have a pin", "has not set")):
        return False
    if any(s in text for s in ("pin exists", "pin is set", "pin set", "has a pin", "pin already")):
        return True
    return None


def pin_is_set(phone):
    """True / False / None (couldn't tell). A known PIN is remembered for a day."""
    phone = str(phone or "").strip()
    if not phone:
        return None
    r = jambopay._redis()
    if r is not None:
        try:
            if r.get(_HAS_PIN_KEY + phone):
                return True
        except Exception:
            pass
    try:
        status, data = _call("/pin/check", {"phoneNumber": phone})
    except PayoutUnreachable:
        return None
    known = _has_pin_from(data) if status < 400 else None
    if known and r is not None:
        try:
            r.set(_HAS_PIN_KEY + phone, 1, ex=_HAS_PIN_TTL)
        except Exception:
            pass
    return known


def remember_pin_set(phone):
    """A PIN was just set / changed for `phone` (wallet_pin_admin): no need to ask JamboPay again."""
    r = jambopay._redis()
    if r is not None and phone:
        try:
            r.set(_HAS_PIN_KEY + str(phone), 1, ex=_HAS_PIN_TTL)
        except Exception:
            pass


def require_pin_set(phone):
    """Raise PinNotSet when JamboPay says the profile has no wallet PIN (unknown -> let it through)."""
    if pin_is_set(phone) is False:
        raise PinNotSet()


# ---------------------------------------------------------------- the system till's PIN

_PIN_OK_KEY = "wazipos:till-pin:ok:"
_PIN_BAD_KEY = "wazipos:till-pin:bad:"
_PIN_OK_TTL = 6 * 3600


def till_pin():
    """The system till's PIN, only ever from backend/.env (WAZIPOS_SYSTEM_TILL_PIN). Never logged or stored."""
    return str(config("WAZIPOS_SYSTEM_TILL_PIN", default="") or "").strip()


def describe_till_pin():
    """
    WAZIPOS_SYSTEM_TILL_PIN described WITHOUT revealing it, to catch .env mistakes: length, digits
    only, stray spaces / quotes, and a fingerprint that changes whenever the PIN changes. The
    fingerprint is an HMAC keyed with the server's SECRET_KEY, so it can't be reversed by trying
    every 4-digit PIN.
    """
    import hmac

    raw = config("WAZIPOS_SYSTEM_TILL_PIN", default="")
    raw = "" if raw is None else str(raw)
    pin = raw.strip()
    if not pin:
        return "WAZIPOS_SYSTEM_TILL_PIN loaded: EMPTY"
    problems = []
    if raw != pin:
        problems.append("spaces around it")
    if pin[:1] in "\"'" or pin[-1:] in "\"'":
        problems.append("quote marks kept in the value")
    if not pin.isdigit():
        problems.append("not digits only")
    try:
        from django.conf import settings

        key = str(getattr(settings, "SECRET_KEY", "") or "wazipos").encode()
    except Exception:
        key = b"wazipos"
    fingerprint = hmac.new(key, pin.encode(), hashlib.sha256).hexdigest()[:6]
    return (
        f"WAZIPOS_SYSTEM_TILL_PIN loaded: {len(pin)} characters, "
        f"{'digits only' if pin.isdigit() else 'NOT digits only'}, "
        f"{'no spaces or quotes' if not problems else 'problems: ' + ', '.join(problems)}, fingerprint {fingerprint}"
    )


TILL_PIN_MISSING = (
    "WAZIPOS_SYSTEM_TILL_PIN has no value in backend/.env: payouts from the system till are on hold. "
    "Set it to the PIN of the till's JamboPay profile and restart gunicorn, Daphne and Celery."
)


def ensure_till_pin_set(where=""):
    """
    True when WAZIPOS_SYSTEM_TILL_PIN has a value. Otherwise log an error and SMS + email the
    super admin (WAZIPOS_SUPER_ADMIN_PHONE / _EMAIL) — at most once an hour across every process,
    so start-ups and the 2-minute payout runs remind without flooding. Returns False.
    """
    if till_pin():
        if where == "server start-up":
            create_log("info", describe_till_pin())  # masked: never the PIN itself
        return True
    create_log("error", f"{TILL_PIN_MISSING}{f' ({where})' if where else ''}")
    r = jambopay._redis()
    if r is not None:
        try:
            if not r.set("wazipos:alert:till-pin-missing", 1, nx=True, ex=3600):
                return False
        except Exception:
            pass
    try:
        jambopay._alert_admin(
            "WaziPOS ALERT: WAZIPOS_SYSTEM_TILL_PIN is empty in .env - payouts from the system till are on hold.",
            "WaziPOS ALERT: system till PIN not set — payouts on hold",
            f"{TILL_PIN_MISSING}\n\nNoticed by: {where or 'WaziPOS'}. Payouts stay due (nothing is failed) and go out "
            "automatically once the PIN is set. This alert repeats hourly until then.",
        )
    except Exception as e:
        create_log("error", f"Till PIN alert not sent: {e}")
    return False


def till_pin_ready(pin=None):
    """
    Is WAZIPOS_SYSTEM_TILL_PIN right for the till's profile (WAZIPOS_SYSTEM_TILL_PHONE)?
    Asked once with /pin/validate; a good answer is remembered for 6 hours, a wrong PIN until the
    PIN or phone in .env changes, so it is never retried by itself (that could lock the till).
    Without WAZIPOS_SYSTEM_TILL_PHONE the check is skipped (authorize() still tests the PIN).
    Returns (ok, reason).
    """
    pin = pin if pin is not None else till_pin()
    if not pin:
        ensure_till_pin_set("payout run")  # alerts the super admin (hourly)
        return False, "Payouts from the system till need its PIN: set WAZIPOS_SYSTEM_TILL_PIN in backend/.env"
    phone = str(config("WAZIPOS_SYSTEM_TILL_PHONE", default="") or "").strip()
    if not phone:
        return True, ""
    fp = hashlib.sha256(f"{phone}:{pin}".encode()).hexdigest()[:24]  # never the PIN itself
    r = jambopay._redis()
    if r is not None:
        try:
            if r.get(_PIN_OK_KEY + fp):
                return True, ""
            bad = r.get(_PIN_BAD_KEY + fp)
            if bad:
                return False, bad.decode() if isinstance(bad, bytes) else str(bad)
        except Exception:
            pass
    try:
        status, data = _call("/pin/validate", {"phoneNumber": phone, "pin": pin})
    except PayoutUnreachable as e:
        return False, f"the PIN check couldn't reach JamboPay ({e})"
    if status in (429, 503) and data.get("error_code"):
        return False, "JamboPay is busy; payouts wait for the next run"
    if status >= 400 or "statusCode" in data:
        reason = f"JamboPay says the till's PIN is wrong ({'; '.join(reasons(data, f'HTTP {status}'))})"
        if r is not None:
            try:
                r.set(_PIN_BAD_KEY + fp, reason, ex=30 * 24 * 3600)
            except Exception:
                pass
        create_log("error", f"Payouts stopped: {reason}. Fix WAZIPOS_SYSTEM_TILL_PIN in backend/.env.")
        try:
            jambopay._alert_admin(
                "WaziPOS ALERT: payouts stopped - the system till's PIN (WAZIPOS_SYSTEM_TILL_PIN) was refused by JamboPay. Fix it in .env.",
                "WaziPOS ALERT: payouts stopped — till PIN refused",
                f"Payouts from the system till have stopped: {reason}.\n\n"
                "Set the right PIN in backend/.env (WAZIPOS_SYSTEM_TILL_PIN) and restart Celery. "
                "The wrong PIN is not tried again, so the till is not locked.",
            )
        except Exception:
            pass
        return False, reason
    if r is not None:
        try:
            r.set(_PIN_OK_KEY + fp, 1, ex=_PIN_OK_TTL)
        except Exception:
            pass
    return True, ""
