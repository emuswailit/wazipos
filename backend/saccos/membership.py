# saccos/membership.py
#
# Joining a SACCO with its membership form (models: SaccoMembershipApplications,
# SaccoApplicationDocuments, SaccoApplicationApprovals in saccos/models.py).
#
#   1. A signed-in person fills in the form in sections (SaveApplicationSection) and
#      uploads documents (POST saccos/membership/documents, multipart).
#   2. They sign the declaration and the oath (the "declaration" section).
#   3. They pay the SACCO's one-time registration fee by M-Pesa / Airtel Money
#      (PayRegistrationFee). Like every pay-in, it goes through collection_target: into the
#      collection account and settled to the SACCO's payout account.
#   4. Paid + complete -> SUBMITTED. Officials review; once profile.approvals_required
#      officials approve, the person becomes a member with a membership number and the fee
#      is recorded as their REGISTRATION payment. One rejection rejects the application.
#
# The form holds personal data, so it is stored encrypted as one JSON document.

import json
import re
from datetime import date, timedelta

from django.db import transaction
from django.utils import timezone

from saccos import bills
from saccos.community import (
    SaccoError,
    _admin_ctx,
    _bool,
    _make_member,
    _name,
    new_order_id,
    require_identity,
    _sacco,
    ensure_profile,
    is_sacco_admin,
    membership,
    unconfirmed,
    LATE_FOR,
)
from saccos.models import (
    ContributionKind,
    Members,
    SaccoApplicationApprovals,
    SaccoApplicationDocuments,
    SaccoContributions,
    SaccoJoinRequests,
    SaccoMembershipApplications,
    SaccoOfficers,
)

App = SaccoMembershipApplications
SECTIONS = ("personal", "location", "employment", "next_of_kin", "beneficiaries", "declaration")
MAX_DOC_BYTES = 10 * 1024 * 1024
DOC_TYPES = ("image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf")
FEE_TIMEOUT = timedelta(minutes=30)
FEE_KIND = "SACCO_FEE"  # PayInRoutes.order_kind of a joining fee; order_id is the application
GENDERS = ("MALE", "FEMALE")
MARITAL = ("SINGLE", "MARRIED", "DIVORCED", "WIDOWED", "SEPARATED")


# ---------------------------------------------------------------- form cleaning

def _s(value, limit=120):
    return str(value or "").strip()[:limit]


def _day(value, label, errors, required=False):
    raw = _s(value, 10)
    if not raw:
        if required:
            errors.append(f"Enter the {label}")
        return ""
    try:
        d = date.fromisoformat(raw)
    except ValueError:
        errors.append(f"Write the {label} as YYYY-MM-DD")
        return ""
    if d > timezone.localdate():
        errors.append(f"The {label} can't be in the future")
    return d.isoformat()


def _person(raw, errors, label, *, need_id=False, need_phone=False):
    raw = raw if isinstance(raw, dict) else {}
    out = {
        "name": _s(raw.get("name")),
        "relationship": _s(raw.get("relationship"), 40),
        "date_of_birth": _day(raw.get("date_of_birth"), f"{label}'s date of birth", errors),
        "id_number": _s(raw.get("id_number"), 40),
        "mobile": _s(raw.get("mobile"), 20),
    }
    if not out["name"]:
        errors.append(f"Enter the {label}'s full names")
    if need_id and not out["id_number"]:
        errors.append(f"Enter the {label}'s ID or passport number")
    if need_phone and not out["mobile"]:
        errors.append(f"Enter the {label}'s mobile number")
    return out


