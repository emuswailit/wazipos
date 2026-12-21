# hospitals/rx_scan.py — scan a paper prescription into a hospital prescription (AI draft).
#
# User instruction (2026-12-12): hospitals and clinics reuse the pharmacies' AI digitization.
# A patient brings a paper prescription (another facility, a handwritten ward or clinic note):
# staff photograph it into an open HospitalPrescription; the AI reads it and searches WaziPOS's
# Preparations and Products only (retailers/utils/rx_ai: read_images, shortlist, match) and adds
# the medicines as AI drafts (source AI, is_verified False). Only a pharmacist or pharmaceutical
# technologist (retailers.utils.prescription_flow.is_rx_professional) may verify, edit or approve
# them; until then:
#   - no ward doses are scheduled (hospitals.models: the post_save schedule skips unverified items;
#     verify_item schedules them), and
#   - the pharmacy can't open an order for the prescription (dispense_blocker).
# Medicines with nothing close in WaziPOS are listed in ai_notes and emailed to the super admins
# (rx_ai.tell_missing_drugs). No patient names go into messages.

import logging
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from . import models

log = logging.getLogger(__name__)

MAX_IMAGES = 5
MAX_BYTES = 12 * 1024 * 1024
STUCK_AFTER = timedelta(minutes=15)  # a read that never finished (worker down) stops blocking


def reading(p):
    return p.ai_status in ("PENDING", "PROCESSING") and p.updated and p.updated > timezone.now() - STUCK_AFTER


def _employee(user):
    from employees.models import Employees

    return Employees.objects.filter(user=user, entity=user.entity).first()


def _prescription(data, user):
    pid = str(data.get("hospital_prescription") or "").strip()
    if not pid:
        return ["Prescription ID is required"], None
    p = models.HospitalPrescription.objects.filter(pk=pid, entity=user.entity).first()
    if not p:
        return ["Prescription not found at this facility"], None
    return [], p


def _editable(p):
    if p.is_closed == "true" or p.is_dispensed == "true" or p.status in ("CLOSED", "DISPENSED", "CANCELLED"):
        return ["This prescription is closed or dispensed — start a new one"]
    return []


def can_verify(user):
    from retailers.utils.prescription_flow import is_rx_professional

    return bool(getattr(user, "entity", None)) and is_rx_professional(user, user.entity)


NOT_PHARMACIST = ("Only a Pharmacist or Pharmaceutical Technologist can verify, edit or approve scanned prescriptions. "
                  "Ask your super admin to give you the Pharmacist or Pharmaceutical Technologist role.")


def unverified(p):
    return models.HospitalPrescriptionItem.objects.filter(hospital_prescription=p, is_verified=False)


def dispense_blocker(p):
    """Why the pharmacy can't dispense this prescription yet ('' when it can)."""
    if p is None:
        return ""
    if reading(p):
        return "The AI is still reading the scanned prescription — wait a moment"
    n = unverified(p).count()
    if n:
        return f"{n} scanned medicine{'s' if n != 1 else ''} must be verified by a Pharmacist or Pharmaceutical Technologist first"
    return ""


# ---------------------------------------------------------------- scanning

def scan(data, files, user):
    """Staff photograph a paper prescription into an open prescription; the AI reads it."""
    errors, p = _prescription(data, user)
    if errors:
        return errors, None
    errors = _editable(p)
    if errors:
        return errors, None
    if reading(p):
        return ["The AI is already reading this prescription"], None
    employee = _employee(user)
    if not employee:
        return ["Only the facility's staff can scan prescriptions"], None
    images = files.getlist("images") if hasattr(files, "getlist") else []
    if not images:
        return ["Add at least one photo of the prescription"], None
    if len(images) > MAX_IMAGES:
        return [f"At most {MAX_IMAGES} photos"], None
    for f in images:
        if getattr(f, "size", 0) > MAX_BYTES:
            return ["Each photo must be under 12 MB"], None
        if not str(getattr(f, "content_type", "") or "image/").startswith("image/"):
            return ["Photos only (JPEG or PNG)"], None
    with transaction.atomic():
        models.HospitalPrescriptionImages.objects.filter(hospital_prescription=p).delete()
        for f in images:
            models.HospitalPrescriptionImages.objects.create(hospital_prescription=p, entity=p.entity, image=f, owner=user)
        models.HospitalPrescription.objects.filter(pk=p.pk).update(
            ai_status="PENDING", ai_error="", ai_scanned_by=employee, updated=timezone.now())
        pk = str(p.pk)

        def go():
            from retailers.tasks import draft_hospital_prescription_with_ai

            draft_hospital_prescription_with_ai.delay(pk)

        transaction.on_commit(go)
    p.refresh_from_db()
    return [], p


