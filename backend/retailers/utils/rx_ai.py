# retailers/utils/rx_ai.py — the AI drafts a prescription from its photos; a pharmacist approves it.
#
# User instruction (2026-12-12): when a client posts a prescription (to the nearest pharmacy or
# to none), or a pharmacist photographs a paper one at the counter, the AI reads it and maps it
# onto WaziPOS's drug records — generics, preparations (with their formulation), products,
# routes, frequencies — creating PrescriptionItems as a DRAFT (source AI, unverified). Only a
# pharmacist or pharmaceutical technologist (prescription_flow.is_rx_professional), at the
# prescription's pharmacy or on WaziPOS's staff, can verify and approve it; nothing is quoted,
# forwarded or ordered before (prescription_flow.mark_prescription_digitized / upsert_quote_line).
# When the AI can't do it, the prescription is marked NEEDS_HUMAN and those people are told to
# transcribe it by hand. A pharmacist can always skip the AI and type the medicines in.
#
#   1. read     Claude (core.ai.structured, Opus 5.5 with refusal fallbacks) reads every photo:
#               each medicine as written, strength, form, route, dose, frequency, days, quantity,
#               a confidence and what is unclear; plus prescriber, facility, date.
#   2. shortlist for each medicine the server lists the closest REAL records (generics by title
#               or synonym, their preparations with formulation, products of those preparations
#               or named like the brand, all routes and frequencies).
#   3. match    Claude picks only from those shortlists (ids are checked here; anything else is
#               dropped), or leaves the medicine unmatched — kept with what was written, for the
#               pharmacist to choose.
#
# Paid by WaziPOS (a prescription is a few shillings); never charged to the pharmacy or patient.

import base64
import io
import logging
import re

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .. import models

log = logging.getLogger(__name__)

MAX_IMAGES = 5
MAX_SIDE = 2000
MAX_CANDIDATES = 12

# ---------------------------------------------------------------- 1. read

READ_SYSTEM = """You read medical prescriptions photographed in Kenya (hospital, clinic and private-practice forms, often handwritten) so a pharmacy can digitize them.

Rules
- Transcribe only what is on the paper. Never add a medicine, dose or quantity that isn't written; never "correct" the prescriber.
- Expand standard abbreviations into the fields (e.g. "1 tab bd x5/7" -> dose "1 tablet", frequency "BD (twice daily)", days 5; "stat" -> frequency "STAT (once, immediately)"; "prn" -> "PRN (when required)").
- generic: the generic (INN) name when you can tell it from the written name or a well-known brand; leave empty when unsure. brand: the brand exactly as written, if a brand was written.
- quantity: the total to dispense if written, else compute it only when dose x frequency x days is unambiguous for tablets/capsules; otherwise null. quantity_unit: tablets, capsules, bottles, tubes, vials, sachets, inhalers…
- confidence per medicine: HIGH (clear), MEDIUM (readable with some doubt), LOW (a guess). unclear: what exactly a pharmacist should check.
- is_prescription false if the image is not a prescription; readable false if you cannot make out the medicines at all, with the reason in problem.
- Patient details are only for matching to the right patient; copy them as written."""

_TEXT = {"type": "string"}
_INT = {"anyOf": [{"type": "integer"}, {"type": "null"}]}

READ_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["is_prescription", "readable", "problem", "prescriber", "facility", "prescribed_on", "patient_name", "patient_age", "notes", "medicines"],
    "properties": {
        "is_prescription": {"type": "boolean"},
        "readable": {"type": "boolean"},
        "problem": _TEXT,
        "prescriber": _TEXT,
        "facility": _TEXT,
        "prescribed_on": _TEXT,
        "patient_name": _TEXT,
        "patient_age": _TEXT,
        "notes": _TEXT,
        "medicines": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["written", "generic", "brand", "strength", "formulation", "route", "dose", "frequency", "days", "quantity", "quantity_unit", "instructions", "confidence", "unclear"],
                "properties": {
                    "written": _TEXT,
                    "generic": _TEXT,
                    "brand": _TEXT,
                    "strength": _TEXT,
                    "formulation": _TEXT,
                    "route": _TEXT,
                    "dose": _TEXT,
                    "frequency": _TEXT,
                    "days": _INT,
                    "quantity": _INT,
                    "quantity_unit": _TEXT,
                    "instructions": _TEXT,
                    "confidence": {"type": "string", "enum": ["HIGH", "MEDIUM", "LOW"]},
                    "unclear": _TEXT,
                },
            },
        },
    },
}


