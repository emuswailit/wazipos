# charities/services.py
#
# Charities on WaziPOS (models in charities/models.py):
#
#   Creating     anyone creates an entity of type "Charity" (Start selling / Admin Panel).
#                It gets a profile (pending WaziPOS verification) and its OWN JamboPay
#                wallet, opened on the owner's JamboPay profile (OpenCharityWallet).
#   Verifying    WaziPOS admins check the registration and verify it; only verified,
#                listed charities show in Community -> Charities.
#   Campaigns    each charity runs donation campaigns (appeals) with a minimum amount,
#                optional target, suggested amounts and end date.
#   Donating     from the donor's WaziPOS wallet (wallet-to-wallet transfer, released
#                with the OTP JamboPay SMSes the donor) or by M-Pesa / Airtel prompt straight into the
#                charity wallet. A campaign donation must reach the campaign minimum.
#   Paying out   from the charity wallet to any JamboPay destination: mobile money,
#                till, paybill, bank or another JamboPay wallet; released with the wallet
#                OTP SMSed to the holder. Officials prepare payouts; the holder approves them.
#   Officials    the owner, its CharitySuperAdmin role holders and CharityOfficers.
#
# WaziPOS never holds charity money: it sits in the charity's own JamboPay wallet.

from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from core.access import holds_platform_role as _holds_platform_role
from django.db.models import Count, Q, Sum
from django.utils import timezone

from authentication.models import Entities, Users
from charities.models import (
    CharityAppeals,
    CharityCategory,
    CharityDonations,
    CharityOfficers,
    CharityPayouts,
    CharityProfiles,
)
from payments.models import JambopayAccounts

CHARITY_TYPE = "Charity"
CHARITY_ADMIN_ROLE = "CharitySuperAdmin"
MIN_DONATION = Decimal("10")
MAX_MOBILE_DONATION = Decimal("150000")
SEND_TYPES = ("MOBILE", "TILL", "PAYBILL", "BANK", "WALLET")


class CharityError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- helpers

def _money(value, label="amount", low=MIN_DONATION):
    try:
        amount = Decimal(str(value)).quantize(Decimal("1"))
    except (InvalidOperation, TypeError, ValueError):
        raise CharityError("Check the details", [f"Enter the {label}"])
    if amount < low:
        raise CharityError("Check the details", [f"The {label} must be at least KES {low:,.0f}"])
    return amount


def _bool(value):
    return str(value).lower() in ("true", "1", "yes", "on")


def _name(user):
    if not user:
        return "Someone"
    return f"{user.first_name or ''} {user.last_name or ''}".strip() or user.phone or user.email


def _ref(prefix):
    import uuid

    return f"{prefix}{uuid.uuid4().hex[:16].upper()}"


def _wallets():
    from payments.utils import user_wallets

    return user_wallets


def _is_platform_admin(user):
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser or _holds_platform_role(user)))


def _charity(charity_id):
    c = Entities.objects.filter(id=str(charity_id or ""), entity_type=CHARITY_TYPE).first() if charity_id else None
    if not c:
        raise CharityError("Charity not found")
    return c


def profile_of(charity):
    p, _ = CharityProfiles.objects.get_or_create(charity=charity)
    return p


def wallet_of(charity, holder=None):
    """The charity's wallet (JambopayAccounts kind BUSINESS; the charity is the entity), made if missing."""
    from django.db import IntegrityError

    w = JambopayAccounts.business(charity)
    if w is not None:
        return w
    try:
        with transaction.atomic():
            return JambopayAccounts.objects.create(kind="BUSINESS", entity=charity, holder=holder or charity.owner,
                                                   account_name=charity.title, status=JambopayAccounts.Status.FAILED)
    except IntegrityError:
        return JambopayAccounts.business(charity)


def is_charity_admin(user, charity):
    if not user or not user.is_authenticated:
        return False
    if charity.owner_id == user.pk:
        return True
    if user.roles.filter(value=CHARITY_ADMIN_ROLE, entity=charity).exists():
        return True
    return CharityOfficers.objects.filter(charity=charity, user=user, is_active=True).exists()


def is_official(user):
    """Runs any charity (for the CharityOfficial role in the login token)."""
    return CharityOfficers.objects.filter(user=user, is_active=True).exists()


def _admin_ctx(user, data):
    c = _charity(data.get("charity"))
    if not is_charity_admin(user, c):
        raise CharityError("Only the charity's officials can do this")
    return c


def _public(charity):
    p = profile_of(charity)
    if p.verification != CharityProfiles.Verification.VERIFIED or not p.is_listed:
        raise CharityError("This charity is not taking donations on WaziPOS yet")
    w = wallet_of(charity)
    if w.status != JambopayAccounts.Status.ACTIVE or not w.account_number:
        raise CharityError("This charity's wallet is not open yet")
    return p, w


# ---------------------------------------------------------------- JSON

