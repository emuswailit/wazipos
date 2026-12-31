# products/management/commands/_demo_types.py — demo data for the business types that have no
# catalogue (called by load_demo_data; the leading underscore keeps Django from listing it as a
# command). User rule (2026-12-12): every demo business of every type is complete.
#
# One seeder per entity type. Each runs in its own savepoint, so a failure is reported and the
# rest still load; every row saved during the load is recorded by load_demo_data (DemoRecord) so
# --purge removes it. Seeders are idempotent: what a business already has (same title) is skipped.
#
#   EventOrganizer           two events at a Nairobi venue, participants (one checked in)
#   Charity                  verified, listed profile; open campaigns; wallet marked active
#                            (demo gifts terminate in the WaziPOS collection account)
#   Sacco                    matatu routes with stages and fares (peak too), matatus, trips
#   TransportCompany         intercity bus routes with stops and fares, buses, trips
#                            (office-to-office fares: manage.py fill_approximate_prices --buses)
#   InternetServiceProvider  a hotspot router and its packages (hour / day / week / month)
#   Park, Parking            a parking station with slots
#   Hospital, Clinic         departments and priced laboratory / radiology / physiotherapy
#                            services from the service catalogue
#   Realty                   rental properties with units
#   Courier, Delivery        a delivery agent and a small fleet (courier offices and prices:
#                            manage.py fill_approximate_prices --couriers)
#   SuperAgent               an APPROVED super agent profile
#   Church (hidden)          profile, groups and notices
#   Farm                     plots, agrovet inputs, equipment, layers (14 days of records) and broilers,
#                            a dairy herd (one cow due, one under withdrawal, a week of milk), maize and
#                            greenhouse tomatoes, projects, expenses, a balance sheet; eggs, milk and
#                            tomatoes priced and listed so shoppers find the farm; three monthly
#                            customers (milk / egg standing orders, one bill paid, the hotel's overdue)
# Insurance and Telco have no screens of their own yet beyond the team: they get their
# business profile, team and approval only.

import random
import uuid
from datetime import time, timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

NAIROBI = (-1.2864, 36.8172)
FIRST = ["Wanjiru", "Otieno", "Achieng", "Kamau", "Mutua", "Njeri", "Kiprop", "Akinyi", "Mwangi", "Chebet", "Omondi", "Wambui"]
LAST = ["Kariuki", "Odhiambo", "Wekesa", "Mwende", "Kibet", "Nyambura", "Onyango", "Muthoni", "Barasa", "Jeptoo", "Maina", "Atieno"]


def _fields(model):
    return {f.name for f in model._meta.get_fields()}


def make(model, e, admin, **kw):
    """Create a row, filling entity / owner / created_by when the model has them."""
    names = _fields(model)
    if "entity" in names and "entity" not in kw:
        kw["entity"] = e
    if "owner" in names and "owner" not in kw:
        kw["owner"] = e.owner or admin
    if "created_by" in names and "created_by" not in kw:
        kw["created_by"] = admin
    return model.objects.create(**kw)


def demo_phone(i):
    return f"2547000{i:05d}"[:12]


# ---------------------------------------------------------------- events

def events(e, admin, out):
    from events.models import Event, EventParticipant

    now = timezone.now().replace(minute=0, second=0, microsecond=0)
    plans = [
        ("County Health Workers Training", "KICC, Harambee Avenue", 1, 2, Decimal("1500")),
        ("Small Business Digital Skills Workshop", "Sarit Expo Centre, Westlands", 7, 1, Decimal("1000")),
    ]
    rnd = random.Random(str(e.pk))
    for n, (title, venue, day, days, stipend) in enumerate(plans):
        if Event.objects.filter(entity=e, title__iexact=title).exists():
            continue
        start = (now + timedelta(days=day)).replace(hour=8)
        ev = make(Event, e, admin, title=title, venue=venue, description=f"{title} (demo event)",
                  latitude=Decimal(str(NAIROBI[0])), longitude=Decimal(str(NAIROBI[1])), geofence_m=400,
                  starts_at=start, ends_at=start + timedelta(days=days - 1, hours=9), stipend_amount=stipend)
        for i in range(12):
            p = EventParticipant.objects.create(
                event=ev, first_name=rnd.choice(FIRST), last_name=rnd.choice(LAST), gender=rnd.choice(["Male", "Female"]),
                id_type=EventParticipant.IdType.NATIONAL_ID,
                id_number=str(20000000 + rnd.randint(0, 9999999)), phone=demo_phone(n * 100 + i), added_by=admin,
                coupon_code=f"DEMO{uuid.uuid4().hex[:10].upper()}" if i < 3 else None,
            )
            if i < 3 and n == 0:
                EventParticipant.objects.filter(pk=p.pk).update(checked_in_at=start + timedelta(minutes=10 + i), checked_in_by=admin)
        out("events", 1)


