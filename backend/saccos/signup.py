# saccos/signup.py — people who sign up on a SACCO's own website become its members.
#
# Any SACCO can opt in (SaccoProfiles.auto_join_on_signup). The sign-up (authentication
# SelfRegisterView, POST register) is matched to a SACCO by, in order:
#   1. the "sacco" field the website sends: the SACCO's entity code or id;
#   2. the website's address: the Origin (else Referer) host, against SaccoProfiles.signup_sites.
# Only SACCOs that opted in are matched, so nobody can join another SACCO this way.
# Joining never blocks the sign-up: any failure is logged and the account stays.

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
    host = _site_host(request.headers.get("Origin")) or _site_host(request.headers.get("Referer"))
    if host:
        for profile in _opted_in().exclude(signup_sites=""):
            if host in _sites(profile):
                return profile.sacco
    return None


def join_on_signup(request, data, user):
    """Make the new account a member of the SACCO whose website it came from. Returns the
    SACCO's {id, title} for the reply, or None."""
    try:
        sacco = sacco_for_signup(request, data)
        if sacco is None:
            return None
        from saccos.community import _make_member

        _make_member(sacco, user, by=sacco.owner or user)
        return {"id": str(sacco.id), "title": sacco.title}
    except Exception as e:  # noqa: BLE001 — never break the sign-up
        try:
            from utils.logging import create_log

            create_log("error", f"Sign-up of {user.pk} not joined to its sacco: {e!r}")
        except Exception:  # noqa: BLE001
            pass
        return None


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