def _image_block(field):
    """A prescription photo as an image block: downsized, JPEG, base64."""
    from PIL import Image, ImageOps

    field.open("rb")
    try:
        raw = field.read()
    finally:
        field.close()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw)))
    if img.mode not in ("RGB", "L"):
        img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=88)
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(out.getvalue()).decode()}}


def read_images(images):
    from core.ai import structured

    blocks = [_image_block(i.image) for i in images[:MAX_IMAGES]]
    blocks.append({"type": "text", "text": f"Read this prescription ({len(blocks)} photo{'s' if len(blocks) != 1 else ''}, in order)."})
    return structured(READ_SYSTEM, blocks, READ_SCHEMA, effort="high")


# ---------------------------------------------------------------- 2. shortlist

def _terms(med):
    out = []
    for raw in (med.get("generic"), med.get("brand"), med.get("written")):
        s = re.sub(r"\d+(\.\d+)?\s*(mg|g|ml|mcg|µg|iu|%|tabs?|caps?).*$", "", str(raw or ""), flags=re.I).strip(" .,-/")
        if len(s) >= 3 and s.upper() not in (t.upper() for t in out):
            out.append(s)
        first = s.split()[0] if s.split() else ""
        if len(first) >= 4 and first.upper() not in (t.upper() for t in out):
            out.append(first)
    return out[:4]


def shortlist(med, pharmacy=None):
    from drugs.models import Generics
    from products.models import Preparation, Products

    terms = _terms(med)
    if not terms:
        return {"generics": [], "preparations": [], "products": []}
    gq = Q()
    for t in terms:
        gq |= Q(title__icontains=t) | Q(synonym__icontains=t)
    generics = list(Generics.objects.filter(gq).order_by("title")[:6])
    pq = Q(generics__in=generics) if generics else Q(pk__in=[])
    for t in terms:
        pq |= Q(title__icontains=t)
    preparations = list(Preparation.objects.filter(pq).select_related("formulation").distinct().order_by("title")[:MAX_CANDIDATES])
    xq = Q(preparation__in=preparations) if preparations else Q(pk__in=[])
    for t in terms:
        xq |= Q(title__icontains=t)
    products = Products.objects.filter(xq).filter(Q(private_to__isnull=True) | Q(private_to=pharmacy) if pharmacy else Q(private_to__isnull=True))
    products = list(products.select_related("preparation").distinct().order_by("title")[:MAX_CANDIDATES])
    return {
        "generics": [{"id": str(g.pk), "title": g.title, "synonym": (g.synonym or "")[:120]} for g in generics],
        "preparations": [{"id": str(p.pk), "title": p.title, "formulation": p.formulation.title if p.formulation_id else ""} for p in preparations],
        "products": [{"id": str(p.pk), "title": p.title, "packaging": p.packaging or "", "preparation_id": str(p.preparation_id or "")} for p in products],
    }


def _routes_and_frequencies():
    from drugs.models import Frequency, Routes

    routes = [{"id": str(r.pk), "title": r.title} for r in Routes.objects.order_by("title")[:60]]
    freqs = [{"id": str(f.pk), "title": f.title, "abbreviation": f.abbreviation or "", "latin": f.latin or "", "per_day": f.numerical}
             for f in Frequency.objects.order_by("numerical", "title")[:80]]
    return routes, freqs


# ---------------------------------------------------------------- 3. match

MATCH_SYSTEM = """You match medicines read from a prescription to a Kenyan pharmacy system's drug records.

For each medicine you get what was read and a shortlist of REAL records. Choose ids only from that medicine's shortlist (routes and frequencies from the shared lists).
- preparation_id: the preparation with the same generic(s), strength and formulation. If the strength or form differs from what was written, don't pick it.
- product_id: only when a brand was written and a product of the chosen preparation (or the same brand) is in the shortlist; otherwise "".
- route_id / frequency_id: the matching entries, or "" if none fits.
- If nothing in the shortlist is the same medicine, leave preparation_id and product_id "" — the pharmacist will choose. A wrong match is worse than none.
- dose, days, quantity, instruction: carry over what was read (quantity = units to dispense, null if unknown).
- note: one short line for the pharmacist: what you were unsure of, or why nothing matched. Empty if all is clear."""

MATCH_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["items"],
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["index", "preparation_id", "product_id", "route_id", "frequency_id", "dose", "days", "quantity", "instruction", "note"],
                "properties": {
                    "index": {"type": "integer"},
                    "preparation_id": _TEXT,
                    "product_id": _TEXT,
                    "route_id": _TEXT,
                    "frequency_id": _TEXT,
                    "dose": _TEXT,
                    "days": _INT,
                    "quantity": _INT,
                    "instruction": _TEXT,
                    "note": _TEXT,
                },
            },
        }
    },
}


