from payments.utils.collection import jambopay_callback_url  # JamboPay callbacks: our own endpoint
from authentication.utils.utils import get_telco_by_phone_number, generate_reference_number, use_reference_number
from .. import models
from employees.models import Employees
from intergrations.jambopay import jambopay_wallet
import json
from payments.models import UserAccounts
from utils.logging import create_log
from payments.utils.jambopay_tariff import get_tariff


def user_account_to_airtel(data, user):
    """Legacy action: a payout from the user's own wallet (AIRTEL), through the one payout core."""
    return _wallet_payout(data, user, "AIRTEL")

def getTotalAmount(amount,payout_channel):
    import math
    comm = math.ceil(float(amount) * 0.000)
    tariff = float(get_tariff(amount,payout_channel)) 
    total = float(amount)+float(comm)+tariff

    return total


def getCommisionAmount(amount):
    import math
    comm = math.ceil(float(amount) * 0.005)
    return comm
    
def user_account_to_mpesa_payout(data, user):
    """Legacy action: a payout from the user's own wallet (MPESA), through the one payout core."""
    return _wallet_payout(data, user, "MPESA")


def user_account_to_bank(data, user):
    """Legacy action: a payout from the user's own wallet (BANK), through the one payout core."""
    return _wallet_payout(data, user, "BANK")

    
def user_account_to_till(data, user):
    """Legacy action: a payout from the user's own wallet (TILL), through the one payout core."""
    return _wallet_payout(data, user, "TILL")


def user_account_to_paybill(data, user):
    """Legacy action: a payout from the user's own wallet (PAYBILL), through the one payout core."""
    return _wallet_payout(data, user, "PAYBILL")


def check_user_account_pin_status(user):
    """Legacy action CheckUserAccountPin: does the user's wallet profile have a PIN? (shared PIN code)"""
    from payments.utils.payout_core import _has_pin_from
    from payments.utils.wallet_pin_admin import PinError, _pin_call

    try:
        phone = _user_pin_phone(user)
        _message, result = _pin_call("CheckWalletPin", phone, None, f"{getattr(user, 'email', None) or user.pk} (own wallet)")
    except PinError as e:
        return e.errors, None
    known = _has_pin_from((result or {}).get("jambopay"))
    if known is None:
        return ["Pin status not established. Please try again"], None
    return [], "Pin is set" if known else "Pin is not set"
    
def set_user_account_pin(user, data):
    """Legacy action SetUserAccountPin {pin}: the user's first wallet PIN (shared PIN code)."""
    from payments.utils.wallet_pin_admin import PinError, _clean_pin, _pin_call

    try:
        phone = _user_pin_phone(user)
        _pin_call("SetWalletPin", phone, _clean_pin((data or {}).get("pin")), f"{getattr(user, 'email', None) or user.pk} (own wallet)")
    except PinError as e:
        return e.errors, None
    return [], "Pin is set successfully"
    

def change_user_account_pin(user, data):
    """
    Legacy action ChangeUserAccountPin {current_pin, new_pin}: the current PIN is checked first
    (/pin/validate, rate limited), then changed (/pin/update). Shared PIN code.
    """
    from payments.utils.wallet_pin_admin import PinError, _clean_pin, _pin_call

    data = data or {}
    if not str(data.get("current_pin") or "").strip():
        return ["Current pin is required"], None
    if not str(data.get("new_pin") or "").strip():
        return ["New pin is required"], None
    who = f"{getattr(user, 'email', None) or user.pk} (own wallet)"
    try:
        phone = _user_pin_phone(user)
        current, new_pin = _clean_pin(data.get("current_pin")), _clean_pin(data.get("new_pin"))
        if current == new_pin:
            return ["The new PIN must be different from the current one"], None
        try:
            _pin_call("ValidateWalletPin", phone, current, who)
        except PinError as e:
            if e.status == 429:
                raise
            return ["Your current PIN is not right"] + [m for m in e.errors if m], None
        _pin_call("UpdateWalletPin", phone, new_pin, who)
    except PinError as e:
        return e.errors, None
    return [], "Pin is changed successfully"


# ---------------------------------------------------------------- the one way these legacy actions pay out
#
# UserAccountToMpesa / ToAirtel / ToBank / ToTill / ToPaybill (payments/views.adminsPaymentsAPIView) keep
# their request fields, but now pay out exactly like a wallet payout, in two steps (no PINs):
#   1. the request: JamboPay SMSes the user an OTP. Reply: the wallet transaction (status AWAITING_PIN,
#      i.e. awaiting the OTP) or, for an older wallet account, {"status": "AWAITING_OTP", "otp_ref"};
#   2. {"otp", "transaction"} or {"otp", "otp_ref"}: released at /payout/authorize.
# The orderId comes from the reference register and the body is built by payments/utils/payout_core.py.

