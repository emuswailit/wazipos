# authentication/utils/account_deletion.py
#
# "Delete my account" from inside the app (Google Play requires in-app deletion).
#
#   SendDeleteAccountCode  {}                 -> SMS code to the account phone (or email if no phone)
#   DeleteMyAccount        {code, confirm}    -> anonymise + deactivate the account
#
# Orders, payments, payouts, wallet transactions, tax and pharmacy dispensing records point
# at the user and must be kept (Kenyan law; see wazipos.co.ke/data-deletion), so the row is
# not deleted: everything that identifies the person is wiped and the account is switched
# off, which also ends every session (SimpleJWT refuses inactive users).
#
# Refused while the person still owns an active business, is WaziPOS staff, or has money in
# their WaziPOS wallet (they withdraw first).

import hashlib
import logging
import secrets

from django.core.cache import cache
from django.db import transaction

from authentication import models

log = logging.getLogger(__name__)

CODE_SECONDS = 10 * 60
MAX_TRIES = 5
LOCK_SECONDS = 30 * 60
SEND_GAP_SECONDS = 60
MAX_SENDS_PER_DAY = 5


class DeletionError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def _key(user, what):
    return f"account-delete:{what}:{user.pk}"


def _hash(code):
    return hashlib.sha256(str(code).encode()).hexdigest()


def _mask_phone(phone):
    p = str(phone or "")
    return (p[:4] + "•••" + p[-3:]) if len(p) >= 8 else None


def _mask_email(email):
    e = str(email or "")
    if "@" not in e:
        return None
    name, domain = e.split("@", 1)
    return (name[:2] + "•••@" + domain) if name else None


def blockers(user):
    """Reasons the account can't be deleted yet (empty = it can)."""
    out = []
    if user.is_superuser or user.is_staff:
        out.append("WaziPOS staff accounts can't be deleted from the app. Contact the WaziPOS admin team.")
    owned = list(models.Entities.objects.filter(owner=user, is_active=True).values_list("title", flat=True)[:5])
    if owned:
        out.append(
            "You still own " + ", ".join(owned) + ". Hand each business over to another owner or ask WaziPOS "
            "to close it first (email info@wazipos.co.ke)."
        )
    try:
        from payments.models import JambopayAccounts
        from payments.utils.user_wallets import balance

        wallet = JambopayAccounts.objects.filter(kind="PERSONAL", holder=user).exclude(account_number__isnull=True).exclude(account_number="").first()
        if wallet is not None:
            available = balance(wallet).get("available")
            if available is None:
                out.append("We couldn't check your wallet balance just now. Try again in a few minutes.")
            elif available > 0:
                out.append(f"Your WaziPOS wallet still holds KES {available:,.2f}. Withdraw it first (Profile → Wallet).")
    except Exception:  # never let a wallet lookup crash the screen
        log.exception("account deletion: wallet check failed for %s", user.pk)
        out.append("We couldn't check your wallet balance just now. Try again in a few minutes.")
    from rides.services.privacy import blocker as ride_blocker

    ride = ride_blocker(user)  # a boda ride under way or not paid
    if ride:
        out.append(ride)
    from haulage.services.privacy import blocker as haul_blocker

    haul = haul_blocker(user)  # a pickup or lorry job, as customer or owner
    if haul:
        out.append(haul)
    return out


def status(user):
    return {"blockers": blockers(user), "phone": _mask_phone(user.phone), "email": _mask_email(user.email)}