def match(meds, lists, routes, freqs):
    import json

    from core.ai import structured

    payload = {
        "routes": routes,
        "frequencies": freqs,
        "medicines": [{"index": i, "read": m, "shortlist": lists[i]} for i, m in enumerate(meds)],
    }
    return structured(MATCH_SYSTEM, [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}], MATCH_SCHEMA, effort="medium")


# ---------------------------------------------------------------- the whole job

def _notes(read):
    bits = []
    for label, key in (("Prescriber", "prescriber"), ("Facility", "facility"), ("Date", "prescribed_on"), ("Patient on paper", "patient_name"), ("Age on paper", "patient_age")):
        if str(read.get(key) or "").strip():
            bits.append(f"{label}: {read[key].strip()}")
    if str(read.get("notes") or "").strip():
        bits.append(read["notes"].strip())
    return "\n".join(bits)[:2000]


def _mark(prescription, status, error="", notes=None):
    fields = {"ai_extraction_status": status, "ai_extraction_error": error or None, "ai_extracted_at": timezone.now(), "updated": timezone.now()}
    if notes is not None:
        fields["ai_notes"] = notes
    models.Prescriptions.objects.filter(pk=prescription.pk).update(**fields)


def draft(prescription_id, force=False):
    """Celery: read the prescription's photos and create the AI draft. Never raises."""
    from core.ai import AIError

    before = models.Prescriptions.objects.filter(pk=prescription_id).values_list("ai_extraction_status", flat=True).first()
    claimed = models.Prescriptions.objects.filter(pk=prescription_id).exclude(ai_extraction_status="PROCESSING")
    if not force:
        claimed = claimed.filter(ai_extraction_status__in=("PENDING", "FAILED"))
    if not claimed.update(ai_extraction_status="PROCESSING", updated=timezone.now()):
        return "skipped"
    p = models.Prescriptions.objects.select_related("entity", "created_by", "owner").get(pk=prescription_id)
    if p.status != "QUEUING" or p.is_closed == "true":
        _mark(p, "COMPLETED", notes=p.ai_notes)
        return "not queuing"
    images = list(models.PrescriptionImages.objects.filter(prescription=p).order_by("created"))
    if not images:
        _mark(p, "NEEDS_HUMAN", "There is no photo to read")
        tell_needs_human(p, "There is no photo to read")
        return "no images"
    try:
        read = read_images(images)
        if not read.get("is_prescription"):
            raise _Human("The photo doesn't look like a prescription", _notes(read))
        meds = [m for m in (read.get("medicines") or []) if str(m.get("written") or m.get("generic") or m.get("brand") or "").strip()]
        if not read.get("readable") or not meds:
            raise _Human(read.get("problem") or "The medicines couldn't be read", _notes(read))
        lists = [shortlist(m, p.entity) for m in meds]
        routes, freqs = _routes_and_frequencies()
        picks = match(meds, lists, routes, freqs).get("items") or []
        made, matched, missing = _create_items(p, meds, lists, routes, freqs, picks)
    except _Human as h:
        _mark(p, "NEEDS_HUMAN", h.reason, h.notes)
        tell_needs_human(p, h.reason)
        return "needs human"
    except AIError as e:
        _mark(p, "FAILED", e.errors[0] if e.errors else e.message)
        if before != "FAILED":  # retries (retailers.tasks sweeper) don't repeat the message
            tell_needs_human(p, "The AI reader isn't available right now")
        return "failed"
    except Exception as e:  # noqa: BLE001
        log.exception("AI prescription draft failed for %s", prescription_id)
        _mark(p, "FAILED", str(e)[:300])
        if before != "FAILED":
            tell_needs_human(p, "The AI reader couldn't process it")
        return "failed"
    tell_missing_drugs(p, missing)
    if matched == 0:
        _mark(p, "NEEDS_HUMAN", "None of the medicines could be matched to WaziPOS drugs", _notes(read))
        tell_needs_human(p, "None of the medicines could be matched to WaziPOS drugs — choose them from what the AI read")
        return "needs human"
    _mark(p, "COMPLETED", notes=_notes(read))
    tell_draft_ready(p, made, matched)
    return "drafted"


class _Human(Exception):
    def __init__(self, reason, notes=""):
        super().__init__(reason)
        self.reason = reason
        self.notes = notes


