# authentication/utils/password_reset.py
#
# "Forgot password": a 6-digit code to the account's own phone (SMS) or email, then a new
# password. WaziPOS handles every sign-in itself (Google / Facebook sign-in were removed on
# 2026-12-16), so this is also how accounts first made with Google / Facebook, which have no
# password, set one.
#
#   POST /api/v1/authentication/password-reset   (no sign-in)
#     SendCode {identifier}                       -> always the same answer (no hint whether an
#                                                    account exists); the code goes to that
#                                                    account's REGISTERED phone (SMS) and
#                                                    REGISTERED email, both, and nowhere else
#     Reset    {identifier, code, password}       -> new password; every signed-in device is
#                                                    signed out (sessions._password_changed)
#
# Codes live in the cache (no table): hashed, 10 minutes, 5 tries. At most 3 codes per
# account per 15 minutes and 10 per IP an hour. Nothing changes until the right code is given,
# so asking for a code can't lock anyone out.

import hashlib
import hmac
import secrets
import time

from django.conf import settings
from django.core.cache import cache

from core.rate_limits import hit

CODE_TTL = 10 * 60  # a code works for 10 minutes (2026-12-18)
SEND_WINDOW = 15 * 60  # at most 3 codes per account in this window
MAX_TRIES = 5
MIN_PASSWORD = 8

# More than MAX_FAILS wrong codes (across codes) inside FAIL_WINDOW lock the account for LOCK_TTL:
# no reset, no password or social sign-in (2026-12-18). WaziPOS support can unlock it at once from
# the users list (unlock_and_new_password: a new password to the registered phone and email).
MAX_FAILS = 5
FAIL_WINDOW = 30 * 60
LOCK_TTL = 30 * 60

SENT = "If an account matches, we sent it a 6-digit code. It works for 10 minutes."


def _is_email(identifier):
    return "@" in identifier


def find_user(identifier):
    """The active account with this phone or email (lookups go through the PII hashes)."""
    from authentication.models import Users

    identifier = str(identifier or "").strip()
    if not identifier:
        return None
    qs = Users.objects.filter(email=identifier.lower()) if _is_email(identifier) else Users.objects.filter(phone=identifier)
    return qs.filter(is_active=True).first()


def _digest(user_id, code):
    return hmac.new(settings.SECRET_KEY.encode(), f"pwreset:{user_id}:{code}".encode(), hashlib.sha256).hexdigest()


def _key(user_id):
    return f"pwreset:{user_id}"


def send_code(identifier, ip=""):
    """Returns (errors, message). Errors only for bad input or too many requests."""
    identifier = str(identifier or "").strip()
    if not identifier:
        return ["Enter your phone number or email."], None
    limited = hit("pwreset-ip", ip, [(3600, 10)])  # core/rate_limits
    if limited:
        return [limited], None
    user = find_user(identifier)
    if user is None:
        return [], SENT
    if locked_until(user):
        return [lock_message(user)], None
    limited = hit("pwreset-account", str(user.pk), [(SEND_WINDOW, 3), (86400, 8)])
    if limited:
        return [limited], None

    code = f"{secrets.randbelow(1_000_000):06d}"
    cache.set(_key(user.pk), {"h": _digest(user.pk, code), "tries": 0, "exp": time.time() + CODE_TTL}, CODE_TTL)
    # The code goes ONLY to the account's own registered phone and registered email (2026-12-18),
    # both of them, whichever was typed: never to the typed value itself, an additional phone or
    # any other address. Placeholder contacts (WZ… / SYS… phones, @users.wazipos.co.ke) are skipped.
    from core.utils import normalize_phone, send_sms

    phone = str(user.phone or "")
    if phone and not phone.upper().startswith(("WZ", "SYS")) and normalize_phone(phone):
        try:
            send_sms(phone, f"Your {_app()[0]} password reset code is {code}. It works for 10 minutes. Never share it.")
        except Exception:
            pass
    if user.email and not str(user.email).endswith("@users.wazipos.co.ke"):
        try:
            _email_code(user, code)
        except Exception:
            pass
    return [], SENT