def _mark(p, status, error="", notes=None):
    fields = {"ai_status": status, "ai_error": (error or "")[:300], "ai_extracted_at": timezone.now(), "updated": timezone.now()}
    if notes is not None:
        fields["ai_notes"] = notes
    models.HospitalPrescription.objects.filter(pk=p.pk).update(**fields)


def draft(prescription_id):
    """Celery: read the photos and add the AI draft. Never raises."""
    from core.ai import AIError
    from retailers.utils import rx_ai

    claimed = models.HospitalPrescription.objects.filter(pk=prescription_id, ai_status="PENDING")  # one worker only
    if not claimed.update(ai_status="PROCESSING", updated=timezone.now()):
        return "skipped"
    p = models.HospitalPrescription.objects.select_related("entity", "ai_scanned_by", "ai_scanned_by__user").get(pk=prescription_id)
    images = list(models.HospitalPrescriptionImages.objects.filter(hospital_prescription=p).order_by("created"))
    if not images:
        _mark(p, "NEEDS_HUMAN", "There is no photo to read")
        return "no images"
    try:
        read = rx_ai.read_images(images)
        if not read.get("is_prescription"):
            _mark(p, "NEEDS_HUMAN", "The photo doesn't look like a prescription", rx_ai._notes(read))
            _tell(p, "needs_human")
            return "needs human"
        meds = [m for m in (read.get("medicines") or []) if str(m.get("written") or m.get("generic") or m.get("brand") or "").strip()]
        if not read.get("readable") or not meds:
            _mark(p, "NEEDS_HUMAN", read.get("problem") or "The medicines couldn't be read", rx_ai._notes(read))
            _tell(p, "needs_human")
            return "needs human"
        lists = [rx_ai.shortlist(m, None) for m in meds]
        routes, freqs = rx_ai._routes_and_frequencies()
        picks = rx_ai.match(meds, lists, routes, freqs).get("items") or []
        made, unmatched, missing = _create_items(p, meds, lists, routes, freqs, picks)
    except AIError as e:
        _mark(p, "FAILED", e.errors[0] if e.errors else e.message)
        _tell(p, "failed")
        return "failed"
    except Exception as e:  # noqa: BLE001
        log.exception("Hospital prescription scan failed for %s", prescription_id)
        _mark(p, "FAILED", str(e)[:300])
        _tell(p, "failed")
        return "failed"
    notes = rx_ai._notes(read)
    if unmatched:
        notes = "\n".join(filter(None, [notes, "Not found in WaziPOS — add by hand: " + "; ".join(unmatched)]))
    rx_ai.tell_missing_drugs(p, missing)
    if made == 0:
        _mark(p, "NEEDS_HUMAN", "None of the medicines could be matched to WaziPOS drugs", notes)
        _tell(p, "needs_human")
        return "needs human"
    _mark(p, "COMPLETED", notes=notes)
    _tell(p, "ready", made)
    return "drafted"


