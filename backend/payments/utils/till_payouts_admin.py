# payments/utils/till_payouts_admin.py
#
# System super user (JamboPay screen): everything the WaziPOS system till owes and how it is
# being paid. Every pay-in lands in the till (payments/utils/collection.py); the payout ledger
# (payments.OrderPayouts, payments/utils/order_payouts.py) splits it into one row per payee and
# their payout account, and the payout job sends each row from the till — checked with
# /pin/validate and released with /payout/authorize {"otp": WAZIPOS_SYSTEM_TILL_PIN, "ref"}
# (payments/utils/payout_core.py).
#
#   summary + rows      by status (due, being paid, failed, no payout account, paid)
#   pay_out_now         run the payout job now (sweeps new pay-ins into rows, checks the ones
#                       being paid, sends what is due) instead of waiting for the 2-minute run
#   retry               one row: FAILED -> DUE and send; PROCESSING -> ask JamboPay; DUE -> send
#   retry_all_failed    every FAILED row back to DUE, then send
#
# Money that is in the till but not yet owed to anyone (e.g. a vendor's share before the goods
# are released, or WaziPOS's own commission) is deliberately NOT paid out here: it is paid when
# it falls due, and WaziPOS's share is settled from the settlement card.

import threading

from django.db.models import Count, Sum
from django.utils import timezone

from payments.models import OrderPayouts
from utils.logging import create_log

OPEN = (
    OrderPayouts.Status.DUE, OrderPayouts.Status.PROCESSING,
    OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT,
)
_RUN_LOCK_KEY = "wazipos:till-payouts:run-now"


class TillPayoutError(Exception):
    def __init__(self, errors):
        super().__init__("; ".join(errors))
        self.errors = errors


def _require_superuser(user):
    if not getattr(user, "is_superuser", False):
        raise TillPayoutError(["Only the system super admin can manage payouts from the system till"])


def overview(user, data):
    """{"summary": {status: {count, amount}}, "rows": [...]} — rows filtered by data["status"] (default: open)."""
    _require_superuser(user)
    from payments.utils.order_payouts import payout_out

    summary = {
        r["status"]: {"count": r["n"], "amount": str(r["total"] or 0)}
        for r in OrderPayouts.objects.values("status").annotate(n=Count("id"), total=Sum("amount"))
    }
    status = str((data or {}).get("status") or "OPEN").upper()
    qs = OrderPayouts.objects.select_related("payee_entity", "payee_user", "seller", "entity_account", "user_account")
    if status == "OPEN":
        qs = qs.filter(status__in=OPEN)
    elif status in OrderPayouts.Status.values:
        qs = qs.filter(status=status)
    rows = [payout_out(r) for r in qs.order_by("-updated")[:200]]
    from payments.utils.collection import collection_account_or_none

    return {"summary": summary, "rows": rows, "till": collection_account_or_none(), "status": status}


def _start_job(reason):
    """Run the payout job now: Celery if it answers, else a background thread in this process."""
    from intergrations.jambopay import client as jambopay

    r = jambopay._redis()
    if r is not None:
        try:
            if not r.set(_RUN_LOCK_KEY, 1, nx=True, ex=20):
                return "A payout run was started moments ago; it is working through them."
        except Exception:
            pass
    try:
        from payments.tasks import process_order_payouts

        process_order_payouts.delay()
        create_log("info", f"Till payouts: job queued ({reason})")
        return "Payout run started."
    except Exception as e:  # noqa: BLE001 — Celery unavailable: run it here, off the request
        create_log("warning", f"Till payouts: Celery not available ({e}); running the payout job in a thread")

        def run():
            try:
                from payments.utils.order_payouts import run_payouts

                run_payouts()
            except Exception as err:  # noqa: BLE001
                create_log("error", f"Till payouts: run failed: {err}")

        threading.Thread(target=run, name="till-payouts-now", daemon=True).start()
        return "Payout run started."


