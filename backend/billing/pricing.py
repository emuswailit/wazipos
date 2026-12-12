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
# The first month (from WaziPOS approving the business) is a free trial: orders
# are recorded at 0 tokens with what they would have cost, so the owner sees
# their real monthly bill before paying anything.
#
# Everything here is deterministic and easy to explain on the billing screen.

from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings

TOKEN_KES = Decimal("1")  # price of one token
TRIAL_DAYS = int(getattr(settings, "BILLING_TRIAL_DAYS", 30))
# Orders may take the wallet slightly below zero, so a sale is never blocked at
# the till; past this the business must top up (only after a first top-up).
OVERDRAFT_TOKENS = Decimal(str(getattr(settings, "BILLING_OVERDRAFT_TOKENS", 50)))
LOW_BALANCE_TOKENS = Decimal(str(getattr(settings, "BILLING_LOW_BALANCE_TOKENS", 100)))

TWO = Decimal("0.01")

# meter: (label, rate on value, min tokens, max tokens)
METERS = {
    "RETAIL_SALE": ("Shop / pharmacy sale", Decimal("0.004"), Decimal("1"), Decimal("40")),
    "FOOD_ORDER": ("Restaurant order", Decimal("0.005"), Decimal("1"), Decimal("30")),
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

# Kinds of business WaziPOS does not bill: never charged tokens, never blocked by the gate.
BILLING_EXEMPT = {"Publisher", "Church", "Charity"}

# Paid services: a flat number of tokens per use, passed on at cost (WaziPOS pays the
# provider). Charged in every billing mode (trial included), never discounted, and not
# part of the monthly ceiling. code -> (label, tokens).
SERVICES = {
    "IPRS_CHECK": ("ID check (IPRS)", Decimal("50")),
    # Broadcasts (broadcasts app): per SMS part per person. App notifications and email are free.
    "BROADCAST_SMS": ("broadcast SMS", Decimal("1")),
    # Jobs board (user rule, 2026-12-12): businesses pay to post a vacancy (once, when it first goes
    # live) and to open a shortlisted applicant's CV and contacts. Job seekers' CVs are free.
    "JOB_ADVERT": ("job advert", Decimal("100")),
    "CV_ACCESS": ("shortlisted CV", Decimal("20")),
}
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
    raw = Decimal(str(value or 0)) * rate
    raw = min(max(raw, lo), hi) if first_for_order else min(raw, hi)
    return q(raw * volume_factor(orders_this_month))


def monthly_cap(entity_type: str) -> Decimal:
    return MONTHLY_CAP.get(entity_type or "", DEFAULT_CAP)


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
    return {
        "token_kes": str(TOKEN_KES),
        "trial_days": TRIAL_DAYS,
        "monthly_cap": str(monthly_cap(entity_type)),
        "overdraft": str(OVERDRAFT_TOKENS),
        "meters": [
            {"meter": k, "label": v[0], "rate_pct": str((v[1] * 100).normalize()), "min": str(v[2]), "max": str(v[3])}
            for k, v in METERS.items()
        ],
        "services": [
            {"code": k, "label": v[0], "tokens": str(v[1])}
            for k, v in SERVICES.items() if entity_type not in SERVICE_EXEMPT
        ],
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


def meter_for_entity_type(entity_type: str) -> list:
    """Meters that apply to a kind of business (for the screen)."""
    t = entity_type or ""
    if t.endswith("Retailer"):
        return ["RETAIL_SALE"]
    if t == "Restaurant":
        return ["FOOD_ORDER"]
    if t == "Hotel":
        return ["FOOD_ORDER", "ROOM_STAY"]
    if t.endswith("Wholesaler"):
        return ["WHOLESALE_SALE", "RETAIL_SALE"]
    if t.endswith("Distributor"):
        return ["DISTRIBUTOR_SALE"]
    if t.endswith("Manufacturer"):
        return ["MANUFACTURER_SALE"]
    return list(METERS)
