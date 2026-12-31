# billing/pricing.py — WaziPOS Tokens: what a unit of work costs.
#
# One token = KES 1. Businesses buy tokens in packs (bigger packs carry bonus
# tokens) and every order they process uses a few, priced on the order's value:
#
#   tokens = clamp(value x rate, min, max) x volume discount
#
#   * rate / min / max depend on the kind of order (a KES 80 duka sale and a
#     KES 400,000 distributor invoice are not the same amount of work or value);
#   * the volume discount grows with the number of orders the business has
#     processed this month, so busy shops pay less per order;
#   * a monthly ceiling per kind of business: past it, orders are free for the
#     rest of the month. Nobody pays more than a busy shop's fair monthly fee.
#
# There is no free trial. On approval a business gets welcome tokens: enough for a
# month at its monthly ceiling (welcome_tokens), valid for TOKEN_DAYS; whatever
# is left then expires. Orders use them like bought tokens, so the owner sees the
# real price of every order from day one.
#
# Everything here is deterministic and easy to explain on the billing screen.

from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings

TOKEN_KES = Decimal("1")  # price of one token
# Every token lasts this many days (Omaria, 2026-12-31): bought and free, business and personal
# (aiconsole/lots.py). The oldest are used first; what is left then expires. One setting,
# BILLING_TOKEN_DAYS in .env. Tokens already held keep the date they were given with.
TOKEN_DAYS = max(1, int(getattr(settings, "BILLING_TOKEN_DAYS", 30)))
WELCOME_DAYS = TOPUP_DAYS = TOKEN_DAYS
# Orders may take the wallet slightly below zero, so a sale is never blocked at
# the till; past this the business must top up (only after a first top-up).
OVERDRAFT_TOKENS = Decimal(str(getattr(settings, "BILLING_OVERDRAFT_TOKENS", 50)))
LOW_BALANCE_TOKENS = Decimal(str(getattr(settings, "BILLING_LOW_BALANCE_TOKENS", 100)))

TWO = Decimal("0.01")

# meter: (label, rate on value, min tokens, max tokens)
# Shop and restaurant orders start at 0.2 token (Omaria, 2026-12-31): at 1 token a KES 20 sale
# paid 5% of its value, and kiosks paid ten times the share of a busy minimart.
METERS = {
    "RETAIL_SALE": ("Shop / pharmacy sale", Decimal("0.004"), Decimal("0.2"), Decimal("40")),
    "FOOD_ORDER": ("Restaurant order", Decimal("0.005"), Decimal("0.2"), Decimal("30")),
    "ROOM_STAY": ("Hotel stay (the guest's whole bill)", Decimal("0.01"), Decimal("10"), Decimal("250")),
    "SALON_SALE": ("Booked services bill (barber, salon, garage, car wash)", Decimal("0.005"), Decimal("1"), Decimal("30")),
    "WHOLESALE_SALE": ("Wholesale order (to a retailer)", Decimal("0.003"), Decimal("2"), Decimal("150")),
    "DISTRIBUTOR_SALE": ("Distributor order (to a wholesaler)", Decimal("0.0025"), Decimal("5"), Decimal("300")),
    "MANUFACTURER_SALE": ("Manufacturer order (to a distributor)", Decimal("0.002"), Decimal("5"), Decimal("500")),
    # Transport: every paid fare / ticket, and every paid journey or transfer booking.
    "TRANSPORT_TICKET": ("Transport ticket / fare", Decimal("0.005"), Decimal("1"), Decimal("50")),
    "TRANSPORT_BOOKING": ("Transport booking (journey / transfer)", Decimal("0.005"), Decimal("2"), Decimal("100")),
    # Hospitals: every paid service order, and a flat charge for each piece of clinical work.
    "HOSPITAL_SERVICE": ("Hospital lab / radiology / physio / pharmacy order", Decimal("0.004"), Decimal("1"), Decimal("60")),
    "HOSPITAL_VISIT": ("Hospital visit", Decimal("0"), Decimal("2"), Decimal("2")),
    "HOSPITAL_APPOINTMENT": ("Hospital appointment", Decimal("0"), Decimal("1"), Decimal("1")),
    "HOSPITAL_CONSULTATION": ("Consultation", Decimal("0"), Decimal("2"), Decimal("2")),
    "HOSPITAL_ADMISSION": ("Admission", Decimal("0"), Decimal("10"), Decimal("10")),
    "HOSPITAL_VISITOR": ("Visitor ticket", Decimal("0"), Decimal("0.5"), Decimal("0.5")),
    # Added 2026-12-31, each free until WaziPOS sets its start date (billing/charges.py).
    "SACCO_PAYMENT": ("Sacco member payment", Decimal("0"), Decimal("0.5"), Decimal("1")),  # by size: SACCO_SMALL_KES
    "RENT_PAYMENT": ("Rent payment", Decimal("0.002"), Decimal("5"), Decimal("50")),
    "PARKING_PAYMENT": ("Parking payment", Decimal("0.005"), Decimal("0.5"), Decimal("5")),
    "WIFI_PACKAGE": ("WiFi package", Decimal("0.005"), Decimal("0.2"), Decimal("10")),
    "EVENT_CHECKIN": ("Event check-in (coupon SMS included)", Decimal("0"), Decimal("2"), Decimal("2")),
    "FARM_ACCOUNT": ("Farm monthly customer's payment", Decimal("0.004"), Decimal("0.5"), Decimal("40")),
}
# A sacco member's payment is 1 token, or half a token when it is smaller than this.
SACCO_SMALL_KES = Decimal("200")
# The price in words, for meters that are not a share of the value.
PRICE_TEXT = {
    "SACCO_PAYMENT": "1 token (0.5 under KES 200)",
    "EVENT_CHECKIN": "2 tokens a person",
}