def clean_section(section, data):
    """(errors, cleaned) for one section of the form."""
    data = data if isinstance(data, dict) else {}
    errors = []
    if section == "personal":
        out = {
            "date_of_birth": _day(data.get("date_of_birth"), "date of birth", errors, required=True),
            "gender": _s(data.get("gender"), 10).upper(),
            "marital_status": _s(data.get("marital_status"), 12).upper(),
            "nationality": _s(data.get("nationality"), 60) or "Kenyan",
            "id_type": _s(data.get("id_type"), 12).upper() or "NATIONAL_ID",
            "id_number": _s(data.get("id_number"), 40),
            "mobile": _s(data.get("mobile"), 20),
            "occupation": _s(data.get("occupation")),
            "email": _s(data.get("email")),
            "postal_address": _s(data.get("postal_address")),
            "town": _s(data.get("town")),
        }
        if out["gender"] not in GENDERS:
            errors.append("Pick male or female")
        if out["marital_status"] and out["marital_status"] not in MARITAL:
            errors.append("Pick a marital status")
        if out["id_type"] not in ("NATIONAL_ID", "PASSPORT"):
            errors.append("Pick National ID or passport")
        if not out["id_number"]:
            errors.append("Enter your ID or passport number")
        if not out["mobile"]:
            errors.append("Enter your mobile number")
        if out["date_of_birth"] and date.fromisoformat(out["date_of_birth"]) > timezone.localdate() - timedelta(days=18 * 365):
            errors.append("Members must be at least 18 years old")
    elif section == "location":  # all optional (NIF SACCO, 2026-12-21)
        keys = ("home_county", "sub_county", "ward", "location", "sub_location", "village", "county_of_residence", "estate", "physical_address")
        out = {k: _s(data.get(k)) for k in keys}
    elif section == "employment":
        out = {"employer": _s(data.get("employer"), 160), "employer_address": _s(data.get("employer_address"), 200)}
    elif section == "next_of_kin":
        rows = data.get("people") if isinstance(data.get("people"), list) else []
        rows = [r for r in rows if isinstance(r, dict) and any(_s(v) for v in r.values())][:2]
        out = {"people": [_person(r, errors, "next of kin", need_phone=True) for r in rows]}
        for r in out["people"]:
            if not r["relationship"]:
                errors.append(f"Say how {r['name'] or 'the next of kin'} is related to you")
        if not out["people"]:
            errors.append("Add at least one next of kin")
    elif section == "beneficiaries":
        spouse = data.get("spouse") if isinstance(data.get("spouse"), dict) and _s((data.get("spouse") or {}).get("name")) else None
        kids = [c for c in (data.get("children") or []) if isinstance(c, dict) and _s(c.get("name"))][:20]
        parents = [p for p in (data.get("parents") or []) if isinstance(p, dict) and _s(p.get("name"))][:4]
        out = {
            "spouse": _person(spouse, errors, "spouse") if spouse else None,
            "children": [_person(c, errors, "child") for c in kids],
            "parents": [_person(p, errors, "parent / guardian") for p in parents],
        }
    elif section == "declaration":
        out = {
            "full_name": _s(data.get("full_name"), 160),
            "accepts_rules": _bool(data.get("accepts_rules")),
            "takes_oath": _bool(data.get("takes_oath")),
            "signed_on": timezone.localdate().isoformat(),
        }
        if not out["full_name"]:
            errors.append("Type your full names to sign")
        if not out["accepts_rules"]:
            errors.append("Agree to be bound by the SACCO's rules and by-laws")
        if not out["takes_oath"]:
            errors.append("Take the oath of membership")
    else:
        raise SaccoError("Unknown part of the form")
    return errors, out


def _form(app):
    try:
        value = json.loads(app.form or "{}")
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def missing(app):
    """What still stops the application from being submitted (form + documents)."""
    form = _form(app)
    out = []
    for section in ("personal", "next_of_kin", "declaration"):
        errors, _ = clean_section(section, form.get(section) or {})
        if errors:
            out.append({"personal": "Personal details", "next_of_kin": "Next of kin", "declaration": "Declaration and oath"}[section])
    # The national ID: photos of both sides, attached at sign-up or in the identity step
    # (require_identity), stand in for a copy uploaded with the form; an official checks them
    # (check_applicant_id). The member's own passport photo is optional (user, 2026-12-22).
    from authentication.utils.iprs import id_photo

    kinds = set(app.documents.values_list("kind", flat=True))
    id_on_file = id_photo(app.user, "FRONT") and id_photo(app.user, "BACK")
    if not id_on_file and SaccoApplicationDocuments.Kind.NATIONAL_ID not in kinds:
        out.append("A copy of your ID or passport")
    return out


# ---------------------------------------------------------------- JSON

def _doc_json(d):
    return {"id": str(d.id), "kind": d.kind, "kind_label": d.get_kind_display(), "label": d.label,
            "content_type": d.content_type, "created": d.created.isoformat()}


def _approval_json(a):
    return {"id": str(a.id), "official": _name(a.official), "role": a.role, "decision": a.decision, "note": a.note, "created": a.created.isoformat()}


