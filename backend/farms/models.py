# farms/models.py — farms (entity type "Farm"): run the farm online and sell produce.
#
#   Plots & tasks     FarmPlot (fields, greenhouses, paddocks, units) and FarmTask (the day's work:
#                     plant, spray, feed, milk… assigned to an employee, with labour cost).
#   Equipment         FarmEquipment with cost and condition, issued to / returned by employees
#                     (FarmEquipmentMove is the log: issue, return, repair, retire).
#   Inputs            FarmInput (seed, fertiliser, agrochemicals, feed, vet, fuel…) with quantity and
#                     moving-average cost; FarmInputMove logs receipts (supplier, receipt number) and
#                     issues to employees / plots / tasks. Stock is mirrored onto the unified inventory
#                     (products/unify.py, source FARM).
#   Produce           FarmProduce (what the farm sells: maize bags, milk, eggs, tomatoes…) with stock
#                     and price; FarmHarvest records yields per plot; FarmProduceMove logs every change
#                     (mirrored as source PRODUCE).
#   Livestock         Animal (+ AnimalEvent: heat, service, pregnancy check, calving, treatment…),
#                     MilkRecord; Flock (+ FlockDaily: eggs, deaths, feed, weight) and HouseReading
#                     (poultry house temperature / humidity).
#   Crops             Planting (crop, variety, area, dates; sprays set the safe-harvest date).
#   Projects          FarmProject: a batch / herd year / season run start to finish with its own
#                     profit and loss; FarmBalanceItem: cash, land, loans… for the year-end balance sheet.
#   Reused, not copied
#     Sales           shop orders and the point of sale (retailers.CustomerOrders) on the produce's
#                     stock line: shoppers find listed produce from the shops search ("eggs"), order,
#                     pay mobile money, get delivery through logistics, the farm is paid out like a shop.
#     Expenses        expenses.EntityExpenses (farm_project, farm_plot, payee, receipt photo).
#     Staff           employees.Employees; inputs bought from agrovets are catalogue products.
#
# People's names and phones are encrypted (authentication/pii.py) like everywhere else.

import uuid

from django.db import models

from authentication.models import Users
from authentication.pii import EncryptedNameField, EncryptedPhoneField
from core.models import EntityRelatedModel

D = dict(max_digits=14, decimal_places=2)
Q3 = dict(max_digits=14, decimal_places=3)


