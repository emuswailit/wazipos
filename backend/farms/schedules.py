# farms/schedules.py — ready-made farm calendars (vaccinations, deworming, feeding changes, crop
# operations) turned into dated FarmTasks for a flock, an animal / the herd, or a planting.
#
# They follow common Kenyan practice (hatchery and KALRO-style guides) as a starting point: the app
# says so, and the farmer (or their vet / agronomist) can edit, skip or add tasks. Each step:
#   (day, kind, title, suggested input, repeat_every_days, until_day)
# `day` counts from the template's start: hatch day for birds, birth for calves, today for herd
# routines, the planting / transplanting date for crops. Applying a template twice adds nothing:
# every task carries schedule_key "<template>:<step>:<n>" per subject.
#
# Also here: brooding temperature targets by bird age (used by the alerts) and dairy reproduction
# constants (heat cycle, gestation, dry-off).

from datetime import timedelta

GESTATION_DAYS = {"CATTLE": 283, "GOAT": 150, "SHEEP": 147, "PIG": 114, "RABBIT": 31}
HEAT_CYCLE_DAYS = {"CATTLE": 21, "GOAT": 21, "SHEEP": 17, "PIG": 21, "RABBIT": 14}
PREG_CHECK_AFTER_DAYS = {"CATTLE": 60, "GOAT": 45, "SHEEP": 45, "PIG": 30, "RABBIT": 12}
DRY_OFF_BEFORE_CALVING = 60
STEAM_UP_BEFORE_CALVING = 21
VOLUNTARY_WAIT_DAYS = 45  # after calving, before serving again

# Brooding / house temperature for birds by age in weeks: (min °C, max °C). Week 5 on: the adult band.
BROODING_C = {1: (32, 35), 2: (29, 32), 3: (26, 29), 4: (23, 26)}
ADULT_C = (18, 27)
HUMIDITY_PCT = (50, 70)


