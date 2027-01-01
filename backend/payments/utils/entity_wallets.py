# payments/utils/entity_wallets.py
#
# A business's own collection wallet (payments.JambopayAccounts kind BUSINESS, one current wallet
# per entity, named "<BUSINESS TITLE> - collection account"). Its `holder` is the owner, `phone`
# the mobile-money number it is opened on, `status` AWAITING_CODE -> PENDING -> ACTIVE (or FAILED;
# DISCONNECTED when not held by the owner; SUSPENDED when stopped).
#
# WHO GETS ONE (wallet_rule)
#   OPTIONAL   every business type except manufacturers (and the platform business, banks
#              and charities, which have their own wallet in the charities app) — transport
#              companies included. Asked for when the business is created
#              (entity_details.collection_wallet = true) or any time later from
#              Profile -> Business wallet (OpenMyCollectionWallet).
#   With a wallet, customers' mobile-money payments land in it; without one, WaziPOS
#   collects them in its collection account and the payout ledger pays the business's
#   payout account. Orders being delivered always go through WaziPOS (riders are paid there).
#
# OPENING
#   The wallet is opened on the JamboPay profile of its ADMINISTRATOR, who is ALWAYS the business
#   owner (user rule, 2026-12-11): the entity owner and the collection account's holder must be
#   the same person. Appointing an employee is refused, and a wallet held by anyone else (opened
#   before the rule, or the business changed owner) is DISCONNECTED: pay-ins go back through
#   WaziPOS and the owner is asked to open a new collection account. Two checks, always:
#     1. national ID  -> verified with IPRS;
#     2. mobile-money number (Safaricom / Airtel) -> a code is SMSed to it
#        (status AWAITING_CODE) and must be entered back.
#   Only then is JamboPay asked to open the wallet. JamboPay sends payout OTPs to that number.
#     * at creation (optional): the owner, with their IPRS-verified ID and
#       entity_details.collection_wallet_phone (default: their phone); the code is SMSed after
#       the commit and entered on Profile -> Business wallet;
#     * later: the owner starts it for themselves (Profile -> Business wallet).
#   Internal callers (sacco / company wallets opened for vehicles) open without the code only
#   when the number is the administrator's own phone, already confirmed by SMS code.
#
# PAYOUTS (EntityWalletPayouts) — WaziPOS's own checks on business wallets (user rule, 2026-12-11;
# opening the JamboPay account itself is standard):
#   1. a MAKER asks for it (or consents, when the owner / business administrator asked) — any one of
#      the makers, where the owner set any;
#   2. EVERY CHECKER consents, where the owner set any;
#   3. the BUSINESS ADMINISTRATOR (Entities.administrator) consents, when it is someone other than the owner;
#   4. the OWNER, who holds the wallet (row.holder), generates the JamboPay OTP
#      (sent to the wallet's number) and enters it.
#   Owner = administrator and no makers / checkers: the wallet works like a personal wallet (the owner
#   asks and releases). Only the owner sets makers / checkers and changes the business administrator.
#   Makers, checkers, the administrator and the owner are all different people; a maker or checker who
#   is no longer an active employee is ignored (cannot block payouts). No PINs: every
#   payout is released with an OTP (ReleaseCollectionWalletPayoutWithPin is switched off).
#
# Routing (user rule, 2026-12-30): collection_target(entity, reference, order) is the account a
# pay-in goes to: always the business's own wallet, delivery orders included (goods + freight),
# recorded in WalletCollections so the payout ledger leaves it out. No escrow. The business pays
# its riders and couriers itself (payments/utils/delivery_pay.py). Every pay-in is recorded in
# PayInRoutes: payer, account paid into, amount, route.

import logging
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone

log = logging.getLogger(__name__)

# Manufacturers have one too since 2026-12-15: no collection account, no remote orders.
NO_WALLET_TYPES = {"Default", "Bank", "Charity"}
# Every wallet is optional (transport companies included) except super agents', whose override
# commission is paid into it (network app): they can't be approved without one.
WALLET_REQUIRED_TYPES = {"SuperAgent"}

# JambopayAccounts statuses as this flow uses them.
SETUP_OPEN = "ACTIVE"
SETUP_PENDING = "PENDING"
SETUP_FAILED = "FAILED"
SETUP_AWAITING_PHONE_CODE = "AWAITING_CODE"
# The wallet was not held by the business owner: no longer used (see disconnect_foreign_wallets).
SETUP_DISCONNECTED = "DISCONNECTED"
SETUP_SUSPENDED = "SUSPENDED"
# What the app shows for each status (unchanged from before the accounts merge).
SETUP_LABELS = {"ACTIVE": "OPEN", "AWAITING_CODE": "AWAITING_PHONE_CODE"}


def setup_label(row):
    return SETUP_LABELS.get(row.status, row.status) if row is not None else None

OWNER_ONLY_MESSAGE = (
    "The collection account must be held by the business owner. The owner opens a new one "
    "from Profile → Business wallet with their own national ID and mobile-money number."
)

PHONE_CODE_TTL_MINUTES = 15
PHONE_CODE_MAX_ATTEMPTS = 5
PHONE_CODE_RESEND_SECONDS = 60

MIN_PAYOUT = Decimal("10")
OTP_RESEND_SECONDS = 60


class EntityWalletError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def wallet_rule(entity_type):
    """'REQUIRED' | 'OPTIONAL' | None for an entity type."""
    t = str(entity_type or "")
    if not t or t in NO_WALLET_TYPES:
        return None
    if t in WALLET_REQUIRED_TYPES:
        return "REQUIRED"
    return "OPTIONAL"


def wallet_name(entity):
    return f"{entity.title} - collection account"


def collection_wallet(entity):
    """
    The business's own collection wallet opened through this flow, or None. Only a wallet held
    by the business OWNER counts: one held by anyone else is never used (pay-ins go to WaziPOS).
    The exception is a SACCO's wallet on the SACCO's own number (entity_number): it outlives its holder.
    """
    if not entity or not entity.owner_id:
        return None
    from django.db.models import Q

    from payments.models import JambopayAccounts

    return (
        JambopayAccounts.objects.filter(kind="BUSINESS", entity=entity, status=SETUP_OPEN)
        .filter(Q(holder_id=entity.owner_id) | Q(entity_number=True))
        .exclude(account_number=None).exclude(account_number="").order_by("-created").first()
    )


def takes_payments(entity):
    """
    User rule (2026-12-15): a business takes NOTHING through WaziPOS without its own open
    collection account: no mobile-money, wallet or card payments, and no remote orders (the
    online market). Without one it may only record cash and credit sales. Demo businesses pass.
    """
    if entity is None:
        return False
    if is_demo_pay_in(entity):
        return True
    from payments.utils.collection import collect_all_on
    from saccos.whitelabel import is_sacco

    if is_sacco(entity):
        return collection_wallet(entity) is not None  # its members' money goes nowhere else
    if collect_all_on():
        return True  # collect-all mode: WaziPOS collects; payouts wait for a payout account
    return collection_wallet(entity) is not None


def offline_only_message(entity, buyer=True):
    name = getattr(entity, "title", None) or "This business"
    if buyer:
        return (f"{name} isn't taking online orders or M-Pesa / Airtel Money payments through WaziPOS yet. "
                "Pay in cash at the business, or on credit if they offer it.")
    return (f"{name} has no collection account, so it can only take cash and credit sales. Open it "
            "(Profile → Business wallet) to take M-Pesa, Airtel Money and wallet payments and orders from the online market.")


def require_takings(entity, buyer=True):
    """Raises EntityWalletError when the business can't take payments through WaziPOS."""
    if not takes_payments(entity):
        raise EntityWalletError(offline_only_message(entity, buyer))


def remote_order_errors(seller, user):
    """[] when `user` may order from `seller`: its own staff always may (cash / credit); anyone else
    only when the seller has an open collection account. Otherwise [message]."""
    if seller is None or getattr(user, "entity_id", None) == seller.pk or takes_payments(seller):
        return []
    return [offline_only_message(seller)]


def record_business_wallet(entity, holder, number, name=None, phone=None, currency="KES"):
    """
    A business wallet opened at JamboPay by an older path (white-label account creation): recorded
    as the entity's BUSINESS row. One current wallet per entity: an open one stays and is returned.
    Returns the row, or None when the number belongs to another account.
    """
    from payments.models import JambopayAccounts

    number = str(number or "").strip()[:64]
    if not entity or not number:
        return None
    other = JambopayAccounts.objects.filter(account_number=number).first()
    if other is not None:
        return other if other.kind == "BUSINESS" and other.entity_id == entity.pk else None
    row = JambopayAccounts.business(entity)
    if row is not None and row.account_number and row.status in JambopayAccounts.USABLE:
        return row
    row = row or JambopayAccounts(kind="BUSINESS", entity=entity)
    row.holder = holder or row.holder
    row.account_number, row.account_name = number, (name or entity.title or "")[:256] or None
    row.phone = phone or row.phone
    row.currency = (currency or "KES")[:8]
    row.status, row.note = SETUP_OPEN, None
    row.save()
    return row


def _holder_id(row):
    """The user the wallet's JamboPay account is held by."""
    return row.holder_id


def held_by_owner(row):
    return bool(row is not None and row.entity.owner_id and _holder_id(row) == row.entity.owner_id)


