# transport/utils/people_links.py
#
# A sacco's people on the rest of WaziPOS, kept in step automatically (transport/signals.py):
#
#   BODABODA rider  -> a motorbike delivery person of the sacco (logistics.DeliveryAgent,
#                      entity = the sacco). The sacco is put up for WaziPOS admin review
#                      as a delivery company (logistics.PlatformDeliveryProvider, PENDING):
#                      once whitelisted, sellers see its riders at dispatch, and each
#                      delivery pays the rider's own payout account (logistics/utils/deliveries.py).
#                      Their plate comes from the bike they ride.
#   MEMBER / INVESTOR of a sacco (entity type "Sacco") -> a Community member of the same
#                      sacco (saccos.Members): its contribution plans, mandatory ones joined.
#   Deactivated, or no longer a rider / member -> the delivery profile is switched off,
#                      the membership ended (only when no other active row still needs it).
#
# Riders' money: their own WaziPOS wallet (payments.UserWallets) receives their fares
# (transport/utils/fares.py) and, as their payout account, their delivery earnings
# (wallet_as_payout); they pay their sacco from it (vehicle_money.pay_vehicle_subscription).
#
# Rider locations: the older "set my boda location" (entitylocations BodaLocations) and the
# delivery app's "on duty here" (DeliveryAgent.last_point) update each other (sync_location).
#
# Back-fill existing people: python manage.py link_sacco_people

from django.utils import timezone

from utils.logging import create_log

RIDER = "BODABODA"
MEMBER_TYPES = {"MEMBER", "INVESTOR"}
SACCO_TYPE = "Sacco"


def _active(p):
    return str(p.is_active).lower() == "true"


def _still(entity_id, user_id, types):
    from transport.models import SaccoPersonnel

    return SaccoPersonnel.objects.filter(entity_id=entity_id, user_id=user_id, personnel_type__in=types, is_active="true").exists()


# ---------------------------------------------------------------- riders -> delivery

def _plate(personnel):
    from transport.models import Vehicles

    v = Vehicles.objects.filter(driver=personnel).first() or Vehicles.objects.filter(standby_driver=personnel).first()
    return (v.registration or "")[:20] if v else None


def _offer_sacco(sacco, by=None):
    """Put the sacco up for WaziPOS admin review as a delivery company (once)."""
    from logistics.models import PlatformDeliveryProvider

    PlatformDeliveryProvider.objects.get_or_create(
        provider=sacco,
        defaults={
            "kind": PlatformDeliveryProvider.Kind.DELIVERY_COMPANY,
            "notes": "Bodaboda sacco: its riders were linked automatically. Review and whitelist to offer them to sellers.",
        },
    )


def link_rider(personnel):
    """The rider's delivery profile at their sacco, on or off with their rider row."""
    from logistics.models import DeliveryAgent, DeliveryMode

    if not personnel.user_id:
        return None
    on = _still(personnel.entity_id, personnel.user_id, [RIDER])
    agent = DeliveryAgent.objects.filter(entity_id=personnel.entity_id, user_id=personnel.user_id).first()
    if not on:
        if agent and agent.is_active:
            agent.is_active, agent.is_available = False, False
            agent.save(update_fields=["is_active", "is_available", "updated"])
        return agent
    plate = _plate(personnel)
    phone = getattr(personnel.user, "phone", None)
    if agent is None:
        agent = DeliveryAgent.objects.create(
            entity_id=personnel.entity_id, owner=personnel.owner or personnel.user, user_id=personnel.user_id,
            mode=DeliveryMode.MOTORBIKE, vehicle_registration=plate, phone=(phone or "")[:20] or None,
            is_active=True, is_available=False,
        )
    else:
        fields = []
        if not agent.is_active:
            agent.is_active = True
            fields.append("is_active")
        if plate and agent.vehicle_registration != plate:
            agent.vehicle_registration = plate
            fields.append("vehicle_registration")
        if phone and not agent.phone:
            agent.phone = phone[:20]
            fields.append("phone")
        if fields:
            agent.save(update_fields=fields + ["updated"])
    _offer_sacco(personnel.entity)
    wallet_as_payout(personnel.user)
    return agent


