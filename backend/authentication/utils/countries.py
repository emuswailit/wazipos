# authentication/utils/countries.py
#
# Which countries people can sign up in, read from the Countries table (iso_code_two, title,
# country_code = dialling code, currency). Kenya is the default; WaziPOS will open the rest of
# Africa country by country, by setting in backend/.env (no app release needed):
#
#   WAZIPOS_COUNTRIES=KE            countries open for sign-up (ISO codes, comma separated)
#   WAZIPOS_DEFAULT_COUNTRY=KE      preselected, and used when the app sends none
#
# Used by registration (SelfRegisterView: the person's country + their phone in that country's
# format) and the app's sign-up screen (countries action GetSignupCountries).

import re

from decouple import Csv, config

DEFAULT_ISO = (config("WAZIPOS_DEFAULT_COUNTRY", default="KE") or "KE").strip().upper()
OPEN_ISOS = [c.strip().upper() for c in config("WAZIPOS_COUNTRIES", default=DEFAULT_ISO, cast=Csv()) if c.strip()] or [DEFAULT_ISO]
if DEFAULT_ISO not in OPEN_ISOS:
    OPEN_ISOS.insert(0, DEFAULT_ISO)


def _iso(c):
    return str(getattr(c, "iso_code_two", "") or "").strip().upper()


def dial_of(c):
    """The country's dialling code as digits, e.g. '254'."""
    return re.sub(r"\D", "", str(getattr(c, "country_code", "") or ""))


def open_countries():
    """Countries open for sign-up, the default first."""
    from authentication.models import Countries

    rows = {}
    for c in Countries.objects.all():
        iso = _iso(c)
        if iso in OPEN_ISOS and iso not in rows:
            rows[iso] = c
    return [rows[i] for i in OPEN_ISOS if i in rows]


def default_country():
    from authentication.models import Countries

    return next((c for c in Countries.objects.all() if _iso(c) == DEFAULT_ISO), None)


def country_for(value):
    """(errors, country) for what the app sent: an ISO code or a Countries id; none = the default."""
    value = str(value or "").strip()
    if not value:
        return [], default_country()
    for c in open_countries():
        if value.upper() == _iso(c) or value == str(c.pk):
            return [], c
    return ["WaziPOS isn't open in that country yet. It's coming soon."], None


def phone_for(raw, country):
    """The phone number in international digits for that country, or None if it can't be one.
    Kenya keeps the existing rules (07…/01…, 2547…); elsewhere 0XXXXXXXX or +<dial>… ."""
    from core.utils import normalize_phone

    raw = str(raw or "").strip()
    if not raw:
        return None
    if country is None or _iso(country) == "KE":
        return normalize_phone(raw)
    digits = re.sub(r"\D", "", raw)
    dial = dial_of(country)
    if not dial or not digits:
        return None
    if digits.startswith(dial):
        number = digits
    elif digits.startswith("0"):
        number = dial + digits[1:]
    else:
        number = dial + digits
    national = number[len(dial):]
    return number if 6 <= len(national) <= 12 else None


def as_json(c, default_iso=DEFAULT_ISO):
    return {
        "id": str(c.pk),
        "iso": _iso(c),
        "title": c.title or _iso(c),
        "dial": dial_of(c),
        "currency": c.currency_symbol or c.currency_name or "",
        "flag": c.flag_png or "",
        "default": _iso(c) == default_iso,
    }


def signup_payload():
    return {"countries": [as_json(c) for c in open_countries()], "default": DEFAULT_ISO}