def disconnect_foreign_wallets(entity, notify=True):
    """
    Owner-only rule: every collection wallet of `entity` whose holder is not the current owner is
    disconnected (inactive, setup DISCONNECTED) and its open payouts cancelled; a wallet still being
    set up by someone else is stopped. The owner (and the holder) are told to open a new one.
    Returns the number of rows changed. Safe to call repeatedly.
    """
    from payments.models import EntityWalletPayouts, JambopayAccounts

    if not entity:
        return 0
    rows = JambopayAccounts.objects.filter(kind="BUSINESS", entity=entity).exclude(
        status=SETUP_DISCONNECTED).exclude(status=SETUP_OPEN, entity_number=True).select_related("entity", "holder")
    if entity.owner_id:
        rows = rows.exclude(holder_id=entity.owner_id)
    changed = 0
    for row in rows:
        holder = row.holder
        was_open = bool(row.account_number) and row.status == SETUP_OPEN
        name = _person(holder)["name"] if holder is not None else "someone else"
        row.status = SETUP_DISCONNECTED
        row.note = (f"Disconnected: held by {name}, not the business owner. {OWNER_ONLY_MESSAGE}")[:300]
        row.phone_code_hash, row.phone_code_expires, row.phone_code_attempts = None, None, 0
        row.save()
        changed += 1
        P = EntityWalletPayouts.Status
        EntityWalletPayouts.objects.filter(
            wallet=row, status__in=(P.PENDING_MAKER, P.PENDING_CHECKER, P.PENDING_ADMIN, P.OTP_SENT)
        ).update(status=P.CANCELLED, note="Cancelled: the collection account is not held by the business owner")
        log.warning("Entity %s collection wallet %s disconnected: holder %s is not the owner %s",
                    entity.pk, row.account_number or row.pk, _holder_id(row), entity.owner_id)
        if notify and (was_open or row.account_number):
            _notify([entity.owner, holder if holder is not None and holder.pk != entity.owner_id else None],
                    f"{entity.title} collection account disconnected",
                    [f"Collection account {row.account_number} is held by {name}, not the business owner, so it is no longer used.",
                     "Customer payments now go through WaziPOS and reach your payout account.",
                     OWNER_ONLY_MESSAGE], sms=True)
    return changed


def setup_row(entity):
    """The open wallet, else the row of a wallet being set up (pending / failed / awaiting the code)."""
    if not entity:
        return None
    from payments.models import JambopayAccounts

    return collection_wallet(entity) or JambopayAccounts.business(entity) or (
        JambopayAccounts.objects.filter(kind="BUSINESS", entity=entity).order_by("-created").first()
    )


def administrator_of(row):
    """The wallet's holder (always the business owner): set when it was opened, else the owner."""
    if row is None:
        return None
    return row.holder if row.holder_id else row.entity.owner


# ---------------------------------------------------------------- people

def _member_ids(entity):
    """User ids of the owner and the business's active employees."""
    from employees.models import Employees

    ids = set(Employees.objects.filter(entity=entity, is_active="true").values_list("user_id", flat=True))
    if entity.owner_id:
        ids.add(entity.owner_id)
    return ids


def _member(entity, user_id, label):
    """The user `user_id` if they are the owner or an active employee of the business."""
    from authentication.models import Users

    user = Users.objects.filter(pk=str(user_id or "").strip() or None).first()
    if user is None or user.pk not in _member_ids(entity):
        raise EntityWalletError(f"The {label} must be the owner or an active employee of {entity.title}")
    return user


def _person(user):
    if user is None:
        return None
    name = " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x) or user.email or str(user.pk)
    return {"id": str(user.pk), "name": name, "phone": user.phone}


def _still_serving(row, ids):
    """
    Only makers / checkers still working at the business count: someone who left (employee no
    longer active) is ignored, so they cannot block payouts. Never the owner or the business
    administrator, who consent in their own right.
    """
    entity = getattr(row, "entity", None)
    if entity is None or not ids:
        return ids
    members = _member_ids(entity)
    admin = business_admin(entity)
    return {i for i in ids if i in members and i != entity.owner_id and (admin is None or i != admin.pk)}


def _sacco_rules(entity):
    """A SACCO's own wallet: the treasurer asks, the chairperson and the secretary both authorise, the
    treasurer releases with the OTP (saccos/payouts.py)."""
    from saccos.whitelabel import own_wallet

    return own_wallet(entity)


def maker_ids(row):
    """Every maker still at the business (the owner's list). Such a SACCO's maker is its treasurer."""
    if row is None or row.pk is None:
        return set()
    if _sacco_rules(row.entity):
        from saccos.payouts import treasurer_ids

        return treasurer_ids(row.entity)
    return _still_serving(row, set(row.makers.values_list("pk", flat=True)))


def checker_ids(row):
    """Every checker still at the business. A SACCO's are its chairperson and its secretary."""
    if row is None or row.pk is None:
        return set()
    if _sacco_rules(row.entity):
        from saccos.payouts import authorizer_ids

        return authorizer_ids(row.entity)
    return _still_serving(row, set(row.checkers.values_list("pk", flat=True)))


def payout_checkers(p):
    """Whose consent payout `p` can take. On a SACCO's loan to its chairperson or secretary, the vice
    chairperson's instead of theirs."""
    if _sacco_rules(p.entity):
        from saccos.payouts import authorizer_ids

        return authorizer_ids(p.entity, p)
    return checker_ids(p.wallet)


def business_admin(entity):
    """The business administrator when it is someone other than the owner (an active employee), else None."""
    if entity is None or not getattr(entity, "administrator_id", None) or entity.administrator_id == entity.owner_id:
        return None
    if _sacco_rules(entity):  # the treasurer, the chairperson and the secretary, nobody else
        return None
    if entity.administrator_id not in _member_ids(entity):
        return None
    return entity.administrator


def _roles_of(row, user, payout=None):
    """The caller's roles on this wallet: ADMINISTRATOR (holder, the owner) / MAKER / CHECKER / OWNER / BUSINESS_ADMINISTRATOR.
    payout: their roles on that payout (payout_checkers)."""
    roles = []
    if row is None or user is None:
        return roles
    admin = administrator_of(row)
    if admin is not None and admin.pk == user.pk:
        roles.append("ADMINISTRATOR")
    if user.pk in maker_ids(row):
        roles.append("MAKER")
    if user.pk in (checker_ids(row) if payout is None else payout_checkers(payout)):
        roles.append("CHECKER")
    if row.entity.owner_id == user.pk:
        roles.append("OWNER")
    ba = business_admin(row.entity)
    if ba is not None and ba.pk == user.pk:
        roles.append("BUSINESS_ADMINISTRATOR")
    return roles


def _can_manage(row_or_entity, user):
    """The owner (who is also the wallet's administrator) or WaziPOS staff: open the wallet."""
    entity = getattr(row_or_entity, "entity", row_or_entity)
    return bool(user.is_staff or entity.owner_id == user.pk)


def _notify(users, subject, lines, sms=False, data=None):
    try:
        from core.notify import notify_users

        notify_users([u for u in users if u is not None], subject, lines, email=True, sms=sms, push=True,
                     sms_text=f"{subject}. {lines[0]}" if lines else subject, data=data or {"type": "collection_wallet"})
    except Exception as e:  # noqa: BLE001 - a message never blocks the money flow
        log.warning("Collection wallet notice not sent: %s", e)


# ---------------------------------------------------------------- the administrator's identity

def _verify_administrator(admin, id_number, acting_user=None, override=False):
    """The administrator's national ID, checked with IPRS (once; a verified ID is reused). While IPRS
    is off: the owner's ID or passport number and photos have to be in (id_documents.py)."""
    from authentication.utils.iprs import IdentityError, iprs_on, is_verified, verify_identity

    if not iprs_on():
        given = str(id_number or "").strip().replace(" ", "").upper()
        if is_verified(admin) and given in ("", str(admin.identifier_number or "").strip().upper()):
            return
        if override and acting_user is not None and acting_user.is_staff:
            log.warning("Collection wallet ID override by staff %s for %s", acting_user.pk, admin.pk)
            return
        if is_verified(admin):
            raise EntityWalletError("That isn't the owner's ID or passport number on WaziPOS")
        raise EntityWalletError("Add the owner's ID or passport number and photos of it first")

    id_number = str(id_number or "").strip().replace(" ", "")
    if not id_number and str(admin.identifier_type or "") == "NationalId":
        id_number = str(admin.identifier_number or "").strip()
    if not id_number:
        raise EntityWalletError("Enter the administrator's national ID number")
    if is_verified(admin) and str(admin.identifier_number or "") == id_number:
        return
    try:
        verify_identity(admin, id_number)
    except IdentityError as e:
        if override and acting_user is not None and acting_user.is_staff:
            log.warning("Collection wallet IPRS override by staff %s for %s: %s", acting_user.pk, admin.pk, e.message)
            return
        raise EntityWalletError(f"National ID not verified: {e.message}", e.errors)


def _mobile_money(phone):
    from payments.utils.user_wallets import _msisdn

    telco, msisdn = _msisdn(phone)
    if not telco or not msisdn:
        raise EntityWalletError("Enter the administrator's Safaricom or Airtel mobile-money number")
    return msisdn


# ---------------------------------------------------------------- opening

