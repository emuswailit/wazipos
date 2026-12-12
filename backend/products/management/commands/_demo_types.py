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
#   Bank, Facilitator        an ACTIVE lending profile with demo float
#   Hospital, Clinic         departments and priced laboratory / radiology / physiotherapy
#                            services from the service catalogue
#   Realty                   rental properties with units
#   Courier, Delivery        a delivery agent and a small fleet (courier offices and prices:
#                            manage.py fill_approximate_prices --couriers)
#   SuperAgent               an APPROVED super agent profile
#   Church (hidden)          profile, groups and notices
# Insurance, Telco and Farm have no screens of their own yet beyond the team: they get their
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
        if Event.objects.filter(entity=e, title=title).exists():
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
    from charities.models import CharityAppeals, CharityProfiles, CharityWallets

    CharityProfiles.objects.update_or_create(charity=e, defaults={
        "category": "CHILDREN", "registration_number": "DEMO/NGO/0001", "tagline": "Every child in school, fed and safe",
        "about": "A demo charity: school feeding, uniforms and fees for children in informal settlements.",
        "is_listed": True, "verification": "VERIFIED", "verified_by": admin, "verified_at": timezone.now(),
    })
    CharityWallets.objects.update_or_create(charity=e, defaults={"holder": e.owner, "status": "ACTIVE",
                                                                  "note": "Demo: gifts go to the WaziPOS collection account"})
    for title, story, target, mins in [
        ("School lunches for 200 children", "KES 50 feeds a child for a day at our partner schools in Kibera.", 300000, 50),
        ("Back-to-school uniforms", "A full uniform costs KES 1,500. Help a child start the term with dignity.", 150000, 100),
    ]:
        if not CharityAppeals.objects.filter(charity=e, title=title).exists():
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
        route = OperationRoutes.objects.filter(entity=e, title=title).first()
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
        if not WifiTarrifs.objects.filter(entity=e, title=title).exists():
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


# ---------------------------------------------------------------- lenders

def lender(e, admin, out):
    from credit.models import LenderProfiles

    _, created = LenderProfiles.objects.get_or_create(entity=e, defaults={
        "status": "ACTIVE", "display_name": e.title, "regulator": "CBK_BANK" if e.entity_type == "Bank" else "CBK_DCP",
        "licence_number": "DEMO-LIC-0001", "segments": ["RETAILER_B2B", "WHOLESALER_B2B", "CUSTOMER", "FOOD"],
        "float_balance": Decimal("500000"), "terms": "Demo lender: no real money is lent.",
        "approved_by": admin, "approved_at": timezone.now(),
    })
    if created:
        out("lending profiles", 1)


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
        prop = Property.objects.filter(entity=e, title=title).first()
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


SEEDERS = {
    "EventOrganizer": events, "Charity": charity, "Sacco": sacco, "TransportCompany": transport_company,
    "InternetServiceProvider": isp, "Park": parking, "Parking": parking, "Bank": lender, "Facilitator": lender,
    "Hospital": hospital, "Clinic": hospital, "Realty": realty, "Courier": delivery, "Delivery": delivery,
    "SuperAgent": super_agent, "Church": church,
}
# Types whose demo business is complete with its profile, team and approval (no screens of their own yet).
PROFILE_ONLY = {"Insurance", "Telco", "Farm"}


def seed(by_type, admin, out, warn):
    """Run each type's seeder for its demo businesses; one failure never stops the others."""
    for etype, fn in SEEDERS.items():
        for e in by_type.get(etype, []):
            try:
                with transaction.atomic():
                    fn(e, admin, out)
            except Exception as ex:  # noqa: BLE001 - report, carry on
                warn(f"  {e.title} ({etype}): demo data not loaded ({type(ex).__name__}: {ex})")
