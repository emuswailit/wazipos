# payments/utils/my_jambopay_account.py
#
# One JamboPay account on the signed-in person's OWN confirmed phones (Profile -> My JamboPay
# accounts -> tap an account): its details and live balance, payouts, the PIN of its JamboPay
# profile, and recent pay-ins and payouts.
#
# Ownership: every action takes an account number and checks it is one of the person's accounts in
# WaziPOS's own records (payments/utils/my_jambopay_accounts.my_rows); JamboPay is never asked to
# list accounts. The phone is never taken from the request.
#
# What a person may do depends on what WaziPOS uses the account for:
#   WALLET   their own WaziPOS wallet: payouts go through payments/utils/user_wallets (its ledger,
#            UserWalletTransactions), exactly as on My Wallet.
#   FREE     (no longer reachable since 2026-12-15: only accounts WaziPOS knows are listed)
#   MANAGED  WaziPOS uses it elsewhere (a business collection wallet with maker / checker, a charity
#            or vehicle wallet, a platform account): no payouts here, so those rules can't be skipped.
# Every payout is released with the OTP JamboPay SMSes to the holder (payout_core). No PINs are
# taken for payouts; the PIN shown here is the profile's own wallet PIN, managed through JamboPay.
#
# JamboPay has no statement API: "recent activity" is what WaziPOS recorded for the account
# (its pay-in routes, wallet ledger, collection-wallet payouts, payouts started here).
#
# Called by payments/views (MY_JP_ACCOUNT_ACTIONS).

from django.db import transaction
from django.utils import timezone

from utils.logging import create_log

ACTIONS = {
    "GetMyJambopayAccount",
    "StartMyJambopayAccountPayout",
    "AuthorizeMyJambopayAccountPayout",
    "ResendMyJambopayAccountPayoutOtp",
    "CancelMyJambopayAccountPayout",
    "RefreshMyJambopayAccountPayout",
    "MyJambopayAccountPin",
    "TopUpMyJambopayAccount",
}

WALLET, FREE, MANAGED = "WALLET", "FREE", "MANAGED"


class AccountError(Exception):
    def __init__(self, message, errors=None, raw=None):
        super().__init__(message)
        self.errors = errors or [message]
        self.raw = raw  # JamboPay's exact reply (payout_core.raw_reply), shown on the account page


# ---------------------------------------------------------------- ownership

def _own(user, number):
    """
    (phone entry, account) for one of the person's accounts AS WAZIPOS KNOWS THEM (their wallet,
    vehicle tills they hold, collection accounts of businesses they own or administer), or
    AccountError. JamboPay is never asked to list accounts (user rule, 2026-12-15).
    """
    from payments.utils.my_jambopay_accounts import account_json, my_rows
    from payments.utils.user_wallets import _msisdn

    number = "".join(ch for ch in str(number or "") if ch.isdigit())
    if not number:
        raise AccountError("Pick one of your accounts")
    row = next((r for r in my_rows(user) if str(r.account_number or "") == number), None)
    if row is None:
        raise AccountError("That isn't one of your WaziPOS accounts")
    info = account_json(row, user)
    acc = {
        "account_number": number, "name": info["title"], "description": info["kind_label"],
        "account_type": info["kind_label"], "currency": row.currency or "KES", "current_balance": "0",
        "book_balance": "0", "is_active": info["usable"], "is_default": False,
        "created": row.created.isoformat() if row.created else None, "in_wazipos": info["kind_label"],
        "opened_through": "WAZIPOS", "partner": None,
    }
    # The JamboPay profile (and its PIN) is the holder's phone: shown only to the holder.
    phone = _msisdn(row.phone or getattr(row.holder, "phone", None))[1] if row.holder_id == user.pk else ""
    entry = {"phone": phone or "", "label": None, "holder": None, "row": row}
    return entry, acc