def _id_json(app):
    """The applicant's national ID and whether an official has checked it."""
    from authentication.utils.iprs import checked_with_iprs, id_photo

    user = app.user
    return {
        "number": user.identifier_number if user.identifier_type == "NationalId" else None,
        "photos": {"front": bool(id_photo(user, "FRONT")), "back": bool(id_photo(user, "BACK"))},
        "iprs_verified": checked_with_iprs(user),
        "checked": bool(app.id_checked_at),
        "checked_at": app.id_checked_at.isoformat() if app.id_checked_at else None,
        "checked_by": _name(app.id_checked_by) if app.id_checked_by_id else None,
        "note": app.id_check_note,
    }


def app_json(app, *, full=True):
    profile = ensure_profile(app.sacco)
    out = {
        "id": str(app.id), "sacco": str(app.sacco_id), "sacco_title": app.sacco.title,
        "applicant": _name(app.user), "phone": app.user.phone, "status": app.status,
        "fee_amount": str(app.fee_amount or profile.registration_fee), "fee_status": app.fee_status,
        "fee_charge": str(app.fee_charge), "fee_reference": app.fee_reference, "fee_paid_at": app.fee_paid_at.isoformat() if app.fee_paid_at else None,
        "submitted_at": app.submitted_at.isoformat() if app.submitted_at else None,
        "decided_at": app.decided_at.isoformat() if app.decided_at else None,
        "decision_note": app.decision_note, "membership_number": app.membership_number,
        "approvals_required": profile.approvals_required,
        "id_verified": bool(app.id_checked_at),
        "national_id": _id_json(app),
        "approvals": [_approval_json(a) for a in app.approvals.select_related("official")],
        "created": app.created.isoformat(),
    }
    if full:
        out["form"] = _form(app)
        out["documents"] = [_doc_json(d) for d in app.documents.all()]
        out["missing"] = missing(app) if app.status == App.Status.DRAFT else []
    return out


# ---------------------------------------------------------------- applicant

def _draft(user, sacco, create=True):
    app = App.objects.filter(sacco=sacco, user=user).exclude(status=App.Status.REJECTED).order_by("-created").first()
    if app or not create:
        return app
    if membership(user, sacco):
        raise SaccoError("You are already a member")
    return App.objects.create(sacco=sacco, user=user, fee_amount=ensure_profile(sacco).registration_fee)


def my_application(user, data):
    sacco = _sacco(data.get("sacco"))
    app = _draft(user, sacco, create=False)
    if app:
        _sync_fee(app)
    member = membership(user, sacco)
    return {
        "sacco": {"id": str(sacco.id), "title": sacco.title, **{k: v for k, v in _profile_bits(sacco).items()}},
        "is_member": bool(member),
        "membership_number": getattr(member, "membershipNumber", None) if member else None,
        "application": app_json(app) if app else None,
        "identity": identity_json(user),
    }


def identity_json(user):
    """The joining identity steps for the app: phone, its code, the national ID and its photos."""
    from authentication.utils.iprs import id_photo

    from saccos.community import identity_missing

    return {
        "missing": identity_missing(user),
        "phone": user.phone,
        "phone_verified": bool(getattr(user, "phone_verified_at", None)),
        "id_number": user.identifier_number if user.identifier_type == "NationalId" else None,
        "id_photos": {"front": bool(id_photo(user, "FRONT")), "back": bool(id_photo(user, "BACK"))},
        "names": _name(user),
    }