# ---------------------------------------------------------------- charities

def charity(e, admin, out):
    from charities.models import CharityAppeals, CharityProfiles
    from payments.models import JambopayAccounts

    CharityProfiles.objects.update_or_create(charity=e, defaults={
        "category": "CHILDREN", "registration_number": "DEMO/NGO/0001", "tagline": "Every child in school, fed and safe",
        "about": "A demo charity: school feeding, uniforms and fees for children in informal settlements.",
        "is_listed": True, "verification": "VERIFIED", "verified_by": admin, "verified_at": timezone.now(),
    })
    w = JambopayAccounts.business(e) or JambopayAccounts(kind="BUSINESS", entity=e)
    w.holder, w.status, w.account_name = e.owner, "ACTIVE", e.title
    w.note = "Demo: gifts go to the WaziPOS collection account"
    w.save()
    for title, story, target, mins in [
        ("School lunches for 200 children", "KES 50 feeds a child for a day at our partner schools in Kibera.", 300000, 50),
        ("Back-to-school uniforms", "A full uniform costs KES 1,500. Help a child start the term with dignity.", 150000, 100),
    ]:
        if not CharityAppeals.objects.filter(charity=e, title__iexact=title).exists():
            CharityAppeals.objects.create(charity=e, title=title, story=story, target_amount=Decimal(target), minimum_amount=Decimal(mins),
                                          suggested_amounts="100,500,1000", ends_on=(timezone.now() + timedelta(days=60)).date(), created_by=admin)
            out("charity campaigns", 1)


# ---------------------------------------------------------------- transport

MATATU_ROUTES = [
    ("Route 46: CBD - Kawangware", [("CBD (Kencom)", 0), ("Yaya Centre", 50), ("Adams Arcade", 70), ("Kawangware", 100)]),
    ("Route 111: CBD - Ngong", [("CBD (Railways)", 0), ("Prestige", 60), ("Karen", 100), ("Ngong", 150)]),
]
BUS_ROUTES = [
    ("Nairobi - Mombasa", [("Nairobi", 0), ("Emali", 700), ("Voi", 1200), ("Mombasa", 1750)]),
    ("Nairobi - Kisumu", [("Nairobi", 0), ("Nakuru", 650), ("Kericho", 900), ("Kisumu", 1100)]),
]


def _routes(e, admin, out, routes, vehicle_type, scope, seats, plates, peak):
    from transport.models import Destinations, OperationRoutes, Trip, Vehicles

    made = []
    for title, stops in routes:
        route = OperationRoutes.objects.filter(entity=e, title__iexact=title).first()
        if route is None:
            route = make(OperationRoutes, e, admin, title=title, description="Demo route",
                         morning_peak_start=time(6, 0), morning_peak_end=time(9, 0),
                         evening_peak_start=time(17, 0), evening_peak_end=time(20, 0))
            first = stops[0][0]
            for i, (stop, fare) in enumerate(stops[1:], start=1):
                make(Destinations, e, admin, route=route, title=f"{first} - {stop}", destination_from=first, destination_to=stop,
                     fare=Decimal(fare), fare_peak=Decimal(int(fare * peak)), is_route_start=False, is_route_end=i == len(stops) - 1)
            out("routes", 1)
        made.append(route)
    for i, plate in enumerate(plates):
        if Vehicles.objects.filter(entity=e, registration=plate).exists():
            continue
        v = make(Vehicles, e, admin, vehicle_type=vehicle_type, service_scope=scope, seats=seats, registration=plate,
                 title=f"{plate} ({vehicle_type})", vehicle_make="Isuzu" if vehicle_type != "Bus" else "Scania",
                 vehicle_model="NQR" if vehicle_type != "Bus" else "K360", description="Demo vehicle")
        route = made[i % len(made)]
        v.routes.add(route)
        make(Trip, e, admin, route=route, vehicle=v, title=f"{route.title} - {plate}")
        out("vehicles", 1)


def sacco(e, admin, out):
    _routes(e, admin, out, MATATU_ROUTES, "Matatu", "INTRACITY", 33, ["KDA 101D", "KDB 202D", "KDC 303D", "KDD 404D"], 1.5)


