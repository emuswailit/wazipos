# payments/utils/user_wallets.py
#
# A person's own JamboPay wallet (payments.UserWallets): opened on request, at
# sign-up or later, by ANY signed-in user, with or without a business. It is
# theirs, separate from every entity payout account:
#
#   OpenMyWallet          KYC (name, phone, ID, date of birth, gender) -> JamboPay
#                         profile (if none) + a white-label wallet account
#   GetMyWallet           the wallet, its balance and recent transactions
#   TopUpMyWallet         STK push from a phone straight into the wallet
#   RequestWalletPayout   wallet -> mobile number / till / paybill / bank (one of
#                         their own payout accounts, or a number typed in)
#   AuthorizeWalletPayout the owner's JamboPay PIN releases the payout
#   RefreshWalletTransaction  ask JamboPay how a top-up / payout ended
#
# The money sits at JamboPay in the user's own account: WaziPOS never holds it
# and never moves it without the owner's PIN. The owner may also choose the
# wallet as their payout account (UserPayoutAccounts type WALLET), so the payout
# ledger pays their earnings into it (transfer_into_wallet).

import json
import uuid
from decimal import Decimal, InvalidOperation

import requests
from decouple import config
from django.utils import timezone

from core.phone_number_utils import get_telco_by_phone_number
from payments.models import UserPayoutAccounts, UserWallets, UserWalletTransactions
from utils.logging import create_log

MIN_TOPUP = Decimal("10")
MAX_TOPUP = Decimal("150000")
MIN_PAYOUT = Decimal("10")
PAYOUT_TYPES = {"MOBILE", "TILL", "PAYBILL", "BANK"}
ID_TYPES = {"NationalId", "Passport"}
DONE = {"SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID", "SETTLED"}
FAILED = {"FAILED", "FAILURE", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "REVERSED"}


class WalletError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.errors = errors or [message]


# ---------------------------------------------------------------- JamboPay calls

def _jambopay(method, path, *, json_body=None, form=None, params=None):
    """Call JamboPay with the shared cached token (one fresh sign-in on 401). Returns (status, body)."""
    from payments.utils.system_till import get_jambopay_token, invalidate_jambopay_token

    url = config("JAMBOPAY_BASE_URL") + path
    for attempt in (0, 1):
        error, token = get_jambopay_token(force=bool(attempt))
        if error:
            raise WalletError("Payments are unavailable just now", [error])
        headers = {"Authorization": f"Bearer {token}", "Accept": "*/*"}
        kwargs = {"headers": headers, "timeout": 30, "params": params}
        if json_body is not None:
            headers["Content-Type"] = "application/json"
            kwargs["data"] = json.dumps(json_body)
        elif form is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            kwargs["data"] = form
        try:
            res = requests.request(method, url, **kwargs)
        except Exception as e:
            create_log("error", f"JamboPay {path}: {e}")
            raise WalletError("Could not reach JamboPay. Try again shortly.")
        if res.status_code == 401 and not attempt:
            invalidate_jambopay_token()
            continue
        try:
            body = res.json() if res.content else {}
        except ValueError:
            body = {"message": res.text[:200]}
        return res.status_code, body
    return 401, {}


def _messages(body, fallback):
    msg = body.get("message") if isinstance(body, dict) else None
    if isinstance(msg, list):
        return [str(m) for m in msg] or [fallback]
    return [str(msg)] if msg else [fallback]


def _msisdn(phone):
    telco, msisdn = get_telco_by_phone_number(str(phone or "").replace(" ", "").lstrip("+")) or (None, "")
    return telco, msisdn