def save_my_id(user, data, files):
    """POST saccos/membership/identity (multipart) {id_number, id_front?, id_back?}: the national
    ID number and photos of both sides, for an official to check (no IPRS for now). A new number
    needs both photos again."""
    from authentication.models import UserDocuments, Users
    from authentication.utils.iprs import IdentityError, _check_photo, id_photo

    number = _s(data.get("id_number"), 20).replace(" ", "")
    if not (number.isdigit() and 6 <= len(number) <= 10):
        raise SaccoError("Enter your national ID number (digits only)")
    if Users.objects.filter(identifier_number__iexact=number).exclude(pk=user.pk).exists():
        raise SaccoError("This ID number is already registered to another account")
    try:
        front = _check_photo((files or {}).get("id_front"), "photo of the front of your ID")
        back = _check_photo((files or {}).get("id_back"), "photo of the back of your ID")
    except IdentityError as e:
        raise SaccoError(e.message)
    same = user.identifier_type == "NationalId" and (user.identifier_number or "") == number
    if not front and not (same and id_photo(user, "FRONT")):
        raise SaccoError("Add a photo of the front of your ID")
    if not back and not (same and id_photo(user, "BACK")):
        raise SaccoError("Add a photo of the back of your ID")
    with transaction.atomic():
        if not same:
            user.identifier_type, user.identifier_number = "NationalId", number
            user.save(update_fields=["identifier_type", "identifier_number"])
            # A changed ID needs an official's check again.
            App.objects.filter(user=user, status__in=[App.Status.DRAFT, App.Status.SUBMITTED]).update(
                id_checked_by=None, id_checked_at=None, id_check_note=None)
        for side, f in (("FRONT", front), ("BACK", back)):
            if f:
                doc = UserDocuments.objects.create(owner=user, document=f, document_type="NationalId", document_number=number, side=side)
                try:
                    user.documents.add(doc)
                except Exception:  # noqa: BLE001 - older schemas without the m2m
                    pass
                App.objects.filter(user=user, status__in=[App.Status.DRAFT, App.Status.SUBMITTED]).update(
                    id_checked_by=None, id_checked_at=None, id_check_note=None)
    return identity_json(user)


def id_photo_for(user, application_id, side):
    """A photo of the applicant's ID (side FRONT / BACK) for the SACCO's officials, else None."""
    from authentication.utils.iprs import id_photo

    app = App.objects.select_related("sacco", "user").filter(id=str(application_id)).first()
    if not app or str(side).upper() not in ("FRONT", "BACK"):
        return None
    if not (app.user_id == user.pk or is_sacco_admin(user, app.sacco)):
        return None
    return id_photo(app.user, str(side).upper())


@transaction.atomic
def check_applicant_id(user, data):
    """CheckApplicantId {sacco, application, note?}: an official has looked at the photos of both
    sides of the applicant's national ID and the names and number match the form."""
    from authentication.utils.iprs import id_photo

    sacco = _admin_ctx(user, data)
    app = App.objects.select_for_update().filter(sacco=sacco, id=str(data.get("application") or "")).first()
    if not app:
        raise SaccoError("Application not found")
    if app.status not in (App.Status.DRAFT, App.Status.SUBMITTED):
        raise SaccoError("This application is already decided")
    if not (id_photo(app.user, "FRONT") and id_photo(app.user, "BACK")):
        raise SaccoError("The applicant hasn't attached photos of both sides of their ID yet")
    if app.user_id == user.pk:
        raise SaccoError("Another official must check your own ID")
    app.id_checked_by, app.id_checked_at, app.id_check_note = user, timezone.now(), _s(data.get("note"), 300) or None
    app.save(update_fields=["id_checked_by", "id_checked_at", "id_check_note", "updated"])
    return app_json(app)


def _profile_bits(sacco):
    p = ensure_profile(sacco)
    return {"sacco_type": p.sacco_type, "registration_fee": str(p.registration_fee), "accepts_join_requests": p.accepts_join_requests}


def save_section(user, data):
    sacco = _sacco(data.get("sacco"))
    require_identity(user)  # national ID (IPRS + both photos) and confirmed phone, before the form
    app = _draft(user, sacco)
    if app.status != App.Status.DRAFT:
        raise SaccoError("Your application was already sent. Ask the SACCO to change it.")
    section = str(data.get("section") or "")
    if section not in SECTIONS:
        raise SaccoError("Unknown part of the form")
    errors, cleaned = clean_section(section, data.get("data"))
    if errors:
        raise SaccoError("Check the details", errors)
    form = _form(app)
    form[section] = cleaned
    app.form = json.dumps(form)
    app.save(update_fields=["form", "updated"])
    return app_json(app)