def _charity_json(c, p=None, *, stats=True):
    p = p or profile_of(c)
    out = {
        "id": str(c.id), "title": c.title, "town": c.town, "code": c.entity_code,
        "category": p.category, "category_label": CharityCategory(p.category).label if p.category in CharityCategory.values else p.category,
        "registration_number": p.registration_number, "tagline": p.tagline, "about": p.about, "website": p.website,
        "is_listed": p.is_listed, "verification": p.verification, "verification_note": p.verification_note,
    }
    if stats:
        got = CharityDonations.objects.filter(charity=c, status=CharityDonations.Status.SUCCESS).aggregate(s=Sum("amount"), n=Count("donor", distinct=True))
        out["raised"] = str(got["s"] or 0)
        out["donors"] = got["n"] or 0
        out["campaigns"] = CharityAppeals.objects.filter(charity=c, is_active=True).count()
    return out


def _appeal_open(a):
    return a.is_active and (not a.ends_on or a.ends_on >= timezone.localdate())


def _appeal_json(a):
    got = a.donations.filter(status=CharityDonations.Status.SUCCESS).aggregate(s=Sum("amount"), n=Count("id"))
    suggested = [int(x) for x in str(a.suggested_amounts or "").replace(" ", "").split(",") if x.isdigit()]
    return {
        "id": str(a.id), "charity": str(a.charity_id), "title": a.title, "story": a.story,
        "minimum_amount": str(a.minimum_amount), "suggested_amounts": suggested,
        "target_amount": str(a.target_amount) if a.target_amount is not None else None,
        "ends_on": a.ends_on.isoformat() if a.ends_on else None, "is_active": a.is_active, "is_open": _appeal_open(a),
        "raised": str(got["s"] or 0), "donations": got["n"] or 0, "created": a.created.isoformat(),
    }


def _donation_json(d, *, for_charity=False):
    tx = d.wallet_transaction
    # Anonymous donors stay anonymous to the charity too.
    donor = "Anonymous" if d.is_anonymous else _name(d.donor)
    return {
        "id": str(d.id), "charity": str(d.charity_id), "charity_title": d.charity.title,
        "appeal": str(d.appeal_id) if d.appeal_id else None, "appeal_title": d.appeal.title if d.appeal_id else None,
        "donor": donor, "amount": str(d.amount), "method": d.method, "status": d.status,
        "reference": d.reference_number, "is_anonymous": d.is_anonymous, "message": d.message,
        "note": tx.note if tx else None, "wallet_transaction": str(tx.id) if tx else None, "created": d.created.isoformat(),
    }


def _payout_json(p):
    return {
        "id": str(p.id), "amount": str(p.amount), "destination_type": p.destination_type, "destination_number": p.destination_number,
        "destination_ref": p.destination_ref, "destination_name": p.destination_name, "purpose": p.purpose,
        "appeal": str(p.appeal_id) if p.appeal_id else None, "status": p.status, "reference": p.reference_number,
        "requested_by": _name(p.requested_by) if p.requested_by_id else None, "authorized_by": _name(p.authorized_by) if p.authorized_by_id else None,
        "note": p.note, "created": p.created.isoformat(),
    }


def _wallet_json(w, *, balance=False):
    out = {"account_number": w.account_number, "status": w.status, "note": w.note, "holder": _name(w.holder) if w.holder_id else None, "holder_id": str(w.holder_id) if w.holder_id else None}
    if balance and w.status == JambopayAccounts.Status.ACTIVE and w.account_number:
        bal = _wallets().account_balance(w.account_number)
        out["balance"] = str(bal) if bal is not None else None
    return out


# ---------------------------------------------------------------- creating (entity type "Charity")

def setup_charity(entity, details, owner):
    """Profile + wallet row for a new charity; the JamboPay wallet is opened after the commit."""
    c = (details or {}).get("charity") or {}
    category = str(c.get("category") or "").upper()
    CharityProfiles.objects.update_or_create(
        charity=entity,
        defaults={
            "category": category if category in CharityCategory.values else CharityCategory.COMMUNITY,
            "registration_number": (str(c.get("registration_number") or "").strip() or None),
            "tagline": (str(c.get("tagline") or "").strip()[:140] or None),
            "about": (str(c.get("about") or "").strip() or None),
        },
    )
    wallet_of(entity, holder=owner)

    def _open():
        try:
            open_wallet_for(entity)
        except Exception:  # noqa: BLE001 - recorded on the wallet; the owner retries from the console
            pass

    transaction.on_commit(_open)