def transport_company(e, admin, out):
    _routes(e, admin, out, BUS_ROUTES, "Bus", "INTERCITY", 49, ["KCZ 501B", "KDA 602B", "KDB 703B"], 1.2)


# ---------------------------------------------------------------- wifi

def isp(e, admin, out):
    from wifi.models import WifiRouters, WifiTarrifs

    router = WifiRouters.objects.filter(entity=e).first()
    if router is None:
        router = make(WifiRouters, e, admin, title="Demo hotspot (shop front)", router_ip="10.10.10.1", nas_id=f"demo-{str(e.pk)[:8]}",
                      contact=demo_phone(900), brand="MikroTik", model="hAP ac2", description="Demo router: no real hotspot behind it")
        out("wifi routers", 1)
    for title, price, length, unit in [("1 hour", 20, 1, "HOUR"), ("1 day", 50, 1, "DAY"), ("1 week", 250, 1, "WEEK"), ("1 month", 800, 1, "MONTH")]:
        if not WifiTarrifs.objects.filter(entity=e, title__iexact=title).exists():
            make(WifiTarrifs, e, admin, title=title, price=Decimal(price), length=length, duration=unit, router=router,
                 description=f"Unlimited browsing for {title}")
            out("wifi packages", 1)


# ---------------------------------------------------------------- parking

def parking(e, admin, out):
    from parking.models import ParkingSlot, ParkingStation

    station = ParkingStation.objects.filter(entity=e).first()
    if station is None:
        station = make(ParkingStation, e, admin, title="Demo parking - Moi Avenue")
        out("parking stations", 1)
    have = set(ParkingSlot.objects.filter(parking_station=station).values_list("title", flat=True))
    for i in range(1, 21):
        title = f"Bay {i:02d}"
        if title not in have:
            make(ParkingSlot, e, admin, parking_station=station, title=title, is_occupied="true" if i % 4 == 0 else "false")
            out("parking slots", 1)


# SHELVED 2026-12-30: original code, kept to restore
# # ---------------------------------------------------------------- lenders
#
# def lender(e, admin, out):
#     from credit.models import LenderProfiles
#
#     _, created = LenderProfiles.objects.get_or_create(entity=e, defaults={
#         "status": "ACTIVE", "display_name": e.title, "regulator": "CBK_BANK" if e.entity_type == "Bank" else "CBK_DCP",
#         "licence_number": "DEMO-LIC-0001", "segments": ["RETAILER_B2B", "WHOLESALER_B2B", "CUSTOMER", "FOOD"],
#         "float_balance": Decimal("500000"), "terms": "Demo lender: no real money is lent.",
#         "approved_by": admin, "approved_at": timezone.now(),
#     })
#     if created:
#         out("lending profiles", 1)
# END SHELVED
# ---------------------------------------------------------------- hospitals / clinics

def hospital(e, admin, out):
    from authentication.models import Departments
    from hospitals.models import EntityLaboratoryServices, EntityPhysiotherapyServices, EntityRadiologyServices

    depts = {}
    for kind, title in [("CLINIC", "Outpatient clinic"), ("LABORATORY", "Laboratory"), ("RADIOLOGY", "Radiology"),
                        ("PHYSIOTHERAPY", "Physiotherapy"), ("PHARMACY", "Pharmacy")]:
        d = Departments.objects.filter(entity=e, department_type=kind).first()
        if d is None:
            d = make(Departments, e, admin, title=title, department_type=kind, description="Demo department")
            out("departments", 1)
        depts[kind] = d
    try:
        from services.models import LaboratoryServices, PhysiotherapyServices, RadiologyServices
    except ImportError:
        return
    rnd = random.Random(str(e.pk))
    for master, entity_model, field, dept, low, high in [
        (LaboratoryServices, EntityLaboratoryServices, "laboratory_service", "LABORATORY", 300, 2500),
        (RadiologyServices, EntityRadiologyServices, "radiology_service", "RADIOLOGY", 1500, 9000),
        (PhysiotherapyServices, EntityPhysiotherapyServices, "physiotherapy_service", "PHYSIOTHERAPY", 1000, 3500),
    ]:
        have = set(entity_model.objects.filter(entity=e).values_list(f"{field}_id", flat=True))
        for svc in master.objects.order_by("title")[:12]:
            if svc.pk not in have:
                make(entity_model, e, admin, **{field: svc}, department=depts[dept], charge=Decimal(rnd.randrange(low, high, 50)))
                out("hospital services", 1)


