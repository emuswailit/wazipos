# notifications/admin_notices.py
#
# WaziPOS itself is emailed (WAZIPOS_SIGNUP_NOTIFY_EMAIL in backend/.env, default
# info@wazipos.co.ke) when:
#   - a business is created (any type but the platform's own "Default"; demo businesses skipped);
#   - a wallet opens: a person's own wallet (PERSONAL) or a business collection account
#     (BUSINESS) first becomes ACTIVE at JamboPay.
# New accounts are announced from sign-up itself (authentication/utils/signup_notify.notify_new_account).
# Everything is read from the database after the save commits, and sent on a background
# thread (core.notify.later), so a slow mail server never slows the request.

from decouple import config
from django.db.models.signals import post_save, pre_save

from core.notify import later
from utils.logging import create_log

DEFAULT_NOTIFY = "info@wazipos.co.ke"


def _to():
    return str(config("WAZIPOS_SIGNUP_NOTIFY_EMAIL", default=DEFAULT_NOTIFY) or DEFAULT_NOTIFY).strip()


def _person(u):
    if u is None:
        return "-"
    name = " ".join(x for x in (u.first_name, getattr(u, "middle_name", None), u.last_name) if x).strip()
    return f"{name or '-'} · {u.email or '-'} · {u.phone or '-'}"


def _send(subject, lines, what):
    from core.utils import send_email

    errors, sent = send_email(to=_to(), subject=subject, body="\n".join(lines))
    if sent:
        create_log("info", f"Admin notice ({what}) emailed to {_to()}")
    else:
        create_log("error", f"Admin notice ({what}) not emailed to {_to()}: {errors}")


# ---------------------------------------------------------------- businesses

def _entity_created(sender, instance, created, **kwargs):
    if not created or kwargs.get("raw"):
        return
    if str(getattr(instance, "entity_type", "") or "").lower() == "default" or getattr(instance, "is_demo", False):
        return
    entity_id = instance.pk

    def build():
        from authentication.models import Entities

        e = Entities.objects.select_related("owner", "administrator").filter(pk=entity_id).first()
        if e is None:
            return
        try:
            from authentication.utils.seller_onboarding import SELF_SERVICE_TYPES

            kind = SELF_SERVICE_TYPES.get(e.entity_type, e.entity_type)
        except Exception:
            kind = e.entity_type
        agent = getattr(e, "agent", None)
        lines = [
            "A new business was created on WaziPOS.",
            "",
            f"Business: {e.title or '-'}",
            f"Type: {kind or '-'}",
            f"Town: {getattr(e, 'town', None) or '-'}",
            f"Owner: {_person(e.owner)}",
        ]
        if e.administrator_id and e.administrator_id != e.owner_id:
            lines.append(f"Administrator: {_person(e.administrator)}")
        if agent is not None:
            lines.append(f"Added by agent: {_person(getattr(agent, 'user', None)) if getattr(agent, 'user', None) else agent}")
        lines += ["", "Review and approve it in the WaziPOS admin (Approvals)."]
        _send(f"New business on WaziPOS: {e.title or kind}", lines, f"business {entity_id}")

    later(build)


# ---------------------------------------------------------------- wallets

WATCHED_KINDS = ("PERSONAL", "BUSINESS")


def _remember_wallet_status(sender, instance, **kwargs):
    instance._admin_old_status = (
        sender.objects.filter(pk=instance.pk).values_list("status", flat=True).first() if instance.pk else None
    )


def _wallet_saved(sender, instance, created, **kwargs):
    if kwargs.get("raw") or instance.kind not in WATCHED_KINDS:
        return
    old = str(getattr(instance, "_admin_old_status", "") or "").upper()
    # Only the first opening: a reopened wallet (REOPEN -> ACTIVE) isn't news.
    if str(instance.status).upper() != "ACTIVE" or old in ("ACTIVE", "REOPEN"):
        return
    account_id = instance.pk

    def build():
        from payments.models import JambopayAccounts

        a = JambopayAccounts.objects.select_related("holder", "entity").filter(pk=account_id).first()
        if a is None:
            return
        if a.kind == "PERSONAL":
            subject = f"Wallet opened: {_person(a.holder).split(' · ')[0]}"
            lines = [
                "A personal WaziPOS wallet was opened at JamboPay.",
                "",
                f"Holder: {_person(a.holder)}",
                f"Account number: {a.account_number or '-'}",
            ]
        else:
            title = getattr(a.entity, "title", None) or "-"
            subject = f"Business account opened: {title}"
            lines = [
                "A business collection account was opened at JamboPay.",
                "",
                f"Business: {title}",
                f"Type: {getattr(a.entity, 'entity_type', None) or '-'}",
                f"Held by: {_person(a.holder)}",
                f"Account number: {a.account_number or '-'}",
            ]
        _send(subject, lines, f"wallet {account_id}")

    later(build)


def connect():
    from django.apps import apps

    try:
        Entities = apps.get_model("authentication.Entities")
        post_save.connect(_entity_created, sender=Entities, dispatch_uid="admin-notice-entity-created")
    except LookupError:
        pass
    try:
        Accounts = apps.get_model("payments.JambopayAccounts")
        pre_save.connect(_remember_wallet_status, sender=Accounts, dispatch_uid="admin-notice-wallet-status")
        post_save.connect(_wallet_saved, sender=Accounts, dispatch_uid="admin-notice-wallet-opened")
    except LookupError:
        pass