def temp_band(age_days):
    week = max(1, int(age_days) // 7 + 1)
    return BROODING_C.get(week, ADULT_C)


TEMPLATES = {
    # ------------------------------------------------------------ poultry (day 0 = hatch day)
    "layers": {
        "title": "Layers: vaccinations and care (to 72 weeks)",
        "for": "FLOCK", "kinds": ["LAYERS", "BREEDERS"],
        "steps": [
            (0, "VACCINATE", "Marek's vaccine (confirm it was given at the hatchery)", "Marek's vaccine", None, None),
            (1, "OTHER", "Brooder ready: 32-35 °C, litter, feeders and drinkers", "", None, None),
            (7, "VACCINATE", "Newcastle + Infectious bronchitis (eye drop / drinking water)", "Newcastle + IB vaccine (HB1 / Lasota)", None, None),
            (10, "VACCINATE", "Gumboro (IBD) first dose, in drinking water", "Gumboro vaccine", None, None),
            (14, "VACCINATE", "Coccidiosis prevention in drinking water (3 days)", "Anticoccidial (amprolium)", None, None),
            (18, "VACCINATE", "Gumboro (IBD) booster", "Gumboro vaccine", None, None),
            (21, "VACCINATE", "Newcastle booster (Lasota)", "Newcastle vaccine (Lasota)", None, None),
            (28, "FEED", "Change from chick mash to growers mash (week 8) — plan stock now", "Growers mash 70kg", None, None),
            (42, "VACCINATE", "Fowl pox (wing web)", "Fowl pox vaccine", None, None),
            (56, "VACCINATE", "Fowl typhoid", "Fowl typhoid vaccine", None, None),
            (56, "VACCINATE", "Deworm the flock", "Poultry dewormer (piperazine / levamisole)", 60, 504),
            (70, "VACCINATE", "Newcastle + IB booster", "Newcastle + IB vaccine", None, None),
            (112, "VACCINATE", "Pre-lay: Newcastle + IB booster", "Newcastle + IB vaccine", None, None),
            (119, "FEED", "Change to layers mash; add laying nests", "Layers mash 70kg", None, None),
            (210, "VACCINATE", "Newcastle booster (every 3 months in lay)", "Newcastle vaccine (Lasota)", 90, 504),
        ],
    },
    "broilers": {
        "title": "Broilers: vaccinations and feeding (to market, ~6 weeks)",
        "for": "FLOCK", "kinds": ["BROILERS"],
        "steps": [
            (0, "VACCINATE", "Marek's / IB (confirm at the hatchery)", "Marek's vaccine", None, None),
            (1, "OTHER", "Brooder ready: 32-35 °C, chick starter in feeders", "Broiler starter 50kg", None, None),
            (7, "VACCINATE", "Newcastle + IB (eye drop / water)", "Newcastle + IB vaccine", None, None),
            (12, "VACCINATE", "Gumboro (IBD)", "Gumboro vaccine", None, None),
            (14, "FEED", "Change to broiler grower / finisher pellets", "Broiler finisher 50kg", None, None),
            (18, "VACCINATE", "Newcastle booster (Lasota)", "Newcastle vaccine (Lasota)", None, None),
            (21, "VACCINATE", "Gumboro booster", "Gumboro vaccine", None, None),
            (28, "OTHER", "Weigh a sample of 10 birds; line up buyers", "", None, None),
            (35, "DELIVER", "Market-ready check (target 1.8-2.2 kg); stop any medication with a withdrawal period", "", None, None),
            (42, "DELIVER", "Sell / slaughter the batch; clean and rest the house 2 weeks", "", None, None),
        ],
    },
    "kienyeji": {
        "title": "Improved kienyeji: vaccinations and care",
        "for": "FLOCK", "kinds": ["KIENYEJI", "DUCKS", "TURKEYS"],
        "steps": [
            (0, "VACCINATE", "Marek's vaccine (confirm at the hatchery)", "Marek's vaccine", None, None),
            (7, "VACCINATE", "Newcastle (Lasota) in drinking water", "Newcastle vaccine (Lasota)", None, None),
            (14, "VACCINATE", "Gumboro (IBD)", "Gumboro vaccine", None, None),
            (21, "VACCINATE", "Gumboro booster", "Gumboro vaccine", None, None),
            (28, "VACCINATE", "Newcastle booster", "Newcastle vaccine (Lasota)", None, None),
            (42, "VACCINATE", "Fowl pox", "Fowl pox vaccine", None, None),
            (56, "VACCINATE", "Fowl typhoid", "Fowl typhoid vaccine", None, None),
            (60, "VACCINATE", "Deworm", "Poultry dewormer", 75, 720),
            (120, "VACCINATE", "Newcastle booster (every 3 months)", "Newcastle vaccine (Lasota)", 90, 720),
        ],
    },
    # ------------------------------------------------------------ dairy / livestock
    "dairy_herd": {
        "title": "Dairy herd routine (deworming, vaccines, ticks, hooves) for a year",
        "for": "HERD", "kinds": ["CATTLE"],
        "steps": [
            (0, "VACCINATE", "Deworm the herd (every 3 months)", "Cattle dewormer (albendazole)", 90, 365),
            (3, "VACCINATE", "Tick control: spray / dip (weekly)", "Acaricide", 7, 365),
            (14, "VACCINATE", "Foot and mouth disease (FMD) vaccine (every 6 months)", "FMD vaccine", 182, 365),
            (30, "VACCINATE", "Lumpy skin disease (LSD) vaccine (yearly)", "LSD vaccine", None, None),
            (45, "VACCINATE", "Anthrax and blackquarter vaccine (yearly)", "Anthrax / blackquarter vaccine", None, None),
            (60, "REPAIR", "Hoof trimming (every 6 months)", "", 182, 365),
            (90, "OTHER", "Body condition scoring of all cows", "", 90, 365),
        ],
    },
    "calf": {
        "title": "Calf care (birth to weaning)",
        "for": "ANIMAL", "kinds": ["CATTLE"],
        "steps": [
            (0, "FEED", "Colostrum within the first hour (2-4 litres), then twice daily for 3 days", "", None, None),
            (1, "VACCINATE", "Dip the navel in iodine; check the calf is suckling", "Iodine solution", None, None),
            (14, "OTHER", "Disbud (remove horn buds) at 2-4 weeks", "", None, None),
            (28, "VACCINATE", "First deworming", "Calf dewormer", None, None),
            (60, "FEED", "Start calf pellets and good hay; fresh water always", "Calf pellets 50kg", None, None),
            (90, "FEED", "Wean (calf eating 1 kg of concentrate a day)", "", None, None),
            (120, "VACCINATE", "Brucellosis vaccine (heifer calves, 4-8 months)", "Brucellosis vaccine (S19)", None, None),
        ],
    },
    # ------------------------------------------------------------ crops (day 0 = planting / transplanting)
    "maize": {
        "title": "Maize: from planting to storage",
        "for": "PLANTING", "kinds": ["MAIZE"],
        "steps": [
            (0, "PLANT", "Plant with planting fertiliser (DAP / NPK) at 75 x 25 cm", "DAP fertiliser 50kg", None, None),
            (14, "PLANT", "Gap-fill where seeds didn't come up", "", None, None),
            (21, "WEED", "First weeding", "", None, None),
            (21, "SPRAY", "Scout for fall armyworm (weekly to tasselling); spray only if found", "Fall armyworm insecticide", 7, 63),
            (35, "FERTILISE", "Top-dress with CAN / urea at knee height", "CAN fertiliser 50kg", None, None),
            (45, "WEED", "Second weeding", "", None, None),
            (120, "HARVEST", "Harvest when husks are dry (black layer on the grain)", "", None, None),
            (130, "OTHER", "Dry to 13% moisture; store in hermetic bags or with a storage dust", "Hermetic storage bags", None, None),
        ],
    },
    "beans": {
        "title": "Beans: from planting to harvest",
        "for": "PLANTING", "kinds": ["BEANS"],
        "steps": [
            (0, "PLANT", "Plant with DAP at 50 x 10 cm", "DAP fertiliser 50kg", None, None),
            (14, "WEED", "First weeding", "", None, None),
            (14, "SPRAY", "Scout for bean fly and aphids; spray if found", "Insecticide (for aphids)", 14, 42),
            (28, "WEED", "Second weeding (not during flowering)", "", None, None),
            (85, "HARVEST", "Harvest when pods are dry; thresh and dry", "", None, None),
        ],
    },
    "tomatoes": {
        "title": "Tomatoes: from transplanting to harvest",
        "for": "PLANTING", "kinds": ["TOMATO", "TOMATOES"],
        "steps": [
            (0, "PLANT", "Transplant 4-week seedlings at 60 x 45 cm with DAP / manure", "DAP fertiliser 50kg", None, None),
            (7, "SPRAY", "Fungicide against blight (every 10 days)", "Fungicide (mancozeb)", 10, 80),
            (10, "SPRAY", "Scout for Tuta absoluta and whiteflies (weekly)", "Tuta absoluta insecticide", 7, 84),
            (14, "OTHER", "Stake and prune to one or two stems", "", None, None),
            (21, "FERTILISE", "Top-dress with CAN", "CAN fertiliser 50kg", 21, 63),
            (70, "HARVEST", "First harvest (pick at colour break, 2-3 times a week)", "", 4, 120),
        ],
    },
    "kale": {
        "title": "Kale (sukuma wiki): from transplanting",
        "for": "PLANTING", "kinds": ["KALE", "SUKUMA", "SUKUMA WIKI", "CABBAGE", "SPINACH"],
        "steps": [
            (0, "PLANT", "Transplant at 60 x 45 cm with manure / DAP", "DAP fertiliser 50kg", None, None),
            (14, "WEED", "Weed", "", 21, 120),
            (21, "FERTILISE", "Top-dress with CAN", "CAN fertiliser 50kg", 30, 120),
            (21, "SPRAY", "Scout for aphids and diamondback moth (weekly)", "Insecticide (for aphids)", 7, 120),
            (45, "HARVEST", "Start picking lower leaves (weekly)", "", 7, 180),
        ],
    },
    "potatoes": {
        "title": "Potatoes: from planting to harvest",
        "for": "PLANTING", "kinds": ["POTATO", "POTATOES", "IRISH POTATOES"],
        "steps": [
            (0, "PLANT", "Plant certified seed at 75 x 30 cm with DAP", "DAP fertiliser 50kg", None, None),
            (30, "WEED", "Weed and earth up (hill)", "", None, None),
            (30, "SPRAY", "Fungicide against late blight (every 10-14 days in wet weather)", "Fungicide (mancozeb)", 12, 84),
            (45, "WEED", "Second earthing up", "", None, None),
            (100, "HARVEST", "Cut the haulms 2 weeks before harvest; harvest when skins are set", "", None, None),
        ],
    },
    "napier": {
        "title": "Napier grass (fodder)",
        "for": "PLANTING", "kinds": ["NAPIER", "NAPIER GRASS", "FODDER"],
        "steps": [
            (0, "PLANT", "Plant canes / splits at 1 x 0.5 m with manure", "", None, None),
            (30, "WEED", "Weed", "", 45, 365),
            (90, "HARVEST", "First cut at 1-1.5 m (every 6-8 weeks)", "", 49, 365),
            (100, "FERTILISE", "Top-dress with CAN / manure after each cut", "CAN fertiliser 50kg", 49, 365),
        ],
    },
}


def templates_for(subject_kind, kind=None):
    """[(key, title)] that fit a FLOCK / HERD / ANIMAL / PLANTING of this kind (crop name, flock kind, species)."""
    k = str(kind or "").strip().upper()
    out = []
    for key, t in TEMPLATES.items():
        if t["for"] != subject_kind and not (subject_kind == "ANIMAL" and t["for"] == "HERD"):
            continue
        if not k or not t.get("kinds") or k in t["kinds"] or any(k.startswith(x) for x in t["kinds"]):
            out.append({"key": key, "title": t["title"], "for": t["for"], "steps": len(t["steps"])})
    return out


def occurrences(step, start):
    """Dates of one step from the template's start."""
    day, _kind, _title, _input, every, until = step
    dates = [start + timedelta(days=day)]
    if every:
        d = day + every
        while d <= (until or day):
            dates.append(start + timedelta(days=d))
            d += every
    return dates