def open_wallet_for(charity):
    """Open the charity's JamboPay wallet on the holder's (owner's) JamboPay profile."""
    w = wallet_of(charity)
    if w.status == JambopayAccounts.Status.ACTIVE and w.account_number:
        return w
    holder = w.holder or charity.owner
    if not holder:
        raise CharityError("The charity has no owner to hold its wallet")
    uw = _wallets()
    try:
        msisdn, _profile, profile_errors = uw.ensure_profile(holder)
        number = uw.open_account(msisdn, charity.title, "WaziPOS charity wallet", profile_errors)
    except uw.WalletError as e:
        w.status, w.note = JambopayAccounts.Status.FAILED, "; ".join(e.errors)[:300]
        w.holder = holder
        w.save()
        raise CharityError("The charity wallet could not be opened", e.errors)
    # The owner's personal wallet (or any other account) must never double as the charity wallet.
    if JambopayAccounts.objects.filter(account_number=number).exclude(pk=w.pk).exists():
        w.status, w.note = JambopayAccounts.Status.FAILED, "JamboPay returned a personal wallet; rename the charity and try again"
        w.save()
        raise CharityError("The charity wallet must be separate from personal wallets", [w.note])
    w.account_number, w.holder, w.status, w.note = number, holder, JambopayAccounts.Status.ACTIVE, None
    w.account_name, w.phone = charity.title, msisdn
    w.save()
    return w


# ---------------------------------------------------------------- Community: donors

def find_charities(user, data):
    q = str(data.get("q") or "").strip()
    qs = Entities.objects.filter(
        entity_type=CHARITY_TYPE,
        charity_profile__verification=CharityProfiles.Verification.VERIFIED,
        charity_profile__is_listed=True,
        jambopay_accounts__kind="BUSINESS",
        jambopay_accounts__status=JambopayAccounts.Status.ACTIVE,
    ).distinct().select_related("charity_profile")
    category = str(data.get("category") or "").upper()
    if category in CharityCategory.values:
        qs = qs.filter(charity_profile__category=category)
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(town__icontains=q) | Q(charity_profile__tagline__icontains=q))
    return [_charity_json(c, c.charity_profile) for c in qs.order_by("title")[:60]]


def open_campaigns(user, data):
    """Live campaigns across verified charities (Community -> Charities home)."""
    today = timezone.localdate()
    qs = (
        CharityAppeals.objects.filter(
            is_active=True,
            charity__charity_profile__verification=CharityProfiles.Verification.VERIFIED,
            charity__charity_profile__is_listed=True,
            charity__jambopay_accounts__kind="BUSINESS",
            charity__jambopay_accounts__status=JambopayAccounts.Status.ACTIVE,
        )
        .filter(Q(ends_on__isnull=True) | Q(ends_on__gte=today))
        .select_related("charity")
        .order_by("-created")[:30]
    )
    return [{**_appeal_json(a), "charity_title": a.charity.title} for a in qs]


def charity_page(user, data):
    c = _charity(data.get("charity"))
    p = profile_of(c)
    visible = p.verification == CharityProfiles.Verification.VERIFIED and p.is_listed
    if not visible and not (is_charity_admin(user, c) or _is_platform_admin(user)):
        raise CharityError("This charity is not on WaziPOS yet")
    w = wallet_of(c)
    recent = CharityDonations.objects.filter(charity=c, status=CharityDonations.Status.SUCCESS).select_related("donor", "appeal", "charity")[:12]
    return {
        **_charity_json(c, p),
        "accepts_donations": visible and w.status == JambopayAccounts.Status.ACTIVE,
        "campaigns": [_appeal_json(a) for a in CharityAppeals.objects.filter(charity=c, is_active=True)],
        "recent": [{"donor": "Anonymous" if d.is_anonymous else _name(d.donor).split(" ")[0], "amount": str(d.amount), "appeal_title": d.appeal.title if d.appeal_id else None, "message": d.message, "created": d.created.isoformat()} for d in recent],
        "is_admin": is_charity_admin(user, c),
    }


