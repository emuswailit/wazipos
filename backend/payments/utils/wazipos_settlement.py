# payments/utils/wazipos_settlement.py
#
# WaziPOS's own money (Profile page of a WaziPOS admin signed in to WAZIPOS).
#
#   Bank accounts   the WAZIPOS business is paid out to a BANK account only: the
#                   admin picks the bank and types the account name and number
#                   (branch optional). One account is active (the default).
#   Settle          the SURPLUS is paid out by hand by an admin (user rule, 2026-12-12):
#                   token payments land in the WaziPOS collection account
#                   (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT, collection.revenue_account), the
#                   agent network's commissions and bonuses are paid out of it, and what is
#                   left can be moved from it to the active bank account. It is
#                   one row on the payout ledger (OrderPayouts, payee_kind SETTLEMENT)
#                   and goes out through the usual JamboPay payout job
#                   (order_payouts.run_payouts), so retries, status checks and
#                   failure handling are the same as every other payout.
#
# Only the surplus can be settled: available = the account's balance - every payout from it
# not yet paid (DUE / AWAITING_OTP / PROCESSING / NO_ACCOUNT) - network earnings already earned
# but not yet in a payout (PENDING / HELD). The check runs under a lock so two settlements
# can't both spend the same shillings. While WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT is not set,
# it works on the till as before (everything unpaid from the till counts as owed).

import uuid
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from authentication.models import Entities
from payments.models import OrderPayouts, PayoutAccounts
from payments.utils.admin_payout_accounts import _bool_str, _clean, _validate, is_platform_admin
from payments.utils.order_payouts import MIN_PAYOUT, _q, payout_out
from utils.logging import create_log

SETTLEMENT_KIND = "wazipos_settlement"
OWED_STATUSES = (OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.PROCESSING, OrderPayouts.Status.NO_ACCOUNT)


def wazipos_entity():
    """The platform business: the one entity_type "Default" (found by type; its title can change)."""
    from authentication.utils.platform_entity import platform_entity

    return platform_entity()


def ensure_wazipos_entity(user):
    """
    The platform business, created (as when the first user signs up) if it is missing. Only the
    system super user gets here (account_manager_errors), and becomes its owner.
    """
    existing = wazipos_entity()
    if existing is not None:
        return existing
    with transaction.atomic():
        entity = Entities.objects.select_for_update().filter(entity_type__iexact="Default").first()
        if entity is None:
            entity = Entities.objects.create(
                title="WAZIPOS", entity_type="Default", entity_ownership="PRIVATE", town="Nairobi",
                country=getattr(user, "country", None), owner=user if user.is_superuser else None,
            )
            create_log("info", f"Platform business created by {user.pk} (adding its bank account)")
    return entity


def manager_errors(user):
    """[] when the caller is a WaziPOS admin (may see balances and settle)."""
    if not is_platform_admin(user):
        return ["Only WaziPOS admins can manage WaziPOS's bank accounts and settlements"]
    return []


def account_manager_errors(user):
    """
    [] when the caller may add / change the platform business's payout (bank) accounts: only its
    owner, the system super user (authentication/utils/platform_entity.py).
    """
    from authentication.utils.platform_entity import platform_payout_errors

    errors = manager_errors(user)
    if errors:
        return errors
    entity = wazipos_entity()
    if entity is None:
        # Not created yet: only the system super user may create it (and becomes its owner).
        return [] if user.is_superuser else ["Only the system super admin can set up WaziPOS's bank account"]
    return platform_payout_errors(user, entity)


def list_accounts():
    wazipos = wazipos_entity()
    if wazipos is None:
        return PayoutAccounts.objects.none()
    return (
        PayoutAccounts.objects.filter(entity=wazipos)
        .select_related("entity", "owner", "verified_by", "account_entity", "bank_branch")
        .order_by("-is_active", "-updated")
    )


def _lock_accounts(entity_id):
    return list(PayoutAccounts.objects.select_for_update().filter(entity_id=entity_id).values_list("id", flat=True))