# Orders processed this month -> share of the price paid.
VOLUME_TIERS = (
    (0, Decimal("1.00"), "First 500 orders"),
    (500, Decimal("0.80"), "Orders 501–2,000: 20% off"),
    (2000, Decimal("0.60"), "Beyond 2,000 orders: 40% off"),
)

# Monthly ceiling (tokens) per kind of business; past it, orders are free.
MONTHLY_CAP = {
    "TransportCompany": Decimal("6000"),
    "Hospital": Decimal("8000"),
    "Clinic": Decimal("4000"),
    "Dispensary": Decimal("3000"),
    "GeneralRetailer": Decimal("3000"),
    "PharmaceuticalRetailer": Decimal("3500"),
    "AgrovetRetailer": Decimal("3000"),
    "Boutique": Decimal("2500"),
    "Restaurant": Decimal("3000"),
    "Bar": Decimal("2500"),
    "Barbershop": Decimal("1500"),
    "Salon": Decimal("2000"),
    "Garage": Decimal("3000"),
    "CarWash": Decimal("1500"),
    "Hotel": Decimal("6000"),
    "GeneralWholesaler": Decimal("8000"),
    "PharmaceuticalWholesaler": Decimal("9000"),
    "AgrovetWholesaler": Decimal("8000"),
    "GeneralDistributor": Decimal("15000"),
    "PharmaceuticalDistributor": Decimal("15000"),
    "AgrovetDistributor": Decimal("15000"),
    "GeneralManufacturer": Decimal("25000"),
    "PharmaceuticalManufacturer": Decimal("25000"),
    "AgrovetManufacturer": Decimal("25000"),
}
DEFAULT_CAP = Decimal("3000")
# Higher ceilings from their start date (billing/charges.py, "shops"). Welcome tokens stay at MONTHLY_CAP.
NEXT_CAP = {"GeneralRetailer": Decimal("4000")}
# Rent is new (free until its date), so its ceiling needs no date. Welcome tokens stay at DEFAULT_CAP.
RENT_CAP = {"Realty": Decimal("4000")}

# Kinds of business WaziPOS does not bill: never charged tokens, never blocked by the gate.
BILLING_EXEMPT = {"Publisher", "Church", "Charity"}