def _role(user, number):
    """(WALLET | MANAGED, label shown to the person). Only the person's own wallet pays out here."""
    from payments.utils.my_jambopay_accounts import KIND_LABELS, my_rows

    row = next((r for r in my_rows(user) if str(r.account_number or "") == str(number)), None)
    if row is not None and row.kind == "PERSONAL":
        return WALLET, "Your WaziPOS wallet"
    if row is not None and row.kind == "BUSINESS":
        return MANAGED, f"Collection account of {row.entity.title}: pay out on Profile → Business wallet"
    if row is not None and row.kind == "VEHICLE":
        return MANAGED, "Vehicle till: pay out from the vehicle's page"
    return MANAGED, KIND_LABELS.get(getattr(row, "kind", ""), "Managed by WaziPOS")


# ---------------------------------------------------------------- details

def _wallet_entries(user, number):
    from payments.models import UserWalletTransactions

    out = []
    rows = UserWalletTransactions.objects.filter(wallet__holder=user, wallet__account_number=number)[:30]
    for t in rows:
        out.append({
            "id": str(t.id), "source": "WALLET",
            "direction": "IN" if t.kind == UserWalletTransactions.Kind.TOPUP else "OUT",
            "kind": {"TOPUP": "Top-up", "PAYOUT": "Payout", "PURCHASE": "Paid from wallet"}.get(t.kind, t.kind),
            "amount": str(t.amount), "status": "AWAITING_OTP" if t.status == "AWAITING_PIN" else t.status,
            "counterparty": (t.destination_name or t.destination_number) if t.kind == "PAYOUT" else None,
            "reference": t.reference_number, "note": t.note, "created": t.created.isoformat(),
        })
    return out


def _free_payouts(user, number):
    from payments.models import JambopayAccountPayouts

    return [_payout_json(p) for p in JambopayAccountPayouts.objects.filter(user=user, account_number=number)[:30]]


def _payout_json(p):
    return {
        "id": str(p.id), "source": "ACCOUNT", "direction": "OUT", "kind": "Payout",
        "amount": str(p.amount), "status": p.status,
        "counterparty": p.destination_name or p.destination_number,
        "destination_type": p.destination_type, "destination_number": p.destination_number,
        "destination_ref": p.destination_ref, "destination_name": p.destination_name,
        "reference": p.reference_number, "note": p.note, "created": p.created.isoformat(),
    }


def _collection_payouts(user, number):
    from payments.models import EntityWalletPayouts

    rows = (
        EntityWalletPayouts.objects.filter(wallet__account_number=number)
        .filter(wallet__holder=user)
        .order_by("-created")[:30]
    )
    return [{
        "id": str(p.id), "source": "COLLECTION", "direction": "OUT", "kind": "Business payout",
        "amount": str(p.amount), "status": p.status, "counterparty": p.destination_name or p.destination_number,
        "reference": p.reference_number, "note": p.note, "created": p.created.isoformat(),
    } for p in rows]


def _pay_ins(number):
    from payments.models import PayInRoutes

    rows = PayInRoutes.objects.filter(account_to=number).order_by("-created")[:30]
    return [{
        "id": str(r.id), "source": "PAYIN", "direction": "IN",
        "kind": {"WALLET": "Paid from a wallet", "PAYBILL": "Paybill", "STK": "Mobile money"}.get(r.channel, r.channel or "Pay-in"),
        "amount": str(r.amount) if r.amount is not None else None,
        "status": {"DONE": "SUCCESS"}.get(r.status, r.status),
        "counterparty": (r.order_kind or "").replace("_", " ").title() or None,
        "reference": r.reference, "note": None, "created": r.created.isoformat(),
    } for r in rows]