def _app():
    """(name, Brand or None) the person knows us by: the white-label SACCO whose site they are on, else WaziPOS."""
    from saccos.whitelabel import site_brand

    brand = site_brand()
    return (brand.name, brand) if brand else ("WaziPOS", None)


def _lock_key(user_id):
    return f"pwreset-lock:{user_id}"


def _fails_key(user_id):
    return f"pwreset-fails:{user_id}"


def locked_until(user):
    """When the account's lock ends (an aware datetime), or None when it isn't locked."""
    import datetime

    until = cache.get(_lock_key(user.pk)) if user is not None and user.pk else None
    if not until or until <= time.time():
        return None
    return datetime.datetime.fromtimestamp(until, tz=datetime.timezone.utc)


def lock_message(user):
    """The words shown wherever a locked account is refused (None when not locked)."""
    from django.utils import timezone

    from core.email_layout import SUPPORT_EMAIL, SUPPORT_PHONE

    until = locked_until(user)
    if until is None:
        return None
    at = timezone.localtime(until).strftime("%H:%M")
    return (f"This account is locked for 30 minutes after too many wrong reset codes. Try again after {at}, "
            f"or, if you can't wait, contact WaziPOS support on {SUPPORT_PHONE} (call or WhatsApp) or "
            f"{SUPPORT_EMAIL} to unlock it and send you a new password.")


def _wrong_try(user):
    """Counts a wrong code; past MAX_FAILS the account is locked. Returns the lock message or None."""
    key = _fails_key(user.pk)
    cache.add(key, 0, FAIL_WINDOW)
    try:
        fails = cache.incr(key)
    except ValueError:
        cache.set(key, 1, FAIL_WINDOW)
        fails = 1
    if fails <= MAX_FAILS:
        return None
    cache.set(_lock_key(user.pk), time.time() + LOCK_TTL, LOCK_TTL)
    cache.delete_many([key, _key(user.pk)])
    _tell_locked(user)
    from utils.logging import create_log

    create_log("warning", f"Account {user.pk} locked for 30 minutes after {fails} wrong password-reset codes")
    return lock_message(user)


def unlock(user):
    cache.delete_many([_lock_key(user.pk), _fails_key(user.pk), _key(user.pk)])


def _password():
    """A new password support sends: 8 letters/digits (no look-alikes) + a digit + a symbol."""
    alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
    core = "".join(secrets.choice(alphabet) for _ in range(8))
    return f"{core}{secrets.choice('23456789')}{secrets.choice('#@!$')}"


def unlock_and_new_password(user, admin):
    """
    WaziPOS support: lift the lock and send a NEW password to the account's registered phone (SMS)
    and registered email only. Every signed-in device is signed out. Returns (errors, channels).
    The password itself is never logged or returned.
    """
    from core.utils import normalize_phone, send_email, send_sms
    from utils.logging import create_log

    phone = str(user.phone or "")
    phone_ok = bool(phone) and not phone.upper().startswith(("WZ", "SYS")) and bool(normalize_phone(phone))
    email_ok = bool(user.email) and not str(user.email).endswith("@users.wazipos.co.ke")
    if not phone_ok and not email_ok:
        return ["This account has no registered phone or email to send a new password to."], []
    unlock(user)
    password = _password()
    user.set_password(password)  # signs every device out (sessions._password_changed)
    user.save()
    name = user.first_name.title() if user.first_name else "there"
    text = (f"Hello {name}, WaziPOS support unlocked your account. Your new password is {password} . "
            "Sign in and change it from Profile. Never share it.")
    sent = []
    if phone_ok:
        try:
            send_sms(phone, text)
            sent.append("SMS")
        except Exception:
            pass
    if email_ok:
        try:
            from core.email_layout import branded_html, code_block, paragraph

            html = branded_html(
                "Your account is unlocked",
                paragraph(f"Hello {name},")
                + paragraph("WaziPOS support unlocked your account and set a new password for you:")
                + code_block(password)
                + paragraph("Sign in with it, then change it from Profile. Every device that was signed in has been signed out.", muted=True),
                preheader="Your account is unlocked",
            )
            send_email(to=user.email, subject="Your WaziPOS account is unlocked", body=text, html_body=html)
            sent.append("email")
        except Exception:
            pass
    create_log("info", f"Account {user.pk} unlocked by {admin.pk}; new password sent by {', '.join(sent) or 'nothing'}")
    if not sent:
        return ["The account is unlocked and the password changed, but the SMS and email could not be sent. Try again."], []
    return [], sent


