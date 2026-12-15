# payments/utils/admin_payout_accounts.py
#
# Platform-admin management of PayoutAccounts across all entities (the older
# Create/UpdatePayoutAccount actions only touch the caller's own entity).
#
# Payload shape for create / update:
#   {"action": "...", "payout_account_id": "<id, update only>",
#    "payout_account_details": {entity, account_type, account_name,
#        account_number, account_code, business_number, description,
#        is_active, is_verified}}
#
# Only one account per entity is active: PayoutAccounts.save() switches the
# entity's other accounts off when this one is saved active.
#
# Scope: adminsPaymentsAPIView (AdminsOnlyPermissions) also admits every
# entity super admin, so these functions scope by caller:
#   platform admin (is_staff / superuser / "Admin" role) -> every entity, may verify;
#   anyone else -> only their own entity, can't verify; editing the payout
#   destination of a verified account makes it unverified again.

from django.db import transaction
from django.db.models import Q

from authentication.models import Branches, Entities
from payments.models import PayoutAccounts

ACCOUNT_TYPES = {choice for choice, _ in PayoutAccounts.ACCOUNT_TYPE}
# Paybill payments need the paybill (business) number as well as the account.
NEEDS_BUSINESS_NUMBER = {"PAYBILL"}

TRUE_VALUES = {"true", "1", "yes", "on"}
# Changing any of these changes where the money goes.
DESTINATION_FIELDS = ("account_type", "account_number", "business_number", "account_code", "account_entity", "bank_branch")


def is_platform_admin(user):
    if not user or not user.is_authenticated:
        return False
    return bool(user.is_staff or user.is_superuser)


def _bool_str(value, default="false"):
    """PayoutAccounts.is_active is a "true"/"false" CharField."""
    if value is None or value == "":
        return default
    return "true" if str(value).strip().lower() in TRUE_VALUES else "false"


def _clean(value):
    if value is None:
        return None
    value = str(value).strip()
    return value or None


def admin_list_payout_accounts(data, user):
    qs = (
        PayoutAccounts.objects
        .select_related("entity", "owner", "verified_by", "account_entity", "bank_branch")
        .order_by("-created")
    )
    if not is_platform_admin(user):
        qs = qs.filter(entity_id=user.entity_id)

    search = _clean(data.get("search"))
    if search:
        qs = qs.filter(
            Q(account_name__icontains=search)
            | Q(account_number__icontains=search)
            | Q(business_number__icontains=search)
            | Q(account_code__icontains=search)
            | Q(entity__title__icontains=search)
        )

    entity = _clean(data.get("entity"))
    if entity:
        qs = qs.filter(entity_id=entity)

    account_type = _clean(data.get("account_type"))
    if account_type:
        qs = qs.filter(account_type=account_type.upper())

    is_active = _clean(data.get("is_active"))
    if is_active:
        qs = qs.filter(is_active=_bool_str(is_active))

    return qs


# MOBILE accounts: the network, kept in account_code (the same codes as STK pushes).
MOBILE_NETWORKS = {"MPESA": "Safaricom (M-Pesa)", "AIRTELMONEY": "Airtel Money"}