def details(user, data):
    from payments.utils.jambopay_tenant_profile import live_balance
    from payments.utils.payout_core import pin_is_set

    phone, acc = _own(user, (data or {}).get("account_number"))
    number = acc["account_number"]
    role, label = _role(user, number)

    # Each source on its own savepoint: one unreadable table (e.g. a migration not yet run) never
    # hides the balance, payouts or PIN.
    sources = [("pay-ins", lambda: _pay_ins(number))]
    if role == WALLET:
        sources.append(("wallet ledger", lambda: _wallet_entries(user, number)))
    elif role == FREE:
        sources.append(("payouts", lambda: _free_payouts(user, number)))
    else:
        sources.append(("business payouts", lambda: _collection_payouts(user, number)))
    activity, unread = [], []
    for name, read in sources:
        try:
            with transaction.atomic():
                activity += read()
        except Exception as e:  # noqa: BLE001
            create_log("error", f"JamboPay account page: {name} for user {user.pk} unreadable ({type(e).__name__}: {str(e)[:160]})")
            unread.append(name)
    seen, merged = set(), []
    for e in sorted(activity, key=lambda e: e["created"], reverse=True):
        key = e.get("reference") or e["id"]
        if key in seen:
            continue
        seen.add(key)
        merged.append(e)

    errors, balance = live_balance(number)
    try:
        has_pin = pin_is_set(phone["phone"]) if phone.get("phone") else None
    except Exception:  # noqa: BLE001
        has_pin = None
    return {
        "account": acc,
        "phone": phone["phone"],
        "phone_label": phone.get("label"),
        "holder": phone.get("holder"),
        "role": role,
        "role_label": label,
        "can_pay_out": role in (WALLET, FREE) and acc.get("is_active", True),
        "balance": balance,
        "balance_error": errors[0] if balance is None and errors else None,
        "has_pin": has_pin,
        "activity": merged[:40],
        "activity_unread": unread,
        "checked_at": timezone.localtime().isoformat(),
    }


# ---------------------------------------------------------------- payouts

def _payout_row(user, data):
    from payments.models import JambopayAccountPayouts

    row = JambopayAccountPayouts.objects.filter(id=str((data or {}).get("transaction") or "") or None, user=user).first()
    return row


def start_payout(user, data):
    from payments.models import JambopayAccountPayouts
    from payments.utils import user_wallets
    from payments.utils.payout_core import new_order_id

    # The paying account is "from_account": "account_number" belongs to the destination.
    _phone, acc = _own(user, (data or {}).get("from_account"))
    number = acc["account_number"]
    role, label = _role(user, number)
    if role == MANAGED:
        raise AccountError(f"Payouts from this account are made where WaziPOS manages it ({label}).")
    if not acc.get("is_active", True):
        raise AccountError("JamboPay shows this account as inactive")
    if role == WALLET:
        return _wallet_call(user_wallets.request_payout, user, data)  # the wallet's own ledger and rules

    try:
        amount = user_wallets._amount((data or {}).get("amount"), user_wallets.MIN_PAYOUT)
        kind, dest, ref, name = user_wallets._destination(data or {}, user)
    except user_wallets.WalletError as e:
        raise AccountError(str(e), e.errors)
    if kind == "WALLET" and str(dest) == number:
        raise AccountError("That is this same account")
    reference = new_order_id(getattr(user, "entity", None), user, fallback_prefix="WZJP")
    try:
        psp_ref = user_wallets.send_from_account(number, amount, kind, dest, ref, reference, "WaziPOS payout", name=name)
    except user_wallets.WalletError as e:
        raise AccountError("Payout not started", e.errors, raw=e.raw)
    row = JambopayAccountPayouts.objects.create(
        user=user, account_number=number, amount=amount, reference_number=reference,
        psp_reference=psp_ref[:120], destination_type=kind, destination_number=dest,
        destination_ref=ref, destination_name=name, note=user_wallets.OTP_NOTE,
    )
    create_log("info", f"JamboPay account payout {reference} of {amount} from {number} started by user {user.pk}")
    return _payout_json(row)


def _wallet_tx_json(tx):
    return {
        "id": str(tx.id), "source": "WALLET", "direction": "OUT", "kind": "Payout",
        "amount": str(tx.amount), "status": "AWAITING_OTP" if tx.status == "AWAITING_PIN" else tx.status,
        "counterparty": tx.destination_name or tx.destination_number,
        "destination_type": tx.destination_type, "destination_number": tx.destination_number,
        "destination_ref": tx.destination_ref, "destination_name": tx.destination_name,
        "reference": tx.reference_number, "note": tx.note, "created": tx.created.isoformat(),
    }


