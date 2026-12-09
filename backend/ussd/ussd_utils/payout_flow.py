# ussd/ussd_utils/payout_flow.py
#
# One USSD payout flow, shared by:
#   6*1*...      a person's wallet           (amount at input index 2)
#   7*v*6*...    a vehicle collection wallet (amount at input index 3)
#   6*3*2*s*4*.. a subscription payout       (send_subscription_payout)
#
# Steps after the amount (n = position of the amount):
#   [n]           amount           -> channel menu
#   [n+1]         channel          -> ask for the number
#   [n+2]         number           -> payout asked for, OTP SMSed (Airtel, M-Pesa, Till,
#                                     JamboPay wallet) or bank code (Bank) / account (Paybill)
#   [n+3]         OTP | extra      -> released (OTP), or asked for + OTP SMSed (Bank, Paybill)
#   [n+4]         OTP              -> released (Bank, Paybill)
#
# Money moves through payments/utils/user_wallets.send_from_account + authorize_send:
# JamboPay SMSes the holder an OTP that releases it (no PINs). Wrong OTPs are counted per
# phone and lock payouts for a while; OTPs are never logged or stored.

import uuid
from decimal import Decimal, InvalidOperation

from django.core.cache import cache

from utils.logging import create_log

# channel -> (kind for JamboPay, label, number prompt)
CHANNELS = {
    1: ("MOBILE", "Airtel Money", "Enter the Airtel Money number"),
    2: ("BANK", "Bank account", "Enter the bank account number"),
    3: ("MOBILE", "M-Pesa", "Enter the M-Pesa number"),
    4: ("PAYBILL", "Paybill", "Enter the paybill number"),
    5: ("TILL", "Till", "Enter the till number"),
    6: ("WALLET", "JamboPay wallet", "Enter the wallet account number"),
}
NETWORK_OF_CHANNEL = {1: "AIRTELMONEY", 3: "MPESA"}

MIN_AMOUNT = Decimal("10")
PIN_FAIL_LIMIT = 5
PIN_LOCK_SECONDS = 30 * 60


def channel_menu(header):
    lines = [f"CON {header}", "Pay out to:"]
    lines += [f"{i}. {CHANNELS[i][1]}" for i in sorted(CHANNELS)]
    return "\n".join(lines)


