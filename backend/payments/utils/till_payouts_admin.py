# payments/utils/till_payouts_admin.py
#
# System super user (JamboPay screen): everything the WaziPOS system till owes and how it is
# being paid. Every pay-in lands in the till (payments/utils/collection.py); the payout ledger
# (payments.OrderPayouts, payments/utils/order_payouts.py) splits it into one row per payee and
# their payout account. Since 2026-12-11 each row is released from the till with the OTP JamboPay
# texts to the till holder (WAZIPOS_SYSTEM_TILL_PHONE), entered here — never with a PIN:
#
#   summary + rows      by status (due, waiting for the OTP, being paid, failed, no account, paid)
#   request_otp         one row: DUE -> created at JamboPay, OTP texted (AWAITING_OTP); again = resend
#   request_otps        the oldest due rows, up to order_payouts.OTP_BATCH at once
#   release             one row: AWAITING_OTP + the OTP -> released (PROCESSING, then PAID)
#   pay_out_now         run the payout job now (sweeps new pay-ins into rows, checks the ones
#                       being paid); it no longer sends anything by itself
#   retry               one row: FAILED -> DUE; PROCESSING -> ask JamboPay; DUE -> request its OTP
#   retry_all_failed    every FAILED row back to DUE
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
    OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.PROCESSING,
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
    "Check till setup" (JamboPay screen): is everything payouts from the system till need in place?
    Since 2026-12-11 the till releases payouts with an OTP JamboPay texts to its holder, so what
    matters is that the till is on our profile, active, and whose phone gets the OTP.
    Returns {"checks": [{key, label, ok (True/False/None), detail}], "verdict": str, "holder": {...}}.
    """
    _require_superuser(user)
    from decouple import config

    from payments.utils.collection import collection_account_or_none
    from payments.utils.wallet_pin_admin import normalise_phone

    checks = []
    state = {"holder": None}

    def add(key, label, ok, detail=""):
        checks.append({"key": key, "label": label, "ok": ok, "detail": detail})
        return ok

    def verdict(text):
        return {"checks": checks, "verdict": text, "holder": state["holder"]}

    till = collection_account_or_none()
    env_phone = normalise_phone(config("WAZIPOS_SYSTEM_TILL_PHONE", default=""))

    if not add("till", "WAZIPOS_SYSTEM_TILL is set", bool(till), till or "Not set in backend/.env"):
        return verdict("Set WAZIPOS_SYSTEM_TILL in backend/.env to the account every payment lands in, then restart.")
    create_log("info", f"Check till setup by {getattr(user, 'email', None) or user.pk}")

    # Who in WaziPOS owns the till account? It should belong to WaziPOS, not be a person's own wallet.
    owners = _till_owners(till)
    if owners:
        add("owner", "WaziPOS owner of the till account", None,
            "; ".join(owners) + " — the system till is a person's wallet: they see its balance and can pay out of it. "
            "Keep the till on a WaziPOS account instead.")
    else:
        add("owner", "WaziPOS owner of the till account", True, "No person's wallet record uses it")

    # Which JamboPay profile holds the till? (the accounts our API credentials can see)
    from payments.utils.jambopay_accounts import _fetch_all

    error, accounts = _fetch_all()

    # WaziPOS's own collection account: tokens in; agent network commissions and bonuses out.
    from payments.utils.collection import revenue_account_or_none

    revenue = revenue_account_or_none()
    if not revenue:
        add("revenue", "WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT is set", False,
            "Not set: token payments land in the escrow till and commissions are paid from the till")
    elif revenue == till:
        from payments.utils.collection import single_account

        add("revenue", "One WaziPOS collection account for every pay-in", single_account(),
            f"Both are {till}: settlements keep back escrow and unpaid payouts" if single_account()
            else f"Both are {till}: WaziPOS's own money and escrow money would mix")
    else:
        rev = next((a for a in accounts if str(a.get("accountNo") or "").strip() == revenue), None)
        if rev is None:
            add("revenue", "WaziPOS collection account is on our JamboPay profile", False,
                f"{revenue} is not among our profile's accounts: tokens can't be collected into it or commissions paid from it")
        else:
            rp = rev.get("profile") or {}
            add("revenue", "WaziPOS collection account (tokens in, commissions out)", bool(rev.get("isActive")),
                f"{rev.get('name') or revenue} · {'active' if rev.get('isActive') else 'INACTIVE'} · OTPs to {normalise_phone(rp.get('phoneNumber')) or '?'}")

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
        add("phone", "WAZIPOS_SYSTEM_TILL_PHONE is set", None, f"Not set — set it to {holder_phone or 'the holder phone'} for the records")
    if not holder_phone:
        return verdict("JamboPay didn't return the till holder's phone. Ask JamboPay which phone gets the OTP for payouts from the till.")
    add("otp_phone", "Payout OTPs go to", True, f"{holder['name'] or 'the till holder'} on {holder_phone}")
    if env_phone and env_phone != holder_phone:
        return verdict(f"WAZIPOS_SYSTEM_TILL_PHONE ({env_phone}) isn't the till holder's phone: set it to {holder_phone}.")
    return verdict(
        f"Ready. Payouts from the till are released with the OTP JamboPay texts to {holder_phone}: "
        "tap Request OTP on a payout, then enter the code that arrives."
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
        return "Back to due: tap Request OTP to send it."
    return request_otp(user, data)


def request_otp(user, data):
    """One payout: create it at JamboPay with OTP verification (or resend the OTP)."""
    _require_superuser(user)
    from payments.utils.order_payouts import request_till_otp

    errors, _ = request_till_otp((data or {}).get("payout"), getattr(user, "email", None) or user.pk)
    if errors:
        raise TillPayoutError(errors)
    return "OTP sent to the till holder's phone. Enter it to release the payout."


def request_otps(user, data):
    _require_superuser(user)
    from payments.utils.order_payouts import OTP_BATCH, request_till_otps

    sent, errors = request_till_otps(OTP_BATCH, getattr(user, "email", None) or user.pk)
    if not sent and errors:
        raise TillPayoutError(errors[:3])
    if not sent:
        raise TillPayoutError(["No due payouts to send"])
    extra = f" {len(errors)} could not be started: {errors[0]}" if errors else ""
    return f"{sent} OTP(s) sent to the till holder's phone, one per payout. Enter each to release it.{extra}"


def release(user, data):
    _require_superuser(user)
    from payments.utils.order_payouts import release_till_payout

    errors, _ = release_till_payout((data or {}).get("payout"), (data or {}).get("otp"), getattr(user, "email", None) or user.pk)
    if errors:
        raise TillPayoutError(errors)
    return "Released. JamboPay is paying it now."



def retry_all_failed(user, data):
    _require_superuser(user)
    n = OrderPayouts.objects.filter(status=OrderPayouts.Status.FAILED).update(
        status=OrderPayouts.Status.DUE, attempts=0, reference_number=None, psp_reference=None,
        note="Retry requested", updated=timezone.now(),
    )
    if not n:
        raise TillPayoutError(["No failed payouts to retry"])
    create_log("info", f"Till payouts: {n} failed payout(s) retried by {getattr(user, 'email', None) or user.pk}")
    return f"{n} payout(s) are due again: request their OTPs to send them."


def _till_owners(till):
    """People whose wallet records (JambopayAccounts other than the escrow) point at the till account."""
    from payments.models import JambopayAccounts

    def who(u):
        if u is None:
            return "unknown user"
        name = f"{getattr(u, 'first_name', '') or ''} {getattr(u, 'last_name', '') or ''}".strip()
        return f"{name or getattr(u, 'email', None) or u.pk} ({getattr(u, 'phone', None) or 'no phone'})"

    found = []
    for w in (JambopayAccounts.objects.filter(account_number=till, kind__in=("PERSONAL", "BUSINESS", "VEHICLE"))
              .select_related("holder")[:5]):
        found.append(f"{w.get_kind_display()} wallet of {who(w.holder)}")
    return found


# ---------------------------------------------------------------- pay-ins (where each payment went)

PAY_IN_ROUTES = ("DIRECT", "ESCROW", "FALLBACK", "USER_WALLET", "WAZIPOS", "DEMO")


def _mask(phone):
    p = str(phone or "")
    return f"{p[:5]}****{p[-3:]}" if len(p) >= 9 else (p and "****")


def _person(user):
    if user is None:
        return None
    try:
        name = (user.get_full_name() or "").strip()
    except Exception:  # noqa: BLE001
        name = ""
    return name or "A WaziPOS user"


def pay_ins(user, data):
    """
    Every routed pay-in (payments.PayInRoutes, user rule 2026-12-12): who paid (masked), the
    account it went into, the amount and route; escrow pay-ins list each recipient's share,
    its destination wallet / account and whether it was released. Filter data["route"], search data["q"].
    """
    _require_superuser(user)
    from datetime import timedelta

    from django.db.models import Q

    from payments.models import EscrowEntries, PayInRoutes

    data = data or {}
    since = timezone.now() - timedelta(days=30)
    summary = {
        r["route"]: {"count": r["n"], "amount": str(r["total"] or 0)}
        for r in PayInRoutes.objects.filter(created__gte=since).values("route").annotate(n=Count("id"), total=Sum("amount"))
    }
    route = str(data.get("route") or "ALL").upper()
    qs = PayInRoutes.objects.select_related("entity", "user")
    if route in PAY_IN_ROUTES:
        qs = qs.filter(route=route)
    q = str(data.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(reference__icontains=q) | Q(order_id__icontains=q) | Q(account_to__icontains=q) | Q(entity__title__icontains=q))
    rows = list(qs.order_by("-created")[:100])

    keys = {(r.order_kind, r.order_id) for r in rows if r.route == "ESCROW" and r.order_id}
    shares = {}
    if keys:
        cond = Q()
        for kind, oid in keys:
            cond |= Q(order_kind=kind, order_id=oid)
        for e in EscrowEntries.objects.filter(cond).select_related("payee_entity", "payee_user", "leg"):
            shares.setdefault((e.order_kind, e.order_id), []).append({
                "payee_kind": e.payee_kind, "payee_kind_label": e.get_payee_kind_display(),
                "payee": getattr(e.payee_entity, "title", None) or _person(e.payee_user) or ("Not assigned yet" if e.leg_id else None),
                "destination_kind": e.destination_kind, "destination": e.destination_account or None,
                "amount": str(e.amount), "released_amount": str(e.released_amount), "retained_amount": str(e.retained_amount),
                "status": e.status, "status_label": e.get_status_display(),
                "released_at": e.released_at.isoformat() if e.released_at else None,
            })

    out = []
    for r in rows:
        out.append({
            "id": str(r.id), "reference": r.reference, "route": r.route, "route_label": r.get_route_display(), "channel": r.channel,
            "to": getattr(r.entity, "title", None) or _person(r.user), "account_to": r.account_to,
            "payer": _mask(r.payer_phone), "origin_account": r.origin_account or None,
            "amount": str(r.amount) if r.amount is not None else None,
            "order_kind": r.order_kind, "order_id": r.order_id, "created": r.created.isoformat(),
            "recipients": shares.get((r.order_kind, r.order_id), []) if r.route == "ESCROW" else [],
        })
    return {"summary": summary, "rows": out, "route": route}