def check_till_setup(user, data):
    """
    "Check till setup" (JamboPay screen): is everything payouts from the system till need in place,
    and if JamboPay still says "invalid otp code", why? Never returns the PIN.
    Returns {"checks": [{key, label, ok (True/False/None), detail}], "verdict": str, "holder": {...}}.
    """
    _require_superuser(user)
    from decouple import config

    from payments.utils import payout_core
    from payments.utils.collection import collection_account_or_none
    from payments.utils.wallet_pin_admin import PinError, _count_validate_try, normalise_phone

    checks = []
    state = {"holder": None}

    def add(key, label, ok, detail=""):
        checks.append({"key": key, "label": label, "ok": ok, "detail": detail})
        return ok

    def verdict(text):
        return {"checks": checks, "verdict": text, "holder": state["holder"]}

    till = collection_account_or_none()
    pin = payout_core.till_pin()
    env_phone = normalise_phone(config("WAZIPOS_SYSTEM_TILL_PHONE", default=""))

    if not add("till", "WAZIPOS_SYSTEM_TILL is set", bool(till), till or "Not set in backend/.env"):
        return verdict("Set WAZIPOS_SYSTEM_TILL in backend/.env to the account every payment lands in, then restart.")
    pin_info = payout_core.describe_till_pin()  # masked: never the PIN itself
    create_log("info", f"Check till setup by {getattr(user, 'email', None) or user.pk}: {pin_info}")
    if not add("pin", "WAZIPOS_SYSTEM_TILL_PIN has a value", bool(pin), pin_info.replace("WAZIPOS_SYSTEM_TILL_PIN loaded: ", "") if pin else "Empty in backend/.env"):
        return verdict("Set WAZIPOS_SYSTEM_TILL_PIN in backend/.env to the till holder's PIN, then restart gunicorn and Celery.")

    # Who in WaziPOS owns the till account? It should belong to WaziPOS, not be a person's own wallet.
    owners = _till_owners(till)
    if owners:
        add("owner", "WaziPOS owner of the till account", None,
            "; ".join(owners) + " — a person's wallet record points at the system till. It is never shown as their "
            "wallet or PIN (so they can't pay out WaziPOS's money), but the till is better kept on a WaziPOS account.")
    else:
        add("owner", "WaziPOS owner of the till account", True, "No person's wallet record uses it")

    # Which JamboPay profile holds the till? (the accounts our API credentials can see)
    from payments.utils.jambopay_accounts import _fetch_all

    error, accounts = _fetch_all()
    row = next((a for a in accounts if str(a.get("accountNo") or "").strip() == till), None)
    if row is None:
        add("on_profile", "The till is on our JamboPay profile", False,
            f"JamboPay's account list ({len(accounts)} accounts) doesn't include {till}" + (f" — {error}" if error else ""))
        return verdict(
            f"Till {till} isn't among the accounts of the JamboPay profile our API credentials sign in as, so we can't "
            "pay out from it. Use an account from that profile (the JamboPay accounts list below), or the credentials of "
            "the profile that owns the till."
        )
    profile = row.get("profile") or {}
    holder_phone = normalise_phone(profile.get("phoneNumber"))
    holder = {
        "name": f"{profile.get('firstName') or ''} {profile.get('lastName') or ''}".strip() or None,
        "phone": holder_phone or profile.get("phoneNumber"),
        "account_name": row.get("name"),
        "account_type": row.get("accountType"),
        "active": bool(row.get("isActive")),
    }
    state["holder"] = holder
    add("on_profile", "The till is on our JamboPay profile", True,
        f"{row.get('name') or till} · {row.get('accountType') or ''} · holder {holder['name'] or '?'} ({holder['phone'] or '?'})")
    if not row.get("isActive"):
        add("active", "The till account is active", False, "JamboPay shows it inactive")
        return verdict(f"Till {till} is inactive at JamboPay: ask JamboPay to activate it.")

    if env_phone:
        add("phone", "WAZIPOS_SYSTEM_TILL_PHONE is the till holder's phone", env_phone == holder_phone,
            f".env: {env_phone} · JamboPay holder: {holder_phone or '?'}")
    else:
        add("phone", "WAZIPOS_SYSTEM_TILL_PHONE is set", None,
            f"Not set — set it to {holder_phone or 'the holder phone'} so each payout run checks the PIN first")
    if not holder_phone:
        return verdict("JamboPay didn't return the till holder's phone, so the PIN can't be checked. Ask JamboPay which profile owns the till.")

    has_pin = payout_core.pin_is_set(holder_phone)
    add("has_pin", "The till holder has a wallet PIN", has_pin,
        "Yes" if has_pin else ("No PIN set on that profile" if has_pin is False else "JamboPay didn't say clearly"))
    if has_pin is False:
        return verdict(f"The till holder ({holder_phone}) has no wallet PIN. Set one (Wallet PINs → Set PIN) and put it in WAZIPOS_SYSTEM_TILL_PIN.")

    try:
        _count_validate_try(holder_phone)  # max 3 PIN checks per phone per 15 minutes: never lock the till
    except PinError as e:
        add("pin_valid", "WAZIPOS_SYSTEM_TILL_PIN is the holder's PIN", None, e.errors[0])
        return verdict("Too many PIN checks for the till just now; try again in 15 minutes.")
    try:
        status, body = payout_core._call("/pin/validate", {"phoneNumber": holder_phone, "pin": pin})
    except payout_core.PayoutUnreachable as e:
        add("pin_valid", "WAZIPOS_SYSTEM_TILL_PIN is the holder's PIN", None, str(e))
        return verdict("JamboPay couldn't be reached to check the PIN; try again shortly.")
    if status in (401, 403):
        add("pin_valid", "WAZIPOS_SYSTEM_TILL_PIN is the holder's PIN", None,
            f"JamboPay refused the PIN check itself (HTTP {status})")
        return verdict(
            "JamboPay won't let WaziPOS's API credentials use its PIN API (/pin/check, /pin/validate), so the till's "
            f"PIN can't be checked from here (HTTP {status}). Ask JamboPay to enable the PIN API for our client, and to "
            f"confirm payouts from account {till} are released with the wallet PIN (verificationType PIN)."
        )
    pin_ok = status < 400 and "statusCode" not in body
    add("pin_valid", "WAZIPOS_SYSTEM_TILL_PIN is the holder's PIN", pin_ok,
        "JamboPay accepted it" if pin_ok else "; ".join(payout_core.reasons(body, f"HTTP {status}")))
    if not pin_ok:
        return verdict(
            f"WAZIPOS_SYSTEM_TILL_PIN is not the PIN of the till holder ({holder['name'] or holder_phone}). "
            "Put that profile's PIN in backend/.env (or change it with Wallet PINs → Change PIN) and restart."
        )
    if env_phone and env_phone != holder_phone:
        return verdict(f"The PIN is right, but WAZIPOS_SYSTEM_TILL_PHONE ({env_phone}) isn't the till holder's phone: set it to {holder_phone}.")
    return verdict(
        "Everything WaziPOS controls is right: the till is on our profile and WAZIPOS_SYSTEM_TILL_PIN is its holder's PIN. "
        f"If JamboPay still answers \"invalid otp code\", it is releasing payouts from account {till} with an SMS code, not "
        "the wallet PIN: ask JamboPay to enable PIN verification (verificationType PIN) for payouts from it."
    )


