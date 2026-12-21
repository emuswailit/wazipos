"""
Load Postal Corporation of Kenya's EMS domestic rates from Nairobi (VAT inclusive) onto its
WaziPOS courier: its post offices and one rate card (user request 2026-12-13).

Source: Posta's "EMS DOMESTIC RATES FROM NAIROBI TO ALL REGIONS" sheet, transcribed in
logistics/data/posta_ems_from_nairobi.csv (429 offices; CHEPKORIO is listed twice there).
Each office has a zone price for 0–5 kg and a charge for each additional kg or part thereof.

What it writes, for the courier only:
  offices      REUSES the courier's post offices already in WaziPOS (authentication
               postOfficesFixture: titles, postal codes, counties and map locations). Each sheet
               name is matched to them:
                 1. the same name, or a known alias (NAIROBI GPO = G.P.O NAIROBI, JKIA =
                    J.K.I. AIRPORT, N/KINANGOP = NORTH-KINANGOP, ...);
                 2. the same name without "Road / St. / P.O" words, or a close spelling
                    (SIGOMERE ~ SIGOMRE) — only when the office is in the same county, so
                    NGONG ROAD (Nairobi) never lands on NGONG (Kajiado), nor MIWANI on MIGWANI.
               Every office with the matched name is priced (some towns have several).
               Sheet offices with no match are ADDED when the sheet has their lat/lng (town-level
               pins, added 2026-12-13 for offices the fixture lacked; the courier can move them in
               its console). Ones without lat/lng are listed; --create-missing adds them unpinned
               (not offered to senders until pinned in the courier console).
  fixes        before matching, corrects the courier's existing offices listed in
               logistics/data/posta_office_fixes.csv (built 2026-12-13 from Posta's official
               "Post codes for all post offices" list and GeoNames' Kenya postcodes, CC BY 4.0):
               16 wrong postcodes (KITALE had Nanyuki's, BUSIA Maragoli's ...), two "KERICHO"
               rows that are really KABIANGA (code 20201), ~230 map pins that were placeholders
               or far from the town, and 19 counties. A row is applied only while the office still
               has the old title + code, and a pin only while it is still at the old spot, so
               anything corrected by hand in the courier console is never overwritten.
  codes        offices added from the sheet get Posta's postcode (the sheet's code column); a
               matched office with no postcode or no pin gets the sheet's (blanks only).
  rate card    "EMS domestic from Nairobi (VAT inclusive)", round_up_kg on (part kg = full kg).
               Its lines are replaced on every run: for each office, from ANY Posta office in
               Nairobi county ->
                   0–5 kg      = the sheet's total
                   over 5 kg   = the total + each_extra_kg per additional kg (rounded up)
  office fees  dispatch / pickup charge rows at 0 for every office that has none (the sheet's
               prices are all-in); existing charges are left alone.

The sheet only prices parcels sent FROM Nairobi. Other origins stay unpriced (rate_charts.gaps
lists them) until Posta's rates from other regions are loaded.

  python manage.py load_posta_ems_rates                 # finds "Postal Corporation of Kenya"
  python manage.py load_posta_ems_rates --courier <uuid>
  python manage.py load_posta_ems_rates --dry-run       # shows the matches, changes nothing
  python manage.py load_posta_ems_rates --create-missing
"""

import csv
import difflib
import re
from decimal import Decimal
from pathlib import Path

from django.contrib.gis.geos import Point
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from authentication.models import CollectionPoints, Counties, Entities
from core.kenya_geo import _county_key
from logistics.models import CourierOfficeCharge, CourierRateCard, CourierRateCardLine

DATA = Path(__file__).resolve().parents[2] / "data" / "posta_ems_from_nairobi.csv"
FIXES = Path(__file__).resolve().parents[2] / "data" / "posta_office_fixes.csv"
CARD_TITLE = "EMS domestic from Nairobi (VAT inclusive)"
BAND_KG = Decimal("5")
ORIGIN_COUNTY = "Nairobi"