# ---------------------------------------------------------------- realty

def realty(e, admin, out):
    from properties.models import Property, PropertyUnits

    for title, ptype, estate, units in [
        ("Demo Court Apartments", "APARTMENT", "Kilimani", [("A1", "APARTMENT", 2, 45000), ("A2", "APARTMENT", 2, 45000), ("B1", "APARTMENT", 3, 65000), ("B2", "BEDSITTER", 0, 15000)]),
        ("Demo Business Park", "COMMERCIAL", "Industrial Area", [("Shop 1", "OTHER", 0, 30000), ("Shop 2", "OTHER", 0, 30000), ("Warehouse", "WAREHOUSE", 0, 120000)]),
    ]:
        prop = Property.objects.filter(entity=e, title__iexact=title).first()
        if prop is None:
            prop = make(Property, e, admin, title=title, description=f"{title} (demo property)", town="Nairobi", estate=estate,
                        street_address="Demo Road", property_number="1", property_type=ptype, disposal_type="RENTAL",
                        number_of_units=len(units), total_floors=3, is_published="true")
            out("properties", 1)
        for name, utype, beds, rent in units:
            if not PropertyUnits.objects.filter(property=prop, title=name).exists():
                make(PropertyUnits, e, admin, property=prop, title=name, property_unit_type=utype, bedrooms=beds, bathrooms=max(1, beds),
                     price=Decimal(rent), disposal_type="RENTAL", reference_number=f"DEMO-{uuid.uuid4().hex[:10].upper()}",
                     is_available="true", description="Demo unit")
                out("property units", 1)


# ---------------------------------------------------------------- delivery / courier

def delivery(e, admin, out):
    from logistics.models import DeliveryAgent, FleetVehicle

    agent = DeliveryAgent.objects.filter(entity=e).first()
    if agent is None and e.owner_id:
        agent = make(DeliveryAgent, e, admin, user=e.owner, mode="MOTORBIKE" if e.entity_type == "Delivery" else "VAN",
                     max_weight_kg=Decimal("30" if e.entity_type == "Delivery" else "800"), vehicle_registration="KMEA 123X",
                     is_active=True, is_available=True)
        out("delivery agents", 1)
    fleet = [("MOTORBIKE", "KMEB 456Y", "Boxer 150", 30), ("MOTORBIKE", "KMEC 789Z", "TVS HLX 125", 30), ("VAN", "KDE 111V", "Toyota Probox", 400)]
    if e.entity_type == "Courier":
        fleet = [("TRUCK", "KDF 222T", "Isuzu FRR", 5000), ("VAN", "KDG 333V", "Toyota Hiace", 1000)]
    for kind, reg, mm, cap in fleet:
        if not FleetVehicle.objects.filter(entity=e, registration=reg).exists():
            make(FleetVehicle, e, admin, kind=kind, registration=reg, make_model=mm, capacity_kg=Decimal(cap), default_driver=agent,
                 insurance_expiry=(timezone.now() + timedelta(days=200)).date(), inspection_expiry=(timezone.now() + timedelta(days=120)).date())
            out("fleet vehicles", 1)


# ---------------------------------------------------------------- network / church

# Sellers that deliver: without an active delivery person of its own a business is
# pickup only (core/shop_status.py), so each selling demo gets one (its owner, on a motorbike).
SELLER_DELIVERY_TYPES = {
    "GeneralRetailer", "PharmaceuticalRetailer", "AgrovetRetailer", "Boutique", "Grocery", "Dispensary",
    "GeneralWholesaler", "PharmaceuticalWholesaler", "AgrovetWholesaler",
    "GeneralDistributor", "PharmaceuticalDistributor", "AgrovetDistributor",
    "Manufacturer", "GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer",
    "Restaurant", "Hotel", "Bar", "Farm",
}


def seller_delivery_person(e, admin, out):
    from logistics.models import DeliveryAgent

    if not e.owner_id or DeliveryAgent.objects.filter(entity=e, is_active=True).exists():
        return
    make(DeliveryAgent, e, admin, user=e.owner, mode="MOTORBIKE", max_weight_kg=Decimal("30"),
         vehicle_registration="KMED 246D", is_active=True, is_available=True)
    out("delivery agents", 1)


