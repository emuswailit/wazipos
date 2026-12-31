# authentication/system_settings.py
#
# System-wide constants (authentication.SystemSettings) — seen and changed ONLY by the system super
# admin (Users.is_superuser), each change confirmed with a 6-digit code SMSed to their phone and kept
# in SystemSettingChanges. Secrets and server settings stay in backend/.env.
#
#   get(key)                    the value (the registry default when there is no row)
#   POST /api/v1/authentication/system-settings   (system super admin)
#     GetSystemSettings                      -> {settings: [...], history: [...]}
#     RequestSystemSettingsOtp               -> a code by SMS (valid 10 minutes)
#     ChangeSystemSetting {key, value, otp, reason?} -> the setting
#
# The values below are starting points: tune them from real token spend per business.

import logging
import secrets
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions
from rest_framework.decorators import api_view, permission_classes

from core.responses import custom_errors_response, custom_success_message

log = logging.getLogger(__name__)

OTP_TTL_MINUTES = 10
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_SECONDS = 60

DEFAULT_TIERS = [
    {"name": "Bronze", "min_active": 10, "bonus_pct": 1},
    {"name": "Silver", "min_active": 30, "bonus_pct": 2},
    {"name": "Gold", "min_active": 75, "bonus_pct": 4},
]
DEFAULT_STOCKTAKE_BANDS = [
    {"max_skus": 300, "tokens": 3000},
    {"max_skus": 1000, "tokens": 6000},
    {"max_skus": 3000, "tokens": 10000},
    {"max_skus": None, "tokens": 15000},
]

