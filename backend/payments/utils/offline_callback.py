# payments/utils/offline_callback.py
#
# JamboPay's offline payments callback (POST /api/v1/payments/payments/offline): a passenger paid by
# Lipa na M-Pesa to the JamboPay paybill, account number = a vehicle's wallet.
#
#   {status, ref, amount, accountNo, orderId?, providerRef?, description?, checksum}
#
#   1. Every notice is kept once per JamboPay ref (payments.OfflinePayments).
#   2. It is believed only when its checksum is right: SHA256(ref + amount + client id + client
#      secret), with the .env JAMBOPAY_CLIENT_ID / _SECRET (JamboPay's API reference), or when
#      JamboPay's own status lookup confirms the ref AND its amount. Anything else is kept as
#      UNVERIFIED, counts nowhere, and is asked about again by transport.tasks.follow_fares.
#   3. A successful one becomes a fare through the same door as M-Pesa's own confirmation
#      (transport/utils/fare_payments.capture_paybill_payment): one TicketPayment for the
#      vehicle and its sacco. The M-Pesa receipt (providerRef) is the fare's reference, so the
#      same payment reported twice, or by both callbacks, is recorded once.
#
# NOT in JamboPay's public reference: which fields this offline notice carries and how it writes the
# amount in the checksum. Both follow the fields this endpoint already expected; try one real payment.

import hashlib
import hmac
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from decouple import config
from django.db import transaction
from django.utils import timezone

from utils.logging import create_log

UNVERIFIED = "UNVERIFIED"
RETRY = "RETRY"  # verified, but the fare could not be written: tried again by recheck()
NO_REF = {"", "N/A", "NA", "NONE", "NULL", "-"}


class OfflineCallbackError(Exception):
    def __init__(self, errors):
        super().__init__("; ".join(errors))
        self.errors = errors


def _text(data, *names, limit=256):
    for name in names:
        value = data.get(name)
        if value not in (None, ""):
            return str(value).strip()[:limit]
    return ""


def _amount(raw):
    try:
        amount = Decimal(str(raw).replace(",", "").strip())
    except (InvalidOperation, TypeError, ValueError):
        return None
    return amount if amount.is_finite() and 0 < amount < Decimal("10000000000") else None


def checksum_ok(ref, raw_amount, amount, checksum):
    client_id = str(config("JAMBOPAY_CLIENT_ID", default="") or "").strip()
    secret = str(config("JAMBOPAY_CLIENT_SECRET", default="") or "").strip()
    given = str(checksum or "").strip().lower()
    if not client_id or not secret or not given:
        return False
    # The amount as sent; a JSON number loses its own spelling, so 100 / 100.0 / 100.00 are tried too.
    spellings = {str(raw_amount).strip(), f"{amount.normalize():f}", f"{amount:.1f}", f"{amount:.2f}"}
    return any(
        hmac.compare_digest(hashlib.sha256(f"{ref}{a}{client_id}{secret}".encode()).hexdigest().encode(), given.encode())
        for a in spellings
    )


def confirmed_by_jambopay(ref, amount, account=None):
    """JamboPay's status lookup says this ref succeeded for this amount. No amount in its answer: not confirmed."""
    from intergrations.jambopay import client as jambopay

    data = jambopay.transaction_status(ref)
    if not data or str(data.get("status") or "").upper() != "SUCCESS":
        return False
    if _amount(data.get("amount")) != amount:
        return False
    told = str(data.get("accountTo") or data.get("accountNo") or "").strip()
    return not (told and account and told.lower() != account.lower())


def receive(data):
    """Keep and process one notice. Returns the OfflinePayments row; OfflineCallbackError when it can't be read."""
    from payments.models import OfflinePayments

    data = data if hasattr(data, "get") else {}
    ref = _text(data, "ref", "reference")
    account = _text(data, "accountNo", "accountNumber", "accountTo", limit=112)
    amount = _amount(data.get("amount"))
    status = _text(data, "status", limit=20).upper()
    errors = [f"{name} is required" for name, value in (("ref", ref), ("accountNo", account), ("amount", amount), ("status", status)) if not value]
    if errors:
        raise OfflineCallbackError(errors)
    checksum = _text(data, "checksum")
    good = checksum_ok(ref, data.get("amount"), amount, checksum) or (status == "SUCCESS" and confirmed_by_jambopay(ref, amount, account))
    with transaction.atomic():
        _lock(ref)
        row = OfflinePayments.objects.filter(ref=ref).exclude(status__in=(UNVERIFIED, RETRY)).first()
        if row is not None and (row.status == "SUCCESS" or not good):
            return row  # already recorded
        row = row or OfflinePayments.objects.filter(ref=ref).first() or OfflinePayments(ref=ref)
        row.status = status if good else UNVERIFIED
        row.amount, row.accountNo, row.checksum = amount, account, checksum
        row.orderId, row.providerRef = _text(data, "orderId"), _text(data, "providerRef", limit=112)
        row.description = _text(data, "description", limit=1000)
        row.save()
        row.payer = _text(data, "msisdn", "phoneNumber", "phone", limit=20)  # if JamboPay sends it; not stored here
        if good:
            _book(row)
    if not good:
        create_log("warning", f"JamboPay offline payment {ref}: KES {amount} for {account} could not be verified; kept, not counted")
    return row


def _lock(key):
    """One notice of a payment at a time (until the transaction ends)."""
    from django.db import connection

    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [f"offline-payment:{key}"])


def _book(row):
    """Write the fare; if that fails the notice stays as RETRY, so a verified payment is never lost."""
    try:
        with transaction.atomic():
            _to_fare(row)
        if row.status == RETRY:
            row.status = "SUCCESS"
    except Exception as e:  # noqa: BLE001
        create_log("error", f"JamboPay offline payment {row.ref}: fare not written, will retry: {e}")
        row.status = RETRY
    row.save()


def _to_fare(row):
    if row.status not in ("SUCCESS", RETRY):
        return None
    from saccos.models import MemberAccounts

    if MemberAccounts.objects.filter(accountNumber=row.accountNo).exists():
        # A sacco member's savings account number: not a fare, and never posted to savings from here.
        create_log("warning", f"JamboPay offline payment {row.ref}: {row.accountNo} is a sacco member account; kept for the sacco to post")
        return None
    from transport.utils.fare_payments import capture_paybill_payment

    receipt = row.providerRef if str(row.providerRef or "").strip().upper() not in NO_REF else row.ref
    return capture_paybill_payment({
        "TransID": receipt, "TransAmount": str(row.amount), "BillRefNumber": row.accountNo, "MSISDN": getattr(row, "payer", ""),
        "psp_refs": [r for r in (row.ref, row.orderId) if str(r or "").strip().upper() not in NO_REF], "via": "JAMBOPAY",
    })


def recheck(limit=20):
    """Ask JamboPay again about notices whose checksum didn't match, and retry unwritten fares (the last 2 days). Returns how many were confirmed."""
    from payments.models import OfflinePayments

    done = 0
    rows = OfflinePayments.objects.filter(status__in=(UNVERIFIED, RETRY), created__gte=timezone.now() - timedelta(days=2)).order_by("updated")[:limit]
    for row in rows:
        good = row.status == RETRY or confirmed_by_jambopay(row.ref, row.amount, row.accountNo)
        with transaction.atomic():
            _lock(row.ref)
            row.refresh_from_db()
            if row.status not in (UNVERIFIED, RETRY):
                continue
            if good:
                row.status = "SUCCESS"
                _book(row)
                done += row.status == "SUCCESS"
            else:
                row.save()  # moves "updated": the next run takes the others first
    return done