def _create_items(p, meds, lists, routes, freqs, picks):
    """AI items need a preparation (the hospital's dispensing and ward rounds work by preparation)."""
    from drugs.models import Frequency, Routes
    from products.models import Preparation, Products

    scanner = p.ai_scanned_by
    owner = scanner.user if scanner and scanner.user_id else p.owner
    route_ids = {r["id"] for r in routes}
    freq_ids = {f["id"] for f in freqs}
    by_index = {int(x.get("index", -1)): x for x in picks}
    made, unmatched, missing = 0, [], []
    with transaction.atomic():
        # A new scan replaces the earlier AI draft nobody has verified yet.
        models.HospitalPrescriptionItem.objects.filter(hospital_prescription=p, source="AI", is_verified=False).delete()
        for i, med in enumerate(meds):
            pick = by_index.get(i, {})
            written = str(med.get("written") or "").strip() or " ".join(
                str(med.get(k) or "") for k in ("generic", "brand", "strength")).strip()
            prep_ids = {c["id"] for c in lists[i]["preparations"]}
            prod_ids = {c["id"] for c in lists[i]["products"]}
            product = Products.objects.filter(pk=pick.get("product_id")).select_related("preparation").first() if pick.get("product_id") in prod_ids else None
            preparation = Preparation.objects.filter(pk=pick.get("preparation_id")).first() if pick.get("preparation_id") in prep_ids else None
            if preparation is None and product is not None and product.preparation_id:
                preparation = product.preparation
            if preparation is None:
                unmatched.append(written or "unnamed")
                if not (lists[i]["preparations"] or lists[i]["products"]):
                    missing.append(med)
                continue
            same = {"product": product} if product else {"product__isnull": True, "preparation": preparation}
            if models.HospitalPrescriptionItem.objects.filter(hospital_prescription=p, **same).exists():
                continue  # already prescribed
            days = pick.get("days") if pick.get("days") is not None else med.get("days")
            qty = pick.get("quantity") if pick.get("quantity") is not None else med.get("quantity")
            note = " ".join(s for s in (str(pick.get("note") or "").strip(), str(med.get("unclear") or "").strip()) if s)
            models.HospitalPrescriptionItem.objects.create(
                hospital_prescription=p,
                entity=p.entity,
                preparation=preparation,
                product=product,
                prescribed_by=scanner,
                created_by=scanner,
                owner=owner,
                route=Routes.objects.filter(pk=pick.get("route_id")).first() if pick.get("route_id") in route_ids else None,
                frequency=Frequency.objects.filter(pk=pick.get("frequency_id")).first() if pick.get("frequency_id") in freq_ids else None,
                dose=str(pick.get("dose") or med.get("dose") or "")[:128],
                days=days if isinstance(days, int) and 0 < days < 3650 else 0,
                required_unit_quantity=qty if isinstance(qty, int) and 0 < qty < 100000 else 0,
                instruction=(str(pick.get("instruction") or med.get("instructions") or "").strip()[:256] or None),
                source="AI",
                is_verified=False,
                ai_written=written[:255],
                ai_confidence=str(med.get("confidence") or "")[:6],
                ai_note=note[:1000],
            )
            made += 1
    return made, unmatched, missing


def _tell(p, what, made=0):
    """The facility's pharmacists (else its admins): email + push. No patient names."""
    from core.notify import deliver_to_users
    from retailers.utils.rx_ai import reviewers

    try:
        if what == "ready":
            subject = "Scanned prescription to verify"
            lines = [f"The AI has read a scanned prescription at {p.entity.title}: {made} medicine{'s' if made != 1 else ''} drafted.",
                     "A Pharmacist or Pharmaceutical Technologist must check each one against the photo and verify it. "
                     "Nothing is dispensed and no ward doses are scheduled until then.",
                     "Open Hospital → Pharmacy to review it."]
        elif what == "needs_human":
            subject = "Scanned prescription needs entering by hand"
            lines = [f"The AI couldn't read a scanned prescription at {p.entity.title}.",
                     "Open the patient's prescription in Hospital → Pharmacy, read the photo and add the drugs."]
        else:
            subject = "Scanned prescription not read"
            lines = [f"The AI reader isn't available right now for a scanned prescription at {p.entity.title}.",
                     "Scan it again in a few minutes, or add the drugs by hand."]
        people = list(reviewers(p))
        if p.ai_scanned_by_id and p.ai_scanned_by.user_id and p.ai_scanned_by.user not in people:
            people.append(p.ai_scanned_by.user)
        deliver_to_users(people, subject, lines, email=True, push=True,
                         data={"type": "hospital.prescription_scan", "prescription": str(p.pk), "status": what})
    except Exception:  # noqa: BLE001
        log.exception("Telling staff about hospital prescription scan %s failed", p.pk)


# ---------------------------------------------------------------- pharmacist review