def _title(name):
    """NAIROBI GPO -> Nairobi GPO; keeps short all-caps words (GPO, JKIA) and N/ S/ prefixes."""
    words = []
    for w in name.split():
        if len(w) <= 4 and w.isalpha() and w in ("GPO", "JKIA"):
            words.append(w)
        else:
            words.append("-".join(p[:1].upper() + p[1:].lower() for p in w.split("-")))
    return " ".join(words).replace("N/kinangop", "N/Kinangop").replace("S/kinangop", "S/Kinangop")


ALIASES = {
    "NAIROBI GPO": "G.P.O NAIROBI", "MOMBASA": "MOMBASA G.P.O", "JKIA": "J.K.I. AIRPORT",
    "KENYATTA HOSPITAL": "KENYATTA N.HOSPITAL", "YAYA CENTRE": "YAYA TOWERS", "TOM MBOYA": "TOM MBOYA ST.",
    "ENTERPRISE": "ENTERPRISE ROAD", "NGARA": "NGARA ROAD", "LAIKIPIA UNIVERSITY": "LAIKIPIA CAMPUS",
    "N/KINANGOP": "NORTH-KINANGOP", "S/KINANGOP": "SOUTH-KINANGOP", "NYANDIWA": "NYANDHIWA",
    "MODOGASHE": "MODO GASHE", "SUGUTA MARMAR": "SUGUTA MAR MAR",
    # spellings that differ between the sheet and WaziPOS's offices (checked by hand)
    "MLOLONGO": "MILOLONGO", "MARAGWA": "MARAGUA", "MAI MAHIU": "MAAI MAHIU", "SINGHOR": "SONGHOR",
    "SIGOMERE": "SIGOMRE", "LOKICHOGIO": "LOKICHOGGIO",
}


def _plain(name):
    return re.sub(r"[^A-Z]", "", str(name or "").upper())


def _loose(name):
    s = re.sub(r"\b(POST OFFICE|P\.?O\.?|ST\.?|STREET|ROAD|RD)\b", " ", str(name or "").upper())
    return re.sub(r"[^A-Z]", "", s)


def _near(point, lat, lng, km=0.5):
    """Is the office's pin still at (lat, lng)? ~0.0045 degrees is half a kilometre."""
    if point is None:
        return True
    return abs(point.y - float(lat)) < km / 111 and abs(point.x - float(lng)) < km / 111


def _apply_fixes(offices, counties):
    """Correct the offices in memory; returns (changed offices + their fields, skipped titles)."""
    if not FIXES.exists():
        return [], []
    by_pk = {str(o.pk): o for o in offices}
    changed, skipped = [], []
    with FIXES.open(encoding="utf-8") as f:
        for fx in csv.DictReader(f):
            o = by_pk.get(fx["pk"])
            if not o:
                continue
            if (o.title, o.code or "") != (fx["was_title"], fx["was_code"]):
                if (o.title, o.code or "") != (fx["title"], fx["code"]):
                    skipped.append(o.title)  # edited by hand since: leave it
                continue
            fields = []
            if fx["title"] != o.title:
                o.title = fx["title"]
                fields.append("title")
            if fx["code"] != (o.code or ""):
                o.code = fx["code"]
                fields.append("code")
            if fx["county"] and counties.get(_county_key(fx["county"])) and o.county_id != counties[_county_key(fx["county"])].pk:
                o.county = counties[_county_key(fx["county"])]
                fields.append("county")
            if fx["lat"] and _near(o.location, fx["was_lat"], fx["was_lng"]):
                o.location = Point(float(fx["lng"]), float(fx["lat"]), srid=4326)
                fields.append("location")
            if fields:
                changed.append((o, fields))
    return changed, skipped


def _pin(row):
    """The sheet's town-level map location for an office WaziPOS didn't have, else None."""
    lat, lng = (row.get("lat") or "").strip(), (row.get("lng") or "").strip()
    return Point(float(lng), float(lat), srid=4326) if lat and lng else None


