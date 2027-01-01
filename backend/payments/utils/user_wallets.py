# payments/utils/user_wallets.py
#
# A person's own JamboPay wallet (payments.JambopayAccounts kind PERSONAL — one active wallet per
# person, crew members included): opened on request, at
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
from payments.models import JambopayAccounts, UserPayoutAccounts, UserWalletTransactions
from utils.logging import create_log

MIN_TOPUP = Decimal("10")
MAX_TOPUP = Decimal("150000")
MIN_PAYOUT = Decimal("10")
PAYOUT_TYPES = {"MOBILE", "TILL", "PAYBILL", "BANK"}
ID_TYPES = {"NationalId", "Passport"}
DONE = {"SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID", "SETTLED"}
FAILED = {"FAILED", "FAILURE", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "REVERSED"}


class WalletError(Exception):
    def __init__(self, message, errors=None, raw=None):
        super().__init__(message)
        self.errors = errors or [message]
        self.raw = raw  # JamboPay's exact reply, when there was one (payout_core.raw_reply)


# ---------------------------------------------------------------- JamboPay calls

class WalletUnclear(WalletError):
    """JamboPay didn't say whether the money moved. It must not be sent again until that is known."""


def _jambopay(method, path, *, json_body=None, form=None, params=None):
    """Call JamboPay through the shared client (token, rate limit, cool-down). Returns (status, body)."""
    from intergrations.jambopay import client as jambopay

    headers = {"Accept": "*/*"}
    kwargs = {"headers": headers, "timeout": 30, "params": params}
    if json_body is not None:
        headers["Content-Type"] = "application/json"
        kwargs["data"] = json.dumps(json_body)
    elif form is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        kwargs["data"] = form
    try:
        res = jambopay.request(method, path, **kwargs)
    except Exception as e:
        create_log("error", f"JamboPay {path}: {e}")
        raise WalletError("Could not reach JamboPay. Try again shortly.")
    try:
        body = res.json() if res.content else {}
    except ValueError:
        body = {"message": res.text[:200]}
    if res.status_code in (429, 503) and not body:
        raise WalletError("Payments are unavailable just now")
    return res.status_code, body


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
    """The person's wallet (JambopayAccounts kind PERSONAL, any status but DISCONNECTED), or None."""
    return JambopayAccounts.personal(user) if getattr(user, "pk", None) else None


def checkout_wallet(phone=None, user=None):
    """
    (errors, account number) of the WaziPOS wallet a wallet checkout debits, from our own records
    only (JamboPay is never asked which accounts a phone holds): the usable PERSONAL wallet opened
    on `phone`, else, with no phone given, the payer's own. JamboPay still sends its one-time code
    to the wallet's phone before any money moves.
    """
    from authentication.pii import phone_hash

    wallet = None
    if phone:
        _t, msisdn = _msisdn(phone)
        h = phone_hash(msisdn or phone)
        if h:
            wallet = JambopayAccounts.objects.filter(kind="PERSONAL", phone_hash=h, status__in=JambopayAccounts.USABLE).exclude(account_number__isnull=True).exclude(account_number="").first()
        if wallet is None:
            return [f"No WaziPOS wallet is open on {phone}. Open one under Profile → My wallet, or pay by M-Pesa."], None
    else:
        wallet = wallet_of(user)
        if wallet is None or wallet.status not in USABLE or not wallet.account_number:
            return ["Open your WaziPOS wallet first (Profile → My wallet), or pay by M-Pesa."], None
    return [], wallet.account_number


def record_wallet(user, number, name=None, phone=None, currency="KES"):
    """
    A JamboPay wallet opened for the person elsewhere (sign-up, USSD, crew onboarding): recorded as
    THEIR wallet (JambopayAccounts kind PERSONAL). One active wallet per person: if they already
    have one with an account number, that one stays and is returned. Returns the row, or None.
    """
    number = str(number or "").strip()[:64]
    if not user or not number:
        return None
    other = JambopayAccounts.objects.filter(account_number=number).first()
    if other is not None:
        return other if other.kind == JambopayAccounts.Kind.PERSONAL and other.holder_id == user.pk else None
    wallet = _new_wallet(user)
    if wallet is None:
        return None
    if wallet.account_number and wallet.status in USABLE:
        return wallet
    wallet.account_number = number
    wallet.account_name = (name or f"{user.first_name} {user.last_name}".strip())[:256] or None
    wallet.phone = phone or wallet.phone or user.phone
    wallet.currency = (currency or "KES")[:8]
    wallet.status = JambopayAccounts.Status.ACTIVE
    wallet.note = None
    wallet.save()
    return wallet