def _create_items(p, meds, lists, routes, freqs, picks):
    from drugs.models import Frequency, Routes
    from products.models import Preparation, Products

    route_ids = {r["id"] for r in routes}
    freq_ids = {f["id"] for f in freqs}
    by_index = {int(x.get("index", -1)): x for x in picks}
    made = matched = 0
    missing = []  # read but not in WaziPOS's Preparations / Products
    with transaction.atomic():
        # A re-read replaces the previous AI draft that nobody has verified yet.
        models.PrescriptionItems.objects.filter(prescription=p, source="AI", is_verified="false").delete()
        for i, med in enumerate(meds):
            pick = by_index.get(i, {})
            prep_ids = {c["id"] for c in lists[i]["preparations"]}
            prod_ids = {c["id"] for c in lists[i]["products"]}
            product = Products.objects.filter(pk=pick.get("product_id")).select_related("preparation").first() if pick.get("product_id") in prod_ids else None
            preparation = Preparation.objects.filter(pk=pick.get("preparation_id")).first() if pick.get("preparation_id") in prep_ids else None
            if product and preparation is None and product.preparation_id:
                preparation = product.preparation
            same = {"product": product} if product else ({"product__isnull": True, "preparation": preparation} if preparation else None)
            if same and models.PrescriptionItems.objects.filter(prescription=p, **same).exists():
                continue  # already on the prescription (e.g. typed by the pharmacist)
            written = " ".join(str(med.get(k) or "").strip() for k in ("written",)).strip() or " ".join(
                str(med.get(k) or "") for k in ("generic", "brand", "strength")).strip()
            note = " ".join(s for s in (str(pick.get("note") or "").strip(), str(med.get("unclear") or "").strip()) if s)
            qty = pick.get("quantity") if pick.get("quantity") is not None else med.get("quantity")
            days = pick.get("days") if pick.get("days") is not None else med.get("days")
            models.PrescriptionItems.objects.create(
                prescription=p,
                entity=p.entity,
                owner=p.created_by,
                product=product,
                preparation=preparation,
                route=Routes.objects.filter(pk=pick.get("route_id")).first() if pick.get("route_id") in route_ids else None,
                frequency=Frequency.objects.filter(pk=pick.get("frequency_id")).first() if pick.get("frequency_id") in freq_ids else None,
                dose=(str(pick.get("dose") or med.get("dose") or "").strip() or None),
                days=days if isinstance(days, int) and 0 < days < 3650 else None,
                required_unit_quantity=qty if isinstance(qty, int) and 0 < qty < 100000 else 0,
                instruction=(str(pick.get("instruction") or med.get("instructions") or "").strip()[:256] or None),
                source="AI",
                ai_written=written[:255],
                ai_confidence=str(med.get("confidence") or "")[:6],
                ai_note=note[:1000],
                is_verified="false",
            )
            made += 1
            if product or preparation:
                matched += 1
            elif not (lists[i]["preparations"] or lists[i]["products"]):
                # Nothing close in Preparations / Products: ask for it to be added.
                missing.append(med)
    return made, matched, missing


# ---------------------------------------------------------------- who is told

def reviewers(p):
    """Who may approve it: its pharmacy's / hospital's / clinic's Pharmacist or Pharmaceutical
    Technologist role holders (else its admins, so they can give someone the role); with no
    pharmacy, WaziPOS staff with a verified pharmacist / pharmaceutical technologist cadre."""
    from authentication.models import Users

    from .prescription_flow import is_rx_professional, rx_role_users

    if p.entity_id:
        people = rx_role_users(p.entity)
        if people:
            return people
        from core.notify import entity_admins

        return entity_admins(p.entity)
    return [u for u in Users.objects.filter(is_staff=True, is_active=True)[:200] if is_rx_professional(u)]


def _who(p):
    return p.entity.title if p.entity_id else "WaziPOS"


def tell_draft_ready(p, made, matched):
    from core.notify import deliver_to_users

    from ..prescription_events import notify_ai_draft

    try:
        lines = [
            f"The AI has drafted a prescription for {p.patient_name}: {made} medicine{'s' if made != 1 else ''}, {matched} matched to WaziPOS drugs.",
            "A Pharmacist or Pharmaceutical Technologist must check every medicine against the photo and approve it before it can be quoted.",
            "Open Prescriptions in WaziPOS to review it.",
        ]
        deliver_to_users(reviewers(p), "Prescription draft to approve", lines, email=True, push=True,
                         data={"type": "prescription.ai_draft", "prescription": str(p.pk)})
        notify_ai_draft(p)
    except Exception:  # noqa: BLE001
        log.exception("Telling reviewers about prescription %s failed", p.pk)


