# core/login_limits.py
#
# Stops scripts guessing passwords. LoginLimitBackend comes first in
# AUTHENTICATION_BACKENDS, so every password sign-in (app, old routes, /admin/) passes it.
# Only wrong passwords count; signing in clears the count for that account on that connection.
#
#   one account from one connection  10 in 15 minutes
#   one account from anywhere        30 an hour, 100 a day
#   one connection, any account      100 in 15 minutes, 1000 a day (phones on one mobile
#                                    network often share an address, so this one is generous)

from django.contrib.auth.backends import BaseBackend
from django.contrib.auth.signals import user_logged_in, user_login_failed
from django.core.exceptions import PermissionDenied
from django.dispatch import receiver

from core.access_log import client_ip
from core.rate_limits import clear, hit, over

ACCOUNT_HERE = [(900, 10)]
ACCOUNT = [(3600, 30), (86400, 100)]
CONNECTION = [(900, 100), (86400, 1000)]


def _who(identifier):
    """The same phone typed as 07…, 254… or +254… is one account."""
    text = str(identifier or "").strip().lower()
    digits = "".join(ch for ch in text if ch.isdigit())
    return digits[-9:] if "@" not in text and len(digits) >= 9 else text


def _counters(request, identifier):
    who, ip = _who(identifier), client_ip(request) if request is not None else ""
    return [
        ("login-here", f"{who}|{ip}" if who and ip else "", ACCOUNT_HERE),
        ("login-account", who, ACCOUNT),
        ("login-ip", ip, CONNECTION),
    ]


def limit_message(request, identifier):
    """Why sign-in is closed for now, or None."""
    for scope, who, rules in _counters(request, identifier):
        message = over(scope, who, rules)
        if message:
            return message.replace("Too many attempts", "Too many wrong passwords").replace(" in tomorrow", " tomorrow")
    return None


class LoginLimitBackend(BaseBackend):
    """Signs nobody in: it only refuses, before any password is checked, once the limit is reached."""

    def authenticate(self, request, **credentials):
        if limit_message(request, _identifier(credentials)):
            raise PermissionDenied
        return None


def _identifier(credentials):
    return credentials.get("phone_or_email") or credentials.get("username") or credentials.get("email") or credentials.get("phone")


@receiver(user_login_failed, dispatch_uid="login_limits_failed")
def _count_wrong(sender, credentials, request=None, **kwargs):
    identifier = _identifier(credentials)
    if limit_message(request, identifier):
        return  # already closed: don't keep the person out longer
    for scope, who, rules in _counters(request, identifier):
        hit(scope, who, rules)


@receiver(user_logged_in, dispatch_uid="login_limits_ok")
def _clear_on_success(sender, request, user, **kwargs):
    for identifier in (user.email, user.phone):
        for scope, who, rules in _counters(request, identifier)[:1]:
            clear(scope, who, rules)
