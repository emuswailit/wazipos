# python manage.py seed_demo [--shoppers 20] [--orders 60] [--password demo-pass-123] [--seed 42]
#                            [--no-catalogue] [--no-images] [--force]
# python manage.py load_demo_data --purge --yes        removes the shops' stock, menus and the orders
#
# One command that turns an EMPTY development database into a working demo: fake people,
# demo businesses with stock, and shopper orders with payments. Nothing in it is real:
# names come from Faker, every email is @demo.wazipos.test, and nobody gets a phone number,
# so no SMS or email can reach a real person.
#
#   1. reference data   countries and product categories from authentication/fixtures,
#                       only when those tables are empty.
#   2. platform         a superuser (admin@demo.wazipos.test), the platform business
#                       (entity_type "Default") and the Client / Admin roles, when missing.
#   3. people           a vendor (vendor@demo.wazipos.test) who owns the demo businesses, and
#                       --shoppers shoppers (shopper01@demo.wazipos.test ...) in Demo mode.
#   4. businesses       load_demo_data --create-missing: a demo business of every type, with
#                       catalogue, supply-chain stock, menus, rooms and services (core/demo.py
#                       keeps all of it fenced off from real businesses).
#   5. orders           --orders shopper orders at the demo shops over the last 30 days, the
#                       completed ones paid in CASH (demo businesses never take real money) and
#                       their stock taken off the shelves (products/stock_service.py).
#
# Every password is --password. Safe to run again: whatever already exists is reused, and
# orders are only topped up to --orders. Orders and stock are recorded in DemoRecord, so
# `load_demo_data --purge` removes them; the seeded users and businesses stay.
#
# Refuses to run when DEBUG is off (a server), unless --force.

import io
import random
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

DOMAIN = "demo.wazipos.test"
ADMIN_EMAIL = f"admin@{DOMAIN}"
VENDOR_EMAIL = f"vendor@{DOMAIN}"
SEED_REF = "SEED-"  # CustomerOrders.draft_id prefix of seeded orders
KENYA = "b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f"  # the country id the platform code defaults to
SHOP_TYPES = (
    "GeneralRetailer", "Grocery", "PharmaceuticalRetailer", "AgrovetRetailer", "Boutique",
)


