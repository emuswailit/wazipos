# network/services.py — the agent network's rules (Super agent -> Agent -> Field assistant).
#
# USERS FIRST. Everyone is a User; what differs is the documents asked for and the role.
#   Identity (identity_checks): national ID checked with IPRS (names then come from IPRS, so all
#   three names match the ID), photos of BOTH sides of the ID, phone confirmed by SMS code, email
#   confirmed by link, and an open user wallet (super agent owners: their business's collection
#   wallet instead). Done once, reused by every role.
#
# ONE ROLE, ONE NETWORK. A user holds at most one live NetworkMembership: super agent owner /
#   administrator, OR agent, OR field assistant — under one super agent only. Super agent owners and
#   administrators can never be agents or field assistants, and agents can't be field assistants.
#
#   SUPER AGENT   registered by its owner (IPRS + both ID sides + phone + email; certificate of
#                 incorporation or business-name registration + number + KRA PIN; CR12 for
#                 companies; the business name must match the certificate; GPS + county, sub-county,
#                 town and road; a collection wallet). WaziPOS admins approve it — and only it.
#   AGENT         added by an APPROVED super agent's owner / administrator (an existing user, or in
#                 one go through express onboarding); approved by them once the person's identity
#                 checks and user wallet are complete.
#   FIELD ASSISTANT  hired by an agent (existing user or express); active as soon as their identity
#                 checks and wallet are complete. Onboards businesses and counts stock (stock takes).
#
# Businesses an agent brings in (EntityNetwork) earn the agent and their super agent money
# (network/earnings.py). Suspending a super agent suspends its agents and field assistants.

import contextvars
import logging
import math
import re
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from network import models as nm

log = logging.getLogger(__name__)

SUPER_AGENT_TYPE = "SuperAgent"
SUPER_AGENT_ADMIN_ROLE = "SuperAgentSuperAdmin"
HOUSE_TITLE = "Wazipos Commercial Technologies"
DOC_TYPES = ("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf")
DOC_MAX_BYTES = 10 * 1024 * 1024

Role = nm.NetworkMembership.Role
MStatus = nm.NetworkMembership.Status
SAStatus = nm.SuperAgentProfile.Status


def _registration_check(p):
    """Super agent checklist: the registration number (and, once taxes are on, the KRA PIN)."""
    from core.tax import active as taxes_active

    if taxes_active():
        return {"key": "registration", "label": "Registration number and KRA PIN", "ok": bool(p.registration_number and p.kra_pin), "hint": "As on the certificate and KRA PIN certificate"}
    return {"key": "registration", "label": "Registration number", "ok": bool(p.registration_number), "hint": "As on the certificate"}


class NetworkError(Exception):
    def __init__(self, message, errors=None):
        super().__init__(message)
        self.message = message
        self.errors = errors or [message]


def _setting(key):
    from authentication.system_settings import get

    return get(key)


def _name(user):
    if user is None:
        return ""
    return " ".join(x for x in (user.first_name, user.middle_name, user.last_name) if x) or user.email or str(user.pk)


def _notify(users, subject, lines, sms=False):
    try:
        from core.notify import notify_users

        notify_users([u for u in users if u is not None], subject, lines, email=True, sms=sms, push=True,
                     sms_text=f"WaziPOS: {subject}. {lines[0]}" if lines else None, data={"type": "network"})
    except Exception as e:  # noqa: BLE001
        log.warning("Network notice not sent: %s", e)


def _platform_admins():
    from authentication.models import Users

    return list(Users.objects.filter(Q(is_staff=True) | Q(is_superuser=True), is_active=True)[:30])


# ---------------------------------------------------------------- identity (users first)

def identity_checks(user, wallet="USER"):
    """
    [{key, label, ok, hint}] for the person's identity. wallet: USER (agents, field assistants),
    or None (super agent owners: their business's collection wallet is checked with the business).
    """
    from authentication.utils.admin_users import email_confirmed, has_real_email
    from authentication.utils.iprs import accepted_id_types, id_photo, iprs_on, is_verified

    national = str(user.identifier_type or "") == "NationalId" and bool(user.identifier_number)
    if not iprs_on():
        # IPRS off (2027-01-01): an ID or passport number and photos of it (authentication/utils/id_documents.py).
        given = bool(user.identifier_number) and str(user.identifier_type or "") in accepted_id_types()
        passport = given and user.identifier_type == "Passport"
        known = given and is_verified(user)
        out = [
            {"key": "iprs", "label": "ID or passport number", "ok": known,
             "hint": "Add the number, and photos that show the same number"},
            {"key": "names", "label": "Names as on the ID or passport", "ok": bool(user.first_name and user.last_name),
             "hint": "Enter the names as they are on the ID or passport"},
            {"key": "id_front", "label": "Photo page of the passport" if passport else "Photo of the front of the ID",
             "ok": given and id_photo(user, "FRONT") is not None, "hint": "A clear photo with the number showing"},
            {"key": "id_back", "label": "Passport pages" if passport else "Photo of the back of the ID",
             "ok": given and (passport or id_photo(user, "BACK") is not None), "hint": "A clear photo of the back of the national ID"},
        ]
    else:
        iprs = national and is_verified(user)
        out = [
            {"key": "iprs", "label": "National ID checked with IPRS", "ok": iprs,
             "hint": "Verify the national ID number (names, gender and date of birth come from IPRS)"},
            {"key": "names", "label": "All three names as on the ID", "ok": iprs and bool(user.first_name and user.last_name),
             "hint": "Names are taken from IPRS when the ID is verified"},
            {"key": "id_front", "label": "Photo of the front of the ID", "ok": national and id_photo(user, "FRONT") is not None,
             "hint": "A clear photo of the front of the national ID"},
            {"key": "id_back", "label": "Photo of the back of the ID", "ok": national and id_photo(user, "BACK") is not None,
             "hint": "A clear photo of the back of the national ID"},
        ]
    out += [
        {"key": "phone", "label": "Phone confirmed by SMS code", "ok": bool(getattr(user, "phone_verified_at", None)),
         "hint": "Confirm the phone number with the code we SMS"},
        {"key": "email", "label": "Email confirmed", "ok": email_confirmed(user),
         "hint": "Open the link we email" if has_real_email(user) else "Add an email address and confirm it"},
    ]
    if wallet == "USER":
        from payments.models import JambopayAccounts
        from payments.utils.user_wallets import wallet_of

        w = wallet_of(user)
        out.append({"key": "wallet", "label": "WaziPOS wallet open", "ok": bool(w and w.status == JambopayAccounts.Status.ACTIVE and w.account_number),
                    "hint": "Open the wallet (My Wallet): earnings are paid into it"})
    return out


def identity_missing(user, wallet="USER"):
    return [c["label"] for c in identity_checks(user, wallet) if not c["ok"]]


def identity_complete(user, wallet="USER"):
    return not identity_missing(user, wallet)


# ---------------------------------------------------------------- memberships: one role, one network

def live_membership(user):
    if not user or not getattr(user, "pk", None):
        return None
    return (nm.NetworkMembership.objects.filter(user=user).exclude(status=MStatus.ENDED)
            .select_related("super_agent__entity", "agent").first())


# ---------------------------------------------------------------- the chain: only active people work

def agent_role_membership(agent):
    """The (not ended) AGENT membership for an Agents row, or None."""
    if agent is None:
        return None
    return (nm.NetworkMembership.objects.filter(agent=agent, role=Role.AGENT).exclude(status=MStatus.ENDED)
            .select_related("super_agent__entity", "agent", "user").first())


def chain_problem(m):
    """
    Why this member can't work or earn right now, or ''. A member works only while everyone above
    them is active too: field assistant -> their agent -> the super agent (approved).
    """
    from authentication.models import AgentOnboarders

    if m is None:
        return "Not in the agent network"
    if m.status != MStatus.ACTIVE:
        return f"Your role is {m.get_status_display().lower()}"
    if m.super_agent.status != SAStatus.APPROVED:
        return f"{m.super_agent.entity.title} is {m.super_agent.get_status_display().lower()}"
    if m.role == Role.SUPER_AGENT:
        return ""
    if m.role == Role.AGENT:
        return "You are blacklisted as an agent" if m.agent_id is None or m.agent.is_blacklisted else ""
    # Field assistant: their hiring agent must be active as well.
    if m.agent_id is None or m.agent.is_blacklisted:
        return "Your agent is blacklisted"
    if AgentOnboarders.objects.filter(user_id=m.user_id, is_blacklisted=True).exists():
        return "You are blacklisted as a field assistant"
    am = agent_role_membership(m.agent)
    if am is None or am.status != MStatus.ACTIVE:
        return "Your agent isn't active"
    return ""


def chain_active(m):
    return m is not None and not chain_problem(m)


def agent_chain_active(agent):
    """An Agents row may work / earn: its membership and its super agent are active."""
    return chain_active(agent_role_membership(agent))


def superagent_admin_profiles(user):
    """Super agents this user owns or administers (owner, Entities.administrator, or SuperAgentSuperAdmin role)."""
    if not user or not getattr(user, "pk", None):
        return nm.SuperAgentProfile.objects.none()
    from employees.models import Employees

    role_entities = set(user.roles.filter(value=SUPER_AGENT_ADMIN_ROLE).exclude(entity__isnull=True).values_list("entity_id", flat=True))
    if role_entities:
        # A role holder counts only while they still work there (active office staff) and hold no agent / FA role.
        working = set(Employees.objects.filter(user=user, entity_id__in=list(role_entities), is_active="true").values_list("entity_id", flat=True))
        in_field = nm.NetworkMembership.objects.filter(user=user, role__in=[Role.AGENT, Role.FIELD_ASSISTANT]).exclude(status=MStatus.ENDED).exists()
        role_entities = set() if in_field else (role_entities & working)
    return nm.SuperAgentProfile.objects.filter(
        Q(entity__owner=user) | Q(entity__administrator=user) | Q(entity_id__in=list(role_entities))
    ).exclude(status=SAStatus.REJECTED).select_related("entity")


def is_superagent_admin(user, profile):
    return bool(profile is not None and superagent_admin_profiles(user).filter(pk=profile.pk).exists())


def join_problem(user, role, super_agent=None):
    """Why this user can't take this role, or None. The one-role / one-network rule."""
    from authentication.models import AgentOnboarders, Agents

    if user is None:
        return "Pick the person"
    if user.is_superuser and role != Role.SUPER_AGENT:
        return "The system super admin can't be an agent or field assistant"
    m = live_membership(user)
    if m is not None:
        return f"{_name(user)} is already {m.get_role_display().lower()} in {m.super_agent.entity.title}: one role, in one network only"
    if role in (Role.AGENT, Role.FIELD_ASSISTANT) and superagent_admin_profiles(user).exists():
        return f"{_name(user)} owns or administers a super agent, so can't be an agent or field assistant"
    if role == Role.SUPER_AGENT:
        if Agents.objects.filter(user=user, is_active=True).exists() or AgentOnboarders.objects.filter(user=user, is_active=True).exists():
            return f"{_name(user)} works as an agent or field assistant: leave that role before owning a super agent"
    if role == Role.FIELD_ASSISTANT and Agents.objects.filter(user=user, is_active=True).exists():
        return f"{_name(user)} is an agent, so can't be a field assistant"
    if role == Role.AGENT and AgentOnboarders.objects.filter(user=user, is_active=True).exists():
        return f"{_name(user)} is a field assistant, so can't be an agent"
    return None