def reset(identifier, code, password):
    """Returns (errors, user)."""
    user = find_user(identifier)
    if user is not None and locked_until(user):
        return [lock_message(user)], None
    code = str(code or "").strip()
    password = str(password or "")
    if len(password) < MIN_PASSWORD:
        return [f"Use at least {MIN_PASSWORD} characters for your password."], None
    entry = cache.get(_key(user.pk)) if user is not None else None
    left = (entry.get("exp", 0) - time.time()) if entry else 0
    if not entry or left <= 0:
        return ["That code has expired or wasn't sent. Ask for a new one."], None
    if entry.get("tries", 0) >= MAX_TRIES:
        cache.delete(_key(user.pk))
        return ["Too many wrong codes. Ask for a new one."], None
    if not hmac.compare_digest(entry["h"], _digest(user.pk, code)):
        entry["tries"] = entry.get("tries", 0) + 1
        cache.set(_key(user.pk), entry, max(1, int(left)))  # a wrong try never lengthens the code's life
        locked = _wrong_try(user)
        if locked:
            return [locked], None
        return ["That code is not right. Check it and try again."], None

    cache.delete_many([_key(user.pk), _fails_key(user.pk)])
    user.set_password(password)  # every signed-in device is signed out (sessions._password_changed)
    user.save()
    _tell_changed(user)
    return [], user


def _email_code(user, code):
    from core.email_layout import branded_html, code_block, paragraph
    from core.utils import send_email

    name = user.first_name.title() if user.first_name else "there"
    app, brand = _app()
    body = (
        f"Hello {name},\n\nYour {app} password reset code is {code}.\n"
        "It works for 10 minutes. If you didn't ask for it, ignore this email: your password stays the same."
    )
    html = branded_html(
        "Reset your password",
        paragraph(f"Hello {name},")
        + paragraph(f"Use this code in {app} to set a new password:")
        + code_block(code)
        + paragraph("It works for 10 minutes. If you didn't ask for it, ignore this email: your password stays the same.", muted=True),
        preheader=f"Your code is {code}",
        brand=brand,
    )
    send_email(to=user.email, subject=f"Your {app} password reset code", body=body, html_body=html, brand=brand)


def _tell_locked(user):
    """Tell the owner, on the registered phone and email, that the account was locked."""
    from core.email_layout import SUPPORT_EMAIL, SUPPORT_PHONE
    from core.utils import send_email, send_sms

    text = ("Your WaziPOS account was locked for 30 minutes after too many wrong password-reset codes. "
            f"If this wasn't you, contact WaziPOS support on {SUPPORT_PHONE} or {SUPPORT_EMAIL}.")
    try:
        if user.phone and not str(user.phone).upper().startswith(("WZ", "SYS")):
            send_sms(user.phone, text)
        if user.email and not str(user.email).endswith("@users.wazipos.co.ke"):
            from core.email_layout import branded_html, paragraph

            send_email(to=user.email, subject="Your WaziPOS account was locked", body=text,
                       html_body=branded_html("Your account was locked", paragraph(text)))
    except Exception:
        pass


def _tell_changed(user):
    """Security notice, by every channel the account has."""
    from core.utils import send_email, send_sms

    app, brand = _app()
    text = f"Your {app} password was just changed, and every signed-in device was signed out. If this wasn't you, reset it again now and contact {app}."
    try:
        if user.phone and not str(user.phone).upper().startswith(("WZ", "SYS")):
            send_sms(user.phone, text)
        if user.email and not str(user.email).endswith("@users.wazipos.co.ke"):
            from core.email_layout import branded_html, paragraph

            send_email(to=user.email, subject=f"Your {app} password was changed", body=text,
                       html_body=branded_html("Your password was changed", paragraph(text), brand=brand), brand=brand)
    except Exception:
        pass
