# authentication/utils/admin_users.py
#
# Platform admins manage users: list, create, edit. A user can be attached to
# an entity (optional; default: the WAZIPOS entity) and may carry an identity
# document (National ID or passport — optional).
#
# Contact consent ("handshake"): whenever a user is created with, or given, a
# phone number, an SMS with a one-time code is sent to it. The code is the
# person's consent to SMS and calls from vendors and their staff on that
# number. It is confirmed when the person enters it (public ConfirmContactConsent)
# or reads it out to the staff member registering them (AdminConfirmConsent).
# Codes are stored hashed, expire, and allow a few attempts.
#
# Confirming the code also proves the phone is the person's: the user is marked
# phone-verified (phone_otp_verified, phone_verified_at). A new phone clears it.
#
# Email: a one-time link (hashed token, EMAIL_TOKEN_TTL) is emailed when a user is
# created with an email or the email changes; opening it (public ConfirmEmail)
# marks the email verified. Placeholder logins (<phone>@users.wazipos.co.ke) get none.

import secrets
from datetime import timedelta

from decouple import config
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import exceptions

from authentication import models
from core.utils import normalize_phone, send_email, send_sms
from utils.logging import create_log

CONSENT_TTL = timedelta(days=7)
CONSENT_MAX_ATTEMPTS = 5
# The web app is served at wazipos.co.ke (there is no app. subdomain).
APP_URL = str(config("WEB_APP_URL", default="https://wazipos.co.ke")).rstrip("/")
CONSENT_PAGE = f"{APP_URL}/consent"
API_URL = str(config("API_URL", default="https://api.wazipos.co.ke")).rstrip("/")
EMAIL_TOKEN_TTL = timedelta(days=3)
PLACEHOLDER_EMAIL_DOMAIN = "@users.wazipos.co.ke"
DEFAULT_ENTITY_TITLE = "WAZIPOS"