def super_agent(e, admin, out):
    from network.models import SuperAgentProfile

    _, created = SuperAgentProfile.objects.get_or_create(entity=e, defaults={
        "status": "APPROVED", "registration_kind": "BUSINESS_NAME", "registration_number": "DEMO-BN-0001",
        "registered_name": e.title, "reviewed_by": admin, "reviewed_at": timezone.now(), "review_note": "Demo super agent",
    })
    if created:
        out("super agent profiles", 1)


def church(e, admin, out):
    from churches.models import Announcements, ChurchProfiles, Groups

    ChurchProfiles.objects.get_or_create(entity=e, defaults={"denomination": "Demo Fellowship", "about": "A demo church.", "is_listed": True})
    for name, kind, meets in [("Youth fellowship", "YOUTH", "Saturdays 2pm"), ("Praise team", "CHOIR", "Thursdays 6pm"), ("Women's guild", "WOMEN", "Sundays after service")]:
        if not Groups.objects.filter(church=e, name=name).exists():
            Groups.objects.create(church=e, name=name, kind=kind, meets=meets)
            out("church groups", 1)
    if not Announcements.objects.filter(church=e).exists():
        Announcements.objects.create(church=e, title="Harvest Sunday", body="Join us for Harvest Sunday next month. (Demo notice)", created_by=admin, pinned=True)
        out("church notices", 1)


# ---------------------------------------------------------------- farm