def membership_out(m, with_identity=False):
    u = m.user
    out = {
        "id": str(m.id), "role": m.role, "role_label": m.get_role_display(), "status": m.status,
        "super_agent": {"id": str(m.super_agent_id), "title": m.super_agent.entity.title},
        "agent": str(m.agent_id) if m.agent_id else None,
        "agent_name": _name(m.agent.user) if m.agent_id and m.agent.user_id and m.role == Role.FIELD_ASSISTANT else None,
        "user": {"id": str(u.pk), "name": _name(u), "phone": u.phone, "email": u.email},
        "grace_until": m.grace_until.isoformat() if m.grace_until else None,
        "approved_at": m.approved_at.isoformat() if m.approved_at else None,
        "terms_accepted": bool(m.terms_version), "terms_current": terms_current(m),
        "kra_pin": m.kra_pin or None,
        "note": m.note, "created": m.created.isoformat(),
    }
    problem = chain_problem(m) if m.role != Role.SUPER_AGENT and m.status == MStatus.ACTIVE else ""
    out["working"] = m.role != Role.SUPER_AGENT and m.status == MStatus.ACTIVE and not problem
    out["blocked_reason"] = problem or None
    if with_identity:
        checks = identity_checks(u, None if m.role == Role.SUPER_AGENT else "USER")
        out["identity"] = checks
        out["identity_complete"] = all(c["ok"] for c in checks)
    return out


def _end(m, note):
    m.status = MStatus.ENDED
    m.ended_at = timezone.now()
    m.note = note[:300]
    m.save(update_fields=["status", "ended_at", "note", "updated"])


# ---------------------------------------------------------------- documents

def _doc(f, label, required=True):
    if f is None:
        if required:
            raise NetworkError(f"Attach the {label}")
        return None
    ctype = str(getattr(f, "content_type", "") or "").lower()
    if ctype and ctype not in DOC_TYPES:
        raise NetworkError(f"The {label} must be a photo (JPG, PNG) or a PDF")
    if getattr(f, "size", 0) and f.size > DOC_MAX_BYTES:
        raise NetworkError(f"The {label} is too large (10 MB at most)")
    return f


def _norm_name(s):
    import re

    s = re.sub(r"[^a-z0-9 ]", " ", str(s or "").lower())
    s = re.sub(r"\b(limited|ltd|company|co|enterprises?|the)\b", " ", s)
    return " ".join(s.split())


# ---------------------------------------------------------------- super agents

def profile_out(p, with_docs=False):
    e = p.entity
    owner = e.owner
    out = {
        "id": str(p.id), "entity": str(e.id), "title": e.title, "status": p.status, "status_label": p.get_status_display(),
        "registration_kind": p.registration_kind, "registration_number": p.registration_number,
        "registered_name": p.registered_name, "kra_pin": p.kra_pin, "is_house": p.is_house,
        "has_certificate": bool(p.certificate), "has_cr12": bool(p.cr12),
        "county": getattr(e.county, "title", None) if e.county_id else None,
        "sub_county": getattr(e.sub_county, "title", None) if e.sub_county_id else None,
        "town": e.town, "road": e.road,
        "owner": {"id": str(owner.pk), "name": _name(owner), "phone": owner.phone, "email": owner.email} if owner else None,
        "submitted_at": p.submitted_at.isoformat() if p.submitted_at else None,
        "reviewed_at": p.reviewed_at.isoformat() if p.reviewed_at else None, "review_note": p.review_note,
        "terms_accepted_at": p.terms_accepted_at.isoformat() if p.terms_accepted_at else None, "terms_version": p.terms_version or None,
        "vat_registered": p.vat_registered,
        "created": p.created.isoformat(),
    }
    try:
        from entitylocations.models import Locations

        loc = Locations.objects.filter(entity=e).first()
        out["location"] = {"lat": loc.point.y, "lng": loc.point.x} if loc and loc.point else None
    except Exception:  # noqa: BLE001
        out["location"] = None
    from payments.utils.entity_wallets import collection_wallet

    w = collection_wallet(e)
    out["wallet"] = {"account_number": w.account_number} if w else None
    out["counts"] = {
        "agents": p.members.filter(role=Role.AGENT).exclude(status=MStatus.ENDED).count(),
        "field_assistants": p.members.filter(role=Role.FIELD_ASSISTANT).exclude(status=MStatus.ENDED).count(),
        "businesses": p.network_entities.count(),
    }
    if with_docs and owner is not None:
        out["owner_identity"] = identity_checks(owner, None)
    out["checklist"] = super_agent_checklist(p)
    return out


def super_agent_checklist(p):
    e = p.entity
    owner = e.owner
    from payments.utils.entity_wallets import collection_wallet

    has_loc = False
    try:
        from entitylocations.models import Locations

        has_loc = Locations.objects.filter(entity=e, point__isnull=False).exists()
    except Exception:  # noqa: BLE001
        pass
    items = [{"key": f"owner_{c['key']}", "label": f"Owner: {c['label']}", "ok": c["ok"], "hint": c["hint"]}
             for c in (identity_checks(owner, None) if owner else [])]
    items += [
        {"key": "certificate", "label": "Certificate of incorporation / business name registration", "ok": bool(p.certificate), "hint": "Attach a clear copy"},
        _registration_check(p),
        {"key": "name_match", "label": "Business name matches the certificate", "ok": bool(p.registered_name) and _norm_name(p.registered_name) == _norm_name(e.title),
         "hint": "The business name must be exactly the name on the certificate"},
        {"key": "location", "label": "Location: GPS pin, county, sub-county, town and road",
         "ok": has_loc and bool(e.county_id and e.sub_county_id and e.town and e.road), "hint": "Pick the location at the premises"},
        {"key": "wallet", "label": "Collection wallet open", "ok": collection_wallet(e) is not None,
         "hint": "Open it from Profile → Business wallet (owner's ID + mobile-money number)"},
    ]
    if p.registration_kind == nm.SuperAgentProfile.Registration.COMPANY:
        items.insert(len(items) - 3, {"key": "cr12", "label": "CR12 (list of directors)", "ok": bool(p.cr12), "hint": "Companies attach a recent CR12"})
    return items


def my_super_agent(user):
    """The super agent this user owns / administers (newest first), or None."""
    return superagent_admin_profiles(user).order_by("-created").first()


def register_super_agent(user, data, files):
    """
    RegisterSuperAgent (multipart): title, registration_kind, registration_number, registered_name,
    kra_pin, county, sub_county, town, road, latitude, longitude; files certificate, cr12.
    Creates the SuperAgent business (owner = the caller) as a DRAFT and their membership.
    """
    from authentication.utils.utils import create_local_entity

    problem = join_problem(user, Role.SUPER_AGENT)
    if problem:
        raise NetworkError(problem)
    if my_super_agent(user) is not None:
        raise NetworkError("You already have a super agent")
    missing = identity_missing(user, None)
    if missing:
        raise NetworkError("Finish your identity checks first", missing)
    files = files or {}
    kind = str(data.get("registration_kind") or "").upper()
    if kind not in nm.SuperAgentProfile.Registration.values:
        raise NetworkError("Pick limited company or business name")
    title = " ".join(str(data.get("title") or "").split())
    registered = " ".join(str(data.get("registered_name") or "").split())
    reg_no = str(data.get("registration_number") or "").strip().upper()
    pin = str(data.get("kra_pin") or "").strip().upper()
    errors = []
    if not title:
        errors.append("Enter the business name")
    if not registered or _norm_name(registered) != _norm_name(title):
        errors.append("The business name must match the name on the certificate")
    if not reg_no:
        errors.append("Enter the registration number")
    import re

    from core.tax import active as taxes_active

    # KRA PIN: optional while WaziPOS is silent on taxes (core/tax.py); checked when given.
    if (pin or taxes_active()) and not re.fullmatch(r"[AP]\d{9}[A-Z]", pin):
        errors.append("Enter the KRA PIN (e.g. P051234567X)")
    for k, label in (("county", "county"), ("sub_county", "sub-county"), ("town", "town"), ("road", "road")):
        if not str(data.get(k) or "").strip():
            errors.append(f"Enter the {label}")
    if data.get("latitude") in (None, "") or data.get("longitude") in (None, ""):
        errors.append("Pick the location on the map (at the premises)")
    if nm.SuperAgentProfile.objects.filter(registration_number=reg_no).exclude(status=SAStatus.REJECTED).exists():
        errors.append("A super agent with this registration number already exists")
    if errors:
        raise NetworkError("Check the details", errors)
    cert = _doc(files.get("certificate"), "certificate")
    cr12 = _doc(files.get("cr12"), "CR12", required=kind == "COMPANY")

    with transaction.atomic():
        entity = create_local_entity({"entity_details": {
            "title": title, "entity_type": SUPER_AGENT_TYPE, "entity_ownership": "PRIVATE", "owner": str(user.pk),
            "county": data.get("county"), "sub_county": data.get("sub_county"), "town": data.get("town"),
            "road": data.get("road"), "building": data.get("building") or "",
            "latitude": data.get("latitude"), "longitude": data.get("longitude"),
        }}, user)
        p = nm.SuperAgentProfile.objects.create(
            entity=entity, registration_kind=kind, registration_number=reg_no, registered_name=registered, kra_pin=pin,
            certificate=cert, cr12=cr12, vat_registered=str(data.get("vat_registered")).lower() in ("true", "1", "yes"),
        )
        nm.NetworkMembership.objects.create(user=user, role=Role.SUPER_AGENT, super_agent=p, status=MStatus.PENDING, added_by=user)
    return p


def update_super_agent(user, data, files):
    """UpdateSuperAgent: while DRAFT or REJECTED — new documents / numbers / registered name."""
    p = my_super_agent(user)
    if p is None or p.entity.owner_id != user.pk:
        raise NetworkError("Only the super agent's owner can change it")
    if p.status not in (SAStatus.DRAFT, SAStatus.REJECTED):
        raise NetworkError("It's already submitted. Contact WaziPOS to change it.")
    files = files or {}
    if data.get("registered_name") is not None:
        p.registered_name = " ".join(str(data["registered_name"]).split())
    if data.get("registration_number"):
        reg_no = str(data["registration_number"]).strip().upper()
        if nm.SuperAgentProfile.objects.filter(registration_number=reg_no).exclude(pk=p.pk).exclude(status=SAStatus.REJECTED).exists():
            raise NetworkError("A super agent with this registration number already exists")
        p.registration_number = reg_no
    if data.get("kra_pin"):
        p.kra_pin = str(data["kra_pin"]).strip().upper()
    if data.get("registration_kind") in nm.SuperAgentProfile.Registration.values:
        p.registration_kind = data["registration_kind"]
    if files.get("certificate"):
        p.certificate = _doc(files["certificate"], "certificate")
    if files.get("cr12"):
        p.cr12 = _doc(files["cr12"], "CR12")
    if "vat_registered" in data:
        p.vat_registered = str(data.get("vat_registered")).lower() in ("true", "1", "yes")
    _update_location(p.entity, data)
    p.status = SAStatus.DRAFT
    p.save()
    return p