class FarmPlot(EntityRelatedModel):
    class Kind(models.TextChoices):
        FIELD = "FIELD", "Field / shamba"
        GREENHOUSE = "GREENHOUSE", "Greenhouse"
        ORCHARD = "ORCHARD", "Orchard"
        PADDOCK = "PADDOCK", "Paddock / grazing"
        DAIRY = "DAIRY", "Dairy unit"
        POULTRY = "POULTRY", "Poultry house"
        PIGGERY = "PIGGERY", "Piggery"
        POND = "POND", "Fish pond"
        APIARY = "APIARY", "Apiary (bees)"
        OTHER = "OTHER", "Other"

    title = models.CharField(max_length=120)
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.FIELD)
    size_acres = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    current_use = models.CharField(max_length=160, blank=True, default="")  # "Maize H614", "40 dairy cows"
    season = models.CharField(max_length=60, blank=True, default="")  # "Long rains 2026"
    planted_on = models.DateField(null=True, blank=True)
    expected_harvest_on = models.DateField(null=True, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    is_active = models.BooleanField(default=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]

    def __str__(self):
        return self.title


class FarmTask(EntityRelatedModel):
    class Kind(models.TextChoices):
        PLANT = "PLANT", "Plant / sow"
        FERTILISE = "FERTILISE", "Fertilise / top-dress"
        SPRAY = "SPRAY", "Spray"
        WEED = "WEED", "Weed"
        IRRIGATE = "IRRIGATE", "Irrigate"
        HARVEST = "HARVEST", "Harvest"
        FEED = "FEED", "Feed animals"
        MILK = "MILK", "Milk"
        VACCINATE = "VACCINATE", "Vaccinate / treat"
        CLEAN = "CLEAN", "Clean units"
        REPAIR = "REPAIR", "Repair / maintain"
        DELIVER = "DELIVER", "Deliver / market"
        OTHER = "OTHER", "Other"

    class Status(models.TextChoices):
        TODO = "TODO", "To do"
        DOING = "DOING", "In progress"
        DONE = "DONE", "Done"
        SKIPPED = "SKIPPED", "Skipped"

    title = models.CharField(max_length=160)
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.OTHER)
    plot = models.ForeignKey(FarmPlot, related_name="tasks", on_delete=models.SET_NULL, null=True, blank=True)
    assignee = models.ForeignKey("employees.Employees", related_name="farm_tasks", on_delete=models.SET_NULL, null=True, blank=True)
    due_on = models.DateField(null=True, blank=True, db_index=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.TODO, db_index=True)
    labour_cost = models.DecimalField(**D, default=0)
    notes = models.TextField(blank=True, default="")
    # What the task is about (a vaccination for a flock, a treatment for a cow, a spray on a planting)
    # and the calendar it came from (farms/schedules.py), so a schedule is applied only once.
    flock = models.ForeignKey("Flock", related_name="tasks", on_delete=models.CASCADE, null=True, blank=True)
    animal = models.ForeignKey("Animal", related_name="tasks", on_delete=models.CASCADE, null=True, blank=True)
    planting = models.ForeignKey("Planting", related_name="tasks", on_delete=models.CASCADE, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="tasks", on_delete=models.SET_NULL, null=True, blank=True)
    schedule_key = models.CharField(max_length=60, blank=True, default="", db_index=True)
    suggested_input = models.CharField(max_length=120, blank=True, default="")  # "Newcastle (Lasota) vaccine"
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(Users, related_name="farm_tasks_done", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["status", "due_on", "-created"]


class FarmEquipment(EntityRelatedModel):
    class Category(models.TextChoices):
        TRACTOR = "TRACTOR", "Tractor"
        IMPLEMENT = "IMPLEMENT", "Implement (plough, harrow, planter)"
        SPRAYER = "SPRAYER", "Sprayer"
        PUMP = "PUMP", "Pump / irrigation"
        MILKING = "MILKING", "Milking / dairy equipment"
        VEHICLE = "VEHICLE", "Vehicle / motorbike"
        TOOL = "TOOL", "Hand tool"
        PROTECTIVE = "PROTECTIVE", "Protective gear"
        OTHER = "OTHER", "Other"

    class Condition(models.TextChoices):
        GOOD = "GOOD", "Good"
        FAIR = "FAIR", "Fair"
        POOR = "POOR", "Poor"

    class Status(models.TextChoices):
        AVAILABLE = "AVAILABLE", "In store"
        ISSUED = "ISSUED", "Issued"
        REPAIR = "REPAIR", "Under repair"
        RETIRED = "RETIRED", "Retired"

    title = models.CharField(max_length=120)
    category = models.CharField(max_length=12, choices=Category.choices, default=Category.TOOL)
    serial_number = models.CharField(max_length=80, blank=True, default="")
    purchase_cost = models.DecimalField(**D, default=0)
    purchase_date = models.DateField(null=True, blank=True)
    condition = models.CharField(max_length=6, choices=Condition.choices, default=Condition.GOOD)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.AVAILABLE, db_index=True)
    holder = models.ForeignKey("employees.Employees", related_name="farm_equipment_held", on_delete=models.SET_NULL, null=True, blank=True)
    issued_at = models.DateTimeField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]


class FarmEquipmentMove(models.Model):
    class Kind(models.TextChoices):
        ISSUE = "ISSUE", "Issued"
        RETURN = "RETURN", "Returned"
        REPAIR = "REPAIR", "Sent for repair"
        REPAIRED = "REPAIRED", "Back from repair"
        RETIRE = "RETIRE", "Retired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    equipment = models.ForeignKey(FarmEquipment, related_name="moves", on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    employee = models.ForeignKey("employees.Employees", related_name="farm_equipment_moves", on_delete=models.SET_NULL, null=True, blank=True)
    condition = models.CharField(max_length=6, blank=True, default="")
    cost = models.DecimalField(**D, default=0)  # repair cost
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_equipment_moves_made", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class FarmInput(EntityRelatedModel):
    """A consumable the farm buys and uses up. `quantity` and `unit_cost` (moving average) are kept here."""

    class Category(models.TextChoices):
        SEED = "SEED", "Seed / seedlings"
        FERTILISER = "FERTILISER", "Fertiliser / manure"
        AGROCHEMICAL = "AGROCHEMICAL", "Agrochemical (pesticide, herbicide, fungicide)"
        FEED = "FEED", "Animal feed / supplements"
        VET = "VET", "Vet medicine / vaccine"
        FUEL = "FUEL", "Fuel / lubricants"
        PACKAGING = "PACKAGING", "Packaging (bags, crates, trays)"
        OTHER = "OTHER", "Other"

    title = models.CharField(max_length=120)
    category = models.CharField(max_length=14, choices=Category.choices, default=Category.OTHER)
    unit = models.CharField(max_length=20, default="kg")  # kg, litre, bag, piece, packet
    quantity = models.DecimalField(**Q3, default=0)
    unit_cost = models.DecimalField(**D, default=0)
    reorder_level = models.DecimalField(**Q3, default=0)
    # Safety periods after use (copied from the catalogue product when linked, editable): sprays'
    # pre-harvest interval; vet medicines' milk / meat / egg withdrawal.
    phi_days = models.PositiveSmallIntegerField(default=0)
    withdrawal_milk_days = models.PositiveSmallIntegerField(default=0)
    withdrawal_meat_days = models.PositiveSmallIntegerField(default=0)
    withdrawal_eggs_days = models.PositiveSmallIntegerField(default=0)
    # The catalogue product (what agrovets stock: products app) — "Where to buy" searches by it.
    product = models.ForeignKey("products.Products", related_name="farm_inputs", on_delete=models.SET_NULL, null=True, blank=True)
    stock_line = models.ForeignKey("retailers.RetailerReceipts", related_name="farm_inputs", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]