def _validate(details, instance=None, owner_user=None, new_entity=False, branch_optional=False):
    """
    Returns (errors, cleaned_fields). With owner_user: a UserPayoutAccounts
    (no entity; duplicates checked among that user's accounts). With
    new_entity: the account of an entity still being created (no entity check;
    the caller sets fields["entity"] once the entity exists).
    """
    errors = []
    fields = {}

    def pick(key):
        # On update, a missing key keeps the stored value.
        if key in details:
            return _clean(details.get(key))
        return getattr(instance, key, None) if instance else None

    entity = None
    if owner_user is None and not new_entity:
        entity_id = pick("entity") if "entity" in details else (
            str(instance.entity_id) if instance and instance.entity_id else None
        )
        if not entity_id:
            errors.append("Entity is required")
        else:
            entity = Entities.objects.filter(id=entity_id).first()
            if not entity:
                errors.append("Entity does not exist")
        fields["entity"] = entity

    account_type = (pick("account_type") or "").upper()
    if not account_type:
        errors.append("Account type is required")
    elif account_type not in ACCOUNT_TYPES:
        errors.append(
            f"Account type must be one of: {', '.join(sorted(ACCOUNT_TYPES))}"
        )
    fields["account_type"] = account_type

    account_name = pick("account_name")
    if not account_name:
        errors.append("Account name is required")
    fields["account_name"] = account_name

    account_number = pick("account_number")
    if not account_number:
        errors.append("Account number is required")
    fields["account_number"] = account_number

    business_number = pick("business_number")
    if account_type in NEEDS_BUSINESS_NUMBER and not business_number:
        errors.append("Business (paybill) number is required for a paybill account")
    fields["business_number"] = business_number

    # Bank accounts: the bank is picked (an Entities row of type "Bank") and
    # its bank_code is the account code, so the code can't be mistyped.
    if account_type == "BANK":
        bank_id = _clean(details.get("account_entity")) if "account_entity" in details else (
            str(instance.account_entity_id) if instance and instance.account_entity_id else None
        )
        bank = Entities.objects.filter(id=bank_id, entity_type="Bank").first() if bank_id else None
        if not bank:
            errors.append("Pick the bank")
        elif not bank.bank_code:
            errors.append(f"{bank.title} has no bank code set; add it on the bank's entity first")
        fields["account_entity"] = bank
        fields["account_code"] = bank.bank_code if bank else None

        branch_id = _clean(details.get("bank_branch")) if "bank_branch" in details else (
            str(instance.bank_branch_id) if instance and instance.bank_branch_id else None
        )
        branch = None
        if bank:
            branch = Branches.objects.filter(id=branch_id, entity=bank).first() if branch_id else None
            if not branch and (branch_id or not branch_optional):
                errors.append(f"Pick the {bank.title} branch that holds the account")
        fields["bank_branch"] = branch
    elif account_type == "MOBILE":
        # A Safaricom or Airtel number. The network comes from the number's prefix;
        # a network the caller picked must agree with it.
        fields["account_entity"] = None
        fields["bank_branch"] = None
        network = None
        if account_number:
            from core.phone_number_utils import get_telco_by_phone_number

            detected = get_telco_by_phone_number(account_number.replace(" ", "").lstrip("+"))
            network, msisdn = detected if detected else (None, "")
            if not network:
                errors.append("Enter a Safaricom or Airtel mobile number")
            else:
                fields["account_number"] = msisdn
        picked = (pick("account_code") or "").upper() or None
        if picked and picked not in MOBILE_NETWORKS:
            errors.append("Mobile network must be Safaricom (MPESA) or Airtel (AIRTELMONEY)")
        elif picked and network and picked != network:
            errors.append(f"That number is on {MOBILE_NETWORKS[network]}, not {MOBILE_NETWORKS[picked]}")
        fields["account_code"] = network or picked
    else:
        fields["account_entity"] = None
        fields["bank_branch"] = None
        fields["account_code"] = pick("account_code")
    fields["description"] = pick("description")

    account_number = fields.get("account_number") or account_number
    if owner_user is not None and account_number:
        from payments.models import UserPayoutAccounts

        dupes = UserPayoutAccounts.objects.filter(
            user=owner_user, account_number=account_number, business_number=business_number,
        )
        if instance:
            dupes = dupes.exclude(pk=instance.pk)
        if dupes.exists():
            errors.append("You already have this payout account")
    elif entity and account_number:
        dupes = PayoutAccounts.objects.filter(
            entity=entity, account_number=account_number,
            business_number=business_number,
        )
        if instance:
            dupes = dupes.exclude(pk=instance.pk)
        if dupes.exists():
            errors.append(f"{entity.title} already has this payout account")

    return errors, fields


def validate_new_entity_payout_account(details):
    """Check a payout account given while an entity is created. Returns (errors, fields without entity)."""
    return _validate(dict(details or {}), new_entity=True)