def _update_location(entity, data):
    """County, sub-county, town, road, building and the map pin, where given."""
    fields = []
    for key, attr in (("county", "county_id"), ("sub_county", "sub_county_id")):
        if str(data.get(key) or "").strip():
            setattr(entity, attr, str(data[key]).strip())
            fields.append(attr)
    for key in ("town", "road", "building"):
        if data.get(key) is not None and hasattr(entity, key):
            setattr(entity, key, " ".join(str(data[key]).split()))
            fields.append(key)
    if fields:
        entity.save(update_fields=fields)
    lat, lng = data.get("latitude"), data.get("longitude")
    if lat not in (None, "") and lng not in (None, ""):
        from django.contrib.gis.geos import Point

        from entitylocations.models import Locations

        try:
            point = Point(float(lng), float(lat), srid=4326)
        except (TypeError, ValueError):
            raise NetworkError("Pick the location on the map again")
        Locations.objects.update_or_create(entity=entity, defaults={"point": point, "farness": ""})


def submit_super_agent(user, data=None):
    """SubmitSuperAgent {accept_terms: true}: every checklist item done and the terms accepted -> PENDING; WaziPOS admins are told."""
    from network.terms import TERMS_VERSION

    p = my_super_agent(user)
    if p is None or p.entity.owner_id != user.pk:
        raise NetworkError("Only the super agent's owner can submit it")
    if p.status not in (SAStatus.DRAFT, SAStatus.REJECTED):
        raise NetworkError("Already submitted")
    missing = [c["label"] for c in super_agent_checklist(p) if not c["ok"]]
    if missing:
        raise NetworkError("Finish these first", missing)
    if str((data or {}).get("accept_terms", "")).lower() not in ("true", "1", "yes"):
        raise NetworkError("Read and accept the super agent terms first")
    now = timezone.now()
    p.status = SAStatus.PENDING
    p.submitted_at = now
    p.terms_version, p.terms_accepted_at, p.terms_accepted_by = TERMS_VERSION, now, user
    p.save(update_fields=["status", "submitted_at", "terms_version", "terms_accepted_at", "terms_accepted_by", "updated"])
    _notify(_platform_admins(), f"Super agent to approve: {p.entity.title}",
            [f"{p.entity.title} ({p.get_registration_kind_display()} {p.registration_number}) asks to become a super agent.",
             "Review it under Admin → Super agents."])
    return p


def review_super_agent(admin, data):
    """ReviewSuperAgent {super_agent, decision: APPROVE|REJECT|SUSPEND|REINSTATE, note}: WaziPOS admins only."""
    p = nm.SuperAgentProfile.objects.select_related("entity__owner").filter(id=str(data.get("super_agent") or "")).first()
    if p is None:
        raise NetworkError("Super agent not found")
    decision = str(data.get("decision") or "").upper()
    note = str(data.get("note") or "").strip()[:500]
    now = timezone.now()
    owner = p.entity.owner
    if decision == "APPROVE":
        if p.status != SAStatus.PENDING:
            raise NetworkError("Only a submitted super agent can be approved")
        missing = [c["label"] for c in super_agent_checklist(p) if not c["ok"]]
        if missing:
            raise NetworkError("It isn't complete", missing)
        p.status = SAStatus.APPROVED
        nm.NetworkMembership.objects.filter(super_agent=p, role=Role.SUPER_AGENT, status=MStatus.PENDING).update(
            status=MStatus.ACTIVE, approved_by=admin, approved_at=now)
        p.entity.is_verified = "true"
        p.entity.save(update_fields=["is_verified"])
        _notify([owner], f"{p.entity.title} is approved", ["Your super agent is approved. You can now add agents."], sms=True)
    elif decision == "REJECT":
        if not note:
            raise NetworkError("Say why it is rejected")
        if p.status != SAStatus.PENDING:
            raise NetworkError("Only a submitted super agent can be rejected")
        p.status = SAStatus.REJECTED
        _notify([owner], f"{p.entity.title} was not approved", [note, "Fix it and submit again from Super agent."], sms=True)
    elif decision == "SUSPEND":
        if not note:
            raise NetworkError("Say why it is suspended")
        if p.status != SAStatus.APPROVED:
            raise NetworkError("Only an approved super agent can be suspended")
        p.status = SAStatus.SUSPENDED
        _cascade_suspend(p, note)
        _notify([owner], f"{p.entity.title} is suspended", [note, "Its agents and field assistants are suspended too."], sms=True)
    elif decision == "REINSTATE":
        if p.status != SAStatus.SUSPENDED:
            raise NetworkError("It isn't suspended")
        p.status = SAStatus.APPROVED
        _cascade_reinstate(p)
        _notify([owner], f"{p.entity.title} is reinstated", ["Your agents and field assistants are active again."], sms=True)
    else:
        raise NetworkError("Pick approve, reject, suspend or reinstate")
    p.reviewed_by, p.reviewed_at, p.review_note = admin, now, note
    p.save()
    return p


CASCADE_NOTE = "Suspended with the super agent"


def _set_working(m, on):
    """Switch the person's agent / field-assistant powers on or off."""
    from authentication.models import AgentOnboarders, Agents, Users

    if m.role == Role.AGENT and m.agent_id:
        Agents.objects.filter(pk=m.agent_id).update(is_active=on and not m.agent.is_blacklisted)
        Users.objects.filter(pk=m.user_id).update(is_agent=on)
    elif m.role == Role.FIELD_ASSISTANT:
        AgentOnboarders.objects.filter(user_id=m.user_id, is_blacklisted=False).update(is_active=on)


def _cascade_suspend(p, note):
    for m in p.members.filter(status=MStatus.ACTIVE).exclude(role=Role.SUPER_AGENT).select_related("agent"):
        m.status, m.note = MStatus.SUSPENDED, CASCADE_NOTE
        m.save(update_fields=["status", "note", "updated"])
        _set_working(m, False)


AGENT_CASCADE_NOTE = "Suspended with their agent"


def _cascade_reinstate(p):
    """Agents first; then field assistants, but only those whose agent is active again."""
    for m in p.members.filter(status=MStatus.SUSPENDED, note=CASCADE_NOTE, role=Role.AGENT).select_related("agent"):
        m.status, m.note = MStatus.ACTIVE, ""
        m.save(update_fields=["status", "note", "updated"])
        _set_working(m, True)
    for m in p.members.filter(status=MStatus.SUSPENDED, note=CASCADE_NOTE, role=Role.FIELD_ASSISTANT).select_related("agent"):
        am = agent_role_membership(m.agent)
        if am is None or am.status != MStatus.ACTIVE:
            # Their own agent is still off: they come back with the agent.
            m.note = AGENT_CASCADE_NOTE
            m.save(update_fields=["note", "updated"])
            continue
        m.status, m.note = MStatus.ACTIVE, ""
        m.save(update_fields=["status", "note", "updated"])
        _set_working(m, True)


def _cascade_agent(agent, on, note=AGENT_CASCADE_NOTE):
    """An agent going off takes their active field assistants with them; coming back brings back those it took."""
    qs = nm.NetworkMembership.objects.filter(agent=agent, role=Role.FIELD_ASSISTANT)
    qs = qs.filter(status=MStatus.SUSPENDED, note=note) if on else qs.filter(status=MStatus.ACTIVE)
    for fa in qs.select_related("agent"):
        fa.status, fa.note = (MStatus.ACTIVE, "") if on else (MStatus.SUSPENDED, note)
        fa.save(update_fields=["status", "note", "updated"])
        _set_working(fa, on)


def house_super_agent():
    return nm.SuperAgentProfile.objects.filter(is_house=True).select_related("entity").first()


# ---------------------------------------------------------------- agents (added by the super agent)

def _approved_profile_for(user):
    p = my_super_agent(user)
    if p is None:
        raise NetworkError("Only a super agent's owner or administrator can do this")
    if p.status != SAStatus.APPROVED:
        raise NetworkError(f"{p.entity.title} isn't approved yet: WaziPOS approves super agents before they add agents")
    return p


def _find_user(data):
    from authentication.models import Users

    uid = str(data.get("user") or "").strip()
    if uid:
        return Users.objects.filter(pk=uid).first()
    phone = str(data.get("phone") or "").strip()
    id_number = str(data.get("id_number") or "").strip()
    if id_number:
        return Users.objects.filter(identifier_number=id_number).first()
    if phone:
        from payments.utils.user_wallets import _msisdn

        _t, msisdn = _msisdn(phone)
        variants = {phone, msisdn or "", f"0{(msisdn or '')[3:]}", f"+{msisdn}" if msisdn else ""} - {""}
        return Users.objects.filter(phone__in=list(variants)).first()
    return None


FIND_LIMITS = [(3600, 30), (86400, 100)]  # lookups per searcher: an hour, a day


def mask_phone(phone):
    p = str(phone or "")
    return (p[:4] + "•" * max(0, len(p) - 7) + p[-3:]) if len(p) > 7 else ("•" * len(p))


def find_person(sa_or_agent_user, data):
    """
    FindPerson {phone | id_number}: someone to add — whether they can join, and their identity checks.
    Rate-limited per searcher (no harvesting the user base) and only what's needed to recognise them:
    the name, and the phone masked unless it is the number that was typed. Never the email.
    """
    from core.rate_limits import hit

    msg = hit("network-find", sa_or_agent_user.pk, FIND_LIMITS)
    if msg:
        raise NetworkError(msg)
    user = _find_user(data)
    if user is None:
        return {"found": False}
    role = Role.FIELD_ASSISTANT if str(data.get("role") or "").upper() == Role.FIELD_ASSISTANT else Role.AGENT
    problem = join_problem(user, role)
    typed_phone = bool(str(data.get("phone") or "").strip()) and not str(data.get("id_number") or "").strip()
    return {"found": True, "user": {"id": str(user.pk), "name": _name(user), "phone": user.phone if typed_phone else mask_phone(user.phone), "email": None},
            "can_join": problem is None, "problem": problem, "identity": [{**c, "hint": ""} for c in identity_checks(user)]}


def add_agent(sa_admin, data, profile=None):
    """AddAgent {user | phone | id_number}: an existing user joins the super agent as an agent (PENDING)."""
    from authentication.models import Agents

    p = profile or _approved_profile_for(sa_admin)
    user = _find_user(data)
    if user is None:
        raise NetworkError("No WaziPOS user with that phone or ID. Add them with express onboarding.")
    problem = join_problem(user, Role.AGENT, p)
    if problem:
        raise NetworkError(problem)
    with transaction.atomic():
        agent = Agents.objects.filter(user=user).order_by("-created").first()
        if agent and agent.is_blacklisted:
            raise NetworkError("This person is blacklisted as an agent")
        if agent is None:
            agent = Agents(user=user, owner=sa_admin)
        agent.entity = p.entity
        agent.is_active = False
        agent.is_approved = False
        agent.save()
        m = nm.NetworkMembership.objects.create(user=user, role=Role.AGENT, super_agent=p, agent=agent, status=MStatus.PENDING, added_by=sa_admin)
    _notify([user], f"{p.entity.title} added you as an agent",
            ["You'll be approved once your identity checks and WaziPOS wallet are complete.",
             "Open WaziPOS → My network to see what's left."], sms=True)
    return m