def farm(e, admin, out):
    """A working mixed farm: layers + broilers, a small dairy herd, maize and greenhouse tomatoes.

    Driven through the farm's own services (as its admin, acting in this business, never saved on
    the user), so stock, projects, schedules, expenses and the shop listing all behave like the app."""
    import copy

    from farms import books, crops, livestock, services
    from farms.models import Animal, FarmBalanceItem, FarmEquipment, FarmInput, FarmPlot, FarmProduce, Flock, Planting

    if Flock.objects.filter(entity=e).exists():
        return  # already a working farm
    u = copy.copy(admin)
    u.entity = e  # in memory only: the farm services act in the current business
    today = timezone.localdate()
    ago = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731
    rnd = random.Random(str(e.pk))

    plots = {}
    for title, kind, acres, use in [
        ("Layers house", "POULTRY", "0.10", "Isa Brown layers"), ("Broiler house", "POULTRY", "0.08", "Cobb 500 broilers"),
        ("Dairy unit", "DAIRY", "0.50", "Friesian & Ayrshire cows"), ("Block A", "FIELD", "3.00", "Maize H614"),
        ("Greenhouse 1", "GREENHOUSE", "0.12", "Tomatoes Anna F1"),
    ]:
        plots[title] = FarmPlot.objects.filter(entity=e, title__iexact=title).first() or FarmPlot.objects.get(
            pk=services.save_plot(u, {"title": title, "kind": kind, "size_acres": acres, "current_use": use})["id"])
    out("farm plots", len(plots))

    # Store: inputs bought from the agrovet (each receipt books its expense, like the app).
    inputs = {}
    for title, cat, unit, cost, qty, reorder, extra in [
        ("Layers mash 70kg", "FEED", "bag", "3400", "30", "6", {}),
        ("Broiler finisher 70kg", "FEED", "bag", "3800", "12", "3", {}),
        ("Dairy meal 70kg", "FEED", "bag", "2900", "15", "4", {}),
        ("DAP fertiliser 50kg", "FERTILISER", "bag", "3500", "6", "2", {}),
        ("CAN fertiliser 50kg", "FERTILISER", "bag", "2800", "6", "2", {}),
        ("Newcastle (Lasota) vaccine 100 doses", "VET", "vial", "350", "6", "2", {"withdrawal_eggs_days": 0}),
        ("Oxytetracycline 20% injection 100ml", "VET", "bottle", "650", "4", "1", {"withdrawal_milk_days": 4, "withdrawal_meat_days": 28}),
        ("Mancozeb fungicide 1kg", "AGROCHEMICAL", "packet", "900", "5", "1", {"phi_days": 7}),
        ("Egg trays (pack of 140)", "PACKAGING", "pack", "1300", "4", "1", {}),
    ]:
        item = FarmInput.objects.filter(entity=e, title__iexact=title).first()
        if item is None:
            item = FarmInput.objects.get(pk=services.save_input(u, {"title": title, "category": cat, "unit": unit, "reorder_level": reorder})["id"])
            for k, v in extra.items():
                setattr(item, k, v)
            if extra:
                item.save()
            services.receive_input(u, {"item": str(item.pk), "quantity": qty, "unit_cost": cost,
                                       "supplier": "Demo agrovet", "receipt_number": f"DEMO-{rnd.randint(1000, 9999)}"})
            item.refresh_from_db()
        inputs[title] = item
    out("farm inputs", len(inputs))

    for title, cat, cost in [("Knapsack sprayer 16L", "SPRAYER", "4500"), ("Milking machine (2 bucket)", "MILKING", "95000"),
                             ("Water pump 2 inch", "PUMP", "28000"), ("Wheelbarrow", "TOOL", "6500")]:
        if not FarmEquipment.objects.filter(entity=e, title__iexact=title).exists():
            services.save_equipment(u, {"title": title, "category": cat, "purchase_cost": cost, "purchase_date": ago(200),
                                        "record_expense": True, "supplier": "Demo hardware"})
            out("farm equipment", 1)

    # Poultry: a laying flock with two weeks of records (eggs go to the store as trays), broilers growing.
    layers = Flock.objects.get(pk=livestock.save_flock(u, {
        "title": "Layers batch 1 (Isa Brown)", "kind": "LAYERS", "breed": "Isa Brown", "house": str(plots["Layers house"].pk),
        "hatched_on": ago(210), "placed_on": ago(208), "placed_count": "500", "chick_cost": "120", "supplier": "Demo hatchery"})["id"])
    broilers = Flock.objects.get(pk=livestock.save_flock(u, {
        "title": "Broilers batch 4 (Cobb 500)", "kind": "BROILERS", "breed": "Cobb 500", "house": str(plots["Broiler house"].pk),
        "hatched_on": ago(24), "placed_on": ago(24), "placed_count": "300", "chick_cost": "95", "supplier": "Demo hatchery"})["id"])
    out("farm flocks", 2)
    for n in range(14, 0, -1):
        livestock.record_flock_day(u, {"flock": str(layers.pk), "day": ago(n), "mortality": rnd.choice([0, 0, 0, 1]),
                                       "feed_kg": str(55 + rnd.randint(-3, 3)), "feed_input": str(inputs["Layers mash 70kg"].pk),
                                       "eggs": str(rnd.randint(395, 430)), "eggs_broken": str(rnd.randint(2, 8)),
                                       "temp_min_c": "17.5", "temp_max_c": str(24 + rnd.randint(0, 3))})
        livestock.record_flock_day(u, {"flock": str(broilers.pk), "day": ago(n), "mortality": rnd.choice([0, 0, 1, 2]),
                                       "feed_kg": str(round(8 + (24 - n) * 1.6, 1)), "feed_input": str(inputs["Broiler finisher 70kg"].pk),
                                       "avg_weight_g": str(int(500 + (24 - n) * 60)), "temp_min_c": "22", "temp_max_c": "28"})
    out("farm flock days", 28)

    # Dairy: four cows, one pregnant and due soon, one under antibiotic withdrawal, a week of milk.
    unit = str(plots["Dairy unit"].pk)
    cows = []
    for tag, name, breed, calved, cost in [("KE-101", "Wanjiku", "Friesian", 60, "120000"), ("KE-102", "Neema", "Ayrshire", 120, "95000"),
                                           ("KE-103", "Baraka", "Friesian", 200, "110000"), ("KE-104", "Zawadi", "Jersey", 45, "85000")]:
        if Animal.objects.filter(entity=e, tag=tag).exists():
            continue
        cows.append(Animal.objects.get(pk=livestock.save_animal(u, {
            "tag": tag, "name": name, "breed": breed, "sex": "F", "species": "CATTLE", "purpose": "DAIRY", "unit": unit,
            "born_on": ago(365 * 4), "in_milk": True, "lactation_number": 2, "last_calved_on": ago(calved), "purchase_cost": cost,
            "weight_kg": "480"})["id"]))
    out("farm animals", len(cows))
    if len(cows) == 4:
        due = cows[2]
        livestock.record_animal_event(u, {"animal": str(due.pk), "kind": "SERVICE", "happened_on": ago(255), "details": {"straw": "Demo AI straw"}})
        livestock.record_animal_event(u, {"animal": str(due.pk), "kind": "PREG_CHECK", "happened_on": ago(190), "details": {"result": "POSITIVE"}})
        livestock.record_animal_event(u, {"animal": str(cows[1].pk), "kind": "HEAT", "happened_on": ago(3)})
        livestock.record_animal_event(u, {"animal": str(cows[3].pk), "kind": "TREATMENT", "happened_on": ago(2), "note": "Mastitis, left front quarter",
                                          "input": str(inputs["Oxytetracycline 20% injection 100ml"].pk), "quantity": "1"})
        base = {cows[0].pk: 14, cows[1].pk: 10, cows[2].pk: 6, cows[3].pk: 9}
        for n in range(7, -1, -1):
            for session in ("AM", "PM"):
                livestock.record_milk(u, {"milked_on": ago(n), "session": session, "records": [
                    {"animal": str(c.pk), "litres": str(base[c.pk] + rnd.randint(-1, 1)), "to_calves": "0"} for c in cows]})
        out("farm milk sessions", 16)

    # Crops: maize in Block A (top-dressed), greenhouse tomatoes sprayed and picking.
    maize = Planting.objects.get(pk=crops.save_planting(u, {
        "plot": str(plots["Block A"].pk), "crop": "Maize", "variety": "H614", "season": "Long rains 2026", "area_acres": "3",
        "planted_on": ago(70), "expected_harvest_on": ago(-80), "expected_yield": "90", "yield_unit": "bag"})["id"])
    services.issue_input(u, {"item": str(inputs["DAP fertiliser 50kg"].pk), "quantity": "3", "planting": str(maize.pk), "plot": str(maize.plot_id), "note": "Planting fertiliser"})
    services.issue_input(u, {"item": str(inputs["CAN fertiliser 50kg"].pk), "quantity": "3", "planting": str(maize.pk), "plot": str(maize.plot_id), "note": "Top-dressing"})
    tomato = Planting.objects.get(pk=crops.save_planting(u, {
        "plot": str(plots["Greenhouse 1"].pk), "crop": "Tomatoes", "variety": "Anna F1", "season": "2026", "area_acres": "0.12",
        "planted_on": ago(95), "expected_harvest_on": ago(-60), "expected_yield": "4000", "yield_unit": "kg"})["id"])
    crops.record_spray(u, {"planting": str(tomato.pk), "input": str(inputs["Mancozeb fungicide 1kg"].pk), "quantity": "1", "sprayed_on": ago(12)})
    for n in (9, 6, 3):
        services.record_harvest(u, {"planting": str(tomato.pk), "quantity": str(rnd.randint(110, 150)), "harvested_on": ago(n), "grade": "Grade 1"})
    out("farm plantings", 2)

    # Produce on the market: priced and listed, so shoppers searching "eggs", "milk", "tomatoes" find the farm.
    for p in FarmProduce.objects.filter(entity=e):
        price = {"EGGS": "390", "DAIRY": "60", "VEGETABLES": "80"}.get(p.category)
        if price:
            services.save_produce(u, {"produce": str(p.pk), "unit_price": price, "is_listed": True,
                                      "min_order": "1", "description": f"Fresh from the farm (demo): {p.title.lower()}."})
            out("farm produce listed", 1)

    # Monthly customers: milk every morning, eggs on Fridays; one bill paid, one overdue (demo farms never SMS).
    from farms import accounts
    from farms.models import FarmCustomer

    milk = FarmProduce.objects.filter(entity=e, category="DAIRY").first()
    eggs = FarmProduce.objects.filter(entity=e, category="EGGS").first()
    if milk and eggs and not FarmCustomer.objects.filter(entity=e).exists():
        accounts.save_billing_settings(u, {"pay_instructions": "Pay to M-Pesa till 000000 (demo), account: your phone"})
        plans = [
            ("Grace Wanjiru", "HOUSEHOLD", "Morning round", [(milk, "2", "1234567", None)], 1),
            ("Mama Oliech Hotel", "HOTEL", "Morning round", [(milk, "10", "123456", "55"), (eggs, "2", "5", "370")], 5),
            ("Kiambu Day School", "SCHOOL", "School run", [(milk, "15", "12345", "55")], 1),
        ]
        for n, (name, kind, route, lines, bill_day) in enumerate(plans):
            c = FarmCustomer.objects.get(pk=accounts.save_customer(u, {
                "name": name, "phone": demo_phone(900 + n), "kind": kind, "route": route, "address": f"{route}, demo address",
                "bill_day": bill_day, "pay_within_days": 7, "hold_after_days": 14 if kind == "HOTEL" else 0,
                "credit_limit": "20000" if kind != "HOUSEHOLD" else "0", "started_on": ago(70),
                "lines": [{"produce": str(p.pk), "quantity": q, "days": d, "unit_price": pr} for p, q, d, pr in lines]})["id"])
            # Last month's drops (billed: the hotel's bill is now overdue), then this week's.
            for back in list(range(40, 33, -1)) + list(range(6, 0, -1)):
                day = today - timedelta(days=back)
                items = [{"produce": str(p.pk), "quantity": q} for p, q, d, pr in lines if str(day.isoweekday()) in d]
                if items:
                    try:
                        if n == 0 and back == 2:  # Grace was away: missed, so today's round brings double
                            accounts.record_missed(u, {"customer": str(c.pk), "day": day.isoformat(), "reason": "CUSTOMER_AWAY",
                                                       "note": "Gate locked, neighbour says she travelled", "carry": True})
                        else:
                            accounts.record_delivery(u, {"customer": str(c.pk), "day": day.isoformat(), "items": items, "despite_hold": True})
                    except services.FarmError:
                        pass  # store ran short that day
            bill = accounts.make_bill(c, today - timedelta(days=33), user=u, notify=False)
            if bill is not None and kind != "HOTEL":
                accounts.record_payment(u, {"customer": str(c.pk), "amount": str(bill.amount), "method": "MOBILE_MONEY",
                                            "reference": f"DEMO{rnd.randint(100000, 999999)}", "paid_on": ago(28)})
            out("farm monthly customers", 1)

    # Close out past tasks so the to-do list looks lived in; the rest stay due.
    from farms.models import FarmTask

    for t in FarmTask.objects.filter(entity=e, status="TODO", due_on__lt=today - timedelta(days=1))[:60]:
        services.set_task_status(u, {"task": str(t.pk), "status": "DONE"})

    # Running costs (EntityExpenses) and the opening balance sheet.
    for cat, amount, days, payee, note, proj in [
        ("LABOUR", "18000", 20, "Farm hands", "Casual labour (weeding Block A)", maize.project),
        ("VET & DRUGS", "2500", 10, "Demo vet", "Vet visit: herd check", None),
        ("WATER & POWER", "4200", 15, "Kenya Power", "Electricity (brooder, milking machine)", None),
        ("TRANSPORT", "1500", 5, "Boda rider", "Eggs to the market", layers.project),
    ]:
        services.add_expense(e, u, cat, Decimal(amount), today - timedelta(days=days), payee=payee, note=note, project=proj)
    out("farm expenses", 4)
    if not FarmBalanceItem.objects.filter(entity=e).exists():
        for kind, title, amount in [("CASH", "Cash and M-Pesa", "86000"), ("LAND", "Farm land (5 acres)", "4500000"),
                                    ("RECEIVABLE", "Hotel owes for milk", "12000"), ("LOAN", "Equipment loan (demo bank)", "150000"),
                                    ("PAYABLE", "Agrovet credit", "18500")]:
            books.save_balance_item(u, {"kind": kind, "title": title, "amount": amount, "as_of": ago(0)})
        out("farm balance items", 5)