# key: (type, default, min, max, category, label, help)
REGISTRY = {
    # ---- payouts
    "network.payout_cycle_days": ("int", 30, 1, 365, "Payouts", "Payout cycle (days)",
                                  "Earnings are added up and paid out once per cycle: agents and field assistants to their user wallets, super agents to their collection wallets."),
    "network.min_payout": ("money", 100, 10, 100000, "Payouts", "Least payout (KES)",
                           "Smaller totals are carried to the next cycle."),
    "network.wht_pct": ("pct", 5, 0, 30, "Payouts", "Withholding tax (%)",
                        "Deducted from each payout and remitted to KRA by WaziPOS (Admin → Super agents → Payouts → tax report). Confirm the rate with your tax adviser."),
    "network.wht_threshold_kes": ("money", 0, 0, 10000000, "Payouts", "Withholding tax from (KES)",
                                  "No tax is withheld from payouts smaller than this; 0 withholds from every payout."),
    "network.vat_pct": ("pct", 16, 0, 30, "Payouts", "VAT on super agent commission (%)",
                        "Added on top of the commission paid to VAT-registered super agents (they invoice WaziPOS with VAT)."),
    # ---- activation and retention
    "network.activation_bounty": ("money", 500, 0, 100000, "Activation", "Activation bounty (KES)",
                                  "Paid to the agent for every business that activates."),
    "network.activation_first_pct": ("pct", 50, 0, 100, "Activation", "Paid on activation (%)",
                                     "The rest of the bounty is paid at the retention check if the business still trades."),
    "network.activation_window_days": ("int", 30, 1, 180, "Activation", "Activation window (days)",
                                       "Days from onboarding within which the business must reach the activation orders."),
    "network.activation_min_orders": ("int", 20, 1, 10000, "Activation", "Orders to activate",
                                      "Customer payments the business must process (approved, within the window) to activate."),
    "network.retention_day": ("int", 60, 7, 365, "Activation", "Retention check (day)",
                              "Days after onboarding when the second half of the bounty is decided."),
    "network.retention_min_orders": ("int", 20, 0, 10000, "Activation", "Orders in the last 30 days to be retained",
                                     "And at least one paid token top-up."),
    "network.activation_min_paid_kes": ("money", 300, 0, 100000, "Activation", "Tokens paid to activate (KES)",
                                        "Tokens the business itself must have bought (not the agent, their field assistants or super agent) "
                                        "before the activation bounty. A bounty part bigger than what the business paid waits for WaziPOS."),
    "network.retention_min_paid_kes": ("money", 600, 0, 100000, "Activation", "Tokens paid to be retained (KES)",
                                       "Total tokens the business itself must have bought by the retention check."),
    # ---- usage share
    "network.usage_share_y1_pct": ("pct", 15, 0, 100, "Usage share", "Agent usage share, year 1 (%)",
                                   "Of the tokens the business actually uses, capped by what it has paid for."),
    "network.usage_share_y2_pct": ("pct", 7.5, 0, 100, "Usage share", "Agent usage share, year 2 (%)",
                                   "From the second year after onboarding; nothing after year 2."),
    "network.override_pct": ("pct", 5, 0, 100, "Usage share", "Super agent override (%)",
                             "Of the same usage, to the super agent, out of WaziPOS's share."),
    "network.tiers": ("tiers", DEFAULT_TIERS, None, None, "Usage share", "Agent tiers",
                      "Active businesses an agent needs for each tier, and the extra usage share it adds."),
    # ---- controls
    "network.starter_tokens_max": ("int", 200, 0, 100000, "Controls", "Starter tokens per business",
                                   "The most an agent may give a new business, funded by WaziPOS."),
    "network.monthly_budget_kes": ("money", 200000, 0, 100000000, "Controls", "Monthly bounty budget (KES)",
                                   "Bounties and starter tokens past this in a calendar month are held for review."),
    "network.kyc_grace_days": ("int", 30, 0, 365, "Controls", "Days to complete checks (existing people)",
                               "Existing agents and field assistants get this long to finish identity checks and a wallet; earnings are held meanwhile."),
    "network.checkin_radius_m": ("int", 300, 25, 5000, "Controls", "Check-in radius (metres)",
                                 "An agent onboarding a business must be this close to its pin."),
    "network.lead_lock_days": ("int", 30, 1, 365, "Controls", "Lead lock (days)",
                               "A registered lead belongs to its agent this long."),
    "network.terms_grace_days": ("int", 30, 0, 365, "Controls", "Days to accept new terms",
                                 "When the network terms change, people have this long to accept the new version before their role pauses."),
    "network.dispute_reply_days": ("int", 5, 1, 60, "Controls", "Dispute reply target (days)",
                                   "WaziPOS admins are reminded daily about disputes open longer than this."),
    "network.id_photo_retention_years": ("int", 7, 1, 20, "Controls", "Keep ID photos of people who left (years)",
                                         "ID photos of people who left the network, own no business and work for none are deleted this long after they left."),
    # ---- tax (Kenya; confirm with a tax adviser when the Finance Act changes them)
    "tax.vat_standard_pct": ("pct", 16, 0, 30, "Tax", "VAT standard rate (%)",
                             "Charged by VAT-registered businesses on standard-rated goods and services (code B)."),
    "tax.vat_reduced_pct": ("pct", 8, 0, 30, "Tax", "VAT reduced rate (%)",
                            "Petroleum products and others the VAT Act rates lower (code E)."),
    "tax.vat_threshold_kes": ("money", 5000000, 0, 100000000, "Tax", "VAT registration threshold (KES a year)",
                              "Businesses not VAT-registered are told to register once their WaziPOS sales reach this in 12 months."),
    "tax.tot_threshold_kes": ("money", 1000000, 0, 100000000, "Tax", "Turnover Tax from (KES a year)",
                              "Businesses not VAT-registered get a Turnover Tax note once their WaziPOS sales reach this in 12 months."),
    "tax.tot_ceiling_kes": ("money", 25000000, 0, 100000000, "Tax", "Turnover Tax up to (KES a year)",
                            "The top of the Turnover Tax band, quoted in the note."),
    "tax.tot_pct": ("pct", 3, 0, 30, "Tax", "Turnover Tax rate (%)",
                    "Paid by the business on gross sales, never charged to customers; quoted in notes and reminders."),
    "tax.reminder_days": ("int", 30, 7, 365, "Tax", "Remind about missing tax details every (days)",
                          "Businesses without their legal form, KRA PIN or PIN certificate are reminded this often."),
    "tax.deadline_reminder_day": ("int", 15, 1, 19, "Tax", "Return reminder day of the month",
                                  "VAT and Turnover Tax returns are due on the 20th; businesses are reminded on this day."),
    # ---- services
    "stocktake.bands": ("bands", DEFAULT_STOCKTAKE_BANDS, None, None, "Services", "Stock-take prices (tokens)",
                        "Price by the number of SKUs counted; the agent quotes within the band."),
    "stocktake.agent_share_pct": ("pct", 20, 0, 100, "Services", "Agent share of a stock-take fee (%)",
                                  "The agent's service earnings; field assistants are paid days × rate on top."),
    # ---- charges that start on a date (billing/charges.py): empty = free
    "billing.notice_days": ("int", 30, 0, 90, "Token charges", "Notice before a new charge starts (days)",
                            "The first start date you can pick is this many days away. Businesses are told by email and in the app."),
    **{f"billing.start.{key}": ("date", None, None, None, "Token charges", label, help_text) for key, label, help_text in (
        ("sacco", "Sacco member payments", "1 token for each payment made through WaziPOS, 0.5 when under KES 200. Payments an official records are free."),
        ("rent", "Rent payments", "0.2% of the rent, from 5 to 50 tokens."),
        ("parking", "Parking payments", "0.5% of the payment, from 0.5 to 5 tokens."),
        ("wifi", "WiFi packages", "0.5% of the package price, from 0.2 to 10 tokens."),
        ("events", "Event check-ins", "2 tokens for each person checked in, their coupon SMS included."),
        ("farm", "Farm monthly customers' payments", "0.4% of the payment, from 0.5 to 40 tokens."),
        ("sms", "Automatic SMS", "Booking, farm bill and sacco SMS to customers: 50 a month free, then 1 token each. Security codes are always free."),
        ("shops", "Higher monthly ceiling for general shops", "From 3,000 to 4,000 tokens a month. Welcome tokens stay at 3,000."),
    )},
}