def _item(data, user):
    iid = str(data.get("hospital_prescription_item") or "").strip()
    if not iid:
        return ["Prescription item ID is required"], None
    item = models.HospitalPrescriptionItem.objects.filter(pk=iid, entity=user.entity).select_related("hospital_prescription").first()
    if not item:
        return ["Prescription item not found"], None
    return [], item


def _verify(item, user):
    if item.is_verified:
        return
    item.is_verified = True
    item.verified_by_user = user
    item.verified_at = timezone.now()
    item.interpreted_by = _employee(user)
    item.save()
    models.schedule_administrations(item)


def verify_item(data, user):
    if not can_verify(user):
        return [NOT_PHARMACIST], None
    errors, item = _item(data, user)
    if errors:
        return errors, None
    errors = _editable(item.hospital_prescription)
    if errors:
        return errors, None
    if not item.route_id or not item.frequency_id or not str(item.dose or "").strip() or not item.days:
        return ["Edit it first: route, frequency, dose and days are needed before it can be verified"], None
    _verify(item, user)
    return [], item.hospital_prescription


def verify_all(data, user):
    if not can_verify(user):
        return [NOT_PHARMACIST], None
    errors, p = _prescription(data, user)
    if errors:
        return errors, None
    errors = _editable(p)
    if errors:
        return errors, None
    pending = list(unverified(p))
    incomplete = [i for i in pending if not i.route_id or not i.frequency_id or not str(i.dose or "").strip() or not i.days]
    if incomplete:
        names = ", ".join((i.preparation.title if i.preparation_id else i.ai_written) for i in incomplete[:5])
        return [f"Edit these first (route, frequency, dose and days are needed): {names}"], None
    with transaction.atomic():
        for item in pending:
            _verify(item, user)
    return [], p


def update_item(data, user):
    """A pharmacist corrects an AI-drafted drug; saving verifies it."""
    from drugs.models import Frequency, Preparation, Routes
    from products.models import Products

    if not can_verify(user):
        return [NOT_PHARMACIST], None
    errors, item = _item(data, user)
    if errors:
        return errors, None
    errors = _editable(item.hospital_prescription)
    if errors:
        return errors, None
    if item.is_verified:
        return ["It's already verified (its ward doses are scheduled) — remove it and add it again to change it"], None

    def pick(model, key):
        v = str(data.get(key) or "").strip()
        if not v:
            return None, False
        obj = model.objects.filter(pk=v).first()
        return obj, obj is None

    product, bad = pick(Products, "product")
    if bad:
        return ["Product not found"], None
    preparation, bad = pick(Preparation, "preparation")
    if bad:
        return ["Preparation not found"], None
    route, bad = pick(Routes, "route")
    if bad:
        return ["Route not found"], None
    frequency, bad = pick(Frequency, "frequency")
    if bad:
        return ["Frequency not found"], None
    if product is not None:
        item.product = product
        if preparation is None and product.preparation_id:
            preparation = product.preparation
    elif str(data.get("clear_product") or "").lower() == "true":
        item.product = None
    if preparation is not None:
        item.preparation = preparation
    if item.preparation_id is None:
        return ["Choose a preparation"], None
    item.route = route or item.route
    item.frequency = frequency or item.frequency
    if "dose" in data and str(data["dose"]).strip():
        item.dose = str(data["dose"]).strip()[:128]
    if "days" in data and str(data["days"]).strip():
        try:
            item.days = int(data["days"])
        except (TypeError, ValueError):
            return ["Days must be a whole number"], None
    if "instruction" in data:
        item.instruction = str(data.get("instruction") or "").strip()[:256] or None
    if not item.route_id or not item.frequency_id or not str(item.dose or "").strip() or not item.days or item.days < 1:
        return ["Route, frequency, dose and days are all needed"], None
    same = {"product": item.product} if item.product_id else {"product__isnull": True, "preparation": item.preparation}
    if models.HospitalPrescriptionItem.objects.filter(hospital_prescription=item.hospital_prescription, **same).exclude(pk=item.pk).exists():
        return ["That drug is already on this prescription"], None
    item.save()
    _verify(item, user)
    return [], item.hospital_prescription
