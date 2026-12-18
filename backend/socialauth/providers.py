# socialauth/providers.py — verify what the app sends after a social sign-in, server-side.
#
# Every provider answers with a Person(provider, uid, email, email_verified, first_name, last_name).
# Nothing the app says about the person is trusted: only what the provider signs or returns.
#
#   google     id_token (Google Identity Services on the web, Google Sign-In on phones), checked with
#              Google's keys; audience = GOOGLE_OAUTH_CLIENT_IDS (.env, comma separated)
#   facebook   access_token (web / Android), checked with Graph debug_token against FACEBOOK_APP_ID +
#              FACEBOOK_APP_SECRET, then /me; or authentication_token (iOS Limited Login, an OpenID
#              token) checked with Facebook's keys
#   apple      id_token (Sign in with Apple), audience = APPLE_CLIENT_IDS (service id / bundle id)
#   microsoft  id_token (Microsoft accounts and work / school), audience = MICROSOFT_CLIENT_IDS
# A provider is offered only when its keys are set (configured()).

from dataclasses import dataclass

import jwt
import requests
from decouple import Csv, config

GRAPH = "https://graph.facebook.com/v21.0"


class ProviderError(Exception):
    pass


@dataclass
class Person:
    provider: str
    uid: str
    email: str
    email_verified: bool
    first_name: str = ""
    last_name: str = ""


_JWKS = {}


def _jwks(url):
    if url not in _JWKS:
        _JWKS[url] = jwt.PyJWKClient(url, cache_keys=True)
    return _JWKS[url]


def _ids(key):
    return [x.strip() for x in config(key, default="", cast=Csv()) if x.strip()]


def _oidc(token, jwks_url, audiences, issuers=None, issuer_check=None):
    if not token:
        raise ProviderError("The sign-in token is missing")
    if not audiences:
        raise ProviderError("This sign-in isn't set up on the server")
    try:
        key = _jwks(jwks_url).get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key.key, algorithms=["RS256", "ES256"], audience=audiences,
                            options={"verify_iss": False})
    except jwt.PyJWTError as e:
        raise ProviderError(f"The sign-in could not be verified ({type(e).__name__})")
    iss = str(claims.get("iss") or "")
    if issuers and iss not in issuers:
        raise ProviderError("The sign-in came from an unexpected issuer")
    if issuer_check and not issuer_check(iss, claims):
        raise ProviderError("The sign-in came from an unexpected issuer")
    return claims


def _true(v):
    return v is True or str(v).lower() == "true"


# ---------------------------------------------------------------- providers

def google(data):
    c = _oidc(data.get("id_token"), "https://www.googleapis.com/oauth2/v3/certs", _ids("GOOGLE_OAUTH_CLIENT_IDS"),
              issuers=("accounts.google.com", "https://accounts.google.com"))
    return Person("google", str(c["sub"]), str(c.get("email") or ""), _true(c.get("email_verified")),
                  c.get("given_name") or "", c.get("family_name") or "")


def facebook(data):
    app_id = str(config("FACEBOOK_APP_ID", default="") or "").strip()
    if not app_id:
        raise ProviderError("This sign-in isn't set up on the server")
    auth_token = data.get("authentication_token")
    if auth_token:  # iOS Limited Login
        c = _oidc(auth_token, "https://limited.facebook.com/.well-known/oauth/openid/jwks/", [app_id],
                  issuers=("https://www.facebook.com", "https://limited.facebook.com"))
        names = str(c.get("name") or "").split(" ", 1)
        return Person("facebook", str(c["sub"]), str(c.get("email") or ""), bool(c.get("email")),
                      c.get("given_name") or names[0], c.get("family_name") or (names[1] if len(names) > 1 else ""))
    access = str(data.get("access_token") or "").strip()
    secret = str(config("FACEBOOK_APP_SECRET", default="") or "").strip()
    if not access or not secret:
        raise ProviderError("The sign-in token is missing" if not access else "This sign-in isn't set up on the server")
    try:
        dbg = requests.get(f"{GRAPH}/debug_token", params={"input_token": access, "access_token": f"{app_id}|{secret}"},
                           timeout=15).json().get("data") or {}
        if not dbg.get("is_valid") or str(dbg.get("app_id")) != app_id:
            raise ProviderError("The Facebook sign-in could not be verified")
        me = requests.get(f"{GRAPH}/me", params={"fields": "id,email,first_name,last_name", "access_token": access},
                          timeout=15).json()
    except requests.RequestException:
        raise ProviderError("Facebook could not be reached. Please try again.")
    if str(me.get("id") or "") != str(dbg.get("user_id") or ""):
        raise ProviderError("The Facebook sign-in could not be verified")
    # Facebook only returns an email it has confirmed.
    return Person("facebook", str(me["id"]), str(me.get("email") or ""), bool(me.get("email")),
                  me.get("first_name") or "", me.get("last_name") or "")


def apple(data):
    c = _oidc(data.get("id_token"), "https://appleid.apple.com/auth/keys", _ids("APPLE_CLIENT_IDS"),
              issuers=("https://appleid.apple.com",))
    # Apple sends the name only the first time, from the app (never signed): used for a new account only.
    return Person("apple", str(c["sub"]), str(c.get("email") or ""), _true(c.get("email_verified")),
                  str(data.get("first_name") or "")[:60], str(data.get("last_name") or "")[:60])


def microsoft(data):
    def ms_issuer(iss, claims):
        tid = str(claims.get("tid") or "")
        return bool(tid) and iss == f"https://login.microsoftonline.com/{tid}/v2.0"

    c = _oidc(data.get("id_token"), "https://login.microsoftonline.com/common/discovery/v2.0/keys",
              _ids("MICROSOFT_CLIENT_IDS"), issuer_check=ms_issuer)
    email = str(c.get("email") or "")
    names = str(c.get("name") or "").split(" ", 1)
    # Microsoft's "sub" is per app; "oid" + "tid" identify the person.
    return Person("microsoft", f"{c.get('tid')}:{c.get('oid') or c.get('sub')}", email, bool(email),
                  names[0] if names else "", names[1] if len(names) > 1 else "")


PROVIDERS = {"google": google, "facebook": facebook, "apple": apple, "microsoft": microsoft}


def configured():
    """Providers the server can verify now (their keys are in backend/.env)."""
    out = []
    if _ids("GOOGLE_OAUTH_CLIENT_IDS"):
        out.append("google")
    if str(config("FACEBOOK_APP_ID", default="") or "").strip():
        out.append("facebook")
    if _ids("APPLE_CLIENT_IDS"):
        out.append("apple")
    if _ids("MICROSOFT_CLIENT_IDS"):
        out.append("microsoft")
    return out


def verify(provider, data):
    fn = PROVIDERS.get(str(provider or "").lower())
    if fn is None:
        raise ProviderError("Unknown sign-in method")
    if fn.__name__ not in configured():
        raise ProviderError("This sign-in isn't set up on the server")
    return fn(data or {})