def approve_agent(sa_admin, data):
    """ApproveAgent {membership}: the super agent's owner / administrator, once the person's checks and wallet are done."""
    m = nm.NetworkMembership.objects.select_related("user", "agent", "super_agent__entity").filter(
        id=str(data.get("membership") or ""), role=Role.AGENT).first()
    if m is None or not is_superagent_admin(sa_admin, m.super_agent):
        raise NetworkError("Agent not found in your network")
    if m.super_agent.status != SAStatus.APPROVED:
        raise NetworkError("Your super agent isn't approved")
    if m.status != MStatus.PENDING:
        raise NetworkError("Only a pending agent can be approved")
    missing = identity_missing(m.user)
    if missing:
        raise NetworkError("Their checks aren't complete", missing)
    if not m.terms_version:
        raise NetworkError("They haven't accepted the agent terms yet (WaziPOS → My network)")
    from authentication.models import Users

    with transaction.atomic():
        m.status, m.approved_by, m.approved_at = MStatus.ACTIVE, sa_admin, timezone.now()
        m.save(update_fields=["status", "approved_by", "approved_at", "updated"])
        m.agent.is_active, m.agent.is_approved, m.agent.approver = True, True, sa_admin
        m.agent.save(update_fields=["is_active", "is_approved", "approver"])
        Users.objects.filter(pk=m.user_id).update(is_agent=True)
    _notify([m.user], "You're an approved agent", [f"{m.super_agent.entity.title} approved you. Sign in again to see the Agent panel."], sms=True)
    return m


def set_member_status(actor, data):
    """SetMemberStatus {membership, status: ACTIVE|SUSPENDED|ENDED, note}: the super agent (any member) or the hiring agent (their field assistants)."""
    m = nm.NetworkMembership.objects.select_related("user", "agent__user", "super_agent__entity").filter(id=str(data.get("membership") or "")).first()
    if m is None or m.role == Role.SUPER_AGENT:
        raise NetworkError("Member not found")
    hiring_agent = m.role == Role.FIELD_ASSISTANT and m.agent_id and m.agent.user_id == actor.pk
    if not (is_superagent_admin(actor, m.super_agent) or hiring_agent or actor.is_staff):
        raise NetworkError("You can't change this member")
    return apply_member_status(m, str(data.get("status") or "").upper(), str(data.get("note") or "").strip()[:300])


def apply_member_status(m, want, note="", notify=True):
    """Switch an agent / field assistant on, off or out, keeping the chain whole (no permission check)."""
    if want == MStatus.ACTIVE:
        if m.status != MStatus.SUSPENDED:
            raise NetworkError("Only a suspended member can be reactivated")
        m.status = MStatus.ACTIVE  # tentatively, to ask whether everyone above them is active
        problem = chain_problem(m)
        m.status = MStatus.SUSPENDED
        if problem:
            raise NetworkError(problem.replace("Your ", "Their ").replace("You are", "They are"))
        missing = identity_missing(m.user)
        if missing:
            raise NetworkError("Their checks aren't complete", missing)
        if not m.terms_version:
            raise NetworkError("They haven't accepted the network terms yet")
        m.status, m.note = MStatus.ACTIVE, ""
        m.save(update_fields=["status", "note", "updated"])
        _set_working(m, True)
        if m.role == Role.AGENT:  # the field assistants who stopped with them come back
            _cascade_agent(m.agent, True)
    elif want == MStatus.SUSPENDED:
        if m.status != MStatus.ACTIVE:
            raise NetworkError("Only an active member can be suspended")
        m.status, m.note = MStatus.SUSPENDED, note or "Suspended"
        m.save(update_fields=["status", "note", "updated"])
        _set_working(m, False)
        if m.role == Role.AGENT:  # their field assistants stop with them
            _cascade_agent(m.agent, False)
    elif want == MStatus.ENDED:
        _set_working(m, False)
        _end(m, note or "Left the network")
        if m.role == Role.AGENT:
            for fa in nm.NetworkMembership.objects.filter(agent=m.agent, role=Role.FIELD_ASSISTANT).exclude(status=MStatus.ENDED):
                _set_working(fa, False)
                _end(fa, "Their agent left the network")
                _notify([fa.user], "Your field assistant role has ended", ["Your agent left the network. Another agent can hire you."])
            # Their prospects are free for other agents at once.
            nm.Leads.objects.filter(agent=m.agent, locked_until__gte=timezone.localdate()).exclude(
                stage=nm.Leads.Stage.SIGNED).update(locked_until=timezone.localdate() - timedelta(days=1))
            n = nm.EntityNetwork.objects.filter(agent=m.agent).exclude(status=nm.EntityNetwork.Status.CLAWED_BACK).count()
            if n:
                _notify(_superagent_admins(m.super_agent), f"{_name(m.user)} left: {n} business(es) need a new agent",
                        ["Move them to another agent from Super agent → Businesses so they keep their support."])
    else:
        raise NetworkError("Pick active, suspended or ended")
    if notify:
        _notify([m.user], f"Your {m.get_role_display().lower()} role: {m.get_status_display().lower()}", [note or m.get_status_display()])
    return m


GRACE_NOTE = "Identity checks not finished within the grace period"
TERMS_NOTE = "The new network terms were not accepted in time"
REMIND_DAYS = (7, 1)


def _terms_deadline():
    from datetime import date

    from network.terms import TERMS_PUBLISHED

    return date.fromisoformat(TERMS_PUBLISHED) + timedelta(days=int(_setting("network.terms_grace_days")))


def remind_and_enforce_terms(today=None):
    """People on an older version of the terms: reminded 7 and 1 days before the deadline, paused after it."""
    from network.terms import TERMS_VERSION

    today = today or timezone.localdate()
    deadline = _terms_deadline()
    qs = (nm.NetworkMembership.objects.filter(status=MStatus.ACTIVE).exclude(role=Role.SUPER_AGENT)
          .exclude(terms_version="").exclude(terms_version=TERMS_VERSION).select_related("user", "agent", "super_agent__entity"))
    paused = reminded = 0
    for m in qs[:2000]:
        left = (deadline - today).days
        if left in REMIND_DAYS:
            _notify([m.user], "Accept the updated network terms", [f"By {deadline:%d %b %Y}, or your role pauses. WaziPOS → My network."], sms=True)
            reminded += 1
        elif left < 0:
            apply_member_status(m, MStatus.SUSPENDED, TERMS_NOTE, notify=False)
            _notify([m.user], "Your network role is paused", ["Accept the updated terms in WaziPOS → My network: it switches back on at once."], sms=True)
            paused += 1
    return {"terms_paused": paused, "terms_reminded": reminded}


def enforce_grace(today=None):
    """
    Daily: a migrated member whose grace period ran out with checks unfinished stops working (and an
    agent's field assistants with them); once the checks are done they are switched back on.
    """
    today = today or timezone.localdate()
    off = on = reminded = 0
    # Reminders 7 days and 1 day before the grace date.
    for m in (nm.NetworkMembership.objects.filter(status=MStatus.ACTIVE, grace_until__in=[today + timedelta(days=d) for d in REMIND_DAYS])
              .exclude(role=Role.SUPER_AGENT).select_related("user")[:1000]):
        missing = identity_missing(m.user) + ([] if m.terms_version else ["Accept the network terms"])
        if missing:
            _notify([m.user], f"{(m.grace_until - today).days} day(s) left to finish your network checks",
                    ["Finish: " + ", ".join(missing), f"By {m.grace_until:%d %b %Y}, or your role pauses. WaziPOS → My network."], sms=True)
            reminded += 1
    for m in (nm.NetworkMembership.objects.filter(status=MStatus.ACTIVE, grace_until__lt=today)
              .exclude(role=Role.SUPER_AGENT).select_related("user", "agent", "super_agent__entity")[:1000]):
        missing = identity_missing(m.user) + ([] if m.terms_version else ["Accept the network terms"])
        if not missing:
            nm.NetworkMembership.objects.filter(pk=m.pk).update(grace_until=None)
            continue
        apply_member_status(m, MStatus.SUSPENDED, GRACE_NOTE, notify=False)
        _notify([m.user], "Your network role is paused", ["Finish: " + ", ".join(missing),
                                                          "It switches back on by itself once done (WaziPOS → My network)."], sms=True)
        off += 1
    for m in (nm.NetworkMembership.objects.filter(status=MStatus.SUSPENDED, note=GRACE_NOTE)
              .select_related("user", "agent", "super_agent__entity")[:1000]):
        try:
            apply_member_status(m, MStatus.ACTIVE)
        except NetworkError:
            continue
        nm.NetworkMembership.objects.filter(pk=m.pk).update(grace_until=None)
        on += 1
    return {"paused": off, "resumed": on, "reminded": reminded, **remind_and_enforce_terms(today)}


# ---------------------------------------------------------------- field assistants (hired by an agent)

def agent_membership(user):
    m = live_membership(user)
    if m is None or m.role != Role.AGENT:
        raise NetworkError("Only an active agent can do this")
    problem = chain_problem(m)
    if problem:
        raise NetworkError(f"Only an active agent can do this: {problem[0].lower()}{problem[1:]}")
    return m


def hire_field_assistant(agent_user, data):
    """HireFieldAssistant {user | phone | id_number}: an existing user; active once their checks and wallet are complete."""
    am = agent_membership(agent_user)
    user = _find_user(data)
    if user is None:
        raise NetworkError("No WaziPOS user with that phone or ID. Add them with express onboarding.")
    return _hire(am, user, agent_user)


def _hire(am, user, by):
    from authentication.models import AgentOnboarders

    problem = join_problem(user, Role.FIELD_ASSISTANT, am.super_agent)
    if problem:
        raise NetworkError(problem)
    with transaction.atomic():
        o = AgentOnboarders.objects.filter(user=user).first()
        if o and o.is_blacklisted:
            raise NetworkError("This person is blacklisted and can't be a field assistant")
        if o is None:
            o = AgentOnboarders(agent=am.agent, user=user, is_active=False)
        else:
            o.agent, o.is_active = am.agent, False
        o.save()
        m = nm.NetworkMembership.objects.create(user=user, role=Role.FIELD_ASSISTANT, super_agent=am.super_agent, agent=am.agent,
                                                status=MStatus.PENDING, added_by=by)
    activate_if_ready(m)
    if m.status == MStatus.PENDING:
        _notify([user], f"{_name(by)} hired you as a field assistant",
                ["Finish your identity checks and open your WaziPOS wallet to start (WaziPOS → My network)."], sms=True)
    return m


def activate_if_ready(m):
    """A pending field assistant whose checks and wallet are complete starts working (agents need their super agent's approval)."""
    if m.role != Role.FIELD_ASSISTANT or m.status != MStatus.PENDING or m.super_agent.status != SAStatus.APPROVED:
        return m
    am = agent_role_membership(m.agent)
    if am is None or not chain_active(am):  # their agent must be working
        return m
    if not identity_complete(m.user) or not m.terms_version:
        return m
    m.status, m.approved_by, m.approved_at = MStatus.ACTIVE, m.agent.user if m.agent_id else None, timezone.now()
    m.save(update_fields=["status", "approved_by", "approved_at", "updated"])
    _set_working(m, True)
    _notify([m.user], "You're an active field assistant", ["You can now be sent to onboard businesses and count stock."], sms=True)
    return m


# ---------------------------------------------------------------- express onboarding hooks (employees/express.py)