def add_document(user, sacco_id, kind, label, upload):
    """POST saccos/membership/documents (multipart): {sacco, kind, label?, file}."""
    sacco = _sacco(sacco_id)
    app = _draft(user, sacco)
    if app.status != App.Status.DRAFT:
        raise SaccoError("Your application was already sent")
    kind = str(kind or "").upper()
    if kind not in SaccoApplicationDocuments.Kind.values:
        raise SaccoError("Pick what the document is")
    if not upload:
        raise SaccoError("Attach the file")
    if upload.size > MAX_DOC_BYTES:
        raise SaccoError("The file is too big: the limit is 10 MB")
    content_type = str(getattr(upload, "content_type", "") or "").lower()
    if content_type not in DOC_TYPES:
        raise SaccoError("Use a photo (JPG, PNG) or a PDF")
    if app.documents.count() >= 40:
        raise SaccoError("Too many documents")
    if kind in (SaccoApplicationDocuments.Kind.NATIONAL_ID, SaccoApplicationDocuments.Kind.PASSPORT_PHOTO):
        app.documents.filter(kind=kind).delete()  # one of each: a new upload replaces the old
    d = SaccoApplicationDocuments.objects.create(application=app, kind=kind, label=_s(label) or None, file=upload, content_type=content_type)
    return _doc_json(d)


def delete_document(user, data):
    sacco = _sacco(data.get("sacco"))
    app = _draft(user, sacco, create=False)
    if not app or app.status != App.Status.DRAFT:
        raise SaccoError("Nothing to change")
    d = app.documents.filter(id=str(data.get("document") or "")).first()
    if not d:
        raise SaccoError("Document not found")
    d.file.delete(save=False)
    d.delete()
    return app_json(app)


def document_for(user, document_id):
    """The document if `user` may see it (its applicant or the SACCO's officials), else None."""
    d = SaccoApplicationDocuments.objects.select_related("application__sacco").filter(id=str(document_id)).first()
    if d and (d.application.user_id == user.pk or is_sacco_admin(user, d.application.sacco)):
        return d
    return None


def pay_fee(user, data):
    """PayRegistrationFee {sacco, phone?}: an M-Pesa / Airtel Money prompt for the fee."""
    from payments.utils.system_till import push_to_account

    sacco = _sacco(data.get("sacco"))
    require_identity(user)  # never take the fee from someone who can't be admitted
    # The fee comes right after the identity checks (IPRS and the phone code), before the rest
    # of the form (user, 2026-12-22): it opens the application. Once the form is complete too,
    # the application goes to the officials (_submit on payment, or SubmitApplication).
    app = _draft(user, sacco)
    if app.status != App.Status.DRAFT:
        raise SaccoError("Your application was already sent")
    _sync_fee(app)  # an earlier prompt may have been paid since: never ask twice
    if app.fee_status == App.FeeStatus.PAID:
        raise SaccoError("The registration fee is already paid")
    # Saved BEFORE JamboPay is asked, and outside the network call: if its answer is lost, the
    # applicant may still get the prompt and pay, and the money must find this application.
    with transaction.atomic():
        app, account_to, total, msisdn = _start_fee(user, sacco, app, data)
    if account_to is None:  # no fee to pay
        return app_json(app)
    reference = app.fee_reference
    errors, result, _ = push_to_account(account_to, reference, int(total), msisdn, "SACCO REGISTRATION")
    mine = App.objects.filter(pk=app.pk, fee_reference=reference, fee_status=App.FeeStatus.PENDING)
    if errors and not unconfirmed(errors):
        mine.update(fee_status=App.FeeStatus.FAILED, updated=timezone.now())
        raise SaccoError("The payment prompt was not sent", errors)
    # No clear answer (time-out): it stays PENDING and is followed like any other.
    if (result or {}).get("ref"):
        mine.update(fee_psp_reference=str(result["ref"])[:120])
    app.refresh_from_db()
    return app_json(app)


