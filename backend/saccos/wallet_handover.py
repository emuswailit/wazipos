# saccos/wallet_handover.py
#
# A SACCO's wallet outlives its treasurer (Omaria, 2026-12-30). The wallet is opened on a
# mobile-money number registered to the SACCO, not to a person: that number only receives the OTPs.
# When a new treasurer takes office, the wallet, its balance and members' payments carry on, and:
#
#   SetSaccoWalletNumber {sacco, registered: true | false}   the number is the SACCO's own line
#   StartWalletHandover {sacco}                              the new treasurer: a code goes to that number
#   ConfirmWalletHandover {sacco, code}                      they now hold the wallet
#
# Taking over cancels payouts still waiting, and ends the old holder's access: ownership of the SACCO
# in WaziPOS moves with the wallet when they had it, and their super-admin role goes. No new JamboPay
# wallet is opened. A wallet on a person's own number works as before: it can't be handed over.
# The code never touches the wallet's status, so members can pay all the while.

import secrets
from datetime import timedelta

from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.utils import timezone

from saccos import community as sc

GUIDE_OPEN = (
    "Open the wallet on a Safaricom or Airtel mobile-money number registered to the sacco, not to a person. "
    "Payout OTPs go to that number, so it must stay with whoever is treasurer."
)
GUIDE_HANDOVER = [
    "Appoint the new treasurer. End the old treasurer's term first.",
    "Give the new treasurer the sacco's SIM card.",
    "The new treasurer opens this page, asks for a code and enters it. It goes to the sacco's number.",
    "The wallet, its balance and members' payments carry on. Payouts still waiting are cancelled, and the old treasurer loses access.",
]


def _is_treasurer(wallet, user):
    from saccos.payouts import treasurer_ids

    return user.pk in treasurer_ids(wallet.entity)


def state(wallet, user):
    """For the wallet screen: whose number it is, whether a handover is due, and what to do."""
    if wallet is None:
        return {"registered": False, "needed": False, "can_start": False, "can_set": False, "code_sent": False, "number": None,
                "holder": None, "guide": [GUIDE_OPEN]}
    from payments.utils import entity_wallets as ew
    from saccos.payouts import treasurer_ids

    treasurers = treasurer_ids(wallet.entity)
    needed = bool(treasurers) and wallet.holder_id not in treasurers
    number = str(wallet.phone or "")
    return {
        "registered": wallet.entity_number, "needed": needed,
        "can_start": needed and wallet.entity_number and user.pk in treasurers,
        "can_set": _may_set(wallet, user), "code_sent": bool(wallet.phone_code_hash and wallet.phone_code_expires and wallet.phone_code_expires > timezone.now()),
        "number": f"{number[:5]}***{number[-3:]}" if len(number) > 8 else None, "holder": (ew._person(wallet.holder) or {}).get("name"),
        "guide": GUIDE_HANDOVER if wallet.entity_number else [GUIDE_OPEN],
    }


def _may_set(wallet, user):
    from saccos.roles import can

    return wallet.holder_id == user.pk or can(user, wallet.entity, "settings.manage")


def _wallet(user, data):
    from saccos.payouts import _ctx

    sacco, wallet = _ctx(user, data)
    if wallet is None:
        raise sc.SaccoError(f"{sacco.title}'s collection wallet is not open yet", [GUIDE_OPEN])
    return sacco, wallet


def _locked(wallet):
    from payments.models import JambopayAccounts

    return JambopayAccounts.objects.select_for_update(of=("self",)).select_related("entity", "holder").get(pk=wallet.pk)


@transaction.atomic
def set_number(user, data):
    from payments.utils.user_wallets import _msisdn

    _sacco, wallet = _wallet(user, data)
    wallet = _locked(wallet)
    if not _may_set(wallet, user):
        raise sc.SaccoError("Only the treasurer who holds the wallet, or the chairperson, can say whose number it is")
    on = sc._bool(data.get("registered"))
    holder = wallet.holder
    if on and holder is not None and _msisdn(holder.phone)[1] == _msisdn(wallet.phone)[1]:
        raise sc.SaccoError("The wallet is on the holder's own phone number", [GUIDE_OPEN])
    if not on and wallet.holder_id != wallet.entity.owner_id:
        raise sc.SaccoError("The wallet has already been handed over on this number, so it stays the sacco's")
    wallet.entity_number = on
    wallet.save(update_fields=["entity_number", "updated"])
    return state(wallet, user)