def express_entity_for(user):
    """The super agent express onboarding adds people to: an ACTIVE agent's (field assistants), or the approved one the user runs (agents)."""
    m = live_membership(user)
    if m is not None and m.role == Role.AGENT and chain_active(m):
        return m.super_agent.entity
    # Super agent owners / administrators add agents to their approved super agent, whatever
    # business they are signed in to.
    p = superagent_admin_profiles(user).filter(status=SAStatus.APPROVED).first()
    return p.entity if p is not None else None


def express_categories(entity, admin):
    """Express onboarding placements at a super agent: agents (its owner / administrators) or field assistants (its agents)."""
    p = getattr(entity, "super_agent_profile", None)
    if p is None:
        return None
    if admin is not None and is_superagent_admin(admin, p):
        return [{"value": "NETWORK_AGENT", "title": "Agent", "hint": "Onboards businesses for your network; approve them once their checks and wallet are done", "employee": False},
                {"value": "EMPLOYEE", "title": "Office staff", "hint": "Works in your super agent's office", "employee": True}]
    if admin is not None and express_entity_for(admin) == entity:
        return [{"value": "FIELD_ASSISTANT", "title": "Field assistant", "hint": "Helps you onboard businesses and counts stock", "employee": False}]
    return []


def express_place(onb, user, admin):
    """Placement for NETWORK_AGENT / FIELD_ASSISTANT at confirm time (inside the express transaction)."""
    p = onb.entity.super_agent_profile
    if onb.category == "NETWORK_AGENT":
        if not is_superagent_admin(admin, p):
            raise NetworkError("Only the super agent's owner or administrator adds agents")
        if p.status != SAStatus.APPROVED:
            raise NetworkError("Your super agent isn't approved yet")
        return add_agent(admin, {"user": str(user.pk)}, profile=p)
    am = agent_membership(admin)
    if am.super_agent_id != p.id:
        raise NetworkError("You can only hire into your own network")
    return _hire(am, user, admin)


def express_problem(entity, user, category):
    if category == "NETWORK_AGENT":
        return join_problem(user, Role.AGENT)
    if category == "FIELD_ASSISTANT":
        return join_problem(user, Role.FIELD_ASSISTANT)
    return None


# ---------------------------------------------------------------- businesses the network brings in

def _distance_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return int(2 * r * math.asin(math.sqrt(a)))


def _entity_point(entity):
    try:
        from entitylocations.models import Locations

        loc = Locations.objects.filter(entity=entity).first()
        return (loc.point.y, loc.point.x) if loc and loc.point else None
    except Exception:  # noqa: BLE001
        return None


def _duplicate_flags(entity):
    """Signs the business already exists on WaziPOS (owner / phone / location)."""
    from authentication.models import Entities

    flags = []
    owner = entity.owner
    others = Entities.objects.exclude(pk=entity.pk)
    if owner is not None and owner.identifier_number:
        n = others.filter(owner__identifier_number=owner.identifier_number, entity_type=entity.entity_type).count()
        if n:
            flags.append(f"The owner already has {n} business(es) of this type")
    if entity.phone and others.filter(phone=entity.phone).exists():
        flags.append("Another business has the same phone")
    point = _entity_point(entity)
    if point:
        try:
            from django.contrib.gis.geos import Point
            from django.contrib.gis.measure import D

            from entitylocations.models import Locations

            near = Locations.objects.filter(point__distance_lte=(Point(point[1], point[0], srid=4326), D(m=25))).exclude(entity=entity)
            if near.filter(entity__entity_type=entity.entity_type).exists():
                flags.append("A business of the same type is within 25 m")
        except Exception as e:  # noqa: BLE001
            log.info("Proximity check skipped for %s: %s", entity.pk, e)
    return flags


def attribute(entity, agent, source="AGENT", checkin=None):
    """Record that `agent` brought `entity` in (once). Flags duplicates, own business and a far / missing check-in."""
    from authentication.utils.agents import is_own_shop

    if entity is None or agent is None or hasattr(entity, "network"):
        return getattr(entity, "network", None)
    m = agent_role_membership(agent)
    if m is None or not chain_active(m):  # only a working agent (under an approved super agent) brings businesses in
        return None
    flags = _duplicate_flags(entity)
    if is_own_shop(agent, entity):
        flags.append("The agent's own business (conflict of interest)")
    lat = lng = dist = None
    if source == "AGENT":
        try:
            lat, lng = float((checkin or {}).get("lat")), float((checkin or {}).get("lng"))
        except (TypeError, ValueError):
            lat = lng = None
        point = _entity_point(entity)
        if lat is None:
            flags.append("No check-in at the premises")
        elif point is not None:  # no pin on the business (optional for its type): nothing to compare
            dist = _distance_m(lat, lng, point[0], point[1])
            if dist > int(_setting("network.checkin_radius_m")):
                flags.append(f"Check-in {dist} m from the business pin")
    en = nm.EntityNetwork.objects.create(
        entity=entity, agent=agent, super_agent=m.super_agent, onboarded_at=timezone.now(), source=source,
        checkin_lat=lat, checkin_lng=lng, checkin_distance_m=dist, flags=flags,
    )
    owner_phone = getattr(entity.owner, "phone", None)
    if owner_phone:
        nm.Leads.objects.filter(agent=agent, phone__in=[owner_phone, entity.phone or ""]).exclude(stage=nm.Leads.Stage.SIGNED).update(
            stage=nm.Leads.Stage.SIGNED, entity=entity)
    if flags:
        _notify(_platform_admins(), f"Network business flagged: {entity.title}", flags + ["Review it under Admin → Agent network."])
    return en


# Set while an agent opens a business themselves (authentication.utils.agents.create_entity): that
# path records the attribution with the agent's check-in, so the REFERRAL hook stays out of it.
AGENT_CREATING = contextvars.ContextVar("network_agent_creating", default=False)


def on_entity_created(entity):
    """create_local_entity hook: a business opened by someone an agent signed up (their link) is the agent's (REFERRAL)."""
    if AGENT_CREATING.get():
        return None
    owner = entity.owner
    agent = getattr(owner, "creating_agent", None) if owner is not None else None
    if agent is None or not agent.is_active or str(entity.entity_type) == SUPER_AGENT_TYPE or not agent_chain_active(agent):
        return None
    if not entity.agent_id:
        type(entity).objects.filter(pk=entity.pk).update(agent=agent)
        entity.agent = agent
    return attribute(entity, agent, source="REFERRAL")


def set_referral(user, data):
    """
    SetMyReferral {agent}: the person signed up through an agent's link (?agent=<id>). The agent is
    kept on the account (first one wins), and businesses they opened in the last 7 days that no
    agent has yet become the agent's (REFERRAL). Never the agent's own account.
    """
    from authentication.models import Agents, Entities

    aid = str(data.get("agent") or "").strip()
    agent = Agents.objects.filter(pk=aid, is_active=True).select_related("user").first() if aid else None
    if agent is None and str(data.get("agent_phone") or "").strip():
        # The app on phones has no link to read: the person types the phone number of the agent who helped them.
        found = _find_user({"phone": data.get("agent_phone")})
        agent = Agents.objects.filter(user=found, is_active=True).select_related("user").first() if found else None
    if agent is None:
        return {"linked": False}
    m = agent_role_membership(agent)
    if not chain_active(m) or agent.user_id == user.pk or live_membership(user) is not None:
        return {"linked": False}
    if user.creating_agent_id and user.creating_agent_id != agent.pk:
        return {"linked": False}
    if not user.creating_agent_id:
        type(user).objects.filter(pk=user.pk).update(creating_agent=agent)
        user.creating_agent = agent
    since = timezone.now() - timedelta(days=7)
    n = 0
    for e in Entities.objects.filter(owner=user, network__isnull=True).exclude(entity_type=SUPER_AGENT_TYPE):
        created = getattr(e, "created", None) or getattr(e, "created_at", None)
        if created is not None and created < since:
            continue
        if not e.agent_id:
            Entities.objects.filter(pk=e.pk).update(agent=agent)
            e.agent = agent
        if attribute(e, agent, source="REFERRAL") is not None:
            n += 1
    return {"linked": True, "businesses": n}


def clear_flags(admin, data):
    en = nm.EntityNetwork.objects.filter(id=str(data.get("entity_network") or "")).first()
    if en is None:
        raise NetworkError("Not found")
    en.flags, en.flags_cleared_by = [], admin
    en.note = str(data.get("note") or "Flags cleared")[:300]
    en.save(update_fields=["flags", "flags_cleared_by", "note", "updated"])
    return en


def entity_network_out(en):
    e = en.entity
    return {
        "id": str(en.id), "entity": str(e.id), "title": e.title, "entity_type": e.entity_type, "status": en.status,
        "status_label": en.get_status_display(), "agent": _name(en.agent.user) if en.agent.user_id else "",
        "super_agent": en.super_agent.entity.title, "onboarded_at": en.onboarded_at.isoformat(),
        "activated_at": en.activated_at.isoformat() if en.activated_at else None,
        "retained_at": en.retained_at.isoformat() if en.retained_at else None,
        "flags": en.flags or [], "source": en.source, "starter_tokens": str(en.starter_tokens),
        "checkin_distance_m": en.checkin_distance_m,
        "agent_id": str(en.agent_id), "agent_working": agent_chain_active(en.agent),
        "onboarded_by": _name(en.onboarded_by.user) if en.onboarded_by_id and en.onboarded_by.user_id else None,
        "moved_at": en.moved_at.isoformat() if en.moved_at else None,
    }


# ---------------------------------------------------------------- terms, KRA PIN, leaving

def terms_current(m):
    from network.terms import TERMS_VERSION

    return bool(m is not None and m.terms_version == TERMS_VERSION)


def accept_terms(user, data):
    """AcceptNetworkTerms {version}: the person accepts the terms of their (pending or live) role."""
    from network.terms import TERMS_VERSION

    m = live_membership(user)
    if m is None or m.role == Role.SUPER_AGENT:
        raise NetworkError("You have no agent or field assistant role to accept terms for")
    if str(data.get("version") or "") != TERMS_VERSION:
        raise NetworkError("The terms changed while you were reading: open them again")
    m.terms_version, m.terms_accepted_at = TERMS_VERSION, timezone.now()
    m.save(update_fields=["terms_version", "terms_accepted_at", "updated"])
    activate_if_ready(m)
    if m.status == MStatus.SUSPENDED and m.note == TERMS_NOTE:
        try:
            apply_member_status(m, MStatus.ACTIVE)
        except NetworkError:
            pass  # something else is missing: My network shows what
    return m


KRA_PIN_RE = re.compile(r"^[AP]\d{9}[A-Z]$")


def set_kra_pin(user, data):
    """SetMyKraPin {kra_pin}: printed on withholding tax certificates."""
    m = live_membership(user)
    if m is None or m.role == Role.SUPER_AGENT:
        raise NetworkError("Only agents and field assistants add a KRA PIN here (super agents: on the super agent)")
    pin = str(data.get("kra_pin") or "").strip().upper()
    if not KRA_PIN_RE.match(pin):
        raise NetworkError("Enter a valid KRA PIN, e.g. A012345678Z")
    m.kra_pin = pin
    m.save(update_fields=["kra_pin", "updated"])
    return m


