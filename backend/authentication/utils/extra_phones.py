# authentication/utils/extra_phones.py
#
# A person's ADDITIONAL phone numbers (authentication.UserPhones). The account
# phone stays on Users.phone; these are extra numbers the person proves with an
# SMS code, e.g. to open their WaziPOS wallet on a different line
# (payments/utils/user_wallets.open_wallet, "wallet_phone").
#
#   GetMyPhones          account phone + additional phones
#   AddMyPhone           {phone, label?} -> a 6-digit code SMSed to that number
#   ResendMyPhoneCode    {id} -> a fresh code
#   ConfirmMyExtraPhone  {id, code} -> confirmed
#   RemoveMyPhone        {id} (not the number a wallet is opened on)
#
# A confirmed number belongs to one person: it can't be another account's phone
# or another person's confirmed additional phone.
#
# The SMS code (OTP) to the number is a MUST before it can be used, and every
# event is written to authentication.UserPhoneOtpLogs (sent / not sent, wrong
# code, expired, locked, refused, confirmed, removed, wallet opened on it) with
# the caller's IP. The code itself is only ever stored hashed, on the UserPhones row.

import secrets
from datetime import timedelta

from django.contrib.auth.hashers import check_password, make_password
from django.utils import timezone

from authentication import models
from core.phone_number_utils import get_telco_by_phone_number
from core.utils import normalize_phone, send_sms
from utils.logging import create_log

ACTIONS = {"GetMyPhones", "AddMyPhone", "ResendMyPhoneCode", "ConfirmMyExtraPhone", "RemoveMyPhone"}
MAX_EXTRA = 3
CODE_TTL = timedelta(minutes=15)
MAX_ATTEMPTS = 5


class PhoneError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = errors or [message]


def _variants(normalized):
    return {normalized, "0" + normalized[3:], "+" + normalized}


def _telco(normalized):
    try:
        telco, _ = get_telco_by_phone_number(normalized) or (None, None)
    except Exception:
        telco = None
    return telco


def phone_json(row, wallet_phone=None):
    normalized = normalize_phone(row.phone or "")
    return {
        "id": str(row.id),
        "phone": row.phone,
        "label": row.label,
        "verified": bool(row.verified_at),
        "verified_at": row.verified_at.isoformat() if row.verified_at else None,
        "code_pending": bool(not row.verified_at and row.code_expires_at and row.code_expires_at > timezone.now()),
        "network": _telco(normalized),
        "is_wallet_phone": bool(wallet_phone and normalized == wallet_phone),
    }


def _wallet_phone(user):
    """The normalized number the person's wallet is opened on (None if no wallet)."""
    from payments.models import UserWallets

    wallet = UserWallets.objects.filter(user=user).first()
    if not wallet or not wallet.account_number:
        return None
    return normalize_phone(wallet.phone or user.phone or "") or None


def my_phones(user):
    wallet_phone = _wallet_phone(user)
    primary = normalize_phone(user.phone or "")
    return {
        "primary": {
            "id": "primary",
            "phone": user.phone,
            "verified": bool(getattr(user, "phone_verified_at", None)),
            "network": _telco(primary) if primary else None,
            "is_wallet_phone": bool(wallet_phone and primary == wallet_phone),
        },
        "extra": [phone_json(r, wallet_phone) for r in models.UserPhones.objects.filter(user=user)],
        "max_extra": MAX_EXTRA,
    }


def log(user, row, event, detail="", phone=None, ip=None):
    """One OTP event in authentication.UserPhoneOtpLogs (never fails the caller)."""
    try:
        models.UserPhoneOtpLogs.objects.create(
            user=user, user_phone=row, phone=phone or (row.phone if row else ""),
            event=event, detail=str(detail or "")[:255], ip=ip or None,
        )
    except Exception as e:
        create_log("error", f"Phone OTP log for user {getattr(user, 'id', None)} failed: {e}")


def _send_code(row, ip=None):
    from core.rate_limits import daily_budget, hit

    phone = normalize_phone(row.phone or "")
    limited = hit("otp-phone", phone, [(60, 1), (3600, 5), (86400, 10)]) or daily_budget("otp-sms")
    if limited:
        log(row.user, row, "SEND_FAILED", limited, ip=ip)
        raise PhoneError(limited)
    code = f"{secrets.randbelow(10**6):06d}"
    row.code_hash = make_password(code)
    row.code_expires_at = timezone.now() + CODE_TTL
    row.attempts = 0
    row.save(update_fields=["code_hash", "code_expires_at", "attempts", "updated"])
    errors, _ = send_sms(
        phone,
        f"WaziPOS: your code to add this number to your WaziPOS account is {code}. "
        "It expires in 15 minutes. Ignore this message if you did not ask for it.",
    )
    if errors:
        create_log("error", f"Extra phone code SMS for user {row.user_id} failed: {errors}")
        log(row.user, row, "SEND_FAILED", errors[0], ip=ip)
        raise PhoneError(f"The code could not be sent: {errors[0]}")
    row.sms_sent_at = timezone.now()
    row.save(update_fields=["sms_sent_at", "updated"])
    log(row.user, row, "SENT", ip=ip)