class SettingError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message


def _model():
    from authentication.models import SystemSettings

    return SystemSettings


def get(key):
    """The current value (the registry default when unset). Decimals for money / pct."""
    spec = REGISTRY.get(key)
    if spec is None:
        raise KeyError(key)
    try:
        row = _model().objects.filter(key=key).first()
    except Exception:  # noqa: BLE001 - before the table exists
        row = None
    value = row.value if row is not None and row.value is not None else spec[1]
    if spec[0] in ("money", "pct"):
        return Decimal(str(value))
    if spec[0] == "int":
        return int(value)
    return value


def _clean(key, raw):
    kind, _default, low, high, *_ = REGISTRY[key]
    if kind in ("int", "money", "pct"):
        try:
            num = Decimal(str(raw).strip())
        except (InvalidOperation, ValueError):
            raise SettingError("Enter a number")
        if kind == "int" and num != num.to_integral_value():
            raise SettingError("Enter a whole number")
        if low is not None and num < Decimal(str(low)) or high is not None and num > Decimal(str(high)):
            raise SettingError(f"Must be from {low} to {high}")
        return int(num) if kind == "int" else float(num)
    if kind == "tiers":
        if not isinstance(raw, list) or not raw:
            raise SettingError("Give at least one tier")
        out, last = [], -1
        for t in raw:
            try:
                name = str(t["name"]).strip()[:30]
                need = int(t["min_active"])
                bonus = float(Decimal(str(t["bonus_pct"])))
            except (KeyError, TypeError, ValueError, InvalidOperation):
                raise SettingError("Each tier needs a name, min_active and bonus_pct")
            if not name or need <= last or not 0 <= bonus <= 50:
                raise SettingError("Tiers go up in active businesses; bonus 0 to 50%")
            last = need
            out.append({"name": name, "min_active": need, "bonus_pct": bonus})
        return out
    if kind == "bands":
        if not isinstance(raw, list) or not raw:
            raise SettingError("Give at least one price band")
        out, last = [], 0
        for i, b in enumerate(raw):
            try:
                top = None if b.get("max_skus") in (None, "") else int(b["max_skus"])
                tokens = int(b["tokens"])
            except (AttributeError, KeyError, TypeError, ValueError):
                raise SettingError("Each band needs max_skus (empty for the last) and tokens")
            if tokens <= 0 or (top is not None and top <= last) or (top is None and i != len(raw) - 1):
                raise SettingError("Bands go up in SKUs; only the last has no maximum; prices above 0")
            last = top or last
            out.append({"max_skus": top, "tokens": tokens})
        if out[-1]["max_skus"] is not None:
            raise SettingError("The last band must have no maximum")
        return out
    if kind == "date":
        text = str(raw or "").strip()[:10]
        if not text:
            return None  # off
        try:
            day = date.fromisoformat(text)
        except ValueError:
            raise SettingError("Pick a date")
        first = timezone.localdate() + timedelta(days=get("billing.notice_days"))
        if day < first:
            raise SettingError(f"Businesses get notice first: the earliest date is {first:%d %b %Y}")
        return day.isoformat()
    raise SettingError("Unknown setting type")


def _out(key):
    kind, default, low, high, category, label, help_text = REGISTRY[key]
    try:
        row = _model().objects.filter(key=key).select_related("updated_by").first()
    except Exception:  # noqa: BLE001
        row = None
    value = row.value if row is not None and row.value is not None else default
    extra = {}
    if kind == "date":  # a token charge: is it on, and what the last 30 days would have brought in
        from billing import charges

        name = key.removeprefix(charges.PREFIX)
        past = charges.would_have(name)
        extra = {"is_on": charges.is_on(name), "first_day": (timezone.localdate() + timedelta(days=get("billing.notice_days"))).isoformat(),
                 "would_have": {"tokens": str(past["tokens"]), "businesses": past["businesses"]} if past else None}
    return {
        **extra,
        "key": key, "type": kind, "value": value, "default": default, "min": low, "max": high,
        "category": category, "label": label, "help": help_text, "is_default": row is None or row.value is None,
        "updated": row.updated.isoformat() if row is not None and row.updated else None,
        "updated_by": (row.updated_by.email if row is not None and row.updated_by_id else None),
    }


