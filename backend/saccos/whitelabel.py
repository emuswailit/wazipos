# saccos/whitelabel.py
#
# White-label SACCOs (NIF SACCO, 2026-12-30). A SACCO's own website or app (nifsacco.co.ke) looks
# like the SACCO's, while accounts, membership, loans and payments all run on the WaziPOS API.
#
# A SACCO is white-labelled when it has an active SaccoBrands row (turned on by WaziPOS staff:
# manage.py whitelabel_sacco). Then:
#   1. GET /api/v1/saccos/brand gives its site the name, colours, logo and contacts (no sign-in);
#   2. its sites (SaccoProfiles.signup_sites) may call the API paths in SITE_PATHS from the browser;
#   3. requests from its site are pinned to it: `sacco` may be left out, another SACCO is refused,
#      and lists show only it;
#   4. SMS and emails about it, and the account messages its site triggers (phone code, email link,
#      password reset), carry its name and colours;
#   5. M-Pesa / Airtel pay-ins go straight into its OWN collection wallet, also in collect-all mode
#      (payments/utils/entity_wallets.route_for), for exactly the bill (saccos/bills.py).
#      The treasurer asks for payouts to the bank, the chairperson and the secretary both authorise
#      them, and the treasurer releases them with the OTP (saccos/payouts.py).
#
# Point 5 is for every SACCO, in the WaziPOS app too, once its wallet is open: ask own_wallet() and
# pays_by_phone() for that, and is_whitelabel() / brand_of() only about a SACCO's own site and look.
#
# Which SACCO a request is for (site_sacco), in order: the browser's Origin / Referer; the
# X-Sacco header (entity code or id: mobile apps, the SACCO's own server, development); localhost
# when a SACCO lists it. This only ever NARROWS what a request sees. It is never proof of
# membership or office: those are checked as before, per user.

import re
import uuid
from dataclasses import dataclass

from django.db.models import Q

SACCO_TYPE = "Sacco"
SITE_HEADER = "X-Sacco"
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

# What a SACCO's website may call from the browser. Everything else stays closed to it.
SITE_PATHS = {
    "/api/v1/authentication/register", "/api/v1/authentication/login", "/api/v1/authentication/token/refresh",
    "/api/v1/authentication/password-reset", "/api/v1/authentication/users", "/api/v1/authentication/users/consent",
    "/api/v1/payments/accounts",
    "/api/v1/saccos/brand", "/api/v1/saccos/community", "/api/v1/saccos/membership", "/api/v1/saccos/membership/documents",
    "/api/v1/saccos/membership/identity",
}
SITE_PREFIXES = ("/api/v1/saccos/membership/documents/", "/api/v1/saccos/membership/applications/")


@dataclass(frozen=True)
class Brand:
    """How a white-label SACCO presents itself (plain values: safe to pass to background threads)."""

    code: str
    title: str  # the SACCO's full registered name
    name: str  # what its site and emails call it: "NIF SACCO"
    primary: str
    secondary: str
    site_url: str = ""
    support_email: str = ""
    support_phone: str = ""

    @property
    def where(self):
        """Where members go to act, for SMS and emails."""
        host = re.sub(r"^https?://(www\.)?", "", self.site_url).rstrip("/")
        return host or f"the {self.name} app"

    def subject(self, text):
        """The text without a leading "<SACCO title>: " (the brand name already says it)."""
        text = str(text or "")
        lead = f"{self.title}: "
        return text[len(lead):] if text.startswith(lead) else text


def _row(sacco):
    from saccos.models import SaccoBrands

    if sacco is None or getattr(sacco, "entity_type", None) != SACCO_TYPE:
        return None
    return SaccoBrands.objects.filter(sacco=sacco, is_active=True).first()


def brand_of(sacco):
    """The SACCO's Brand when it is white-labelled, else None. Never raises: a message or notice
    must not fail over its styling."""
    try:
        row = _row(sacco)
        return _brand(row, sacco) if row else None
    except Exception:  # noqa: BLE001
        return None


def is_whitelabel(entity):
    return _row(entity) is not None


def is_sacco(entity):
    return getattr(entity, "entity_type", None) == SACCO_TYPE


