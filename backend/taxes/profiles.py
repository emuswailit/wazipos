# taxes/profiles.py — a business's tax profile: legal form, registration, KRA PIN, VAT, eTIMS.
#
# Who does what:
#   the business's admins (owner, administrator, *SuperAdmin role)   fill it in any time, upload the
#       optional certificates, declare (or end) VAT registration
#   WaziPOS admins (is_staff / is_superuser)                         check the certificates, verify or
#       reject a VAT declaration, set up eTIMS
# VAT is charged on the business's sales only while its VAT status is VERIFIED (core/tax.py).
# Everything is optional at creation: a business with nothing filled in trades as not VAT-registered
# and is reminded monthly (taxes/compliance.py).

import datetime
import logging

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from taxes import rules
from taxes.models import EntityTaxProfile, EtimsMode, LegalForm, VatStatus

log = logging.getLogger(__name__)

MAX_FILE_BYTES = 5 * 1024 * 1024
FILE_TYPES = {"pdf", "jpg", "jpeg", "png", "webp", "heic"}


class TaxError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


# ---------------------------------------------------------------- who

def is_platform_admin(user):
    return bool(user and getattr(user, "is_authenticated", False) and (user.is_staff or user.is_superuser))


def can_manage(user, entity):
    from billing.services import is_entity_admin

    return is_platform_admin(user) or is_entity_admin(user, entity)


def can_view(user, entity):
    """The business's admins and WaziPOS admins see the full profile; its staff see the status only."""
    return can_manage(user, entity)


def profile_for(entity):
    """The business's tax profile, created empty the first time it is needed."""
    if entity is None:
        return None
    try:
        return entity.tax_profile
    except EntityTaxProfile.DoesNotExist:
        pass
    except Exception:  # noqa: BLE001 - a stand-in without the relation
        return None
    p, _ = EntityTaxProfile.objects.get_or_create(entity=entity)
    try:
        entity.tax_profile = p
    except Exception:  # noqa: BLE001
        pass
    return p


def entity_for(user, data):
    """The business named in data["entity"] (default: the user's current one) the user may manage."""
    from authentication.models import Entities

    eid = str(data.get("entity") or "") or (str(user.entity_id) if getattr(user, "entity_id", None) else "")
    entity = Entities.objects.filter(id=eid).first() if eid else None
    if entity is None:
        raise TaxError("Business not found")
    if not can_manage(user, entity):
        raise TaxError("Only the business's admins can see or change its tax details")
    return entity


# ---------------------------------------------------------------- out

def _file_url(f):
    if not f:
        return None
    try:
        return f.url  # a signed, expiring link (network/storage.py)
    except Exception:  # noqa: BLE001
        return None


def status_line(profile):
    """One sentence for receipts and screens."""
    if profile is None or profile.vat_status != VatStatus.VERIFIED:
        return "Not VAT-registered: no VAT is charged on its sales"
    since = f" from {profile.vat_registered_from:%d %b %Y}" if profile.vat_registered_from else ""
    return f"VAT-registered{since}: VAT is charged on its sales"


def profile_out(profile, viewer=None, with_files=True):
    entity = profile.entity
    out = {
        "entity": str(entity.id),
        "entity_title": entity.title,
        "entity_type": entity.entity_type,
        "legal_form": profile.legal_form,
        "legal_form_label": LegalForm(profile.legal_form).label if profile.legal_form else "",
        "registration_number": profile.registration_number,
        "kra_pin": profile.kra_pin,
        "has_kra_pin_certificate": bool(profile.kra_pin_certificate),
        "has_registration_certificate": bool(profile.registration_certificate),
        "documents_checked_at": profile.documents_checked_at.isoformat() if profile.documents_checked_at else None,
        "vat_status": profile.vat_status,
        "vat_status_label": VatStatus(profile.vat_status).label,
        "vat_registered_from": profile.vat_registered_from.isoformat() if profile.vat_registered_from else None,
        "vat_declared_at": profile.vat_declared_at.isoformat() if profile.vat_declared_at else None,
        "vat_checked_at": profile.vat_checked_at.isoformat() if profile.vat_checked_at else None,
        "vat_check_note": profile.vat_check_note,
        "charges_vat": _charges(entity),
        "status_line": status_line(profile),
        "etims_mode": profile.etims_mode,
        "etims_branch_id": profile.etims_branch_id,
        "etims_device_serial": profile.etims_device_serial,
        "etims_connected": profile.etims_mode != EtimsMode.NONE and bool(profile.etims_connected_at),
        "turnover_notice": profile.turnover_notice,
        "missing": rules.missing(profile),
        "registration_hint": rules.REGISTRATION_HINTS.get(profile.legal_form, ""),
        "pin_hint": rules.PIN_HINTS.get(profile.legal_form, "The business's own KRA PIN (starts with P)" if profile.legal_form else ""),
        "updated": profile.updated.isoformat() if profile.updated else None,
    }
    if with_files and viewer is not None and can_view(viewer, entity):
        out["kra_pin_certificate_url"] = _file_url(profile.kra_pin_certificate)
        out["registration_certificate_url"] = _file_url(profile.registration_certificate)
    return out