def _match(rows, db_offices):
    """[(row, [offices])], [(sheet name, [office titles], how)], [unmatched rows]."""
    by_plain, by_loose = {}, {}
    for o in db_offices:
        by_plain.setdefault(_plain(o.title), []).append(o)
        by_loose.setdefault(_loose(o.title), []).append(o)
    loose_keys = list(by_loose)

    def same_county(offices, row):
        want = _county_key(row["county"])
        return [o for o in offices if o.county_id and _county_key(o.county.title) == want]

    matched, how, missing = [], [], []
    for r in rows:
        name = r["office"].strip().upper()
        found, way = by_plain.get(_plain(name)), "exact"
        if not found and name in ALIASES:
            found, way = by_plain.get(_plain(ALIASES[name])), "alias"
        if found:  # the same name in several counties: keep the sheet's county when it has one
            found = same_county(found, r) or found
        if not found:
            found, way = same_county(by_loose.get(_loose(name), []), r), "same name, same county"
        if not found:
            for key in difflib.get_close_matches(_loose(name), loose_keys, n=3, cutoff=0.9):
                found = same_county(by_loose[key], r)
                if found:
                    way = "close spelling, same county"
                    break
        if found:
            matched.append((r, found))
            how.append((name, sorted({o.title for o in found}), way))
        else:
            missing.append(r)
    return matched, how, missing