def save_account(data, user):
    """Create, or update with "payout_account_id", a WaziPOS bank account. Returns (errors, account)."""
    errors = account_manager_errors(user)
    if errors:
        return errors, None
    wazipos = ensure_wazipos_entity(user)
    raw = dict(data.get("payout_account_details") or {})
    # Bank, account name and number (branch optional); nothing else can be changed here.
    details = {k: raw[k] for k in ("account_entity", "bank_branch", "account_name", "account_number", "description") if k in raw}
    details["entity"] = str(wazipos.id)
    details["account_type"] = "BANK"

    account_id = _clean(data.get("payout_account_id"))
    if account_id:
        account = PayoutAccounts.objects.filter(id=account_id, entity=wazipos).first()
        if not account:
            return ["Bank account does not exist"], None
        errors, fields = _validate(details, instance=account, branch_optional=True)
        if errors:
            return errors, None
        for key, value in fields.items():
            setattr(account, key, value)
        if "is_active" in raw:
            account.is_active = _bool_str(raw.get("is_active"))
        # A WaziPOS admin entered it: it is verified by them.
        account.is_verified, account.verified_by = True, user
        with transaction.atomic():
            _lock_accounts(wazipos.id)
            account.save()  # PayoutAccounts.save(): an active account switches the others off
        return [], account

    errors, fields = _validate(details, branch_optional=True)
    if errors:
        return errors, None
    with transaction.atomic():
        existing = _lock_accounts(wazipos.id)
        account = PayoutAccounts.objects.create(
            **fields,
            is_active=_bool_str(raw.get("is_active"), default="false" if existing else "true"),
            is_verified=True,
            verified_by=user,
            owner=user,
        )
    return [], account


def set_active(data, user):
    """Activate (switching the others off) or deactivate one WaziPOS bank account. Returns (errors, account)."""
    errors = account_manager_errors(user)
    if errors:
        return errors, None
    wazipos = wazipos_entity()
    if wazipos is None:
        return ["Add WaziPOS's bank account first"], None
    account_id = _clean(data.get("payout_account_id"))
    if not account_id:
        return ["Bank account ID is required"], None
    active = _bool_str(data.get("is_active")) == "true"
    with transaction.atomic():
        _lock_accounts(wazipos.id)
        account = PayoutAccounts.objects.filter(id=account_id, entity=wazipos).first()
        if not account:
            return ["Bank account does not exist"], None
        if active:
            PayoutAccounts.objects.filter(entity=wazipos, is_active="true").exclude(pk=account.pk).update(is_active="false")
        account.is_active = "true" if active else "false"
        account.save()
    return [], account


# ---------------------------------------------------------------- money

def _source():
    """The account WaziPOS settles from: its own collection account, else (not set) the till."""
    from payments.utils.collection import revenue_account

    return revenue_account()


def _own_account():
    from payments.utils.collection import revenue_account_or_none

    return revenue_account_or_none()


def _collection_balance():
    """The balance of the account WaziPOS settles from, at JamboPay, or None when it can't be read."""
    from payments.utils.user_wallets import account_balance

    try:
        return account_balance(_source())
    except Exception as e:  # noqa: BLE001 — not configured / JamboPay down
        create_log("error", f"WaziPOS collection balance: {e}")
        return None


def _network_reserve():
    """Agent network earnings already earned but not yet in a payout: they will be paid from this account."""
    try:
        from network.models import Earnings

        total = Earnings.objects.filter(status__in=[Earnings.Status.PENDING, Earnings.Status.HELD]).aggregate(s=Sum("amount"))["s"]
        return max(Decimal("0"), _q(total))
    except Exception as e:  # noqa: BLE001 — never let a settlement through on a guess
        create_log("error", f"Network earnings reserve not read: {e}")
        raise


def _owed():
    """
    What the settlement account still has to pay: unpaid payouts from it (settlements in flight
    included) plus, for WaziPOS's own collection account, network earnings not yet in a payout.
    """
    from payments.utils.collection import single_account

    own = _own_account()
    unpaid = OrderPayouts.objects.filter(status__in=OWED_STATUSES)
    if single_account():
        # Every pay-in shares this account: keep back every unpaid payout (whatever its source),
        # customers' money still held in escrow, and network earnings not yet in a payout.
        from payments.models import EscrowEntries

        held = _q(EscrowEntries.objects.filter(status=EscrowEntries.Status.HELD).aggregate(s=Sum("amount"))["s"])
        return _q(_q(unpaid.aggregate(s=Sum("amount"))["s"]) + held + _network_reserve())
    if own:
        unpaid = unpaid.filter(source_account=own)
    owed = _q(unpaid.aggregate(s=Sum("amount"))["s"])
    return _q(owed + _network_reserve()) if own else owed


