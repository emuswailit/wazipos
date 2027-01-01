# authentication/utils/seller_onboarding.py
#
# Shoppers can sign up with just an email (Google / Facebook): a "sketch"
# account under WAZIPOS that can shop. Before someone opens their own shop
# they must complete a seller profile:
#   phone · identity document type (National ID / passport) · document number
#   · an uploaded copy of the document (mandatory)
# Then CreateMyBusiness creates the entity, makes them its owner and super
# admin, moves them onto it and returns fresh tokens (so the app sees the new
# roles straight away).

from django.db import transaction
from rest_framework import exceptions

from authentication import models
from core.utils import normalize_phone

SELF_SERVICE_TYPES = {
    "GeneralRetailer": "Shop / retail store",
    "PharmaceuticalRetailer": "Pharmacy",
    "AgrovetRetailer": "Agrovet (vet medicines, agrochemicals, seeds, feeds)",
    "Boutique": "Boutique (clothes, shoes, bags in sizes and colours)",
    "GeneralWholesaler": "Wholesaler",
    "PharmaceuticalWholesaler": "Pharmaceutical wholesaler",
    "AgrovetWholesaler": "Agrovet wholesaler",
    "Restaurant": "Restaurant / eatery",
    "Bar": "Bar / pub (drinks and bar items)",
    "Barbershop": "Barbershop",
    "Salon": "Salon / beauty parlour",
    "Garage": "Garage / auto repair",
    "CarWash": "Car wash",
    "Grocery": "Grocery / mini-mart",
    "TransportCompany": "Transport company (buses, shuttles: tickets and bookings)",
    "Hotel": "Hotel / lodge (rooms + restaurant)",
    "InternetServiceProvider": "Wi-Fi hotspot (business or shared home internet)",
    "GeneralDistributor": "Distributor",
    "PharmaceuticalDistributor": "Pharmaceutical distributor",
    "AgrovetDistributor": "Agrovet distributor",
    "GeneralManufacturer": "Manufacturer",
    "PharmaceuticalManufacturer": "Pharmaceutical manufacturer",
    "AgrovetManufacturer": "Agrovet manufacturer (vet medicines, feeds, agrochemicals)",
    "Publisher": "Book publisher",
    "Church": "Church / place of worship",
    "Sacco": "Sacco (savings, matatus or bodabodas)",
    "Charity": "Charity / NGO / foundation",
    "EventOrganizer": "Events organiser (conferences, trainings, workshops: check-in and stipends)",
    "Courier": "Courier / delivery company",
    # SHELVED 2026-12-30: original code, kept to restore
    # "Facilitator": "Lender / credit facilitator (licensed)",
}
# Every self-opened business waits for WaziPOS to approve it (onboarding app);
# the free month starts on approval.
ID_TYPES = ("NationalId", "Passport")  # documents that may be on file; accepted now: iprs.accepted_id_types()


def _document_on_file(user):
    if user.identifier_type not in ID_TYPES:
        return None
    return (
        models.UserDocuments.objects.filter(owner=user, document_type=user.identifier_type)
        .exclude(document="")
        .order_by("-created")
        .first()
    )


def seller_readiness(user, request=None):
    """What the user still needs before opening a shop."""
    from authentication.utils.admin_users import consent_status
    from authentication.utils.admin_users import email_confirmed as _email_confirmed, has_real_email as _has_real_email

    # The identity gate (authentication/utils/iprs.py): a confirmed phone and a national ID
    # checked against IPRS. Non-social users may use a passport plus a copy of it instead
    # (checked by WaziPOS at approval); Google / Facebook sign-ups need the national ID.
    from authentication.utils.iprs import identity_gate, owner_identity_status

    missing = identity_gate(user)
    identity = owner_identity_status(user)
    doc = _document_on_file(user)
    if identity == "PASSPORT" and "iprs" not in missing and "id_photos" not in missing and not doc:
        missing.append("document")
    doc_url = None
    if doc and doc.document:
        try:
            doc_url = request.build_absolute_uri(doc.document.url) if request else doc.document.url
        except Exception:
            doc_url = None
    # Every business the user owns (they can run several; the current one is user.entity).
    from entitylocations.models import Locations

    owned = list(models.Entities.objects.filter(owner=user).exclude(entity_type__in=["Default", "Bank"]).order_by("title"))
    located = set(Locations.objects.filter(entity__in=owned, point__isnull=False).values_list("entity_id", flat=True))
    try:
        from onboarding.models import EntityApprovals

        approvals = dict(EntityApprovals.objects.filter(entity__in=owned).values_list("entity_id", "status"))
    except Exception:
        approvals = {}
    businesses = [
        {
            "id": str(e.id),
            "title": e.title,
            "entity_type": e.entity_type,
            "type_label": SELF_SERVICE_TYPES.get(e.entity_type, e.entity_type),
            "town": e.town,
            "current": e.id == user.entity_id,
            "has_location": e.id in located,
            "approval": approvals.get(e.id),
        }
        for e in owned
    ]
    from authentication.utils.iprs import identity_out as _identity_out

    identity_out = _identity_out(user)
    return {
        "profile": profile_gaps(user),
        "ready": not missing,
        "identity": identity_out,
        "missing": missing,
        # A business also needs a confirmed email (create_my_business).
        "email_confirmed": _email_confirmed(user),
        "has_email": _has_real_email(user),
        "phone": user.phone,
        "identifier_type": user.identifier_type if user.identifier_type in ID_TYPES else None,
        "identifier_number": user.identifier_number,
        "document_url": doc_url,
        "consent_status": consent_status(user),
        "businesses": businesses,
        "business_types": [{"value": k, "label": v} for k, v in SELF_SERVICE_TYPES.items()],
    }