def _amount(value, low, high=None):
    try:
        amount = Decimal(str(value)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise WalletError("Enter an amount")
    if amount < low:
        raise WalletError(f"The least you can move is KES {low:,.0f}")
    if high is not None and amount > high:
        raise WalletError(f"The most you can load at once is KES {high:,.0f}")
    return amount


def _reference(prefix):
    return f"{prefix}{uuid.uuid4().hex[:16].upper()}"


# ---------------------------------------------------------------- opening

def wallet_of(user):
    return UserWallets.objects.filter(user=user).first()


def active_wallet(user):
    wallet = wallet_of(user)
    if not wallet or wallet.status != UserWallets.Status.ACTIVE or not wallet.account_number:
        raise WalletError("Open your WaziPOS wallet first")
    return wallet


def wallet_missing(user):
    """What the user still has to give before a wallet can be opened (field names)."""
    missing = []
    for field in ("first_name", "last_name", "phone", "identifier_type", "identifier_number", "date_of_birth", "gender"):
        if not getattr(user, field, None):
            missing.append(field)
    # Google / Facebook sign-ups: a national ID verified with IPRS (which also fills
    # names, gender and date of birth) — authentication/utils/iprs.py.
    from authentication.utils.iprs import is_social, is_verified

    if is_social(user) and not is_verified(user):
        missing.append("iprs")
    return missing


def open_wallet(data, user):
    """
    Open the caller's wallet. Missing KYC details may be sent in `data` and are saved
    on the user. Not one transaction: a refusal from JamboPay is kept on the wallet row.
    """
    wallet = UserWallets.objects.filter(user=user).first()
    if wallet and wallet.status == UserWallets.Status.ACTIVE and wallet.account_number:
        return wallet
    if wallet and wallet.status == UserWallets.Status.SUSPENDED:
        raise WalletError("Your wallet was suspended. Contact WaziPOS support.")

    # Fill in what the sign-up form left out.
    changed = []
    id_type = str(data.get("identifier_type") or "").strip()
    if id_type:
        if id_type not in ID_TYPES:
            raise WalletError("ID type must be a national ID or a passport")
        user.identifier_type = id_type
        changed.append("identifier_type")
    for field in ("identifier_number", "gender"):
        value = str(data.get(field) or "").strip()
        if value:
            setattr(user, field, value)
            changed.append(field)
    dob = str(data.get("date_of_birth") or "").strip()
    if dob:
        try:
            user.date_of_birth = timezone.datetime.strptime(dob[:10], "%Y-%m-%d").date()
        except ValueError:
            raise WalletError("Date of birth must be YYYY-MM-DD")
        changed.append("date_of_birth")
    if changed:
        user.save(update_fields=changed)

    labels = {"first_name": "first name", "last_name": "last name", "phone": "phone number", "identifier_type": "ID type",
              "identifier_number": "ID number", "date_of_birth": "date of birth", "gender": "gender",
              "iprs": "national ID verified with IPRS"}
    missing = wallet_missing(user)
    if "iprs" in missing:
        raise WalletError("Verify your phone and national ID (IPRS) before opening a wallet", ["IDENTITY_REQUIRED"])
    if missing:
        raise WalletError("Add your " + ", ".join(labels[m] for m in missing) + " to open a wallet")
    if not getattr(user, "phone_verified_at", None):
        raise WalletError("Confirm your phone number first: the wallet is opened on it")
    telco, msisdn = _msisdn(user.phone)
    if not msisdn:
        raise WalletError("Your phone number is not a valid Kenyan number")

    full_name = f"{user.first_name} {user.last_name}".strip()
    if wallet is None:
        wallet, _ = UserWallets.objects.get_or_create(user=user, defaults={"status": UserWallets.Status.FAILED})

    # 1. A JamboPay profile on this phone (one person, one profile).
    try:
        msisdn, profile_id, accounts = ensure_profile(user)
    except WalletError as e:
        wallet.note = "; ".join(e.errors)[:300]
        wallet.save(update_fields=["note", "updated"])
        raise
    if profile_id:
        wallet.profile_id = profile_id[:64]

    # 2. The person's own WaziPOS wallet account (reuse one JamboPay already holds under their name).
    try:
        account_no = open_account(msisdn, full_name, "WaziPOS wallet", accounts)
    except WalletError as e:
        wallet.note = "; ".join(e.errors)[:300]
        wallet.save(update_fields=["note", "profile_id", "updated"])
        raise

    wallet.account_number = account_no[:64]
    wallet.status = UserWallets.Status.ACTIVE
    wallet.note = None
    wallet.save()
    user.is_jp_profile_updated = True
    user.save(update_fields=["is_jp_profile_updated"])
    return wallet


# ---------------------------------------------------------------- JamboPay accounts (people and charities)

def ensure_profile(user):
    """
    The user's JamboPay profile on their confirmed phone, created from their KYC if
    missing. Returns (msisdn, new_profile_id | None, existing accounts listing).
    """
    missing = wallet_missing(user)
    if missing:
        raise WalletError("Complete the account holder's details first", [f"Missing: {', '.join(m.replace('_', ' ') for m in missing)}"])
    if not getattr(user, "phone_verified_at", None):
        raise WalletError("Confirm the phone number first: JamboPay accounts are opened on it")
    telco, msisdn = _msisdn(user.phone)
    if not msisdn:
        raise WalletError("The phone number is not a valid Kenyan number")
    status, accounts = _jambopay("GET", "/wallet/account", params={"phoneNumber": msisdn})
    if isinstance(accounts, dict) and "data" in accounts:
        return msisdn, None, accounts
    status, profile = _jambopay("POST", "/wallet/profile", form={
        "firstName": user.first_name,
        "lastName": user.last_name,
        "identityNumber": user.identifier_number,
        "identityType": user.identifier_type,
        "phoneNumber": msisdn,
        "gender": user.gender,
        "dateOfBirth": user.date_of_birth.strftime("%Y-%m-%dT00:00:00"),
        "county": getattr(getattr(user, "county", None), "title", None) or "N/A",
        "physicalAddress": "N/A",
        "email": user.email,
    })
    if not (isinstance(profile, dict) and profile.get("id")):
        raise WalletError("JamboPay did not accept the details", _messages(profile, "JamboPay did not accept the details"))
    return msisdn, str(profile["id"]), {}


def open_account(msisdn, name, description, accounts=None, account_type="Individual"):
    """A white-label JamboPay wallet account named `name` on this profile (reused if it exists). Returns its number."""
    for acct in (accounts or {}).get("data") or []:
        if str(acct.get("name") or "").strip().lower() == name.strip().lower() and acct.get("accountNo"):
            return str(acct["accountNo"])
    status, created = _jambopay("POST", "/wallet/account", json_body={
        "currency": "KES",
        "phoneNumber": msisdn,
        "name": name,
        "description": description,
        "accountNo": config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"),
        "accountType": account_type,
    })
    if not (isinstance(created, dict) and created.get("accountNo")):
        raise WalletError("JamboPay did not open the account", _messages(created, "JamboPay did not open the account"))
    return str(created["accountNo"])


def account_balance(account_no):
    """Available balance of any JamboPay wallet account, or None when it could not be read."""
    try:
        status, body = _jambopay("POST", "/wallet/balance", json_body={"accountNo": account_no})
    except WalletError:
        return None
    for key in ("availableBalance", "available", "balance", "currentBalance", "amount"):
        if isinstance(body, dict) and body.get(key) is not None:
            try:
                return Decimal(str(body[key]))
            except (InvalidOperation, ValueError):
                return None
    return None


# Every destination JamboPay can pay out to from a wallet.
SEND_TYPES = {"MOBILE", "TILL", "PAYBILL", "BANK", "WALLET"}


def send_from_account(account_from, amount, kind, number, ref, reference, narration):
    """
    Ask JamboPay to move money out of `account_from` (a wallet): MOBILE / TILL /
    PAYBILL / BANK through /payout, WALLET (another JamboPay wallet) through a
    wallet transfer. Both wait for the account holder's PIN (authorize_send).
    Returns JamboPay's ref.
    """
    from payments.utils.collection import jambopay_callback_url

    if kind == "WALLET":
        status, body = _jambopay("POST", "/wallet/transaction/transfer", json_body={
            "amount": int(amount),
            "accountFrom": account_from,
            "accountTo": number,
            "orderId": reference,
            "callbackUrl": jambopay_callback_url(),
            "narration": narration[:60],
            "verificationType": "PIN",
        })
    else:
        pay_to = {
            "MOBILE": ("MOMO_B2C", {"accountRef": number, "accountNumber": number}),
            "TILL": ("MOMO_B2B", {"accountNumber": number}),
            # Same shape as the payout ledger (payments/utils/order_payouts._payload).
            "PAYBILL": ("MOMO_B2B", {"accountRef": ref or number, "accountNumber": number}),
            "BANK": ("BANK", {"accountRef": number, "accountNumber": number, "bankCode": ref}),
        }[kind]
        status, body = _jambopay("POST", "/payout", json_body={
            "amount": int(amount),
            "accountFrom": account_from,
            "orderId": reference,
            "provider": pay_to[0],
            "payTo": pay_to[1],
            "callBackUrl": jambopay_callback_url(),
            "narration": narration[:60],
            "verificationType": "PIN",
        })
    if not (isinstance(body, dict) and body.get("ref")):
        raise WalletError("Not started", _messages(body, "JamboPay did not accept it"))
    return str(body["ref"])


def authorize_send(kind, psp_reference, pin):
    """Release a send with the account holder's JamboPay PIN."""
    pin = str(pin or "").strip()
    if not pin.isdigit():
        raise WalletError("Enter the wallet PIN")
    path = "/wallet/transaction/authorize" if kind == "WALLET" else "/payout/authorize"
    status, body = _jambopay("POST", path, json_body={"otp": pin, "ref": psp_reference, "verificationType": "PIN"})
    if status >= 400 or (isinstance(body, dict) and body.get("message") and not body.get("ref") and not body.get("status")):
        raise WalletError("Not authorised", _messages(body, "Wrong PIN, or JamboPay refused it"))
    return body


def check_wallet_number(number):
    """A JamboPay wallet account number to pay into (digits / letters, no spaces)."""
    number = str(number or "").strip().replace(" ", "")
    if len(number) < 6 or not number.isalnum():
        raise WalletError("Enter the JamboPay wallet account number")
    return number


# ---------------------------------------------------------------- balance

def balance(wallet):
    """{"available": Decimal | None, "raw": {...}} — None when JamboPay could not be asked."""
    try:
        status, body = _jambopay("POST", "/wallet/balance", json_body={"accountNo": wallet.account_number})
    except WalletError:
        return {"available": None}
    for key in ("availableBalance", "available", "balance", "currentBalance", "amount"):
        if isinstance(body, dict) and body.get(key) is not None:
            try:
                return {"available": Decimal(str(body[key]))}
            except (InvalidOperation, ValueError):
                break
    return {"available": None}


# ---------------------------------------------------------------- top-ups

def top_up(data, user):
    wallet = active_wallet(user)
    amount = _amount(data.get("amount"), MIN_TOPUP, MAX_TOPUP)
    phone = str(data.get("phone") or user.phone or "").strip()
    telco, msisdn = _msisdn(phone)
    if not telco:
        raise WalletError("Pay from a Safaricom or Airtel number")

    from payments.utils.system_till import push_to_account

    reference = _reference("WZWT")
    errors, result, _ = push_to_account(wallet.account_number, reference, amount, msisdn, "WALLET TOPUP")
    if errors:
        raise WalletError("Top-up not started", errors)
    return UserWalletTransactions.objects.create(
        wallet=wallet, kind=UserWalletTransactions.Kind.TOPUP, amount=amount,
        status=UserWalletTransactions.Status.PENDING, reference_number=reference,
        psp_reference=str(result.get("ref") or "")[:120] or None, phone=msisdn,
        note=f"Check {msisdn} and enter your {'M-Pesa' if telco == 'MPESA' else 'Airtel Money'} PIN",
    )


# ---------------------------------------------------------------- payouts

def _destination(data, user):
    """(type, number, ref, name) from a saved payout account of the user, or one typed in."""
    saved_id = str(data.get("payout_account") or "").strip()
    if saved_id:
        acct = UserPayoutAccounts.objects.filter(id=saved_id, user=user).select_related("account_entity").first()
        if not acct:
            raise WalletError("Payout account does not exist")
        kind = acct.account_type.upper()
        if kind not in PAYOUT_TYPES:
            raise WalletError("Pick a mobile number, till, paybill or bank account")
        ref = acct.business_number if kind == "PAYBILL" else acct.account_code if kind == "BANK" else None
        return kind, acct.account_number, ref, acct.account_name

    kind = str(data.get("account_type") or "MOBILE").upper()
    number = str(data.get("account_number") or "").strip()
    if kind == "MOBILE":
        telco, msisdn = _msisdn(number or user.phone)
        if not telco:
            raise WalletError("Enter a Safaricom or Airtel number")
        return kind, msisdn, None, str(data.get("account_name") or "").strip() or None
    if kind == "TILL":
        if not number.isdigit():
            raise WalletError("Enter the till number")
        return kind, number, None, str(data.get("account_name") or "").strip() or None
    if kind == "PAYBILL":
        paybill = str(data.get("business_number") or "").strip()
        if not paybill.isdigit() or not number:
            raise WalletError("Enter the paybill number and the account number")
        return kind, number, paybill, str(data.get("account_name") or "").strip() or None
    if kind == "WALLET":
        return kind, check_wallet_number(number), None, str(data.get("account_name") or "").strip() or None
    if kind == "BANK":
        raise WalletError("Add the bank account to your payout accounts first, then pick it")
    raise WalletError("Pick a mobile number, till, paybill, bank account or JamboPay wallet")


def request_payout(data, user):
    """Step 1: ask JamboPay to pay out of the wallet. The owner then authorises it with their PIN."""
    amount = _amount(data.get("amount"), MIN_PAYOUT)
    kind, number, ref, name = _destination(data, user)
    return start_payout(user, amount, kind, number, ref, name)


def start_payout(user, amount, kind, number, ref, name, narration="WaziPOS wallet payout", note="Enter your wallet PIN to send it"):
    """
    Ask JamboPay to pay `amount` out of the user's wallet to a fixed destination
    (also used for member payments to a sacco: its own payout account). Returns
    the AWAITING_PIN transaction; AuthorizeWalletPayout releases it.
    """
    wallet = active_wallet(user)
    amount = _amount(amount, MIN_PAYOUT)
    if kind not in SEND_TYPES:
        raise WalletError("That account can't be paid from a wallet")
    if kind == "WALLET" and str(number) == str(wallet.account_number):
        raise WalletError("That is your own wallet")
    reference = _reference("WZWP")
    try:
        psp_ref = send_from_account(wallet.account_number, amount, kind, number, ref, reference, narration)
    except WalletError as e:
        raise WalletError("Payout not started", e.errors)
    return UserWalletTransactions.objects.create(
        wallet=wallet, kind=UserWalletTransactions.Kind.PAYOUT, amount=amount,
        status=UserWalletTransactions.Status.AWAITING_PIN, reference_number=reference,
        psp_reference=psp_ref[:120], destination_type=kind, destination_number=number,
        destination_ref=ref, destination_name=name, note=note,
    )


def authorize_payout(data, user):
    """Step 2: the owner's JamboPay wallet PIN releases the payout."""
    tx = _own_transaction(data, user)
    if tx.kind != UserWalletTransactions.Kind.PAYOUT or tx.status != UserWalletTransactions.Status.AWAITING_PIN:
        raise WalletError("This payout is not waiting for a PIN")
    try:
        authorize_send(tx.destination_type, tx.psp_reference, data.get("pin"))
    except WalletError as e:
        raise WalletError("Payout not authorised", e.errors)
    tx.status = UserWalletTransactions.Status.PENDING
    tx.note = "Sent — waiting for confirmation"
    tx.save(update_fields=["status", "note", "updated"])
    return tx


def cancel_payout(data, user):
    """Drop a payout the owner never authorised (no money moved)."""
    tx = _own_transaction(data, user)
    if tx.status != UserWalletTransactions.Status.AWAITING_PIN:
        raise WalletError("Only a payout still waiting for your PIN can be cancelled")
    tx.status = UserWalletTransactions.Status.FAILED
    tx.note = "Cancelled before it was authorised"
    tx.save(update_fields=["status", "note", "updated"])
    return tx


# ---------------------------------------------------------------- status

def _own_transaction(data, user):
    tx = UserWalletTransactions.objects.select_related("wallet").filter(id=str(data.get("transaction") or ""), wallet__user=user).first()
    if not tx:
        raise WalletError("Transaction does not exist")
    return tx


def refresh(tx):
    """Ask JamboPay how a PENDING top-up / payout ended."""
    if tx.status != UserWalletTransactions.Status.PENDING:
        return tx
    from payments.utils.system_till import fetch_transaction

    state = fetch_transaction(tx.reference_number)
    status = str((state or {}).get("status") or "").upper()
    if status in DONE:
        tx.status, tx.note = UserWalletTransactions.Status.SUCCESS, None
    elif status in FAILED:
        tx.status, tx.note = UserWalletTransactions.Status.FAILED, str((state or {}).get("description") or status.title())[:300]
    elif tx.created < timezone.now() - timezone.timedelta(minutes=30) and tx.kind == UserWalletTransactions.Kind.TOPUP:
        tx.status, tx.note = UserWalletTransactions.Status.FAILED, "Not paid in time"
    else:
        return tx
    tx.save(update_fields=["status", "note", "updated"])
    return tx


def refresh_transaction(data, user):
    return refresh(_own_transaction(data, user))


def _identity_required(user):
    from authentication.utils.iprs import identity_gate, is_social

    return bool(is_social(user) and identity_gate(user, allow_passport=False))


def my_wallet(user, with_balance=True):
    """Everything the My Wallet screen shows."""
    wallet = wallet_of(user)
    out = {
        "wallet": None,
        "missing": wallet_missing(user),
        # Google / Facebook sign-ups complete the identity gate first (CompleteMyIdentity).
        "identity_required": _identity_required(user),
        "phone_verified": bool(getattr(user, "phone_verified_at", None)),
        "balance": None,
        "transactions": [],
        "uses_as_payout_account": False,
    }
    if not wallet:
        return out
    out["wallet"] = {
        "id": str(wallet.id), "account_number": wallet.account_number, "status": wallet.status,
        "note": wallet.note, "currency": wallet.currency, "created": wallet.created.isoformat(),
    }
    if wallet.status != UserWallets.Status.ACTIVE:
        return out
    txs = list(wallet.transactions.all()[:50])
    for tx in [t for t in txs if t.status == UserWalletTransactions.Status.PENDING][:5]:
        refresh(tx)
    out["transactions"] = [transaction_json(t) for t in txs]
    if with_balance:
        bal = balance(wallet)["available"]
        out["balance"] = str(bal) if bal is not None else None
    out["uses_as_payout_account"] = UserPayoutAccounts.objects.filter(
        user=user, account_type="WALLET", account_number=wallet.account_number, is_active="true",
    ).exists()
    return out


def transaction_json(tx):
    return {
        "id": str(tx.id), "kind": tx.kind, "amount": str(tx.amount), "status": tx.status,
        "reference_number": tx.reference_number, "phone": tx.phone,
        "destination_type": tx.destination_type, "destination_number": tx.destination_number,
        "destination_ref": tx.destination_ref, "destination_name": tx.destination_name,
        "note": tx.note, "created": tx.created.isoformat(), "updated": tx.updated.isoformat(),
    }


# ---------------------------------------------------------------- the payout ledger paying INTO a wallet

def transfer_into_wallet(account_to, amount, reference, narration):
    """
    Wallet-to-wallet transfer from the WaziPOS collection account into a user's
    wallet (their payout account is their wallet). JamboPay asks for the paying
    account's PIN, so this runs only when JAMBOPAY_COLLECTION_PIN is set;
    otherwise returns None and the payout stays for a person to pay.
    Returns JamboPay's body (with "ref" when accepted) or None.
    """
    pin = str(config("JAMBOPAY_COLLECTION_PIN", default="") or "").strip()
    if not pin:
        return None
    from payments.utils.collection import collection_account, jambopay_callback_url

    status, body = _jambopay("POST", "/wallet/transaction/transfer", json_body={
        "amount": int(amount),
        "accountFrom": collection_account(),
        "accountTo": account_to,
        "orderId": reference,
        "callbackUrl": jambopay_callback_url(),
        "narration": narration[:60],
        "verificationType": "PIN",
    })
    if not (isinstance(body, dict) and body.get("ref")):
        return body if isinstance(body, dict) else {"message": "Transfer not accepted"}
    status, auth = _jambopay("POST", "/wallet/transaction/authorize", json_body={"otp": pin, "ref": body["ref"], "verificationType": "PIN"})
    if status >= 400:
        return {"message": _messages(auth, "Transfer not authorised")[0]}
    return body