def _wallet_payout(data, user, channel):
    """Returns (errors, result) like the old functions."""
    from payments.models import UserWallets
    from payments.utils import payout_core, user_wallets

    data = data or {}
    otp = user_wallets.otp_value(data)
    # Step 2: the OTP releases what step 1 asked for.
    if otp and data.get("transaction"):
        try:
            tx = user_wallets.authorize_payout({"transaction": str(data.get("transaction")), "otp": otp}, user)
        except user_wallets.WalletError as e:
            return list(e.errors) or [str(e)], None
        return [], user_wallets.transaction_json(tx)
    if otp and data.get("otp_ref"):
        try:
            parked = user_wallets.finish_send(data.get("otp_ref"), otp, user, kind_check="account_payout")
        except user_wallets.WalletError as e:
            return list(e.errors) or [str(e)], None
        return [], {"ref": str(data.get("otp_ref")), "reference_number": parked["reference"], "status": "PENDING", "amount": parked["amount"]}
    try:
        amount = int(str(data.get("amount") or "0").split(".")[0])
    except (TypeError, ValueError):
        return ["Enter an amount"], None
    if amount < 10:
        return ["You can only send amounts from KES 10.00"], None
    narration = str(data.get("narration") or f"Payout to {channel.title()}")[:60]
    number = str(data.get("account_number") or "").strip()
    name, ref = f"{getattr(user, 'first_name', '') or ''} {getattr(user, 'last_name', '') or ''}".strip() or None, None

    if channel in ("MPESA", "AIRTEL"):
        telco, number = get_telco_by_phone_number(number.replace(" ", "").lstrip("+")) or (None, "")
        want = "MPESA" if channel == "MPESA" else "AIRTELMONEY"
        if telco != want:
            return [f"Enter a valid {'M-Pesa' if channel == 'MPESA' else 'Airtel Money'} number"], None
        kind = "MOBILE"
    elif channel == "BANK":
        ref = str(data.get("bank_code") or "").strip()
        if not number or not ref:
            return ["Enter the bank account number and bank code"], None
        name = str(data.get("account_reference") or "").strip() or name
        kind = "BANK"
    elif channel == "TILL":
        if not number.isdigit():
            return ["Enter a valid till number"], None
        kind = "TILL"
    else:  # PAYBILL: number = the account at the paybill, ref = the paybill number
        ref = str(data.get("paybill_number") or "").strip()
        if not ref.isdigit() or not number:
            return ["Enter the paybill number and the account number"], None
        kind = "PAYBILL"

    # The user's WaziPOS wallet: the normal two-step wallet payout (recorded in their history).
    if UserWallets.objects.filter(user=user, status=UserWallets.Status.ACTIVE).exclude(account_number=None).exists():
        try:
            tx = user_wallets.start_payout(user, amount, kind, number, ref, name, narration=narration)
        except user_wallets.WalletError as e:
            return list(e.errors) or [str(e)], None
        return [], user_wallets.transaction_json(tx)  # AWAITING_PIN = awaiting the OTP

    # An older wallet (UserAccounts) with no WaziPOS wallet yet: the same core, directly.
    account = UserAccounts.objects.filter(owner=user).first()
    if account is None or not account.account_number:
        return ["Open your WaziPOS wallet first"], None
    try:
        reference = payout_core.new_order_id(getattr(user, "entity", None), user, fallback_prefix="WZUA")
        psp_ref = payout_core.create(account.account_number, amount, kind, number, ref, reference, narration, name=name)
    except payout_core.PayoutError as e:
        return list(e.errors) or [str(e)], None
    except payout_core.PayoutUnreachable:
        return ["Could not reach JamboPay. Try again shortly."], None
    user_wallets.park_send(psp_ref, user, {"what": "account_payout", "kind": kind, "reference": reference, "amount": str(amount)})
    create_log("info", f"Wallet payout {reference}: KES {amount} {kind} from {account.account_number} by {user.pk} (awaiting OTP)")
    return [], {"status": "AWAITING_OTP", "otp_ref": psp_ref, "reference_number": reference, "amount": amount,
                "message": "Enter the OTP sent to your phone"}


def _user_pin_phone(user):
    """The phone of the user's own wallet profile (wallet_pin_admin.my_wallet_phone: WaziPOS wallet, else older account)."""
    from payments.utils.wallet_pin_admin import my_wallet_phone

    return my_wallet_phone(user)