def send_code(user):
    found = blockers(user)
    if found:
        raise DeletionError("Not yet", found)
    if (cache.get(_key(user, "tries")) or 0) >= MAX_TRIES:
        raise DeletionError("Too many tries", ["Too many wrong codes. Wait 30 minutes and try again."])
    if cache.get(_key(user, "gap")):
        raise DeletionError("Please wait", ["A code was just sent. Wait a minute before asking for another."])
    sends = cache.get(_key(user, "sends")) or 0
    if sends >= MAX_SENDS_PER_DAY:
        raise DeletionError("Too many codes", ["Too many codes today. Try again tomorrow."])

    from core.rate_limits import daily_budget

    limited = daily_budget("otp-sms")
    if limited:
        raise DeletionError("Please try later", [limited])
    code = f"{secrets.randbelow(1_000_000):06d}"
    text = f"WaziPOS: your code to DELETE your account is {code}. It expires in 10 minutes. If this wasn't you, ignore this and change your password."
    sent_to = None
    if user.phone:
        from core.utils import send_sms

        errors, _ = send_sms(user.phone, text)
        if errors:
            raise DeletionError("Code not sent", [str(e) for e in errors])
        sent_to = _mask_phone(user.phone)
    elif user.email:
        from core.utils import send_email

        send_email(to=[user.email], subject="Your WaziPOS account deletion code", body=text)
        sent_to = _mask_email(user.email)
    else:
        raise DeletionError("No contact", ["Add a phone number to your profile first."])

    cache.set(_key(user, "code"), _hash(code), CODE_SECONDS)
    cache.set(_key(user, "gap"), 1, SEND_GAP_SECONDS)
    cache.set(_key(user, "sends"), sends + 1, 24 * 60 * 60)
    return {"sent_to": sent_to, "expires_in": CODE_SECONDS}


def delete_account(user, data):
    if str(data.get("confirm") or "").strip().upper() != "DELETE":
        raise DeletionError("Type DELETE", ["Type DELETE to confirm."])
    if (cache.get(_key(user, "tries")) or 0) >= MAX_TRIES:
        raise DeletionError("Too many tries", ["Too many wrong codes. Wait 30 minutes and try again."])
    expected = cache.get(_key(user, "code"))
    code = str(data.get("code") or "").strip()
    if not expected or not code or _hash(code) != expected:
        tries = (cache.get(_key(user, "tries")) or 0) + 1
        cache.set(_key(user, "tries"), tries, LOCK_SECONDS)
        raise DeletionError("Wrong code", ["That code is wrong or has expired. Ask for a new one."])
    found = blockers(user)
    if found:
        raise DeletionError("Not yet", found)

    user_id = str(user.pk)
    with transaction.atomic():
        _anonymise(user)
    for what in ("code", "tries", "gap", "sends"):
        cache.delete(f"account-delete:{what}:{user_id}")
    log.info("account %s deleted (anonymised) by its holder", user_id)
    return {"deleted": True}


def _anonymise(user):
    """Wipe what identifies the person; keep the row so legal records stay consistent."""
    stamp = user.pk.hex[:12] if hasattr(user.pk, "hex") else str(user.pk).replace("-", "")[:12]
    values = {
        "first_name": "Deleted",
        "middle_name": None,
        "last_name": "account",
        "email": f"deleted-{stamp}@deleted.wazipos.co.ke",
        "phone": None,
        "phone_or_email": None,
        "identifier_number": None,
        "date_of_birth": None,
        "gender": None,
        "notification_token": None,
        "key": "",
        "is_searchable": False,
        "is_recruitable": False,
        "is_active": False,
        "email_token_hash": None,
    }
    fields = []
    for name, value in values.items():
        if hasattr(user, name):
            setattr(user, name, value)
            fields.append(name)
    # Any other personal text/file fields on the model (photos, addresses, bios): cleared when nullable.
    for f in user._meta.concrete_fields:
        if f.name in fields or f.primary_key or not f.null:
            continue
        if f.get_internal_type() in ("FileField", "ImageField") or f.name in ("bio", "address", "physical_address", "postal_address", "avatar", "photo", "profile_picture", "image"):
            setattr(user, f.name, None)
            fields.append(f.name)
    user.set_unusable_password()
    fields.append("password")
    user.save(update_fields=fields)

    from rides.services.privacy import forget_rider

    forget_rider(user)  # a boda rider's licence, insurance and photo
    from haulage.services.privacy import forget as forget_haulage

    forget_haulage(user)  # pickup and lorry requests, their photos, and where an owner is

    user.roles.clear()
    user.allowed_roles.clear()
    user.favorite_entities.clear()

    # Drop stored DRF tokens. (Google / Facebook links: that sign-in was removed 2026-12-16.)
    try:
        from rest_framework.authtoken.models import Token

        Token.objects.filter(user=user).delete()
    except Exception:
        pass
    # Refresh tokens already issued: blacklisted when the blacklist app is installed.
    try:
        from rest_framework_simplejwt.token_blacklist.models import OutstandingToken, BlacklistedToken

        for t in OutstandingToken.objects.filter(user=user):
            BlacklistedToken.objects.get_or_create(token=t)
    except Exception:
        pass  # blacklist app not installed: inactive users are refused anyway