def _charges(entity):
    from core.tax import charges_vat

    return charges_vat(entity)


def options():
    """Choices for the app's pickers."""
    return {
        "legal_forms": [{"value": v, "label": l, "registration_hint": rules.REGISTRATION_HINTS.get(v, ""),
                         "pin_hint": rules.PIN_HINTS.get(v, "The business's own KRA PIN (starts with P)"),
                         "individual": v in rules.INDIVIDUAL_FORMS} for v, l in LegalForm.choices],
        "tax_codes": [{"value": c, "label": l} for c, l in (("B", "Standard rate VAT (16%)"), ("E", "Reduced rate VAT (8%)"),
                                                            ("C", "Zero-rated (0%)"), ("A", "Exempt from VAT"))],
    }


# ---------------------------------------------------------------- checks

def _date(value, field):
    if value in (None, ""):
        return None
    try:
        return datetime.date.fromisoformat(str(value)[:10])
    except ValueError:
        raise TaxError(f"{field}: use a date like 2024-07-01")


def _bool(value):
    return str(value).strip().lower() in ("true", "1", "yes", "on")


def _check_file(f, label):
    if f is None:
        return
    ext = (f.name.rsplit(".", 1)[-1] if "." in f.name else "").lower()
    if ext not in FILE_TYPES:
        raise TaxError(f"{label}: upload a PDF or a photo (JPG / PNG)")
    if f.size > MAX_FILE_BYTES:
        raise TaxError(f"{label}: the file is larger than 5 MB")


def details_errors(details):
    """Problems with the tax details sent when a business is created (all optional)."""
    tax = _tax_details(details)
    errors = []
    form = tax.get("legal_form", "")
    if form and form not in LegalForm.values:
        errors.append("Pick what kind of business this is from the list")
    errors += rules.registration_errors(form, tax.get("registration_number", ""))
    errors += rules.pin_errors(tax.get("kra_pin", ""), form)
    return errors


def _tax_details(details):
    """{legal_form, registration_number, kra_pin} from entity_details (nested "tax" or flat keys)."""
    src = details.get("tax") if isinstance(details.get("tax"), dict) else details
    return {
        "legal_form": str(src.get("legal_form") or "").strip().upper(),
        "registration_number": str(src.get("registration_number") or "").strip().upper()[:40],
        "kra_pin": rules.clean_pin(src.get("kra_pin")),
    }


def apply_creation_details(entity, details):
    """
    Called right after a business is created (authentication/utils/utils.py): its profile, with the
    legal form, registration number and KRA PIN if they were given. Never fails the creation.
    """
    try:
        tax = _tax_details(details or {})
        p = profile_for(entity)
        if details_errors(details or {}):
            return p
        fields = []
        for k in ("legal_form", "registration_number", "kra_pin"):
            if tax[k]:
                setattr(p, k, tax[k])
                fields.append(k)
        if fields:
            p.save(update_fields=fields + ["updated"])
        return p
    except Exception as e:  # noqa: BLE001
        log.warning("Tax details not saved for %s: %s", getattr(entity, "id", None), e)
        return None


# ---------------------------------------------------------------- the business changes it