def tell_needs_human(p, reason):
    from core.notify import deliver_to_users

    from ..prescription_events import _push, notify_ai_draft

    try:
        lines = [
            f"A prescription for {p.patient_name} needs transcribing by hand: {reason}.",
            "A Pharmacist or Pharmaceutical Technologist should open it in WaziPOS Prescriptions, read the photo and add the medicines.",
        ]
        # Someone has to act: SMS too (only to the pharmacy's people; WaziPOS staff get email + push).
        deliver_to_users(reviewers(p), "Prescription needs transcribing", lines, email=True, push=True,
                         sms=bool(p.entity_id) and not getattr(p.entity, "is_demo", False),
                         sms_text=f"A prescription at {_who(p)} needs transcribing by a Pharmacist or Pharmaceutical Technologist. Open WaziPOS Prescriptions.",
                         data={"type": "prescription.needs_human", "prescription": str(p.pk)})
        notify_ai_draft(p)
        if p.owner_id and p.owner_id not in {u.pk for u in reviewers(p)}:
            _push(p.owner, "Prescription received", f"A Pharmacist or Pharmaceutical Technologist at {_who(p)} will read your prescription and add the medicines.",
                  {"type": "prescription.needs_human", "prescription": str(p.pk)})
    except Exception:  # noqa: BLE001
        log.exception("Telling reviewers that prescription %s needs a human failed", p.pk)


def tell_missing_drugs(p, missing):
    """
    The AI's reading is only used to search WaziPOS's Preparations and Products. A medicine
    with nothing close (an empty shortlist) is emailed to the super admins to be added (user instruction,
    2026-12-12). Each drug is asked for at most once a week; no patient details are sent.
    """
    if not missing or getattr(p.entity, "is_demo", False):
        return
    from django.core.cache import cache

    from authentication.models import Users
    from core.notify import deliver_to_users

    try:
        rows = []
        for med in missing:
            name = " ".join(str(med.get(k) or "").strip() for k in ("generic", "brand", "strength", "formulation")).strip() \
                or str(med.get("written") or "").strip()
            key = "rx_missing_drug:" + re.sub(r"[^a-z0-9]+", "-", name.lower())[:180]
            if not name or not cache.add(key, 1, 7 * 24 * 3600):
                continue
            parts = [f"Written: {str(med.get('written') or '').strip() or '—'}"]
            for label, k in (("Generic", "generic"), ("Brand", "brand"), ("Strength", "strength"), ("Form", "formulation"), ("Route", "route")):
                if str(med.get(k) or "").strip():
                    parts.append(f"{label}: {str(med.get(k)).strip()}")
            rows.append(" · ".join(parts))
        if not rows:
            return
        admins = list(Users.objects.filter(is_superuser=True, is_active=True)[:20])
        lines = [
            f"The AI read {len(rows)} medicine{'s' if len(rows) != 1 else ''} on a prescription at {_who(p)} that "
            "WaziPOS has no Preparation or Product for. Please add {0} to the drug database so it can be matched and sold:".format(
                "it" if len(rows) == 1 else "them"),
            *rows,
            f"Prescription reference: {p.pk}. Until then the Pharmacist or Pharmaceutical Technologist picks the nearest record or transcribes it by hand.",
        ]
        deliver_to_users(admins, "Drugs to add to WaziPOS", lines, email=True)
    except Exception:  # noqa: BLE001
        log.exception("Asking for missing drugs on prescription %s failed", p.pk)


def queue(prescription):
    """Read it with the AI after the current transaction commits."""
    from retailers.tasks import draft_prescription_with_ai

    models.Prescriptions.objects.filter(pk=prescription.pk).update(ai_extraction_status="PENDING", ai_extraction_error=None)
    pk = str(prescription.pk)
    transaction.on_commit(lambda: draft_prescription_with_ai.delay(pk))


def reread(data, user):
    """A Pharmacist or Pharmaceutical Technologist asks the AI to (re)read the photos."""
    from .prescription_flow import _get_prescription, _not_editable, _why_not_digitize, can_digitize

    errors, p = _get_prescription(data)
    if errors:
        return errors, None
    if not can_digitize(user, p):
        return [_why_not_digitize(user, p)], None
    errors = _not_editable(p)
    if errors:
        return errors, None
    if p.status != "QUEUING":
        return ["It's already digitized"], None
    if p.ai_extraction_status == "PROCESSING":
        return ["The AI is reading it now — the draft will appear in a minute"], None
    if not models.PrescriptionImages.objects.filter(prescription=p).exists():
        return ["There is no photo to read"], None
    queue(p)
    p.refresh_from_db()
    return [], p
