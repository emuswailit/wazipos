# saccos/signup.py — people who sign up on a SACCO's own website become its members.
#
# Any SACCO can opt in (SaccoProfiles.auto_join_on_signup). The sign-up (authentication
# SelfRegisterView, POST register) is matched to a SACCO by, in order:
#   1. the "sacco" field the website or app sends: the SACCO's entity code or id, or a word of
#      its name that matches exactly one opted-in SACCO (e.g. "Iteso"). A "sacco" field that
#      matches no opted-in SACCO refuses the sign-up (signup_named_unknown): an app that says it
#      signs people up to a SACCO never makes an account without the IPRS check;
#   2. the website's address: the Origin (else Referer) host, against SaccoProfiles.signup_sites.
# Only SACCOs that opted in are matched, so nobody can join another SACCO this way.
#
# A SACCO sign-up must prove who the person is (user, 2026-12-22; IPRS off for now, 2026-12-23:
# community.SACCO_IPRS_REQUIRED, officials check the ID photos instead):
#   * a national ID number and photos of BOTH sides of the ID (files id_front, id_back),
#     checked before the account is made (signup_errors);
#   * the ID is checked against IPRS when the account is made (verify_signup): if IPRS can't
#     identify them, the account is not created at all;
#   * once they confirm their phone with the SMS code (join_after_phone_confirmed, called by
#     ConfirmMyPhone) their membership application is opened: next they pay the registration
#     fee, fill in the form, and the officials approve it (saccos/membership.py). They are
#     not made members straight away (user, 2026-12-22: the fee comes after IPRS and the phone
#     code). A SaccoSignups row remembers which SACCO they came from.

from urllib.parse import urlparse

from django.db.models import Q

SACCO_TYPE = "Sacco"


def _host(value):
    value = str(value or "").strip().lower()
    if not value:
        return ""
    host = urlparse(value if "//" in value else f"//{value}").hostname or ""
    return host[4:] if host.startswith("www.") else host


LOCAL_HOSTS = {"localhost", "127.0.0.1"}
DESKTOP_APP_PORT = 47821  # the WaziPOS desktop app serves the web app on localhost:47821 — never a SACCO site


def _site_host(value):
    """The host of a request's Origin / Referer, as a SACCO site: "" for the desktop app."""
    value = str(value or "").strip()
    try:
        port = urlparse(value if "//" in value else f"//{value}").port
    except ValueError:
        port = None
    host = _host(value)
    if host in LOCAL_HOSTS:
        return "" if port == DESKTOP_APP_PORT else "localhost"
    return host


def _sites(profile):
    sites = {_host(s) for s in str(profile.signup_sites or "").split(",") if _host(s)}
    return {"localhost" if h in LOCAL_HOSTS else h for h in sites}


def _opted_in():
    from saccos.models import SaccoProfiles

    return SaccoProfiles.objects.select_related("sacco").filter(
        auto_join_on_signup=True, sacco__entity_type=SACCO_TYPE, sacco__is_active=True,
    )


def sacco_for_signup(request, data):
    """The opted-in SACCO this sign-up came from, or None."""
    wanted = str((data or {}).get("sacco") or "").strip()
    if wanted:
        q = Q(sacco__entity_code__iexact=wanted)
        try:
            import uuid

            q |= Q(sacco_id=uuid.UUID(wanted))
        except ValueError:
            pass
        profile = _opted_in().filter(q).first()
        if profile:
            return profile.sacco
        if len(wanted) >= 3:
            import re

            word = re.compile(rf"\b{re.escape(wanted)}\b", re.I)
            named = [p for p in _opted_in() if word.search(p.sacco.title or "")]
            if len(named) == 1:
                return named[0].sacco
    host = _site_host(request.headers.get("Origin")) or _site_host(request.headers.get("Referer"))
    if host:
        for profile in _opted_in().exclude(signup_sites=""):
            if host in _sites(profile):
                return profile.sacco
    return None


def signup_named_unknown(data):
    """The sign-up names a SACCO ("sacco" field) that is not an opted-in SACCO."""
    return bool(str((data or {}).get("sacco") or "").strip())