def leave_network(user, data):
    """LeaveNetwork {note?}: an agent or field assistant leaves (an agent's field assistants end with them)."""
    m = live_membership(user)
    if m is None:
        raise NetworkError("You have no network role")
    if m.role == Role.SUPER_AGENT:
        raise NetworkError("A super agent's owner can't leave from here: talk to WaziPOS")
    note = str(data.get("note") or "").strip()[:250]
    sa, agent = m.super_agent, m.agent
    apply_member_status(m, MStatus.ENDED, f"Left: {note}" if note else "Left the network", notify=False)
    told = list(_superagent_admins(sa))
    if m.role == Role.FIELD_ASSISTANT and agent is not None and agent.user_id:
        told.append(agent.user)
    _notify(told, f"{_name(user)} left the network ({m.get_role_display().lower()})", [note or "No reason given."])
    return m


def _superagent_admins(p):
    """The owner, administrator and SuperAgentSuperAdmin role holders of a super agent."""
    from authentication.models import Users

    e = p.entity
    ids = {x for x in (e.owner_id, getattr(e, "administrator_id", None)) if x}
    from employees.models import Employees

    holders = set(Users.objects.filter(roles__value=SUPER_AGENT_ADMIN_ROLE, roles__entity=e).values_list("pk", flat=True))
    # Role holders who left the office (no longer active staff) are no longer administrators.
    ids |= holders & set(Employees.objects.filter(entity=e, is_active="true").values_list("user_id", flat=True))
    return list(Users.objects.filter(pk__in=ids))


# ---------------------------------------------------------------- moving businesses between agents

def _move_stock_takes(entity_ids, src_agent, dst_agent):
    """Open stock takes of moved businesses go to the new agent; the old agent's field assistants
    come off the ones not started (counting ones keep whoever is counting)."""
    from stocktakes import models as sm

    S = sm.StockTakes.Status
    qs = sm.StockTakes.objects.filter(entity_id__in=entity_ids, agent=src_agent, status__in=[S.SCHEDULED, S.COUNTING])
    scheduled = list(qs.filter(status=S.SCHEDULED).values_list("pk", flat=True))
    qs.update(agent=dst_agent)
    sm.StockTakeAssignments.objects.filter(stock_take_id__in=scheduled, days_worked=0).exclude(onboarder__agent=dst_agent).delete()


def move_businesses(sa_admin, data):
    """
    MoveBusinesses {from_agent (membership), to_agent (membership), businesses?: [entity ids], note?}: the
    super agent hands an agent's businesses (all of them when none are picked) to another of its working
    agents. The new agent earns the usage share from now on; bounties not yet earned are not paid on a
    moved business. Open leads go with them.
    """
    from authentication.models import Entities

    p = _approved_profile_for(sa_admin)
    src = nm.NetworkMembership.objects.select_related("agent__user").filter(
        id=str(data.get("from_agent") or ""), role=Role.AGENT, super_agent=p).first()
    dst = nm.NetworkMembership.objects.select_related("agent__user", "super_agent__entity").filter(
        id=str(data.get("to_agent") or ""), role=Role.AGENT, super_agent=p).first()
    if src is None or dst is None:
        raise NetworkError("Pick two agents of your network")
    if src.agent_id == dst.agent_id:
        raise NetworkError("Pick a different agent to move them to")
    problem = chain_problem(dst)
    if problem:
        raise NetworkError(f"{_name(dst.user)} can't take businesses: {problem[0].lower()}{problem[1:]}")
    qs = nm.EntityNetwork.objects.filter(agent=src.agent, super_agent=p).exclude(status=nm.EntityNetwork.Status.CLAWED_BACK)
    picked = [str(x) for x in (data.get("businesses") or []) if x]
    if picked:
        qs = qs.filter(entity_id__in=picked)
    rows = list(qs.select_related("entity"))
    if not rows:
        raise NetworkError("No businesses to move")
    note = str(data.get("note") or "").strip()[:250]
    now = timezone.now()
    with transaction.atomic():
        for en in rows:
            if en.onboarded_by_id is None:
                en.onboarded_by_id = en.agent_id
            en.agent_id, en.moved_at = dst.agent_id, now
            en.save(update_fields=["agent", "onboarded_by", "moved_at", "updated"])
            nm.BusinessMoves.objects.create(entity_network=en, from_agent=src.agent, to_agent=dst.agent, moved_by=sa_admin, note=note)
        Entities.objects.filter(pk__in=[en.entity_id for en in rows], agent=src.agent).update(agent=dst.agent)
        nm.Leads.objects.filter(agent=src.agent, entity_id__in=[en.entity_id for en in rows]).update(agent=dst.agent)
        _move_stock_takes([en.entity_id for en in rows], src.agent, dst.agent)
    titles = ", ".join(en.entity.title for en in rows[:5]) + (f" and {len(rows) - 5} more" if len(rows) > 5 else "")
    _notify([dst.user], f"{len(rows)} business(es) moved to you", [titles, "Support them from your agent desk; you earn their usage share from today."])
    if src.status != MStatus.ENDED:
        _notify([src.user], f"{len(rows)} business(es) moved to {_name(dst.user)}", [titles] + ([note] if note else []))
    return {"moved": len(rows)}


# ---------------------------------------------------------------- leads

def save_lead(agent_user, data):
    """SaveLead {lead?, business_name, phone, contact_name?, entity_type?, town?, lat?, lng?, stage?, notes?}."""
    am = agent_membership(agent_user)
    today = timezone.localdate()
    lead = None
    if data.get("lead"):
        lead = nm.Leads.objects.filter(id=str(data["lead"]), agent=am.agent).first()
        if lead is None:
            raise NetworkError("Lead not found")
    phone = str(data.get("phone") or (lead.phone if lead else "")).strip()
    name = " ".join(str(data.get("business_name") or (lead.business_name if lead else "")).split())
    if not name or not phone:
        raise NetworkError("Enter the business name and phone")
    if lead is None:
        taken = nm.Leads.objects.filter(phone=phone, locked_until__gte=today).exclude(agent=am.agent).exclude(stage=nm.Leads.Stage.LOST).first()
        if taken is not None:
            raise NetworkError(f"Another agent registered this business; it's theirs until {taken.locked_until:%d %b %Y}")
        from authentication.models import Entities

        if Entities.objects.filter(Q(phone=phone) | Q(owner__phone=phone)).exists():
            raise NetworkError("A business with this phone is already on WaziPOS")
        lead = nm.Leads(agent=am.agent, phone=phone, locked_until=today + timedelta(days=int(_setting("network.lead_lock_days"))))
    lead.business_name = name[:200]
    for f in ("contact_name", "entity_type", "town", "notes"):
        if data.get(f) is not None:
            setattr(lead, f, str(data[f]).strip())
    for f in ("lat", "lng"):
        if data.get(f) not in (None, ""):
            try:
                setattr(lead, f, float(data[f]))
            except (TypeError, ValueError):
                pass
    stage = str(data.get("stage") or "").upper()
    if stage in nm.Leads.Stage.values and stage != nm.Leads.Stage.SIGNED:
        lead.stage = stage
    lead.save()
    return lead


def lead_out(l):
    return {"id": str(l.id), "business_name": l.business_name, "contact_name": l.contact_name, "phone": l.phone,
            "entity_type": l.entity_type, "town": l.town, "lat": l.lat, "lng": l.lng, "stage": l.stage,
            "stage_label": l.get_stage_display(), "locked_until": l.locked_until.isoformat(),
            "entity": str(l.entity_id) if l.entity_id else None, "notes": l.notes, "updated": l.updated.isoformat()}


# ---------------------------------------------------------------- support

def _network_entities_for(user):
    """Businesses this agent / field assistant supports."""
    m = live_membership(user)
    if m is None or m.role == Role.SUPER_AGENT or not chain_active(m):
        return nm.EntityNetwork.objects.none()
    return nm.EntityNetwork.objects.filter(agent=m.agent)


def log_support(user, data):
    en = _network_entities_for(user).filter(entity_id=str(data.get("entity") or "")).select_related("entity").first()
    if en is None:
        raise NetworkError("Pick one of your network's businesses")
    kind = str(data.get("kind") or "VISIT").upper()
    if kind not in nm.SupportVisits.Kind.values:
        kind = "VISIT"
    return nm.SupportVisits.objects.create(entity=en.entity, by=user, kind=kind, notes=str(data.get("notes") or "").strip()[:2000])


def rate_support(user, data):
    from billing.services import is_entity_admin

    v = nm.SupportVisits.objects.select_related("entity").filter(id=str(data.get("visit") or "")).first()
    if v is None or not is_entity_admin(user, v.entity):
        raise NetworkError("Only the business's admin can rate its support")
    try:
        rating = int(data.get("rating"))
    except (TypeError, ValueError):
        rating = 0
    if not 1 <= rating <= 5:
        raise NetworkError("Rate from 1 to 5")
    v.rating, v.rated_by = rating, user
    v.save(update_fields=["rating", "rated_by"])
    return v


def support_out(v):
    return {"id": str(v.id), "entity": str(v.entity_id), "entity_title": v.entity.title, "by": _name(v.by), "kind": v.kind,
            "kind_label": v.get_kind_display(), "notes": v.notes, "rating": v.rating, "created": v.created.isoformat()}


# ---------------------------------------------------------------- starter tokens

def give_starter_tokens(agent_user, data):
    """GiveStarterTokens {entity, tokens}: WaziPOS-funded welcome tokens for a new network business (within the cap and budget)."""
    from billing.models import TokenLedger
    from billing.services import add_lot, wallet_for

    from network.earnings import budget_left

    am = agent_membership(agent_user)
    en = nm.EntityNetwork.objects.select_related("entity").filter(agent=am.agent, entity_id=str(data.get("entity") or "")).first()
    if en is None:
        raise NetworkError("Pick one of your businesses")
    if en.flags:
        raise NetworkError("This business is flagged for review: no starter tokens until WaziPOS clears it")
    try:
        tokens = Decimal(str(data.get("tokens"))).quantize(Decimal("1"))
    except Exception:  # noqa: BLE001
        raise NetworkError("Enter the tokens")
    cap = Decimal(int(_setting("network.starter_tokens_max")))
    if tokens <= 0 or en.starter_tokens + tokens > cap:
        raise NetworkError(f"At most {cap:,.0f} starter tokens per business ({en.starter_tokens:,.0f} given)")
    if budget_left() < tokens:
        raise NetworkError("This month's WaziPOS starter budget is used up. Try next month.")
    key = f"STARTER:{en.entity_id}:{en.starter_tokens + tokens}"
    with transaction.atomic():
        w = wallet_for(en.entity, lock=True)
        w.balance = w.balance + tokens
        w.save(update_fields=["balance", "updated"])
        TokenLedger.objects.create(wallet=w, entity=en.entity, kind=TokenLedger.Kind.BONUS, meter="STARTER", tokens=tokens,
                                   list_tokens=0, balance_after=w.balance, reference=f"starter:{am.agent_id}", idem_key=key,
                                   note=f"Starter tokens from your agent {_name(agent_user)}", created_by=agent_user)
        add_lot(w, tokens)
        en.starter_tokens = en.starter_tokens + tokens
        en.save(update_fields=["starter_tokens", "updated"])
    return en


# ---------------------------------------------------------------- WaziPOS admins: super agents changing hands

def _profile(data, key="super_agent"):
    p = nm.SuperAgentProfile.objects.select_related("entity__owner").filter(id=str(data.get(key) or "")).first()
    if p is None:
        raise NetworkError("Super agent not found")
    return p