def _wallet_call(fn, user, data):
    from payments.utils import user_wallets

    try:
        return _wallet_tx_json(fn(data, user))
    except user_wallets.WalletError as e:
        raise AccountError(str(e), e.errors, raw=getattr(e, "raw", None))


def authorize(user, data):
    from payments.models import JambopayAccountPayouts
    from payments.utils import user_wallets

    if (data or {}).get("source") == "WALLET":
        return _wallet_call(user_wallets.authorize_payout, user, data)
    row = _payout_row(user, data)
    if row is None:
        raise AccountError("Payout does not exist")
    if row.status != JambopayAccountPayouts.Status.AWAITING_OTP:
        raise AccountError("This payout is not waiting for an OTP")
    try:
        user_wallets.authorize_send(row.destination_type, row.psp_reference, user_wallets.otp_value(data))
    except user_wallets.WalletError as e:
        raise AccountError("Payout not authorised", e.errors, raw=e.raw)
    row.status, row.note = JambopayAccountPayouts.Status.PENDING, "Sent — waiting for confirmation"
    row.save(update_fields=["status", "note", "updated"])
    return _payout_json(row)


def resend(user, data):
    from payments.models import JambopayAccountPayouts
    from payments.utils import user_wallets
    from payments.utils.payout_core import new_order_id

    if (data or {}).get("source") == "WALLET":
        return _wallet_call(user_wallets.resend_payout_otp, user, data)
    row = _payout_row(user, data)
    if row is None or row.status != JambopayAccountPayouts.Status.AWAITING_OTP:
        raise AccountError("This payout is not waiting for an OTP")
    if (timezone.now() - row.updated).total_seconds() < 60:
        raise AccountError("An OTP was just sent. Wait a minute before asking for another.")
    reference = new_order_id(getattr(user, "entity", None), user, fallback_prefix="WZJP")
    try:
        psp_ref = user_wallets.send_from_account(row.account_number, row.amount, row.destination_type, row.destination_number,
                                                 row.destination_ref, reference, "WaziPOS payout", name=row.destination_name)
    except user_wallets.WalletError as e:
        raise AccountError("OTP not sent", e.errors, raw=e.raw)
    row.reference_number, row.psp_reference, row.note = reference, psp_ref[:120], user_wallets.OTP_NOTE
    row.save(update_fields=["reference_number", "psp_reference", "note", "updated"])
    return _payout_json(row)


def cancel(user, data):
    from payments.models import JambopayAccountPayouts
    from payments.utils import user_wallets

    if (data or {}).get("source") == "WALLET":
        return _wallet_call(user_wallets.cancel_payout, user, data)
    row = _payout_row(user, data)
    if row is None or row.status != JambopayAccountPayouts.Status.AWAITING_OTP:
        raise AccountError("Only a payout still waiting for its OTP can be cancelled")
    row.status, row.note = JambopayAccountPayouts.Status.FAILED, "Cancelled before it was authorised"
    row.save(update_fields=["status", "note", "updated"])
    return _payout_json(row)


def refresh(user, data):
    from payments.models import JambopayAccountPayouts
    from payments.utils import user_wallets
    from payments.utils.system_till import fetch_transaction

    if (data or {}).get("source") == "WALLET":
        return _wallet_call(user_wallets.refresh_transaction, user, data)
    row = _payout_row(user, data)
    if row is None:
        raise AccountError("Payout does not exist")
    if row.status == JambopayAccountPayouts.Status.PENDING:
        state = fetch_transaction(row.reference_number)
        status = str((state or {}).get("status") or "").upper()
        if status in user_wallets.DONE:
            row.status, row.note = JambopayAccountPayouts.Status.SUCCESS, None
            row.save(update_fields=["status", "note", "updated"])
        elif status in user_wallets.FAILED:
            row.status = JambopayAccountPayouts.Status.FAILED
            row.note = str((state or {}).get("description") or status.title())[:300]
            row.save(update_fields=["status", "note", "updated"])
    return _payout_json(row)