class FarmInputMove(models.Model):
    class Kind(models.TextChoices):
        RECEIVE = "RECEIVE", "Received"
        ISSUE = "ISSUE", "Issued"
        RETURN = "RETURN", "Returned to store"
        WASTE = "WASTE", "Spoilt / lost"
        ADJUST = "ADJUST", "Counted"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    item = models.ForeignKey(FarmInput, related_name="moves", on_delete=models.CASCADE)
    kind = models.CharField(max_length=8, choices=Kind.choices)
    quantity = models.DecimalField(**Q3)  # signed: + into the store, - out of it
    unit_cost = models.DecimalField(**D, default=0)
    total_cost = models.DecimalField(**D, default=0)
    employee = models.ForeignKey("employees.Employees", related_name="farm_input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    plot = models.ForeignKey(FarmPlot, related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    task = models.ForeignKey(FarmTask, related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    flock = models.ForeignKey("Flock", related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    animal = models.ForeignKey("Animal", related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    planting = models.ForeignKey("Planting", related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="input_moves", on_delete=models.SET_NULL, null=True, blank=True)
    supplier = models.CharField(max_length=160, blank=True, default="")
    receipt_number = models.CharField(max_length=60, blank=True, default="")
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_input_moves_made", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


class FarmProduce(EntityRelatedModel):
    """Something the farm sells. Listed produce shows on the Farm produce market."""

    class Category(models.TextChoices):
        CEREALS = "CEREALS", "Cereals & pulses"
        VEGETABLES = "VEGETABLES", "Vegetables"
        FRUITS = "FRUITS", "Fruits"
        DAIRY = "DAIRY", "Milk & dairy"
        EGGS = "EGGS", "Eggs"
        POULTRY = "POULTRY", "Poultry"
        MEAT = "MEAT", "Meat & livestock"
        FISH = "FISH", "Fish"
        HONEY = "HONEY", "Honey"
        CASH_CROPS = "CASH_CROPS", "Tea, coffee & cash crops"
        OTHER = "OTHER", "Other"

    title = models.CharField(max_length=120)
    category = models.CharField(max_length=12, choices=Category.choices, default=Category.VEGETABLES)
    unit = models.CharField(max_length=20, default="kg")  # kg, bag (90 kg), crate, litre, tray, piece, bunch
    weight_kg_per_unit = models.DecimalField(max_digits=10, decimal_places=3, default=1)  # for delivery prices
    quantity = models.DecimalField(**Q3, default=0)
    unit_price = models.DecimalField(**D, default=0)
    unit_cost = models.DecimalField(**D, default=0)
    description = models.TextField(blank=True, default="")
    image = models.ImageField(upload_to="farm_produce/", null=True, blank=True)
    is_listed = models.BooleanField(default=False, db_index=True)  # on the Farm produce market
    # Sales of this produce count towards this project unless the sale names another one.
    project = models.ForeignKey("FarmProject", related_name="produce", on_delete=models.SET_NULL, null=True, blank=True)
    min_order = models.DecimalField(**Q3, default=1)
    product = models.ForeignKey("products.Products", related_name="farm_produce", on_delete=models.SET_NULL, null=True, blank=True)
    stock_line = models.ForeignKey("retailers.RetailerReceipts", related_name="farm_produce", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]


class FarmHarvest(EntityRelatedModel):
    produce = models.ForeignKey(FarmProduce, related_name="harvests", on_delete=models.CASCADE)
    plot = models.ForeignKey(FarmPlot, related_name="harvests", on_delete=models.SET_NULL, null=True, blank=True)
    planting = models.ForeignKey("Planting", related_name="harvests", on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="harvests", on_delete=models.SET_NULL, null=True, blank=True)
    quantity = models.DecimalField(**Q3)
    grade = models.CharField(max_length=40, blank=True, default="")
    harvested_on = models.DateField()
    employee = models.ForeignKey("employees.Employees", related_name="farm_harvests", on_delete=models.SET_NULL, null=True, blank=True)
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_harvests_recorded", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-harvested_on", "-created"]


