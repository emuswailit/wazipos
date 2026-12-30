# payments/utils/payout_core.py
#
# THE single source of truth for moving money OUT of any JamboPay wallet / till. Every payout —
# the payout ledger paying from the WaziPOS system till (order_payouts.py), a person paying out
# of their own wallet (user_wallets.py), charity, vehicle, sacco and USSD payouts — goes through:
#
#   create(account_from, amount, kind, number, ref, reference, narration)
#        MOBILE / TILL / PAYBILL / BANK -> POST /payout
#        WALLET (another JamboPay wallet) -> POST /wallet/transaction/transfer
#        "verificationType": "OTP" for EVERY payout (2026-12-11): users, businesses, charities,
#        vehicles, saccos and the WaziPOS system till too. JamboPay SMSes an OTP to the paying
#        account holder's phone (for the till: WAZIPOS_SYSTEM_TILL_PHONE; the system super user
#        enters it on the JamboPay screen, payments/utils/order_payouts.release_till_payout).
#        One exception (user rule, 2026-12-17): automatic releases from the WaziPOS ESCROW
#        (delivery done -> rider / courier, goods released -> seller) go with "verificationType":
#        "PIN" and the escrow's PIN from backend/.env (WAZIPOS_SYSTEM_TILL_PIN), with no person in
#        the loop: release_from_escrow(). Only the escrow, only when ESCROW_AUTO_RELEASE is on (off
#        by default since 2026-12-30) and the PIN is set; every other account is refused a PIN. Returns JamboPay's ref
#   authorize(ref, pin, account_from, kind, verification)
#        POST /payout/authorize {"otp": <PIN>, "ref": ref}
#        (WALLET transfers: /wallet/transaction/authorize {"otp", "ref", "verificationType": "PIN"})
#   require_pin_set(phone)
#        POST /pin/check: a profile with no wallet PIN can't release payouts -> PinNotSet
#   till_pin() / till_pin_ready(): no longer used for payouts (the till releases with an OTP since 2026-12-11); kept for old callers. Formerly checked once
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

    def __init__(self, message, errors=None, code=None, raw=None):
        super().__init__(message)
        self.errors = errors or [message]
        self.code = code
        # JamboPay's reply exactly as it came (HTTP status, endpoint, body), for screens that show it.
        self.raw = raw


class PayoutUnreachable(Exception):
    """JamboPay could not be reached: the outcome is UNKNOWN (never treat it as failed and resend)."""