def all_out():
    from authentication.models import SystemSettingChanges

    history = [
        {"key": h.key, "old": h.old_value, "new": h.new_value, "reason": h.reason,
         "by": h.changed_by.email if h.changed_by_id else None, "at": h.created.isoformat()}
        for h in SystemSettingChanges.objects.select_related("changed_by")[:100]
    ]
    return {"settings": [_out(k) for k in REGISTRY], "history": history}


def _require_superuser(user):
    if not (user and user.is_authenticated and user.is_superuser):
        raise SettingError("Only the system super admin can see or change system settings")


def request_otp(user):
    from authentication.models import SystemSettingOtps
    from core.utils import send_sms

    _require_superuser(user)
    if not user.phone:
        raise SettingError("Add a phone number to your account first")
    row = SystemSettingOtps.objects.filter(user=user).first()
    if row is not None and (timezone.now() - row.sent_at).total_seconds() < OTP_RESEND_SECONDS:
        raise SettingError("A code was just sent. Wait a minute before asking for another.")
    code = f"{secrets.randbelow(10**6):06d}"
    SystemSettingOtps.objects.update_or_create(user=user, defaults={
        "code_hash": make_password(code), "expires": timezone.now() + timezone.timedelta(minutes=OTP_TTL_MINUTES), "attempts": 0,
    })
    errors, _ = send_sms(user.phone, f"WaziPOS: {code} is your code to change system settings. It expires in {OTP_TTL_MINUTES} minutes. Do not share it.")
    if errors:
        raise SettingError(f"The code could not be sent: {errors[0]}")


def _check_otp(user, otp):
    from authentication.models import SystemSettingOtps

    row = SystemSettingOtps.objects.filter(user=user).first()
    otp = str(otp or "").strip()
    if row is None or row.expires < timezone.now():
        raise SettingError("Ask for a code first (it expires after 10 minutes)")
    if row.attempts >= OTP_MAX_ATTEMPTS:
        raise SettingError("Too many wrong codes. Ask for a new one.")
    if not (otp.isdigit() and check_password(otp, row.code_hash)):
        row.attempts += 1
        row.save(update_fields=["attempts"])
        raise SettingError("That code is not right")
    row.delete()


def change(user, data):
    from authentication.models import SystemSettingChanges

    _require_superuser(user)
    key = str(data.get("key") or "").strip()
    if key not in REGISTRY:
        raise SettingError("Unknown setting")
    reset = str(data.get("reset", "")).lower() in ("true", "1", "yes")
    value = None if reset else _clean(key, data.get("value"))
    _check_otp(user, data.get("otp"))
    Model = _model()
    with transaction.atomic():
        row = Model.objects.select_for_update().filter(key=key).first()
        old = row.value if row is not None else None
        if row is None:
            row = Model(key=key)
        row.value = value
        row.updated_by = user
        row.save()
        SystemSettingChanges.objects.create(key=key, old_value=old, new_value=value, changed_by=user,
                                            reason=str(data.get("reason") or "").strip()[:300])
    log.info("System setting %s changed by %s: %r -> %r", key, user.pk, old, value)
    try:
        from core.notify import notify_users
        from authentication.models import Users

        admins = list(Users.objects.filter(is_superuser=True, is_active=True)) + list(Users.objects.filter(is_staff=True, is_active=True)[:20])
        notify_users(list({u.pk: u for u in admins}.values()), "WaziPOS system setting changed",
                     [f"{REGISTRY[key][5]}: {old if old is not None else 'default'} → {value if value is not None else 'default'}.",
                      f"Changed by {user.email}."], email=True, sms=False, push=False, data={"type": "system_settings"})
    except Exception as e:  # noqa: BLE001
        log.warning("Settings change notice not sent: %s", e)
    return _out(key)


class SuperuserOnly(permissions.BasePermission):
    message = "Only the system super admin can do this."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_superuser)


@api_view(["POST"])
@permission_classes([SuperuserOnly])
def systemSettingsAPIView(request):
    action = request.data.get("action")
    try:
        if action == "GetSystemSettings":
            return custom_success_message(0, "System settings", all_out(), "data")
        if action == "RequestSystemSettingsOtp":
            request_otp(request.user)
            return custom_success_message(0, "Code sent to your phone", {"sent": True}, "data")
        if action == "ChangeSystemSetting":
            return custom_success_message(0, "Setting saved", change(request.user, request.data), "setting")
    except SettingError as e:
        return custom_errors_response(1, e.message, [e.message])
    return custom_errors_response(1, "Unknown action", [f"Action {action} is unknown"])