def _pending_row(entity, admin, msisdn, status, note=None):
    """Create / update the row of the business wallet while it is not open yet."""
    from payments.models import JambopayAccounts

    row = JambopayAccounts.business(entity)
    if row is not None and row.account_number and row.status == SETUP_OPEN:
        raise EntityWalletError(f"{entity.title} already has an open collection wallet")
    if row is None:
        row = JambopayAccounts(kind="BUSINESS", entity=entity, currency="KES")
    row.account_name = wallet_name(entity)
    row.holder = admin
    if msisdn:
        row.phone = msisdn
    row.status = status
    row.note = (note or "")[:300] or None
    row.save()
    return row


def _own_confirmed_phone(admin, msisdn):
    """The number is the administrator's own phone, already confirmed with an SMS code."""
    from payments.utils.user_wallets import _msisdn

    return bool(getattr(admin, "phone_verified_at", None)) and _msisdn(admin.phone)[1] == msisdn


def open_collection_wallet(entity, administrator=None, id_number=None, phone=None, acting_user=None, override=False, phone_confirmed=False):
    """
    Open the business's own JamboPay collection wallet on the OWNER's profile (idempotent): the
    owner is always its administrator; any other `administrator` is refused. Defaults: the owner's
    verified national ID; the number given before, else the owner's phone.
    The number must be confirmed: `phone_confirmed` (the code SMSed by start_setup was entered),
    or it is the administrator's own phone, already confirmed.
    """
    from payments.models import JambopayAccounts
    from payments.utils import user_wallets

    existing = collection_wallet(entity)
    if existing:
        return existing
    if not wallet_rule(entity.entity_type):
        raise EntityWalletError(f"{entity.title} collects through WaziPOS: no collection wallet for this type of business")
    disconnect_foreign_wallets(entity)
    row = setup_row(entity)
    admin = entity.owner
    if admin is None:
        raise EntityWalletError(f"{entity.title} has no owner to hold its collection wallet")
    if administrator is not None and administrator.pk != admin.pk:
        raise EntityWalletError(OWNER_ONLY_MESSAGE)
    msisdn = _mobile_money(phone or (row.phone if row is not None and row.holder_id == admin.pk else None) or admin.phone)
    _verify_administrator(admin, id_number, acting_user=acting_user, override=override)
    if not (phone_confirmed or _own_confirmed_phone(admin, msisdn)):
        raise EntityWalletError(f"Confirm {msisdn} with the code we SMS to it first (Profile → Business wallet)")

    row = _pending_row(entity, admin, msisdn, SETUP_PENDING)
    name = wallet_name(entity)
    try:
        msisdn, _profile, profile_errors = user_wallets.ensure_profile(admin, msisdn=msisdn)
        number = user_wallets.open_account(msisdn, name, "WaziPOS business collection account", profile_errors)
    except user_wallets.WalletError as e:
        _pending_row(entity, admin, msisdn, SETUP_FAILED, "; ".join(e.errors))
        raise EntityWalletError(f"{entity.title}'s collection wallet could not be opened", e.errors)
    if JambopayAccounts.objects.filter(account_number=number).exclude(pk=row.pk).exists():
        msg = "JamboPay returned a wallet already in use; check the business name and retry"
        _pending_row(entity, admin, msisdn, SETUP_FAILED, msg)
        raise EntityWalletError(msg)
    row.account_number = number
    row.account_name = name
    row.phone = msisdn
    row.holder = admin
    row.status = SETUP_OPEN
    row.note = None
    row.phone_code_hash, row.phone_code_expires, row.phone_code_attempts = None, None, 0
    row.save()
    # The holder can't also be a maker or checker.
    row.makers.remove(admin)
    row.checkers.remove(admin)
    _notify([admin, entity.owner], f"{entity.title} collection wallet open",
            [f"Wallet {number} is open. Customer payments now land in it.",
             f"Payouts from it are released with an OTP sent to {msisdn}."])
    return row


def send_phone_code(row):
    """SMS a fresh 6-digit code to the wallet's mobile-money number; only its hash is kept."""
    import secrets

    from django.contrib.auth.hashers import make_password

    from core.utils import send_sms

    if not row.phone:
        raise EntityWalletError("Enter the administrator's mobile-money number")
    if row.phone_code_expires and row.status == SETUP_AWAITING_PHONE_CODE:
        sent_at = row.phone_code_expires - timezone.timedelta(minutes=PHONE_CODE_TTL_MINUTES)
        if (timezone.now() - sent_at).total_seconds() < PHONE_CODE_RESEND_SECONDS:
            raise EntityWalletError("A code was just sent. Wait a minute before asking for another.")
    code = f"{secrets.randbelow(10**6):06d}"
    row.phone_code_hash = make_password(code)
    row.phone_code_expires = timezone.now() + timezone.timedelta(minutes=PHONE_CODE_TTL_MINUTES)
    row.phone_code_attempts = 0
    row.status = SETUP_AWAITING_PHONE_CODE
    row.note = f"Enter the code sent to {row.phone}"
    row.save()
    errors, _ = send_sms(
        row.phone,
        f"WaziPOS: {code} is your code to open {row.entity.title}'s collection wallet on this number. "
        f"It expires in {PHONE_CODE_TTL_MINUTES} minutes. Do not share it.",
    )
    if errors:
        row.note = f"The code could not be sent: {errors[0]}"[:300]
        row.save(update_fields=["note", "updated"])
        raise EntityWalletError("The code could not be sent", errors)
    return row


def start_setup(entity, admin, id_number=None, phone=None, acting_user=None, override=False):
    """Step 1: the owner's national ID passes IPRS, then a code is SMSed to their mobile-money number."""
    if admin is None or admin.pk != entity.owner_id:
        raise EntityWalletError(OWNER_ONLY_MESSAGE)
    disconnect_foreign_wallets(entity)
    msisdn = _mobile_money(phone or admin.phone)
    _verify_administrator(admin, id_number, acting_user=acting_user, override=override)
    row = _pending_row(entity, admin, msisdn, SETUP_AWAITING_PHONE_CODE)
    return send_phone_code(row)


def confirm_phone_code(entity, user, code, acting_user=None):
    """Step 2: the code from the SMS -> the wallet is opened."""
    from django.contrib.auth.hashers import check_password

    row = setup_row(entity)
    if row is None or row.status != SETUP_AWAITING_PHONE_CODE or not row.phone_code_hash:
        raise EntityWalletError("Start by giving the administrator's national ID and mobile-money number")
    admin = administrator_of(row)
    if admin is None or admin.pk != entity.owner_id:
        disconnect_foreign_wallets(entity)
        raise EntityWalletError(OWNER_ONLY_MESSAGE)
    if not (admin.pk == user.pk or user.is_staff):
        raise EntityWalletError("Only the business owner can enter the code")
    if row.phone_code_expires and row.phone_code_expires < timezone.now():
        raise EntityWalletError("The code has expired. Ask for a new one.")
    if row.phone_code_attempts >= PHONE_CODE_MAX_ATTEMPTS:
        raise EntityWalletError("Too many wrong codes. Ask for a new one.")
    code = str(code or "").strip()
    if not (code.isdigit() and check_password(code, row.phone_code_hash)):
        row.phone_code_attempts += 1
        row.save(update_fields=["phone_code_attempts", "updated"])
        raise EntityWalletError("That code is not right")
    row.phone_code_hash = None
    row.save(update_fields=["phone_code_hash", "updated"])
    return open_collection_wallet(entity, administrator=admin, phone=row.phone,
                                  acting_user=acting_user or user, phone_confirmed=True)


def schedule_collection_wallet(entity, phone=None):
    """
    Internal callers (vehicles' sacco / company wallet): open after the commit. Without a code it
    only opens when the number is the administrator's own confirmed phone; otherwise the
    administrator finishes it on Profile -> Business wallet.
    """
    if collection_wallet(entity):
        return
    entity_id = entity.pk

    def _open():
        from authentication.models import Entities

        try:
            open_collection_wallet(Entities.objects.get(pk=entity_id), phone=phone)
        except Exception as e:  # noqa: BLE001 - kept on the setup row; finished from Profile
            log.warning("Entity %s collection wallet not opened: %s", entity_id, e)
            try:
                row = setup_row(Entities.objects.get(pk=entity_id))
                if row is not None and row.status == SETUP_PENDING:
                    row.status, row.note = SETUP_FAILED, str(getattr(e, "message", e))[:300]
                    row.save(update_fields=["status", "note", "updated"])
            except Exception:  # noqa: BLE001
                pass

    transaction.on_commit(_open)


def on_entity_created(entity, details):
    """
    Called by create_local_entity. OPTIONAL for every type: only when the creator asked
    (entity_details.collection_wallet). The owner administers it; their ID was verified with
    IPRS to create the business. After the commit a code is SMSed to the mobile-money number
    (entity_details.collection_wallet_phone, default the owner's phone); the wallet opens once
    the code is entered (Profile -> Business wallet). Not asked: it can be opened any time later.
    """
    details = details or {}
    asked = str(details.get("collection_wallet", "")).lower() in ("true", "1", "yes", "on")
    if not (asked and wallet_rule(entity.entity_type) and entity.owner_id):
        return
    # Businesses no longer need an IPRS check to open; the wallet does. Without one, it is opened
    # later with the ID check (OpenMyCollectionWallet: {id_number, phone} -> IPRS -> SMS code).
    from authentication.utils.iprs import is_verified

    if not is_verified(entity.owner):
        log.info("Entity %s: collection wallet left for later (owner's ID not yet checked with IPRS)", entity.pk)
        return
    phone = str(details.get("collection_wallet_phone") or "").strip() or None
    try:
        msisdn = _mobile_money(phone or entity.owner.phone)
        row = _pending_row(entity, entity.owner, msisdn, SETUP_PENDING, "Sending the code to confirm the mobile-money number")
    except EntityWalletError as e:
        log.warning("Entity %s collection wallet not set up: %s", entity.pk, e.message)
        return
    row_id = row.pk

    def _send():
        from payments.models import JambopayAccounts

        r = JambopayAccounts.objects.filter(pk=row_id).select_related("entity").first()
        if r is None:
            return
        try:
            send_phone_code(r)
        except EntityWalletError as e:
            log.warning("Entity %s wallet code not sent: %s", entity.pk, e.message)
            r.status, r.note = SETUP_FAILED, f"{e.message}. Try again from Profile → Business wallet."[:300]
            r.save(update_fields=["status", "note", "updated"])

    transaction.on_commit(_send)