def own_wallet(entity):
    """The officials' payout rules and fund balances (saccos/payouts.py) apply: the SACCO has its collection
    wallet open, or has its own site. Every SACCO's phone payments go into its own wallet, never into
    WaziPOS's account (Omaria, 2026-12-30); without a wallet it takes none (entity_wallets.route_for)."""
    from payments.utils.entity_wallets import collection_wallet

    return is_sacco(entity) and (is_whitelabel(entity) or collection_wallet(entity) is not None)


def pays_by_phone(sacco):
    """Members pay by a phone prompt, only. Otherwise (no wallet yet) they pay from
    their WaziPOS wallet to the SACCO's payout account. A SACCO with its own site is always paid by phone."""
    return own_wallet(sacco)


def _brand(row, sacco):
    return Brand(
        code=str(sacco.entity_code or sacco.pk), title=sacco.title, name=row.app_name, primary=row.primary_color,
        secondary=row.secondary_color, site_url=row.site_url or "", support_email=row.support_email or "",
        support_phone=row.support_phone or "",
    )


# ---------------------------------------------------------------- which SACCO's site is calling

def _active():
    from saccos.models import SaccoProfiles

    return SaccoProfiles.objects.select_related("sacco").filter(
        sacco__sacco_brand__is_active=True, sacco__entity_type=SACCO_TYPE, sacco__is_active=True,
    )


def by_code(value):
    """The white-label SACCO with this entity code or id, or None."""
    value = str(value or "").strip()
    if not value:
        return None
    q = Q(sacco__entity_code__iexact=value)
    try:
        q |= Q(sacco_id=uuid.UUID(value))
    except ValueError:
        pass
    profile = _active().filter(q).first()
    return profile.sacco if profile else None


def _by_host(host):
    from saccos.signup import _sites

    if not host:
        return None
    for profile in _active().exclude(signup_sites=""):
        if host in _sites(profile):
            return profile.sacco
    return None


def _find(request):
    from saccos.signup import _site_host

    host = _site_host(request.headers.get("Origin")) or _site_host(request.headers.get("Referer"))
    if host and host != "localhost":
        sacco = _by_host(host)
        if sacco:
            return sacco
    return by_code(request.headers.get(SITE_HEADER)) or (_by_host(host) if host == "localhost" else None)


def site_sacco(request):
    """The white-label SACCO whose site or app sent this request, or None (WaziPOS itself)."""
    if request is None:
        return None
    raw = getattr(request, "_request", request)  # DRF wraps Django's request: remember it on one
    if not hasattr(raw, "_site_sacco"):
        raw._site_sacco = _find(raw)
    return raw._site_sacco


def site_brand():
    """The Brand of the site behind the current request, or None. For account messages."""
    try:
        from core.current_request import get_current_request

        return brand_of(site_sacco(get_current_request()))
    except Exception:  # noqa: BLE001
        return None


# ---------------------------------------------------------------- pinning requests to the site's SACCO

def pin(request, data):
    """`data` as a dict for this request's site: `sacco` filled in, another SACCO refused."""
    from saccos.community import SaccoError

    out = data.dict() if hasattr(data, "dict") else dict(data or {})
    sacco = site_sacco(request)
    if sacco is None:
        return out
    asked = str(out.get("sacco") or "").strip().lower()
    if asked and asked not in (str(sacco.pk).lower(), str(sacco.entity_code or "").lower()):
        raise SaccoError("Sacco not found")
    out["sacco"] = str(sacco.pk)
    return out


# Actions whose answer is a list across SACCOs, and where each row says which one it is.
_LISTS = {
    "MySaccos": lambda r: r["id"], "FindSaccos": lambda r: r["id"], "MySaccoConsoles": lambda r: r["id"],
    "MyJoinRequests": lambda r: r["sacco"]["id"], "MemberHome": lambda r: r["id"],
}


def only_site(request, action, result):
    """Lists across SACCOs show only the site's own."""
    sacco = site_sacco(request)
    if sacco is None or action not in _LISTS:
        return result
    return [r for r in result if _LISTS[action](r) == str(sacco.pk)]


# ---------------------------------------------------------------- what the site shows