class FarmProduceMove(models.Model):
    class Kind(models.TextChoices):
        HARVEST = "HARVEST", "Harvested"
        SALE = "SALE", "Sold at the farm"
        ORDER = "ORDER", "Ordered online"
        RESTORE = "RESTORE", "Order cancelled"
        WASTE = "WASTE", "Spoilt / lost"
        ADJUST = "ADJUST", "Counted"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    produce = models.ForeignKey(FarmProduce, related_name="moves", on_delete=models.CASCADE)
    kind = models.CharField(max_length=8, choices=Kind.choices)
    quantity = models.DecimalField(**Q3)  # signed
    reference = models.CharField(max_length=64, blank=True, default="")
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_produce_moves_made", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]


# Sales and expenses use what every business uses:
#   sales      shop orders and the point of sale (retailers.CustomerOrders) on the produce's stock line
#              (FarmProduce.stock_line, source PRODUCE): delivery, escrow and payouts as for any shop;
#              the farm's produce count follows the line (products/unify.follow_line).
#   expenses   expenses.EntityExpenses (+ farm_project, farm_plot, payee, receipt, source).


# ---------------------------------------------------------------- livestock (dairy, goats, pigs, beef)

class Animal(EntityRelatedModel):
    """One animal, identified by its ear tag. Dairy cows carry their breeding and lactation state."""

    class Species(models.TextChoices):
        CATTLE = "CATTLE", "Cattle"
        GOAT = "GOAT", "Goat"
        SHEEP = "SHEEP", "Sheep"
        PIG = "PIG", "Pig"
        RABBIT = "RABBIT", "Rabbit"
        OTHER = "OTHER", "Other"

    class Purpose(models.TextChoices):
        DAIRY = "DAIRY", "Dairy"
        BEEF = "BEEF", "Beef / fattening"
        BREEDING = "BREEDING", "Breeding"
        DUAL = "DUAL", "Dual purpose"

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "On the farm"
        SOLD = "SOLD", "Sold"
        DEAD = "DEAD", "Died"
        CULLED = "CULLED", "Culled"

    class Breeding(models.TextChoices):
        OPEN = "OPEN", "Open (not served)"
        SERVED = "SERVED", "Served / inseminated"
        PREGNANT = "PREGNANT", "Pregnant"
        NA = "NA", "Not applicable"

    tag = models.CharField(max_length=40)
    name = models.CharField(max_length=60, blank=True, default="")
    species = models.CharField(max_length=8, choices=Species.choices, default=Species.CATTLE)
    purpose = models.CharField(max_length=8, choices=Purpose.choices, default=Purpose.DAIRY)
    breed = models.CharField(max_length=60, blank=True, default="")  # Friesian, Ayrshire, Jersey, Galla, Boran…
    sex = models.CharField(max_length=1, choices=(("F", "Female"), ("M", "Male")), default="F")
    born_on = models.DateField(null=True, blank=True)
    dam = models.ForeignKey("self", related_name="offspring", on_delete=models.SET_NULL, null=True, blank=True)
    sire = models.CharField(max_length=80, blank=True, default="")  # bull name or AI straw code
    unit = models.ForeignKey(FarmPlot, related_name="animals", on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="animals", on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    breeding_status = models.CharField(max_length=8, choices=Breeding.choices, default=Breeding.NA)
    lactation_number = models.PositiveSmallIntegerField(default=0)
    in_milk = models.BooleanField(default=False)
    last_calved_on = models.DateField(null=True, blank=True)
    last_heat_on = models.DateField(null=True, blank=True)
    last_served_on = models.DateField(null=True, blank=True)
    expected_calving_on = models.DateField(null=True, blank=True)
    # Treated: milk / meat not to be sold until these dates (from the medicine's withdrawal days).
    milk_withdrawal_until = models.DateField(null=True, blank=True)
    meat_withdrawal_until = models.DateField(null=True, blank=True)
    weight_kg = models.DecimalField(max_digits=8, decimal_places=1, null=True, blank=True)
    purchase_cost = models.DecimalField(**D, default=0)
    photo = models.ImageField(upload_to="farm_animals/", null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["tag"]
        constraints = [models.UniqueConstraint(fields=["entity", "tag"], name="farm_animal_tag_unique")]

    def __str__(self):
        return f"{self.tag} {self.name}".strip()


class AnimalEvent(EntityRelatedModel):
    """Everything that happens to an animal: heats, services, checks, calvings, treatments, weights…"""

    class Kind(models.TextChoices):
        HEAT = "HEAT", "On heat"
        SERVICE = "SERVICE", "Served / AI"
        PREG_CHECK = "PREG_CHECK", "Pregnancy check"
        CALVING = "CALVING", "Calved / kidded / farrowed"
        DRY_OFF = "DRY_OFF", "Dried off"
        TREATMENT = "TREATMENT", "Treatment"
        VACCINATION = "VACCINATION", "Vaccination"
        DEWORMING = "DEWORMING", "Deworming"
        TICK_CONTROL = "TICK_CONTROL", "Spraying / dipping"
        WEIGHT = "WEIGHT", "Weighed"
        SALE = "SALE", "Sold"
        DEATH = "DEATH", "Died"
        NOTE = "NOTE", "Note"

    animal = models.ForeignKey(Animal, related_name="events", on_delete=models.CASCADE)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    happened_on = models.DateField(db_index=True)
    details = models.JSONField(default=dict, blank=True)  # {result, bull, straw, calf_tag, disease, diagnosis, vet, kg…}
    input_move = models.ForeignKey(FarmInputMove, related_name="animal_events", on_delete=models.SET_NULL, null=True, blank=True)
    cost = models.DecimalField(**D, default=0)
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_animal_events", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-happened_on", "-created"]


class MilkRecord(EntityRelatedModel):
    """Litres from one cow (or the whole herd when `animal` is empty) at one milking."""

    class Session(models.TextChoices):
        AM = "AM", "Morning"
        MIDDAY = "MIDDAY", "Midday"
        PM = "PM", "Evening"

    animal = models.ForeignKey(Animal, related_name="milk_records", on_delete=models.CASCADE, null=True, blank=True)
    milked_on = models.DateField(db_index=True)
    session = models.CharField(max_length=6, choices=Session.choices, default=Session.AM)
    litres = models.DecimalField(max_digits=8, decimal_places=2)
    withheld = models.BooleanField(default=False)  # cow under milk withdrawal: not sellable, not added to stock
    to_calves = models.DecimalField(max_digits=8, decimal_places=2, default=0)  # fed to calves, not sold
    note = models.CharField(max_length=200, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_milk_records", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-milked_on", "-created"]
        constraints = [models.UniqueConstraint(fields=["animal", "milked_on", "session"], name="farm_milk_once_per_session")]


# ---------------------------------------------------------------- poultry

class Flock(EntityRelatedModel):
    """A batch of birds placed together in a house."""

    class Kind(models.TextChoices):
        LAYERS = "LAYERS", "Layers"
        BROILERS = "BROILERS", "Broilers"
        KIENYEJI = "KIENYEJI", "Improved kienyeji"
        BREEDERS = "BREEDERS", "Breeders"
        DUCKS = "DUCKS", "Ducks"
        TURKEYS = "TURKEYS", "Turkeys"
        QUAIL = "QUAIL", "Quail"

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        SOLD = "SOLD", "Sold / depleted"
        CLOSED = "CLOSED", "Closed"

    title = models.CharField(max_length=80)  # "Layers batch 3 (Mar 2026)"
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.LAYERS)
    breed = models.CharField(max_length=60, blank=True, default="")  # Isa Brown, Hy-Line, Cobb 500, Kuroiler, Kenbro…
    house = models.ForeignKey(FarmPlot, related_name="flocks", on_delete=models.SET_NULL, null=True, blank=True)
    hatched_on = models.DateField()
    placed_on = models.DateField()
    placed_count = models.PositiveIntegerField()
    chick_cost = models.DecimalField(**D, default=0)  # per bird
    supplier = models.CharField(max_length=120, blank=True, default="")
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    # Where eggs / sold birds are counted as produce (farms.FarmProduce), optional.
    egg_produce = models.ForeignKey(FarmProduce, related_name="egg_flocks", on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="flocks", on_delete=models.SET_NULL, null=True, blank=True)
    eggs_withdrawal_until = models.DateField(null=True, blank=True)
    meat_withdrawal_until = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["status", "-placed_on"]