def _source_or_none():
    try:
        return _source()
    except Exception:  # noqa: BLE001
        return None


def summary(user):
    """Balance, what is owed, what can be settled, the active bank account and recent payouts to WaziPOS."""
    errors = manager_errors(user)
    if errors:
        return errors, None
    wazipos = wazipos_entity()  # None until the first bank account is added
    balance = _collection_balance()
    owed = _owed()
    available = max(Decimal("0"), _q(balance - owed)) if balance is not None else None
    account = (
        PayoutAccounts.objects.filter(entity=wazipos, is_active="true").select_related("account_entity").first() if wazipos else None
    )
    rows = (
        OrderPayouts.objects.filter(payee_entity=wazipos)
        .select_related("payee_entity", "payee_user", "seller", "entity_account", "user_account")[:30]
    ) if wazipos else []
    return [], {
        "wazipos_missing": wazipos is None,
        "platform_title": wazipos.title if wazipos else None,
        # Only the platform business's owner (the system super user) adds / changes its bank accounts.
        "can_change_accounts": not account_manager_errors(user),
        "collection_balance": str(_q(balance)) if balance is not None else None,
        "source_account": _source_or_none(),
        "network_reserved": str(_network_reserve()) if _own_account() else "0",
        "owed": str(owed),
        "available": str(available) if available is not None else None,
        "min_amount": str(MIN_PAYOUT),
        "active_account": {
            "id": str(account.id),
            "account_name": account.account_name,
            "account_number": account.account_number,
            "bank": account.account_entity.title if account.account_entity_id else None,
        } if account else None,
        "payouts": [payout_out(r) for r in rows],
    }


def settle(data, user):
    """Queue a payout of "amount" (whole shillings) from the collection account to WaziPOS's active bank account."""
    errors = manager_errors(user)
    if errors:
        return errors, None
    wazipos = wazipos_entity()
    if wazipos is None:
        return ["Add WaziPOS's bank account first"], None
    try:
        amount = Decimal(str(data.get("amount") or "").replace(",", "").strip())
    except (InvalidOperation, ValueError):
        return ["Enter the amount to settle"], None
    if amount != amount.to_integral_value():
        return ["Settle whole shillings (no cents)"], None
    if amount < MIN_PAYOUT:
        return [f"The smallest settlement is KES {MIN_PAYOUT:,.0f}"], None
    note = str(data.get("note") or "").strip()[:200]

    balance = _collection_balance()  # outside the lock: a network call
    if balance is None:
        return ["Couldn't read the collection account balance from JamboPay, so nothing was settled. Try again shortly."], None

    with transaction.atomic():
        _lock_accounts(wazipos.id)  # one settlement at a time
        account = PayoutAccounts.objects.filter(entity=wazipos, is_active="true").first()
        if account is None:
            return ["Activate a bank account to settle to"], None
        if str(account.account_type).upper() != "BANK":
            return ["WaziPOS settles to a bank account only; activate one"], None
        if not account.account_code:
            return ["The active bank account's bank has no bank code"], None
        available = _q(balance - _owed())
        if amount > available:
            return [f"Only KES {max(available, Decimal('0')):,.0f} can be settled; the rest is owed to payees and the agent network"], None
        now = timezone.now()
        settlement_id = uuid.uuid4()
        row = OrderPayouts.objects.create(
            payee_kind=OrderPayouts.PayeeKind.SETTLEMENT, order_kind=SETTLEMENT_KIND, order_id=str(settlement_id),
            order_reference=f"SETTLE-{now:%Y%m%d}-{settlement_id.hex[:6].upper()}",
            seller=wazipos, payee_entity=wazipos, entity_account=account, source_account=_own_account() or "",
            gross_amount=amount, amount=amount, status=OrderPayouts.Status.DUE,
            note=(note or f"Settlement by {user.email or user.pk}")[:300], due_at=now,
        )
    create_log("info", f"WaziPOS settlement {row.order_reference} KES {amount} to {account.account_number} queued by {user.pk}")
    # Released with an OTP (every payout but automatic escrow releases): JamboPay texts it to the
    # collection account holder now; the admin enters it on the card (ReleaseWaziposPayout).
    from payments.utils.order_payouts import request_till_otp

    request_till_otp(str(row.id), getattr(user, "email", None) or user.pk)
    row.refresh_from_db()
    return [], row