def _start_fee(user, sacco, app, data):
    """(application, account to pay into, total, phone) with the attempt recorded; account None: nothing to pay."""
    from payments.models import PayInRoutes
    from payments.utils import user_wallets as uw
    from payments.utils.entity_wallets import EntityWalletError, collection_target

    app = App.objects.select_for_update().get(pk=app.pk)
    if app.fee_status == App.FeeStatus.PAID:
        raise SaccoError("The registration fee is already paid")
    if app.fee_status == App.FeeStatus.PENDING and app.fee_requested_at and timezone.now() - app.fee_requested_at < timedelta(minutes=2):
        raise SaccoError("A payment prompt was just sent. Check your phone, or try again in two minutes.")
    amount = ensure_profile(sacco).registration_fee
    if amount <= 0:  # no fee: straight to the officials
        app.fee_amount, app.fee_status, app.fee_paid_at = 0, App.FeeStatus.PAID, timezone.now()
        app.save()
        _submit(app)
        return app, None, None, None
    telco, msisdn = uw._msisdn(str(data.get("phone") or _form(app).get("personal", {}).get("mobile") or user.phone or ""))
    if not telco:
        raise SaccoError("Pay from a Safaricom or Airtel number")
    charge, total = bills.with_fee(sacco, amount)  # the applicant's fee, on top of what the SACCO gets
    reference = new_order_id("NIFR")
    try:
        account_to = collection_target(sacco, reference, amount=total, payer=msisdn, channel="STK")
    except EntityWalletError as e:
        raise SaccoError("The SACCO can't take payments yet. Please try again later.", [str(e)])
    # The application remembers only its latest attempt; every attempt is kept in PayInRoutes.
    if not PayInRoutes.objects.filter(reference=reference).update(order_kind=FEE_KIND, order_id=str(app.pk)):
        raise SaccoError("The payment could not be started. Please try again.")
    app.fee_amount, app.fee_status, app.fee_reference = amount, App.FeeStatus.PENDING, reference
    app.fee_charge = charge
    app.fee_psp_reference = None
    app.fee_phone, app.fee_requested_at = msisdn, timezone.now()
    app.save()
    return app, account_to, total, msisdn


def refresh_fee(user, data):
    sacco = _sacco(data.get("sacco"))
    app = _draft(user, sacco, create=False)
    if not app:
        raise SaccoError("No application")
    _sync_fee(app)
    return app_json(app)


def _fee_attempts(app):
    """References of this application's prompts that may still be paid, the latest first."""
    from payments.models import PayInRoutes

    refused = set(PayInRoutes.objects.filter(reference=app.fee_reference, status="FAILED").values_list("reference", flat=True))
    refs = [app.fee_reference] if app.fee_reference and app.fee_reference not in refused else []
    routes = PayInRoutes.objects.filter(order_kind=FEE_KIND, order_id=str(app.pk), created__gte=timezone.now() - LATE_FOR)
    refs += [r for r in routes.exclude(status="FAILED").order_by("-created").values_list("reference", flat=True)[:5] if r not in refs]
    return refs


def _sync_fee(app, late=True):
    """Follow the joining fee to paid / failed. A prompt that timed out, or was followed by another
    one, still counts when JamboPay says it was paid. late=False: only an application still waiting."""
    if app.fee_status == App.FeeStatus.PAID or app.status != App.Status.DRAFT:
        return
    if app.fee_status != App.FeeStatus.PENDING and not (late and app.fee_status == App.FeeStatus.FAILED):
        return
    from payments.utils import user_wallets as uw
    from payments.utils.system_till import fetch_transaction

    latest = ""
    for reference in (_fee_attempts(app) if late else [app.fee_reference]):
        raw = str((fetch_transaction(reference) or {}).get("status") or "").upper()
        if raw in uw.DONE:
            _fee_paid(app, reference)
            return
        if reference == app.fee_reference:
            latest = raw
    if app.fee_status == App.FeeStatus.PENDING and (
        latest in uw.FAILED or (app.fee_requested_at and timezone.now() - app.fee_requested_at > FEE_TIMEOUT)):
        App.objects.filter(pk=app.pk, fee_status=App.FeeStatus.PENDING, fee_reference=app.fee_reference).update(
            fee_status=App.FeeStatus.FAILED, updated=timezone.now())
        app.refresh_from_db()


def _fee_paid(app, reference):
    from payments.models import PayInRoutes

    with transaction.atomic():
        fresh = App.objects.select_for_update().get(pk=app.pk)
        if fresh.fee_status != App.FeeStatus.PAID:
            if fresh.fee_reference != reference:  # an earlier prompt was the one paid: record what it asked for
                paid = PayInRoutes.objects.filter(reference=reference).values_list("amount", flat=True).first()
                if paid is not None and paid != fresh.fee_amount + fresh.fee_charge:
                    fresh.fee_amount = min(fresh.fee_amount, paid)
                    fresh.fee_charge = paid - fresh.fee_amount
                fresh.fee_reference, fresh.fee_psp_reference = reference, None
            fresh.fee_status, fresh.fee_paid_at = App.FeeStatus.PAID, timezone.now()
            fresh.save()
            _submit(fresh)
    app.refresh_from_db()