# Paid services: a flat number of tokens per use, passed on at cost (WaziPOS pays the
# provider). Charged in every billing mode, never discounted, and not
# part of the monthly ceiling. code -> (label, tokens).
SERVICES = {
    "IPRS_CHECK": ("ID check (IPRS)", Decimal("50")),
    # Broadcasts (broadcasts app): per SMS part per person. App notifications and email are free.
    "BROADCAST_SMS": ("broadcast SMS", Decimal("1")),
    # Payment reminder on a credit customer order (retailers/utils/credit_reminders.py): one SMS, one token.
    "CREDIT_REMINDER_SMS": ("payment reminder SMS", Decimal("1")),
    # SMS WaziPOS sends a business's customers by itself: bookings, farm bills, sacco notices
    # (billing/auto_sms.py). AUTO_SMS_FREE a month are free. Security codes are never counted.
    "AUTO_SMS": ("automatic SMS", Decimal("1")),
    # Jobs board (user rule, 2026-12-12): businesses pay to post a vacancy (once, when it first goes
    # live) and to open a shortlisted applicant's CV and contacts. Job seekers' CVs are free.
    "JOB_ADVERT": ("job advert", Decimal("100")),
    "CV_ACCESS": ("shortlisted CV", Decimal("20")),
}
AUTO_SMS_FREE = 50
# Services WaziPOS pays someone else for. Only WELCOME_SERVICE_LIMIT of a business's welcome tokens
# can go to these (and to AI answers); the rest are for its orders.
COSTLY_SERVICES = {"IPRS_CHECK", "BROADCAST_SMS", "CREDIT_REMINDER_SMS", "AUTO_SMS"}
WELCOME_SERVICE_LIMIT = Decimal("200")
# Services every business pays, the exempt types above included.
UNIVERSAL_SERVICES = {"JOB_ADVERT", "CV_ACCESS"}
# Manufacturers don't add people themselves (WaziPOS super admins do), so they are never
# charged for these.
SERVICE_EXEMPT = {"GeneralManufacturer", "PharmaceuticalManufacturer", "AgrovetManufacturer"}

# Packs: (code, label, KES paid, bonus tokens)
PACKS = (
    ("KIANZIO", "Kianzio", Decimal("300"), Decimal("0")),
    ("BIASHARA", "Biashara", Decimal("1000"), Decimal("50")),
    ("DUKA_PLUS", "Duka Plus", Decimal("2500"), Decimal("200")),
    ("JUMLA", "Jumla", Decimal("5000"), Decimal("600")),
    ("TAJIRI", "Tajiri", Decimal("10000"), Decimal("1500")),
)
# "Other amount": what the buyer pays (M-Pesa / Airtel take whole shillings), and the
# tokens it buys are worked out from it (custom_pack_paid).
MIN_CUSTOM_KES = Decimal("20")


def _test_discount_pct() -> Decimal:
    """
    TESTING ONLY (.env TOKEN_TEST_DISCOUNT_PCT, e.g. 90): packs cost that much less, for
    the same tokens. 0 / unset = normal prices. Capped at 99 (a payment needs KES 1+).
    """
    from decouple import config

    try:
        pct = Decimal(str(config("TOKEN_TEST_DISCOUNT_PCT", default="0") or "0"))
    except Exception:
        return Decimal("0")
    return min(max(pct, Decimal("0")), Decimal("99"))


TEST_DISCOUNT_PCT = _test_discount_pct()