class PayoutNotSent(PayoutError):
    """Our own client held the call back (cool-down, rate limit, no token): JamboPay never acted on it."""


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
    # The client sends every payout as OTP unless told otherwise: only a payout from the WaziPOS
    # account, with automatic release on and its PIN set, may keep "verificationType": "PIN".
    allow_pin = body.get("verificationType") == "PIN" and _escrow_pin_allowed(body.get("accountFrom"))
    try:
        res = jambopay.request(
            "POST", path, data=json.dumps(body), allow_pin=allow_pin,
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


def raw_reply(method, path, status, body):
    """JamboPay's reply as one line: HTTP status, endpoint and the body exactly as sent (trimmed)."""
    try:
        text = json.dumps(body, ensure_ascii=False, default=str)
    except Exception:  # noqa: BLE001
        text = str(body)
    return f"HTTP {status} from {method} {path}: {text[:800]}"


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


# Our banks carry the Kenyan clearing codes ("01", "60"); JamboPay's own list (its API document,
# "Payout bank codes") has no leading zeros and gives SBM Bank 30.
_BANK_CODES = {"60": "30"}


def jambopay_bank_code(code):
    """A bank's code as JamboPay lists it: "01" -> "1", SBM "60" -> "30", "11" -> "11"."""
    code = str(code or "").strip()
    if code.isdigit():
        code = str(int(code))
    return _BANK_CODES.get(code, code)


VERIFICATIONS = {"PIN", "OTP"}


def escrow_auto_release_on():
    """ESCROW_AUTO_RELEASE (backend/.env): payouts go out by PIN by themselves. OFF by default since
    2026-12-30 (user: automatic payouts paused): what WaziPOS owes waits for the super admin's OTP."""
    return config("ESCROW_AUTO_RELEASE", default=False, cast=bool)


def _escrow_pin_allowed(account_from):
    return escrow_auto_release_on() and _is_till(account_from) and bool(till_pin())


def _verification(value, account_from=None):
    """OTP for every payout (2026-12-11), except automatic releases from the WaziPOS escrow, which
    use its PIN (2026-12-17). A PIN is refused for any other account."""
    v = "OTP" if value is None else str(value).upper()
    if v not in VERIFICATIONS:
        raise PayoutError("Unknown verification type")
    if v == "PIN" and not _escrow_pin_allowed(account_from):
        raise PayoutError("Payouts are released with the OTP JamboPay sends to the account holder's phone")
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
            "BANK": ("BANK", {"accountRef": holder, "accountNumber": number, "bankCode": jambopay_bank_code(ref)}),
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
        raise PayoutError("Not started", reasons(data, "JamboPay did not accept the payout"), raw=raw_reply("POST", path, status, data))
    return str(data["ref"])


def _is_till(account_from):
    from payments.utils.collection import collection_account_or_none

    till = collection_account_or_none()
    return bool(till) and str(account_from or "").strip() == till


def authorize(ref, pin=None, account_from=None, kind=None, verification=None):
    """
    Release a payout with the OTP JamboPay sent to the paying account holder's phone when it was
    created (`pin` carries the OTP; the name is kept for callers). Raises PayoutError /
    PayoutUnreachable. `kind` as given to create(): WALLET transfers are released at
    /wallet/transaction/authorize, every other payout at /payout/authorize.
    The system till too (2026-12-11): its OTP goes to WAZIPOS_SYSTEM_TILL_PHONE and the system
    super user types it; WAZIPOS_SYSTEM_TILL_PIN is no longer used.
    """
    v = _verification(verification, account_from)  # "PIN" only for the escrow
    # The escrow's PIN comes from backend/.env only, never from a caller (and is never logged).
    otp = till_pin() if v == "PIN" else str(pin or "").strip()
    if not otp.isdigit():
        raise PayoutError("Enter the OTP sent to the account holder's phone")
    path = authorize_path(kind)
    body = {"otp": otp, "ref": str(ref)} if path == PAYOUT_AUTHORIZE_PATH else {"otp": otp, "ref": str(ref), "verificationType": v}
    status, data = _call(path, body)
    if data.get("error_code") == jambopay.ERROR_CODE:
        # Held back on our side (client._fake_response): nothing was authorised.
        raise PayoutNotSent("Not authorised", reasons(data, "JamboPay is busy; try again shortly"))
    if status >= 500:
        # A gateway / server error can come after JamboPay has already released the money: the
        # outcome is unknown, never "refused" (a refused payout is sent again).
        raise PayoutUnreachable(f"JamboPay answered HTTP {status} while authorising")
    if status >= 400 or ("statusCode" in data) or (data.get("message") and not data.get("ref") and not data.get("status")):
        raise PayoutError("Not authorised", reasons(data, "Wrong or expired OTP, or JamboPay refused it"), raw=raw_reply("POST", path, status, data))
    return data


# ---------------------------------------------------------------- automatic escrow releases

def till_pin_refused():
    """The escrow's PIN in .env was refused before (remembered until the PIN or phone changes)."""
    r = jambopay._redis()
    if r is None:
        return None
    try:
        bad = r.get(_PIN_BAD_KEY + _pin_fp())
    except Exception:
        return None
    if not bad:
        return None
    return bad.decode() if isinstance(bad, bytes) else str(bad)


def _pin_fp():
    from payments.utils.collection import till_phone_raw

    phone = str(till_phone_raw() or "").strip()
    return hashlib.sha256(f"{phone}:{till_pin()}".encode()).hexdigest()[:24]  # never the PIN itself


def mark_till_pin_refused(reason):
    """JamboPay refused the escrow's PIN: never try it again by itself (that could lock the escrow)."""
    r = jambopay._redis()
    if r is not None:
        try:
            r.set(_PIN_BAD_KEY + _pin_fp(), reason, ex=30 * 24 * 3600)
        except Exception:
            pass
    create_log("error", f"Automatic escrow releases stopped: {reason}. Fix WAZIPOS_SYSTEM_TILL_PIN in backend/.env.")
    try:
        jambopay._alert_admin(
            None,
            "WaziPOS ALERT: automatic escrow releases stopped — escrow PIN refused",
            f"Automatic payouts from the WaziPOS escrow have stopped: {reason}.\n\n"
            "Set the escrow account's PIN in backend/.env (WAZIPOS_SYSTEM_TILL_PIN) and restart Celery. "
            "The refused PIN is not tried again, so the account is not locked. Until then the payouts "
            "wait in JamboPay → Payouts, where they can be released with the OTP.",
        )
    except Exception:  # noqa: BLE001
        pass


def release_from_escrow(amount, kind, number, ref, reference, narration, name=None, on_created=None):
    """
    Automatic release from the WaziPOS escrow (no person in the loop): create the payout with
    "verificationType": "PIN", then authorise it with the escrow's PIN from backend/.env.
    Returns JamboPay's ref. Raises PayoutError (create refused: nothing moved), EscrowPinRefused
    (created but the PIN was refused: the held attempt is abandoned), or PayoutUnreachable.
    `on_created(psp_ref)` runs after JamboPay holds the payout and BEFORE it is authorised: the
    caller saves the ref there, so a dropped connection while authorising can always be looked up
    and is never mistaken for a payout that was not registered. If it raises, nothing is authorised.
    """
    from payments.utils.collection import collection_account_or_none

    escrow = collection_account_or_none()
    if not escrow or not _escrow_pin_allowed(escrow):
        raise PayoutError("Automatic escrow release is off or the escrow PIN is not set")
    psp_ref = create(escrow, amount, kind, number, ref, reference, narration, name=name, verification="PIN")
    if on_created is not None:
        on_created(psp_ref)
    try:
        authorize(psp_ref, account_from=escrow, kind=kind, verification="PIN")
    except PayoutNotSent:
        raise  # not a PIN problem: the held attempt is abandoned and the payout goes again later
    except PayoutError as e:
        raise EscrowPinRefused("; ".join(m for m in e.errors if m) or "PIN refused", psp_ref) from e
    return psp_ref


class EscrowPinRefused(Exception):
    def __init__(self, reason, psp_ref=None):
        super().__init__(reason)
        self.reason = reason
        self.psp_ref = psp_ref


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
    from payments.utils.collection import till_pin_raw

    return str(till_pin_raw() or "").strip()


def describe_till_pin(key_name=None):
    """
    WAZIPOS_SYSTEM_TILL_PIN described WITHOUT revealing it, to catch .env mistakes: length, digits
    only, stray spaces / quotes, and a fingerprint that changes whenever the PIN changes. The
    fingerprint is an HMAC keyed with the server's SECRET_KEY, so it can't be reversed by trying
    every 4-digit PIN.
    """
    import hmac

    from payments.utils.collection import till_pin_key, till_pin_raw

    if key_name:
        raw = config(key_name, default="")
    else:
        key_name = till_pin_key()
        raw = till_pin_raw()
    raw = "" if raw is None else str(raw)
    pin = raw.strip()
    if not pin:
        return f"{key_name} loaded: EMPTY"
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
        f"{key_name} loaded: {len(pin)} characters, "
        f"{'digits only' if pin.isdigit() else 'NOT digits only'}, "
        f"{'no spaces or quotes' if not problems else 'problems: ' + ', '.join(problems)}, fingerprint {fingerprint}"
    )


TILL_PIN_MISSING = (
    "WAZIPOS_SYSTEM_TILL_PIN has no value in backend/.env: payouts from the system till are on hold. "
    "Set it to the PIN of the till's JamboPay profile and restart gunicorn, Daphne and Celery."
)


def ensure_till_pin_set(where=""):
    """
    No longer needed (2026-12-11): payouts from the till are released with an OTP, so a missing
    WAZIPOS_SYSTEM_TILL_PIN holds nothing and alerts nobody. Kept for its callers; always True.
    """
    return True


def _old_ensure_till_pin_set(where=""):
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
    from payments.utils.collection import till_phone_raw

    phone = str(till_phone_raw() or "").strip()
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