def _new_wallet(user):
    """The person's wallet row, made (FAILED until JamboPay opens it) if they have none."""
    from django.db import IntegrityError, transaction

    wallet = wallet_of(user)
    if wallet is not None:
        return wallet
    try:
        with transaction.atomic():
            return JambopayAccounts.objects.create(kind=JambopayAccounts.Kind.PERSONAL, holder=user,
                                                   status=JambopayAccounts.Status.FAILED)
    except IntegrityError:
        return wallet_of(user)


USABLE = JambopayAccounts.USABLE


def active_wallet(user):
    wallet = wallet_of(user)
    if not wallet or wallet.status not in USABLE or not wallet.account_number:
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


KYC_LABELS = {"first_name": "first name", "last_name": "last name", "phone": "phone number", "identifier_type": "ID type",
              "identifier_number": "ID number", "date_of_birth": "date of birth", "gender": "gender",
              "iprs": "ID or passport number with photos"}


def save_kyc(data, user):
    """Save the KYC details the sign-up form left out (ID type/number, date of birth, gender) from `data`."""
    changed = []
    id_type = str(data.get("identifier_type") or "").strip()
    if id_type:
        from authentication.utils.iprs import NATIONAL_ID_ONLY, accepted_id_types

        if id_type not in accepted_id_types():
            raise WalletError(NATIONAL_ID_ONLY if id_type == "Passport" else "ID type must be a national ID")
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


def require_kyc(user, purpose, skip_phone=False):
    """Refuse, in plain words, when the person's KYC is still incomplete."""
    missing = [m for m in wallet_missing(user) if not (skip_phone and m == "phone")]
    if "iprs" in missing:
        raise WalletError(f"Confirm your phone and add your ID or passport with photos before you {purpose}", ["IDENTITY_REQUIRED"])
    if missing:
        raise WalletError("Add your " + ", ".join(KYC_LABELS[m] for m in missing) + f" to {purpose}")


def _chosen_phone(data, user):
    """
    The number to open the wallet on: "primary" / empty = the account phone, or the
    id of one of the person's CONFIRMED additional phones (authentication.UserPhones).
    Returns the normalized number for an additional phone, None for the account phone.
    """
    choice = str(data.get("wallet_phone") or "").strip()
    if not choice or choice == "primary":
        return None
    from authentication.utils.extra_phones import PhoneError, confirmed_phone

    try:
        return confirmed_phone(user, choice)
    except PhoneError as e:
        raise WalletError(str(e))


def open_wallet(data, user):
    """
    Open the caller's wallet. Missing KYC details may be sent in `data` and are saved
    on the user. Not one transaction: a refusal from JamboPay is kept on the wallet row.
    `wallet_phone`: open it on one of the person's confirmed additional phones instead
    of the account phone (see _chosen_phone).
    """
    wallet = wallet_of(user)
    if wallet and wallet.status in USABLE and wallet.account_number:
        return wallet
    if wallet and wallet.status == JambopayAccounts.Status.SUSPENDED:
        raise WalletError("Your wallet was suspended. Contact WaziPOS support.")

    save_kyc(data, user)
    extra_msisdn = _chosen_phone(data, user)
    # Only identity (IPRS) and a phone are needed up front. Date of birth, gender and ID are
    # needed only for a NEW JamboPay profile: if the phone already has one, the wallet opens
    # on it without them (ensure_profile / open_account ask for them only if JamboPay refuses).
    missing = [m for m in wallet_missing(user) if m in ("iprs", "phone") and not (extra_msisdn and m == "phone")]
    if missing:
        require_kyc(user, "open a wallet", skip_phone=bool(extra_msisdn))
    if not extra_msisdn and not getattr(user, "phone_verified_at", None):
        raise WalletError("Confirm your phone number first: the wallet is opened on it")
    telco, msisdn = _msisdn(extra_msisdn or user.phone)
    if not telco:
        raise WalletError("Open the wallet on a Safaricom or Airtel number")

    full_name = f"{user.first_name} {user.last_name}".strip()
    if wallet is None:
        wallet = _new_wallet(user)

    # 1. A JamboPay profile on this phone (one person, one profile).
    try:
        msisdn, profile_id, profile_errors = ensure_profile(user, msisdn=extra_msisdn) if extra_msisdn else ensure_profile(user)
    except WalletError as e:
        wallet.note = "; ".join(e.errors)[:300]
        wallet.save(update_fields=["note", "updated"])
        raise
    if profile_id:
        wallet.profile_id = profile_id[:64]

    # 2. The person's own WaziPOS wallet account: always a new one (JamboPay's listing is never read).
    try:
        account_no = open_account(msisdn, full_name, "WaziPOS wallet", profile_errors)
    except WalletError as e:
        wallet.note = "; ".join(e.errors)[:300]
        wallet.save(update_fields=["note", "profile_id", "updated"])
        raise

    wallet.account_number = account_no[:64]
    wallet.phone = msisdn
    wallet.status = JambopayAccounts.Status.ACTIVE
    wallet.note = None
    wallet.save()
    user.is_jp_profile_updated = True
    user.save(update_fields=["is_jp_profile_updated"])
    if extra_msisdn:
        from authentication.utils.extra_phones import confirmed_row, log

        try:
            log(user, confirmed_row(user, str(data.get("wallet_phone"))), "WALLET_OPENED", f"wallet {wallet.account_number}")
        except Exception as e:
            create_log("error", f"Wallet-phone log for user {user.id}: {e}")
    return wallet