def donate(user, data):
    """
    {charity, amount, method: WALLET | MOBILE, appeal?, phone? (MOBILE), is_anonymous?, message?}
    WALLET: prepares a transfer from the donor's wallet (approve with AuthorizeDonation).
    MOBILE: sends an M-Pesa / Airtel prompt to the phone; the money lands in the charity wallet.
    """
    c = _charity(data.get("charity"))
    p, w = _public(c)
    appeal = None
    if data.get("appeal"):
        appeal = CharityAppeals.objects.filter(charity=c, id=str(data["appeal"])).first()
        if not appeal:
            raise CharityError("Campaign not found")
        if not _appeal_open(appeal):
            raise CharityError("This campaign has closed")
    low = max(MIN_DONATION, appeal.minimum_amount) if appeal else MIN_DONATION
    amount = _money(data.get("amount"), "donation", low)
    method = str(data.get("method") or "WALLET").upper()
    anonymous = _bool(data.get("is_anonymous"))
    message = (str(data.get("message") or "").strip()[:280] or None)
    what = appeal.title if appeal else c.title
    uw = _wallets()

    if method == CharityDonations.Method.WALLET:
        try:
            from payments.utils.entity_wallets import demo_account, is_demo_pay_in

            # A demo charity: the gift terminates in the WaziPOS collection account.
            tx = uw.start_payout(user, amount, "WALLET", demo_account() if is_demo_pay_in(c) else w.account_number, None, c.title, narration=f"Donation {what}", note=f"Enter the OTP sent to your phone to give to {c.title}")
        except uw.WalletError as e:
            raise CharityError(str(e), e.errors)
        d = CharityDonations.objects.create(
            charity=c, appeal=appeal, donor=user, amount=amount, method=method, status=CharityDonations.Status.AWAITING_PIN,
            reference_number=tx.reference_number, psp_reference=tx.psp_reference, wallet_transaction=tx, is_anonymous=anonymous, message=message,
        )
    elif method == CharityDonations.Method.MOBILE:
        if amount > MAX_MOBILE_DONATION:
            raise CharityError(f"Mobile money donations are up to KES {MAX_MOBILE_DONATION:,.0f} at a time")
        from payments.utils.system_till import push_to_account

        telco, msisdn = uw._msisdn(str(data.get("phone") or user.phone or ""))
        if not telco:
            raise CharityError("Give from a Safaricom or Airtel number")
        reference = _ref("WZCD")
        from payments.utils.entity_wallets import pay_in_target

        # Into the charity's wallet; a demo charity's into the WaziPOS collection account.
        account_to = pay_in_target(c, reference, w.account_number, "DIRECT", amount=amount, payer=msisdn, user=user,
                                   order_kind="donation", order_id=str(appeal.pk) if appeal else "",
                                   collect=False)  # donations stay in the charity's wallet (no payout sweep)
        errors, result, _ = push_to_account(account_to, reference, amount, msisdn, "DONATION")
        if errors:
            raise CharityError("The payment prompt was not sent", errors)
        d = CharityDonations.objects.create(
            charity=c, appeal=appeal, donor=user, amount=amount, method=method, status=CharityDonations.Status.PENDING,
            reference_number=reference, psp_reference=str((result or {}).get("ref") or "")[:120] or None, phone=msisdn,
            is_anonymous=anonymous, message=message,
        )
    else:
        raise CharityError("Give from your WaziPOS wallet or by M-Pesa / Airtel Money")
    return _donation_json(d)


def _own_donation(user, data):
    d = CharityDonations.objects.select_related("charity", "appeal", "donor", "wallet_transaction").filter(id=str(data.get("donation") or ""), donor=user).first()
    if not d:
        raise CharityError("Donation not found")
    return d


def authorize_donation(user, data):
    d = _own_donation(user, data)
    if d.status != CharityDonations.Status.AWAITING_PIN or not d.wallet_transaction_id:
        raise CharityError("This donation is not waiting for your OTP")
    uw = _wallets()
    try:
        uw.authorize_payout({"transaction": str(d.wallet_transaction_id), "otp": uw.otp_value(data)}, user)
    except uw.WalletError as e:
        raise CharityError(str(e), e.errors)
    d.status = CharityDonations.Status.PENDING
    d.save(update_fields=["status", "updated"])
    return _donation_json(d)


def resend_donation_otp(user, data):
    """ResendDonationOtp {donation}: a fresh OTP for a wallet donation still waiting for one."""
    d = _own_donation(user, data)
    if d.status != CharityDonations.Status.AWAITING_PIN or not d.wallet_transaction_id:
        raise CharityError("This donation is not waiting for an OTP")
    uw = _wallets()
    try:
        uw.resend_payout_otp({"transaction": str(d.wallet_transaction_id)}, user)
    except uw.WalletError as e:
        raise CharityError(str(e), e.errors)
    return _donation_json(d)


def cancel_donation(user, data):
    d = _own_donation(user, data)
    if d.status != CharityDonations.Status.AWAITING_PIN:
        raise CharityError("Only a donation still waiting for your OTP can be cancelled")
    if d.wallet_transaction_id:
        try:
            _wallets().cancel_payout({"transaction": str(d.wallet_transaction_id)}, user)
        except Exception:  # noqa: BLE001
            pass
    d.status = CharityDonations.Status.FAILED
    d.save(update_fields=["status", "updated"])
    return _donation_json(d)


def refresh_donation(user, data):
    d = _own_donation(user, data)
    _sync_donations([d])
    d.refresh_from_db()
    return _donation_json(d)