def _names_sketchy(user):
    """A social sign-up's placeholder name: the email's local part, or no surname."""
    first, last = (user.first_name or "").strip(), (user.last_name or "").strip()
    local = (user.email or "").split("@")[0].strip().lower()
    return not first or not last or (local and first.lower() == local)


def profile_gaps(user):
    """
    What a person's profile still lacks, especially SKETCH profiles (Google / Facebook
    sign-ups made from just an email, Client role on the default WAZIPOS entity):
      names            a full name (IPRS fills it when they verify their ID, then it is locked)
      phone            a phone number
      phone_confirmed  the SMS code on that phone
      email            a real email (phone sign-ups get a placeholder)
      email_confirmed  the emailed link opened
    """
    from authentication.utils.admin_users import has_real_email
    from authentication.utils.iprs import is_social

    iprs_ok = str(getattr(user, "iprs_verified", "")).lower() == "true"
    default_entity = getattr(user.entity, "entity_type", "") == "Default" if user.entity_id else True
    gaps = []
    if _names_sketchy(user) and not iprs_ok:
        gaps.append({"key": "names", "label": "Add your full name"})
    if not user.phone:
        gaps.append({"key": "phone", "label": "Add your phone number"})
    elif str(user.phone_otp_verified).lower() != "true":
        gaps.append({"key": "phone_confirmed", "label": "Confirm your phone with the SMS code"})
    # A business needs a confirmed email (placeholder logins must add a real one first).
    if not has_real_email(user):
        gaps.append({"key": "email", "label": "Add your email address"})
    elif str(user.is_email_verified).lower() != "true":
        gaps.append({"key": "email_confirmed", "label": "Confirm your email from the link we sent"})
    return {
        "sketch": is_social(user) and default_entity,
        "complete": not gaps,
        "gaps": gaps,
        "first_name": user.first_name or "",
        "middle_name": getattr(user, "middle_name", None) or "",
        "last_name": user.last_name or "",
        "names_locked": iprs_ok,  # IPRS names can't be edited
    }


def update_my_names(data, user):
    """UpdateMyNames {first_name, middle_name?, last_name}: not once IPRS has set them."""
    if str(getattr(user, "iprs_verified", "")).lower() == "true":
        return ["Your names come from your verified ID and can't be changed here"]
    first = str(data.get("first_name") or "").strip()
    last = str(data.get("last_name") or "").strip()
    errors = []
    if len(first) < 2:
        errors.append("Enter your first name")
    if len(last) < 2:
        errors.append("Enter your last name")
    if errors:
        return errors
    user.first_name, user.last_name = first[:150].title(), last[:150].title()
    fields = ["first_name", "last_name"]
    if hasattr(user, "middle_name"):
        user.middle_name = (str(data.get("middle_name") or "").strip()[:120].title()) or None
        fields.append("middle_name")
    user.save(update_fields=fields)
    return []