def fee_reported(reference):
    """JamboPay's callback named this orderId: settle the joining fee it belongs to, if it is one."""
    from payments.models import PayInRoutes

    pk = PayInRoutes.objects.filter(reference=reference, order_kind=FEE_KIND).values_list("order_id", flat=True).first()
    app = (App.objects.filter(pk=pk) if pk else App.objects.filter(fee_reference=reference)).first()
    if app:
        _sync_fee(app)


def reconcile_fees(within=None):
    """Celery (saccos.community.reconcile_pending): joining fees still waiting and, `within` that long
    of the last prompt, those that timed out. An applicant need not come back for a paid fee to count."""
    drafts = App.objects.filter(status=App.Status.DRAFT).select_related("sacco", "user")
    rows = list(drafts.filter(fee_status=App.FeeStatus.PENDING)[:100])
    if within:
        rows += drafts.filter(fee_status=App.FeeStatus.FAILED, fee_requested_at__gte=timezone.now() - within).order_by("?")[:60]
    for app in rows:
        _sync_fee(app, late=bool(within))


def submit(user, data):
    """SubmitApplication {sacco}: for an application whose fee is paid (it is sent on payment too)."""
    sacco = _sacco(data.get("sacco"))
    app = _draft(user, sacco, create=False)
    if not app or app.status != App.Status.DRAFT:
        raise SaccoError("Nothing to send")
    if app.fee_status != App.FeeStatus.PAID:
        raise SaccoError("Pay the registration fee first")
    gaps = missing(app)
    if gaps:
        raise SaccoError("Finish the form first", [f"Still needed: {', '.join(gaps)}"])
    _submit(app)
    return app_json(app)


def _submit(app):
    if app.status != App.Status.DRAFT or missing(app):
        return
    app.status, app.submitted_at = App.Status.SUBMITTED, timezone.now()
    app.save(update_fields=["status", "submitted_at", "updated"])
    try:
        from core.notify import later, money, notify_users, parties, party

        sacco = app.sacco
        officials = [sacco.owner] if sacco.owner_id else []
        officials += [o.user for o in SaccoOfficers.objects.current().filter(sacco=sacco).select_related("user")]
        from saccos.whitelabel import brand_of

        name, brand = _name(app.user), brand_of(sacco)
        fee = app.fee_amount or 0
        paid = [f"{name} applied to join {sacco.title} and paid the registration fee of {money(fee)}.", *parties(party(name), sacco)] if fee > 0 else [f"{name} applied to join {sacco.title}."]
        later(lambda: notify_users(officials, f"{sacco.title}: new membership application", [*paid, "Review it in the SACCO console."], brand=brand))
    except Exception:  # noqa: BLE001 - never block on a notification
        pass


# ---------------------------------------------------------------- officials

def applications(user, data):
    sacco = _admin_ctx(user, data)
    qs = App.objects.filter(sacco=sacco).select_related("sacco", "user")
    status = str(data.get("status") or "SUBMITTED").upper()
    if status != "ALL":
        qs = qs.filter(status=status)
    rows = list(qs[:300])
    for a in rows:
        _sync_fee(a, late=False)
    return [app_json(a, full=False) for a in rows]


def application_detail(user, data):
    sacco = _admin_ctx(user, data)
    app = App.objects.filter(sacco=sacco, id=str(data.get("application") or "")).select_related("sacco", "user").first()
    if not app:
        raise SaccoError("Application not found")
    _sync_fee(app)
    return app_json(app)


def _role(user, sacco):
    """The deciding official's role, kept on their decision (saccos/roles.py)."""
    from saccos.roles import role_of

    return role_of(user, sacco) or "SUPER_ADMIN"


def _next_number(sacco, profile, year=None):
    """The next membership number, as on the SACCO's register: prefix, a 3-digit count that
    starts again each year, and the year (NIF0012025, NIF0022025 ... NIF0012026)."""
    prefix = profile.membership_number_prefix or "".join(w[0] for w in sacco.title.split()[:3]).upper() or "M"
    year = year or timezone.localdate().year
    taken = set(Members.objects.filter(entity=sacco).exclude(membershipNumber=None).values_list("membershipNumber", flat=True))
    taken |= set(App.objects.filter(sacco=sacco).exclude(membership_number=None).values_list("membership_number", flat=True))
    pattern = re.compile(rf"^{re.escape(prefix)}(\d{{3,}}){year}$", re.IGNORECASE)
    n = max((int(m.group(1)) for m in map(pattern.match, taken) if m), default=0) + 1
    while f"{prefix}{n:03d}{year}" in taken:
        n += 1
    return f"{prefix}{n:03d}{year}"