def is_platform_admin(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    # Platform admins are WaziPOS staff: is_staff or is_superuser (the "Admin" role alone does not count).
    return bool(user.is_staff or user.is_superuser)


def can_add_employees(user, entity) -> bool:
    """
    Only an entity's own super admin (a *SuperAdmin role held for that entity), or
    a platform admin, may add employees to it. Agents register people as users
    only; they never add staff to a business.
    """
    if not user or not user.is_authenticated or not entity:
        return False
    if is_platform_admin(user):
        return True
    from core.access import is_entity_super_admin

    return is_entity_super_admin(user, entity)


def default_entity():
    entity = models.Entities.objects.filter(title=DEFAULT_ENTITY_TITLE).first()
    if not entity:
        raise exceptions.APIException("The default WAZIPOS entity is not set up")
    return entity


# ---------------------------------------------------------------- consent

def _latest_consent(user):
    return models.ContactConsent.objects.filter(user=user).order_by("-created").first()


def consent_status(user) -> str:
    """NONE (no phone / never asked) · PENDING · EXPIRED · CONFIRMED · REVOKED — for the current phone."""
    if not user.phone:
        return "NONE"
    c = _latest_consent(user)
    if not c or c.phone != user.phone:
        return "NONE"
    if c.status == models.ContactConsent.Status.PENDING and c.expires_at and c.expires_at < timezone.now():
        return "EXPIRED"
    return c.status


def request_contact_consent(user, requested_by=None):
    """Send a fresh consent code to the user's phone. Returns (errors, consent)."""
    phone = normalize_phone(user.phone or "")
    if not phone:
        return ["The user has no valid phone number"], None
    # Paid SMS: per number 1/minute, 5/hour, 10/day, plus the platform's daily budget.
    from core.rate_limits import daily_budget, hit

    limited = hit("otp-phone", phone, [(60, 1), (3600, 5), (86400, 10)]) or daily_budget("otp-sms")
    if limited:
        return [limited], None
    code = f"{secrets.randbelow(10**6):06d}"
    with transaction.atomic():
        models.ContactConsent.objects.filter(user=user, status=models.ContactConsent.Status.PENDING).update(
            status=models.ContactConsent.Status.REVOKED
        )
        consent = models.ContactConsent.objects.create(
            user=user,
            phone=user.phone,
            code_hash=make_password(code),
            expires_at=timezone.now() + CONSENT_TTL,
            requested_by=requested_by,
        )
    message = (
        f"WaziPOS: {user.first_name.title() if user.first_name else 'Hello'}, your consent code is {code}. "
        f"Giving it to the staff member registering you, or entering it at {CONSENT_PAGE}, "
        "allows WaziPOS vendors and their staff to SMS and call this number. "
        "Ignore this message if you did not ask to register."
    )
    from saccos.whitelabel import site_brand

    brand = site_brand()
    if brand:  # asked for on a white-label SACCO's site; the consent itself is the same, so it says so
        message = (
            f"{brand.name}: {user.first_name.title() if user.first_name else 'Hello'}, your code is {code}. "
            f"Entering it at {brand.where} confirms your number and allows {brand.name}, "
            "and WaziPOS vendors and their staff, to SMS and call it. "
            "Ignore this message if you did not ask to register."
        )
    errors, _ = send_sms(phone, message)
    consent.sms_sent_at = timezone.now() if not errors else None
    consent.sms_error = "; ".join(errors)[:255] if errors else None
    consent.save(update_fields=["sms_sent_at", "sms_error", "updated"])
    if errors:
        create_log("error", f"Consent SMS to user {user.id} failed: {errors}")
        return [f"The consent SMS could not be sent: {errors[0]}"], consent
    return [], consent


def confirm_contact_consent(user, code, confirmed_by=None, via="USER"):
    """Check the code for the user's pending consent. Returns (errors, consent)."""
    consent = (
        models.ContactConsent.objects.filter(user=user, status=models.ContactConsent.Status.PENDING)
        .order_by("-created")
        .first()
    )
    if not consent:
        if consent_status(user) == models.ContactConsent.Status.CONFIRMED:
            return ["Consent was already given for this number"], None
        return ["There is no consent request waiting for this number; send a new code"], None
    if consent.expires_at and consent.expires_at < timezone.now():
        return ["That code has expired; send a new code"], None
    if consent.attempts >= CONSENT_MAX_ATTEMPTS:
        return ["Too many wrong codes; send a new code"], None
    if not check_password(str(code or "").strip(), consent.code_hash):
        consent.attempts += 1
        consent.save(update_fields=["attempts", "updated"])
        left = CONSENT_MAX_ATTEMPTS - consent.attempts
        return [f"That code is wrong ({left} attempt{'s' if left != 1 else ''} left)"], None
    consent.status = models.ContactConsent.Status.CONFIRMED
    consent.confirmed_at = timezone.now()
    consent.confirmed_by = confirmed_by
    consent.confirmed_via = via
    consent.save(update_fields=["status", "confirmed_at", "confirmed_by", "confirmed_via", "updated"])
    # The code reached this number and came back: the phone is the person's.
    if normalize_phone(user.phone or "") == normalize_phone(consent.phone or ""):
        user.phone_otp_verified = "true"
        user.phone_verified_at = consent.confirmed_at
        user.save(update_fields=["phone_otp_verified", "phone_verified_at"])
        # Signed up on a SACCO's website: now a member of it (saccos/signup.py). Never raises.
        from saccos.signup import join_after_phone_confirmed

        join_after_phone_confirmed(user)
    return [], consent


# ---------------------------------------------------------------- email link

def has_real_email(user) -> bool:
    return bool(user.email) and not user.email.lower().endswith(PLACEHOLDER_EMAIL_DOMAIN)


def email_confirmed(user) -> bool:
    """A real (not placeholder) email whose link was opened."""
    return has_real_email(user) and str(getattr(user, "is_email_verified", "")).lower() == "true"


def owner_email_errors(owner, *, own=False, acting_user=None) -> list:
    """A business owner's email must be confirmed before a business is created for them
    (new businesses only; existing ones are left alone). own=True words it for the owner.
    The system super admin (acting_user) is exempt, as from the IPRS check (2026-12-13)."""
    if acting_user is not None and getattr(acting_user, "is_superuser", False):
        return []
    if owner is None or email_confirmed(owner):
        return []
    if not has_real_email(owner):
        return ["Add your email address to your profile and confirm it from the link we send" if own
                else "The owner has no email address: add one to their profile and have them confirm it from the link we send"]
    return [f"Confirm your email first: open the link we sent to {owner.email} (or send a new one)" if own
            else f"The owner's email isn't confirmed: have them open the link sent to {owner.email} (send a new one if needed)"]


BLOCKED_MESSAGE = "Your account is blocked. Contact WaziPOS support."


def _deleted(user):
    return str(user.email or "").endswith("@deleted.wazipos.co.ke")


def active_change_errors(target, admin, active):
    """Why `admin` may not block (active False) or unblock this account; [] when they may."""
    if not is_platform_admin(admin):
        return ["Only WaziPOS admins can block or unblock an account"]
    if target.pk == admin.pk:
        return ["You can't block your own account"]
    if target.is_superuser:
        return ["A super admin's account can't be blocked from here"]
    if target.is_staff and not admin.is_superuser:
        return ["Only a super admin can block or unblock WaziPOS staff"]
    if active and _deleted(target):
        return ["This account was deleted by its owner and can't be switched back on"]
    return []


def set_user_active(target, admin, active):
    """
    AdminSetUserActive: block (is_active False) or unblock an account. A blocked person can't sign in,
    every device they are signed in on is signed out, and they are told by email. Returns errors.
    """
    errors = active_change_errors(target, admin, active)
    if errors or bool(target.is_active) == active:
        return errors
    with transaction.atomic():
        models.Users.objects.filter(pk=target.pk).update(is_active=active)
        target.is_active = active
        after_active_change(target, admin)
    return []


def after_active_change(target, admin):
    from authentication.utils import sessions
    from core.notify import notify_users
    from utils.logging import create_log

    active = bool(target.is_active)
    if not active:
        sessions.end(models.UserSessions.objects.filter(user=target, ended_at__isnull=True), models.UserSessions.EndReason.ADMIN)
    create_log("info", f"Account {target.pk} {'unblocked' if active else 'blocked'} by {admin.pk}")
    if active:
        notify_users([target], "Your account is active again", ["WaziPOS unblocked your account. You can sign in again."])
    else:
        notify_users([target], "Your account is blocked", [
            "WaziPOS blocked your account. You can't sign in, and your devices have been signed out.",
            "If you think this is a mistake, contact WaziPOS: info@wazipos.co.ke or +254 700 829 309.",
        ])


def blocked_message(identifier, password):
    """For the sign-in screen: why a right password was refused. None otherwise, so nobody else learns of it."""
    identifier = str(identifier or "").strip()
    if not identifier or not password:
        return None
    qs = models.Users.objects.filter(email=identifier.lower()) if "@" in identifier else models.Users.objects.filter(phone=identifier)
    user = qs.filter(is_active=False).first()
    return BLOCKED_MESSAGE if user is not None and user.check_password(password) else None


def user_identity_response(save, target, request):
    """
    {Agent,Admin}GetUserIdentity / SaveUserIdentity: someone's ID or passport number and photos, given for
    them by their agent or a WaziPOS admin. The caller has checked that they may act for `target`.
    confirm_number: WaziPOS staff looked at the photo themselves (ignored for agents).
    """
    from authentication.utils import id_documents
    from authentication.utils.iprs import IdentityError
    from core.responses import custom_errors_response, custom_success_message

    if save:
        data = request.data
        try:
            id_documents.save_documents(
                target, id_type=data.get("identifier_type"), number=data.get("id_number"), files=request.FILES, by=request.user,
                by_eye=str(data.get("confirm_number", "")).lower() in ("true", "1", "yes"))
        except IdentityError as e:
            return custom_errors_response(1, e.message, e.errors)
        target.refresh_from_db()
    return custom_success_message(0, "ID saved" if save else "ID", id_documents.identity_json(target, request), "identity")


def request_email_verification(user):
    """Email a one-time verification link. Returns (errors, sent)."""
    if not has_real_email(user):
        return ["This user has no email address"], False
    token = secrets.token_urlsafe(32)
    user.email_token_hash = make_password(token)
    user.email_token_expires_at = timezone.now() + EMAIL_TOKEN_TTL
    user.save(update_fields=["email_token_hash", "email_token_expires_at"])
    # Opened on the API (always reachable), not the web app: verifyEmailLinkView.
    link = f"{API_URL}/api/v1/authentication/users/verify-email?u={user.id}&t={token}"
    from saccos.whitelabel import site_brand

    brand = site_brand()  # asked for on a white-label SACCO's site: its name, and a way back to it
    app = brand.name if brand else "WaziPOS"
    if brand:
        from urllib.parse import quote

        link += f"&s={quote(brand.code)}"
    name = user.first_name.title() if user.first_name else "there"
    body = (
        f"Hello {name},\n\n"
        f"Please confirm that {user.email} is your email address for {app}:\n\n{link}\n\n"
        f"The link works for {EMAIL_TOKEN_TTL.days} days. If you did not expect this, ignore this email."
    )
    from core.email_layout import branded_html, button, paragraph

    html = branded_html(
        "Confirm your email",
        paragraph(f"Hello {name},")
        + paragraph(f"Please confirm that {user.email} is your email address for {app}.")
        + button("Confirm my email", link)
        + paragraph(f"The link works for {EMAIL_TOKEN_TTL.days} days. If you did not expect this, ignore this email."),
        brand=brand,
    )
    try:
        errors, sent = send_email(to=user.email, subject=f"Confirm your email for {app}", body=body, html_body=html, brand=brand)
    except Exception as e:  # never fail a save over email
        create_log("error", f"Email verification for {user.id} failed: {e}")
        errors, sent = ["We couldn't send the email just now. Please try again in a few minutes."], False
    # "Link sent" only when the mail server took it: the app and the admin list rely on it.
    user.email_token_sent_at = timezone.now() if sent else None
    user.save(update_fields=["email_token_sent_at"])
    return list(errors or []), bool(sent)


def my_verification(user):
    """Where the signed-in person's own phone and email verification stand."""
    latest = _latest_consent(user)
    return {
        "phone": user.phone,
        "phone_verified": str(user.phone_otp_verified).lower() == "true",
        "phone_code_pending": bool(latest and latest.status == models.ContactConsent.Status.PENDING),
        "phone_sms_error": latest.sms_error if latest and latest.status == "PENDING" else None,
        "email": user.email if has_real_email(user) else None,
        "has_email": has_real_email(user),
        "email_verified": str(user.is_email_verified).lower() == "true",
        "email_link_sent_at": user.email_token_sent_at.isoformat() if user.email_token_sent_at else None,
    }


def confirm_email(user_id, token):
    """Public: the person opened the emailed link. Returns (errors, user)."""
    user = models.Users.objects.filter(id=user_id).first() if user_id else None
    if not user or not token:
        return ["This link is not valid"], None
    if user.email_verified_at and not user.email_token_hash:
        return [], user  # already confirmed
    if not user.email_token_hash or not check_password(str(token), user.email_token_hash):
        return ["This link is not valid or was replaced by a newer one"], None
    if user.email_token_expires_at and user.email_token_expires_at < timezone.now():
        return ["This link has expired; ask for a new one"], None
    user.is_email_verified = "true"
    user.email_verified_at = timezone.now()
    user.email_token_hash = None
    user.email_token_expires_at = None
    user.save(update_fields=["is_email_verified", "email_verified_at", "email_token_hash", "email_token_expires_at"])
    # People added by express onboarding get their final password now (SMS + email).
    try:
        from employees.express import on_email_confirmed

        user.staff_password_sent = on_email_confirmed(user)
    except Exception as e:  # never fail the confirmation over it
        create_log("error", f"Express onboarding completion for {user.id} failed: {e}")
    return [], user


def confirm_consent_by_phone(phone, code):
    """Public handshake: the person enters the code they received."""
    number = normalize_phone(phone or "")
    if not number:
        return ["Enter the phone number the code was sent to"], None
    variants = {number, "0" + number[3:], "+" + number}
    user = (
        models.Users.objects.filter(phone__in=variants, contact_consents__status=models.ContactConsent.Status.PENDING)
        .distinct()
        .first()
    )
    if not user:
        return ["There is no consent request waiting for this number"], None
    return confirm_contact_consent(user, code, via="USER")


# ---------------------------------------------------------------- list / out

def user_holdings(users):
    """
    What each user holds, for the admin Users list, in three queries for the whole list:
    the businesses they own or run (not the platform's own "Default" business), their
    business collection accounts (JamboPay BUSINESS rows they hold) and their own wallet.
    Returns {user_id: {"entities": [titles], "business_accounts": n, "business_accounts_open": n,
    "wallet_status": str|None}}.
    """
    from django.db.models import Q
    from payments.models import JambopayAccounts

    ids = [u.pk for u in users if getattr(u, "pk", None)]
    out = {str(i): {"entities": [], "business_accounts": 0, "business_accounts_open": 0, "wallet_status": None} for i in ids}
    if not ids:
        return out
    rows = (models.Entities.objects.filter(Q(owner_id__in=ids) | Q(administrator_id__in=ids))
            .exclude(entity_type__iexact="Default").values("id", "title", "owner_id", "administrator_id"))
    for e in rows:
        for uid in {e["owner_id"], e["administrator_id"]}:
            if uid is not None and str(uid) in out:
                titles = out[str(uid)]["entities"]
                if e["title"] not in titles:
                    titles.append(e["title"] or "")
    for a in JambopayAccounts.objects.filter(holder_id__in=ids, kind__in=("BUSINESS", "PERSONAL")).values("holder_id", "kind", "status"):
        h = out.get(str(a["holder_id"]))
        if h is None:
            continue
        if a["kind"] == "BUSINESS":
            if a["status"] == "DISCONNECTED":
                continue
            h["business_accounts"] += 1
            if a["status"] in JambopayAccounts.USABLE:
                h["business_accounts_open"] += 1
        else:
            # One wallet per person; an open one wins over an old failed attempt.
            if h["wallet_status"] not in JambopayAccounts.USABLE:
                h["wallet_status"] = a["status"]
    return out


def admin_users_out(users, request=None):
    """admin_user_out for a whole list, with the holdings fetched once."""
    users = list(users)
    held = user_holdings(users)
    return [admin_user_out(u, request, held.get(str(u.pk))) for u in users]


def admin_user_out(user, request=None, holdings=None):
    doc = user.documents.order_by("-created").first() if user.pk else None
    if not doc:
        doc = models.UserDocuments.objects.filter(owner=user).order_by("-created").first()
    document_url = None
    if doc and doc.document:
        try:
            document_url = request.build_absolute_uri(doc.document.url) if request else doc.document.url
        except Exception:
            document_url = None
    latest = _latest_consent(user)
    return {
        "id": str(user.id),
        "first_name": user.first_name,
        "middle_name": user.middle_name,
        "last_name": user.last_name,
        "name": " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x).title(),
        "email": user.email,
        "phone": user.phone,
        "gender": user.gender,
        "date_of_birth": user.date_of_birth.isoformat() if user.date_of_birth else None,
        "identifier_type": user.identifier_type if user.identifier_type in ("NationalId", "Passport") else None,
        "identifier_number": user.identifier_number,
        "document_url": document_url,
        "document_type": doc.document_type if doc else None,
        "entity": str(user.entity_id) if user.entity_id else None,
        "entity_title": user.entity.title if user.entity_id else None,
        "roles": [r.title for r in user.roles.all()],
        "is_active": bool(user.is_active),
        "is_staff": bool(user.is_staff),
        "registration_method": user.registration_method,
        "consent_status": consent_status(user),
        "consent_confirmed_at": latest.confirmed_at.isoformat() if latest and latest.confirmed_at else None,
        "consent_sms_error": latest.sms_error if latest and latest.status == "PENDING" else None,
        "phone_verified": str(user.phone_otp_verified).lower() == "true",
        "phone_verified_at": user.phone_verified_at.isoformat() if user.phone_verified_at else None,
        "has_email": has_real_email(user),
        "email_verified": str(user.is_email_verified).lower() == "true",
        "email_verified_at": user.email_verified_at.isoformat() if user.email_verified_at else None,
        "email_link_sent_at": user.email_token_sent_at.isoformat() if user.email_token_sent_at else None,
        "has_payout_account": _has_payout_account(user),
        "locked_until": _locked_until(user),
        **_holdings_fields(holdings if holdings is not None else user_holdings([user]).get(str(user.pk))),
        "created": user.created_at.isoformat() if user.created_at else None,
    }


def _locked_until(user):
    """When a password-reset lock ends (ISO), or None (utils/password_reset.py)."""
    from authentication.utils.password_reset import locked_until

    until = locked_until(user) if user.pk else None
    return until.isoformat() if until else None


def _holdings_fields(h):
    h = h or {}
    wallet = h.get("wallet_status")
    return {
        "entities_held": h.get("entities") or [],
        "business_accounts": int(h.get("business_accounts") or 0),
        "business_accounts_open": int(h.get("business_accounts_open") or 0),
        "wallet_status": wallet,
        "has_wallet": wallet in ("ACTIVE", "REOPEN"),
    }


def _has_payout_account(user):
    from payments.models import UserPayoutAccounts

    return UserPayoutAccounts.objects.filter(user=user, is_active="true").exists() if user.pk else False


def admin_list_users(data):
    qs = models.Users.objects.select_related("entity").prefetch_related("roles").order_by("-created_at")
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(
            Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(email__icontains=q)
            | Q(phone__icontains=q) | Q(identifier_number__icontains=q) | Q(entity__title__icontains=q)
        )
    if data.get("entity"):
        qs = qs.filter(entity_id=data["entity"])
    limit = min(int(data.get("limit") or 500), 2000)
    return qs[:limit]


# ---------------------------------------------------------------- save

def _clean(data, key):
    v = data.get(key)
    return str(v).strip() if v not in (None, "") else ""


def admin_save_user(data, files, admin, user=None, creating_agent=None, entity_locked=False):
    """
    Create (user=None) or update a user. Returns (errors, user, consent_note).

    Agents (authentication/agents.py) pass creating_agent (recorded on new users)
    and entity_locked=True: a user an agent creates always starts on the default
    WAZIPOS entity, and an agent can never move a user to another entity. The
    user moves only when the agent creates a business for them (they become its
    owner, authentication/utils/agents.py create_entity). Adding staff to a
    business is for that business's super admin (employees, CreateEmployee).
    """
    errors = []
    first = _clean(data, "first_name")
    last = _clean(data, "last_name")
    if not first:
        errors.append("Enter the first name")
    if not last:
        errors.append("Enter the last name")

    raw_phone = _clean(data, "phone")
    phone = normalize_phone(raw_phone) if raw_phone else None
    if raw_phone and not phone:
        errors.append("Enter a valid Kenyan phone number")
    if not user and not phone:
        errors.append("Enter the phone number (the consent code is sent to it)")

    email = _clean(data, "email").lower()
    if email:
        clash = models.Users.objects.filter(email__iexact=email)
        if user:
            clash = clash.exclude(id=user.id)
        if clash.exists():
            errors.append("Another user already has this email")
    if phone:
        clash = models.Users.objects.filter(phone__in={phone, "0" + phone[3:], "+" + phone})
        if user:
            clash = clash.exclude(id=user.id)
        if clash.exists():
            errors.append("Another user already has this phone number")

    id_type = _clean(data, "identifier_type")
    from authentication.utils.iprs import NATIONAL_ID_ONLY, accepted_id_types

    if id_type and id_type not in accepted_id_types():
        errors.append(NATIONAL_ID_ONLY if id_type == "Passport" else "Identity document must be a National ID")
    id_number = _clean(data, "identifier_number")
    if id_number and not id_type:
        errors.append("Pick the identity document type")
    document = files.get("document") if files else None
    if document and not id_type:
        errors.append("Pick the identity document type for the uploaded file")

    entity = None
    if entity_locked and _clean(data, "entity"):
        current = str(user.entity_id) if user and user.entity_id else ""
        if _clean(data, "entity") != current:
            errors.append(
                "Agents can't attach users to a business. New users join WAZIPOS; creating a business "
                "for a user makes them its owner, and staff are added by the business's super admin."
            )
    elif _clean(data, "entity"):
        entity = models.Entities.objects.filter(id=data["entity"]).first()
        if not entity:
            errors.append("Entity for provided ID does not exist")
    gender = _clean(data, "gender")
    if gender and gender not in ("Female", "Male", "Other"):
        errors.append("Pick a valid gender")
    dob = _clean(data, "date_of_birth") or None
    if user is not None and not entity_locked and "is_active" in data:
        active = str(data.get("is_active")).lower() in ("true", "1", "yes")
        if active != bool(user.is_active):
            errors += active_change_errors(user, admin, active)

    if errors:
        return errors, None, None

    creating = user is None
    phone_changed = False
    email_changed = False
    with transaction.atomic():
        if creating:
            client_role = models.Roles.objects.filter(value="Client").first()
            if not client_role:
                raise exceptions.APIException("System roles are not set up")
            # Email is the login id; people registered at a counter may not have one.
            login_email = email or f"{phone}@users.wazipos.co.ke"
            user = models.Users(
                email=login_email, registration_method="Agent" if creating_agent else "Admin",
                owner=admin, creating_agent=creating_agent,
            )
            user.set_unusable_password()
        else:
            if email and email != (user.email or "").lower():
                user.email = email
                email_changed = True
        user.first_name = first
        user.middle_name = _clean(data, "middle_name") or None
        user.last_name = last
        if phone and phone != normalize_phone(user.phone or ""):
            phone_changed = True
            user.phone = phone
            # A new number is not proven yet.
            user.phone_otp_verified = "false"
            user.phone_verified_at = None
        if email_changed:
            user.is_email_verified = "false"
            user.email_verified_at = None
        user.gender = gender or None
        user.date_of_birth = dob
        user.identifier_type = id_type or "false"
        user.identifier_number = id_number or None
        if entity_locked:
            # Agents: new users start on WAZIPOS; existing users keep their entity.
            target_entity = (user.entity if not creating and user.entity_id else None) or default_entity()
        else:
            target_entity = entity or (user.entity if not creating and user.entity_id else None) or default_entity()
        user.entity = target_entity
        if not user.country_id and target_entity.country_id:
            user.country_id = target_entity.country_id
        active_changed = False
        if "is_active" in data and (creating or not entity_locked):  # agents can't block or unblock anyone
            active = str(data.get("is_active")).lower() in ("true", "1", "yes")
            active_changed = not creating and active != bool(user.is_active)
            user.is_active = active
        if creating:
            user.accepted_terms = "false"
        user.save()
        if active_changed:
            after_active_change(user, admin)
        if creating:
            user.roles.add(client_role)

        if document:
            doc = models.UserDocuments.objects.create(
                owner=user, document=document, document_type=id_type, document_number=id_number or None
            )
            user.documents.add(doc)

    note = None
    if creating or phone_changed:
        sms_errors, _ = request_contact_consent(user, requested_by=admin)
        note = sms_errors[0] if sms_errors else "Consent code sent by SMS"
    # Email ownership is confirmed later, from the emailed link.
    if (creating and has_real_email(user)) or email_changed:
        request_email_verification(user)
    return [], user, note