def _amount(raw):
    try:
        amount = Decimal(str(raw)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return amount if amount >= MIN_AMOUNT else None


def _channel(raw):
    try:
        ch = int(raw)
    except (TypeError, ValueError):
        return None
    return ch if ch in CHANNELS else None


def _lock_key(msisdn):
    return f"ussd:pinfail:{msisdn}"


def pin_locked(msisdn):
    return (cache.get(_lock_key(msisdn)) or 0) >= PIN_FAIL_LIMIT


def _pin_failed(msisdn):
    key = _lock_key(msisdn)
    try:
        cache.add(key, 0, PIN_LOCK_SECONDS)
        cache.incr(key)
    except Exception:  # noqa: BLE001 - cache down: no lockout rather than a crash
        pass


def _pin_ok(msisdn):
    try:
        cache.delete(_lock_key(msisdn))
    except Exception:  # noqa: BLE001
        pass


def _wallets():
    from payments.utils import user_wallets

    return user_wallets


def _destination(ch, number, extra):
    """(kind, number, ref) or raise ValueError with a user message."""
    uw = _wallets()
    kind = CHANNELS[ch][0]
    number = str(number or "").strip()
    if kind == "MOBILE":
        telco, msisdn = uw._msisdn(number)
        if telco != NETWORK_OF_CHANNEL[ch]:
            raise ValueError(f"Not a valid {CHANNELS[ch][1]} number")
        return kind, msisdn, None
    if kind == "TILL":
        if not number.isdigit():
            raise ValueError("Not a valid till number")
        return kind, number, None
    if kind == "PAYBILL":
        if not number.isdigit():
            raise ValueError("Not a valid paybill number")
        account = str(extra or "").strip()
        if not account:
            raise ValueError("Enter the paybill account number")
        # (number, ref) = (account at the paybill, paybill number); payout_core puts the paybill in
        # payTo.accountNumber and the account in payTo.accountRef.
        return kind, account, number
    if kind == "BANK":
        code = str(extra or "").strip()
        if not number or not code.isalnum():
            raise ValueError("Enter the bank account number and bank code")
        return kind, number, code
    try:
        return kind, uw.check_wallet_number(number), None
    except uw.WalletError as e:
        raise ValueError(str(e))


def _pending_key(msisdn):
    return f"ussd:payout:{msisdn}"


def prepare(account_from, msisdn, amount, ch, number, extra, narration):
    """
    Ask JamboPay for the payout; it SMSes the wallet holder an OTP. Returns the CON asking
    for it (or an END on a problem). The payout is parked for confirm().
    """
    uw = _wallets()
    if pin_locked(msisdn):
        return "END Too many wrong OTPs. Payouts are locked for 30 minutes."
    try:
        kind, dest, ref = _destination(ch, number, extra)
    except ValueError as e:
        return f"END {e}"
    balance = uw.account_balance(account_from)
    if balance is not None and balance < amount:
        return f"END Insufficient balance. You have KES {balance:,.0f}."
    from payments.utils.payout_core import new_order_id

    reference = new_order_id(fallback_prefix="WZUS")
    try:
        psp_ref = uw.send_from_account(account_from, amount, kind, dest, ref, reference, narration)
    except uw.WalletError as e:
        create_log("error", f"USSD payout {reference} not started: {e.errors}")
        return f"END Payout not started: {e.errors[0] if e.errors else e}"
    shown = f"{CHANNELS[ch][1]} {number}" + (f" acc {extra}" if CHANNELS[ch][0] == "PAYBILL" else "")
    uw.park_send(psp_ref, None, {"what": "ussd_payout", "kind": kind, "reference": reference, "amount": str(amount),
                                 "account_from": account_from, "shown": shown})
    cache.set(_pending_key(msisdn), psp_ref, uw.PENDING_OTP_TTL)
    return f"CON Pay KES {amount:,.0f} to {shown}\nEnter the OTP sent to you by SMS:"


def confirm(msisdn, otp):
    """Release the payout prepare() parked for this phone with the OTP. Always returns an END response."""
    uw = _wallets()
    if pin_locked(msisdn):
        return "END Too many wrong OTPs. Payouts are locked for 30 minutes."
    psp_ref = cache.get(_pending_key(msisdn))
    if not psp_ref:
        return "END This payout has expired. Start again."
    try:
        parked = uw.finish_send(psp_ref, otp, None, kind_check="ussd_payout")
    except uw.WalletError as e:
        _pin_failed(msisdn)
        create_log("warning", f"USSD payout {psp_ref} not authorised: {e.errors}")
        return "END Payout not approved. Check the OTP and try again."
    _pin_ok(msisdn)
    cache.delete(_pending_key(msisdn))
    create_log("info", f"USSD payout {parked['reference']}: KES {parked['amount']} {parked['kind']} from {parked['account_from']}")
    return f"END KES {Decimal(parked['amount']):,.0f} to {parked['shown']} is on its way.\nRef {parked['reference']}. You will get an SMS when it is done."


def step(splitted, n, account_from, msisdn, header, narration, available=None, retained=Decimal("0")):
    """
    Drive the payout flow from position `n` (the amount) onwards. `available` is the
    balance if already known; `retained` is money that must stay (e.g. subscriptions).
    """
    rest = splitted[n:]
    if not account_from:
        return "END No wallet is attached to this account."
    if not rest:
        return f"CON {header}\nEnter amount to pay out:"
    amount = _amount(rest[0])
    if amount is None:
        return f"END Enter an amount of at least KES {MIN_AMOUNT:,.0f}."
    if len(rest) == 1:
        bal = available if available is not None else _wallets().account_balance(account_from)
        if bal is not None and Decimal(str(bal)) < amount + retained:
            extra = f" (KES {retained:,.0f} is kept for subscriptions)" if retained else ""
            return f"END Insufficient balance: KES {Decimal(str(bal)):,.0f}{extra}."
        return channel_menu(f"{header}\nPay out KES {amount:,.0f}")
    ch = _channel(rest[1])
    if ch is None:
        return "END Invalid option."
    if len(rest) == 2:
        return f"CON {CHANNELS[ch][2]}:"
    number = rest[2]
    kind = CHANNELS[ch][0]
    if len(rest) == 3:
        if kind == "MOBILE":
            telco, msn = _wallets()._msisdn(number)
            if telco != NETWORK_OF_CHANNEL[ch]:
                return f"END Not a valid {CHANNELS[ch][1]} number."
        if kind == "BANK":
            return "CON Enter the bank code:"
        if kind == "PAYBILL":
            return f"CON Paybill {number}\nEnter the account number:"
        return prepare(account_from, msisdn, amount, ch, number, None, narration)
    if kind in ("BANK", "PAYBILL"):
        if len(rest) == 4:
            return prepare(account_from, msisdn, amount, ch, number, rest[3], narration)
        return confirm(msisdn, rest[4])
    return confirm(msisdn, rest[3])


def send_subscription_payout(account_from, msisdn, otp):
    """Step 2 of a subscription payout: the OTP releases it."""
    return confirm(msisdn, otp)


def prepare_subscription_payout(account_from, msisdn, subscription, account_number):
    """Step 1: pay a matured subscription out to its configured account (6*3*2*s*4*...): OTP SMSed."""
    kind_map = {"AIRTELMONEY": 1, "MPESA": 3, "TILL": 5, "PAYBILL": 4}
    ch = kind_map.get(str(subscription.payout_account_type or "").upper())
    if not ch:
        return "END This subscription has no payout account set."
    amount = _amount(subscription.principal_amount)
    if amount is None:
        return "END Nothing to pay out."
    return prepare(account_from, msisdn, amount, ch, subscription.payout_account_number, account_number, f"Subscription {subscription}")
