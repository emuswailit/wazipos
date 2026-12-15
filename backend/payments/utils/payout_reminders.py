# payments/utils/payout_reminders.py
#
# Optional payout reminders (user rule, 2026-12-15). Held money (escrow, collections) is paid
# into WaziPOS wallets only: a person's own wallet or a business's collection wallet. Moving it
# on to a payout account (M-Pesa, bank, till, paybill) is the holder's choice, and they may ask
# to be reminded. A reminder never moves money: every payout is still started by the holder and
# released with their OTP (payments/utils/payout_core.py).
#
# Actions (payments/views.py, POST /payments/accounts), scope "PERSONAL" (default) or "BUSINESS":
#   GetMyPayoutReminder      {scope}                      the reminder (or null) + payout accounts to name
#   SaveMyPayoutReminder     {scope, frequency, weekday?, month_day?, min_balance?,
#                             payout_account?, email?, push?, sms?, is_active?}
#   DeleteMyPayoutReminder   {scope}
#
# send_due_reminders() runs daily (payments.tasks.send_payout_reminders, 08:00).

from decimal import Decimal, InvalidOperation

from django.utils import timezone

from utils.logging import create_log

ACTIONS = {"GetMyPayoutReminder", "SaveMyPayoutReminder", "DeleteMyPayoutReminder"}
MIN_PAYOUT = Decimal("10")  # JamboPay's smallest payout
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
BUSINESS_ROLES = {"ADMINISTRATOR", "OWNER", "BUSINESS_ADMINISTRATOR"}


class ReminderError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = list(errors or [message])


def _true(v, default):
    if v is None or v == "":
        return default
    return str(v).strip().lower() in ("1", "true", "yes", "on")


def _scope(data):
    s = str((data or {}).get("scope") or "PERSONAL").strip().upper()
    if s not in ("PERSONAL", "BUSINESS"):
        raise ReminderError("Pick your own wallet or the business wallet")
    return s


def _wallet(user, scope):
    """(wallet, entity): the caller's own wallet, or the business's collection wallet they may manage."""
    from payments.models import JambopayAccounts

    if scope == "PERSONAL":
        w = JambopayAccounts.personal(user)
        if w is None or not w.account_number or w.status not in JambopayAccounts.USABLE:
            raise ReminderError("Open your WaziPOS wallet first (Shopping → My Wallet)")
        return w, None
    from payments.utils.entity_wallets import _roles_of, collection_wallet

    entity = getattr(user, "entity", None)
    if entity is None:
        raise ReminderError("Sign in to a business first")
    w = collection_wallet(entity)
    if w is None:
        raise ReminderError(f"{entity.title}'s collection wallet is not open yet")
    if not (user.is_staff or BUSINESS_ROLES & set(_roles_of(w, user))):
        raise ReminderError("Only the business owner or its administrator can set payout reminders")
    return w, entity


def _payout_accounts(user, entity):
    """The payout accounts a reminder may name (never a WaziPOS wallet: that is where the money already is)."""
    from payments.models import PayoutAccounts, UserPayoutAccounts

    if entity is None:
        return list(UserPayoutAccounts.objects.filter(user=user).exclude(account_type="WALLET").order_by("-created"))
    return list(PayoutAccounts.objects.filter(entity=entity).exclude(account_type="WALLET").order_by("-created"))


def _mask(number):
    n = str(number or "").strip()
    return ("•" * max(0, len(n) - 4) + n[-4:]) if len(n) > 4 else n


def _account_json(a):
    if a is None:
        return None
    return {"id": str(a.id), "account_type": a.account_type, "account_name": a.account_name,
            "account_number": _mask(a.account_number)}


def _schedule_text(r):
    floor = f"KES {r.min_balance:,.0f}" if r.min_balance else None
    if r.frequency == "NONE":
        return f"When your balance reaches {floor}" if floor else "Not set"
    when = {"DAILY": "Every day", "WEEKLY": f"Every {WEEKDAYS[r.weekday % 7]}",
            "MONTHLY": f"On day {r.month_day} of every month"}[r.frequency]
    return f"{when}, if at least {floor} is available" if floor else when