def _target_profile(data, source):
    target = _profile(data, "to_super_agent") if data.get("to_super_agent") else house_super_agent()
    if target is None:
        raise NetworkError("Pick the super agent to move them to")
    if target.pk == source.pk:
        raise NetworkError("Pick a different super agent")
    if target.status != SAStatus.APPROVED:
        raise NetworkError(f"{target.entity.title} isn't approved")
    return target


def _move_agent(m, target):
    """An agent (with their field assistants and businesses) joins another super agent, keeping their history."""
    from authentication.models import Agents

    nm.NetworkMembership.objects.filter(pk=m.pk).update(super_agent=target)
    nm.NetworkMembership.objects.filter(agent=m.agent, role=Role.FIELD_ASSISTANT).exclude(status=MStatus.ENDED).update(super_agent=target)
    Agents.objects.filter(pk=m.agent_id).update(entity=target.entity)
    return nm.EntityNetwork.objects.filter(agent=m.agent).update(super_agent=target)


def transfer_agent(admin, data):
    """TransferAgent {membership, to_super_agent, note?}: an agent moves to another super agent with their
    field assistants and businesses (history, tier and earnings stay theirs). WaziPOS decides, so no poaching."""
    m = nm.NetworkMembership.objects.select_related("user", "agent", "super_agent__entity").filter(
        id=str(data.get("membership") or ""), role=Role.AGENT).exclude(status=MStatus.ENDED).first()
    if m is None:
        raise NetworkError("Agent not found")
    source = m.super_agent
    target = _target_profile(data, source)
    with transaction.atomic():
        n = _move_agent(m, target)
    note = str(data.get("note") or "").strip()[:250]
    _notify([m.user], f"You are now with {target.entity.title}", [f"WaziPOS moved you from {source.entity.title}, with your field assistants and businesses."] + ([note] if note else []))
    _notify(_superagent_admins(source), f"{_name(m.user)} moved to another super agent", [f"WaziPOS moved them and {n} business(es) to {target.entity.title}."] + ([note] if note else []))
    _notify(_superagent_admins(target), f"{_name(m.user)} joined your network", [f"Moved from {source.entity.title} by WaziPOS, with {n} business(es)."] + ([note] if note else []))
    return m


def close_super_agent(admin, data):
    """CloseSuperAgent {super_agent, to_super_agent? (default the house), note}: every agent, field assistant
    and business moves to another super agent; this one is CLOSED (its earned override is still paid out)."""
    p = _profile(data)
    if p.is_house:
        raise NetworkError("The house super agent can't be closed")
    if p.status == SAStatus.CLOSED:
        raise NetworkError("Already closed")
    note = str(data.get("note") or "").strip()
    if not note:
        raise NetworkError("Say why it is closing")
    target = _target_profile(data, p)
    agents = list(p.members.filter(role=Role.AGENT).exclude(status=MStatus.ENDED).select_related("user", "agent"))
    with transaction.atomic():
        moved = sum(_move_agent(m, target) for m in agents)
        # Businesses of agents who already left come along too (the new super agent moves them to its agents).
        moved += nm.EntityNetwork.objects.filter(super_agent=p).update(super_agent=target)
        for m in p.members.filter(role=Role.SUPER_AGENT).exclude(status=MStatus.ENDED):
            _end(m, f"Super agent closed: {note}")
        p.status, p.reviewed_by, p.reviewed_at, p.review_note = SAStatus.CLOSED, admin, timezone.now(), note[:500]
        p.save(update_fields=["status", "reviewed_by", "reviewed_at", "review_note", "updated"])
    _notify(_superagent_admins(p), f"{p.entity.title} is closed", [note, f"Its agents and businesses moved to {target.entity.title}. Override already earned is still paid."], sms=True)
    _notify([m.user for m in agents], f"You are now with {target.entity.title}", [f"{p.entity.title} closed; WaziPOS moved you with your field assistants and businesses."])
    _notify(_superagent_admins(target), f"{len(agents)} agent(s) joined your network", [f"From {p.entity.title}, which closed, with {moved} business(es)."])
    return p


def change_super_agent_owner(admin, data):
    """ChangeSuperAgentOwner {super_agent, user, note}: a new owner (identity done, no other network role). The
    old owner's collection wallet is disconnected (wallets are owner-held): the new owner opens one."""
    from authentication.models import Entities

    p = _profile(data)
    if p.status == SAStatus.CLOSED:
        raise NetworkError("It's closed")
    new = _find_user(data)
    if new is None:
        raise NetworkError("No WaziPOS user with that phone or ID")
    old = p.entity.owner
    if old is not None and old.pk == new.pk:
        raise NetworkError("They already own it")
    note = str(data.get("note") or "").strip()
    if not note:
        raise NetworkError("Say why the owner is changing")
    current = live_membership(new)
    if current is not None and not (current.role == Role.SUPER_AGENT and current.super_agent_id == p.pk):
        raise NetworkError(f"{_name(new)} is already {current.get_role_display().lower()} in {current.super_agent.entity.title}")
    if current is None:
        problem = join_problem(new, Role.SUPER_AGENT)
        if problem:
            raise NetworkError(problem)
    missing = identity_missing(new, None)
    if missing:
        raise NetworkError("The new owner hasn't finished their identity checks", missing)
    with transaction.atomic():
        fields = {"owner": new}
        if p.entity.administrator_id in (None, getattr(old, "pk", None)):
            fields["administrator"] = new
        Entities.objects.filter(pk=p.entity_id).update(**fields)
        p.entity.refresh_from_db()
        if old is not None:
            for m in nm.NetworkMembership.objects.filter(user=old, super_agent=p, role=Role.SUPER_AGENT).exclude(status=MStatus.ENDED):
                _end(m, f"No longer the owner: {note}")
            try:
                from authentication.models import Roles

                old.roles.remove(*Roles.objects.filter(entity=p.entity, value=SUPER_AGENT_ADMIN_ROLE))
            except Exception as e:  # noqa: BLE001
                log.warning("Old owner's role not removed: %s", e)
        if current is None:
            nm.NetworkMembership.objects.create(user=new, role=Role.SUPER_AGENT, super_agent=p, status=MStatus.ACTIVE,
                                                added_by=admin, approved_by=admin, approved_at=timezone.now())
        try:
            from authentication.utils.utils import create_super_admin_role

            create_super_admin_role(p.entity)
        except Exception as e:  # noqa: BLE001
            log.warning("New owner's role not added: %s", e)
    try:
        from payments.utils.entity_wallets import disconnect_foreign_wallets

        disconnect_foreign_wallets(p.entity)
    except Exception as e:  # noqa: BLE001
        log.warning("Wallet not disconnected after owner change: %s", e)
    _notify([new], f"You now own {p.entity.title}", ["Open its collection wallet (Profile → Business wallet): the super agent's override is paid into it.", note], sms=True)
    if old is not None:
        _notify([old], f"You no longer own {p.entity.title}", [note], sms=True)
    return p


def set_super_agent_vat(admin, data):
    """SetSuperAgentVat {super_agent, vat_registered}: VAT is added to its commission from the next payout."""
    p = _profile(data)
    p.vat_registered = str(data.get("vat_registered")).lower() in ("true", "1", "yes")
    p.save(update_fields=["vat_registered", "updated"])
    return p


# ---------------------------------------------------------------- disputes

def dispute_out(d):
    url = None
    if d.attachment:
        try:
            url = d.attachment.url  # a signed link that expires (network/storage.py)
        except Exception:  # noqa: BLE001
            url = None
    return {"attachment_url": url, "id": str(d.id), "kind": d.kind, "kind_label": d.get_kind_display(), "status": d.status, "status_label": d.get_status_display(),
            "details": d.details, "resolution": d.resolution, "raised_by": _name(d.raised_by), "raised_by_phone": d.raised_by.phone,
            "super_agent": d.super_agent.entity.title if d.super_agent_id else None,
            "entity": d.entity.title if d.entity_id else None, "earning": str(d.earning_id) if d.earning_id else None,
            "earning_label": f"{d.earning.get_kind_display()} {d.earning.amount}" if d.earning_id else None,
            "created": d.created.isoformat(), "resolved_at": d.resolved_at.isoformat() if d.resolved_at else None}


def raise_dispute(user, data, files=None):
    """RaiseDispute {kind, details, earning?, entity?} (+ file attachment, a photo or PDF): anyone with a network role (or who had one)."""
    m = live_membership(user) or nm.NetworkMembership.objects.filter(user=user).order_by("-created").first()
    p = my_super_agent(user)
    if m is None and p is None:
        raise NetworkError("Only people in the agent network can raise a dispute here")
    kind = str(data.get("kind") or "OTHER").upper()
    if kind not in nm.Disputes.Kind.values:
        kind = "OTHER"
    details = str(data.get("details") or "").strip()
    if len(details) < 10:
        raise NetworkError("Describe the problem (what happened, which business, which amount)")
    earning = None
    if data.get("earning"):
        earning = nm.Earnings.objects.filter(Q(user=user) | Q(super_agent=p) if p else Q(user=user), id=str(data["earning"])).first()
    from authentication.models import Entities

    entity = Entities.objects.filter(pk=str(data["entity"])).first() if data.get("entity") else None
    if nm.Disputes.objects.filter(raised_by=user, status=nm.Disputes.Status.OPEN).count() >= 10:
        raise NetworkError("You have 10 open disputes: wait for WaziPOS to answer them")
    att = (files or {}).get("attachment")
    if att is not None:
        _doc(att, "attachment", required=False)
    d = nm.Disputes.objects.create(raised_by=user, super_agent=(m.super_agent if m else p), kind=kind, earning=earning, entity=entity,
                                   details=details[:4000], attachment=att)
    _notify(_platform_admins(), f"Network dispute: {d.get_kind_display()}", [f"From {_name(user)}.", details[:300], "Answer it under Admin → Super agents → Disputes."])
    return d


def resolve_dispute(admin, data):
    """ResolveDispute {dispute, outcome: RESOLVED|REJECTED, resolution}: WaziPOS answers; the person is told."""
    d = nm.Disputes.objects.select_related("raised_by").filter(id=str(data.get("dispute") or ""), status=nm.Disputes.Status.OPEN).first()
    if d is None:
        raise NetworkError("No open dispute")
    outcome = str(data.get("outcome") or "").upper()
    if outcome not in (nm.Disputes.Status.RESOLVED, nm.Disputes.Status.REJECTED):
        raise NetworkError("Pick resolved or not upheld")
    text = str(data.get("resolution") or "").strip()
    if not text:
        raise NetworkError("Write the answer: the person is told")
    d.status, d.resolution, d.resolved_by, d.resolved_at = outcome, text[:4000], admin, timezone.now()
    d.save(update_fields=["status", "resolution", "resolved_by", "resolved_at"])
    _notify([d.raised_by], f"Your dispute: {d.get_status_display().lower()}", [text[:500]])
    return d


# ---------------------------------------------------------------- next of kin (members) and estates (WaziPOS)

def set_next_of_kin(user, data):
    """SetNextOfKin {name, phone, relationship}: who WaziPOS contacts if the member dies or can't work."""
    m = live_membership(user)
    if m is None:
        raise NetworkError("Only people in the agent network add a next of kin here")
    name = " ".join(str(data.get("name") or "").split())[:120]
    phone = str(data.get("phone") or "").strip()[:20]
    if not name or len(re.sub(r"\D", "", phone)) < 9:
        raise NetworkError("Enter their name and phone number")
    m.next_of_kin_name, m.next_of_kin_phone = name, phone
    m.next_of_kin_relationship = str(data.get("relationship") or "").strip()[:40]
    m.save(update_fields=["next_of_kin_name", "next_of_kin_phone", "next_of_kin_relationship", "updated"])
    return {"name": m.next_of_kin_name, "phone": m.next_of_kin_phone, "relationship": m.next_of_kin_relationship}