def complete_seller_profile(data, files, user):
    """Save phone + identity document (copy mandatory). Returns (errors, consent_note)."""
    from authentication.utils.admin_users import request_contact_consent

    get = lambda k: str(data.get(k) or "").strip()
    errors = []
    phone = normalize_phone(get("phone"))
    if not phone:
        errors.append("Enter a valid phone number, e.g. 0712345678")
    elif models.Users.objects.filter(phone__in={phone, "0" + phone[3:], "+" + phone}).exclude(id=user.id).exists():
        errors.append("Another account already uses this phone number")
    from authentication.utils.iprs import NATIONAL_ID_ONLY, PASSPORTS_ACCEPTED, accepted_id_types

    id_type = get("identifier_type")
    if id_type == "Passport" and not PASSPORTS_ACCEPTED:
        errors.append(NATIONAL_ID_ONLY)
    elif id_type not in accepted_id_types():
        errors.append("Pick your identity document: National ID" + (" or passport" if PASSPORTS_ACCEPTED else ""))
    id_number = get("identifier_number").replace(" ", "")
    if not id_number:
        errors.append("Enter your document number")
    elif models.Users.objects.filter(identifier_number__iexact=id_number).exclude(id=user.id).exists():
        errors.append("This ID / passport number is registered to another account")
    document = files.get("document") if files else None
    same_doc_on_file = (
        id_type == user.identifier_type
        and id_number.lower() == (user.identifier_number or "").lower()
        and _document_on_file(user) is not None
    )
    if not document and not same_doc_on_file:
        errors.append("Upload a photo or scan of your ID / passport")
    if errors:
        return errors, None
    from authentication.utils.iprs import IdentityError, iprs_on

    if not iprs_on():
        # Older app versions send one photo here: the front, compared like any other (the rest is
        # asked for before the business is created).
        from authentication.utils.id_documents import _compare, clean_number, taken

        try:
            id_number = clean_number(id_type, id_number)
            if str(getattr(user, "iprs_verified", "")).lower() == "true" and id_number != str(user.identifier_number or ""):
                return ["Your ID was already confirmed. Contact WaziPOS to change it."], None
            if taken(user, id_number):
                return ["This ID number is registered to another account"], None
            number_check = _compare(user, document, id_number)[0] if document else ""
        except IdentityError as e:
            return e.errors, None
    else:
        number_check = ""

    phone_changed = phone != normalize_phone(user.phone or "")
    with transaction.atomic():
        user.phone = phone
        user.identifier_type = id_type
        user.identifier_number = id_number
        user.save()
        if document:
            doc = models.UserDocuments.objects.create(owner=user, document=document, document_type=id_type, document_number=id_number, number_check=number_check)
            user.documents.add(doc)

    note = None
    if phone_changed:
        sms_errors, _ = request_contact_consent(user)
        note = sms_errors[0] if sms_errors else "Consent code sent by SMS"
    return [], note


def create_my_business(data, user):
    """Open one of the user's shops (they may own several). Returns (errors, entity)."""
    from authentication.utils import utils

    # A confirmed phone and email open a business (phone 2026-12-10, email 2026-12-11), and since 2027-01-01
    # the owner's ID or passport number with photos of it, compared by Claude (id_documents.py).
    readiness = seller_readiness(user)
    blocking = [m for m in readiness["missing"] if m in ("phone", "phone_confirmed")]
    if blocking:
        labels = {"phone": "your phone number", "phone_confirmed": "the SMS code sent to your phone"}
        return ["Confirm your phone first: " + ", ".join(labels[m] for m in blocking)], None
    from authentication.utils.iprs import IdentityError, iprs_on, require_verified_owner

    if not iprs_on():
        try:
            require_verified_owner(user, acting_user=user)
        except IdentityError as e:
            return e.errors, None
    # The owner's email must be confirmed too (link emailed at sign-up; resend from the wizard or profile).
    from authentication.utils.admin_users import owner_email_errors

    email_errors = owner_email_errors(user, own=True, acting_user=user)
    if email_errors:
        return email_errors, None

    details = dict(data.get("entity_details") or {})
    entity_type = str(details.get("entity_type") or "")
    if entity_type not in SELF_SERVICE_TYPES:
        return ["Pick what kind of business this is"], None
    # The location is mandatory for shops, groceries, wholesalers, restaurants and
    # hotels (buyers, the shop front and deliveries find them by it); optional for
    # the rest. (Best set on the premises with the device's location.)
    from authentication.utils.utils import LOCATION_REQUIRED_TYPES

    if details.get("latitude") in (None, "") and details.get("longitude") in (None, "") and entity_type not in LOCATION_REQUIRED_TYPES:
        details["latitude"] = details["longitude"] = None
    else:
        try:
            lat, lng = float(details.get("latitude")), float(details.get("longitude"))
        except (TypeError, ValueError):
            return ["Set the business location on the map"], None
        if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            return ["Set a valid business location on the map"], None
        details["latitude"], details["longitude"] = lat, lng
    details["owner"] = None  # always the caller
    details.setdefault("entity_ownership", "PRIVATE")
    details["entity_type"] = entity_type
    payload = {"entity_details": details}

    errors = utils.validate_create_local_entity_data(payload, user)
    if errors:
        return errors, None
    try:
        with transaction.atomic():
            entity = utils.create_local_entity(payload, user)
            utils.create_super_admin_role(entity)
            user.entity = entity
            user.save()
            from onboarding.services import open_setup

            open_setup(entity, user)
    except exceptions.ValidationError as e:
        detail = e.detail
        if isinstance(detail, dict):
            detail = detail.get("errors", detail)
        return [str(x) for x in (detail if isinstance(detail, list) else [detail])], None
    return [], entity