# ---------------------------------------------------------------- routing pay-ins

def route_for(entity, order=None):
    """
    (route, account_to) for a pay-in to this business: DIRECT, into its own collection wallet,
    goods and freight together (user rule, 2026-12-30: no escrow; the business pays its riders and
    couriers itself). A business without an open collection account takes no payments through
    WaziPOS (user rule, 2026-12-15): raises EntityWalletError (pay cash, or on credit).
    """
    from payments.utils.collection import collect_all_on, collection_account
    from saccos.whitelabel import is_sacco

    if is_demo_pay_in(entity):
        return "DEMO", demo_account()
    # A SACCO's members' money goes straight into its own wallet (Omaria, 2026-12-30), in collect-all mode too. Never into WaziPOS's account: nothing pays it on from there.
    if is_sacco(entity):
        wallet = collection_wallet(entity)
        if not wallet:
            raise EntityWalletError(f"{entity.title} hasn't opened its collection wallet yet. Pay at its office or bank for now.")
        return "DIRECT", wallet.account_number
    if collect_all_on():
        return "COLLECT", collection_account()  # paid out to the business's payout account
    wallet = collection_wallet(entity)
    if not wallet:
        raise EntityWalletError(offline_only_message(entity))
    return "DIRECT", wallet.account_number


def order_kind_of(order):
    """The payout ledger's name for this order's kind ("customer", "retailer"…), or ""."""
    if order is None:
        return ""
    try:
        from payments.utils.order_payouts import ORDER_LINK
        from logistics.models import Shipment

        model = type(order)
        for kind, link in ORDER_LINK.items():
            field = Shipment._meta.get_field(link.split("__")[0])
            if getattr(field, "related_model", None) is model:
                return kind
    except Exception:  # noqa: BLE001 - only a label
        pass
    return type(order).__name__[:20]


def is_demo_pay_in(entity):
    """A pay-in to a demo business (core/demo.py): it terminates in WaziPOS's collection account."""
    from core.demo import is_demo_entity

    return is_demo_entity(entity)


def demo_account():
    """Where every demo pay-in goes (user rule, 2026-12-12): the WaziPOS collection account
    (WAZIPOS_JAMBOPAY_COLLECTION_ACCOUNT, else the till). Nothing is ever paid on from it."""
    from payments.utils.collection import revenue_account

    return revenue_account()


def _keep_off_ledger(reference, entity, account_to):
    """The payout ledger skips this reference (already where it belongs / demo money)."""
    if not reference or entity is None:
        return
    from payments.models import WalletCollections

    WalletCollections.objects.get_or_create(reference=str(reference)[:64], defaults={"entity": entity, "account_number": str(account_to)[:64]})


def pay_in_target(entity, reference, account_to, route, *, amount=None, payer=None, order=None, order_kind="",
                  order_id="", user=None, origin="", channel="STK", collect=True):
    """
    For pay-ins that don't go through collection_target (donations, loan repayments, lending float,
    cover premiums, staff commission funding, fares, tokens): a demo business's pay-in is redirected
    to demo_account() and kept off the payout ledger; every pay-in is recorded in PayInRoutes with
    its business, payer and what it pays for (order_kind + order_id). Returns the account to pay into.
    Collect-all mode: a pay-in meant for a wallet (DIRECT / USER_WALLET) goes to the WaziPOS
    collection account instead (route COLLECT), unless the caller passes collect=False.
    """
    from payments.utils.collection import collect_all_on, collection_account

    if collect and route in ("DIRECT", "USER_WALLET") and not is_demo_pay_in(entity) and collect_all_on():
        route, account_to = "COLLECT", collection_account()
    if is_demo_pay_in(entity):
        route, account_to = "DEMO", demo_account()
        _keep_off_ledger(reference, entity, account_to)
    elif route == "DIRECT" and collect:  # already with the business: WaziPOS owes nothing onward for it
        _keep_off_ledger(reference, entity, account_to)
    record_route(reference, route, account_to, entity=entity, order=order, amount=amount, payer=payer,
                 origin=origin, channel=channel, user=user, order_kind=order_kind, order_id=order_id)
    return account_to


def record_route(reference, route, account_to, entity=None, order=None, amount=None, payer=None,
                 origin="", channel="STK", user=None, order_kind="", order_id=""):
    """Write the PayInRoutes row for a pay-in (origin, destination, amount). Never fails the payment."""
    if not reference:
        return None
    try:
        from payments.models import PayInRoutes

        amt = None
        if amount is not None:
            try:
                amt = Decimal(str(amount)).quantize(Decimal("0.01"))
            except (InvalidOperation, TypeError, ValueError):
                amt = None
        defaults = {
            "route": route, "channel": channel, "entity": entity, "user": user,
            "order_kind": order_kind or order_kind_of(order), "order_id": str(order_id or getattr(order, "pk", "") or "")[:64],
            "payer_phone": str(payer or "")[:20] or None, "origin_account": str(origin or "")[:64],
            "account_to": str(account_to)[:64], "amount": amt,
        }
        if str(channel).upper() == "PAYBILL":
            # Recorded from the paybill confirmation itself: the money is already in.
            defaults.update(status="DONE", settled_at=timezone.now())
        row, _ = PayInRoutes.objects.update_or_create(reference=str(reference)[:64], defaults=defaults)
        return row
    except Exception as e:  # noqa: BLE001
        log.warning("Pay-in route %s not recorded: %s", reference, e)
        return None


PAID_STATES = {"SUCCESS", "SUCCESSFUL", "COMPLETED", "COMPLETE", "PAID", "SETTLED"}
FAILED_STATES = {"FAILED", "FAILURE", "CANCELLED", "CANCELED", "REJECTED", "EXPIRED", "REVERSED"}


def settle_pay_in(reference, jambopay_status):
    """
    JamboPay reported a final state for pay-in `reference` (called by
    intergrations/jambopay/client.transaction_status): mark its PayInRoutes row DONE / FAILED.
    One UPDATE; rows already settled are left alone. Never raises.
    """
    status = str(jambopay_status or "").upper()
    new = "DONE" if status in PAID_STATES else "FAILED" if status in FAILED_STATES else None
    if not new or not reference:
        return 0
    try:
        from payments.models import PayInRoutes

        n = PayInRoutes.objects.filter(reference=str(reference)[:64], status="PENDING").update(status=new, settled_at=timezone.now())
    except Exception as e:  # noqa: BLE001
        log.warning("Pay-in %s not settled: %s", reference, e)
        return 0
    if n and new == "DONE":
        _pay_out_soon()
    return n


def _pay_out_soon():
    """Collect-all mode: a pay-in just succeeded, so run the payouts now (in a few seconds, once
    the order is marked paid) instead of waiting for the 2-minute run. Never raises."""
    try:
        from payments.utils.collection import collect_all_on

        if not collect_all_on():
            return
        from payments.tasks import process_order_payouts

        transaction.on_commit(lambda: process_order_payouts.apply_async(countdown=8))
    except Exception as e:  # noqa: BLE001
        log.warning("Payout run not queued: %s", e)


def collection_target(entity, reference=None, order=None, amount=None, payer=None, origin="", channel="STK"):
    """
    The account a customer pay-in for this business goes to (user rule, 2026-12-30):
      * the business's own collection wallet, delivery orders included (goods + freight); the
        reference goes in WalletCollections so the payout ledger skips it;
      * the business has no open collection account -> refused (EntityWalletError): cash / credit only;
      * a DEMO business (any case) -> the WaziPOS collection account, kept off the ledger.
    Every routed pay-in is recorded in PayInRoutes (payer, account paid into, amount).
    """
    route, account_to = route_for(entity, order)
    if reference:
        if route in ("DIRECT", "DEMO"):  # with the business already / demo money: never paid on
            _keep_off_ledger(reference, entity, account_to)
        record_route(reference, route, account_to, entity=entity, order=order, amount=amount, payer=payer, origin=origin, channel=channel)
    return account_to


def wallet_collected_refs():
    """Queryset of references paid into businesses' own wallets (for the payout ledger)."""
    from payments.models import WalletCollections

    return WalletCollections.objects.values("reference")


def is_with_business(reference):
    """This pay-in went straight into the business's own wallet (or is demo money): nothing to pay on."""
    return bool(reference) and wallet_collected_refs().filter(reference=str(reference)[:64]).exists()


# ---------------------------------------------------------------- payouts