def reminder_json(r):
    if r is None:
        return None
    account = r.user_payout_account or r.entity_payout_account
    return {
        "id": str(r.id), "frequency": r.frequency, "weekday": r.weekday, "month_day": r.month_day,
        "min_balance": str(r.min_balance) if r.min_balance is not None else None,
        "payout_account": _account_json(account), "email": r.email, "push": r.push, "sms": r.sms,
        "is_active": r.is_active, "summary": _schedule_text(r),
        "last_sent_at": r.last_sent_at.isoformat() if r.last_sent_at else None,
    }


def get_reminder(user, data):
    scope = _scope(data)
    w, entity = _wallet(user, scope)
    from payments.models import PayoutReminders

    r = PayoutReminders.objects.filter(wallet=w).select_related("user_payout_account", "entity_payout_account").first()
    return {"scope": scope, "reminder": reminder_json(r),
            "payout_accounts": [_account_json(a) for a in _payout_accounts(user, entity)]}


def save_reminder(user, data):
    from payments.models import PayoutReminders

    data = data or {}
    scope = _scope(data)
    w, entity = _wallet(user, scope)
    errors = []
    frequency = str(data.get("frequency") or "WEEKLY").strip().upper()
    if frequency not in PayoutReminders.Frequency.values:
        errors.append("Pick how often to be reminded")
    try:
        weekday = int(data.get("weekday") or 0)
        month_day = int(data.get("month_day") or 1)
    except (TypeError, ValueError):
        weekday, month_day = -1, -1
    if frequency == "WEEKLY" and not 0 <= weekday <= 6:
        errors.append("Pick a day of the week")
    if frequency == "MONTHLY" and not 1 <= month_day <= 28:
        errors.append("Pick a day of the month from 1 to 28")
    min_balance = None
    raw = str(data.get("min_balance") or "").replace(",", "").strip()
    if raw:
        try:
            min_balance = Decimal(raw).quantize(Decimal("0.01"))
        except (InvalidOperation, ValueError):
            errors.append("Enter the balance as a number")
        else:
            if min_balance < MIN_PAYOUT:
                errors.append(f"The balance must be at least KES {MIN_PAYOUT:,.0f} (the smallest payout)")
    if frequency == "NONE" and min_balance is None:
        errors.append("Enter the balance to be reminded at")
    account = None
    account_id = str(data.get("payout_account") or "").strip()
    if account_id:
        account = next((a for a in _payout_accounts(user, entity) if str(a.id) == account_id), None)
        if account is None:
            errors.append("Pick one of your payout accounts")
    email, push, sms = _true(data.get("email"), True), _true(data.get("push"), True), _true(data.get("sms"), False)
    if not (email or push or sms):
        errors.append("Pick at least one way to be reminded")
    if errors:
        raise ReminderError(errors[0], errors)
    r = PayoutReminders.objects.filter(wallet=w).first() or PayoutReminders(wallet=w)
    r.set_by = user
    r.frequency = frequency
    r.weekday = max(0, min(weekday, 6))
    r.month_day = max(1, min(month_day, 28))
    r.min_balance = min_balance
    r.user_payout_account = account if entity is None else None
    r.entity_payout_account = account if entity is not None else None
    r.email, r.push, r.sms = email, push, sms
    r.is_active = _true(data.get("is_active"), True)
    r.armed = True
    r.save()
    return reminder_json(r)


def delete_reminder(user, data):
    from payments.models import PayoutReminders

    w, _entity = _wallet(user, _scope(data))
    PayoutReminders.objects.filter(wallet=w).delete()
    return None