@transaction.atomic
def update_profile(user, data, files=None):
    """
    UpdateTaxProfile {entity?, legal_form?, registration_number?, kra_pin?, vat_registered?,
    vat_registered_from?, remove_kra_pin_certificate?, remove_registration_certificate?}
    + files kra_pin_certificate, registration_certificate.
    """
    files = files or {}
    entity = entity_for(user, data)
    p = EntityTaxProfile.objects.select_for_update().get(pk=profile_for(entity).pk)
    before_pin = p.kra_pin

    form = str(data["legal_form"]).strip().upper() if "legal_form" in data else p.legal_form
    if form and form not in LegalForm.values:
        raise TaxError("Pick what kind of business this is from the list")
    number = str(data["registration_number"]).strip().upper()[:40] if "registration_number" in data else p.registration_number
    pin = rules.clean_pin(data["kra_pin"]) if "kra_pin" in data else p.kra_pin
    if form == LegalForm.INFORMAL:
        number = ""
    errors = rules.registration_errors(form, number) + rules.pin_errors(pin, form)
    pin_cert, reg_cert = files.get("kra_pin_certificate"), files.get("registration_certificate")
    _check_file(pin_cert, "KRA PIN certificate")
    _check_file(reg_cert, "Registration certificate")
    if errors:
        raise TaxError(errors[0], errors)

    p.legal_form, p.registration_number, p.kra_pin = form, number, pin
    docs_changed = pin != before_pin
    if pin_cert is not None:
        p.kra_pin_certificate = pin_cert
        docs_changed = True
    elif _bool(data.get("remove_kra_pin_certificate")) and p.kra_pin_certificate:
        p.kra_pin_certificate = None
        docs_changed = True
    if reg_cert is not None:
        p.registration_certificate = reg_cert
        docs_changed = True
    elif _bool(data.get("remove_registration_certificate")) and p.registration_certificate:
        p.registration_certificate = None
        docs_changed = True
    if docs_changed:
        p.documents_checked_at, p.documents_checked_by = None, None

    notify_admins = False
    if "vat_registered" in data:
        if _bool(data.get("vat_registered")):
            since = _date(data.get("vat_registered_from"), "VAT registration date")
            if since and since > timezone.localdate():
                raise TaxError("The VAT registration date can't be in the future")
            if not p.kra_pin:
                raise TaxError("Add the KRA PIN first: VAT registration is on the PIN")
            if not p.kra_pin_certificate:
                raise TaxError("Upload the KRA PIN certificate: WaziPOS checks the VAT obligation on it before VAT is charged")
            if p.vat_status in (VatStatus.NOT_REGISTERED, VatStatus.REJECTED) or since != p.vat_registered_from:
                p.vat_status, p.vat_declared_at = VatStatus.DECLARED, timezone.now()
                p.vat_checked_at, p.vat_checked_by, p.vat_check_note = None, None, ""
                notify_admins = True
            p.vat_registered_from = since
        elif p.vat_status != VatStatus.NOT_REGISTERED:
            # Deregistered (or a mistake): stop charging VAT at once; no check needed to stop.
            p.vat_status, p.vat_registered_from, p.vat_declared_at = VatStatus.NOT_REGISTERED, None, None
            p.vat_checked_at, p.vat_checked_by, p.vat_check_note = None, None, ""
    if docs_changed and p.vat_status == VatStatus.VERIFIED:
        # A new PIN or certificate is checked again; VAT pauses meanwhile so no VAT is charged on a PIN WaziPOS hasn't seen.
        p.vat_status, p.vat_declared_at = VatStatus.DECLARED, timezone.now()
        notify_admins = True
    p.save()
    _sync_network(entity, p)
    if notify_admins:
        _tell_admins_to_check(entity, p)
    return p


# ---------------------------------------------------------------- WaziPOS admins

def review_queue(data):
    """Profiles waiting for a check: VAT declared, or certificates not yet checked."""
    qs = EntityTaxProfile.objects.select_related("entity")
    which = str(data.get("filter") or "WAITING").upper()
    if which == "WAITING":
        qs = qs.filter(Q(vat_status=VatStatus.DECLARED) | (Q(documents_checked_at__isnull=True) & (
            ~Q(kra_pin_certificate="") & Q(kra_pin_certificate__isnull=False))))
    elif which in VatStatus.values:
        qs = qs.filter(vat_status=which)
    term = str(data.get("q") or "").strip()
    if term:
        qs = qs.filter(Q(entity__title__icontains=term) | Q(kra_pin__icontains=term.upper()))
    return qs.order_by("-vat_declared_at", "-updated")[:300]


@transaction.atomic
def review(admin, data):
    """
    ReviewTaxProfile {entity, decision: VERIFY_VAT | REJECT_VAT | DOCUMENTS_OK, note?, vat_registered_from?}.
    VERIFY_VAT starts VAT on the business's sales (from the registration date); REJECT_VAT keeps it off.
    """
    if not is_platform_admin(admin):
        raise TaxError("Only WaziPOS admins can check tax details")
    from authentication.models import Entities

    entity = Entities.objects.filter(id=str(data.get("entity") or "")).first()
    if entity is None:
        raise TaxError("Business not found")
    p = EntityTaxProfile.objects.select_for_update().get(pk=profile_for(entity).pk)
    decision = str(data.get("decision") or "").upper()
    note = str(data.get("note") or "").strip()[:300]
    now = timezone.now()
    if decision == "DOCUMENTS_OK":
        if not p.kra_pin_certificate and not p.registration_certificate:
            raise TaxError("There are no certificates to check")
        p.documents_checked_at, p.documents_checked_by = now, admin
    elif decision == "VERIFY_VAT":
        if not p.kra_pin or not p.kra_pin_certificate:
            raise TaxError("VAT can only be verified from a KRA PIN certificate on file")
        since = _date(data.get("vat_registered_from"), "VAT registration date") or p.vat_registered_from
        p.vat_status, p.vat_registered_from = VatStatus.VERIFIED, since
        p.vat_checked_at, p.vat_checked_by, p.vat_check_note = now, admin, note
        p.documents_checked_at, p.documents_checked_by = now, admin
    elif decision == "REJECT_VAT":
        if not note:
            raise TaxError("Say why, so the business can fix it")
        p.vat_status = VatStatus.REJECTED
        p.vat_checked_at, p.vat_checked_by, p.vat_check_note = now, admin, note
    else:
        raise TaxError("Pick VERIFY_VAT, REJECT_VAT or DOCUMENTS_OK")
    p.save()
    _sync_network(entity, p)
    _tell_business(entity, p, decision, note)
    return p