def public_json(sacco):
    """Everything a site needs before sign-in. Public: no accounts, officials or members."""
    row = _row(sacco)
    profile = sacco.sacco_profile
    return {
        "sacco": str(sacco.pk), "code": sacco.entity_code, "title": sacco.title,
        "app_name": row.app_name, "tagline": row.tagline, "about": profile.about,
        "registration_number": profile.registration_number,
        "logo_url": row.logo_url, "colors": {"primary": row.primary_color, "secondary": row.secondary_color},
        "site_url": row.site_url, "support_email": row.support_email, "support_phone": row.support_phone,
        "terms_url": row.terms_url, "privacy_url": row.privacy_url,
        "sacco_type": profile.sacco_type, "registration_fee": str(profile.registration_fee),
        "accepts_join_requests": profile.accepts_join_requests,
    }


def session(user, data):
    """SaccoSession {sacco}: who the signed-in person is at this SACCO, for the site's first screen."""
    from payments.utils.entity_wallets import collection_wallet
    from saccos.community import _sacco, membership
    from saccos.models import SaccoMembershipApplications
    from saccos.roles import permissions_of, role_of

    sacco = _sacco(data.get("sacco"))
    member = membership(user, sacco)
    app = SaccoMembershipApplications.objects.filter(sacco=sacco, user=user).order_by("-created").first()
    return {
        "sacco": str(sacco.pk), "is_member": member is not None,
        "membership_number": member.membershipNumber if member else None,
        "application_status": app.status if app else None,
        "role": role_of(user, sacco), "permissions": sorted(permissions_of(user, sacco)),
        # Phone prompts work only once the SACCO's own wallet is open (route_for).
        "mobile_payments": collection_wallet(sacco) is not None,
    }


# ---------------------------------------------------------------- changing the look

STYLE_FIELDS = {"tagline": 120, "logo_url": 500, "primary_color": 7, "secondary_color": 7,
                "support_email": 254, "support_phone": 20, "terms_url": 500, "privacy_url": 500}
# Only WaziPOS staff (manage.py whitelabel_sacco): the name messages are sent under and the site they point to.
STAFF_FIELDS = {"app_name": 40, "site_url": 200}


def apply_fields(row, data, allowed):
    """Set the given brand fields after checking them. Raises SaccoError. The caller saves."""
    from django.core.exceptions import ValidationError
    from django.core.validators import validate_email

    from saccos.community import SaccoError

    errors = []
    for field, size in allowed.items():
        if field not in data:
            continue
        value = str(data.get(field) or "").strip()
        label = field.replace("_", " ")
        if len(value) > size:
            errors.append(f"The {label} is too long (at most {size} characters)")
        elif field.endswith("_color") and not HEX.match(value):
            errors.append(f"The {label} must look like #1F5A2E")
        elif field.endswith("_url") and value and not re.match(r"^https://[^\s<>\"']+$", value):
            errors.append(f"The {label} must be a link starting with https://")
        elif field == "app_name" and not value:
            errors.append("The app name is required")
        elif field == "support_email" and value:
            try:
                validate_email(value)
            except ValidationError:
                errors.append("The support email is not valid")
        setattr(row, field, value)
    if errors:
        raise SaccoError("Check the details", errors)
    return row


def save_brand(user, data):
    """SaveSaccoBrand {sacco, tagline?, logo_url?, primary_color?, secondary_color?, support_email?,
    support_phone?, terms_url?, privacy_url?}: officials with settings.manage change their site's look."""
    from saccos.community import SaccoError, _admin_ctx

    sacco = _admin_ctx(user, data)
    row = _row(sacco)
    if row is None:
        raise SaccoError(f"{sacco.title} has no site of its own yet. Ask WaziPOS to turn it on.")
    apply_fields(row, data, STYLE_FIELDS).save()
    return public_json(sacco)


# ---------------------------------------------------------------- CORS (connected in saccos/apps.py)

def allow_site_cors(sender=None, request=None, **kwargs):
    """The API paths a white-label site needs, for its own addresses only: HTTPS, or localhost
    where the SACCO lists it (its site under development)."""
    try:
        from saccos.signup import _site_host

        if request is None:
            return False
        path = request.path.rstrip("/")
        if path not in SITE_PATHS and not path.startswith(SITE_PREFIXES):
            return False
        origin = str(request.headers.get("Origin") or "")
        host = _site_host(origin)
        if not origin.lower().startswith("https://") and host != "localhost":
            return False
        return _by_host(host) is not None
    except Exception:  # noqa: BLE001 - never break a request over CORS
        return False
