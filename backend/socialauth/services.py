# socialauth/services.py — social sign-up and sign-in, fitted into the existing WaziPOS auth flow.
#
#   1. The provider's answer is verified server-side (socialauth/providers.py).
#   2. The WaziPOS user is found by the social account (provider + uid), else by the verified email
#      (the social account is then linked), else a NEW user is created exactly like self-registration
#      (authentication SelfRegisterView): the Default (WaziPOS) business, the Client role, the
#      default country, no usable password; WaziPOS is told (notify_new_account) and the email link
#      is sent (the email counts as confirmed only by that link).
#   3. Tokens come from user.tokens(), as for the password sign-in (one device at a time via the
#      "sid" claim, the billing sign-in gate, every JWT claim), and the reply has the same shape as
#      LoginAPIView: tokens, expires, response_code, response_message, user (+ created, provider).
#
# No confirmed email from the provider (some Facebook accounts have none): a NEW
# user is not created at once. The reply is response_code 2 + a signed "ticket" (15 minutes); the app
# asks for an email and posts {ticket, email} back. That email is unconfirmed, as in a password sign-up,
# and gets the same email link. An email that already has an account is refused (no proof it's theirs).
#
# Refused: inactive accounts, and WaziPOS staff / superusers (password only).

import jwt
from decouple import config
from django.contrib.auth.models import update_last_login
from django.core import signing
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.utils import timezone

from socialauth.providers import Person, ProviderError, verify
from utils.logging import create_log

REGISTRATION_METHOD = {"google": "Google", "facebook": "Facebook"}  # the others record "Email"
TICKET_SALT = "socialauth.email-ticket"
TICKET_AGE = 15 * 60


class SocialError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message


def _find(person):
    from authentication.models import Users
    from socialauth.models import SocialAccount

    link = SocialAccount.objects.select_related("user").filter(provider=person.provider, uid=person.uid).first()
    if link is not None:
        return link.user, link
    email = (person.email or "").strip().lower()
    if email and person.email_verified:
        user = Users.objects.filter(email=email).first()
        if user is not None:
            return user, None
    return None, None


def _create(person, request, source=None, typed_email=None):
    from authentication import models
    from core.access_log import client_ip
    from core.rate_limits import daily_budget, hit

    email = (typed_email or person.email or "").strip().lower()
    if not email or not (typed_email or person.email_verified):
        raise SocialError(f"Your {person.provider.title()} account didn't share a confirmed email, so we can't create "
                          "your WaziPOS account from it. Sign up with your email instead.")
    limited = hit("signup-ip", client_ip(request), [(3600, 10), (86400, 30)]) or daily_budget("signup")
    if limited:
        raise SocialError(limited)
    client_role = models.Roles.objects.filter(value="Client").first()
    default_entity = models.Entities.objects.filter(entity_type__iexact="Default").order_by("created").first()
    if not client_role or not default_entity:
        raise SocialError("Registration isn't available right now. Please try again later.")
    with transaction.atomic():
        user = models.Users(
            email=email,
            first_name=(person.first_name or email.split("@")[0]).strip()[:60],
            last_name=(person.last_name or "").strip()[:60],
            registration_method=REGISTRATION_METHOD.get(person.provider, "Email"),
            accepted_terms="true",
        )
        user.set_unusable_password()
        user.entity = default_entity
        user.country = default_entity.country
        user.is_active = True
        user.save()
        user.roles.add(client_role)
    try:
        from authentication.utils.signup_notify import notify_new_account

        notify_new_account(user, source or person.provider)
    except Exception as e:  # noqa: BLE001
        create_log("error", f"New-account notice for {user.pk} not queued: {e!r}")
    try:
        from authentication.utils import admin_users as au

        au.request_email_verification(user)
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Email link for {user.pk} not sent: {e!r}")
    return user


def _ticket(person):
    return signing.dumps({"p": person.provider, "u": person.uid, "f": person.first_name, "l": person.last_name},
                         salt=TICKET_SALT, compress=True)


def _from_ticket(provider, ticket):
    try:
        t = signing.loads(ticket, salt=TICKET_SALT, max_age=TICKET_AGE)
    except signing.SignatureExpired:
        raise SocialError("That took too long. Please start the sign-in again.")
    except signing.BadSignature:
        raise SocialError("Please start the sign-in again.")
    if t.get("p") != str(provider or "").lower():
        raise SocialError("Please start the sign-in again.")
    return Person(t["p"], t["u"], "", False, t.get("f") or "", t.get("l") or "")


def _typed_email(value):
    from authentication.models import Users

    email = str(value or "").strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise SocialError("Enter a valid email address.")
    from core.real_email import email_problem

    problem = email_problem(email)
    if problem:
        raise SocialError(problem)
    if Users.objects.filter(email=email).exists():
        raise SocialError("This email already has a WaziPOS account. Sign in with your email and password.")
    return email


def sign_in(provider, data, request):
    """Returns the LoginAPIView-shaped reply (or the ask-for-email reply), or raises SocialError."""
    from authentication.serializers import UsersSerializer
    from socialauth.models import SocialAccount

    data = data or {}
    typed_email = None
    if data.get("ticket"):  # second step: the person typed an email for a provider that has none
        person = _from_ticket(provider, str(data["ticket"]))
        user, link = _find(person)
        if user is None:
            typed_email = _typed_email(data.get("email"))
    else:
        try:
            person = verify(provider, data)
        except ProviderError as e:
            create_log("info", f"Social sign-in ({provider}) refused: {e}")
            raise SocialError(str(e))
        user, link = _find(person)
        if user is None and not (person.email and person.email_verified):
            return {
                "response_code": 2,
                "response_message": "Enter your email to finish creating your WaziPOS account.",
                "needs_email": True,
                "ticket": _ticket(person),
                "provider": person.provider,
                "name": f"{person.first_name} {person.last_name}".strip(),
            }

    created = False
    if user is None:
        user = _create(person, request, data.get("source"), typed_email)
        created = True
    if not user.is_active:
        raise SocialError("This account is not active. Contact WaziPOS support.")
    from authentication.utils.password_reset import lock_message

    locked = lock_message(user)
    if locked:
        raise SocialError(locked)
    if user.is_staff or user.is_superuser:
        raise SocialError("This account has WaziPOS admin access. Sign in with your phone or email and password.")
    if link is None:
        try:
            with transaction.atomic():
                link, _ = SocialAccount.objects.get_or_create(provider=person.provider, uid=person.uid, defaults={"user": user})
        except IntegrityError:
            link = SocialAccount.objects.filter(provider=person.provider, uid=person.uid).first()
        if link is not None and link.user_id != user.pk:
            raise SocialError("That account is linked to another WaziPOS user.")
    SocialAccount.objects.filter(pk=link.pk).update(last_login_at=timezone.now())

    tokens = user.tokens()  # the same tokens as the password sign-in (session, gates, claims)
    update_last_login(None, user)
    claims = jwt.decode(tokens["access"], config("SECRET_KEY"), algorithms=["HS256"])
    create_log("info", f"{person.provider} sign-{'up' if created else 'in'} for user {user.pk}")
    return {
        "tokens": tokens,
        "expires": claims["exp"],
        "response_code": 0,
        "response_message": "Account created" if created else "Log in was succesful",
        "created": created,
        "provider": person.provider,
        "user": UsersSerializer(user, many=False, context={"request": request}).data,
    }