class Command(BaseCommand):
    help = "Fill an empty development database with fake people, demo businesses, stock and orders."

    def add_arguments(self, parser):
        parser.add_argument("--shoppers", type=int, default=20, help="Number of fake shoppers (default 20)")
        parser.add_argument("--orders", type=int, default=60, help="Shopper orders to have in total (default 60)")
        parser.add_argument("--password", default="demo-pass-123", help="Password for every seeded account")
        parser.add_argument("--seed", type=int, default=42, help="Random seed, so every run makes the same people")
        parser.add_argument("--no-catalogue", action="store_true", help="Skip load_demo_data (businesses, stock)")
        parser.add_argument("--no-images", action="store_true", help="Don't generate product pictures")
        parser.add_argument("--force", action="store_true", help="Run even though DEBUG is off")

    def handle(self, *args, **o):
        from django.test.utils import override_settings

        # Order and payment signals email the shop and the shopper: keep those in memory.
        with override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"):
            self._handle(o)

    def _handle(self, o):
        if not settings.DEBUG and not o["force"]:
            raise CommandError(
                "DEBUG is off, so this looks like a server. seed_demo writes fake users and orders; "
                "run it only on a development database, or pass --force if you are sure."
            )
        try:
            from faker import Faker
        except ImportError as e:
            raise CommandError("Faker is not installed: pip install Faker") from e

        self.o = o
        self.rng = random.Random(o["seed"])
        self.fake = Faker()
        self.fake.seed_instance(o["seed"])

        with transaction.atomic():
            self._reference()
            self.admin = self._platform()
            self.vendor = self._user(VENDOR_EMAIL, "Demo", "Vendor")
            self._verify_vendor(self.vendor)
            self.shoppers = [
                self._user(f"shopper{i:02d}@{DOMAIN}", self.fake.first_name(), self.fake.last_name(), demo_mode=True)
                for i in range(1, o["shoppers"] + 1)
            ]
        self.stdout.write(f"People: admin, vendor, {len(self.shoppers)} shoppers")

        if not o["no_catalogue"]:
            args = ["--create-missing", "--owner", VENDOR_EMAIL, "--yes"]
            if o["no_images"]:
                args.append("--no-images")
            call_command("load_demo_data", *args, stdout=self.stdout, stderr=self.stderr)

        self._orders()

        self.stdout.write(self.style.SUCCESS("Demo database ready."))
        self.stdout.write(f"  Sign in as {ADMIN_EMAIL} (WaziPOS admin), {VENDOR_EMAIL} (owns the demo")
        self.stdout.write(f"  businesses) or shopper01@{DOMAIN}; every password is {o['password']}")

    # ------------------------------------------------------------------ reference data

    def _reference(self):
        from authentication.models import Categories, Countries

        for model, fixture in ((Countries, "countriesFixture"), (Categories, "categoriesFixture")):
            if not model.objects.exists():
                call_command("loaddata", fixture, stdout=io.StringIO())
                self.stdout.write(f"Loaded {fixture}")

    def _country(self):
        from authentication.models import Countries

        return Countries.objects.filter(pk=KENYA).first() or Countries.objects.first()

    # ------------------------------------------------------------------ platform

    def _platform(self):
        from authentication.models import Clusters, Entities, Roles
        from authentication.utils.platform_entity import platform_entity

        admin = self._user(ADMIN_EMAIL, "Demo", "Admin", superuser=True)
        entity = platform_entity()
        if entity is None:
            entity = Entities.objects.create(
                title="WAZIPOS", entity_type="Default", entity_ownership="PRIVATE",
                town="Nairobi", road="Demo Road", building="Demo House",
                country=self._country(), owner=admin,
            )
            self.stdout.write("Created the platform business")
        if admin.entity_id is None:
            admin.entity = entity
            admin.save(update_fields=["entity"])

        cluster, _ = Clusters.objects.get_or_create(
            title="DEFAULT", defaults={"value": "DEFAULT", "entity": entity, "owner": admin},
        )
        # The user manager looks roles up by value "Client" / "Admin".
        for value in ("Client", "Admin"):
            if not Roles.objects.filter(value__iexact=value).exists():
                Roles.objects.create(
                    entity=entity, cluster=cluster, level="DEFAULT", title=value.upper(), value=value,
                    description=f"System {value.lower()}", owner=admin,
                )
        # Document numbers (orders, invoices) need this year's letter (authentication.YearLetters).
        from authentication.models import YearLetters

        year = timezone.now().year
        YearLetters.objects.get_or_create(
            year=str(year), defaults={"letter": chr(ord("A") + (year - 2021) % 26), "entity": entity, "owner": admin},
        )
        client = Roles.objects.filter(value__iexact="Client").first()
        admin_role = Roles.objects.filter(value__iexact="Admin").first()
        admin.roles.add(admin_role)
        admin.roles.remove(client)
        return admin

    # ------------------------------------------------------------------ people

    def _user(self, email, first, last, superuser=False, demo_mode=False):
        """A seeded account, made directly (the sign-up path emails a generated password)."""
        from authentication.models import Roles, Users
        from authentication.utils.platform_entity import platform_entity

        user = Users.objects.filter(email__iexact=email).first()
        if user is not None:
            return user
        user = Users(
            email=email, first_name=first, last_name=last, phone=None,
            registration_method="Email", accepted_terms="true", is_verified="true",
            is_email_verified=True, is_active=True, is_staff=superuser, is_superuser=superuser,
            demo_mode=demo_mode, country=self._country(), entity=platform_entity(),
        )
        user.set_password(self.o["password"])
        user.save()
        client = Roles.objects.filter(value__iexact="Client").first()
        if client is not None and not superuser:
            user.roles.add(client)
        return user

    def _verify_vendor(self, user):
        """Business owners must have a verified ID (authentication/utils/iprs.py). The demo vendor
        gets an obviously fake one: ID number 00000000 and a generated "DEMO ID" picture."""
        from django.core.files.base import ContentFile

        from authentication.models import UserDocuments, Users

        Users.objects.filter(pk=user.pk).update(
            identifier_type="NationalId", identifier_number="00000000", iprs_verified="true",
        )
        user.refresh_from_db()
        if UserDocuments.objects.filter(owner=user, side="FRONT").exists():
            return
        from PIL import Image, ImageDraw

        img = Image.new("RGB", (640, 400), "#E5E7EB")
        ImageDraw.Draw(img).text((40, 180), "DEMO ID - NOT A REAL DOCUMENT", fill="#111827")
        buf = io.BytesIO()
        img.save(buf, "PNG")
        doc = UserDocuments(owner=user, document_type="NationalId", document_number="00000000", side="FRONT",
                            is_verified="true")
        doc.document.save("demo-id-front.png", ContentFile(buf.getvalue()), save=False)
        doc.save()

    # ------------------------------------------------------------------ orders

    def _orders(self):
        from authentication.models import Entities
        from retailers.models import CustomerOrders, RetailerReceipts

        from products.management.commands.load_demo_data import _Recorder

        have = CustomerOrders.objects.filter(draft_id__startswith=SEED_REF).count()
        want = self.o["orders"] - have
        if want <= 0:
            self.stdout.write(f"Orders: {have} seeded already")
            return

        shops = list(Entities.objects.filter(is_demo=True, entity_type__in=SHOP_TYPES).order_by("title"))
        stock = {
            s.pk: list(
                RetailerReceipts.objects.filter(entity=s, current_unit_quantity__gt=0, final_unit_selling_price__gt=0)
                .select_related("product").order_by("pk")
            )
            for s in shops
        }
        shops = [s for s in shops if stock[s.pk]]
        if not shops or not self.shoppers:
            self.stdout.write(self.style.WARNING("No demo shop has stock (or no shoppers), so no orders were made."))
            return

        cash = self._cash()
        made = paid = 0
        with _Recorder(), transaction.atomic():
            for n in range(have + 1, have + want + 1):
                shop = self.rng.choice(shops)
                lines = self.rng.sample(stock[shop.pk], k=min(len(stock[shop.pk]), self.rng.randint(1, 4)))
                status = self.rng.choices(
                    ["COMPLETED", "COLLECTED", "READY", "PROCESSING", "CANCELLED"], weights=[45, 20, 10, 15, 10],
                )[0]
                if self._order(n, shop, self.rng.choice(self.shoppers), lines, status, cash):
                    paid += 1
                made += 1
        self.stdout.write(f"Orders: {made} made ({paid} paid in cash), {have + made} seeded in all")

    def _cash(self):
        from payments.models import PaymentMethods

        method = PaymentMethods.objects.filter(title__iexact="CASH").first()
        if method is None:
            from authentication.utils.platform_entity import platform_entity

            method = PaymentMethods.objects.create(
                title="CASH", description="Cash at the counter", is_offline="true",
                entity=platform_entity(), owner=self.admin,
            )
        return method

    def _order(self, n, shop, shopper, receipts, status, cash):
        from authentication.utils.utils import generate_document_number, generate_reference_number
        from products.stock_service import deduct_customer_order
        from retailers.models import CustomerOrderItems, CustomerOrderPayment, CustomerOrders

        staff = shop.owner or self.vendor
        when = timezone.now() - timedelta(days=self.rng.randint(0, 29), minutes=self.rng.randint(0, 600))
        name = f"{shopper.first_name} {shopper.last_name}"
        order = CustomerOrders.objects.create(
            entity=shop, owner=shopper, user=shopper, customer=shopper,
            customer_name=name, recipient_name=name,
            order_origin="CUSTOMER", order_channel=self.rng.choice(["ANDROID", "WEB", "IOS"]),
            delivery_method="PICKUP", status="PROCESSING", draft_id=f"{SEED_REF}{n:04d}",
            order_number=generate_document_number(shop, staff, "CUSTOMERORDER"),
            reference_number=generate_reference_number(shop, staff),
            selected_payment_method=cash,
        )
        for r in receipts:
            qty = self.rng.randint(1, max(1, min(3, r.current_unit_quantity)))
            price = r.final_unit_selling_price or r.unit_selling_price
            CustomerOrderItems.objects.create(
                customer_order=order, retailer_receipt=r, entity=shop, owner=shopper,
                unit_of_issue=r.unit_of_receipt if r.unit_of_receipt in ("Piece", "Pack", "Bottle", "Box", "Carton") else "Piece",
                quantity=qty, purchased_quantity=qty, total_quantity=qty,
                item_price=price, item_price_total=Decimal(price) * qty,
                item_net_price=price, item_net_price_total=Decimal(price) * qty,
            )
        order.refresh_from_db()
        total = order.order_net_price_total or Decimal("0")

        is_paid = status in ("COMPLETED", "COLLECTED", "READY")
        if is_paid:
            CustomerOrderPayment.objects.create(
                entity=shop, customer_order=order, receiving_entity=shop, payment_method=cash,
                reference_number=order.reference_number or "", amount=total, currency="KES",
                narration="CUSTOMER_TO_RETAILER", status="SUCCESS", description="Demo cash payment", is_validated=True, owner=shopper,
            )
            deduct_customer_order(order)
            order.refresh_from_db()
        CustomerOrders.objects.filter(pk=order.pk).update(
            status=status,
            is_paid="true" if is_paid else "false",
            paid_total=total if is_paid else 0,
            balance_due=0 if is_paid else total,
            paid_at=when if is_paid else None,
            is_processed="true" if status != "PROCESSING" else "false",
            processed_at=when if status != "PROCESSING" else None,
            is_received="true" if status in ("COMPLETED", "COLLECTED") else "false",
            received_at=when if status in ("COMPLETED", "COLLECTED") else None,
            created=when,
        )
        return is_paid
