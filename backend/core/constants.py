# core/constants.py

from enum import Enum


# =====================================================================
# Existing constants
# =====================================================================

TRUE_FALSE_OPTIONS = (
    ("true", "true"),
    ("false", "false"),
)

RECURRENCE_PERIOD_OPTIONS = (
    ("DAILY", "DAILY"),
    ("WEEKLY", "WEEKLY"),
    ("MONTHLY", "MONTHLY"),
    ("QUARTERLY", "QUARTERLY"),
    ("YEARLY", "YEARLY"),
)

UNITS_OF_ISSUE_CHOICES = (
    ("Pack", "Pack"),
    ("Piece", "Piece"),
    ("Box", "Box"),
    ("Carton", "Carton"),
    ("Strip", "Strip"),
    ("Bottle", "Bottle"),
    ("Tube", "Tube"),
    ("Sachet", "Sachet"),
)


# =====================================================================
# Entity types
# =====================================================================

class EntityType(Enum):
    """
    All entity types in the system. The `.value` is what's stored
    on `Entities.entity_type` and inside `Products.allowed_entities`.
    """

    # Bars sell drinks and other bar merchandise only (cigarettes, condoms…).
    # Bar ⊂ Restaurant (adds food) ⊂ Hotel (adds rooms and services).
    BAR = "Bar"
    BANK = "Bank"
    # Barbershops and salons: bookable services, consumables, one bill (salons app).
    BARBERSHOP = "Barbershop"
    SALON = "Salon"
    # Garages and car washes: the same bookings app (salons/) with bays instead of chairs,
    # mechanics / washers instead of stylists, and the vehicle on every booking.
    GARAGE = "Garage"
    CAR_WASH = "CarWash"
    CLINIC = "Clinic"
    COURIER = "Courier"
    DEFAULT = "Default"
    DELIVERY = "Delivery"
    DISPENSARY = "Dispensary"
    # Events organisers: events, participants (Excel / CSV), QR check-in / check-out and
    # stipends paid from their collection wallet (events app).
    EVENT_ORGANIZER = "EventOrganizer"
    GENERAL_DISTRIBUTOR = "GeneralDistributor"
    PHARMACEUTICAL_DISTRIBUTOR = "PharmaceuticalDistributor"
    FARM = "Farm"
    # Lends to traders on WaziPOS Credit (digital credit providers, microfinance, SACCOs, fintechs).
    FACILITATOR = "Facilitator"
    # Super agents: run a network of agents who onboard businesses (network app). WaziPOS approves them.
    SUPER_AGENT = "SuperAgent"
    GROCERY = "Grocery"
    HOSPITAL = "Hospital"
    HOTEL = "Hotel"
    INTERNET_SERVICE_PROVIDER = "InternetServiceProvider"
    INSURANCE = "Insurance"
    GENERAL_MANUFACTURER = "GeneralManufacturer"
    PHARMACEUTICAL_MANUFACTURER = "PharmaceuticalManufacturer"
    PARK = "Park"
    PARKING = "Parking"
    # Book publishers: own their titles in the product master and sell them like a
    # general manufacturer (to distributors). Not billed (no WaziPOS Tokens).
    PUBLISHER = "Publisher"
    # Churches: family register, groups, notices, weekly programme, SMS (churches app). Not billed.
    CHURCH = "Church"
    # Charities: collect donations in their own JamboPay wallet and pay out from it (charities app). Not billed.
    CHARITY = "Charity"
    # Agrovets: vet medicines (OTC / prescription-only / controlled), agrochemicals, seeds,
    # feeds, tools. A retail shop (retailers app) with the dispensing checks (retailers/dispensing.py).
    AGROVET_RETAILER = "AgrovetRetailer"
    # The agrovet supply chain mirrors the pharmaceutical one:
    # AgrovetManufacturer -> AgrovetDistributor -> AgrovetWholesaler -> AgrovetRetailer.
    AGROVET_WHOLESALER = "AgrovetWholesaler"
    AGROVET_DISTRIBUTOR = "AgrovetDistributor"
    AGROVET_MANUFACTURER = "AgrovetManufacturer"
    # Boutiques: clothes, shoes, bags in sizes and colours (products.ProductVariant; each
    # size / colour is its own stock line with its own price).
    BOUTIQUE = "Boutique"
    GENERAL_RETAILER = "GeneralRetailer"
    PHARMACEUTICAL_RETAILER = "PharmaceuticalRetailer"
    REALTY = "Realty"
    RESTAURANT = "Restaurant"
    SACCO = "Sacco"
    TRANSPORT_COMPANY = "TransportCompany"
    TELCO = "Telco"
    GENERAL_WHOLESALER = "GeneralWholesaler"
    PHARMACEUTICAL_WHOLESALER = "PharmaceuticalWholesaler"

    @classmethod
    def choices(cls):
        """Django choices list for model fields."""
        return [(member.value, member.value) for member in cls]

    @classmethod
    def values(cls):
        """Plain list of all string values."""
        return [member.value for member in cls]

    @classmethod
    def default_entities(cls):
        """
        Default value for Products.allowed_entities.
        Returned as a fresh list each call to avoid mutable-default bugs.
        """
        return [
            cls.GENERAL_WHOLESALER.value,
            cls.GENERAL_RETAILER.value,
        ]

    # -----------------------------------------------------------------
    # Tier / domain groupings
    # -----------------------------------------------------------------

    @classmethod
    def wholesaler_types(cls):
        return {
            cls.GENERAL_WHOLESALER.value,
            cls.PHARMACEUTICAL_WHOLESALER.value,
            cls.AGROVET_WHOLESALER.value,
        }

    @classmethod
    def retailer_types(cls):
        return {
            cls.GENERAL_RETAILER.value,
            cls.PHARMACEUTICAL_RETAILER.value,
            cls.AGROVET_RETAILER.value,
            cls.BOUTIQUE.value,
        }

    @classmethod
    def agrovet_types(cls):
        return {
            cls.AGROVET_WHOLESALER.value,
            cls.AGROVET_RETAILER.value,
            cls.AGROVET_DISTRIBUTOR.value,
            cls.AGROVET_MANUFACTURER.value,
        }

    @classmethod
    def pharma_types(cls):
        return {
            cls.PHARMACEUTICAL_WHOLESALER.value,
            cls.PHARMACEUTICAL_RETAILER.value,
            cls.PHARMACEUTICAL_DISTRIBUTOR.value,
            cls.PHARMACEUTICAL_MANUFACTURER.value,
        }

    @classmethod
    def general_types(cls):
        return {
            cls.GENERAL_WHOLESALER.value,
            cls.GENERAL_RETAILER.value,
            cls.GENERAL_DISTRIBUTOR.value,
            cls.GENERAL_MANUFACTURER.value,
            cls.PUBLISHER.value,
        }


# retailers/constants.py

WHOLESALER_ENTITY_TYPES = [
    "GeneralWholesaler",
    "PharmaceuticalWholesaler",
    "AgrovetWholesaler",
]

REQUEST_EXPIRY_DAYS = 14