# ---------------------------------------------------------------- JamboPay accounts (people and charities)

def _exists_reply(errors):
    """JamboPay refused a new profile because this phone already has one under the current tenancy."""
    text = " ".join(str(e) for e in (errors or [])).lower()
    return any(s in text for s in ("exist", "already", "duplicate", "registered"))


def ensure_profile(user, msisdn=None):
    """
    The user's JamboPay profile on their confirmed phone, under the CURRENT tenancy (the JamboPay
    client in backend/.env). JamboPay itself is asked to create it every time: our own records can
    point at a profile under an older tenancy, which the current one doesn't have. If JamboPay says
    the profile already exists, nothing more is needed: open_account then opens the wallet on it
    under the current white-label account. Returns (msisdn, new_profile_id | None, profile_errors):
    profile_errors is kept for open_account, reported only if the account can't be opened either.
    `msisdn`: use this mobile-money number instead (a business collection wallet's administrator,
    already verified with IPRS — entity_wallets.py).
    """
    missing = [m for m in wallet_missing(user) if not (msisdn and m == "phone")]
    if "iprs" in missing:
        raise WalletError("Confirm the phone and add the ID or passport with photos first", ["IDENTITY_REQUIRED"])
    if "phone" in missing:
        raise WalletError("Complete the account holder's details first", ["Missing: phone"])
    if msisdn:
        telco, msisdn = _msisdn(msisdn)
        if not telco:
            raise WalletError("Enter a Safaricom or Airtel mobile-money number")
    else:
        if not getattr(user, "phone_verified_at", None):
            raise WalletError("Confirm the phone number first: JamboPay accounts are opened on it")
        telco, msisdn = _msisdn(user.phone)
    if not msisdn:
        raise WalletError("The phone number is not a valid Kenyan number")
    if missing:
        # Not enough details for a NEW profile. The phone may already hold one (opened outside
        # WaziPOS, e.g. the WAZI POS profile): skip the profile and let open_account try on it.
        # The details are asked for only if JamboPay refuses the account too.
        return msisdn, None, ["Add your " + ", ".join(KYC_LABELS[m] for m in missing) + " to open the wallet"]
    try:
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
    except WalletError as e:
        return msisdn, None, list(e.errors)  # the profile may exist already: still try the account
    if isinstance(profile, dict) and profile.get("id"):
        return msisdn, str(profile["id"]), []
    errors = _messages(profile, "JamboPay did not accept the details")
    if _exists_reply(errors):
        create_log("info", f"JamboPay profile already exists for user {user.pk}: opening the wallet on it ({'; '.join(errors)[:150]})")
        return msisdn, None, []  # already there: just open the wallet on it
    return msisdn, None, errors


def open_account(msisdn, name, description, profile_errors=None, account_type="Individual"):
    """
    Open a NEW white-label JamboPay wallet account named `name` on this phone's profile and return
    its number. Standard for everyone (people, businesses, charities, vehicles). Nothing is looked
    up or reused: if JamboPay refuses the name, it is tried once more as "<name> - WaziPOS".
    `profile_errors`: ensure_profile's refusal, reported if the account can't be opened either.
    """
    created = None
    for candidate in (name, f"{name} - WaziPOS"[:120]):
        status, created = _jambopay("POST", "/wallet/account", json_body={
            "currency": "KES",
            "phoneNumber": msisdn,
            "name": candidate,
            "description": description,
            "accountNo": config("WAZIPOS_JAMBOPAY_WHITELABEL_ACCOUNT"),
            "accountType": account_type,
        })
        if isinstance(created, dict) and created.get("accountNo"):
            return str(created["accountNo"])
    if profile_errors:
        errors = list(profile_errors)
        # Missing details for a new profile: say exactly what to add.
        raise WalletError(errors[0] if str(errors[0]).startswith("Add your") else "JamboPay did not accept the details", errors)
    raise WalletError("JamboPay did not open the account", _messages(created, "JamboPay did not open the account"))