def next_of_kin_out(m):
    if m is None or not m.next_of_kin_name:
        return None
    return {"name": m.next_of_kin_name, "phone": m.next_of_kin_phone, "relationship": m.next_of_kin_relationship}


def set_estate_payout(admin, data):
    """
    PayEstate {membership, phone | id_number, note}: after a member's death or incapacity (death certificate,
    letters of administration or a medical report checked offline), their unpaid earnings go to this WaziPOS
    user's wallet. The role ends if it hasn't. Two admins (requested, then approved).
    """
    m = nm.NetworkMembership.objects.select_related("user", "super_agent__entity").filter(id=str(data.get("membership") or "")).first()
    if m is None or m.role == Role.SUPER_AGENT:
        raise NetworkError("Member not found")
    payee = _find_user({"phone": data.get("phone"), "id_number": data.get("id_number")})
    if payee is None:
        raise NetworkError("The person receiving it needs a WaziPOS account (phone or ID number not found)")
    if payee.pk == m.user_id:
        raise NetworkError("Pick the next of kin or estate administrator, not the member")
    note = str(data.get("note") or "").strip()
    if not note:
        raise NetworkError("Note the documents checked (death certificate, letters of administration, medical report)")
    with transaction.atomic():
        if m.status != MStatus.ENDED:
            _end(m, f"Ended by WaziPOS: {note}")
        m.payout_to, m.payout_to_note = payee, note[:300]
        m.save(update_fields=["payout_to", "payout_to_note", "updated"])
        nm.Earnings.objects.filter(user=m.user, status=nm.Earnings.Status.HELD).update(status=nm.Earnings.Status.PENDING, hold_reason="")
    _notify([payee], "Network earnings will be paid to you", [f"WaziPOS will pay {_name(m.user)}'s unpaid network earnings into your WaziPOS wallet.",
                                                             "Open your wallet (Profile → Wallet) if you haven't."], sms=True)
    return m


# ---------------------------------------------------------------- super agent administrators (owner only)

def _sa_admin_role(entity):
    from authentication.models import Roles

    return Roles.objects.filter(value=SUPER_AGENT_ADMIN_ROLE, entity=entity).first()


def administrators_out(p):
    from authentication.models import Users
    from employees.models import Employees

    e = p.entity
    holders = Users.objects.filter(roles__value=SUPER_AGENT_ADMIN_ROLE, roles__entity=e).exclude(pk=e.owner_id).distinct()
    active = set(Employees.objects.filter(entity=e, is_active="true").values_list("user_id", flat=True))
    out = [{"id": str(u.pk), "name": _name(u), "phone": u.phone, "is_owner": False,
            "is_business_administrator": u.pk == getattr(e, "administrator_id", None), "active": u.pk in active} for u in holders]
    owner = e.owner
    if owner is not None:
        out.insert(0, {"id": str(owner.pk), "name": _name(owner), "phone": owner.phone, "is_owner": True,
                       "is_business_administrator": owner.pk == getattr(e, "administrator_id", None), "active": True})
    return out


def _owner_profile(user):
    p = my_super_agent(user)
    if p is None or p.entity.owner_id != user.pk:
        raise NetworkError("Only the super agent's owner can change its administrators")
    if p.status == SAStatus.CLOSED:
        raise NetworkError("It's closed")
    return p


def add_administrator(owner, data):
    """AddAdministrator {user | phone | id_number}: one of the super agent's active office staff becomes an administrator
    (adds and approves agents, moves businesses). Never someone with an agent / field assistant role or another network."""
    from employees.models import Employees

    p = _owner_profile(owner)
    u = _find_user(data)
    if u is None:
        raise NetworkError("No WaziPOS user with that phone or ID")
    if not Employees.objects.filter(entity=p.entity, user=u, is_active="true").exists():
        raise NetworkError(f"Add them as office staff of {p.entity.title} first (Express staff → Office staff)")
    if live_membership(u) is not None and live_membership(u).role != Role.SUPER_AGENT:
        raise NetworkError("They are an agent or field assistant: one person holds one network role")
    other = superagent_admin_profiles(u).exclude(pk=p.pk).exclude(status=SAStatus.CLOSED)
    if other.exists():
        raise NetworkError(f"They already run {other.first().entity.title}: one network only")
    from authentication.utils.utils import create_super_admin_role

    role = _sa_admin_role(p.entity)
    if role is None:
        create_super_admin_role(p.entity)
        role = _sa_admin_role(p.entity)
    if role is None:
        raise NetworkError("The administrator role could not be set up: contact WaziPOS")
    u.roles.add(role)
    _notify([u], f"You are an administrator of {p.entity.title}", ["You can now add and approve its agents and move their businesses (My network → super agent console)."])
    return administrators_out(p)


def remove_administrator(owner, data):
    """RemoveAdministrator {user}: the owner takes the administrator role away (not from the owner or the business administrator)."""
    from authentication.models import Users

    p = _owner_profile(owner)
    u = Users.objects.filter(pk=str(data.get("user") or "")).first()
    if u is None or u.pk == p.entity.owner_id:
        raise NetworkError("Pick an administrator other than the owner")
    if u.pk == getattr(p.entity, "administrator_id", None):
        raise NetworkError("They are the business administrator: change that first (Profile → Current business)")
    role = _sa_admin_role(p.entity)
    if role is not None:
        u.roles.remove(role)
    return administrators_out(p)


# ---------------------------------------------------------------- WaziPOS admin actions: the log and two-admin approval

AA = nm.AdminActions.Status
TWO_ADMINS = {
    "CloseSuperAgent": "Close a super agent",
    "ChangeSuperAgentOwner": "Change a super agent's owner",
    "TransferAgent": "Move an agent to another super agent",
    "WriteOffDebt": "Write off what someone owes",
    "PayEstate": "Pay a member's earnings to their next of kin",
}


def _two_admin_runner(action):
    from network import earnings as en

    return {
        "CloseSuperAgent": lambda a, d: profile_out(close_super_agent(a, d)),
        "ChangeSuperAgentOwner": lambda a, d: profile_out(change_super_agent_owner(a, d)),
        "TransferAgent": lambda a, d: membership_out(transfer_agent(a, d)),
        "WriteOffDebt": lambda a, d: en.write_off(a, d),
        "PayEstate": lambda a, d: membership_out(set_estate_payout(a, d)),
    }[action]


def _clean_payload(data):
    return {k: v for k, v in dict(data).items() if k != "action" and isinstance(v, (str, int, float, bool, type(None), list, dict))}


def _summary(action, data):
    bits = [TWO_ADMINS.get(action, action)]
    for key in ("note", "reason"):
        if data.get(key):
            bits.append(str(data[key])[:150])
    if action in ("CloseSuperAgent", "ChangeSuperAgentOwner", "SetSuperAgentVat", "ReviewSuperAgent") and data.get("super_agent"):
        sa = nm.SuperAgentProfile.objects.select_related("entity").filter(id=str(data["super_agent"])).first()
        if sa:
            bits.insert(1, sa.entity.title)
    if action in ("TransferAgent", "PayEstate") and data.get("membership"):
        m = nm.NetworkMembership.objects.select_related("user").filter(id=str(data["membership"])).first()
        if m:
            bits.insert(1, _name(m.user))
    return " · ".join(bits)[:300]


def log_admin_action(admin, action, data, result=None):
    """Every change a WaziPOS admin makes in the network, kept (the log)."""
    try:
        res = result if isinstance(result, (dict, list)) else {}
        nm.AdminActions.objects.create(action=action[:40], summary=_summary(action, data), payload=_clean_payload(data), status=AA.DONE,
                                       requested_by=admin, decided_by=admin, decided_at=timezone.now(), result={"data": res} if isinstance(res, list) else res)
    except Exception as e:  # noqa: BLE001 - logging never blocks the action
        log.warning("Network admin action not logged: %s", e)


def request_two_admin_action(admin, action, data):
    """The first admin asks; nothing changes until a second admin approves (ApproveAdminAction)."""
    payload = _clean_payload(data)
    if nm.AdminActions.objects.filter(action=action, status=AA.PENDING, payload=payload).exists():
        raise NetworkError("The same request is already waiting for a second admin")
    r = nm.AdminActions.objects.create(action=action, summary=_summary(action, data), payload=payload, status=AA.PENDING, requested_by=admin)
    others = [u for u in _platform_admins() if u.pk != admin.pk]
    if not others:
        log.warning("Network action %s waits for a second WaziPOS admin, but there is none", action)
    _notify(others, f"Approve: {TWO_ADMINS[action]}", [r.summary, f"Requested by {_name(admin)}.", "Approve or reject it under Admin → Super agents → Approvals."])
    return r


def admin_action_out(r):
    return {"id": str(r.id), "action": r.action, "label": TWO_ADMINS.get(r.action, r.action), "summary": r.summary, "status": r.status,
            "status_label": r.get_status_display(), "requested_by": _name(r.requested_by) if r.requested_by_id else None,
            "requested_by_id": str(r.requested_by_id) if r.requested_by_id else None,
            "decided_by": _name(r.decided_by) if r.decided_by_id else None, "decided_at": r.decided_at.isoformat() if r.decided_at else None,
            "decision_note": r.decision_note, "created": r.created.isoformat(), "needs_second_admin": r.action in TWO_ADMINS}


def decide_admin_action(admin, data):
    """ApproveAdminAction / RejectAdminAction / CancelAdminAction {request, note?}."""
    decision = str(data.get("decision") or "").upper()
    with transaction.atomic():
        r = nm.AdminActions.objects.select_for_update().filter(id=str(data.get("request") or ""), status=AA.PENDING).first()
        if r is None:
            raise NetworkError("Nothing waiting with that id")
        note = str(data.get("note") or "").strip()[:300]
        if decision == "CANCEL":
            if r.requested_by_id != admin.pk:
                raise NetworkError("Only the admin who asked can cancel it")
            r.status = AA.CANCELLED
        elif r.requested_by_id == admin.pk:
            raise NetworkError("A second admin must decide: you asked for it")
        elif decision == "REJECT":
            if not note:
                raise NetworkError("Say why it is rejected")
            r.status = AA.REJECTED
        elif decision == "APPROVE":
            try:
                with transaction.atomic():
                    r.result = {"data": _two_admin_runner(r.action)(admin, dict(r.payload))}
                r.status = AA.DONE
            except NetworkError as e:
                r.status, r.result = AA.FAILED, {"error": e.message}
        else:
            raise NetworkError("Approve, reject or cancel")
        r.decided_by, r.decided_at, r.decision_note = admin, timezone.now(), note
        r.save(update_fields=["status", "result", "decided_by", "decided_at", "decision_note"])
    if r.requested_by_id and r.requested_by_id != admin.pk:
        _notify([r.requested_by], f"{r.get_status_display()}: {TWO_ADMINS.get(r.action, r.action)}",
                [r.summary] + ([note] if note else []) + ([r.result.get("error")] if r.status == AA.FAILED else []))
    return r