def _amount(value):
    try:
        amount = Decimal(str(value)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise EntityWalletError("Enter an amount")
    if amount < MIN_PAYOUT:
        raise EntityWalletError(f"The least you can pay out is KES {MIN_PAYOUT:,.0f}")
    return amount


def _destination(entity, data, user):
    """(kind, number, ref, name, payout_account) from one of the business's payout accounts, or typed in."""
    from payments.models import PayoutAccounts

    saved_id = str(data.get("payout_account") or "").strip()
    if saved_id:
        acct = PayoutAccounts.objects.filter(id=saved_id, entity=entity, is_active="true").select_related("account_entity").first()
        if acct is None:
            raise EntityWalletError("Payout account does not exist")
        kind = str(acct.account_type or "").upper()
        if kind == "MOBILE":
            return kind, acct.account_number, None, acct.account_name, acct
        if kind == "TILL":
            return kind, acct.account_number, None, acct.account_name, acct
        if kind == "PAYBILL":
            return kind, acct.account_number, acct.business_number or acct.account_number, acct.account_name, acct
        if kind == "BANK":
            code = acct.account_code or getattr(acct.account_entity, "bank_code", None)
            if not code:
                raise EntityWalletError("That bank account has no bank code; edit it first")
            return kind, acct.account_number, code, acct.account_name, acct
        if kind == "WALLET":
            return kind, acct.account_number, None, acct.account_name, acct
        raise EntityWalletError("That payout account can't be paid from a wallet")

    from payments.utils import user_wallets

    try:
        kind, number, ref, name = user_wallets._destination({**data, "payout_account": None}, user)
    except user_wallets.WalletError as e:
        raise EntityWalletError(e.errors[0], e.errors)
    return kind, number, ref, name, None


WAITING = ("PENDING_MAKER", "PENDING_CHECKER", "PENDING_BIZ_ADMIN", "PENDING_ADMIN", "OTP_SENT")


def _consents(p):
    """{MAKER: {user ids}, CHECKER: {...}, BUSINESS_ADMIN: {...}} given so far (older single-field consents too)."""
    out = {"MAKER": set(), "CHECKER": set(), "BUSINESS_ADMIN": set()}
    if not p._state.adding:  # a UUID pk is set before the first save
        for uid, role in p.consents.values_list("user_id", "role"):
            out.setdefault(role, set()).add(uid)
    if p.maker_approved_by_id:
        out["MAKER"].add(p.maker_approved_by_id)
    if p.checker_approved_by_id:
        out["CHECKER"].add(p.checker_approved_by_id)
    return out


def waiting_for(p, extra=None):
    """The people whose consent the payout still needs, in order: a maker, every checker, the business administrator.
    `extra` ({role: {user ids}}) counts consents about to be recorded (a payout not saved yet)."""
    from authentication.models import Users

    w, c = p.wallet, _consents(p)
    for role, ids in (extra or {}).items():
        c.setdefault(role, set()).update(ids)
    makers = maker_ids(w)
    if makers and not (c["MAKER"] & makers):
        return "PENDING_MAKER", list(Users.objects.filter(pk__in=makers))
    if _sacco_rules(p.entity):
        from saccos.payouts import still_to_authorize

        # An empty office still has to authorise: the payout waits, it never needs one person fewer.
        waiting, missing = still_to_authorize(p, c["CHECKER"])
        if waiting:
            return "PENDING_CHECKER", list(Users.objects.filter(pk__in=missing))
        return "PENDING_ADMIN", [u for u in (administrator_of(w),) if u is not None]
    missing = checker_ids(w) - c["CHECKER"]
    if missing:
        return "PENDING_CHECKER", list(Users.objects.filter(pk__in=missing))
    ba = business_admin(p.entity)
    if ba is not None and ba.pk not in c["BUSINESS_ADMIN"]:
        return "PENDING_BIZ_ADMIN", [ba]
    return "PENDING_ADMIN", [u for u in (administrator_of(w),) if u is not None]


def _advance(p, save=True):
    """Move a payout to the step its wallet's current gates require (gates can change while it waits)."""
    P = type(p).Status
    if p.status not in WAITING:
        return p
    step, _people = waiting_for(p)
    if step != "PENDING_ADMIN" or p.status != P.OTP_SENT:
        p.status = step
    if save:
        p.save()
    return p


def _consent(p, user, role):
    from payments.models import EntityWalletPayoutConsents as C

    C.objects.get_or_create(payout=p, user=user, role=role)
    now = timezone.now()
    if role == "MAKER" and not p.maker_approved_by_id:
        p.maker_approved_by, p.maker_approved_at = user, now
    if role == "CHECKER":  # the last checker to consent
        p.checker_approved_by, p.checker_approved_at = user, now


def _open_wallet_for(user, data=None, entity=None):
    """`entity`: set by server code that already chose the business (saccos/payouts.py), never from a request."""
    given = entity is not None
    entity = entity or user.entity
    if not given and user.is_staff and (data or {}).get("entity"):
        from authentication.models import Entities

        entity = Entities.objects.filter(id=str(data.get("entity"))).first()
    if not entity:
        raise EntityWalletError("Sign in to a business first")
    w = collection_wallet(entity)
    if w is None:
        raise EntityWalletError(f"{entity.title} has no open collection wallet")
    return entity, w


def _payout(data, user, entity=None):
    from payments.models import EntityWalletPayouts

    entity, w = _open_wallet_for(user, data, entity)
    p = EntityWalletPayouts.objects.select_related("wallet", "wallet__entity").filter(id=str(data.get("payout") or ""), entity=entity).first()
    if p is None:
        raise EntityWalletError("Payout does not exist")
    return p


def request_payout(data, user, entity=None, destination=None, refund=False, loan=None):
    """RequestCollectionWalletPayout {amount, payout_account | account_type + details, narration?, fund? (SACCOs)}.
    destination: (kind, number, ref, name, payout_account) from server code only (delivery_pay.py).
    refund: a SACCO's money going back to a member, set by saccos/refunds.py only.
    loan: the SACCO loan being paid out, set by saccos/loan_payouts.py only."""
    from payments.models import EntityWalletPayouts
    from payments.utils.user_wallets import account_balance

    entity, w = _open_wallet_for(user, data, entity)
    roles = _roles_of(w, user)
    if not ({"MAKER", "ADMINISTRATOR", "BUSINESS_ADMINISTRATOR"} & set(roles)):
        raise EntityWalletError("Only a maker, the business administrator or the owner can ask for a payout")
    amount = _amount(data.get("amount"))
    kind, number, ref, name, acct = destination or _destination(entity, data, user)
    if kind == "WALLET" and str(number) == str(w.account_number):
        raise EntityWalletError("That is this wallet")
    available = account_balance(w.account_number)
    if available is not None and available < amount:
        raise EntityWalletError(f"The wallet holds KES {available:,.0f}: not enough for KES {amount:,.0f}")
    p = EntityWalletPayouts(
        wallet=w, entity=entity, amount=amount, destination_type=kind, destination_number=number,
        destination_ref=ref, destination_name=name, payout_account=acct, requested_by=user,
        narration=(str(data.get("narration") or "").strip() or f"{entity.title} payout")[:60],
    )
    p._sacco_loan = loan  # who may authorise it depends on who borrows (saccos/payouts.loan_of)
    # Asking is consenting, for each role the person holds. The first save already carries the right
    # step, so the people who must act next are told once.
    mine = [r for r, role in (("MAKER", "MAKER"), ("BUSINESS_ADMIN", "BUSINESS_ADMINISTRATOR")) if role in roles]
    p.status = waiting_for(p, {r: {user.pk} for r in mine})[0]
    with transaction.atomic():
        if _sacco_rules(entity):
            from payments.models import JambopayAccounts
            from saccos.payouts import check_request

            JambopayAccounts.objects.select_for_update().get(pk=w.pk)  # two requests can't both take the last shilling
            p.fund = check_request(w, user, amount, acct, data.get("fund"), refund=refund, loan=loan)
        p.save()
        for r in mine:
            _consent(p, user, r)
        if p.maker_approved_by_id:
            p.save(update_fields=["maker_approved_by", "maker_approved_at", "updated"])
    return p


IN_FLIGHT = ("PENDING_MAKER", "PENDING_CHECKER", "PENDING_ADMIN", "OTP_SENT", "PROCESSING")


def committed_amount(wallet):
    """Money already promised out of the wallet: payouts asked for but not finished."""
    from django.db.models import Sum

    from payments.models import EntityWalletPayouts

    total = EntityWalletPayouts.objects.filter(wallet=wallet, status__in=IN_FLIGHT).aggregate(t=Sum("amount"))["t"]
    return total or Decimal("0")


def available_amount(wallet):
    """Balance minus payouts in flight, or None when JamboPay can't be asked."""
    from payments.utils.user_wallets import account_balance

    bal = account_balance(wallet.account_number)
    return None if bal is None else bal - committed_amount(wallet)


def system_payout(entity, amount, kind, number, name, narration, requested_by=None):
    """
    A payout WaziPOS files for the business (e.g. an event stipend at check-out). It joins the
    same approval flow as any other: maker / checker consent where set, then the
    administrator's OTP. Raises EntityWalletError when there is no open wallet.
    """
    from payments.models import EntityWalletPayouts

    w = collection_wallet(entity)
    if w is None:
        raise EntityWalletError(f"{entity.title} has no open collection wallet")
    p = EntityWalletPayouts(
        wallet=w, entity=entity, amount=_amount(amount), destination_type=kind, destination_number=number,
        destination_name=name, narration=str(narration or f"{entity.title} payout")[:60], requested_by=requested_by,
        status=EntityWalletPayouts.Status.PENDING_ADMIN,
    )
    p.status = waiting_for(p)[0]
    p.save()
    return p


def approve_payout(data, user, entity=None):
    """ApproveCollectionWalletPayout {payout}: a maker's, a checker's or the business administrator's consent."""
    p = _payout(data, user, entity)
    if p.status not in WAITING:
        raise EntityWalletError("This payout is no longer waiting for consent")
    roles = set(_roles_of(p.wallet, user, p))
    c = _consents(p)
    given = []
    if "MAKER" in roles and not (c["MAKER"] & maker_ids(p.wallet)):
        given.append("MAKER")
    if "CHECKER" in roles and user.pk not in c["CHECKER"]:
        given.append("CHECKER")
    if "BUSINESS_ADMINISTRATOR" in roles and user.pk not in c["BUSINESS_ADMIN"]:
        given.append("BUSINESS_ADMIN")
    if not given:
        raise EntityWalletError("This payout is not waiting for your consent")
    for role in given:
        _consent(p, user, role)
    p.note = None
    _advance(p)
    return p


def reject_payout(data, user, entity=None):
    """RejectCollectionWalletPayout {payout, reason?}: the maker, checker or administrator."""
    p = _payout(data, user, entity)
    P = type(p).Status
    if p.status not in WAITING:
        raise EntityWalletError("This payout can no longer be rejected")
    if not ({"MAKER", "CHECKER", "ADMINISTRATOR", "BUSINESS_ADMINISTRATOR"} & set(_roles_of(p.wallet, user, p))):
        raise EntityWalletError("Only a maker, a checker, the business administrator or the owner can reject a payout")
    reason = str(data.get("reason") or "").strip()
    p.status, p.closed_by = P.REJECTED, user
    p.note = f"Rejected: {reason}"[:300] if reason else "Rejected"
    p.save()
    return p


def cancel_payout(data, user, entity=None):
    """CancelCollectionWalletPayout {payout}: whoever asked for it, or the administrator."""
    p = _payout(data, user, entity)
    P = type(p).Status
    if p.status not in WAITING:
        raise EntityWalletError("This payout can no longer be cancelled")
    if not (p.requested_by_id == user.pk or "ADMINISTRATOR" in _roles_of(p.wallet, user)):
        raise EntityWalletError("Only whoever asked for it, or the administrator, can cancel this payout")
    p.status, p.closed_by, p.note = P.CANCELLED, user, "Cancelled"
    p.save()
    return p


def _still_approved(p):
    """White-label SACCOs, before an OTP is asked for and again before money moves: the chairperson and
    the secretary in office now have both authorised it, and the treasurer in office holds the wallet."""
    if not _sacco_rules(p.entity):
        return
    from saccos.payouts import gate_problem

    problem = gate_problem(p.wallet)
    if problem:
        raise EntityWalletError(problem)
    step, people = waiting_for(p)
    if step != "PENDING_ADMIN":
        raise EntityWalletError(f"Still waiting for {', '.join(_person(u)['name'] for u in people)} to authorise")


def send_payout_otp(data, user, entity=None):
    """
    SendCollectionWalletPayoutOtp {payout}: the administrator, once the maker and checker (where
    set) have consented. JamboPay holds the payout and SMSes an OTP to the wallet's number.
    Sending again starts a fresh JamboPay attempt (the earlier one is never authorised).
    """
    from payments.utils import payout_core

    p = _payout(data, user, entity)
    P = type(p).Status
    if "ADMINISTRATOR" not in _roles_of(p.wallet, user):
        raise EntityWalletError("Only the business owner, who holds the wallet, can generate the OTP")
    _advance(p)
    _still_approved(p)
    if p.status in (P.PENDING_MAKER, P.PENDING_CHECKER, P.PENDING_BIZ_ADMIN):
        _step, people = waiting_for(p)
        names = ", ".join(_person(u)["name"] for u in people)
        raise EntityWalletError(f"Still waiting for {names} to consent")
    if p.status not in (P.PENDING_ADMIN, P.OTP_SENT):
        raise EntityWalletError("This payout is not waiting for an OTP")
    if p.status == P.OTP_SENT and p.otp_sent_at and (timezone.now() - p.otp_sent_at).total_seconds() < OTP_RESEND_SECONDS:
        raise EntityWalletError("An OTP was just sent. Wait a minute before asking for another.")
    w = p.wallet
    reference = payout_core.new_order_id(p.entity, user, fallback_prefix="WZEW")
    try:
        psp_ref = payout_core.create(
            w.account_number, p.amount, p.destination_type, p.destination_number, p.destination_ref,
            reference, p.narration, name=p.destination_name, verification="OTP",
        )
    except payout_core.PayoutError as e:
        p.note = "; ".join(e.errors)[:300]
        p.save(update_fields=["note", "updated"])
        raise EntityWalletError("OTP not sent", e.errors)
    except payout_core.PayoutUnreachable:
        raise EntityWalletError("Could not reach JamboPay. Try again shortly.")
    p.status, p.reference_number, p.psp_reference = P.OTP_SENT, reference, psp_ref[:120]
    p.otp_sent_at = timezone.now()
    p.note = f"OTP sent to {w.phone or 'the wallet phone'}"
    p.save()
    return p


def pin_payouts_allowed():
    """PIN release of collection-wallet payouts: off (2026-12-11, payouts are released with an OTP only).
    COLLECTION_WALLET_PIN_PAYOUTS is no longer read; the app hides "Release with PIN" (pin_option)."""
    return False


def _has_gates(row):
    """The business added extra payout gates (a maker and/or a checker)."""
    return bool(row is not None and row.pk and (row.makers.exists() or row.checkers.exists()))


def release_payout_with_pin(data, user):
    """
    ReleaseCollectionWalletPayoutWithPin {payout, pin}: the administrator releases a payout with their own
    JamboPay wallet PIN instead of an OTP, in one step (create with verificationType PIN, then
    /payout/authorize with the PIN). Same rules as the OTP route: the maker and checker (where set) must
    have consented; only the administrator. PIN tries are limited (3 per phone per 15 minutes) so the
    wallet can't be locked by guessing. The PIN is never stored or logged.
    """
    from payments.utils import payout_core
    from payments.utils.wallet_pin_admin import PinError, _count_validate_try, normalise_phone

    if not pin_payouts_allowed():
        raise EntityWalletError("Payouts from this wallet are released with an OTP")
    p = _payout(data, user)
    P = type(p).Status
    if "ADMINISTRATOR" not in _roles_of(p.wallet, user):
        raise EntityWalletError("Only the wallet's administrator can authorise payouts")
    if _has_gates(p.wallet):
        # Extra gates chosen by the business: the final step is always the OTP to the administrator's phone.
        raise EntityWalletError("This wallet has a maker / checker: release the payout with the OTP sent to the administrator's phone")
    _advance(p)
    if p.status == P.PENDING_MAKER:
        raise EntityWalletError("The maker has not consented to this payout yet")
    if p.status == P.PENDING_CHECKER:
        raise EntityWalletError("The checker has not consented to this payout yet")
    if p.status not in (P.PENDING_ADMIN, P.OTP_SENT):
        raise EntityWalletError("This payout is not waiting to be released")
    pin = str(data.get("pin") or "").strip()
    if not pin.isdigit():
        raise EntityWalletError("Enter your wallet PIN")
    w = p.wallet
    phone = normalise_phone(w.phone)
    try:
        if phone:
            payout_core.require_pin_set(phone)
            _count_validate_try(phone)
    except payout_core.PayoutError as e:
        raise EntityWalletError(e.errors[0] if e.errors else "Set your wallet PIN first", e.errors)
    except PinError as e:
        raise EntityWalletError(e.errors[0], e.errors)
    reference = payout_core.new_order_id(p.entity, user, fallback_prefix="WZEW")
    try:
        psp_ref = payout_core.create(
            w.account_number, p.amount, p.destination_type, p.destination_number, p.destination_ref,
            reference, p.narration, name=p.destination_name, verification="PIN",
        )
    except payout_core.PayoutError as e:
        p.note = "; ".join(e.errors)[:300]
        p.save(update_fields=["note", "updated"])
        raise EntityWalletError("Payout not started", e.errors)
    except payout_core.PayoutUnreachable:
        raise EntityWalletError("Could not reach JamboPay. Try again shortly.")
    p.reference_number, p.psp_reference = reference, psp_ref[:120]
    p.save(update_fields=["reference_number", "psp_reference", "updated"])
    try:
        payout_core.authorize(psp_ref, pin, kind=p.destination_type, verification="PIN")
    except payout_core.PayoutError as e:
        # Not released: back to waiting (the held JamboPay attempt is never authorised; the next try gets a new orderId).
        p.status, p.psp_reference = P.PENDING_ADMIN, None
        p.note = "PIN not accepted: " + "; ".join(e.errors)[:250]
        p.save(update_fields=["status", "psp_reference", "note", "updated"])
        raise EntityWalletError("Payout not authorised", e.errors)
    except payout_core.PayoutUnreachable:
        p.status = P.OTP_SENT  # in flight with an unknown outcome: refresh asks JamboPay how it ended
        p.note = "JamboPay could not be reached while authorising; checking how it ended"
        p.save(update_fields=["status", "note", "updated"])
        raise EntityWalletError("Could not reach JamboPay. Refresh the payout to see whether it went through.")
    p.status, p.authorized_by, p.authorized_at = P.PROCESSING, user, timezone.now()
    p.note = "Released with the wallet PIN — waiting for confirmation"
    p.save()
    return p


def authorize_payout(data, user, entity=None):
    """AuthorizeCollectionWalletPayout {payout, otp}: the administrator releases the payout."""
    from payments.utils import payout_core

    p = _payout(data, user, entity)
    P = type(p).Status
    if "ADMINISTRATOR" not in _roles_of(p.wallet, user):
        raise EntityWalletError("Only the wallet's administrator can authorise payouts")
    if p.status != P.OTP_SENT or not p.psp_reference:
        raise EntityWalletError("Generate the OTP first")
    _still_approved(p)
    try:
        payout_core.authorize(p.psp_reference, str(data.get("otp") or ""), kind=p.destination_type, verification="OTP")
    except payout_core.PayoutError as e:
        raise EntityWalletError("Payout not authorised", e.errors)
    except payout_core.PayoutUnreachable:
        p.note = "JamboPay could not be reached while authorising; checking how it ended"
        if _sacco_rules(p.entity) or p.delivery_rows.exists():
            # It may have gone through: no new OTP, cancelling or re-use of the money until JamboPay says.
            p.status = P.PROCESSING
        p.save(update_fields=["status", "note", "updated"])
        raise EntityWalletError("Could not reach JamboPay. Refresh the payout to see whether it went through.")
    p.status, p.authorized_by, p.authorized_at = P.PROCESSING, user, timezone.now()
    p.note = "Sent — waiting for confirmation"
    p.save()
    return p


def refresh(p):
    """Ask JamboPay how a payout in flight ended (OTP_SENT covers an authorisation that timed out)."""
    P = type(p).Status
    if p.status not in (P.PROCESSING, P.OTP_SENT) or not p.reference_number:
        return p
    from payments.utils.system_till import fetch_transaction
    from payments.utils.user_wallets import DONE, FAILED

    state = fetch_transaction(p.reference_number)
    status = str((state or {}).get("status") or "").upper()
    if status in DONE:
        p.status, p.note = P.SUCCESS, None
    elif status in FAILED and p.status == P.PROCESSING:
        p.status, p.note = P.FAILED, str((state or {}).get("description") or status.title())[:300]
    else:
        return p
    p.save()
    return p


def refresh_payout(data, user, entity=None):
    return refresh(_payout(data, user, entity))


def payout_json(p):
    def at(v):
        return v.isoformat() if v else None

    return {
        "id": str(p.id), "amount": str(p.amount), "status": p.status, "status_label": p.get_status_display(),
        "destination_type": p.destination_type, "destination_number": p.destination_number,
        "destination_ref": p.destination_ref, "destination_name": p.destination_name,
        "narration": p.narration, "note": p.note, "fund": p.fund or None, "reference_number": p.reference_number,
        "requested_by": _person(p.requested_by), "maker_approved_by": _person(p.maker_approved_by),
        "maker_approved_at": at(p.maker_approved_at), "checker_approved_by": _person(p.checker_approved_by),
        "checker_approved_at": at(p.checker_approved_at), "authorized_by": _person(p.authorized_by),
        "authorized_at": at(p.authorized_at), "otp_sent_at": at(p.otp_sent_at),
        "created": at(p.created), "updated": at(p.updated),
        "consents": [{"role": c.role, "role_label": c.get_role_display(), "person": _person(c.user), "at": at(c.created)}
                     for c in p.consents.select_related("user")],
        "waiting_for": [_person(u) for u in waiting_for(p)[1]] if p.status in WAITING else [],
    }


# ---------------------------------------------------------------- roles

MAX_GATE_PEOPLE = 10


def _ids(value):
    if value is None:
        return []
    if isinstance(value, str):
        value = [x for x in value.split(",")]
    return [str(x).strip() for x in value if str(x or "").strip()]


def _readvance(entity):
    """Payouts still waiting follow the gates as they are now."""
    from payments.models import EntityWalletPayouts

    for p in EntityWalletPayouts.objects.filter(entity=entity, status__in=WAITING).select_related("wallet", "entity"):
        _advance(p)


def set_roles(data, user):
    """
    SetCollectionWalletRoles {makers?: [user ids], checkers?: [user ids]} (older form: {maker?, checker?}):
    ONLY the business owner. Each is an active employee; nobody is both a maker and a checker, and
    neither the owner nor the business administrator is one (they consent in their own right).
    Payouts still waiting follow the new gates.
    """
    entity = user.entity
    if entity is None or entity.owner_id != user.pk:
        raise EntityWalletError("Only the business owner can set the makers and checkers")
    if _sacco_rules(entity):
        raise EntityWalletError("The treasurer asks for payouts, and the chairperson and the secretary authorise them. Change them under the SACCO's officials.")
    row = setup_row(entity)
    if row is None:
        raise EntityWalletError("Open the business wallet first, then add its makers and checkers")
    if "makers" not in data and "maker" in data:
        data = {**data, "makers": _ids(data.get("maker"))}
    if "checkers" not in data and "checker" in data:
        data = {**data, "checkers": _ids(data.get("checker"))}
    makers = [_member(entity, i, "maker") for i in _ids(data.get("makers"))] if "makers" in data else None
    checkers = [_member(entity, i, "checker") for i in _ids(data.get("checkers"))] if "checkers" in data else None
    makers = list({u.pk: u for u in makers}.values()) if makers is not None else list(row.makers.all())
    checkers = list({u.pk: u for u in checkers}.values()) if checkers is not None else list(row.checkers.all())
    if len(makers) > MAX_GATE_PEOPLE or len(checkers) > MAX_GATE_PEOPLE:
        raise EntityWalletError(f"At most {MAX_GATE_PEOPLE} makers and {MAX_GATE_PEOPLE} checkers")
    both = {u.pk for u in makers} & {u.pk for u in checkers}
    if both:
        raise EntityWalletError("Nobody can be both a maker and a checker")
    excluded = {entity.owner_id, getattr(entity, "administrator_id", None)} - {None}
    if any(u.pk in excluded for u in makers + checkers):
        raise EntityWalletError("The owner and the business administrator consent in their own right: they can't also be makers or checkers")
    with transaction.atomic():
        row.makers.set(makers)
        row.checkers.set(checkers)
        row.save(update_fields=["updated"])
    _readvance(entity)
    names = lambda us: ", ".join(_person(u)["name"] for u in us) or "none"  # noqa: E731
    _notify(makers + checkers, f"{entity.title} collection wallet: payout approvals",
            [f"Makers: {names(makers)}. Checkers: {names(checkers)}.",
             "A payout needs a maker, every checker"
             + (" and the business administrator" if business_admin(entity) else "")
             + ", then the owner releases it with an OTP."])
    return status_for(entity, user)


def set_business_administrator(data, user):
    """
    SetBusinessAdministrator {user | "" for the owner}: ONLY the owner changes the business administrator
    (an active employee, or the owner). While it is someone else, every wallet payout also needs their consent.
    """
    from authentication.models import Entities

    entity = user.entity
    if entity is None or entity.owner_id != user.pk:
        raise EntityWalletError("Only the business owner can change the business administrator")
    uid = str(data.get("user") or "").strip()
    new = None if (not uid or uid == str(entity.owner_id)) else _member(entity, uid, "administrator")
    row = setup_row(entity)
    if new is not None and row is not None and new.pk in (maker_ids(row) | checker_ids(row)):
        raise EntityWalletError("Take them off the makers / checkers first: the administrator consents in their own right")
    old = business_admin(entity)
    Entities.objects.filter(pk=entity.pk).update(administrator=new or entity.owner)
    entity.refresh_from_db()
    _readvance(entity)
    if new is not None:
        _notify([new], f"You are the administrator of {entity.title}",
                ["Payouts from its collection wallet now need your consent before the owner releases them."])
    if old is not None and (new is None or old.pk != new.pk):
        _notify([old], f"You are no longer the administrator of {entity.title}", ["The owner changed the business administrator."])
    return status_for(entity, user)


# ---------------------------------------------------------------- the screens

def _people(ids):
    from authentication.models import Users

    return list(Users.objects.filter(pk__in=list(ids))) if ids else []


def _sacco_guide(entity):
    from saccos.wallet_handover import GUIDE_OPEN
    from saccos.whitelabel import is_sacco

    return GUIDE_OPEN if is_sacco(entity) else None


def status_for(entity, user=None):
    """For Profile -> Business wallet: the rule, the wallet or its setup, roles and (role holders) payouts."""
    from payments.models import EntityWalletPayouts, PayoutAccounts
    from payments.utils.user_wallets import account_balance

    try:
        disconnect_foreign_wallets(entity)
    except Exception as e:  # noqa: BLE001 - the screen still shows; collection_wallet() ignores such wallets anyway
        log.warning("Entity %s: foreign collection wallets not disconnected: %s", entity.pk, e)
    try:  # a maker / checker who left no longer holds up payouts already waiting
        _readvance(entity)
    except Exception as e:  # noqa: BLE001
        log.warning("Entity %s: waiting payouts not re-checked: %s", entity.pk, e)
    row = setup_row(entity)
    w = collection_wallet(entity)
    roles = _roles_of(row, user) if user is not None else []
    from authentication.utils.iprs import iprs_on, is_verified
    can_manage = bool(user is not None and _can_manage(entity, user))
    from payments.utils.collection import collect_all_on

    out = {
        "rule": wallet_rule(entity.entity_type),
        # Collect-all mode: WaziPOS collects every payment and pays it out to a payout account,
        # so the business needs a payout account, not a collection wallet.
        "collect_all": collect_all_on(),
        "has_payout_account": PayoutAccounts.objects.filter(entity=entity, is_active="true").exists(),
        "entity": {"id": str(entity.id), "title": entity.title},
        # IPRS off: the owner's ID or passport and its photos are enough; no number is asked for here.
        "iprs_on": iprs_on(),
        "owner_identified": bool(entity.owner_id and is_verified(entity.owner)),
        # Saccos: the number to open it on. Their payouts are in Sacco console -> Money (saccos/payouts.py).
        "sacco_guide": _sacco_guide(entity),
        "wallet": {"account_number": w.account_number, "account_name": w.account_name, "phone": w.phone} if w else None,
        "setup": None if (w or row is None) else {
            "status": setup_label(row), "note": row.note, "phone": row.phone,
            "administrator": _person(administrator_of(row)),
        },
        "roles": {
            "administrator": _person(administrator_of(row)) if row else _person(entity.owner),
            "maker": _person(row.makers.first()) if row and row.pk else None,
            "checker": _person(row.checkers.first()) if row and row.pk else None,
            "makers": [_person(u) for u in _people(maker_ids(row))] if row else [],
            "checkers": [_person(u) for u in _people(checker_ids(row))] if row else [],
            "business_administrator": _person(business_admin(entity)),
        },
        "my_roles": roles,
        "me": str(user.pk) if user is not None else None,
        "can_manage": can_manage,
        # Only the owner adds / changes the extra payout gates (maker, checker).
        "can_set_gates": bool(user is not None and entity.owner_id == user.pk),
        # The collection account is always held by the owner (2026-12-11).
        "owner_only": True,
        "owner": _person(entity.owner),
        # Without maker / checker gates the administrator may also release with their wallet PIN;
        # with gates the final step is always the OTP to the administrator's phone.
        "pin_option": pin_payouts_allowed() and not _has_gates(row),
        "candidates": [],
        "balance": None,
        "payouts": [],
        "payout_accounts": [],
    }
    if can_manage:
        from authentication.models import Users
        from authentication.pii import users_sorted_by_name

        out["candidates"] = [_person(u) for u in users_sorted_by_name(Users.objects.filter(pk__in=_member_ids(entity)))]
    if w is not None and (roles or (user is not None and user.is_staff)):
        bal = account_balance(w.account_number)
        out["balance"] = str(bal) if bal is not None else None
        payouts = list(EntityWalletPayouts.objects.filter(wallet=w).select_related(
            "wallet", "requested_by", "maker_approved_by", "checker_approved_by", "authorized_by")[:50])
        for p in [x for x in payouts if x.status in (EntityWalletPayouts.Status.PROCESSING,)][:5]:
            refresh(p)
        out["payouts"] = [payout_json(p) for p in payouts]
        out["payout_accounts"] = [
            {"id": str(a.id), "account_type": a.account_type, "account_name": a.account_name, "account_number": a.account_number,
             "business_number": a.business_number}
            for a in PayoutAccounts.objects.filter(entity=entity, is_active="true").order_by("-created")[:20]
        ]
    return out


def access_for(user):
    """
    GetBusinessWalletAccess: may the caller see the business wallet screen of the business they are
    signed in to? For the menu, so records only: JamboPay is never asked and no money is returned.

      entity     the business, or None (shopping account, platform session)
      can_see    a role on the wallet (owner / holder, maker, checker, business administrator), or WaziPOS staff
      state      OPEN, SETUP (started, not open yet), NONE, or None when this kind of business has no wallet
    """
    entity = getattr(user, "entity", None)
    if not entity or not wallet_rule(entity.entity_type):
        return {"entity": None if not entity else {"id": str(entity.id), "title": entity.title}, "can_see": False, "state": None}
    row = setup_row(entity)
    can_see = bool(_can_manage(entity, user) or _roles_of(row, user))
    state = "OPEN" if collection_wallet(entity) else "SETUP" if row is not None else "NONE"
    return {
        "entity": {"id": str(entity.id), "title": entity.title},
        "can_see": can_see,
        # Whether it is open is for those who may see it.
        "state": state if can_see else None,
    }


def open_for_user(data, user, files=None):
    """
    OpenMyCollectionWallet {entity? (staff), id_number?, phone?, code?, resend?, iprs_override? (staff)}

    Only the business OWNER opens it, on their own JamboPay profile (WaziPOS staff may start it
    for the owner). `administrator` naming anyone but the owner is refused.
          1. {id_number, phone}  -> IPRS checks the owner's ID, a code is SMSed to the number;
          2. {code}              -> the wallet is opened;
          {resend: true}         -> a new code to the same number.
    """
    from authentication.models import Entities

    entity = Entities.objects.filter(id=str(data.get("entity") or "")).first() if (user.is_staff and data.get("entity")) else user.entity
    if not entity:
        raise EntityWalletError("No business")
    if not wallet_rule(entity.entity_type):
        raise EntityWalletError(f"{entity.title} collects through WaziPOS: no collection wallet for this type of business")
    disconnect_foreign_wallets(entity)
    if collection_wallet(entity):
        return status_for(entity, user)
    if entity.owner_id is None:
        raise EntityWalletError(f"{entity.title} has no owner to hold its collection wallet")
    row = setup_row(entity)
    is_owner = user.is_staff or entity.owner_id == user.pk
    if not is_owner:
        raise EntityWalletError(f"Only the business owner can open {entity.title}'s collection account")
    override = bool(user.is_staff and str(data.get("iprs_override", "")).lower() in ("true", "1", "yes"))

    # Step 2 / resend.
    if str(data.get("code") or "").strip():
        confirm_phone_code(entity, user, data.get("code"))
        return status_for(entity, user)
    if str(data.get("resend", "")).lower() in ("true", "1", "yes"):
        admin = administrator_of(row) if row is not None else None
        if row is None or row.status not in (SETUP_AWAITING_PHONE_CODE, SETUP_FAILED) or not row.phone:
            raise EntityWalletError("Start by giving the administrator's national ID and mobile-money number")
        if admin is None or admin.pk != entity.owner_id:
            raise EntityWalletError(OWNER_ONLY_MESSAGE)
        send_phone_code(row)
        return status_for(entity, user)

    wanted = str(data.get("administrator") or "").strip()
    if wanted and wanted != str(entity.owner_id):
        raise EntityWalletError(OWNER_ONLY_MESSAGE)

    # Step 1: always the owner.
    admin = entity.owner
    start_setup(entity, admin, id_number=data.get("id_number"), phone=data.get("phone"), acting_user=user, override=override)
    return status_for(entity, user)


ACTIONS = {
    "GetBusinessWalletAccess",
    "GetMyCollectionWallet", "OpenMyCollectionWallet", "SetCollectionWalletRoles", "SetBusinessAdministrator",
    "RequestCollectionWalletPayout", "ApproveCollectionWalletPayout", "RejectCollectionWalletPayout",
    "CancelCollectionWalletPayout", "SendCollectionWalletPayoutOtp", "AuthorizeCollectionWalletPayout",
    "RefreshCollectionWalletPayout", "ReleaseCollectionWalletPayoutWithPin",
    # Reports (payments/utils/business_wallet_summary.py).
    "GetCollectionWalletSummary", "GetCollectionWalletActivity",
}


def handle(action, data, user):
    """API dispatcher (payments.views.accountPaymentsAPIView). Returns (message, payload, key)."""
    if action == "GetBusinessWalletAccess":
        return "Business wallet access", access_for(user), "access"
    if action == "GetMyCollectionWallet":
        entity = user.entity
        if user.is_staff and data.get("entity"):
            from authentication.models import Entities

            entity = Entities.objects.filter(id=str(data.get("entity"))).first()
        if not entity:
            raise EntityWalletError("Sign in to a business first")
        return "Collection wallet", status_for(entity, user), "collection_wallet"
    if action in ("GetCollectionWalletSummary", "GetCollectionWalletActivity"):
        from payments.utils import business_wallet_summary as bws

        try:
            if action == "GetCollectionWalletSummary":
                return "Business wallet summary", bws.summary(user, data), "summary"
            return "Business wallet activity", bws.activity(user, data), "activity"
        except bws.BusinessWalletSummaryError as e:
            raise EntityWalletError(str(e))
    if action == "OpenMyCollectionWallet":
        return "Collection wallet", open_for_user(data, user), "collection_wallet"
    if action == "SetCollectionWalletRoles":
        return "Roles saved", set_roles(data, user), "collection_wallet"
    if action == "SetBusinessAdministrator":
        return "Business administrator saved", set_business_administrator(data, user), "collection_wallet"
    handler = {
        "RequestCollectionWalletPayout": (request_payout, "Payout requested"),
        "ApproveCollectionWalletPayout": (approve_payout, "Consent recorded"),
        "RejectCollectionWalletPayout": (reject_payout, "Payout rejected"),
        "CancelCollectionWalletPayout": (cancel_payout, "Payout cancelled"),
        "SendCollectionWalletPayoutOtp": (send_payout_otp, "OTP sent"),
        "AuthorizeCollectionWalletPayout": (authorize_payout, "Payout authorised"),
        "ReleaseCollectionWalletPayoutWithPin": (release_payout_with_pin, "Payout authorised"),
        "RefreshCollectionWalletPayout": (refresh_payout, "Payout refreshed"),
    }.get(action)
    if handler is None:
        raise EntityWalletError(f"Action {action} is unknown")
    fn, message = handler
    return message, payout_json(fn(data, user)), "payout"