# ---------------------------------------------------------------- wallets JamboPay won't pay out of

REOPEN_MESSAGE = (
    "This wallet was opened under an older WaziPOS JamboPay setup and JamboPay has refused a payout from it before. "
    "You can still pay out; if JamboPay keeps refusing, reopen it to get a new wallet that you fully control."
)
REOPEN_CODE = "WALLET_REOPEN"
REOPEN_HINT = "If JamboPay keeps refusing, reopen your wallet (My Wallet → Reopen wallet) to get a new one."


def source_refused(errors):
    """JamboPay refused to debit the wallet itself (a permission problem, not the payee's details)."""
    text = " ".join(str(e) for e in (errors or [])).lower()
    return any(s in text for s in ("not allowed to transact", "not authorized to transact", "not authorised to transact"))


def flag_reopen(wallet, errors=None):
    """Mark the wallet as needing reopening (payouts into it then fall back to the payout account)."""
    if wallet is None or wallet.status == JambopayAccounts.Status.REOPEN:
        return
    wallet.status = JambopayAccounts.Status.REOPEN
    wallet.note = f"JamboPay refused a payout from {wallet.account_number}: needs reopening"[:300]
    wallet.save(update_fields=["status", "note", "updated"])
    create_log("warning", f"Wallet {wallet.account_number} of user {wallet.holder_id} flagged for reopening: {'; '.join(map(str, errors or []))[:200]}")


def reopen_wallet(data, user):
    """
    ReopenMyWallet: a wallet JamboPay won't pay out of gets a NEW account under our white-label
    account, on the same number. The user's WALLET payout accounts move to the new number. Money left
    in the old account can only be moved by JamboPay support (the old number is kept in the note).
    """
    wallet = wallet_of(user)
    if wallet is None or wallet.status != JambopayAccounts.Status.REOPEN:
        raise WalletError("Your wallet doesn't need reopening")
    old = wallet.account_number
    phone = wallet.phone or user.phone
    # A new JamboPay account needs full KYC; details missing since sign-up are sent with the request.
    save_kyc(data, user)
    require_kyc(user, "reopen your wallet", skip_phone=bool(wallet.phone and wallet.phone != user.phone))
    try:
        msisdn, profile_id, profile_errors = ensure_profile(user, msisdn=phone) if wallet.phone and wallet.phone != user.phone else ensure_profile(user)
        number = open_account(msisdn, f"{user.first_name} {user.last_name}".strip(), "WaziPOS wallet", profile_errors)
    except WalletError as e:
        wallet.note = f"Reopening failed: {'; '.join(e.errors)}"[:300]
        wallet.save(update_fields=["note", "updated"])
        raise
    if number == old:
        raise WalletError("JamboPay returned the same account. Contact WaziPOS support.")
    if profile_id:
        wallet.profile_id = profile_id[:64]
    wallet.account_number = number[:64]
    wallet.phone = msisdn
    wallet.status = JambopayAccounts.Status.ACTIVE
    wallet.note = f"Reopened; old account {old} (older JamboPay setup) — money left there needs JamboPay support"[:300]
    wallet.save()
    UserPayoutAccounts.objects.filter(user=user, account_type="WALLET", account_number=old).update(account_number=number)
    create_log("info", f"Wallet of user {user.pk} reopened: {old} -> {number}")
    return wallet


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


def send_from_account(account_from, amount, kind, number, ref, reference, narration, holder_phone=None, name=None):
    """
    Ask JamboPay to move money out of `account_from` (a wallet). JamboPay SMSes an OTP to the
    account holder's phone and holds the money until authorize_send(kind, ref, otp). Built by the
    one payout core (payments/utils/payout_core.py). `holder_phone` is kept for callers; no PIN
    is needed any more. Returns JamboPay's ref.
    """
    from payments.utils import payout_core

    try:
        return payout_core.create(account_from, amount, kind, number, ref, reference, narration, name=name)
    except payout_core.PayoutError as e:
        raise WalletError(str(e), e.errors, raw=e.raw)
    except payout_core.PayoutUnreachable:
        raise WalletError("Could not reach JamboPay. Try again shortly.")