def run_on_screen_open():
    """
    The JamboPay screen's socket connected (payments/consumers.JambopayAccountsConsumer): run the
    payout job now, at most once a minute however many screens open or reconnect.
    """
    from intergrations.jambopay import client as jambopay

    r = jambopay._redis()
    if r is not None:
        try:
            if not r.set("wazipos:till-payouts:on-open", 1, nx=True, ex=60):
                return None
        except Exception:
            pass
    return _start_job("JamboPay screen opened")


def pay_out_now(user, data):
    _require_superuser(user)
    who = getattr(user, "email", None) or user.pk
    return _start_job(f"Pay out now by {who}")


def retry(user, data):
    """One row brought up to date now. Returns a message."""
    _require_superuser(user)
    from payments.utils.order_payouts import apply_payout_status, retry_payout
    from payments.utils.system_till import get_jambopay_token

    row = OrderPayouts.objects.filter(id=(data or {}).get("payout") or None).first()
    if row is None:
        raise TillPayoutError(["Payout does not exist"])
    who = getattr(user, "email", None) or user.pk
    if row.status == OrderPayouts.Status.PAID:
        raise TillPayoutError(["This payout is already paid"])
    if row.status == OrderPayouts.Status.NO_ACCOUNT:
        raise TillPayoutError(["The payee has no payout account yet; it is sent as soon as they add one"])
    if row.status == OrderPayouts.Status.PROCESSING:
        error, token = get_jambopay_token()
        if error:
            raise TillPayoutError([f"Couldn't reach JamboPay: {error}"])
        apply_payout_status(row, token)
        row.refresh_from_db()
        create_log("info", f"Till payout {row.order_reference}: status checked by {who} -> {row.status}")
        return f"Checked with JamboPay: {row.get_status_display()}"
    if row.status == OrderPayouts.Status.FAILED:
        errors = retry_payout(str(row.id))
        if errors:
            raise TillPayoutError(errors)
        create_log("info", f"Till payout {row.order_reference}: retry requested by {who}")
    return _start_job(f"retry {row.order_reference}")


def retry_all_failed(user, data):
    _require_superuser(user)
    n = OrderPayouts.objects.filter(status=OrderPayouts.Status.FAILED).update(
        status=OrderPayouts.Status.DUE, attempts=0, reference_number=None, psp_reference=None,
        note="Retry requested", updated=timezone.now(),
    )
    if not n:
        raise TillPayoutError(["No failed payouts to retry"])
    create_log("info", f"Till payouts: {n} failed payout(s) retried by {getattr(user, 'email', None) or user.pk}")
    started = _start_job("retry all failed")
    return f"{n} payout(s) will be sent again. {started}"


def _till_owners(till):
    """People whose wallet records (UserAccounts / UserWallets) point at the till account."""
    from payments.models import UserAccounts, UserWallets

    def who(u):
        if u is None:
            return "unknown user"
        name = f"{getattr(u, 'first_name', '') or ''} {getattr(u, 'last_name', '') or ''}".strip()
        return f"{name or getattr(u, 'email', None) or u.pk} ({getattr(u, 'phone', None) or 'no phone'})"

    found = []
    for a in UserAccounts.objects.filter(account_number=till).select_related("owner")[:5]:
        found.append(f"older wallet account owned by {who(a.owner)}")
    for w in UserWallets.objects.filter(account_number=till).select_related("user")[:5]:
        found.append(f"WaziPOS wallet of {who(w.user)}")
    return found
