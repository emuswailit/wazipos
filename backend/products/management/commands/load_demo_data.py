# python manage.py load_demo_data [--create-missing [--owner <email or phone>]] [--keep-owners] [--mark --prefix Test]
#                                 [--entity <id> ...] [--only retail,hospitality,services]
#                                 [--images-dir fixtures/demo_images] [--no-images] [--no-pin] [--dry-run]
# python manage.py load_demo_data --purge [--yes]
#
# Demo data for DEMO businesses only (Entities.is_demo), so the whole app can be tried and shown
# to vendors and buyers. Data: fixtures/demo_data.json. The sandbox (core/demo.py) keeps it apart
# from real data: demo businesses are seen only in Demo mode, never trade with real businesses,
# take money only into the WaziPOS collection account (never paid on); demo products (Products.is_demo) are hidden from real businesses.
#
#   --create-missing  makes a demo business of EVERY entity type that has none ("Test Grocery",
#                     "Test Courier", "Test Bus Company"...): one per type, purposely for demos.
#   --mark            flags existing businesses whose name starts with --prefix as demo (listed
#                     first). Nothing is loaded into a business that isn't flagged.
#   --purge           deletes everything this command ever created (DemoRecord), newest first;
#                     the demo businesses themselves stay (unflag / delete them in the admin).
#
# Built through the real data structures, never raw fixtures:
#   catalogue   products.Products (+ unit ladder piece -> carton, tots for spirits, sizes / colours
#               as ProductVariant for boutiques, a product image), all is_demo; real products are
#               never reused or changed, and categories are only matched by name, never created.
#   supply chain, each tier's stock a real stock line derived from the tier above:
#               ManufacturerBatches -> DistributorReceipts (received_from the manufacturer)
#               -> WholesalerReceipts (from the distributor) -> RetailerReceipts (from the
#               wholesaler, linked to its lot). Saving a line links its SKU, sets the one SKU
#               price and writes an OPENING movement (products/skus.py, products/movements.py).
#   hospitality bars: drinks (BarInventory); restaurants: + menus, tables, kitchen stock
#               (RestaurantStock); hotels: + rooms and hotel services. Bar / kitchen stock is
#               mirrored onto stock lines like the app does (products/unify.py).
#   services    barbershops, salons, garages, car washes: settings, staff, services and
#               consumables (salons app), consumables mirrored onto stock lines.
#   types       every other type (products/management/commands/_demo_types.py): events, charities,
#               sacco matatu routes, bus routes, Wi-Fi packages, parking, hospital services,
#               rental properties, delivery fleets, super agents, churches. Publisher gets a books
#               catalogue (chain "books"), Dispensary joins the pharmacy chain.
#   location    test businesses without a map pin get one around Nairobi CBD (shops near you).
#   kenya       fixtures/demo_kenya_products.json: ~300 REAL products sold in Kenya (Open Food Facts
#               family: data ODbL, photos CC BY-SA, credit kept in each description; approximate
#               prices) join the general / drinks chains. --no-kenya leaves them out.
#   images      products, menu items and rooms get a picture: your own photo if one is in
#               --images-dir named after the item (e.g. maize-flour-2kg.jpg), else the real
#               product photo (downloaded once into fixtures/demo_images/kenya/), else a generated one.
#
# Every row created while loading is recorded (products.DemoRecord) for --purge.
# Safe to run again: whatever a business already has (same product / title) is skipped.

import io
import json
import math
import os
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.core.files.base import ContentFile
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils.text import slugify

DATA_FILE = "fixtures/demo_data.json"
# Real products sold in Kenya, with photos (scripts/build_kenya_products.py; Open Food Facts family,
# data ODbL, photos CC BY-SA). Added to the matching chains; photos cached in KENYA_IMAGES.
KENYA_FILE = "fixtures/demo_kenya_products.json"
KENYA_IMAGES = "fixtures/demo_images/kenya"
NAIROBI = (-1.2864, 36.8172)

TIERS = ("manufacturer", "distributor", "wholesaler", "retailer")
HOSPITALITY = ("Bar", "Restaurant", "Hotel")
SERVICE_TYPES = ("Barbershop", "Salon", "Garage", "CarWash")
# Sizes / colours: pieces of EACH size and colour per tier.
VARIANT_STOCK = {"manufacturer": 40, "distributor": 20, "wholesaler": 10, "retailer": 3}

# Background colours for generated pictures, by category.
PALETTE = {
    "FOODSTUFFS": ("#F59E0B", "#B45309"), "BEVERAGES": ("#06B6D4", "#0E7490"), "HOUSEHOLD": ("#8B5CF6", "#5B21B6"),
    "PERSONAL CARE": ("#EC4899", "#9D174D"), "ALCOHOLIC DRINKS": ("#B45309", "#78350F"), "MEDICINES": ("#10B981", "#047857"),
    "MEDICAL SUPPLIES": ("#14B8A6", "#0F766E"), "VETERINARY MEDICINES": ("#22C55E", "#15803D"), "AGROCHEMICALS": ("#84CC16", "#4D7C0F"),
    "SEEDS AND FEEDS": ("#A3E635", "#65A30D"), "CLOTHING AND SHOES": ("#F43F5E", "#9F1239"), "MENU": ("#F97316", "#C2410C"),
    "ROOM": ("#2A6FF3", "#1E3A8A"), "BOOKS AND STATIONERY": ("#0EA5E9", "#075985"),
}


def _description(spec):
    """Product description; real Kenyan products keep their brand, source and photo credit (CC BY-SA)."""
    if spec.get("description"):
        return spec["description"]
    if spec.get("source_url"):
        parts = [spec["title"]]
        if spec.get("brand"):
            parts.append(f"Brand: {spec['brand']}")
        if spec.get("made_in_kenya"):
            parts.append("Made in Kenya")
        parts.append("Demo product; price approximate")
        parts.append(f"{spec.get('image_credit') or 'Photo: Open Food Facts contributors, CC BY-SA'} ({spec['source_url']})")
        return ". ".join(parts)
    return f"{spec['title']} (demo product)"