SEEDERS = {
    "EventOrganizer": events, "Charity": charity, "Sacco": sacco, "TransportCompany": transport_company,
    # SHELVED 2026-12-30: original code, kept to restore
    # "InternetServiceProvider": isp, "Park": parking, "Parking": parking, "Bank": lender, "Facilitator": lender,
    "InternetServiceProvider": isp, "Park": parking, "Parking": parking,
    "Hospital": hospital, "Clinic": hospital, "Realty": realty, "Courier": delivery, "Delivery": delivery,
    "SuperAgent": super_agent, "Church": church, "Farm": farm,
}
# Types whose demo business is complete with its profile, team and approval (no screens of their own yet).
# SHELVED 2026-12-30: original code, kept to restore
# PROFILE_ONLY = {"Insurance", "Telco"}
PROFILE_ONLY = {"Insurance", "Telco", "Bank", "Facilitator"}  # lending (WaziPOS Credit) is shelved


def seed(by_type, admin, out, warn):
    """Run each type's seeder for its demo businesses; one failure never stops the others."""
    for etype, fn in SEEDERS.items():
        for e in by_type.get(etype, []):
            try:
                with transaction.atomic():
                    fn(e, admin, out)
            except Exception as ex:  # noqa: BLE001 - report, carry on
                warn(f"  {e.title} ({etype}): demo data not loaded ({type(ex).__name__}: {ex})")
    for etype in SELLER_DELIVERY_TYPES:
        for e in by_type.get(etype, []):
            try:
                with transaction.atomic():
                    seller_delivery_person(e, admin, out)
            except Exception as ex:  # noqa: BLE001
                warn(f"  {e.title} ({etype}): no demo delivery person ({type(ex).__name__}: {ex})")