def add_phone(user, phone, label="", ip=None):
    normalized = normalize_phone(str(phone or "").strip())
    if not normalized:
        raise PhoneError("Enter a valid phone number, e.g. 0712345678")
    if not _telco(normalized):
        raise PhoneError("Enter a Safaricom or Airtel number")
    if normalize_phone(user.phone or "") == normalized:
        raise PhoneError("That is already your account phone number")
    variants = _variants(normalized)
    if models.Users.objects.filter(phone__in=variants).exclude(id=user.id).exists():
        log(user, None, "REFUSED", "another account's phone", phone=normalized, ip=ip)
        raise PhoneError("Another account already uses this phone number")
    if models.UserPhones.objects.filter(phone__in=variants, verified_at__isnull=False).exclude(user=user).exists():
        log(user, None, "REFUSED", "another person's confirmed additional phone", phone=normalized, ip=ip)
        raise PhoneError("Another person has already added this phone number")
    row = models.UserPhones.objects.filter(user=user, phone__in=variants).first()
    if row and row.verified_at:
        raise PhoneError("You have already added this number")
    if not row:
        if models.UserPhones.objects.filter(user=user).count() >= MAX_EXTRA:
            raise PhoneError(f"You can add up to {MAX_EXTRA} additional numbers. Remove one first.")
        row = models.UserPhones.objects.create(user=user, phone=normalized, label=str(label or "").strip()[:40])
    elif label:
        row.label = str(label).strip()[:40]
        row.save(update_fields=["label", "updated"])
    _send_code(row, ip)
    return row


def _own(user, row_id):
    row = models.UserPhones.objects.filter(user=user, id=row_id).first() if row_id else None
    if not row:
        raise PhoneError("Phone number not found")
    return row


def resend_code(user, row_id, ip=None):
    row = _own(user, row_id)
    if row.verified_at:
        raise PhoneError("This number is already confirmed")
    _send_code(row, ip)
    return row


def confirm_phone(user, row_id, code, ip=None):
    row = _own(user, row_id)
    if row.verified_at:
        return row
    if not row.code_hash or (row.code_expires_at and row.code_expires_at < timezone.now()):
        log(user, row, "EXPIRED", ip=ip)
        raise PhoneError("The code has expired; send a new one")
    if row.attempts >= MAX_ATTEMPTS:
        log(user, row, "LOCKED", ip=ip)
        raise PhoneError("Too many wrong codes; send a new one")
    if not check_password(str(code or "").strip(), row.code_hash):
        row.attempts += 1
        row.save(update_fields=["attempts", "updated"])
        left = MAX_ATTEMPTS - row.attempts
        log(user, row, "WRONG_CODE", f"attempt {row.attempts} of {MAX_ATTEMPTS}", ip=ip)
        raise PhoneError(f"Wrong code. {left} tr{'y' if left == 1 else 'ies'} left." if left else "Wrong code; send a new one")
    # Someone else may have confirmed it in the meantime.
    variants = _variants(normalize_phone(row.phone or ""))
    if (
        models.Users.objects.filter(phone__in=variants).exclude(id=user.id).exists()
        or models.UserPhones.objects.filter(phone__in=variants, verified_at__isnull=False).exclude(user=user).exists()
    ):
        log(user, row, "REFUSED", "confirmed by someone else meanwhile", ip=ip)
        raise PhoneError("Another account already uses this phone number")
    row.verified_at = timezone.now()
    row.code_hash = ""
    row.code_expires_at = None
    row.save(update_fields=["verified_at", "code_hash", "code_expires_at", "updated"])
    log(user, row, "CONFIRMED", ip=ip)
    return row


def remove_phone(user, row_id, ip=None):
    row = _own(user, row_id)
    wallet_phone = _wallet_phone(user)
    if wallet_phone and normalize_phone(row.phone or "") == wallet_phone:
        raise PhoneError("Your wallet is opened on this number, so it can't be removed")
    log(user, row, "REMOVED", ip=ip)  # the log keeps the number; its link is cleared on delete
    row.delete()


def confirmed_row(user, row_id):
    """A confirmed additional phone of `user` (the SMS code is a must), or raise PhoneError."""
    row = _own(user, row_id)
    if not row.verified_at:
        raise PhoneError("Confirm this number with its SMS code first")
    return row


def confirmed_phone(user, row_id):
    """The normalized number of a confirmed additional phone of `user`, or raise PhoneError."""
    return normalize_phone(confirmed_row(user, row_id).phone or "")


def handle(action, data, user, ip=None):
    """(message, payload) for usersAPIView."""
    if action == "AddMyPhone":
        add_phone(user, data.get("phone"), data.get("label"), ip=ip)
        msg = "Code sent: enter it to add the number"
    elif action == "ResendMyPhoneCode":
        resend_code(user, data.get("id"), ip=ip)
        msg = "A new code was sent"
    elif action == "ConfirmMyExtraPhone":
        confirm_phone(user, data.get("id"), data.get("code"), ip=ip)
        msg = "Number added"
    elif action == "RemoveMyPhone":
        remove_phone(user, data.get("id"), ip=ip)
        msg = "Number removed"
    else:
        msg = "Phone numbers"
    return msg, my_phones(user)