def authorize_send(kind, psp_reference, otp):
    """
    Release a send from a person's / charity's / vehicle's wallet with the OTP JamboPay SMSed to
    the holder (payments/utils/payout_core.authorize, verification OTP). Never the till's PIN.
    """
    from payments.utils import payout_core

    try:
        return payout_core.authorize(psp_reference, otp, kind=kind, verification="OTP")
    except payout_core.PayoutError as e:
        raise WalletError(str(e), e.errors, raw=e.raw)
    except payout_core.PayoutUnreachable:
        raise WalletUnclear("JamboPay didn't confirm whether this was sent. Check that it hasn't gone through before you send it again.")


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
    phone = str(data.get("phone") or wallet.phone or user.phone or "").strip()
    telco, msisdn = _msisdn(phone)
    if not telco:
        raise WalletError("Pay from a Safaricom or Airtel number")

    from payments.utils.system_till import push_to_account

    reference = _reference("WZWT")
    errors, result, _ = push_to_account(wallet.account_number, reference, amount, msisdn, "WALLET TOPUP", top_up=True)
    if errors:
        raise WalletError("Top-up not started", errors)
    return UserWalletTransactions.objects.create(
        wallet=wallet, kind=UserWalletTransactions.Kind.TOPUP, amount=amount,
        status=UserWalletTransactions.Status.PENDING, reference_number=reference,
        psp_reference=str(result.get("ref") or "")[:120] or None, phone=msisdn,
        note=f"Check {msisdn} and enter your {'M-Pesa' if telco == 'MPESA' else 'Airtel Money'} PIN",
    )


# ---------------------------------------------------------------- money from other people

MAX_ASKS = 20  # payment requests to other people's phones, a day


def ask_payment(data, user):
    """AskWalletPayment {phone, amount, reason?} ("Get paid"): an M-Pesa / Airtel prompt on somebody else's phone; what they
    pay lands in the caller's own wallet."""
    wallet = active_wallet(user)
    amount = _amount(data.get("amount"), MIN_TOPUP, MAX_TOPUP)
    telco, msisdn = _msisdn(str(data.get("phone") or "").strip())
    if not telco:
        raise WalletError("Enter the payer's Safaricom or Airtel number")
    T = UserWalletTransactions
    recent = T.objects.filter(wallet=wallet, kind=T.Kind.RECEIVED, destination_type="ASKED")
    if recent.filter(created__gte=timezone.now() - timezone.timedelta(days=1)).count() >= MAX_ASKS:
        raise WalletError("You have sent many payment requests today. Try again tomorrow, or share your wallet number.")
    if any(t.phone == msisdn for t in recent.filter(status=T.Status.PENDING, created__gte=timezone.now() - timezone.timedelta(minutes=2))):
        raise WalletError("That phone was just asked. Wait two minutes before asking again.")
    from payments.utils.system_till import push_to_account

    reason = " ".join(str(data.get("reason") or "").split())[:80]
    # Saved before JamboPay is asked: if its answer is lost, they may still pay.
    tx = T.objects.create(
        wallet=wallet, kind=T.Kind.RECEIVED, amount=amount, status=T.Status.PENDING, reference_number=_reference("WZGP"), phone=msisdn,
        destination_type="ASKED", destination_name=reason or None, note=f"Waiting for {msisdn} to pay",
    )
    errors, result, _ = push_to_account(wallet.account_number, tx.reference_number, amount, msisdn, (reason or "WALLET PAYMENT")[:40], top_up=True)
    if errors:
        from intergrations.jambopay.client import CHECKOUT_UNCONFIRMED

        if CHECKOUT_UNCONFIRMED not in errors:
            tx.status, tx.note = T.Status.FAILED, "; ".join(str(e) for e in errors)[:300]
            tx.save(update_fields=["status", "note", "updated"])
            raise WalletError("The payment request was not sent", errors)
    tx.psp_reference = str((result or {}).get("ref") or "")[:120] or None
    tx.save(update_fields=["psp_reference", "updated"])
    return tx