class Command(BaseCommand):
    help = "Load Posta EMS domestic rates from Nairobi onto the Postal Corporation of Kenya courier."

    def add_arguments(self, parser):
        parser.add_argument("--courier", help="The courier entity's id (default: find 'Postal Corporation of Kenya').")
        parser.add_argument("--dry-run", action="store_true", help="Match and report; change nothing.")
        parser.add_argument("--create-missing", action="store_true",
                            help="Add sheet offices that match nothing (no map location) instead of leaving them out.")

    def handle(self, *args, **opts):
        courier = self._courier(opts.get("courier"))
        rows = self._rows()
        counties = {_county_key(c.title): c for c in Counties.objects.all() if c.title}
        nairobi = counties.get(_county_key(ORIGIN_COUNTY))
        if not nairobi:
            raise CommandError("No 'Nairobi' county in the database")
        missing = sorted({r["county"] for r in rows if _county_key(r["county"]) not in counties})
        if missing:
            raise CommandError(f"These counties aren't in the database (check their spelling): {', '.join(missing)}")

        self.stdout.write(f"Courier: {courier.title} ({courier.pk}) — {len(rows)} offices in the sheet")
        db_offices = list(CollectionPoints.objects.filter(entity=courier, is_active=True).select_related("county"))
        fixed, skipped = _apply_fixes(db_offices, counties)
        if fixed:
            what = {}
            for _, fields in fixed:
                for fl in fields:
                    what[fl] = what.get(fl, 0) + 1
            self.stdout.write(f"Corrections to existing offices: {len(fixed)} offices — "
                              + ", ".join(f"{n} {fl}" for fl, n in sorted(what.items())))
            for o, fields in fixed:
                if "title" in fields:
                    self.stdout.write(f"  renamed -> {o.title} ({o.code})")
        if skipped:
            self.stdout.write(f"  left alone (changed by hand since): {', '.join(sorted(set(skipped)))}")
        matched, how, missing_rows = _match(rows, db_offices)
        for name, office_titles, way in how:
            if way != "exact":
                self.stdout.write(f"  {name:<22} -> {', '.join(office_titles)}  ({way})")
        pinned = [r["office"] for r in missing_rows if _pin(r)]
        bare = [r["office"] for r in missing_rows if not _pin(r)]
        self.stdout.write(f"Matched {len(rows) - len(missing_rows)} sheet offices to {sum(len(v) for _, v in matched)} WaziPOS offices.")
        if pinned:
            self.stdout.write(f"{len(pinned)} not in WaziPOS, added with the sheet's map location: {', '.join(pinned)}")
        if bare:
            self.stdout.write(f"{len(bare)} not in WaziPOS and no map location in the sheet — "
                              f"{'added unpinned' if opts.get('create_missing') else 'left out (use --create-missing)'}: {', '.join(bare)}")
        if opts.get("dry_run"):
            self.stdout.write(self.style.WARNING("Dry run: nothing changed."))
            return

        made = 0
        with transaction.atomic():
            for o, fields in fixed:
                o.save(update_fields=fields + ["updated"])
            filled = 0
            for r, found in matched:  # fill blanks only: a missing postcode or map pin from the sheet
                code, pin = (r.get("code") or "").strip(), _pin(r)
                for o in found:
                    fields = []
                    if code and not o.code:
                        o.code = code
                        fields.append("code")
                    if pin and o.location is None:
                        o.location = pin
                        fields.append("location")
                    if fields:
                        o.save(update_fields=fields + ["updated"])
                        filled += 1
            offices, priced = [], set()
            for r, found in matched:
                for o in found:
                    if o.pk not in priced:  # two sheet names never price one office twice
                        priced.add(o.pk)
                        offices.append((o, r))
            for r in missing_rows:
                pin = _pin(r)
                if pin or opts.get("create_missing"):
                    office = CollectionPoints.objects.create(
                        entity=courier, title=_title(r["office"]), code=(r.get("code") or "").strip() or None,
                        point_type=CollectionPoints.PointType.POST_OFFICE,
                        county=counties[_county_key(r["county"])], location=pin, is_active=True)
                    offices.append((office, r))
                    made += 1

            card, _ = CourierRateCard.objects.get_or_create(
                entity=courier, title=CARD_TITLE,
                defaults={"is_active": True, "round_up_kg": True,
                          "notes": "Posta EMS domestic rates from Nairobi, VAT inclusive. 0–5 kg flat; each additional kg or part thereof extra."})
            if not card.round_up_kg or not card.is_active:
                card.round_up_kg = True
                card.is_active = True
                card.save(update_fields=["round_up_kg", "is_active", "updated"])
            card.lines.all().delete()
            lines = []
            for office, r in offices:
                total, extra = Decimal(r["total_0_5kg"]), Decimal(r["each_extra_kg"])
                lines.append(CourierRateCardLine(card=card, origin_county=nairobi, destination_office=office,
                                                 min_kg=0, max_kg=BAND_KG, price=total))
                lines.append(CourierRateCardLine(card=card, origin_county=nairobi, destination_office=office,
                                                 min_kg=BAND_KG, max_kg=None, price=total, extra_per_kg=extra))
            CourierRateCardLine.objects.bulk_create(lines, batch_size=500)

            have = set(CourierOfficeCharge.objects.filter(card=card).values_list("office_id", flat=True))
            fees = [CourierOfficeCharge(card=card, office=o, dispatch_fee=0, pickup_fee=0)
                    for o in CollectionPoints.objects.filter(entity=courier, is_active=True) if o.pk not in have]
            CourierOfficeCharge.objects.bulk_create(fees, batch_size=500)

        unpinned = CollectionPoints.objects.filter(entity=courier, is_active=True, location__isnull=True).count()
        in_nairobi = CollectionPoints.objects.filter(entity=courier, is_active=True, county=nairobi).count()
        self.stdout.write(self.style.SUCCESS(
            f"Offices: {len(offices) - made} reused ({filled} given a missing postcode or pin), {made} added. Rate card '{card.title}': {len(lines)} lines, "
            f"{len(fees)} office charge rows added at 0."))
        self.stdout.write(f"Parcels can be sent from {in_nairobi} Nairobi office(s) to every office on the sheet.")
        if unpinned:
            self.stdout.write(self.style.WARNING(
                f"{unpinned} office(s) have no map location yet — they aren't offered to senders until pinned "
                "in the courier console (Offices)."))

    def _courier(self, cid):  # noqa: D401
        qs = Entities.objects.filter(entity_type="Courier")
        if cid:
            courier = qs.filter(pk=cid).first()
            if not courier:
                raise CommandError(f"No Courier business with id {cid}")
            return courier
        found = list(qs.filter(title__icontains="POSTAL CORPORATION")[:2])
        if len(found) != 1:
            raise CommandError("Couldn't find exactly one 'Postal Corporation of Kenya' courier — pass --courier <id>")
        return found[0]

    def _rows(self):
        if not DATA.exists():
            raise CommandError(f"Missing data file {DATA}")
        with DATA.open(encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        seen, out = set(), []
        for r in rows:
            key = r["office"].strip().upper()
            if key in seen:
                continue
            seen.add(key)
            out.append(r)
        return out