def money(v):
    return Decimal(str(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def nice(v):
    """A shelf-looking price: whole shillings, to the nearest 5 above 100."""
    v = float(v)
    return money(round(v / 5) * 5 if v >= 100 else round(v))


class Command(BaseCommand):
    help = "Load demo products, stock, menus, rooms and services for the test businesses."

    def add_arguments(self, parser):
        parser.add_argument("--prefix", default="Test", help='Name prefix for --mark and --create-missing (default "Test")')
        parser.add_argument("--mark", action="store_true", help="Flag businesses whose name starts with --prefix as demo businesses")
        parser.add_argument("--purge", action="store_true", help="Delete all demo data this command created")
        parser.add_argument("--yes", action="store_true", help="Don't ask before --mark / --purge")
        parser.add_argument("--entity", action="append", default=[], help="Only this business id (repeatable)")
        parser.add_argument("--only", default="", help="Comma list of parts: retail, hospitality, services, types (default all)")
        parser.add_argument("--create-missing", action="store_true", help="Create a test business for each type that has none")
        parser.add_argument("--owner", help="Owner (email or phone) of businesses made with --create-missing (default: the super admin)")
        parser.add_argument("--keep-owners", action="store_true", help="Don't hand demo businesses to the super admin")
        parser.add_argument("--file", default=DATA_FILE)
        parser.add_argument("--images-dir", default="fixtures/demo_images", help="Your own photos, named after the item (slug).jpg/.png")
        parser.add_argument("--no-images", action="store_true")
        parser.add_argument("--no-kenya", action="store_true", help=f"Leave out the real Kenyan products ({KENYA_FILE})")
        parser.add_argument("--no-pin", action="store_true", help="Don't pin test businesses that have no location")
        parser.add_argument("--dry-run", action="store_true", help="Show what would be loaded, then roll back")

    # ------------------------------------------------------------------ entry

    def handle(self, *args, **o):
        from authentication.models import Entities, Users

        if not os.path.exists(o["file"]):
            raise CommandError(f"{o['file']} not found: run from the backend folder")
        self.data = json.load(open(o["file"], encoding="utf-8"))
        if not o["no_kenya"]:
            self._add_kenya_products()
        self.images = not o["no_images"]
        self.images_dir = o["images_dir"]
        self.counts = {}
        parts = {p.strip().lower() for p in o["only"].split(",") if p.strip()} or {"retail", "hospitality", "services", "types"}

        # The user recorded as creating demo catalogue items (never a business).
        self.admin = Users.objects.filter(is_superuser=True).order_by("created_at").first()
        if self.admin is None and not o["purge"]:
            raise CommandError("No superuser to record as creating the demo catalogue")

        if o["purge"]:
            return self._purge(o)
        if o["mark"]:
            self._mark(o)
        if o["create_missing"]:
            self._create_missing(o)
        if not o["keep_owners"] and not o["dry_run"]:
            self._give_to_super_admin(o)

        qs = Entities.objects.filter(is_demo=True)
        if o["entity"]:
            qs = qs.filter(pk__in=o["entity"])
            not_demo = Entities.objects.filter(pk__in=o["entity"], is_demo=False).values_list("title", flat=True)
            if not_demo:
                raise CommandError(f"Not demo businesses: {', '.join(not_demo)}. Flag them first (--mark or the admin).")
        entities = list(qs.exclude(entity_type__iexact="Default").select_related("owner").order_by("entity_type", "title"))
        if not entities:
            raise CommandError("No demo businesses. Use --create-missing, or --mark --prefix Test.")

        self.by_type = {}
        for e in entities:
            self.by_type.setdefault(e.entity_type, []).append(e)
        # Demo catalogue rows belong to a demo business, never the real platform business.
        self.demo_home = entities[0]
        self.stdout.write(f"Test businesses: {len(entities)} ({', '.join(f'{k} {len(v)}' for k, v in sorted(self.by_type.items()))})")

        recorder = _Recorder()
        try:
            with transaction.atomic(), recorder:
                self._categories()
                if not o["no_pin"]:
                    self._pins(entities)
                if "retail" in parts:
                    self._supply_chains()
                if "hospitality" in parts:
                    for t in HOSPITALITY:
                        for e in self.by_type.get(t, []):
                            self._hospitality(e)
                if "services" in parts:
                    for t in SERVICE_TYPES:
                        for e in self.by_type.get(t, []):
                            self._services(e)
                if "types" in parts:
                    # Every other type: events, charities, saccos, buses, Wi-Fi, parking,
                    # hospitals, realty, delivery, super agents, churches (_demo_types.py).
                    from products.management.commands import _demo_types

                    _demo_types.seed(self.by_type, self.admin, self._n, lambda m: self.stdout.write(self.style.WARNING(m)))
                if o["dry_run"]:
                    raise _DryRun()
        except _DryRun:
            self.stdout.write(self.style.WARNING("Dry run: nothing saved."))

        for k, v in sorted(self.counts.items()):
            self.stdout.write(f"  {k}: {v}")
        if not o["dry_run"]:
            self.stdout.write(f"  rows recorded for --purge: {recorder.count}")
        skipped = sorted({e.entity_type for e in entities} - self._covered_types())
        if skipped:
            self.stdout.write(f"No demo catalogue for: {', '.join(skipped)} (they keep their own data).")
        self.stdout.write(self.style.SUCCESS("Demo data loaded." if not o["dry_run"] else "Done."))

    def _add_kenya_products(self):
        """Append fixtures/demo_kenya_products.json to the matching chains (titles not already there)."""
        if not os.path.exists(KENYA_FILE):
            self.stdout.write(self.style.WARNING(f"{KENYA_FILE} not found: only the generic demo catalogue is loaded"))
            return
        extra = json.load(open(KENYA_FILE, encoding="utf-8")).get("chains") or {}
        added = 0
        for key, products in extra.items():
            chain = self.data["chains"].get(key)
            if chain is None:
                continue
            have = {p["title"].upper() for p in chain["products"]}
            for spec in products:
                if spec["title"].upper() not in have:
                    chain["products"].append(spec)
                    have.add(spec["title"].upper())
                    added += 1
        self.stdout.write(f"Real Kenyan products added to the demo catalogue: {added}")

    def _n(self, key, n=1):
        self.counts[key] = self.counts.get(key, 0) + n

    def _covered_types(self):
        from products.management.commands._demo_types import PROFILE_ONLY, SEEDERS

        covered = set(HOSPITALITY) | set(SERVICE_TYPES) | set(SEEDERS) | PROFILE_ONLY
        for chain in self.data["chains"].values():
            for t in TIERS:
                covered |= set(chain.get(t) or [])
        return covered

    # ------------------------------------------------------------------ businesses

    def _create_missing(self, o):
        from authentication.models import Entities

        if not o.get("owner"):
            o["owner"] = self.admin.email or self.admin.phone  # test businesses belong to the super admin
        labels = {
            "GeneralManufacturer": "Manufacturer", "GeneralDistributor": "Distributor", "GeneralWholesaler": "Wholesaler",
            "GeneralRetailer": "Shop", "Grocery": "Grocery", "PharmaceuticalManufacturer": "Pharma Manufacturer",
            "PharmaceuticalDistributor": "Pharma Distributor", "PharmaceuticalWholesaler": "Pharma Wholesaler",
            "PharmaceuticalRetailer": "Pharmacy", "AgrovetManufacturer": "Agrovet Manufacturer",
            "AgrovetDistributor": "Agrovet Distributor", "AgrovetWholesaler": "Agrovet Wholesaler",
            "AgrovetRetailer": "Agrovet", "Boutique": "Boutique", "Bar": "Bar", "Restaurant": "Restaurant",
            "Hotel": "Hotel", "Barbershop": "Barbershop", "Salon": "Salon", "Garage": "Garage", "CarWash": "Car Wash",
            # Long-haul courier and bus company (offices + approximate prices: fill_approximate_prices).
            "Courier": "Courier", "TransportCompany": "Bus Company",
        }
        # One demo business for EVERY entity type (core.constants.EntityType), not only those with
        # demo catalogue data; the platform's own business ("Default") never.
        import re

        from core.constants import EntityType

        for t in EntityType.values():
            # SHELVED 2026-12-30: original code, kept to restore
            # if t != "Default" and t not in labels:
            if t not in ("Default", "Bank", "Facilitator") and t not in labels:  # lenders (WaziPOS Credit) are shelved
                labels[t] = re.sub(r"(?<!^)(?=[A-Z])", " ", t)
        prefix = o["prefix"]
        for t, label in labels.items():
            if Entities.objects.filter(entity_type=t, is_demo=True).exists():
                continue
            title = f"{prefix} {label}"
            # Left over from an earlier, interrupted run (names are stored in capitals): the same
            # type and name, owned by the super admin -> adopt it as the demo business, don't recreate.
            leftover = Entities.objects.filter(entity_type=t, title__iexact=title, owner=self.admin).order_by("created").first()
            if leftover is not None:
                Entities.objects.filter(pk=leftover.pk).update(is_demo=True)
                self._n("demo businesses adopted")
                self.stdout.write(f"  {leftover.title} already existed: marked as the demo {label.lower()}")
                continue
            try:
                call_command("create_test_entity", owner=o["owner"], type=t, title=title, stdout=io.StringIO())
            except Exception as e:  # noqa: BLE001 - one type failing never stops the others
                self.stdout.write(self.style.WARNING(f"  {title} not created: {e}"))
                continue
            made = Entities.objects.filter(entity_type=t, title__iexact=title).order_by("-created").first()
            if made is not None:
                Entities.objects.filter(pk=made.pk).update(is_demo=True)
                self._n("demo businesses created")
                self.stdout.write(f"  created demo business {made.title}")

    def _give_to_super_admin(self, o):
        """
        Every demo (test) business belongs to the super admin (user rule, 2026-12-12): they own
        it, hold its <Type>SuperAdmin role and switch into it from My businesses with their
        password. Real businesses are never touched.
        """
        from authentication.models import Entities
        from authentication.utils.my_entities import _ensure_owner_role

        qs = Entities.objects.filter(is_demo=True).exclude(entity_type__iexact="Default")
        if o["entity"]:
            qs = qs.filter(pk__in=o["entity"])
        for e in qs.exclude(owner=self.admin):
            Entities.objects.filter(pk=e.pk).update(owner=self.admin)
            self._n("demo businesses handed to the super admin")
        for e in qs:
            try:
                _ensure_owner_role(self.admin, e)
            except Exception as ex:  # noqa: BLE001 - report, carry on
                self.stdout.write(self.style.WARNING(f"  {e.title}: super admin role not given ({ex})"))

    def _mark(self, o):
        from authentication.models import Entities

        qs = Entities.objects.filter(title__istartswith=o["prefix"], is_demo=False).exclude(entity_type__iexact="Default")
        rows = list(qs.order_by("entity_type", "title").values_list("pk", "title", "entity_type"))
        if not rows:
            self.stdout.write(f'No businesses starting "{o["prefix"]}" left to flag.')
            return
        self.stdout.write("These businesses will become DEMO businesses (hidden from real users, no real money):")
        for pk, title, t in rows:
            self.stdout.write(f"  {title} ({t}) {pk}")
        if not o["yes"] and input("Flag them as demo? [y/N] ").strip().lower() not in ("y", "yes"):
            raise CommandError("Nothing flagged.")
        n = qs.update(is_demo=True)
        self.stdout.write(self.style.SUCCESS(f"Flagged {n} demo businesses."))

    def _purge(self, o):
        from django.db.models import ProtectedError

        from products.models import DemoRecord

        records = list(DemoRecord.objects.select_related("content_type").order_by("-created"))
        if not records:
            self.stdout.write("No demo data recorded.")
            return
        self.stdout.write(f"{len(records)} demo rows recorded.")
        if not o["yes"] and input("Delete all demo data? [y/N] ").strip().lower() not in ("y", "yes"):
            raise CommandError("Nothing deleted.")
        left, deleted = records, 0
        for _ in range(6):  # newest first; a row a later one still points at goes on the next pass
            blocked = []
            for r in left:
                model = r.content_type.model_class()
                if model is None:
                    r.delete()
                    continue
                try:
                    with transaction.atomic():
                        deleted += model._base_manager.filter(pk=r.object_id).delete()[0]
                    r.delete()
                except ProtectedError:
                    blocked.append(r)
            left = blocked
            if not left:
                break
        self.stdout.write(self.style.SUCCESS(f"Deleted {deleted} rows."))
        if left:
            self.stdout.write(self.style.WARNING(
                f"{len(left)} rows are still used by records made while demoing (orders, sales): "
                "delete those in the admin, then run --purge again."))

    def _pins(self, entities):
        from django.contrib.gis.geos import Point

        from entitylocations.models import Locations

        have = set(Locations.objects.filter(entity__in=entities, point__isnull=False).values_list("entity_id", flat=True))
        for i, e in enumerate(entities):
            if e.pk in have:
                continue
            # A spiral around the CBD, 300 m to ~4 km out, so "near you" shows several.
            angle = i * 2.39996
            r = 0.003 + 0.0016 * i
            lat, lng = NAIROBI[0] + r * math.sin(angle), NAIROBI[1] + r * math.cos(angle)
            Locations.objects.update_or_create(entity=e, defaults={"point": Point(lng, lat, srid=4326), "farness": ""})
            self._n("map pins")

    # ------------------------------------------------------------------ catalogue

    def _categories(self):
        """Match each demo category to an existing one by name. Categories are never created."""
        from authentication.models import Categories

        self.categories = {}
        for c in self.data["categories"]:
            cat = None
            for name in [c["title"]] + list(c.get("match") or []):
                cat = Categories.objects.filter(title__iexact=name).first()
                if cat:
                    break
            self.categories[c["title"]] = cat
            if cat is None:
                self.stdout.write(f"  no category like {c['title'].title()}: its demo products have none")

    def _first(self, types):
        for t in types or []:
            if self.by_type.get(t):
                return self.by_type[t][0]
        return None

    def _product(self, spec, chain_types, manufacturer):
        """The catalogue product for a spec: reuse one with the same name, else create it."""
        from products.models import Products

        title = spec["title"].upper()
        # Only ever a demo product: real catalogue items are never reused or changed.
        p = Products._base_manager.filter(title=title, is_demo=True).order_by("created").first()
        if p is None and manufacturer is not None:
            # The test manufacturer already has one by this name (e.g. loaded from
            # fixtures/new_business_types.json, not flagged demo): use it as it is. A second one
            # would break the one-name-per-manufacturer rule (manufacturer, title, units_per_pack).
            p = Products._base_manager.filter(manufacturer=manufacturer, title=title, units_per_pack=1).order_by("created").first()
        if p is None:
            prep = None
            if spec.get("preparation"):
                from drugs.models import Preparation

                prep = Preparation.objects.filter(title__icontains=spec["preparation"]).order_by("title").first()
            allowed = sorted(set(chain_types) | ({"Bar", "Restaurant", "Hotel"} if spec.get("volume_ml") or spec["category"] == "BEVERAGES" else set()))
            weight = Decimal(str(spec.get("weight_kg") or 0))
            p = Products(
                entity=manufacturer or self.demo_home, owner=self.admin, title=title, category=self.categories.get(spec["category"]),
                packaging=f"Carton of {spec['carton']}" if spec.get("carton", 1) > 1 else "Single item",
                bar_code=spec.get("bar_code") or "", description=_description(spec),
                manufacturer=manufacturer, preparation=prep, units_per_pack=1,
                supply_class=spec.get("supply_class"), use_domain=spec.get("use_domain"),
                target_species=spec.get("target_species"),
                withdrawal_meat_days=spec.get("withdrawal_meat_days"), withdrawal_milk_days=spec.get("withdrawal_milk_days"),
                withdrawal_eggs_days=spec.get("withdrawal_eggs_days"),
                is_pom=spec.get("supply_class") in ("POM", "CONTROLLED"),
                is_vatable="true" if spec["category"] in ("HOUSEHOLD", "PERSONAL CARE", "ALCOHOLIC DRINKS", "CLOTHING AND SHOES") else "false",
                weight_kg=weight or None, pack_weight_kg=(weight * spec.get("carton", 1)) or None,
                weight_captured=bool(weight), allowed_entities=allowed, active=True, is_demo=True,
            )
            if spec.get("tots"):
                p.sold_in_parts = True
                p.measure = "VOLUME"
                p.content_per_unit = Decimal(spec["volume_ml"])
                p.parts_in_unit = spec["tots"]
                p.part_size = (Decimal(spec["volume_ml"]) / spec["tots"]).quantize(Decimal("0.001"))
                p.part_label = "tot" if spec["tots"] > 6 else "glass"
            if spec.get("size_scale"):
                p.size_scale = spec["size_scale"]
                p.has_variants = True
            p.save()
            self._n("catalogue products")
            self._ladder(p, spec)
            self._product_image(p, spec)
        variants = self._variants(p, spec)
        return p, variants

    def _ladder(self, p, spec):
        from products.ladder import LadderError, save_ladder

        carton = int(spec.get("carton") or 1)
        if spec.get("tots"):
            tots = int(spec["tots"])
            part = p.part_label or "tot"
            rungs = [{"name": part, "base_qty": 1, "can_buy": False},
                     {"name": "bottle", "base_qty": tots, "is_stock_unit": True}]
            if carton > 1:
                rungs.append({"name": "carton", "base_qty": tots * carton, "can_sell": True})
            base_content, measure = (Decimal(spec["volume_ml"]) / tots).quantize(Decimal("0.001")), "VOLUME"
        else:
            rungs = [{"name": "piece", "base_qty": 1, "is_stock_unit": True}]
            if carton > 1:
                rungs.append({"name": "carton", "base_qty": carton})
            base_content, measure = None, None
        try:
            save_ladder(p, rungs, base_content=base_content, measure=measure)
        except LadderError as e:
            self.stdout.write(self.style.WARNING(f"  {p.title}: units not set ({e})"))

    def _variants(self, p, spec):
        from products.models import ProductVariant

        if not spec.get("sizes"):
            return [None]
        out = []
        for ci, (color, hexv) in enumerate(spec.get("colors") or [["", ""]]):
            for si, size in enumerate(spec["sizes"]):
                code = f"{slugify(spec['title'])[:14]}-{slugify(size)}-{slugify(color)[:6]}".upper()
                v, made = ProductVariant.objects.get_or_create(
                    product=p, size=size.strip().upper(), color=color.strip().title(),
                    defaults={"color_hex": hexv, "sku": code, "sort_order": ci * 20 + si, "owner": self.admin},
                )
                if made:
                    self._n("sizes / colours")
                out.append(v)
        return out

    # ------------------------------------------------------------------ supply chain

    def _supply_chains(self):
        today = date.today()
        ladder = self.data["price_ladder"]
        cartons = self.data["stock_cartons"]
        for key, chain in self.data["chains"].items():
            tiers = {t: [e for et in (chain.get(t) or []) for e in self.by_type.get(et, [])] for t in TIERS}
            if not any(tiers.values()):
                continue
            chain_types = [et for t in TIERS for et in (chain.get(t) or [])]
            manufacturer = self._first(chain.get("manufacturer"))
            distributor = self._first(chain.get("distributor"))
            wholesaler = self._first(chain.get("wholesaler"))
            self.stdout.write(f"Chain {key}: " + ", ".join(f"{t} {len(v)}" for t, v in tiers.items() if v))
            for spec in chain["products"]:
                product, variants = self._product(spec, chain_types, manufacturer)
                retail = Decimal(str(spec["retail"]))
                carton = int(spec.get("carton") or 1)
                expiry = today + timedelta(days=int(spec["expires_days"])) if spec.get("expires_days") else None
                batch = f"DEMO{today:%y%m}"
                price = {k: nice(retail * Decimal(str(v))) for k, v in ladder.items()}
                for vi, variant in enumerate(variants):
                    # Boutique items: a few of each size / colour; everything else by the carton.
                    qty = dict(VARIANT_STOCK) if variant else {t: cartons[t] * carton for t in TIERS}
                    for e in tiers["manufacturer"]:
                        self._manufacturer_line(e, product, variant, batch, carton, qty, price, expiry, today)
                    d_line = None
                    for e in tiers["distributor"]:
                        line = self._distributor_line(e, product, variant, manufacturer, batch, carton, qty, price, expiry, today)
                        if e == distributor:
                            d_line = line
                    w_line = None
                    for e in tiers["wholesaler"]:
                        source = distributor or manufacturer
                        line = self._wholesaler_line(e, product, variant, source, batch, qty, price, retail, expiry, today)
                        if e == wholesaler:
                            w_line = line
                    for e in tiers["retailer"]:
                        self._retailer_line(e, product, variant, wholesaler, w_line, batch, qty, price, retail, expiry, today)

    def _draft(self, product, variant):
        return f"demo:{product.pk.hex[:16]}:{variant.pk.hex[:8] if variant else '-'}"

    def _manufacturer_line(self, e, product, variant, batch, carton, qty, price, expiry, today):
        from manufacturers.models import ManufacturerBatches
        from products.movements import stock_reason

        draft = self._draft(product, variant)
        line = ManufacturerBatches.objects.filter(entity=e, draft_id=draft).first()
        if line:
            return line
        unit = "Carton" if carton > 1 else "Piece"
        n = qty["manufacturer"]
        cartons_made = max(1, n // carton) if carton > 1 else n
        line = ManufacturerBatches(
            entity=e, owner=e.owner, product=product, variant=variant, batch=batch,
            manufacture_date=today - timedelta(days=20), expiry_date=expiry, unit_of_issue=unit, packs_per_unit=carton,
            produced_quantity=cartons_made, current_quantity=cartons_made,
            unit_cost=money(price["manufacturer_cost"] * carton), unit_price=money(price["manufacturer_price"] * carton),
            final_unit_price=money(price["manufacturer_price"] * carton), minimum_order_quantity=1,
            description=f"Demo batch of {product.title.title()}", draft_id=draft,
        )
        with stock_reason("OPENING", reference="DEMO", note="Demo data"):
            line.save()
        self._n("manufacturer batches")
        return line

    def _distributor_line(self, e, product, variant, manufacturer, batch, carton, qty, price, expiry, today):
        from distributors.models import DistributorReceipts
        from products.movements import stock_reason

        draft = self._draft(product, variant)
        line = DistributorReceipts.objects.filter(entity=e, draft_id=draft).first()
        if line:
            return line
        n = qty["distributor"]
        line = DistributorReceipts(
            entity=e, owner=e.owner, product=product, variant=variant, received_from=manufacturer, batch=batch,
            manufacture_date=today - timedelta(days=20), expiry_date=expiry, unit_of_receipt="Piece",
            received_unit_quantity=n, current_unit_quantity=n, pack_quantity=max(1, n // carton),
            pack_buying_price=money(price["manufacturer_price"] * carton), pack_selling_price=money(price["distributor_price"] * carton),
            unit_buying_price=price["manufacturer_price"], unit_selling_price=price["distributor_price"],
            final_unit_selling_price=price["distributor_price"], is_listed=True, is_drug=bool(product.preparation_id),
            description=f"Demo stock of {product.title.title()}", draft_id=draft,
        )
        with stock_reason("OPENING", reference="DEMO", note="Demo data"):
            line.save()
        self._n("distributor stock lines")
        return line

    def _wholesaler_line(self, e, product, variant, source, batch, qty, price, retail, expiry, today):
        from products.movements import stock_reason
        from wholesalers.models import WholesalerReceipts

        draft = self._draft(product, variant)
        line = WholesalerReceipts.objects.filter(entity=e, draft_id=draft).first()
        if line:
            return line
        n = qty["wholesaler"]
        line = WholesalerReceipts(
            entity=e, owner=e.owner, product=product, variant=variant, received_from=source, batch=batch,
            manufacture_date=today - timedelta(days=20), expiry_date=expiry, unit_of_receipt="Piece",
            received_unit_quantity=n, current_unit_quantity=n,
            unit_buying_price=price["distributor_price"], unit_selling_price=price["wholesaler_price"],
            final_unit_selling_price=price["wholesaler_price"], recommended_retail_price=money(retail),
            in_placement="false", description=f"Demo stock of {product.title.title()}", draft_id=draft,
        )
        with stock_reason("OPENING", reference="DEMO", note="Demo data"):
            line.save()
        self._n("wholesaler stock lines")
        return line

    def _retailer_line(self, e, product, variant, wholesaler, w_line, batch, qty, price, retail, expiry, today):
        from products.movements import stock_reason
        from retailers.models import RetailerReceipts

        draft = self._draft(product, variant)
        if RetailerReceipts.objects.filter(entity=e, draft_id=draft).exists():
            return
        n = qty["retailer"]
        part_price = None
        if product.sold_in_parts and product.parts_in_unit:
            spec = next((s for c in self.data["chains"].values() for s in c["products"] if s["title"].upper() == product.title), {})
            part_price = spec.get("tot_price")
        line = RetailerReceipts(
            entity=e, owner=e.owner, product=product, variant=variant, received_from=wholesaler,
            wholesaler_receipt=w_line, batch=batch, supplier_invoice="DEMO-INV",
            manufacture_date=today - timedelta(days=20), expiry_date=expiry, unit_of_receipt="Piece", units_per_pack=1,
            received_unit_quantity=n, current_unit_quantity=n,
            unit_buying_price=price["wholesaler_price"], unit_selling_price=money(retail), draft_id=draft,
        )
        if part_price:
            line.part_selling_price = money(part_price)
        with stock_reason("OPENING", reference="DEMO", note="Demo data"):
            line.save()
        self._n("shop stock lines")

    # ------------------------------------------------------------------ hospitality

    def _hospitality(self, e):
        from restaurants.models import (
            BarInventory, HotelService, Menu, MenuItem, RestaurantStock, Room, Table,
        )
        from products.unify import mirror

        h = self.data["hospitality"]
        owner = e.owner
        kind = e.entity_type

        for title, seats in h["tables"]:
            if not Table.objects.filter(entity=e, title__iexact=title).exists():
                Table.objects.create(entity=e, owner=owner, title=title, seats=seats, description=f"{seats} seats")
                self._n("tables")

        # Drinks: the same catalogue products the shops sell, at bar prices.
        drinks = self.data["chains"][h["bar_drinks_from"]]["products"]
        drinks_types = [et for t in TIERS for et in (self.data["chains"][h["bar_drinks_from"]].get(t) or [])]
        soft = [s for s in self.data["chains"]["general"]["products"] if s["category"] == "BEVERAGES" and s["title"].startswith(("Soda", "Mineral", "Mango"))]
        for spec in drinks + soft:
            product, _ = self._product(spec, drinks_types, self._first(["GeneralManufacturer"]))
            if BarInventory.objects.filter(entity=e, product=product).exists():
                continue
            retail = Decimal(str(spec["retail"]))
            tots = int(spec.get("tots") or 0)
            item = BarInventory(
                entity=e, owner=owner, product=product, title=product.title, volume_ml=int(spec.get("volume_ml") or 500),
                kind="DRINK", sells_tots=bool(tots), tot_ml=(int(spec["volume_ml"]) // tots) if tots else None,
                bottle_price=nice(retail * Decimal("1.4")), tot_price=money(spec.get("tot_price") or 0),
                bottle_cost=nice(retail * Decimal("0.8")), stock_bottles=Decimal(h["bar_stock_bottles"]),
                pack_quantity=h["bar_stock_bottles"], pack_buying_price=nice(retail * Decimal("0.8")),
                pack_selling_price=nice(retail * Decimal("1.4")), reorder_level=Decimal(6), bar_code=spec.get("bar_code"),
            )
            item.save()
            mirror("BAR", item, "OPENING", owner, reference="DEMO", note="Demo data")
            self._n("bar drinks")

        if kind in ("Restaurant", "Hotel"):
            for m in h["menus"]:
                menu = Menu.objects.filter(entity=e, title__iexact=m["title"]).first()
                if menu is None:
                    menu = Menu.objects.create(entity=e, owner=owner, title=m["title"], served_on="Daily",
                                               served_from=m["served_from"], served_to=m["served_to"], description=m["title"][:48])
                    self._n("menus")
                for title, desc, price, cat, minutes in m["items"]:
                    if MenuItem.objects.filter(entity=e, title__iexact=title).exists():
                        continue
                    mi = MenuItem.objects.create(entity=e, owner=owner, menu=menu, title=title, description=desc[:256],
                                                 price=money(price), category=cat, preparation_minutes=minutes, is_available=True)
                    self._menu_image(mi, cat)
                    self._n("menu items")
            for title, cat, unit, qty, cost in h["kitchen_stock"]:
                if RestaurantStock.objects.filter(entity=e, title__iexact=title).exists():
                    continue
                s = RestaurantStock.objects.create(entity=e, owner=owner, title=title, category=cat, unit=unit,
                                                   quantity=Decimal(qty), unit_cost=money(cost), reorder_level=Decimal(qty) / 4)
                mirror("KITCHEN", s, "OPENING", owner, reference="DEMO", note="Demo data")
                self._n("kitchen supplies")

        if kind == "Hotel":
            for r in h["rooms"]:
                if Room.objects.filter(entity=e, title=r["title"]).exists():
                    continue
                room = Room.objects.create(
                    entity=e, owner=owner, title=r["title"], description=r["room_type"][:48], room_type=r["room_type"],
                    occupancy=r["occupancy"], max_guests=r["max_guests"], price=money(r["price"]), stars=r["stars"],
                    about=r["about"], free_wifi="true", free_breakfast="true", free_cancellation="true", free_parking="true",
                    is_available="true",
                )
                self._room_image(room, r)
                self._n("rooms")
            for title, cat, unit, price, desc in h["hotel_services"]:
                if not HotelService.objects.filter(entity=e, title__iexact=title).exists():
                    HotelService.objects.create(entity=e, owner=owner, title=title, category=cat, unit_label=unit,
                                                price=money(price), description=desc, is_available=True)
                    self._n("hotel services")

    # ------------------------------------------------------------------ services

    def _services(self, e):
        from datetime import time

        from products.unify import mirror
        from salons.models import SalonProduct, SalonService, SalonSettings, SalonStylist

        spec = self.data["services"][e.entity_type]
        owner = e.owner
        settings_ = SalonSettings.objects.filter(entity=e).first()
        if settings_ is None:
            SalonSettings.objects.create(entity=e, owner=owner, opens_at=time(8, 0), closes_at=time(19, 0),
                                         chairs=spec["chairs"], attendants=len(spec["staff"]), slot_minutes=15,
                                         about=f"{e.title}: book online, pay with M-Pesa.")
            self._n("booking settings")
        services = []
        for title, cat, price, minutes in spec["services"]:
            s = SalonService.objects.filter(entity=e, title__iexact=title).first()
            if s is None:
                s = SalonService.objects.create(entity=e, owner=owner, title=title, category=cat, price=money(price),
                                                duration_minutes=minutes, is_available=True)
                self._n("services")
            services.append(s)
        for i, (name, specialties) in enumerate(spec["staff"]):
            if SalonStylist.objects.filter(entity=e, name=name).exists():
                continue
            st = SalonStylist.objects.create(entity=e, owner=owner, name=name, specialties=specialties, chair=i + 1,
                                             commission_pct=Decimal("30.00"), shift_starts=time(8, 0), shift_ends=time(19, 0))
            st.services.set(services)
            self._n("staff")
        for title, unit, cost, price, stock in spec["consumables"]:
            if SalonProduct.objects.filter(entity=e, title__iexact=title).exists():
                continue
            p = SalonProduct.objects.create(entity=e, owner=owner, title=title, unit=unit, cost=money(cost), price=money(price),
                                            stock=Decimal(stock), reorder_level=Decimal(max(1, stock // 4)), sells_retail=True)
            mirror("SALON", p, "OPENING", owner, reference="DEMO", note="Demo data")
            self._n("consumables")

    # ------------------------------------------------------------------ images

    def _own_photo(self, title):
        slug = slugify(title)
        for ext in ("jpg", "jpeg", "png", "webp"):
            path = os.path.join(self.images_dir, f"{slug}.{ext}")
            if os.path.exists(path):
                from PIL import Image

                im = Image.open(path).convert("RGB")
                im.thumbnail((1000, 1000))
                buf = io.BytesIO()
                im.save(buf, "JPEG", quality=82, optimize=True)
                return buf.getvalue()
        return None

    def _kenya_photo(self, spec):
        """The product's real photo (image_url, CC BY-SA), downloaded once into KENYA_IMAGES."""
        url = spec.get("image_url")
        if not url:
            return None
        os.makedirs(KENYA_IMAGES, exist_ok=True)
        path = os.path.join(KENYA_IMAGES, f"{spec.get('bar_code') or slugify(spec['title'])}.jpg")
        if not os.path.exists(path):
            import urllib.request

            try:
                req = urllib.request.Request(url, headers={"User-Agent": "demo-catalogue-loader/1.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    raw = r.read()
                from PIL import Image

                im = Image.open(io.BytesIO(raw)).convert("RGB")
                im.thumbnail((1000, 1000))
                im.save(path, "JPEG", quality=85, optimize=True)
            except Exception as e:  # noqa: BLE001 - the generated card is used instead
                self.stdout.write(self.style.WARNING(f"  {spec['title']}: photo not downloaded ({e})"))
                return None
        with open(path, "rb") as f:
            return f.read()

    def _picture(self, title, label, palette_key, sub=""):
        return self._own_photo(title) or _render_card(title, label, PALETTE.get(palette_key, ("#2A6FF3", "#1E3A8A")), sub)

    def _product_image(self, p, spec):
        from products.models import ProductImages

        if not self.images or ProductImages.objects.filter(product=p).exists():
            return
        try:
            data = self._own_photo(spec["title"]) or self._kenya_photo(spec) or \
                self._picture(spec["title"], spec["category"].title(), spec["category"], spec.get("description") or "")
            img = ProductImages(entity=p.entity, owner=self.admin, product=p)
            img.image.save(f"{slugify(spec['title']) or 'product'}.jpg", ContentFile(data), save=False)
            img.save()
            p.images.add(img)
            self._n("product images")
        except Exception as e:  # noqa: BLE001 — a picture never stops the load
            self.stdout.write(self.style.WARNING(f"  {p.title}: no image ({e})"))

    def _menu_image(self, mi, cat):
        from restaurants.models import MenuItemImages

        if not self.images:
            return
        try:
            data = self._picture(mi.title, cat, "MENU", mi.description or "")
            img = MenuItemImages(entity=mi.entity, owner=mi.owner, menu_item=mi)
            img.image.save(f"{slugify(mi.title) or 'dish'}.jpg", ContentFile(data), save=False)
            img.save()
            mi.images.add(img)
            self._n("menu images")
        except Exception as e:  # noqa: BLE001
            self.stdout.write(self.style.WARNING(f"  {mi.title}: no image ({e})"))

    def _room_image(self, room, r):
        from restaurants.models import RoomImages

        if not self.images:
            return
        try:
            data = self._picture(f"{r['room_type']} room", r["room_type"], "ROOM", r["about"])
            img = RoomImages(entity=room.entity, owner=room.owner, room=room)
            img.image.save(f"{slugify(room.title) or 'room'}.jpg", ContentFile(data), save=False)
            img.save()
            room.room_images.add(img)
            self._n("room images")
        except Exception as e:  # noqa: BLE001
            self.stdout.write(self.style.WARNING(f"  {room.title}: no image ({e})"))


class _DryRun(Exception):
    pass


class _Recorder:
    """While loading: record every row created (products.DemoRecord), for --purge."""

    SKIP_APPS = {"admin", "auth", "contenttypes", "sessions", "token_blacklist", "authtoken"}

    def __init__(self):
        self.count = 0

    def _saved(self, sender, instance, created, raw=False, **kwargs):
        if not created or raw:
            return
        meta = sender._meta
        if meta.app_label in self.SKIP_APPS or sender.__name__ == "DemoRecord" or meta.abstract:
            return
        from django.contrib.contenttypes.models import ContentType

        from products.models import DemoRecord

        entity_id = getattr(instance, "entity_id", None) if meta.app_label != "authentication" or sender.__name__ != "Entities" else None
        DemoRecord.objects.get_or_create(
            content_type=ContentType.objects.get_for_model(sender), object_id=str(instance.pk),
            defaults={"entity_id": entity_id},
        )
        self.count += 1

    def __enter__(self):
        from django.db.models.signals import post_save

        post_save.connect(self._saved, dispatch_uid="demo-recorder", weak=False)
        return self

    def __exit__(self, *exc):
        from django.db.models.signals import post_save

        post_save.disconnect(dispatch_uid="demo-recorder")
        return False


# ---------------------------------------------------------------------- generated pictures

_FONT_CANDIDATES = {
    True: ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
           "C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"],
    False: ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf",
            "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"],
}


def _font(size, bold=False):
    from PIL import ImageFont

    for path in _FONT_CANDIDATES[bold]:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _wrap(draw, text, font, width, max_lines=3):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if draw.textlength(trial, font=font) <= width:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip(".") + "…"
    return lines


def _hex(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def _render_card(title, label, colors, sub=""):
    """An 800x800 picture: soft diagonal gradient, big initial, the name and its category."""
    from PIL import Image, ImageDraw

    W = 800
    a, b = _hex(colors[0]), _hex(colors[1])
    mid = tuple((a[i] + b[i]) // 2 for i in range(3))
    seed = Image.new("RGB", (2, 2))
    seed.putdata([a, mid, mid, b])  # diagonal: light top-left, dark bottom-right
    im = seed.resize((W, W), Image.BILINEAR).convert("RGBA")
    overlay = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    # Soft circles for depth.
    d.ellipse((W - 380, -160, W + 160, 380), fill=(255, 255, 255, 28))
    d.ellipse((-200, W - 300, 260, W + 160), fill=(255, 255, 255, 20))
    # Big initial.
    initial = (title.strip()[:1] or "W").upper()
    f_big = _font(300, True)
    d.text((70, 40), initial, font=f_big, fill=(255, 255, 255, 60))
    # Category chip.
    f_chip = _font(30, True)
    chip = label.upper()[:28]
    cw = d.textlength(chip, font=f_chip)
    d.rounded_rectangle((60, 420, 60 + cw + 44, 476), radius=28, fill=(255, 255, 255, 235))
    d.text((82, 428), chip, font=f_chip, fill=b)
    # Name.
    f_title = _font(64, True)
    y = 500
    for line in _wrap(d, title, f_title, W - 120, 3):
        d.text((60, y), line, font=f_title, fill=(255, 255, 255))
        y += 76
    if sub and y < W - 90:
        f_sub = _font(28)
        for line in _wrap(d, sub, f_sub, W - 120, 1):
            d.text((60, y + 6), line, font=f_sub, fill=(255, 255, 255, 215))
    f_mark = _font(24, True)
    d.text((60, W - 54), "WaziPOS demo", font=f_mark, fill=(255, 255, 255, 170))
    im = Image.alpha_composite(im, overlay).convert("RGB")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=84, optimize=True)
    return buf.getvalue()
