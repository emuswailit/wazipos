# saccos/activities.py - what a sacco does: savings, matatus, bodabodas (one or more).
#
# The business type stays "Sacco"; these choices sit on its profile (SaccoProfiles.activities).
#   - Picked when the sacco is created (at least one), wherever that happens:
#     entity_details.sacco.activities = ["SAVINGS", "MATATU", "BODABODA"].
#   - Changed later in the Sacco console (SaveSaccoProfile) or by WaziPOS admins (UpdateEntity).
#   - BODABODA must be on for the sacco to register bodaboda riders (allows_riders).
#   - Menus follow the choices (menu_activities, in the sign-in token as sacco_activities).
#
# Turning a choice off never hides or blocks what is already there: menu_activities adds back
# whatever the sacco still has (riders, bikes, vehicles, savings), and nothing here touches
# existing riders, vehicles or money.
#
# Saccos made before this have no choices (activities is empty): their menus stay as they were.
# suggested() reads what they have; `manage.py suggest_sacco_activities` can save it for all.
#
# Tuktuks (and buses, shuttles) come under MATATU: like matatus, they have their own wallet.

SACCO_TYPE = "Sacco"
SAVINGS, MATATU, BODABODA = "SAVINGS", "MATATU", "BODABODA"
ALL = [SAVINGS, MATATU, BODABODA]
CHOICES = [
    {"value": SAVINGS, "title": "Savings", "hint": "Members save, contribute and borrow together"},
    {"value": MATATU, "title": "Matatu", "hint": "Matatus, buses, shuttles and tuktuks: routes, fares and crew"},
    {"value": BODABODA, "title": "Bodaboda", "hint": "Riders and the sacco's pool of motorcycles"},
]
PICK_ONE = "Pick what this sacco does: Savings, Matatu or Bodaboda (one or more)."
RIDERS_OFF = "{title} isn't set up for bodabodas. Turn on Bodaboda under Sacco console → Settings, then add riders."
RIDERS_SACCO_ONLY = "Bodaboda riders are registered under a sacco. {title} isn't a sacco."
RIDER = "BODABODA"


def is_sacco(entity):
    return str(getattr(entity, "entity_type", "") or "") == SACCO_TYPE


def clean(raw):
    """(errors, choices in a fixed order). At least one is needed."""
    if isinstance(raw, str):
        raw = [x for x in raw.replace("[", "").replace("]", "").replace('"', "").split(",")]
    if not isinstance(raw, (list, tuple, set)):
        return [PICK_ONE], []
    picked = {str(x).strip().upper() for x in raw if str(x).strip()}
    if not picked:
        return [PICK_ONE], []
    if picked - set(ALL):
        return ["A sacco does savings, matatus or bodabodas"], []
    return [], [a for a in ALL if a in picked]


def of_details(details):
    """(errors, choices) from the entity_details of a new sacco."""
    sacco = (details or {}).get("sacco")
    return clean(sacco.get("activities") if isinstance(sacco, dict) else None)


def chosen(entity):
    """The saved choices, or None when nobody has picked yet (or it isn't a sacco)."""
    if not is_sacco(entity):
        return None
    from saccos.models import SaccoProfiles

    row = SaccoProfiles.objects.filter(sacco_id=entity.pk).values_list("activities", flat=True).first()
    return [a for a in ALL if a in row] if row else None


def suggested(entity):
    """What the sacco already does, read from what it has. [] when that says nothing."""
    from saccos.models import ContributionPlans, Members, SaccoContributions
    from transport.models import SaccoPersonnel, Vehicles
    from transport.utils.goods_vehicles import GOODS_TYPES

    has = set()
    if ContributionPlans.objects.filter(sacco=entity).exists() or Members.objects.filter(entity=entity).exists() \
            or SaccoContributions.objects.filter(sacco=entity).exists():
        has.add(SAVINGS)
    vehicles = Vehicles.objects.filter(entity=entity)
    people = SaccoPersonnel.objects.filter(entity=entity)
    if vehicles.filter(vehicle_type="Bodaboda").exists() or people.filter(personnel_type=RIDER).exists():
        has.add(BODABODA)
    # REPLACED 2026-12-31 (pickups and lorries): goods vehicles don't make it a matatu sacco
    # if vehicles.exclude(vehicle_type="Bodaboda").exists() or
    if vehicles.exclude(vehicle_type__in=("Bodaboda", *GOODS_TYPES)).exists() or people.filter(personnel_type__in=["DRIVER", "CONDUCTOR"]).exists():
        has.add(MATATU)
    return [a for a in ALL if a in has]


def menu_activities(entity):
    """What the menus show: the choices plus whatever is still there. None = show everything."""
    picked = chosen(entity)
    if picked is None:
        return None
    if len(picked) == len(ALL):
        return picked
    still = suggested(entity)
    return [a for a in ALL if a in picked or a in still]


def rider_problem(entity):
    """Why this business can't register a NEW bodaboda rider, or None."""
    if not is_sacco(entity):
        return RIDERS_SACCO_ONLY.format(title=entity.title)
    picked = chosen(entity)
    if picked is None:
        # Nobody has picked: open, unless what it has clearly says it does something else.
        picked = suggested(entity) or ALL
    return None if BODABODA in picked else RIDERS_OFF.format(title=entity.title)


def save(entity, choices):
    from saccos.models import SaccoProfiles

    SaccoProfiles.objects.update_or_create(sacco=entity, defaults={"activities": choices})
    return choices