def record_received(user, account_number, amount, reference, title):
    """A line in the owner's wallet for money WaziPOS knows arrived (a SACCO's loan). Never raises."""
    try:
        wallet = JambopayAccounts.objects.filter(kind="PERSONAL", holder=user, account_number=account_number).first()
        if wallet is None:
            return None
        T = UserWalletTransactions
        return T.objects.get_or_create(reference_number=reference, defaults={
            "wallet": wallet, "kind": T.Kind.RECEIVED, "amount": amount, "status": T.Status.SUCCESS, "destination_name": title[:140]})[0]
    except Exception as e:  # noqa: BLE001 - the money moved: a missing line must not undo it
        create_log("error", f"Money received not shown in the wallet ({type(e).__name__}): {e}")
        return None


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
        # "network": MPESA / AIRTELMONEY when the person picked one: the number must be on it.
        network = str(data.get("network") or "").strip().upper()
        if network in ("MPESA", "AIRTELMONEY") and telco != network:
            raise WalletError(f"That number is not {'an M-Pesa' if network == 'MPESA' else 'an Airtel Money'} number")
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
        # The bank is picked (an Entities row of type "Bank"); its bank_code comes from the database,
        # never typed. JamboPay's payTo.accountRef for a bank is the account holder's name.
        from authentication.models import Entities

        bank = Entities.objects.filter(id=str(data.get("account_entity") or "").strip() or None, entity_type="Bank").first()
        if bank is None:
            raise WalletError("Pick the bank")
        if not bank.bank_code:
            raise WalletError(f"{bank.title} has no bank code set yet; contact WaziPOS")
        if not number:
            raise WalletError("Enter the bank account number")
        holder = str(data.get("account_name") or "").strip() or f"{user.first_name or ''} {user.last_name or ''}".strip()
        if not holder:
            raise WalletError("Enter the account holder's name")
        return kind, number, str(bank.bank_code), holder
    raise WalletError("Pick a mobile number, till, paybill, bank account or JamboPay wallet")


def request_payout(data, user):
    """Step 1: ask JamboPay to pay out of the wallet. JamboPay SMSes the owner an OTP that authorises it."""
    amount = _amount(data.get("amount"), MIN_PAYOUT)
    kind, number, ref, name = _destination(data, user)
    return start_payout(user, amount, kind, number, ref, name)


OTP_NOTE = "Enter the OTP sent to your phone by SMS to send it"


def otp_value(data):
    """The OTP the person typed ("otp"; "pin" still accepted from older apps)."""
    return str((data or {}).get("otp") or (data or {}).get("pin") or "").strip()


def start_payout(user, amount, kind, number, ref, name, narration="WaziPOS wallet payout", note=OTP_NOTE):
    """
    Ask JamboPay to pay `amount` out of the user's wallet to a fixed destination
    (also used for member payments to a sacco: its own payout account). Returns
    the AWAITING_PIN (awaiting OTP) transaction; AuthorizeWalletPayout releases it with the OTP.
    """
    wallet = active_wallet(user)
    amount = _amount(amount, MIN_PAYOUT)
    if kind not in SEND_TYPES:
        raise WalletError("That account can't be paid from a wallet")
    if kind == "WALLET" and str(number) == str(wallet.account_number):
        raise WalletError("That is your own wallet")
    from payments.utils.payout_core import new_order_id

    reference = new_order_id(getattr(user, "entity", None), user, fallback_prefix="WZWP")
    try:
        # The user's own wallet: JamboPay SMSes them the OTP that releases it.
        psp_ref = send_from_account(wallet.account_number, amount, kind, number, ref, reference, narration, name=name)
    except WalletError as e:
        if source_refused(e.errors):
            flag_reopen(wallet, e.errors)  # marks it; reopening stays optional
            raise WalletError("JamboPay refused the payout", [*e.errors, REOPEN_HINT], raw=e.raw)
        raise WalletError("Payout not started", e.errors, raw=e.raw)
    return UserWalletTransactions.objects.create(
        wallet=wallet, kind=UserWalletTransactions.Kind.PAYOUT, amount=amount,
        status=UserWalletTransactions.Status.AWAITING_PIN, reference_number=reference,
        psp_reference=psp_ref[:120], destination_type=kind, destination_number=number,
        destination_ref=ref, destination_name=name, note=note,
    )


def authorize_payout(data, user):
    """Step 2: the OTP JamboPay SMSed to the owner releases the payout."""
    tx = _own_transaction(data, user)
    if tx.kind != UserWalletTransactions.Kind.PAYOUT or tx.status != UserWalletTransactions.Status.AWAITING_PIN:
        raise WalletError("This payout is not waiting for an OTP")
    try:
        authorize_send(tx.destination_type, tx.psp_reference, otp_value(data))
    except WalletUnclear as e:
        # It may have gone through: no new OTP and no cancelling. refresh() asks JamboPay how it ended.
        tx.status, tx.note = UserWalletTransactions.Status.PENDING, "Waiting for JamboPay to say whether this was sent"
        tx.save(update_fields=["status", "note", "updated"])
        raise WalletUnclear("JamboPay has not confirmed this payment yet", ["We are checking whether it went through. Don't send it again."], raw=e.raw)
    except WalletError as e:
        raise WalletError("Payout not authorised", e.errors, raw=e.raw)
    tx.status = UserWalletTransactions.Status.PENDING
    tx.note = "Sent — waiting for confirmation"
    tx.save(update_fields=["status", "note", "updated"])
    return tx