@transaction.atomic
def decide(user, data):
    """DecideApplication {sacco, application, decision: APPROVE | REJECT, note?}."""
    sacco = _admin_ctx(user, data)
    app = App.objects.select_for_update().filter(sacco=sacco, id=str(data.get("application") or "")).first()
    if not app:
        raise SaccoError("Application not found")
    if app.status != App.Status.SUBMITTED:
        raise SaccoError("Only a submitted application can be decided")
    decision = str(data.get("decision") or "").upper()
    if decision not in SaccoApplicationApprovals.Decision.values:
        raise SaccoError("Approve or reject")
    note = _s(data.get("note"), 300) or None
    if decision == "REJECT" and not note:
        raise SaccoError("Say why the application is rejected")
    if decision == "APPROVE" and not app.id_checked_at:
        raise SaccoError("Check the applicant's ID first", ["Look at the photos of both sides of their national ID, then mark it as checked."])
    SaccoApplicationApprovals.objects.update_or_create(
        application=app, official=user, defaults={"decision": decision, "note": note, "role": _role(user, sacco)},
    )
    profile = ensure_profile(sacco)
    if decision == "REJECT":
        app.status, app.decided_at, app.decision_note = App.Status.REJECTED, timezone.now(), note
        app.save()
        _tell_applicant(app, f"Your application to join {sacco.title} was not approved.", [f"Reason: {note}"])
        return app_json(app)
    approvals = app.approvals.filter(decision="APPROVE").count()
    if approvals >= profile.approvals_required:
        member = _make_member(sacco, app.user, by=user)
        form = _form(app)
        number = member.membershipNumber or _next_number(sacco, profile)
        member.membershipNumber = number
        personal, where = form.get("personal") or {}, form.get("location") or {}
        member.occupation = personal.get("occupation") or member.occupation
        # The register's details, from the form (see Members in saccos/models.py).
        member.full_name = member.full_name or _name(app.user)
        # The national ID the official checked (the account's), before the form's.
        member.gender = member.gender or {"MALE": "M", "FEMALE": "F"}.get(personal.get("gender") or "")
        member.phone = member.phone or personal.get("mobile") or app.user.phone
        checked_id = app.user.identifier_number if app.user.identifier_type == "NationalId" else None
        member.id_number = member.id_number or checked_id or personal.get("id_number") or None
        member.location = member.location or where.get("county_of_residence") or personal.get("town") or None
        if app.fee_status == App.FeeStatus.PAID:
            member.registration_fee = member.registration_fee or app.fee_amount
            member.registered_at = member.registered_at or app.fee_paid_at
            member.registration_reference = member.registration_reference or app.fee_reference
        member.registered_at = member.registered_at or timezone.now()
        member.save()
        app.status, app.decided_at, app.decision_note = App.Status.APPROVED, timezone.now(), note
        app.membership_number, app.member = number, member
        app.save()
        if app.fee_status == App.FeeStatus.PAID and app.fee_amount and not SaccoContributions.objects.filter(member=member, narrative=ContributionKind.REGISTRATION, status=SaccoContributions.Status.SUCCESS).exists():
            from billing.signals import sacco_paid

            sacco_paid([SaccoContributions.objects.create(
                sacco=sacco, member=member, kind=SaccoContributions.Kind.IMPROMPTU, narrative=ContributionKind.REGISTRATION,
                amount=app.fee_amount, purpose=f"Registration fee ({app.fee_reference})", status=SaccoContributions.Status.SUCCESS, notified=True,
            )])  # tokens: the applicant paid it by phone
        SaccoJoinRequests.objects.filter(sacco=sacco, user=app.user, status=SaccoJoinRequests.Status.PENDING).update(
            status=SaccoJoinRequests.Status.APPROVED, decided_by=user, decided_at=timezone.now(),
        )
        _tell_applicant(app, f"Welcome to {sacco.title}!", [f"Your membership was approved. Your membership number is {number}."])
    return app_json(app)


def _tell_applicant(app, subject, lines):
    try:
        from core.notify import later, notify_users

        from saccos.whitelabel import brand_of

        brand = brand_of(app.sacco)
        later(lambda: notify_users([app.user], subject, lines, sms=True, brand=brand, sms_payer=app.sacco))
    except Exception:  # noqa: BLE001
        pass