def admin_create_payout_account(data, user):
    details = dict(data.get("payout_account_details") or {})
    platform = is_platform_admin(user)
    if not platform:
        # Entity admins add accounts for their own entity only, unverified.
        details["entity"] = str(user.entity_id) if user.entity_id else ""
        details["is_verified"] = "false"
    errors, fields = _validate(details)
    if errors:
        return errors, None
    # The platform business (type Default): only its owner, the system super user.
    from authentication.utils.platform_entity import platform_payout_errors

    errors = platform_payout_errors(user, fields.get("entity"))
    if errors:
        return errors, None

    is_verified = _bool_str(details.get("is_verified")) == "true"
    with transaction.atomic():
        account = PayoutAccounts.objects.create(
            **fields,
            is_active=_bool_str(details.get("is_active"), default="true"),
            is_verified=is_verified,
            verified_by=user if is_verified else None,
            owner=user,
        )
    return [], account


def admin_update_payout_account(data, user):
    account_id = _clean(data.get("payout_account_id"))
    if not account_id:
        return ["Payout account ID is required"], None
    platform = is_platform_admin(user)
    account = PayoutAccounts.objects.filter(id=account_id).first()
    if not account or (not platform and account.entity_id != user.entity_id):
        return ["Payout account does not exist"], None
    # The platform business (type Default): only its owner, the system super user.
    from authentication.utils.platform_entity import platform_payout_errors

    errors = platform_payout_errors(user, account.entity)
    if errors:
        return errors, None

    details = dict(data.get("payout_account_details") or {})
    if not platform:
        details.pop("entity", None)        # can't move it to another entity
        details.pop("is_verified", None)   # only platform admins verify
    errors, fields = _validate(details, instance=account)
    if errors:
        return errors, None
    errors = platform_payout_errors(user, fields.get("entity"))  # moved onto the platform business?
    if errors:
        return errors, None

    destination_changed = any(
        (fields.get(f) or None) != (getattr(account, f) or None) for f in DESTINATION_FIELDS
    )
    for key, value in fields.items():
        setattr(account, key, value)
    if destination_changed and "is_verified" not in details:
        account.is_verified = False
        account.verified_by = None
    if "is_active" in details:
        account.is_active = _bool_str(details.get("is_active"))
    if "is_verified" in details:
        verified = _bool_str(details.get("is_verified")) == "true"
        if verified and not account.is_verified:
            account.verified_by = user
        if not verified:
            account.verified_by = None
        account.is_verified = verified

    with transaction.atomic():
        account.save()
    return [], account


# ---------------------------------------------------------------------------
# User payout accounts — where an individual (e.g. a delivery person) is paid.
# Each user manages their own; only platform admins verify. Changing the
# destination of a verified account makes it unverified again.
# ---------------------------------------------------------------------------

def list_user_payout_accounts(user):
    from payments.models import UserPayoutAccounts

    return (
        UserPayoutAccounts.objects.filter(user=user)
        .select_related("account_entity", "bank_branch", "verified_by")
        .order_by("-is_active", "-updated")
    )


def save_user_payout_account(data, user):
    """Create, or update by "payout_account_id", the caller's own account. Returns (errors, account)."""
    from payments.models import UserPayoutAccounts

    details = dict(data.get("payout_account_details") or {})
    details.pop("is_verified", None)
    if str(details.get("account_type") or "").upper() == "WALLET":
        # A person's WALLET payout account is always their own WaziPOS wallet.
        from payments.models import JambopayAccounts

        wallet = JambopayAccounts.objects.filter(kind="PERSONAL", holder=user, status=JambopayAccounts.Status.ACTIVE).exclude(account_number=None).first()
        if not wallet:
            return ["Open your WaziPOS wallet first (Shopping -> My Wallet)"], None
        details["account_number"] = wallet.account_number
        details["account_name"] = details.get("account_name") or f"{user.first_name} {user.last_name}".strip() or "My WaziPOS wallet"
        details["business_number"] = None
        details["account_code"] = None
    instance = None
    account_id = _clean(data.get("payout_account_id"))
    if account_id:
        instance = UserPayoutAccounts.objects.filter(id=account_id, user=user).first()
        if not instance:
            return ["Payout account does not exist"], None

    errors, fields = _validate(details, instance=instance, owner_user=user)
    if errors:
        return errors, None

    with transaction.atomic():
        if instance is None:
            account = UserPayoutAccounts(user=user, **fields)
            account.is_active = _bool_str(details.get("is_active"), default="true")
        else:
            account = instance
            changed = any((fields.get(f) or None) != (getattr(account, f) or None) for f in DESTINATION_FIELDS)
            for key, value in fields.items():
                setattr(account, key, value)
            if "is_active" in details:
                account.is_active = _bool_str(details.get("is_active"))
            if changed:
                account.is_verified = False
                account.verified_by = None
        account.save()
    return [], account