def my_donations(user, data):
    qs = CharityDonations.objects.filter(donor=user).select_related("charity", "appeal", "donor", "wallet_transaction")
    _sync_donations(qs.filter(status=CharityDonations.Status.PENDING)[:10])
    total = qs.filter(status=CharityDonations.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or 0
    return {"total": str(total), "donations": [_donation_json(d) for d in qs[:100]]}


def _sync_donations(donations):
    from payments.utils.system_till import fetch_transaction

    uw = _wallets()
    for d in donations:
        if d.status != CharityDonations.Status.PENDING:
            continue
        if d.method == CharityDonations.Method.WALLET and d.wallet_transaction_id:
            status = uw.refresh(d.wallet_transaction).status
        else:
            state = fetch_transaction(d.reference_number)
            raw = str((state or {}).get("status") or "").upper()
            status = "SUCCESS" if raw in uw.DONE else "FAILED" if raw in uw.FAILED else None
            if not status and d.created < timezone.now() - timedelta(minutes=30):
                status = "FAILED"
        if status in (CharityDonations.Status.SUCCESS, CharityDonations.Status.FAILED):
            d.status = status
            d.save(update_fields=["status", "updated"])
            if status == CharityDonations.Status.SUCCESS:
                _notify_donation(d)


def _officials(charity):
    people = {}
    if charity.owner_id:
        people[charity.owner_id] = charity.owner
    for o in CharityOfficers.objects.filter(charity=charity, is_active=True).select_related("user"):
        people[o.user_id] = o.user
    return list(people.values())


def _notify_donation(d):
    """Notification policy: email every payment to the charity's officials, a receipt to the donor."""
    if d.notified:
        return
    CharityDonations.objects.filter(pk=d.pk).update(notified=True)
    try:
        from core.notify import deliver_to_users, later, money, parties, party

        c, what = d.charity, (d.appeal.title if d.appeal_id else "general donations")
        officials = _officials(c)
        donor = "An anonymous donor" if d.is_anonymous else _name(d.donor)

        def build():
            deliver_to_users(officials, f"{c.title}: {money(d.amount)} donated", [f"{donor} gave {c.title} {money(d.amount)} for {what}.", *parties(party(donor), c), f"Reference: {d.reference_number}. It is in the charity wallet."] + ([f"Message: {d.message}"] if d.message else []))
            if d.donor_id:
                deliver_to_users([d.donor], f"Thank you - {c.title}", [f"{_name(d.donor)} gave {c.title} {money(d.amount)} ({what}).", *parties(party(_name(d.donor)), c), f"Reference: {d.reference_number}"])

        later(build)
    except Exception:  # noqa: BLE001
        pass


# ---------------------------------------------------------------- console: officials

def my_consoles(user, data):
    ids = set(Entities.objects.filter(owner=user, entity_type=CHARITY_TYPE).values_list("id", flat=True))
    ids |= set(CharityOfficers.objects.filter(user=user, is_active=True).values_list("charity_id", flat=True))
    ids |= set(user.roles.filter(value=CHARITY_ADMIN_ROLE).values_list("entity_id", flat=True))
    return [_charity_json(c, stats=False) for c in Entities.objects.filter(id__in=ids, entity_type=CHARITY_TYPE).order_by("title")]


def console(user, data):
    c = _admin_ctx(user, data)
    p, w = profile_of(c), wallet_of(c)
    _sync_donations(CharityDonations.objects.filter(charity=c, status=CharityDonations.Status.PENDING).select_related("wallet_transaction", "charity", "appeal", "donor")[:20])
    _sync_payouts(CharityPayouts.objects.filter(charity=c, status=CharityPayouts.Status.PENDING)[:20])
    month = timezone.localdate().replace(day=1)
    ok = CharityDonations.objects.filter(charity=c, status=CharityDonations.Status.SUCCESS)
    paid_out = CharityPayouts.objects.filter(charity=c, status=CharityPayouts.Status.SUCCESS).aggregate(s=Sum("amount"))["s"] or 0
    return {
        **_charity_json(c, p),
        "wallet": _wallet_json(w, balance=True),
        "is_holder": w.holder_id == user.pk,
        "raised_this_month": str(ok.filter(created__date__gte=month).aggregate(s=Sum("amount"))["s"] or 0),
        "paid_out": str(paid_out),
        "campaigns_list": [_appeal_json(a) for a in CharityAppeals.objects.filter(charity=c)],
        "recent": [_donation_json(d, for_charity=True) for d in CharityDonations.objects.filter(charity=c).select_related("charity", "appeal", "donor", "wallet_transaction")[:10]],
        "awaiting_pin": CharityPayouts.objects.filter(charity=c, status=CharityPayouts.Status.AWAITING_PIN).count(),
    }


def open_wallet(user, data):
    c = _admin_ctx(user, data)
    w = wallet_of(c)
    if c.owner_id != user.pk and w.holder_id != user.pk:
        raise CharityError("Only the charity's owner can open its wallet (it is held on their JamboPay profile)")
    return _wallet_json(open_wallet_for(c), balance=True)


def save_profile(user, data):
    c = _admin_ctx(user, data)
    p = profile_of(c)
    for field, size in (("registration_number", 80), ("tagline", 140), ("about", 5000), ("website", 200)):
        if field in data:
            setattr(p, field, str(data.get(field) or "").strip()[:size] or None)
    if "category" in data:
        cat = str(data["category"]).upper()
        if cat not in CharityCategory.values:
            raise CharityError("Pick a category")
        p.category = cat
    if "is_listed" in data:
        p.is_listed = _bool(data["is_listed"])
    if "registration_number" in data and p.verification == CharityProfiles.Verification.REJECTED:
        p.verification = CharityProfiles.Verification.PENDING  # resubmitted
    p.save()
    return _charity_json(c, p)


# -- campaigns

def save_campaign(user, data):
    """Create, or update with {appeal}: title, story, minimum_amount, suggested_amounts, target_amount, ends_on, is_active."""
    c = _admin_ctx(user, data)
    a = CharityAppeals.objects.filter(charity=c, id=str(data.get("appeal") or "")).first() if data.get("appeal") else CharityAppeals(charity=c, created_by=user)
    if data.get("appeal") and not a:
        raise CharityError("Campaign not found")
    creating = a._state.adding
    if "title" in data or creating:
        title = str(data.get("title") or "").strip()
        if not title:
            raise CharityError("Give the campaign a name")
        a.title = title[:140]
    if "story" in data:
        a.story = str(data.get("story") or "").strip() or None
    if "minimum_amount" in data or creating:
        a.minimum_amount = _money(data.get("minimum_amount") or MIN_DONATION, "minimum donation")
    if "target_amount" in data:
        a.target_amount = _money(data["target_amount"], "target", Decimal("1")) if str(data.get("target_amount") or "").strip() else None
    if "suggested_amounts" in data:
        raw = data.get("suggested_amounts")
        values = raw if isinstance(raw, list) else str(raw or "").split(",")
        amounts = sorted({int(Decimal(str(v).strip())) for v in values if str(v).strip().replace(".", "", 1).isdigit()})
        if any(x < a.minimum_amount for x in amounts):
            raise CharityError("Suggested amounts can't be below the minimum donation")
        a.suggested_amounts = ",".join(str(x) for x in amounts[:6]) or None
    if "ends_on" in data:
        if str(data.get("ends_on") or "").strip():
            try:
                a.ends_on = date.fromisoformat(str(data["ends_on"])[:10])
            except ValueError:
                raise CharityError("The end date must be YYYY-MM-DD")
        else:
            a.ends_on = None
    if "is_active" in data:
        a.is_active = _bool(data["is_active"])
    a.save()
    return _appeal_json(a)


def campaign_detail(user, data):
    c = _admin_ctx(user, data)
    a = CharityAppeals.objects.filter(charity=c, id=str(data.get("appeal") or "")).first()
    if not a:
        raise CharityError("Campaign not found")
    return {
        **_appeal_json(a),
        "donations_list": [_donation_json(d, for_charity=True) for d in a.donations.select_related("charity", "appeal", "donor", "wallet_transaction")[:200]],
        "payouts": [_payout_json(p) for p in a.payouts.select_related("requested_by", "authorized_by")[:50]],
    }


def donations(user, data):
    c = _admin_ctx(user, data)
    qs = CharityDonations.objects.filter(charity=c).select_related("charity", "appeal", "donor", "wallet_transaction")
    if data.get("appeal"):
        qs = qs.filter(appeal_id=str(data["appeal"]))
    if data.get("status"):
        qs = qs.filter(status=str(data["status"]).upper())
    return [_donation_json(d, for_charity=True) for d in qs[:300]]


# -- payouts (charity wallet -> any JamboPay destination)

def _bank_code(data):
    if data.get("bank_code"):
        return str(data["bank_code"]).strip()
    bank = Entities.objects.filter(id=str(data.get("bank") or ""), entity_type="Bank").first() if data.get("bank") else None
    if not bank or not bank.bank_code:
        raise CharityError("Pick the bank")
    return bank.bank_code


def request_payout(user, data):
    """
    {charity, amount, destination_type, destination_number, business_number? (PAYBILL),
     bank? | bank_code? (BANK), destination_name?, purpose?, appeal?}
    Prepares the payout; JamboPay SMSes the wallet holder an OTP that releases it.
    """
    c = _admin_ctx(user, data)
    w = wallet_of(c)
    if w.status != JambopayAccounts.Status.ACTIVE or not w.account_number:
        raise CharityError("Open the charity wallet first")
    uw = _wallets()
    amount = _money(data.get("amount"), "payout")
    bal = uw.account_balance(w.account_number)
    if bal is not None and amount > bal:
        raise CharityError(f"The charity wallet has KES {bal:,.0f}")
    kind = str(data.get("destination_type") or "").upper()
    number = str(data.get("destination_number") or "").strip()
    ref = None
    if kind == "MOBILE":
        telco, number = uw._msisdn(number)
        if not telco:
            raise CharityError("Enter a Safaricom or Airtel number")
        ref = telco
    elif kind == "TILL":
        if not number.isdigit():
            raise CharityError("Enter the till number")
    elif kind == "PAYBILL":
        ref = str(data.get("business_number") or "").strip()
        if not ref.isdigit() or not number:
            raise CharityError("Enter the paybill number and the account number")
    elif kind == "BANK":
        if not number:
            raise CharityError("Enter the bank account number")
        ref = _bank_code(data)
    elif kind == "WALLET":
        try:
            number = uw.check_wallet_number(number)
        except uw.WalletError as e:
            raise CharityError(str(e))
        if number == w.account_number:
            raise CharityError("That is the charity's own wallet")
    else:
        raise CharityError("Pay out to a mobile number, till, paybill, bank account or JamboPay wallet")
    appeal = CharityAppeals.objects.filter(charity=c, id=str(data.get("appeal") or "")).first() if data.get("appeal") else None
    from payments.utils.payout_core import new_order_id

    reference = new_order_id(c, user, fallback_prefix="WZCP")  # the charity pays: its reference series
    try:
        # JamboPay SMSes the wallet holder the OTP that releases it.
        psp_ref = uw.send_from_account(
            w.account_number, amount, kind, number, None if kind == "MOBILE" else ref, reference, f"{c.title} payout",
        )
    except uw.WalletError as e:
        raise CharityError("The payout was not started", e.errors)
    p = CharityPayouts.objects.create(
        charity=c, amount=amount, destination_type=kind, destination_number=number, destination_ref=ref,
        destination_name=(str(data.get("destination_name") or "").strip()[:140] or None),
        purpose=(str(data.get("purpose") or "").strip()[:200] or None), appeal=appeal,
        status=CharityPayouts.Status.AWAITING_PIN, reference_number=reference, psp_reference=psp_ref[:120], requested_by=user,
        note=f"Waiting for {_name(w.holder)} to approve with the OTP sent to their phone" if w.holder_id != user.pk else "Enter the OTP sent to your phone to send it",
    )
    if w.holder_id and w.holder_id != user.pk:
        try:
            from core.notify import money, notify_users

            text = f"WaziPOS: {_name(user)} prepared a {money(amount)} payout from {c.title}'s wallet. Open Community > Charity console and enter the OTP sent to you (or ask for a new one)."
            notify_users([w.holder], f"{c.title}: payout to approve", [text], sms=True, sms_text=text)
        except Exception:  # noqa: BLE001
            pass
    return _payout_json(p)


def _payout_ctx(user, data):
    c = _admin_ctx(user, data)
    p = CharityPayouts.objects.filter(charity=c, id=str(data.get("payout") or "")).select_related("requested_by", "authorized_by").first()
    if not p:
        raise CharityError("Payout not found")
    return c, p


def authorize_payout(user, data):
    c, p = _payout_ctx(user, data)
    w = wallet_of(c)
    if w.holder_id != user.pk:
        raise CharityError(f"Only {_name(w.holder)} can approve: the wallet is on their JamboPay profile")
    if p.status != CharityPayouts.Status.AWAITING_PIN:
        raise CharityError("This payout is not waiting for an OTP")
    uw = _wallets()
    try:
        uw.authorize_send(p.destination_type, p.psp_reference, uw.otp_value(data))
    except uw.WalletError as e:
        raise CharityError(str(e), e.errors)
    p.status, p.authorized_by, p.note = CharityPayouts.Status.PENDING, user, "Sent - waiting for confirmation"
    p.save(update_fields=["status", "authorized_by", "note", "updated"])
    return _payout_json(p)


def resend_payout_otp(user, data):
    """ResendCharityPayoutOtp {payout}: the wallet holder asks for a fresh OTP (a new JamboPay attempt)."""
    from payments.utils.payout_core import new_order_id

    c, p = _payout_ctx(user, data)
    w = wallet_of(c)
    if w.holder_id != user.pk:
        raise CharityError(f"Only {_name(w.holder)} can ask for the OTP: it is sent to their phone")
    if p.status != CharityPayouts.Status.AWAITING_PIN:
        raise CharityError("This payout is not waiting for an OTP")
    if (timezone.now() - p.updated).total_seconds() < 60:
        raise CharityError("An OTP was just sent. Wait a minute before asking for another.")
    uw = _wallets()
    reference = new_order_id(c, user, fallback_prefix="WZCP")
    ref = p.destination_ref
    try:
        psp_ref = uw.send_from_account(w.account_number, p.amount, p.destination_type, p.destination_number,
                                       None if p.destination_type == "MOBILE" else ref, reference, f"{c.title} payout")
    except uw.WalletError as e:
        raise CharityError("OTP not sent", e.errors)
    p.reference_number, p.psp_reference, p.note = reference, psp_ref[:120], "Enter the OTP sent to your phone to send it"
    p.save(update_fields=["reference_number", "psp_reference", "note", "updated"])
    return _payout_json(p)


def cancel_payout(user, data):
    c, p = _payout_ctx(user, data)
    if p.status != CharityPayouts.Status.AWAITING_PIN:
        raise CharityError("Only a payout still waiting for its OTP can be cancelled")
    p.status, p.note = CharityPayouts.Status.FAILED, f"Cancelled by {_name(user)}"
    p.save(update_fields=["status", "note", "updated"])
    return _payout_json(p)


def payouts(user, data):
    c = _admin_ctx(user, data)
    qs = CharityPayouts.objects.filter(charity=c).select_related("requested_by", "authorized_by")
    _sync_payouts(qs.filter(status=CharityPayouts.Status.PENDING)[:20])
    return [_payout_json(p) for p in qs[:200]]


def _sync_payouts(rows):
    from payments.utils.system_till import fetch_transaction

    uw = _wallets()
    for p in rows:
        if p.status != CharityPayouts.Status.PENDING:
            continue
        state = fetch_transaction(p.reference_number) or (fetch_transaction(p.psp_reference) if p.psp_reference else None)
        raw = str((state or {}).get("status") or "").upper()
        if raw in uw.DONE:
            p.status, p.note = CharityPayouts.Status.SUCCESS, None
        elif raw in uw.FAILED:
            p.status, p.note = CharityPayouts.Status.FAILED, str((state or {}).get("description") or raw.title())[:300]
        else:
            continue
        p.save(update_fields=["status", "note", "updated"])
        if p.status == CharityPayouts.Status.SUCCESS:
            try:
                from core.notify import money, notify_users, parties, party

                to, how = p.destination_name or p.destination_number, str(p.destination_type or "").upper()
                payee = f"{to} (bank account)" if how == "BANK" else party(to, business=how in ("TILL", "PAYBILL"))
                notify_users(_officials(p.charity), f"{p.charity.title}: payout sent", [f"{p.charity.title} paid {to} {money(p.amount)} ({how.lower()}).", *parties(p.charity, payee), f"Reference: {p.reference_number}"])
            except Exception:  # noqa: BLE001
                pass


# -- officers

def officers(user, data):
    c = _admin_ctx(user, data)
    rows = [{"id": "owner", "name": _name(c.owner), "phone": c.owner.phone, "role": "OWNER"}] if c.owner_id else []
    rows += [{"id": str(o.id), "name": _name(o.user), "phone": o.user.phone, "role": o.role} for o in CharityOfficers.objects.filter(charity=c, is_active=True).select_related("user")]
    return rows


def save_officer(user, data):
    c = _admin_ctx(user, data)
    from core.utils import normalize_phone

    n = normalize_phone(data.get("phone"))
    person = Users.objects.filter(phone__in=[n, "0" + n[3:], "+" + n, n[3:]]).first() if n else None
    if not person:
        raise CharityError("No WaziPOS account uses that number")
    role = str(data.get("role") or CharityOfficers.Role.OFFICER).upper()
    if role not in CharityOfficers.Role.values:
        raise CharityError("Pick a role")
    o, _ = CharityOfficers.objects.update_or_create(charity=c, user=person, defaults={"role": role, "is_active": True, "appointed_by": user})
    return {"id": str(o.id), "name": _name(person), "phone": person.phone, "role": o.role}


def remove_officer(user, data):
    c = _admin_ctx(user, data)
    o = CharityOfficers.objects.filter(charity=c, id=str(data.get("officer") or "")).first()
    if not o:
        raise CharityError("Officer not found")
    o.is_active = False
    o.save(update_fields=["is_active"])
    return {"removed": True}


# ---------------------------------------------------------------- WaziPOS admins: verification desk

def desk(user, data):
    if not _is_platform_admin(user):
        raise CharityError("Only WaziPOS admins can do this")
    status = str(data.get("verification") or CharityProfiles.Verification.PENDING).upper()
    qs = Entities.objects.filter(entity_type=CHARITY_TYPE).select_related("charity_profile", "owner")
    if status in CharityProfiles.Verification.values:
        qs = qs.filter(charity_profile__verification=status)
    return [{**_charity_json(c), "owner": _name(c.owner) if c.owner_id else None, "owner_phone": c.owner.phone if c.owner_id else None, "wallet": _wallet_json(wallet_of(c))} for c in qs.order_by("-created")[:200]]


def decide(user, data):
    if not _is_platform_admin(user):
        raise CharityError("Only WaziPOS admins can do this")
    c = _charity(data.get("charity"))
    p = profile_of(c)
    decision = str(data.get("decision") or "").upper()
    if decision not in ("VERIFY", "REJECT"):
        raise CharityError("Verify or reject")
    p.verification = CharityProfiles.Verification.VERIFIED if decision == "VERIFY" else CharityProfiles.Verification.REJECTED
    p.verification_note = str(data.get("note") or "").strip()[:300] or None
    p.verified_by, p.verified_at = user, timezone.now()
    p.save()
    try:
        from core.notify import notify_users

        lines = [f"{c.title} is verified: donors can now find it in Community -> Charities."] if decision == "VERIFY" else [f"{c.title} was not verified.", p.verification_note or "Check the registration details and resubmit."]
        notify_users(_officials(c), f"{c.title}: verification", lines)
    except Exception:  # noqa: BLE001
        pass
    return _charity_json(c, p)


# ---------------------------------------------------------------- tasks

def reconcile():
    _sync_donations(CharityDonations.objects.filter(status=CharityDonations.Status.PENDING).select_related("wallet_transaction", "charity", "appeal", "donor")[:200])
    _sync_payouts(CharityPayouts.objects.filter(status=CharityPayouts.Status.PENDING).select_related("charity")[:200])
    stale = timezone.now() - timedelta(days=3)
    CharityDonations.objects.filter(status=CharityDonations.Status.AWAITING_PIN, created__lt=stale).update(status=CharityDonations.Status.FAILED)
    CharityPayouts.objects.filter(status=CharityPayouts.Status.AWAITING_PIN, created__lt=stale).update(status=CharityPayouts.Status.FAILED, note="Not approved in time")