def charge_kes(kes) -> Decimal:
    """What M-Pesa / Airtel is asked for: the price less the test discount (if any)."""
    kes = Decimal(str(kes or 0))
    if not TEST_DISCOUNT_PCT:
        return kes
    return max(Decimal("1"), (kes * (Decimal("100") - TEST_DISCOUNT_PCT) / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
MAX_CUSTOM_KES = Decimal("150000")


def q(x) -> Decimal:
    return Decimal(str(x or 0)).quantize(TWO, rounding=ROUND_HALF_UP)


def volume_factor(orders_this_month: int) -> Decimal:
    factor = VOLUME_TIERS[0][1]
    for floor, f, _ in VOLUME_TIERS:
        if orders_this_month >= floor:
            factor = f
    return factor


def price(meter: str, value, orders_this_month: int = 0, first_for_order: bool = True) -> Decimal:
    """Tokens for one payment on an order. A second payment on the same order
    (part payments) pays only the value share, not the minimum again."""
    if meter not in METERS:
        return Decimal("0")
    _, rate, lo, hi = METERS[meter]
    if meter == "SACCO_PAYMENT":
        return q((lo if Decimal(str(value or 0)) < SACCO_SMALL_KES else hi) * volume_factor(orders_this_month))
    raw = Decimal(str(value or 0)) * rate
    raw = min(max(raw, lo), hi) if first_for_order else min(raw, hi)
    return q(raw * volume_factor(orders_this_month))


def monthly_cap(entity_type: str) -> Decimal:
    from billing import charges

    if entity_type in NEXT_CAP and charges.is_on("shops"):
        return NEXT_CAP[entity_type]
    return RENT_CAP.get(entity_type or "") or MONTHLY_CAP.get(entity_type or "", DEFAULT_CAP)


def welcome_tokens(entity_type: str) -> Decimal:
    """Free tokens a newly approved business gets: its monthly ceiling (what a busy business
    of its kind pays at most in a month), unless BILLING_WELCOME_TOKENS fixes one amount."""
    fixed = getattr(settings, "BILLING_WELCOME_TOKENS", None)
    return q(Decimal(str(fixed))) if fixed not in (None, "") else MONTHLY_CAP.get(entity_type or "", DEFAULT_CAP)


def pack(code: str):
    for c, label, kes, bonus in PACKS:
        if c == code:
            return {"code": c, "label": label, "kes": kes, "pay_kes": charge_kes(kes), "bonus": bonus, "tokens": kes / TOKEN_KES + bonus}
    return None


def _bonus_for(kes) -> Decimal:
    """Bonus tokens of the biggest pack `kes` (list value) reaches, pro rata."""
    bonus = Decimal("0")
    for _, _, pk, pb in PACKS:
        if kes >= pk and pk:
            bonus = (kes * pb / pk).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return bonus


def custom_pack(kes) -> dict:
    """Any list amount: bonus of the biggest pack it reaches."""
    kes = q(kes)
    bonus = _bonus_for(kes)
    return {"code": "CUSTOM", "label": "Custom amount", "kes": kes, "pay_kes": charge_kes(kes), "bonus": bonus, "tokens": kes / TOKEN_KES + bonus}


def custom_pack_paid(pay_kes) -> dict:
    """
    "Other amount": the buyer says what they pay (whole shillings, MIN_CUSTOM_KES and up);
    the tokens are commensurate with it. Its list value is what that payment is worth before
    the testing discount (= the payment when there is none), and it earns the same pro-rata
    pack bonus as a list amount: tokens = list value / TOKEN_KES + bonus.
    E.g. no discount: KES 20 -> 20 tokens; 90% off: KES 20 -> 200 tokens.
    """
    pay = Decimal(str(pay_kes)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    kes = q(pay * Decimal("100") / (Decimal("100") - TEST_DISCOUNT_PCT)) if TEST_DISCOUNT_PCT else q(pay)
    bonus = _bonus_for(kes)
    return {"code": "CUSTOM", "label": "Other amount", "kes": kes, "pay_kes": pay, "bonus": bonus, "tokens": q(kes / TOKEN_KES + bonus)}


def catalogue(entity_type: str) -> dict:
    """The price list shown on the billing screen."""
    from billing import charges

    return {
        "token_kes": str(TOKEN_KES),
        "token_days": TOKEN_DAYS,
        "welcome_days": WELCOME_DAYS,
        "topup_days": TOPUP_DAYS,
        "welcome_tokens": str(welcome_tokens(entity_type)),
        "monthly_cap": str(monthly_cap(entity_type)),
        "overdraft": str(OVERDRAFT_TOKENS),
        "meters": [
            {"meter": k, "label": v[0], "rate_pct": str((v[1] * 100).normalize()), "min": str(v[2]), "max": str(v[3]),
             "price_text": PRICE_TEXT.get(k, ""), **charges.state_of(k)}
            for k, v in METERS.items() if k in meter_for_entity_type(entity_type)
        ],
        "services": [
            {"code": k, "label": v[0], "tokens": str(v[1])}
            for k, v in SERVICES.items() if entity_type not in SERVICE_EXEMPT and k != "AUTO_SMS"
        ],
        # What changes for this business, and when: only charges with a start date still to come.
        "upcoming": charges.upcoming(entity_type),
        "auto_sms": {"free": AUTO_SMS_FREE, "tokens": str(SERVICES["AUTO_SMS"][1]), **charges.state("sms")}
        if entity_type in charges.CHARGES["sms"]["types"] else None,
        "welcome_service_limit": str(WELCOME_SERVICE_LIMIT),
        "tiers": [{"from_orders": f, "pays_pct": int(p * 100), "label": label} for f, p, label in VOLUME_TIERS],
        "packs": [
            {"code": c, "label": label, "kes": str(kes), "pay_kes": str(charge_kes(kes)), "bonus": str(bonus), "tokens": str(kes / TOKEN_KES + bonus)}
            for c, label, kes, bonus in PACKS
        ],
        # "Other amount": min / max of what is PAID (whole shillings); tokens follow from it.
        "custom": {"min": str(MIN_CUSTOM_KES), "max": str(MAX_CUSTOM_KES), "basis": "paid"},
        # Testing only: % off every pack (0 = normal prices); pay_kes is what is charged.
        "test_discount_pct": str(TEST_DISCOUNT_PCT.normalize()) if TEST_DISCOUNT_PCT else "0",
    }


# What each kind of business is charged for (billing/signals.py meters its payments). The
# billing screen lists only these, so a shop never sees hotel or transport prices.
TYPE_METERS = {
    "GeneralRetailer": ["RETAIL_SALE"],
    "PharmaceuticalRetailer": ["RETAIL_SALE"],
    "AgrovetRetailer": ["RETAIL_SALE"],
    "Boutique": ["RETAIL_SALE"],
    "Grocery": ["RETAIL_SALE"],
    "Dispensary": ["RETAIL_SALE"],
    "Farm": ["RETAIL_SALE", "FARM_ACCOUNT"],
    "Restaurant": ["FOOD_ORDER"],
    "Bar": ["FOOD_ORDER"],
    "Hotel": ["ROOM_STAY", "FOOD_ORDER"],
    "Barbershop": ["SALON_SALE"],
    "Salon": ["SALON_SALE"],
    "Garage": ["SALON_SALE"],
    "CarWash": ["SALON_SALE"],
    "GeneralWholesaler": ["WHOLESALE_SALE", "RETAIL_SALE"],
    "PharmaceuticalWholesaler": ["WHOLESALE_SALE", "RETAIL_SALE"],
    "AgrovetWholesaler": ["WHOLESALE_SALE", "RETAIL_SALE"],
    "GeneralDistributor": ["DISTRIBUTOR_SALE"],
    "PharmaceuticalDistributor": ["DISTRIBUTOR_SALE"],
    "AgrovetDistributor": ["DISTRIBUTOR_SALE"],
    "GeneralManufacturer": ["MANUFACTURER_SALE"],
    "PharmaceuticalManufacturer": ["MANUFACTURER_SALE"],
    "AgrovetManufacturer": ["MANUFACTURER_SALE"],
    "TransportCompany": ["TRANSPORT_TICKET", "TRANSPORT_BOOKING"],
    "Sacco": ["SACCO_PAYMENT", "TRANSPORT_TICKET", "TRANSPORT_BOOKING"],
    "Realty": ["RENT_PAYMENT"],
    "Parking": ["PARKING_PAYMENT"],
    "InternetServiceProvider": ["WIFI_PACKAGE"],
    "EventOrganizer": ["EVENT_CHECKIN"],
    "Hospital": ["HOSPITAL_SERVICE", "HOSPITAL_VISIT", "HOSPITAL_APPOINTMENT", "HOSPITAL_CONSULTATION", "HOSPITAL_ADMISSION", "HOSPITAL_VISITOR"],
    "Clinic": ["HOSPITAL_SERVICE", "HOSPITAL_VISIT", "HOSPITAL_APPOINTMENT", "HOSPITAL_CONSULTATION", "HOSPITAL_ADMISSION", "HOSPITAL_VISITOR"],
}


def meter_for_entity_type(entity_type: str) -> list:
    """Meters that apply to a kind of business (for the screen): only its own, never the whole
    list. A kind not listed in TYPE_METERS is not charged per order."""
    return list(TYPE_METERS.get(entity_type or "", []))