def resend_payout_otp(data, user):
    """
    ResendWalletPayoutOtp {transaction}: the OTP expired or never came. A fresh JamboPay attempt
    (new orderId) for the same payout; the earlier one is never authorised, so nothing moves twice.
    """
    from payments.utils.payout_core import new_order_id

    tx = _own_transaction(data, user)
    if tx.kind != UserWalletTransactions.Kind.PAYOUT or tx.status != UserWalletTransactions.Status.AWAITING_PIN:
        raise WalletError("This payout is not waiting for an OTP")
    if (timezone.now() - tx.updated).total_seconds() < 60:
        raise WalletError("An OTP was just sent. Wait a minute before asking for another.")
    reference = new_order_id(getattr(user, "entity", None), user, fallback_prefix="WZWP")
    try:
        psp_ref = send_from_account(tx.wallet.account_number, tx.amount, tx.destination_type, tx.destination_number,
                                    tx.destination_ref, reference, "WaziPOS wallet payout", name=tx.destination_name)
    except WalletError as e:
        if source_refused(e.errors):
            flag_reopen(tx.wallet, e.errors)
            raise WalletError("JamboPay refused the payout", [*e.errors, REOPEN_HINT], raw=e.raw)
        raise WalletError("OTP not sent", e.errors, raw=e.raw)
    tx.reference_number, tx.psp_reference, tx.note = reference, psp_ref[:120], OTP_NOTE
    tx.save(update_fields=["reference_number", "psp_reference", "note", "updated"])
    return tx


# ---------------------------------------------------------------- two-step sends without their own row
#
# Flows that used to take a PIN with the request (vehicle payouts and subscriptions, USSD,
# older wallet accounts) now: step 1 asks JamboPay (OTP SMSed to the holder) and parks what is
# needed to finish here for 15 minutes, keyed by JamboPay's ref; step 2 takes the OTP.

PENDING_OTP_TTL = 15 * 60


def _pending_key(psp_ref):
    return f"wazipos:otp-send:{psp_ref}"


def park_send(psp_ref, user, payload):
    from django.core.cache import cache

    cache.set(_pending_key(psp_ref), {"user": str(getattr(user, "pk", "") or ""), **payload}, PENDING_OTP_TTL)


def finish_send(psp_ref, otp, user=None, kind_check=None):
    """
    Step 2: release a parked send with the OTP. Returns its payload. The send stays parked when
    the OTP is wrong, so the person can try again until it expires.
    """
    from django.core.cache import cache

    psp_ref = str(psp_ref or "").strip()
    payload = cache.get(_pending_key(psp_ref)) if psp_ref else None
    if not payload:
        raise WalletError("This payout has expired or was already sent. Start again.")
    if user is not None and payload.get("user") and payload["user"] != str(user.pk):
        raise WalletError("This payout was started by someone else")
    if kind_check and payload.get("what") != kind_check:
        raise WalletError("This OTP is for a different payment")
    authorize_send(payload.get("kind"), psp_ref, otp)
    cache.delete(_pending_key(psp_ref))
    return payload


def cancel_payout(data, user):
    """Drop a payout the owner never authorised (no money moved)."""
    tx = _own_transaction(data, user)
    if tx.status != UserWalletTransactions.Status.AWAITING_PIN:
        raise WalletError("Only a payout still waiting for its OTP can be cancelled")
    tx.status = UserWalletTransactions.Status.FAILED
    tx.note = "Cancelled before it was authorised"
    tx.save(update_fields=["status", "note", "updated"])
    return tx


# ---------------------------------------------------------------- status