def wallet_as_payout(user):
    """A rider's open WaziPOS wallet becomes their (one active) payout account. Returns it or None."""
    from payments.models import UserPayoutAccounts, JambopayAccounts

    wallet = JambopayAccounts.objects.filter(kind="PERSONAL", holder=user, status=JambopayAccounts.Status.ACTIVE).exclude(account_number=None).first()
    if not wallet:
        return None
    row = UserPayoutAccounts.objects.filter(user=user, account_type="WALLET", account_number=wallet.account_number).first()
    if row and row.is_active == "true":
        return row
    if row is None:
        name = f"{user.first_name or ''} {user.last_name or ''}".strip() or wallet.account_number
        row = UserPayoutAccounts(user=user, account_type="WALLET", account_name=f"{name} - WaziPOS wallet"[:140],
                                 account_number=wallet.account_number, description="Rider's own WaziPOS wallet")
    row.is_active, row.is_verified = "true", True
    row.save()  # switches the user's other payout accounts off
    return row


# ---------------------------------------------------------------- members -> Community

def link_member(personnel):
    """The member's Community membership of the same sacco, on or off with their member row."""
    from saccos import community
    from saccos.models import ContributionPlans, Members, PlanEnrollments

    sacco = personnel.entity
    if not personnel.user_id or str(sacco.entity_type or "") != SACCO_TYPE:
        return None
    if _still(sacco.pk, personnel.user_id, MEMBER_TYPES):
        member = community._make_member(sacco, personnel.user, by=personnel.owner or sacco.owner)
        return member
    member = Members.objects.filter(entity=sacco, user_id=personnel.user_id, isActive="true").first()
    if member:
        member.isActive = "false"
        member.save()
        PlanEnrollments.objects.filter(member=member, status=PlanEnrollments.Status.ACTIVE).update(
            status=PlanEnrollments.Status.LEFT, auto_request=False,
        )
        for plan in ContributionPlans.objects.filter(sacco=sacco):
            community._renumber(plan)
    return member


# ---------------------------------------------------------------- one entry point

def sync_personnel(personnel, old_type=None):
    """After a SaccoPersonnel row is saved (old_type: its type before, when it changed)."""
    types = {str(personnel.personnel_type or "").upper(), str(old_type or "").upper()}
    if RIDER in types:
        try:
            link_rider(personnel)
        except Exception as e:  # noqa: BLE001 — never block saving the person
            create_log("error", f"Linking rider {personnel.pk} to deliveries failed: {e}")
    if types & MEMBER_TYPES:
        try:
            link_member(personnel)
        except Exception as e:  # noqa: BLE001
            create_log("error", f"Linking member {personnel.pk} to Community failed: {e}")


def sync_vehicle(vehicle):
    """A bike's rider changed or its plate did: their delivery profiles carry the plate."""
    for person in (vehicle.driver, vehicle.standby_driver):
        if person is not None and str(person.personnel_type or "").upper() == RIDER:
            try:
                link_rider(person)
            except Exception as e:  # noqa: BLE001
                create_log("error", f"Updating rider {person.pk}'s plate failed: {e}")


# ---------------------------------------------------------------- rider locations

def sync_location(user, point, *, from_delivery=False):
    """
    A rider shared where they are: the other location record follows.
      from_delivery False: the older boda location was set -> the delivery profiles move too.
      from_delivery True:  the delivery app's "on duty here" -> the older boda location moves too.
    """
    try:
        if not from_delivery:
            from logistics.models import DeliveryAgent

            DeliveryAgent.objects.filter(user=user, is_active=True).update(last_point=point, last_seen_at=timezone.now())
            return
        from entitylocations.models import BodaLocations
        from transport.models import SaccoPersonnel

        person = SaccoPersonnel.objects.filter(user=user, personnel_type=RIDER, is_active="true").first()
        if not person:
            return
        row = BodaLocations.objects.filter(boda=person, owner=user, is_active="true").first()
        if row:
            row.point = point
            row.save(update_fields=["point"])
        else:
            BodaLocations.objects.create(boda=person, owner=user, point=point, is_active="true")
    except Exception as e:  # noqa: BLE001 — the location the rider set is already saved
        create_log("warning", f"Rider location sync failed: {e}")
