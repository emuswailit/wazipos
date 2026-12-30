# payments/utils/platform_topup.py
#
# System super admin: top up one of WaziPOS's own JamboPay wallets (the IPRS wallet, which pays for
# ID checks) by mobile money. An STK push from the M-Pesa / Airtel Money number typed in, straight
# into the wallet (accountTo = its account number), then followed to SUCCESS / FAILED. The same
# wallet can also be paid from the M-Pesa menu: Paybill WAZIPOS_MPESA_PAYBILL, account = its number.
#
# POST /payments/admin  actions:
#   PlatformTopUpInfo   {account: "IPRS"}                          -> paybill, account number
#   PlatformTopUp       {account: "IPRS", amount, phone}           -> reference (prompt sent)
#   PlatformTopUpStatus {reference}                                -> status (PENDING / SUCCESS / FAILED)

from decouple import config
from django.utils import timezone

from utils.logging import create_log

ACCOUNTS = {"IPRS": ("WAZIPOS_JAMBOPAY_IPRS_ACCOUNT", "PLATFORM_IPRS", "WaziPOS IPRS wallet")}
MIN_KES, MAX_KES = 10, 150000


class TopUpError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def _check(user):
    if not getattr(user, "is_superuser", False):
        raise TopUpError("Not allowed", ["Only the system super admin tops up WaziPOS's own wallets"])


def account_number(which):
    from payments.utils.collection import _recorded

    key, kind, _ = ACCOUNTS[which]
    return str(config(key, default="") or "").strip() or _recorded(kind)


def _which(data):
    which = str((data or {}).get("account") or "IPRS").upper()
    if which not in ACCOUNTS:
        raise TopUpError("Check the details", ["Unknown wallet"])
    return which


def info(user, data):
    _check(user)
    which = _which(data)
    from transport.utils.fare_payments import paybill_number

    return {"account": which, "label": ACCOUNTS[which][2], "account_number": account_number(which),
            "paybill": paybill_number() or None}


def top_up(user, data):
    """Send the STK prompt. Returns {reference, account_number, amount, phone}."""
    _check(user)
    which = _which(data)
    number = account_number(which)
    if not number:
        raise TopUpError("Not set up", [f"{ACCOUNTS[which][0]} is not set in backend/.env"])
    try:
        amount = int(str(data.get("amount") or "").strip())
    except ValueError:
        raise TopUpError("Check the details", ["Enter the amount in whole shillings"])
    if amount < MIN_KES or amount > MAX_KES:
        raise TopUpError("Check the details", [f"Enter an amount from KES {MIN_KES} to KES {MAX_KES:,}"])
    phone = str(data.get("phone") or "").strip()
    if not phone:
        raise TopUpError("Check the details", ["Enter the M-Pesa or Airtel Money number to pay from"])

    from payments.utils.entity_wallets import record_route
    from payments.utils.system_till import push_to_account

    reference = f"WZTU{which[:4]}{timezone.now():%y%m%d%H%M%S}"
    errors, result, _telco = push_to_account(number, reference, amount, phone, description=f"{ACCOUNTS[which][2]} top-up"[:60], top_up=True)
    if errors:
        raise TopUpError("Prompt not sent", errors)
    record_route(reference, "WAZIPOS", number, amount=amount, payer=phone, user=user, order_kind="platform_topup",
                 order_id=which)
    create_log("info", f"{ACCOUNTS[which][2]} top-up {reference}: KES {amount} prompt sent by {getattr(user, 'email', None) or user.pk}")
    return {"reference": reference, "account_number": number, "amount": amount, "phone": phone, "status": "PENDING",
            "psp_reference": str((result or {}).get("ref") or "")}


def top_up_status(user, data):
    _check(user)
    reference = str((data or {}).get("reference") or "").strip()
    if not reference.startswith("WZTU"):
        raise TopUpError("Check the details", ["Unknown top-up"])
    from intergrations.jambopay import client as jambopay

    row = jambopay.transaction_status(reference, max_age=5) or {}
    status = str(row.get("status") or "PENDING").upper()
    paid = status in ("SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID", "SETTLED")
    failed = status in ("FAILED", "FAILURE", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "REVERSED")
    return {"reference": reference, "status": "SUCCESS" if paid else "FAILED" if failed else "PENDING",
            "jambopay_status": status}