def _own_transaction(data, user):
    tx = UserWalletTransactions.objects.select_related("wallet").filter(id=str(data.get("transaction") or ""), wallet__holder=user).first()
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
    elif tx.created < timezone.now() - timezone.timedelta(minutes=30) and tx.kind in (
        UserWalletTransactions.Kind.TOPUP, UserWalletTransactions.Kind.PURCHASE, UserWalletTransactions.Kind.RECEIVED,
    ):
        # A top-up nobody approved, or a wallet checkout the payer never authorised.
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
    from payments.models import UserPayoutAccounts
    from payments.utils.collection import collect_all_on

    wallet = wallet_of(user)
    out = {
        "wallet": None,
        # Collect-all mode: WaziPOS pays people out to their payout accounts, not to wallets.
        "collect_all": collect_all_on(),
        "payout_accounts": UserPayoutAccounts.objects.filter(user=user, is_active="true").count(),
        "missing": wallet_missing(user),
        # Google / Facebook sign-ups complete the identity gate first (CompleteMyIdentity).
        "identity_required": _identity_required(user),
        "phone_verified": bool(getattr(user, "phone_verified_at", None)),
        # The numbers the wallet can be opened on: the account phone + confirmed or
        # pending additional phones (authentication/utils/extra_phones.py).
        "phones": None,
        "balance": None,
        "transactions": [],
        "uses_as_payout_account": False,
        # A wallet whose PIN the user can manage on their profile (WaziPOS wallet or older wallet account).
        "pin_wallet": False,
    }
    try:
        from payments.utils.wallet_pin_admin import has_pin_wallet

        out["pin_wallet"] = has_pin_wallet(user)
    except Exception:
        pass
    try:
        from authentication.utils.extra_phones import my_phones

        out["phones"] = my_phones(user)
    except Exception as e:
        create_log("error", f"Wallet phones for user {user.id}: {e}")
    if not wallet:
        return out
    out["wallet"] = {
        "id": str(wallet.id), "account_number": wallet.account_number, "status": wallet.status,
        "note": wallet.note, "currency": wallet.currency, "created": wallet.created.isoformat(),
        "phone": wallet.phone or user.phone,
    }
    if wallet.status not in USABLE:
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
    if wallet.status == JambopayAccounts.Status.REOPEN:
        # Optional: the wallet keeps working; reopening is offered in case JamboPay keeps refusing.
        out["reopen"] = {"message": REOPEN_MESSAGE, "old_account": wallet.account_number,
                         "old_balance": out.get("balance"), "optional": True}
    return out


def record_wallet_purchase(payload, result):
    """
    An order paid straight from a wallet (intergrations/jambopay/jambopay_wallet.jambopay_wallet_checkout,
    "modeOfPayment": "WALLET_AS_SERVICE"): once JamboPay has accepted the checkout, the payment
    is recorded against the payer's own WaziPOS wallet as a PENDING PURCHASE keyed by the order
    reference, so My Wallet shows it. refresh() (run when the wallet is opened, or "Check status")
    asks JamboPay how it ended; unauthorised ones fail after 30 minutes. Wallets that aren't a
    WaziPOS user wallet are skipped. Never raises: it must not fail a payment.
    """
    try:
        if not isinstance(result, dict) or "ref" not in result or "statusCode" in result:
            return None
        payload = payload or {}
        account = str(((payload.get("data") or {}).get("accountNo")) or "").strip()
        reference = str(payload.get("orderId") or "").strip()[:64]
        if not account or not reference:
            return None
        wallet = JambopayAccounts.objects.filter(kind=JambopayAccounts.Kind.PERSONAL, account_number=account).first()
        if not wallet:
            return None
        try:
            amount = Decimal(str(payload.get("amount"))).quantize(Decimal("0.01"))
        except (InvalidOperation, TypeError, ValueError):
            return None
        payee = None
        try:
            from payments.models import PayInRoutes

            route = PayInRoutes.objects.filter(reference=reference).select_related("entity").first()
            payee = route.entity.title if route and route.entity_id else None
        except Exception:  # noqa: BLE001
            payee = None
        tx, created = UserWalletTransactions.objects.get_or_create(reference_number=reference, defaults={
            "wallet": wallet, "kind": UserWalletTransactions.Kind.PURCHASE, "amount": amount,
            "status": UserWalletTransactions.Status.PENDING, "psp_reference": str(result.get("ref") or "")[:120] or None,
            "destination_type": "MERCHANT", "destination_number": str(payload.get("accountTo") or "")[:140] or None,
            "destination_name": (payee or str(payload.get("description") or ""))[:140] or None,
            "note": str(payload.get("description") or "")[:300] or None,
        })
        if created:
            create_log("info", f"Wallet purchase {reference}: KES {amount} from user wallet {wallet.id}")
        return tx
    except Exception as e:  # noqa: BLE001
        create_log("error", f"Wallet purchase not recorded ({type(e).__name__}): {e}")
        return None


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
    Unused. It released till -> wallet transfers with WAZIPOS_SYSTEM_TILL_PIN; since 2026-12-11
    every payout from the till goes through the payout ledger and is released with the till OTP
    (payments/utils/order_payouts.request_till_otp / release_till_payout). Returns None, so
    anything that still calls it leaves the payout for the ledger.
    """
    return None