def signup_errors(data, files):
    """What a SACCO sign-up is missing before any account is made: a national ID number and
    photos of both sides of the ID. [] when complete."""
    from authentication.utils.iprs import IdentityError, _check_photo

    errors = []
    id_type = str(data.get("identifier_type") or "NationalId").strip()
    id_number = str(data.get("identifier_number") or "").strip().replace(" ", "")
    if id_type != "NationalId":
        errors.append("Register with your national ID")
    if not (id_number.isdigit() and 6 <= len(id_number) <= 10):
        errors.append("Enter your national ID number (digits only)")
    for key, label in (("id_front", "photo of the front of your ID"), ("id_back", "photo of the back of your ID")):
        f = (files or {}).get(key)
        if f is None:
            errors.append(f"Add a {label}")
            continue
        try:
            _check_photo(f, label)
        except IdentityError as e:
            errors.append(e.message)
    return errors


class SignupRefused(Exception):
    """The ID could not be confirmed: the new account is rolled back."""

    def __init__(self, errors):
        super().__init__(errors[0] if errors else "Identity not confirmed")
        self.errors = errors


def verify_signup(sacco, user, data, files):
    """
    Inside the sign-up's transaction: check the national ID against IPRS (official names taken
    from IPRS), keep both photos, and remember the SACCO until the phone is confirmed.
    Raises SignupRefused, which must roll the account back.
    """
    from authentication.models import UserDocuments
    from authentication.utils.iprs import IdentityError, verify_identity
    from saccos.models import SaccoSignups

    from saccos.community import SACCO_IPRS_REQUIRED

    id_number = str(data.get("identifier_number") or "").strip().replace(" ", "")
    if SACCO_IPRS_REQUIRED:
        try:
            verify_identity(user, id_number)
        except IdentityError as e:
            raise SignupRefused(e.errors or [e.message])
        user.refresh_from_db()
    else:
        # No IPRS for now (user, 2026-12-23): the ID number as given; an official checks the
        # photos before approving the application (membership.check_applicant_id).
        user.identifier_type, user.identifier_number = "NationalId", id_number
        user.save(update_fields=["identifier_type", "identifier_number"])
    for side, key in (("FRONT", "id_front"), ("BACK", "id_back")):
        doc = UserDocuments.objects.create(owner=user, document=files[key], document_type="NationalId", document_number=user.identifier_number, side=side)
        try:
            user.documents.add(doc)
        except Exception:  # noqa: BLE001 - older schemas without the m2m
            pass
    SaccoSignups.objects.get_or_create(sacco=sacco, user=user)
    return {"id": str(sacco.id), "title": sacco.title, "joined": False, "next": "Confirm your phone with the code we sent to join."}


def join_after_phone_confirmed(user):
    """ConfirmMyPhone: for each SACCO this person signed up to, open their membership application
    now that their phone is confirmed (and their ID is IPRS-verified); they become members once
    they pay the fee, finish the form and the officials approve. Returns the SACCOs. Never raises."""
    joined = []
    try:
        from django.utils import timezone

        from authentication.utils.iprs import is_verified
        from saccos.membership import _draft
        from saccos.models import SaccoSignups

        if not getattr(user, "phone_verified_at", None) or not is_verified(user):
            return joined
        for row in SaccoSignups.objects.filter(user=user, joined_at__isnull=True).select_related("sacco"):
            sacco = row.sacco
            _draft(user, sacco)  # the application, ready for the fee
            row.joined_at = timezone.now()
            row.save(update_fields=["joined_at"])
            joined.append({"id": str(sacco.id), "title": sacco.title})
    except Exception as e:  # noqa: BLE001 — never break phone confirmation
        try:
            from utils.logging import create_log

            create_log("error", f"Sacco sign-up of {user.pk} not joined after phone confirmation: {e!r}")
        except Exception:  # noqa: BLE001
            pass
    return joined


# ---------------------------------------------------------------- CORS
# A SACCO's website calls WaziPOS sign-up from the browser, so its site must pass CORS.
# Allowed here, for the sign-up endpoint only and over HTTPS (http for localhost), for every opted-in SACCO's
# signup_sites: a new SACCO needs no settings change (connected in saccos/apps.py).

SIGNUP_PATH = "/api/v1/authentication/register"


def allow_sacco_site_cors(sender=None, request=None, **kwargs):
    try:
        if request is None or request.path.rstrip("/") != SIGNUP_PATH:
            return False
        origin = str(request.headers.get("Origin") or "")
        host = _site_host(origin)
        # HTTPS only, except a SACCO site under development on localhost (for now).
        if not origin.lower().startswith("https://") and host != "localhost":
            return False
        return bool(host) and any(host in _sites(p) for p in _opted_in().exclude(signup_sites=""))
    except Exception:  # noqa: BLE001 — never break a request over CORS
        return False