# ---------------------------------------------------------------- PIN

PIN_ACTIONS = {"Check": "CheckMyWalletPin", "Set": "SetMyWalletPin", "Change": "ChangeMyWalletPin"}


def pin(user, data):
    """The PIN of the JamboPay profile the account is on (one PIN per phone, for all its accounts)."""
    from payments.utils.wallet_pin_admin import own_phone_pin

    phone, _acc = _own(user, (data or {}).get("account_number"))
    if not phone.get("phone"):
        raise AccountError("Only the account holder manages its JamboPay PIN")
    action = PIN_ACTIONS.get(str((data or {}).get("pin_action") or "").strip())
    if not action:
        raise AccountError("Pick Check, Set or Change")
    return own_phone_pin(user, phone["phone"], action, data, "own JamboPay profile")


# ---------------------------------------------------------------- dispatch

def top_up(user, data):
    """
    TopUpMyJambopayAccount {account_number, amount, phone?}: a mobile money prompt to ANY Safaricom /
    Airtel number, paid straight into one of the person's own accounts (money in only, so any role).
    The WaziPOS wallet uses its own top-up (UserWalletTransactions); others are recorded as a pay-in.
    """
    from payments.utils import user_wallets
    from payments.utils.entity_wallets import record_route
    from payments.utils.system_till import push_to_account

    _phone, acc = _own(user, (data or {}).get("account_number"))
    number = str(acc.get("account_number"))
    role, _label = _role(user, number)
    phone = str((data or {}).get("phone") or getattr(user, "phone", "") or "").strip()
    if role == WALLET:
        return _wallet_call(user_wallets.top_up, user, {"amount": (data or {}).get("amount"), "phone": phone})
    try:
        amount = user_wallets._amount((data or {}).get("amount"), user_wallets.MIN_TOPUP, user_wallets.MAX_TOPUP)
    except user_wallets.WalletError as e:
        raise AccountError(str(e), e.errors)
    telco, msisdn = user_wallets._msisdn(phone)
    if not telco:
        raise AccountError("Pay from a Safaricom or Airtel number")
    reference = user_wallets._reference("WZAT")
    errors, result, _ = push_to_account(number, reference, amount, msisdn, "WALLET TOPUP", top_up=True)
    if errors:
        raise AccountError("Top-up not started", errors)
    record_route(reference, "USER_WALLET", number, amount=amount, payer=msisdn, user=user, order_kind="top_up")
    return {"id": reference, "kind": "TOPUP", "amount": str(amount), "status": "PENDING", "reference_number": reference,
            "phone": msisdn, "note": f"Check {msisdn} and enter your {'M-Pesa' if telco == 'MPESA' else 'Airtel Money'} PIN"}


def handle(user, data):
    """(message, payload, key) for one action, or raises AccountError / PinError."""
    from payments.utils.wallet_pin_admin import PinError

    action = (data or {}).get("action")
    if action == "GetMyJambopayAccount":
        return "Account", details(user, data), "account"
    if action == "MyJambopayAccountPin":
        try:
            message, result = pin(user, data)
        except PinError as e:
            raise AccountError(e.errors[0] if e.errors else "PIN not changed", e.errors)
        return message, result, "pin"
    fn = {
        "StartMyJambopayAccountPayout": start_payout,
        "AuthorizeMyJambopayAccountPayout": authorize,
        "ResendMyJambopayAccountPayoutOtp": resend,
        "CancelMyJambopayAccountPayout": cancel,
        "RefreshMyJambopayAccountPayout": refresh,
        "TopUpMyJambopayAccount": top_up,
    }.get(action)
    if fn is None:
        raise AccountError("Unknown action")
    return "Done", fn(user, data), "transaction"