# ---------------------------------------------------------------------------
# A business's own payout accounts, managed by its super admin (Profile page).
# Always the business the caller is signed in to; never verified here (WaziPOS
# admins verify). Exactly one account per business is active at a time: saving
# or activating one switches the others off, under a row lock so two requests
# can't leave two active.
# ---------------------------------------------------------------------------

def entity_payout_manager_errors(user):
    """[] when the caller may manage their current business's payout accounts."""
    entity = getattr(user, "entity", None)
    if entity is None:
        return ["You are not signed in to a business"]
    if str(entity.entity_type or "").lower() == "default":  # the platform business
        return ["Sign in to a business to manage its payout accounts"]
    if is_platform_admin(user):
        return []
    role = f"{entity.entity_type}SuperAdmin"
    if user.roles.filter(value=role, entity=entity).exists():
        return []
    return [f"Only the {entity.title} super admin can manage its payout accounts"]


def entity_list_payout_accounts(user):
    return (
        PayoutAccounts.objects.filter(entity_id=user.entity_id)
        .select_related("entity", "owner", "verified_by", "account_entity", "bank_branch")
        .order_by("-is_active", "-updated")
    )


def _lock_entity_accounts(entity_id):
    """Lock every payout account of the business (call inside transaction.atomic)."""
    return list(PayoutAccounts.objects.select_for_update().filter(entity_id=entity_id).values_list("id", flat=True))


def entity_save_payout_account(data, user):
    """Create, or update with "payout_account_id", an account of the caller's business. Returns (errors, account)."""
    errors = entity_payout_manager_errors(user)
    if errors:
        return errors, None
    details = dict(data.get("payout_account_details") or {})
    details["entity"] = str(user.entity_id)
    details.pop("is_verified", None)  # only WaziPOS admins verify (Admin -> Payout accounts)

    account_id = _clean(data.get("payout_account_id"))
    if account_id:
        account = PayoutAccounts.objects.filter(id=account_id, entity_id=user.entity_id).first()
        if not account:
            return ["Payout account does not exist"], None
        errors, fields = _validate(details, instance=account)
        if errors:
            return errors, None
        destination_changed = any(
            (fields.get(f) or None) != (getattr(account, f) or None) for f in DESTINATION_FIELDS
        )
        for key, value in fields.items():
            setattr(account, key, value)
        if destination_changed:
            # New destination: WaziPOS checks it again before paying out to it.
            account.is_verified = False
            account.verified_by = None
        if "is_active" in details:
            account.is_active = _bool_str(details.get("is_active"))
        with transaction.atomic():
            _lock_entity_accounts(user.entity_id)
            account.save()  # PayoutAccounts.save(): an active account switches the others off
        return [], account

    errors, fields = _validate(details)
    if errors:
        return errors, None
    with transaction.atomic():
        existing = _lock_entity_accounts(user.entity_id)
        # The first account is active (the business must be paid somewhere); later ones
        # are active only when asked.
        default_active = "false" if existing else "true"
        account = PayoutAccounts.objects.create(
            **fields,
            is_active=_bool_str(details.get("is_active"), default=default_active),
            is_verified=False,
            owner=user,
        )
    return [], account


def entity_set_payout_account_active(data, user):
    """Activate (switching the business's others off) or deactivate one account. Returns (errors, account)."""
    errors = entity_payout_manager_errors(user)
    if errors:
        return errors, None
    account_id = _clean(data.get("payout_account_id"))
    if not account_id:
        return ["Payout account ID is required"], None
    active = _bool_str(data.get("is_active")) == "true"
    with transaction.atomic():
        _lock_entity_accounts(user.entity_id)
        account = PayoutAccounts.objects.filter(id=account_id, entity_id=user.entity_id).first()
        if not account:
            return ["Payout account does not exist"], None
        if active:
            PayoutAccounts.objects.filter(entity_id=user.entity_id, is_active="true").exclude(pk=account.pk).update(is_active="false")
        account.is_active = "true" if active else "false"
        account.save()
    return [], account