class FlockDaily(EntityRelatedModel):
    """The day's record for a flock: deaths, culls, feed, water, eggs, weight, house climate."""

    flock = models.ForeignKey(Flock, related_name="days", on_delete=models.CASCADE)
    day = models.DateField(db_index=True)
    mortality = models.PositiveIntegerField(default=0)
    culls = models.PositiveIntegerField(default=0)
    sold = models.PositiveIntegerField(default=0)
    feed_kg = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    water_litres = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    eggs = models.PositiveIntegerField(default=0)
    eggs_broken = models.PositiveIntegerField(default=0)
    avg_weight_g = models.PositiveIntegerField(null=True, blank=True)
    temp_min_c = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    temp_max_c = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    humidity_pct = models.PositiveSmallIntegerField(null=True, blank=True)
    feed_input = models.ForeignKey(FarmInput, related_name="flock_days", on_delete=models.SET_NULL, null=True, blank=True)
    note = models.CharField(max_length=300, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_flock_days", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-day"]
        constraints = [models.UniqueConstraint(fields=["flock", "day"], name="farm_flock_one_record_a_day")]


class HouseReading(EntityRelatedModel):
    """A temperature / humidity reading in a house (poultry, dairy, greenhouse): typed in or from a sensor."""

    house = models.ForeignKey(FarmPlot, related_name="readings", on_delete=models.CASCADE)
    read_at = models.DateTimeField(db_index=True)
    temperature_c = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    humidity_pct = models.PositiveSmallIntegerField(null=True, blank=True)
    source = models.CharField(max_length=10, default="MANUAL")  # MANUAL | SENSOR
    by = models.ForeignKey(Users, related_name="farm_house_readings", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-read_at"]


# ---------------------------------------------------------------- crops

class Planting(EntityRelatedModel):
    """A crop on a plot for one season: from planting to the last harvest."""

    class Status(models.TextChoices):
        PLANNED = "PLANNED", "Planned"
        GROWING = "GROWING", "Growing"
        HARVESTING = "HARVESTING", "Harvesting"
        DONE = "DONE", "Done"
        FAILED = "FAILED", "Failed"

    plot = models.ForeignKey(FarmPlot, related_name="plantings", on_delete=models.CASCADE)
    crop = models.CharField(max_length=60)  # Maize, Beans, Tomatoes, Kale (sukuma), Potatoes, Napier…
    variety = models.CharField(max_length=60, blank=True, default="")  # H614, DH04, Rosecoco, Anna F1…
    season = models.CharField(max_length=60, blank=True, default="")
    area_acres = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    planted_on = models.DateField(null=True, blank=True)
    expected_harvest_on = models.DateField(null=True, blank=True)
    # The last spray's pre-harvest interval: nothing from this planting is harvested before this date.
    safe_harvest_from = models.DateField(null=True, blank=True)
    expected_yield = models.DecimalField(**Q3, null=True, blank=True)
    yield_unit = models.CharField(max_length=20, blank=True, default="kg")
    produce = models.ForeignKey(FarmProduce, related_name="plantings", on_delete=models.SET_NULL, null=True, blank=True)
    project = models.ForeignKey("FarmProject", related_name="plantings", on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.GROWING, db_index=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["status", "-planted_on"]


# ---------------------------------------------------------------- projects & the books

class FarmProject(EntityRelatedModel):
    """
    One enterprise run from start to finish, with its own profit and loss: a broiler batch from
    day-old chicks to the last sale, a layer flock's laying cycle, a dairy year, a maize season.
    Flocks, plantings, animals, input issues, tasks (labour), expenses, harvests and sales point
    at it; farms/books.py turns them into the project's P&L.
    """

    class Kind(models.TextChoices):
        BROILERS = "BROILERS", "Broilers"
        LAYERS = "LAYERS", "Layers / eggs"
        KIENYEJI = "KIENYEJI", "Kienyeji poultry"
        DAIRY = "DAIRY", "Dairy"
        BEEF = "BEEF", "Beef / fattening"
        PIGS = "PIGS", "Pigs"
        GOATS = "GOATS", "Goats / sheep"
        CROP = "CROP", "Crop"
        HORTICULTURE = "HORTICULTURE", "Horticulture"
        FISH = "FISH", "Fish"
        BEES = "BEES", "Bees / honey"
        OTHER = "OTHER", "Other"

    class Status(models.TextChoices):
        PLANNED = "PLANNED", "Planned"
        ACTIVE = "ACTIVE", "Running"
        CLOSED = "CLOSED", "Closed"

    title = models.CharField(max_length=120)  # "Broilers batch 4 (500 Kenbro, Jan 2026)"
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.OTHER)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    started_on = models.DateField()
    planned_end_on = models.DateField(null=True, blank=True)
    closed_on = models.DateField(null=True, blank=True)
    budget = models.DecimalField(**D, default=0)
    target_revenue = models.DecimalField(**D, default=0)
    notes = models.TextField(blank=True, default="")
    # Frozen at closing so the statement doesn't change when prices move later.
    closing_statement = models.JSONField(default=dict, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["status", "-started_on"]

    def __str__(self):
        return self.title


class FarmBalanceItem(EntityRelatedModel):
    """
    What the books can't see, typed in for the balance sheet: cash and bank, land and buildings,
    money owed by buyers or to suppliers, loans. Each value holds from `as_of` until replaced.
    """

    class Side(models.TextChoices):
        ASSET = "ASSET", "Asset"
        LIABILITY = "LIABILITY", "Liability"

    class Kind(models.TextChoices):
        CASH = "CASH", "Cash, bank and M-Pesa"
        RECEIVABLE = "RECEIVABLE", "Owed to the farm"
        LAND = "LAND", "Land and buildings"
        OTHER_ASSET = "OTHER_ASSET", "Other asset"
        PAYABLE = "PAYABLE", "Owed to suppliers"
        LOAN = "LOAN", "Loan"
        OTHER_LIABILITY = "OTHER_LIABILITY", "Other liability"

    side = models.CharField(max_length=9, choices=Side.choices)
    kind = models.CharField(max_length=15, choices=Kind.choices)
    title = models.CharField(max_length=120)
    amount = models.DecimalField(**D)
    as_of = models.DateField()
    note = models.CharField(max_length=300, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["side", "kind", "title"]


# ---------------------------------------------------------------- regular customers (monthly accounts)
#
# Households, hotels, schools… that take produce on a standing order (milk every morning, eggs
# on Fridays) and pay once a month. Each drop is a FarmDelivery (stock leaves at once, like a
# sale); on the customer's bill day the month's unbilled deliveries become one FarmBill, due a
# few days later. Payments are booked against the oldest open bills first (anything over is
# kept as the customer's credit). farms/accounts.py sends the bill and the reminders.

class FarmBillingSettings(models.Model):
    """How a farm's monthly customers pay (one row per farm, made on first use)."""

    entity = models.OneToOneField("authentication.Entities", related_name="farm_billing", on_delete=models.CASCADE)
    pay_instructions = models.CharField(max_length=160, blank=True, default="")  # "M-Pesa till 123456, account: your phone"
    sms_bills = models.BooleanField(default=True)  # SMS each bill when it is made
    sms_reminders = models.BooleanField(default=True)  # SMS before the due date and while overdue
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)


class FarmCustomer(EntityRelatedModel):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        PAUSED = "PAUSED", "Paused (away / on hold)"
        STOPPED = "STOPPED", "Stopped"

    name = EncryptedNameField(max_length=120)
    name_tokens = models.TextField(blank=True, default="", editable=False)
    phone = EncryptedPhoneField(max_length=20)  # 2547XXXXXXXX
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True, editable=False)
    user = models.ForeignKey(Users, related_name="farm_accounts", on_delete=models.SET_NULL, null=True, blank=True)  # emailed too
    kind = models.CharField(max_length=20, blank=True, default="HOUSEHOLD")  # HOUSEHOLD, HOTEL, SCHOOL, SHOP, OTHER
    address = models.CharField(max_length=200, blank=True, default="")
    route = models.CharField(max_length=60, blank=True, default="")  # delivery round: "Kiambu road", "Morning round"
    latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    bill_day = models.PositiveSmallIntegerField(default=1)  # 1-28: the month is billed on this day
    pay_within_days = models.PositiveSmallIntegerField(default=7)  # due date = bill day + this
    credit_limit = models.DecimalField(**D, default=0)  # 0 = no limit
    hold_after_days = models.PositiveSmallIntegerField(default=0)  # stop the round when this many days overdue (0 = never)
    credit = models.DecimalField(**D, default=0)  # paid in advance / overpaid, used on the next bill
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    reminders_on = models.BooleanField(default=True)
    started_on = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["route", "created"]


class FarmCustomerLine(models.Model):
    """A standing order line: this much of this produce on these weekdays."""

    customer = models.ForeignKey(FarmCustomer, related_name="lines", on_delete=models.CASCADE)
    produce = models.ForeignKey(FarmProduce, related_name="standing_lines", on_delete=models.CASCADE)
    quantity = models.DecimalField(**Q3)
    days = models.CharField(max_length=7, default="1234567")  # ISO weekdays: 1 = Monday … 7 = Sunday
    unit_price = models.DecimalField(**D, null=True, blank=True)  # agreed price; empty = the produce's price
    note = models.CharField(max_length=120, blank=True, default="")
    created = models.DateTimeField(auto_now_add=True)


class FarmBill(EntityRelatedModel):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        PAID = "PAID", "Paid"
        VOID = "VOID", "Cancelled"

    customer = models.ForeignKey(FarmCustomer, related_name="bills", on_delete=models.CASCADE)
    number = models.CharField(max_length=24)
    period_from = models.DateField()
    period_to = models.DateField()
    issued_on = models.DateField()
    due_on = models.DateField(db_index=True)
    amount = models.DecimalField(**D)
    paid = models.DecimalField(**D, default=0)
    status = models.CharField(max_length=4, choices=Status.choices, default=Status.OPEN, db_index=True)
    reminder_stage = models.CharField(max_length=8, blank=True, default="")  # last reminder sent: D-3, DUE, OD1, OD3…
    reminders_sent = models.PositiveSmallIntegerField(default=0)
    last_reminder_at = models.DateTimeField(null=True, blank=True)
    by = models.ForeignKey(Users, related_name="farm_bills_made", on_delete=models.SET_NULL, null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-issued_on", "-created"]
        constraints = [models.UniqueConstraint(fields=["entity", "number"], name="farm_bill_number_unique")]


class FarmDelivery(EntityRelatedModel):
    """One customer × produce × day on the round: delivered, or missed with the reason.

    What was owed that day is kept alongside what arrived, so short and missed drops are never
    lost: owed = the standing order's quantity (`ordered_quantity`, the subscription as it stood
    that day) + what earlier misses carried in; whatever wasn't delivered and is to be made up is
    `carry_forward`, which the next round adds to the stop (e.g. double milk the next morning)."""

    class Status(models.TextChoices):
        DELIVERED = "DELIVERED", "Delivered"
        MISSED = "MISSED", "Not delivered"

    class Reason(models.TextChoices):
        CUSTOMER_AWAY = "CUSTOMER_AWAY", "Customer not in / away"
        NO_ACCESS = "NO_ACCESS", "Gate locked / no access"
        REFUSED = "REFUSED", "Customer refused it"
        NOT_ENOUGH = "NOT_ENOUGH", "Not enough in the store"
        TRANSPORT = "TRANSPORT", "Bike / vehicle problem"
        WEATHER = "WEATHER", "Rain / road impassable"
        OTHER = "OTHER", "Other"

    customer = models.ForeignKey(FarmCustomer, related_name="deliveries", on_delete=models.CASCADE)
    produce = models.ForeignKey(FarmProduce, related_name="deliveries", on_delete=models.PROTECT)
    line = models.ForeignKey(FarmCustomerLine, related_name="deliveries", on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.DELIVERED, db_index=True)
    reason = models.CharField(max_length=14, choices=Reason.choices, blank=True, default="")
    ordered_quantity = models.DecimalField(**Q3, default=0)  # the standing order that day (0 = an extra)
    carried_in = models.DecimalField(**Q3, default=0)  # owed from earlier misses / short drops
    carry_forward = models.DecimalField(**Q3, default=0)  # still owed after this drop, added to the next round
    quantity = models.DecimalField(**Q3, default=0)  # delivered (0 when missed)
    unit_price = models.DecimalField(**D)
    amount = models.DecimalField(**D)
    delivered_on = models.DateField(db_index=True)
    bill = models.ForeignKey(FarmBill, related_name="deliveries", on_delete=models.SET_NULL, null=True, blank=True)
    employee = models.ForeignKey("employees.Employees", related_name="farm_deliveries", on_delete=models.SET_NULL, null=True, blank=True)
    note = models.CharField(max_length=200, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_deliveries_recorded", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-delivered_on", "-created"]


class FarmCustomerPayment(EntityRelatedModel):
    class Method(models.TextChoices):
        MOBILE_MONEY = "MOBILE_MONEY", "M-Pesa / mobile money"
        CASH = "CASH", "Cash"
        BANK = "BANK", "Bank"
        OTHER = "OTHER", "Other"

    customer = models.ForeignKey(FarmCustomer, related_name="payments", on_delete=models.CASCADE)
    amount = models.DecimalField(**D)
    method = models.CharField(max_length=12, choices=Method.choices, default=Method.MOBILE_MONEY)
    reference = models.CharField(max_length=60, blank=True, default="")
    paid_on = models.DateField(db_index=True)
    allocations = models.JSONField(default=list, blank=True)  # [{"bill": id, "amount": "…"}], "credit" for any left over
    note = models.CharField(max_length=200, blank=True, default="")
    by = models.ForeignKey(Users, related_name="farm_customer_payments", on_delete=models.SET_NULL, null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-paid_on", "-created"]
