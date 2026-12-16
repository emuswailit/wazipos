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
#                                                    account's phone (identifier = phone) or
#                                                    email (identifier = email)
#     Reset    {identifier, code, password}       -> new password; every signed-in device is
#                                                    signed out (sessions._password_changed)
#
# Codes live in the cache (no table): hashed, 15 minutes, 5 tries. At most 3 codes per
# account per 15 minutes and 10 per IP an hour. Nothing changes until the right code is given,
# so asking for a code can't lock anyone out.

import hashlib
import hmac
import secrets

from django.conf import settings
from django.core.cache import cache

from core.rate_limits import hit

CODE_TTL = 15 * 60
MAX_TRIES = 5
MIN_PASSWORD = 8

SENT = "If an account matches, we sent it a 6-digit code. It works for 15 minutes."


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
    limited = hit("pwreset-account", str(user.pk), [(CODE_TTL, 3), (86400, 8)])
    if limited:
        return [limited], None

    code = f"{secrets.randbelow(1_000_000):06d}"
    cache.set(_key(user.pk), {"h": _digest(user.pk, code), "tries": 0}, CODE_TTL)
    if _is_email(identifier):
        _email_code(user, code)
    else:
        from core.utils import send_sms

        send_sms(user.phone, f"Your WaziPOS password reset code is {code}. It works for 15 minutes. Never share it.")
    return [], SENT


def reset(identifier, code, password):
    """Returns (errors, user)."""
    user = find_user(identifier)
    code = str(code or "").strip()
    password = str(password or "")
    if len(password) < MIN_PASSWORD:
        return [f"Use at least {MIN_PASSWORD} characters for your password."], None
    entry = cache.get(_key(user.pk)) if user is not None else None
    if not entry:
        return ["That code has expired or wasn't sent. Ask for a new one."], None
    if entry.get("tries", 0) >= MAX_TRIES:
        cache.delete(_key(user.pk))
        return ["Too many wrong codes. Ask for a new one."], None
    if not hmac.compare_digest(entry["h"], _digest(user.pk, code)):
        entry["tries"] = entry.get("tries", 0) + 1
        cache.set(_key(user.pk), entry, CODE_TTL)
        return ["That code is not right. Check it and try again."], None

    cache.delete(_key(user.pk))
    user.set_password(password)  # every signed-in device is signed out (sessions._password_changed)
    user.save()
    _tell_changed(user)
    return [], user


def _email_code(user, code):
    from core.email_layout import branded_html, code_block, paragraph
    from core.utils import send_email

    name = user.first_name.title() if user.first_name else "there"
    body = (
        f"Hello {name},\n\nYour WaziPOS password reset code is {code}.\n"
        "It works for 15 minutes. If you didn't ask for it, ignore this email: your password stays the same."
    )
    html = branded_html(
        "Reset your password",
        paragraph(f"Hello {name},")
        + paragraph("Use this code in WaziPOS to set a new password:")
        + code_block(code)
        + paragraph("It works for 15 minutes. If you didn't ask for it, ignore this email: your password stays the same.", muted=True),
        preheader=f"Your code is {code}",
    )
    send_email(to=user.email, subject="Your WaziPOS password reset code", body=body, html_body=html)


def _tell_changed(user):
    """Security notice, by every channel the account has."""
    from core.utils import send_email, send_sms

    text = "Your WaziPOS password was just changed, and every signed-in device was signed out. If this wasn't you, reset it again now and contact WaziPOS."
    try:
        if user.phone and not str(user.phone).upper().startswith(("WZ", "SYS")):
            send_sms(user.phone, text)
        if user.email and not str(user.email).endswith("@users.wazipos.co.ke"):
            from core.email_layout import branded_html, paragraph

            send_email(to=user.email, subject="Your WaziPOS password was changed", body=text,
                       html_body=branded_html("Your password was changed", paragraph(text)))
    except Exception:
        pass