def _check(wallet, user):
    if not _is_treasurer(wallet, user):
        raise sc.SaccoError("Only the treasurer in office can take over the wallet")
    if wallet.holder_id == user.pk:
        raise sc.SaccoError("You already hold the wallet")
    if not wallet.entity_number:
        raise sc.SaccoError("This wallet is on a person's own number, so it can't be handed over", [GUIDE_OPEN])
    if sc.membership(user, wallet.entity) is None:
        sc.require_identity(user)  # members were checked when they joined


@transaction.atomic
def start(user, data):
    from core.utils import send_sms
    from payments.utils import entity_wallets as ew

    sacco, wallet = _wallet(user, data)
    wallet = _locked(wallet)
    _check(wallet, user)
    ttl = timedelta(minutes=ew.PHONE_CODE_TTL_MINUTES)
    if wallet.phone_code_expires and (timezone.now() - (wallet.phone_code_expires - ttl)).total_seconds() < ew.PHONE_CODE_RESEND_SECONDS:
        raise sc.SaccoError("A code was just sent. Wait a minute before asking for another.")
    code = f"{secrets.randbelow(10**6):06d}"
    errors, _ = send_sms(wallet.phone, f"{sacco.title}: {code} is the code to make {sc._name(user)} the holder of the sacco's wallet. "
                                       f"It expires in {ew.PHONE_CODE_TTL_MINUTES} minutes. Share it only with the new treasurer.")
    if errors:
        raise sc.SaccoError("The code could not be sent", errors)
    wallet.phone_code_hash, wallet.phone_code_expires, wallet.phone_code_attempts = make_password(code), timezone.now() + ttl, 0
    wallet.save(update_fields=["phone_code_hash", "phone_code_expires", "phone_code_attempts", "updated"])
    return state(wallet, user)


def confirm(user, data):
    from payments.utils import entity_wallets as ew

    _sacco, wallet = _wallet(user, data)
    problem = None
    with transaction.atomic():
        wallet = _locked(wallet)
        _check(wallet, user)
        code = str(data.get("code") or "").strip()
        if not wallet.phone_code_hash or not wallet.phone_code_expires or wallet.phone_code_expires < timezone.now():
            problem = "Ask for a new code: there is none waiting, or it has expired"
        elif wallet.phone_code_attempts >= ew.PHONE_CODE_MAX_ATTEMPTS:
            problem = "Too many wrong codes. Ask for a new one."
        elif not (code.isdigit() and check_password(code, wallet.phone_code_hash)):
            wallet.phone_code_attempts += 1
            wallet.save(update_fields=["phone_code_attempts", "updated"])  # kept: raised after the commit
            problem = "That code is not right"
        else:
            _hand_over(wallet, user)
    if problem:
        raise sc.SaccoError(problem)
    return state(wallet, user)


def _hand_over(wallet, user):
    from authentication.models import Entities
    from payments.models import EntityWalletPayouts
    from payments.utils import entity_wallets as ew
    from saccos import refunds

    sacco, old = wallet.entity, wallet.holder
    for p in EntityWalletPayouts.objects.select_for_update(of=("self",)).filter(wallet=wallet, status__in=ew.WAITING):
        p.status, p.closed_by, p.note = EntityWalletPayouts.Status.CANCELLED, user, "Cancelled: a new treasurer took over the wallet"
        p.save(update_fields=["status", "closed_by", "note", "updated"])
    refunds.follow(sacco)
    wallet.holder = user
    wallet.phone_code_hash, wallet.phone_code_expires, wallet.phone_code_attempts = None, None, 0
    wallet.save(update_fields=["holder", "phone_code_hash", "phone_code_expires", "phone_code_attempts", "updated"])
    if old is not None:
        if sacco.owner_id == old.pk:
            # .update(): no "new business" side effects.
            Entities.objects.filter(pk=sacco.pk).update(owner=user)
        Entities.objects.filter(pk=sacco.pk, administrator=old).update(administrator=user)
        old.roles.remove(*old.roles.filter(value=sc.SACCO_ADMIN_ROLE, entity=sacco))
        sacco.refresh_from_db()
    try:
        from core.notify import notify_users
        from saccos.whitelabel import brand_of

        lines = [f"{sc._name(user)} is now the treasurer who releases payouts from {sacco.title}'s wallet.",
                 "Payouts that were still waiting were cancelled. The balance and members' payments are unchanged."]
        people = {u.pk: u for u in [*sc._officials(sacco), old, user] if u is not None}
        notify_users(list(people.values()), f"{sacco.title}: wallet handed over", lines, sms=True, brand=brand_of(sacco))
    except Exception:  # noqa: BLE001
        pass