def handle(action, data, user):
    """Returns (message, payload, key)."""
    if action == "GetMyPayoutReminder":
        return "Payout reminder", get_reminder(user, data), "payout_reminder"
    if action == "SaveMyPayoutReminder":
        return "Payout reminder saved", save_reminder(user, data), "payout_reminder"
    if action == "DeleteMyPayoutReminder":
        delete_reminder(user, data)
        return "Payout reminder removed", None, "payout_reminder"
    raise ReminderError("Unknown action")


# ---------------------------------------------------------------- daily run

def _due_today(r, today):
    if r.last_sent_at and timezone.localtime(r.last_sent_at).date() == today:
        return False
    if r.frequency == "WEEKLY":
        return today.weekday() == r.weekday
    if r.frequency == "MONTHLY":
        return today.day == r.month_day
    return True  # DAILY, and NONE (balance checked every day)


def _available(w):
    if w.kind == "BUSINESS":
        from payments.utils.entity_wallets import available_amount

        return available_amount(w)
    from payments.utils.user_wallets import account_balance

    return account_balance(w.account_number)


def _recipients(r):
    w = r.wallet
    if w.kind == "PERSONAL":
        return [w.holder] if w.holder_id else []
    from payments.utils.entity_wallets import business_admin

    people = {}
    for u in (w.holder, getattr(w.entity, "owner", None), business_admin(w.entity), r.set_by):
        if u is not None and getattr(u, "is_active", True):
            people.setdefault(u.pk, u)
    return list(people.values())


def _send(r, available):
    from core.notify import deliver_to_users

    w = r.wallet
    account = r.user_payout_account or r.entity_payout_account
    to = f" to {account.account_name} ({_mask(account.account_number)})" if account else ""
    if w.kind == "BUSINESS":
        subject = f"{w.entity.title}: KES {available:,.0f} ready to pay out"
        lines = [f"{w.entity.title}'s collection wallet holds KES {available:,.0f}.",
                 f"Pay it out{to} on WaziPOS: Profile → Business wallet → Pay out (you confirm with an OTP).",
                 "Change or stop this reminder on the Business wallet page."]
    else:
        subject = f"KES {available:,.0f} ready to pay out"
        lines = [f"Your WaziPOS wallet holds KES {available:,.0f}.",
                 f"Pay it out{to} on WaziPOS: Shopping → My Wallet → Pay out (you confirm with an OTP).",
                 "Change or stop this reminder on My Wallet."]
    deliver_to_users(_recipients(r), subject, lines, email=r.email, sms=r.sms, push=r.push,
                     sms_text=f"{subject}. Open WaziPOS to pay out.", data={"type": "payout_reminder", "scope": w.kind})


def send_due_reminders():
    """Daily: remind holders whose reminder is due and whose wallet holds enough. Returns the number sent."""
    from payments.models import JambopayAccounts, PayoutReminders

    today = timezone.localdate()
    sent = 0
    rows = (PayoutReminders.objects.filter(is_active=True, wallet__status=JambopayAccounts.Status.ACTIVE)
            .exclude(wallet__account_number=None).exclude(wallet__account_number="")
            .select_related("wallet", "wallet__holder", "wallet__entity", "set_by", "user_payout_account", "entity_payout_account"))
    for r in rows:
        try:
            if not _due_today(r, today):
                continue
            available = _available(r.wallet)
            if available is None:
                continue  # JamboPay can't be asked just now: try again tomorrow
            floor = max(MIN_PAYOUT, r.min_balance or Decimal("0"))
            if available < floor:
                if r.frequency == "NONE" and not r.armed:
                    r.armed = True
                    r.save(update_fields=["armed", "updated"])
                continue
            if r.frequency == "NONE" and not r.armed:
                continue
            _send(r, available)
            r.last_sent_at, r.last_balance, r.armed = timezone.now(), available, r.frequency != "NONE"
            r.save(update_fields=["last_sent_at", "last_balance", "armed", "updated"])
            sent += 1
        except Exception as e:  # noqa: BLE001 - one reminder never stops the others
            create_log("error", f"Payout reminder {r.pk} failed: {type(e).__name__}: {e}")
    return sent