@transaction.atomic
def set_etims(admin, data):
    """SetEtims {entity, mode: NONE|OSCU|VSCU, branch_id?, device_serial?, connected?} (WaziPOS admins)."""
    if not is_platform_admin(admin):
        raise TaxError("Only WaziPOS admins can set up eTIMS")
    from authentication.models import Entities

    entity = Entities.objects.filter(id=str(data.get("entity") or "")).first()
    if entity is None:
        raise TaxError("Business not found")
    p = EntityTaxProfile.objects.select_for_update().get(pk=profile_for(entity).pk)
    mode = str(data.get("mode") or p.etims_mode).upper()
    if mode not in EtimsMode.values:
        raise TaxError("eTIMS mode is NONE, OSCU or VSCU")
    branch = str(data.get("branch_id") if data.get("branch_id") not in (None, "") else p.etims_branch_id).strip()
    if not branch.isdigit() or len(branch) > 3:
        raise TaxError("The KRA branch id is up to 3 digits (00 for head office)")
    if mode != EtimsMode.NONE and not p.kra_pin:
        raise TaxError("The business needs a KRA PIN before eTIMS")
    p.etims_mode, p.etims_branch_id = mode, branch.zfill(2)
    if "device_serial" in data:
        p.etims_device_serial = str(data.get("device_serial") or "").strip()[:60]
    if mode == EtimsMode.NONE:
        p.etims_connected_at = None
    elif _bool(data.get("connected")):
        p.etims_connected_at = p.etims_connected_at or timezone.now()
    p.save()
    return p


# ---------------------------------------------------------------- side effects

def _sync_network(entity, p):
    """Super agents: the network's own VAT flag and PIN follow the checked tax profile (network/earnings.py)."""
    try:
        from network.models import SuperAgentProfile

        sa = SuperAgentProfile.objects.filter(entity=entity).first()
        if sa is None:
            return
        fields = []
        verified = p.vat_status == VatStatus.VERIFIED
        if sa.vat_registered != verified:
            sa.vat_registered = verified
            fields.append("vat_registered")
        if p.kra_pin and sa.kra_pin != p.kra_pin:
            sa.kra_pin = p.kra_pin
            fields.append("kra_pin")
        if fields:
            sa.save(update_fields=fields + ["updated"])
    except Exception as e:  # noqa: BLE001
        log.warning("Super agent tax sync failed for %s: %s", entity.id, e)


def _platform_admins():
    from authentication.models import Users

    return list(Users.objects.filter(Q(is_staff=True) | Q(is_superuser=True), is_active=True)[:30])


def _tell_admins_to_check(entity, p):
    from core.notify import notify_users
    from core.tax import active

    if not active():
        return  # silent on taxes until eTIMS (core/tax.py)

    since = f" from {p.vat_registered_from:%d %b %Y}" if p.vat_registered_from else ""
    notify_users(_platform_admins(), "VAT registration to check", [
        f"{entity.title} says it is VAT-registered{since} (KRA PIN {p.kra_pin}).",
        "Check the VAT obligation on its KRA PIN certificate in Admin → Tax checks. No VAT is charged on its sales until you verify it.",
    ], email=True, push=True, data={"type": "tax_review", "entity": str(entity.id)})


def _tell_business(entity, p, decision, note):
    from core.notify import notify_entity
    from core.tax import active

    if not active():
        return  # silent on taxes until eTIMS (core/tax.py)

    if decision == "VERIFY_VAT":
        since = f" from {p.vat_registered_from:%d %b %Y}" if p.vat_registered_from else ""
        lines = [f"WaziPOS checked your VAT registration{since}.",
                 "VAT is now charged on your VAT-able sales and shown on every receipt and invoice with your KRA PIN.",
                 "File your VAT return with KRA by the 20th of every month (Tax → Reports has the monthly summary)."]
        notify_entity(entity, "VAT registration verified", lines, email=True, sms=False, push=True)
    elif decision == "REJECT_VAT":
        notify_entity(entity, "VAT registration not accepted", [
            f"WaziPOS could not confirm your VAT registration: {note}",
            "No VAT is charged on your sales. Fix it in Business → Tax details and declare it again.",
        ], email=True, sms=True, push=True)
