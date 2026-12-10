# authentication/utils/signup_notify.py
#
# The sign-up wizard's last step (app: Get started -> Done) calls CompleteMySignup. WaziPOS is told
# by email (info@wazipos.co.ke, or WAZIPOS_SIGNUP_NOTIFY_EMAIL in backend/.env) what the new person
# set up. Everything in the email is read from the database, never taken from the app:
#   the person (name, email, phone; phone confirmed? email confirmed?), each business they own
#   (name, type, town, approval) and its collection account (opened / waiting for the SMS code /
#   not asked). The same summary is emailed once (repeat taps don't spam the inbox); a changed
#   summary (e.g. a business added later) is emailed again.

import hashlib

from decouple import config

from utils.logging import create_log

DEFAULT_NOTIFY = "info@wazipos.co.ke"


def _yes(v):
    return str(v).lower() == "true"


def _collection_status(entity):
    try:
        from payments.utils.entity_wallets import collection_wallet, setup_row, wallet_rule

        if not wallet_rule(entity.entity_type):
            return "not offered for this type of business"
        wallet = collection_wallet(entity)
        if wallet is not None:
            return f"OPEN — account {wallet.entity_account_number} (national ID checked with IPRS)"
        row = setup_row(entity)
        if row is not None:
            return f"started, not yet open ({str(row.setup_status).replace('_', ' ').lower()})"
        return "not asked for"
    except Exception as e:  # noqa: BLE001 — the email still goes
        return f"unknown ({type(e).__name__})"


def summary(user):
    """What the person set up, from the database: (subject, lines, fingerprint)."""
    from authentication.models import Entities
    from authentication.utils.seller_onboarding import SELF_SERVICE_TYPES

    joined = getattr(user, "date_joined", None) or getattr(user, "created", None)
    name = " ".join(x for x in (user.first_name, getattr(user, "middle_name", None), user.last_name) if x).strip() or user.email
    lines = [
        "A new WaziPOS sign-up was completed.",
        "",
        "PERSON",
        f"  Name:            {name}",
        f"  Email:           {user.email or '-'} ({'confirmed' if _yes(getattr(user, 'is_email_verified', '')) else 'not confirmed yet'})",
        f"  Phone:           {user.phone or '-'} ({'confirmed by SMS code' if _yes(getattr(user, 'phone_otp_verified', '')) else 'not confirmed'})",
        f"  Joined:          {joined:%d %b %Y %H:%M}" if joined else "  Joined:          -",
        "",
    ]
    owned = list(Entities.objects.filter(owner=user).exclude(entity_type__in=["Default", "Bank"]).order_by("created"))
    approvals = {}
    try:
        from onboarding.models import EntityApprovals

        approvals = dict(EntityApprovals.objects.filter(entity__in=owned).values_list("entity_id", "status"))
    except Exception:
        pass
    if owned:
        lines.append(f"BUSINESS{'ES' if len(owned) > 1 else ''}")
        for e in owned:
            lines += [
                f"  {e.title}",
                f"    Type:               {SELF_SERVICE_TYPES.get(e.entity_type, e.entity_type)}",
                f"    Town:               {e.town or '-'}",
                f"    Approval:           {str(approvals.get(e.id) or 'not submitted').replace('_', ' ').lower()}",
                f"    Collection account: {_collection_status(e)}",
            ]
    else:
        lines.append("BUSINESS: none yet (signed up to shop / pay).")
    lines += ["", "Review new businesses in the WaziPOS admin (Approvals)."]
    subject = f"New WaziPOS sign-up: {name}" + (f" — {owned[-1].title}" if owned else "")
    fingerprint = hashlib.sha256("\n".join(lines).encode()).hexdigest()[:20]
    return subject, lines, fingerprint


SOURCE_KEYS = ("utm_source", "utm_medium", "utm_campaign", "utm_content", "ref", "landing")


def clean_source(raw):
    """The marketing link the person arrived from (app: utils/campaignSource), trimmed to known keys."""
    if not isinstance(raw, dict):
        return {}
    out = {}
    for k in SOURCE_KEYS:
        v = str(raw.get(k) or "").strip()
        if v:
            out[k] = v[:80]
    return out


def notify_admin(user, source=None):
    """Email WaziPOS the summary (once per distinct summary). Returns {"sent": bool, "to": str, "note": str}."""
    from core.utils import send_email

    to = str(config("WAZIPOS_SIGNUP_NOTIFY_EMAIL", default=DEFAULT_NOTIFY) or DEFAULT_NOTIFY).strip()
    subject, lines, fingerprint = summary(user)
    source = clean_source(source)
    came_from = ", ".join(f"{k}={v}" for k, v in source.items()) if source else "no campaign link (direct, search or app store)"
    lines = lines + ["", f"CAME FROM: {came_from}"]
    if source:
        create_log("info", f"Sign-up source for user {user.pk}: {source}")
    key = f"wazipos:signup-notified:{user.pk}:{fingerprint}"
    try:
        from intergrations.jambopay import client as jambopay

        r = jambopay._redis()
        if r is not None and not r.set(key, 1, nx=True, ex=90 * 24 * 3600):
            return {"sent": False, "to": to, "note": "WaziPOS already has this summary"}
    except Exception:
        r = None
    errors, sent = send_email(to=to, subject=subject, body="\n".join(lines))
    if errors or not sent:
        create_log("error", f"Sign-up notice for user {user.pk} not emailed to {to}: {errors}")
        try:
            if r is not None:
                r.delete(key)  # let a later tap try again
        except Exception:
            pass
        return {"sent": False, "to": to, "note": "The notice could not be emailed; WaziPOS will still see you in Approvals"}
    create_log("info", f"Sign-up notice for user {user.pk} emailed to {to}")
    return {"sent": True, "to": to, "note": "WaziPOS has been told"}