def _own_row(data):
    wazipos = wazipos_entity()
    if wazipos is None:
        return None
    return OrderPayouts.objects.filter(id=_clean(data.get("payout_id")) or None, payee_entity=wazipos).first()


def request_otp(data, user):
    """Send (or resend) the OTP for a payout to WaziPOS: DUE / AWAITING_OTP, or FAILED (retried). Returns (errors, row)."""
    errors = manager_errors(user)
    if errors:
        return errors, None
    from payments.utils.order_payouts import request_till_otp, retry_payout

    row = _own_row(data)
    if row is None:
        return ["Payout does not exist"], None
    if row.status == OrderPayouts.Status.FAILED:
        errors = retry_payout(str(row.id))
        if errors:
            return errors, None
    errors, out = request_till_otp(str(row.id), getattr(user, "email", None) or user.pk)
    if errors:
        return errors, None
    return [], out


CANCELLABLE = (OrderPayouts.Status.DUE, OrderPayouts.Status.AWAITING_OTP, OrderPayouts.Status.FAILED, OrderPayouts.Status.NO_ACCOUNT)


def cancel(data, user):
    """
    Clear pending payouts to WaziPOS (payout_id, or "ALL" for every pending one). Only ones nothing
    has been paid on: DUE, FAILED, NO_ACCOUNT, and AWAITING_OTP (its held JamboPay attempt is simply
    never authorised). Being paid (PROCESSING) or PAID can't be cancelled. Returns (errors, count).
    """
    errors = manager_errors(user)
    if errors:
        return errors, None
    wazipos = wazipos_entity()
    if wazipos is None:
        return ["Payout does not exist"], None
    qs = OrderPayouts.objects.filter(payee_entity=wazipos, status__in=CANCELLABLE)
    target = str(data.get("payout_id") or "").strip()
    if target.upper() != "ALL":
        qs = qs.filter(id=_clean(target) or None)
        if not qs.exists():
            return ["Only a payout that hasn't been paid (due, failed or waiting for its OTP) can be cancelled"], None
    who = getattr(user, "email", None) or user.pk
    refs = list(qs.values_list("order_reference", flat=True))
    n = qs.update(status=OrderPayouts.Status.CANCELLED, note=f"Cancelled by {who}; nothing was paid"[:300], updated=timezone.now())
    create_log("info", f"WaziPOS payouts cancelled by {who}: {', '.join(r or '?' for r in refs)}")
    return [], n


def release(data, user):
    """Release a payout to WaziPOS with the OTP the collection account holder received. Returns (errors, row)."""
    errors = manager_errors(user)
    if errors:
        return errors, None
    from payments.utils.order_payouts import release_till_payout

    row = _own_row(data)
    if row is None:
        return ["Payout does not exist"], None
    return release_till_payout(str(row.id), data.get("otp"), getattr(user, "email", None) or user.pk)


def check_settlement(data, user):
    """
    Bring one payout to WaziPOS up to date now (the "Check" button):
      PROCESSING -> ask JamboPay (order_payouts.apply_payout_status);
      DUE        -> start the payout job now;
      FAILED     -> back to DUE (nothing was paid) and start the job.
    Returns (errors, row).
    """
    errors = manager_errors(user)
    if errors:
        return errors, None
    from payments.utils.order_payouts import apply_payout_status, retry_payout
    from payments.utils.system_till import get_jambopay_token

    wazipos = wazipos_entity()
    row = OrderPayouts.objects.filter(id=_clean(data.get("payout_id")) or None, payee_entity=wazipos).first() if wazipos else None
    if row is None:
        return ["Payout does not exist"], None

    if row.status == OrderPayouts.Status.PROCESSING:
        error, token = get_jambopay_token()
        if error:
            return [f"Couldn't reach JamboPay: {error}"], None
        apply_payout_status(row, token)
    elif row.status == OrderPayouts.Status.FAILED:
        errors = retry_payout(str(row.id))
        if errors:
            return errors, None
    row.refresh_from_db()
    return [], row
