# farms/livestock.py — dairy and other animals, poultry flocks, and the care schedules.
#
# Schedules   GetScheduleTemplates {for: FLOCK | HERD | ANIMAL | PLANTING, kind?}
#             ApplySchedule {template, start?, flock? | animal? | planting? | project?, assignee?}
#               → the template's steps as farm tasks (vaccinations, feed changes, sprays…), once each
# Animals     GetAnimals {status?, species?, q?} · SaveAnimal · GetAnimal {animal}
#             RecordAnimalEvent {animal, kind, happened_on?, details?, input?, quantity?, cost?, note?}
#               HEAT → next heat due · SERVICE → pregnancy check and heat watch tasks
#               PREG_CHECK {details.result: POSITIVE | NEGATIVE} → expected calving, dry-off,
#               steam-up tasks · CALVING {details.calf_tag?, calf_sex?} → lactation, in milk, the calf
#               with its care schedule · DRY_OFF · TREATMENT / VACCINATION / DEWORMING /
#               TICK_CONTROL (an input used: milk and meat withdrawal dates) · WEIGHT · SALE · DEATH
#             RecordMilk {milked_on?, session, records: [{animal, litres, to_calves?}]}
#               → sellable litres into the farm's milk produce (cows under withdrawal: withheld)
#             MilkSummary {days?} → per cow and per day, drops flagged
# Poultry     GetFlocks {status?} · SaveFlock (new flocks get their schedule) · GetFlock {flock}
#             RecordFlockDay {flock, day?, mortality, culls, sold, feed_kg, feed_input?, water_litres,
#               eggs, eggs_broken, avg_weight_g, temp_min_c, temp_max_c, humidity_pct, note}
#               → feed issued from the store, eggs into the egg produce (unless under withdrawal)
#             TreatFlock {flock, input, quantity, note?} → eggs / meat withdrawal dates
#             RecordHouseReading {house, temperature_c?, humidity_pct?, read_at?, source?}
#             GetHouseReadings {house, hours?} → readings with the right band for the birds' age

import re
from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Avg, Sum
from django.utils import timezone

from farms import schedules
from farms.models import (
    Animal, AnimalEvent, FarmInput, FarmPlot, FarmProduce, FarmProduceMove, FarmProject, FarmTask, Flock, FlockDaily,
    HouseReading, MilkRecord, Planting,
)
from farms.services import (
    FarmError, _bool, _choice, _date, _dec, _employee, _farm, _get, _mirror, _money, _q2, _str, issue_input, task_out,
)

ZERO = Decimal("0")
TASK_KIND = {k for k, _ in FarmTask.Kind.choices}


# ---------------------------------------------------------------- schedules → tasks

def get_templates(user, data):
    _farm(user)
    return schedules.templates_for(str(data.get("for") or "").upper(), data.get("kind"))


def apply_template(e, user, key, start, *, flock=None, animal=None, planting=None, project=None, assignee=None, plot=None):
    """Make the template's tasks (from 3 days ago onwards), once per subject. Returns the count made."""
    t = schedules.TEMPLATES.get(key)
    if not t:
        raise FarmError("Unknown schedule")
    subject = flock or animal or planting or project
    sid = str(subject.pk)[:8] if subject else "farm"
    floor = timezone.localdate() - timedelta(days=3)
    made = 0
    for idx, step in enumerate(t["steps"]):
        _day, kind, title, suggested, _every, _until = step
        for n, due in enumerate(schedules.occurrences(step, start)):
            if due < floor:
                continue
            skey = f"{key}:{idx}:{n}:{sid}"[:60]
            if FarmTask.objects.filter(entity=e, schedule_key=skey).exists():
                continue
            FarmTask.objects.create(
                entity=e, owner=user, title=title[:160], kind=kind if kind in TASK_KIND else "OTHER", due_on=due,
                flock=flock, animal=animal, planting=planting,
                project=project or getattr(subject, "project", None),
                plot=plot or (flock.house if flock else None) or (planting.plot if planting else None),
                assignee=assignee, schedule_key=skey, suggested_input=(suggested or "")[:120],
            )
            made += 1
    return made


def apply_schedule(user, data):
    e = _farm(user, admin=True)
    flock = _get(Flock, e, data.get("flock"), "Flock") if data.get("flock") else None
    animal = _get(Animal, e, data.get("animal"), "Animal") if data.get("animal") else None
    planting = _get(Planting, e, data.get("planting"), "Planting") if data.get("planting") else None
    project = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else None
    start = _date(data.get("start")) or (flock.hatched_on if flock else None) or (animal.born_on if animal else None) \
        or (planting.planted_on if planting else None) or timezone.localdate()
    made = apply_template(e, user, str(data.get("template") or ""), start, flock=flock, animal=animal, planting=planting,
                          project=project, assignee=_employee(e, data.get("assignee")))
    return {"tasks_made": made}


# ---------------------------------------------------------------- animals

def animal_out(a, full=False):
    today = timezone.localdate()
    out = {
        "id": str(a.pk), "tag": a.tag, "name": a.name, "species": a.species, "purpose": a.purpose, "breed": a.breed,
        "sex": a.sex, "born_on": a.born_on.isoformat() if a.born_on else None,
        "age_months": ((today - a.born_on).days // 30) if a.born_on else None,
        "status": a.status, "breeding_status": a.breeding_status, "breeding_label": a.get_breeding_status_display(),
        "lactation_number": a.lactation_number, "in_milk": a.in_milk,
        "last_calved_on": a.last_calved_on.isoformat() if a.last_calved_on else None,
        "days_in_milk": (today - a.last_calved_on).days if a.in_milk and a.last_calved_on else None,
        "last_served_on": a.last_served_on.isoformat() if a.last_served_on else None,
        "expected_calving_on": a.expected_calving_on.isoformat() if a.expected_calving_on else None,
        "milk_withdrawal_until": a.milk_withdrawal_until.isoformat() if a.milk_withdrawal_until and a.milk_withdrawal_until >= today else None,
        "meat_withdrawal_until": a.meat_withdrawal_until.isoformat() if a.meat_withdrawal_until and a.meat_withdrawal_until >= today else None,
        "weight_kg": str(a.weight_kg) if a.weight_kg is not None else None, "unit": a.unit.title if a.unit_id else None,
        "project": {"id": str(a.project_id), "title": a.project.title} if a.project_id else None,
        "dam": {"id": str(a.dam_id), "tag": a.dam.tag} if a.dam_id else None, "sire": a.sire,
    }
    if full:
        since = today - timedelta(days=30)
        milk = MilkRecord.objects.filter(animal=a, milked_on__gte=since)
        by_day = {}
        for m in milk:
            by_day[m.milked_on] = by_day.get(m.milked_on, ZERO) + Decimal(m.litres)
        out["milk_30_days"] = [{"day": d.isoformat(), "litres": _q2(v)} for d, v in sorted(by_day.items())]
        out["milk_avg_per_day"] = _q2(sum(by_day.values(), ZERO) / len(by_day)) if by_day else None
        out["events"] = [event_out(ev) for ev in a.events.select_related("input_move__item")[:60]]
        out["offspring"] = [{"id": str(c.pk), "tag": c.tag, "born_on": c.born_on.isoformat() if c.born_on else None} for c in a.offspring.all()]
        out["tasks"] = [task_out(t) for t in FarmTask.objects.filter(animal=a, status__in=("TODO", "DOING")).select_related("plot", "assignee__user").order_by("due_on")[:20]]
        out["purchase_cost"] = _q2(a.purchase_cost)
        out["notes"] = a.notes
    return out


def event_out(ev):
    return {"id": str(ev.pk), "kind": ev.kind, "kind_label": ev.get_kind_display(), "happened_on": ev.happened_on.isoformat(),
            "details": ev.details, "cost": _q2(ev.cost), "note": ev.note,
            "input": ev.input_move.item.title if ev.input_move_id else None}


def get_animals(user, data):
    e = _farm(user)
    qs = Animal.objects.filter(entity=e).select_related("unit", "project", "dam")
    qs = qs.filter(status=str(data.get("status") or "ACTIVE").upper())
    if data.get("species"):
        qs = qs.filter(species=str(data["species"]).upper())
    q = _str(data.get("q"), 40)
    if q:
        qs = qs.filter(tag__icontains=q) | qs.filter(name__icontains=q)
    return [animal_out(a) for a in qs.order_by("tag")[:500]]


def save_animal(user, data):
    e = _farm(user, admin=True)
    a = _get(Animal, e, data.get("animal"), "Animal") if data.get("animal") else Animal(entity=e, owner=user)
    new = a._state.adding
    a.tag = _str(data.get("tag"), 40) or a.tag
    if not a.tag:
        raise FarmError("Give the animal its ear tag or number")
    a.name = _str(data.get("name"), 60)
    a.species = _choice(data.get("species"), Animal.Species.choices, a.species or "CATTLE")
    a.purpose = _choice(data.get("purpose"), Animal.Purpose.choices, a.purpose or "DAIRY")
    a.breed = _str(data.get("breed"), 60)
    a.sex = "M" if str(data.get("sex") or a.sex or "F").upper().startswith("M") else "F"
    a.born_on = _date(data.get("born_on"), a.born_on)
    a.sire = _str(data.get("sire"), 80)
    a.dam = _get(Animal, e, data.get("dam"), "Dam") if data.get("dam") else a.dam
    a.unit = _get(FarmPlot, e, data.get("unit"), "Unit") if data.get("unit") else a.unit
    a.project = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else a.project
    if data.get("weight_kg") not in (None, ""):
        a.weight_kg = _dec(data.get("weight_kg"), "weight", places="0.1")
    if new:
        a.purchase_cost = _money(data.get("purchase_cost"), "purchase cost", required=False) or ZERO
        if a.sex == "F" and a.species in ("CATTLE", "GOAT", "SHEEP", "PIG"):
            a.breeding_status = "OPEN"
        a.in_milk = _bool(data.get("in_milk")) and a.sex == "F"
        a.lactation_number = int(data.get("lactation_number") or (1 if a.in_milk else 0))
        a.last_calved_on = _date(data.get("last_calved_on"))
    a.notes = str(data.get("notes") or a.notes or "")[:2000]
    try:
        with transaction.atomic():
            a.save()
    except IntegrityError:
        raise FarmError(f"Tag {a.tag} is already used on this farm")
    return animal_out(a, full=True)


def get_animal(user, data):
    e = _farm(user)
    return animal_out(_get(Animal, e, data.get("animal"), "Animal"), full=True)


def _task(e, user, animal, title, kind, due, key):
    if due and not FarmTask.objects.filter(entity=e, schedule_key=key[:60]).exists():
        FarmTask.objects.create(entity=e, owner=user, title=title[:160], kind=kind, due_on=due, animal=animal,
                                project=animal.project, plot=animal.unit, schedule_key=key[:60])


def _withdrawal(obj, field, on, days):
    if days:
        until = on + timedelta(days=int(days))
        if not getattr(obj, field) or getattr(obj, field) < until:
            setattr(obj, field, until)


def record_animal_event(user, data):
    e = _farm(user)
    kind = str(data.get("kind") or "").upper()
    if kind not in dict(AnimalEvent.Kind.choices):
        raise FarmError("Pick what happened")
    details = data.get("details") if isinstance(data.get("details"), dict) else {}
    on = _date(data.get("happened_on"), timezone.localdate())
    with transaction.atomic():
        a = Animal.objects.select_for_update().filter(entity=e, pk=str(data.get("animal") or "") or None).first()
        if a is None:
            raise FarmError("Animal not found")
        move = None
        cost = _money(data.get("cost"), "cost", required=False) or ZERO
        if data.get("input"):
            res = issue_input(user, {"item": data.get("input"), "quantity": data.get("quantity") or 1, "animal": str(a.pk),
                                     "note": f"{kind.title()} {a.tag}"})
            from farms.models import FarmInputMove

            move = FarmInputMove.objects.select_related("item").get(pk=res["move"]["id"])
            _withdrawal(a, "milk_withdrawal_until", on, move.item.withdrawal_milk_days)
            _withdrawal(a, "meat_withdrawal_until", on, move.item.withdrawal_meat_days)
            cost += abs(Decimal(move.total_cost))
        gest = schedules.GESTATION_DAYS.get(a.species, 283)
        cycle = schedules.HEAT_CYCLE_DAYS.get(a.species, 21)
        if kind == "HEAT":
            a.last_heat_on = on
            _task(e, user, a, f"Watch {a.tag} for heat (serve if on heat)", "OTHER", on + timedelta(days=cycle), f"heat:{a.pk}:{on}")
        elif kind == "SERVICE":
            a.last_served_on, a.breeding_status = on, "SERVED"
            _task(e, user, a, f"Pregnancy check {a.tag} (served {on:%d %b})", "VACCINATE",
                  on + timedelta(days=schedules.PREG_CHECK_AFTER_DAYS.get(a.species, 60)), f"pd:{a.pk}:{on}")
            _task(e, user, a, f"Watch {a.tag} for repeat heat (service may not have held)", "OTHER", on + timedelta(days=cycle), f"repeat:{a.pk}:{on}")
        elif kind == "PREG_CHECK":
            if str(details.get("result") or "").upper().startswith("POS"):
                a.breeding_status = "PREGNANT"
                base = a.last_served_on or on
                a.expected_calving_on = base + timedelta(days=gest)
                if a.species == "CATTLE" and a.purpose in ("DAIRY", "DUAL"):
                    _task(e, user, a, f"Dry off {a.tag} (calving {a.expected_calving_on:%d %b})", "MILK",
                          a.expected_calving_on - timedelta(days=schedules.DRY_OFF_BEFORE_CALVING), f"dry:{a.pk}:{base}")
                    _task(e, user, a, f"Steam up {a.tag}: dairy meal before calving", "FEED",
                          a.expected_calving_on - timedelta(days=schedules.STEAM_UP_BEFORE_CALVING), f"steam:{a.pk}:{base}")
                _task(e, user, a, f"{a.tag} due to give birth — prepare the pen", "OTHER", a.expected_calving_on - timedelta(days=3), f"due:{a.pk}:{base}")
            else:
                a.breeding_status = "OPEN"
                _task(e, user, a, f"Serve {a.tag} again at next heat", "OTHER", on + timedelta(days=cycle), f"reserve:{a.pk}:{on}")
        elif kind == "CALVING":
            a.breeding_status, a.last_calved_on, a.expected_calving_on = "OPEN", on, None
            a.lactation_number += 1
            a.in_milk = a.species in ("CATTLE", "GOAT", "SHEEP") and a.purpose in ("DAIRY", "DUAL", "BREEDING")
            _task(e, user, a, f"Serve {a.tag} again (after the voluntary waiting period)", "OTHER",
                  on + timedelta(days=schedules.VOLUNTARY_WAIT_DAYS), f"vwp:{a.pk}:{on}")
            tag = _str(details.get("calf_tag"), 40)
            if tag:
                calf = Animal.objects.create(
                    entity=e, owner=user, tag=tag, species=a.species, purpose=a.purpose, breed=a.breed, born_on=on, dam=a,
                    sire=a.sire, unit=a.unit, project=a.project,
                    sex="M" if str(details.get("calf_sex") or "F").upper().startswith("M") else "F",
                )
                if a.species == "CATTLE":
                    apply_template(e, user, "calf", on, animal=calf)
        elif kind == "DRY_OFF":
            a.in_milk = False
        elif kind == "WEIGHT" and details.get("kg") not in (None, ""):
            a.weight_kg = _dec(details.get("kg"), "weight", places="0.1")
        elif kind in ("SALE", "DEATH"):
            a.status, a.in_milk = ("SOLD" if kind == "SALE" else "DEAD"), False
            if kind == "SALE" and a.meat_withdrawal_until and a.meat_withdrawal_until > on:
                raise FarmError(f"{a.tag} is under meat withdrawal until {a.meat_withdrawal_until:%d %b}: don't sell for slaughter yet")
        a.save()
        ev = AnimalEvent.objects.create(entity=e, owner=user, animal=a, kind=kind, happened_on=on, details=details,
                                        input_move=move, cost=cost, note=_str(data.get("note"), 300), by=user)
    return {"animal": animal_out(a, full=True), "event": event_out(ev)}


# ---------------------------------------------------------------- milk

def _produce(e, user, category, title, unit, weight):
    p = FarmProduce.objects.filter(entity=e, category=category).order_by("created").first()
    return p or FarmProduce.objects.create(entity=e, owner=user, title=title, category=category, unit=unit, weight_kg_per_unit=weight)


def _add_produce(p, qty, user, kind, reference, note, project=None):
    p = FarmProduce.objects.select_for_update().get(pk=p.pk)
    p.quantity = Decimal(p.quantity) + qty
    p.save(update_fields=["quantity", "updated"])
    FarmProduceMove.objects.create(produce=p, kind=kind, quantity=qty, reference=reference[:64], note=note[:300], by=user)
    return p


def record_milk(user, data):
    e = _farm(user)
    on = _date(data.get("milked_on"), timezone.localdate())
    session = _choice(data.get("session"), MilkRecord.Session.choices, "AM")
    rows = data.get("records") or []
    if not isinstance(rows, list) or not rows:
        raise FarmError("Enter the litres for at least one cow")
    sellable = withheld = ZERO
    saved = []
    with transaction.atomic():
        for r in rows:
            a = _get(Animal, e, (r or {}).get("animal"), "Cow")
            litres = _dec(r.get("litres"), f"litres for {a.tag}", places="0.01")
            calves = _dec(r.get("to_calves"), "litres to calves", required=False, places="0.01") or ZERO
            held = bool(a.milk_withdrawal_until and a.milk_withdrawal_until >= on)
            m, _ = MilkRecord.objects.update_or_create(
                animal=a, milked_on=on, session=session,
                defaults={"entity": e, "owner": user, "litres": litres, "to_calves": calves, "withheld": held, "by": user,
                          "note": _str(r.get("note"), 200)},
            )
            saved.append(m)
            if held:
                withheld += litres
            else:
                sellable += max(litres - calves, ZERO)
        # Only the change goes into stock, so re-entering a session doesn't double it.
        key = f"milk:{on}:{session}"
        already = FarmProduceMove.objects.filter(produce__entity=e, reference=key).aggregate(s=Sum("quantity"))["s"] or ZERO
        delta = sellable - Decimal(already)
        p = None
        if delta:
            p = _produce(e, user, "DAIRY", "Fresh milk", "litre", Decimal("1.03"))
            p = _add_produce(p, delta, user, "HARVEST", key, f"Milking {on:%d %b} {session}")
    if p is not None:
        _mirror("PRODUCE", p, "HARVEST", user, reference=key, note="Milk")
    return {"session": session, "milked_on": on.isoformat(), "cows": len(saved), "sellable_litres": _q2(sellable),
            "withheld_litres": _q2(withheld),
            "note": "Milk from cows under treatment withdrawal is recorded but not added to stock." if withheld else None}


def milk_summary(user, data):
    e = _farm(user)
    days = min(max(int(data.get("days") or 14), 1), 120)
    today = timezone.localdate()
    since = today - timedelta(days=days - 1)
    recs = MilkRecord.objects.filter(entity=e, milked_on__gte=since).select_related("animal")
    per_day, per_cow = {}, {}
    for m in recs:
        per_day[m.milked_on] = per_day.get(m.milked_on, ZERO) + Decimal(m.litres)
        c = per_cow.setdefault(m.animal_id, {"animal": m.animal, "days": {}})
        c["days"][m.milked_on] = c["days"].get(m.milked_on, ZERO) + Decimal(m.litres)
    cows = []
    for c in per_cow.values():
        vals = [c["days"][d] for d in sorted(c["days"])]
        avg = sum(vals, ZERO) / len(vals)
        last3 = vals[-3:]
        recent = sum(last3, ZERO) / len(last3)
        drop = avg > 0 and recent < avg * Decimal("0.8")
        cows.append({"animal": {"id": str(c["animal"].pk), "tag": c["animal"].tag, "name": c["animal"].name},
                     "avg_per_day": _q2(avg), "last_3_days_avg": _q2(recent), "drop": drop,
                     "advice": "Milk dropped by over 20%: check for mastitis, feed and water" if drop else None})
    in_milk = Animal.objects.filter(entity=e, status="ACTIVE", in_milk=True).count()
    total = sum(per_day.values(), ZERO)
    return {"from": since.isoformat(), "to": today.isoformat(), "total_litres": _q2(total),
            "per_day": [{"day": d.isoformat(), "litres": _q2(v)} for d, v in sorted(per_day.items())],
            "cows_in_milk": in_milk, "litres_per_cow_day": _q2(total / days / in_milk) if in_milk else None,
            "cows": sorted(cows, key=lambda r: (not r["drop"], -Decimal(r["avg_per_day"])))}


# ---------------------------------------------------------------- poultry

def _alive(f):
    agg = f.days.aggregate(d=Sum("mortality"), c=Sum("culls"), s=Sum("sold"))
    return max(f.placed_count - (agg["d"] or 0) - (agg["c"] or 0) - (agg["s"] or 0), 0)


def flock_out(f, full=False):
    today = timezone.localdate()
    age = (today - f.hatched_on).days
    alive = _alive(f)
    out = {
        "id": str(f.pk), "title": f.title, "kind": f.kind, "kind_label": f.get_kind_display(), "breed": f.breed,
        "house": {"id": str(f.house_id), "title": f.house.title} if f.house_id else None,
        "hatched_on": f.hatched_on.isoformat(), "placed_on": f.placed_on.isoformat(), "age_days": age,
        "age_weeks": age // 7, "placed": f.placed_count, "alive": alive, "status": f.status,
        "chick_cost": _q2(f.chick_cost), "temp_band_c": schedules.temp_band(age),
        "eggs_withdrawal_until": f.eggs_withdrawal_until.isoformat() if f.eggs_withdrawal_until and f.eggs_withdrawal_until >= today else None,
        "meat_withdrawal_until": f.meat_withdrawal_until.isoformat() if f.meat_withdrawal_until and f.meat_withdrawal_until >= today else None,
        "project": {"id": str(f.project_id), "title": f.project.title} if f.project_id else None,
        "recorded_today": f.days.filter(day=today).exists(),
    }
    if full:
        days = list(f.days.order_by("-day")[:30])
        out["days"] = [day_out(d, alive) for d in days]
        agg = f.days.aggregate(dead=Sum("mortality"), culls=Sum("culls"), feed=Sum("feed_kg"), eggs=Sum("eggs"))
        dead = (agg["dead"] or 0) + (agg["culls"] or 0)
        week = [d for d in days if d.day > today - timedelta(days=7)]
        week_eggs = sum(d.eggs for d in week)
        out["kpis"] = {
            "mortality_pct": _q2(Decimal(dead) * 100 / f.placed_count) if f.placed_count else "0",
            "feed_kg_total": _q2(agg["feed"] or 0),
            "feed_g_per_bird_day": _q2(Decimal(sum((d.feed_kg for d in week), ZERO)) * 1000 / (alive * len(week))) if alive and week else None,
            "eggs_total": agg["eggs"] or 0,
            "lay_pct_7_days": _q2(Decimal(week_eggs) * 100 / (alive * len(week))) if alive and week else None,
            "avg_weight_g": next((d.avg_weight_g for d in days if d.avg_weight_g), None),
        }
        out["tasks"] = [task_out(t) for t in FarmTask.objects.filter(flock=f, status__in=("TODO", "DOING")).select_related("plot", "assignee__user").order_by("due_on")[:20]]
        out["supplier"] = f.supplier
        out["notes"] = f.notes
    return out


def day_out(d, alive=None):
    return {"day": d.day.isoformat(), "mortality": d.mortality, "culls": d.culls, "sold": d.sold, "feed_kg": _q2(d.feed_kg),
            "water_litres": _q2(d.water_litres) if d.water_litres is not None else None, "eggs": d.eggs,
            "eggs_broken": d.eggs_broken, "avg_weight_g": d.avg_weight_g,
            "temp_min_c": str(d.temp_min_c) if d.temp_min_c is not None else None,
            "temp_max_c": str(d.temp_max_c) if d.temp_max_c is not None else None, "humidity_pct": d.humidity_pct, "note": d.note}


def get_flocks(user, data):
    e = _farm(user)
    qs = Flock.objects.filter(entity=e, status=str(data.get("status") or "ACTIVE").upper()).select_related("house", "project")
    return [flock_out(f) for f in qs]


def save_flock(user, data):
    e = _farm(user, admin=True)
    f = _get(Flock, e, data.get("flock"), "Flock") if data.get("flock") else Flock(entity=e, owner=user)
    new = f._state.adding
    f.title = _str(data.get("title"), 80) or f.title
    if not f.title:
        raise FarmError("Name the flock, e.g. “Layers batch 3 (Mar 2026)”")
    f.kind = _choice(data.get("kind"), Flock.Kind.choices, f.kind or "LAYERS")
    f.breed = _str(data.get("breed"), 60)
    f.house = _get(FarmPlot, e, data.get("house"), "House") if data.get("house") else f.house
    f.placed_on = _date(data.get("placed_on"), f.placed_on or timezone.localdate())
    f.hatched_on = _date(data.get("hatched_on"), f.hatched_on or f.placed_on)
    if new or data.get("placed_count") not in (None, ""):
        f.placed_count = int(_dec(data.get("placed_count"), "number of birds placed", Decimal("1"), places="1"))
    f.chick_cost = _money(data.get("chick_cost"), "cost per chick", required=False) or f.chick_cost or ZERO
    f.supplier = _str(data.get("supplier"), 120)
    f.project = _get(FarmProject, e, data.get("project"), "Project") if data.get("project") else f.project
    f.notes = str(data.get("notes") or f.notes or "")[:2000]
    if new and _bool(data.get("new_project", True)) and f.project is None:
        kind = {"BROILERS": "BROILERS", "LAYERS": "LAYERS", "KIENYEJI": "KIENYEJI"}.get(f.kind, "OTHER")
        f.project = FarmProject.objects.create(entity=e, owner=user, title=f.title, kind=kind, started_on=f.placed_on)
    f.save()
    if new and f.kind in ("LAYERS", "BROILERS", "KIENYEJI", "BREEDERS"):
        tpl = {"LAYERS": "layers", "BREEDERS": "layers", "BROILERS": "broilers", "KIENYEJI": "kienyeji"}[f.kind]
        apply_template(e, user, tpl, f.hatched_on, flock=f, project=f.project, assignee=_employee(e, data.get("assignee")))
    return flock_out(f, full=True)


def get_flock(user, data):
    e = _farm(user)
    return flock_out(_get(Flock, e, data.get("flock"), "Flock"), full=True)


def _feed_quantity(item, kg):
    """Feed eaten in kg → the input's unit (kg, or bags of N kg)."""
    unit = (item.unit or "").lower()
    if unit in ("kg", "kgs", "kilogram"):
        return kg
    m = re.search(r"(\d+(?:\.\d+)?)\s*kg", f"{item.unit} {item.title}".lower())
    return (kg / Decimal(m.group(1))).quantize(Decimal("0.001")) if m else kg


def record_flock_day(user, data):
    e = _farm(user)
    on = _date(data.get("day"), timezone.localdate())
    if on > timezone.localdate():
        raise FarmError("That day hasn't come yet")
    ints = ("mortality", "culls", "sold", "eggs", "eggs_broken")
    with transaction.atomic():
        f = Flock.objects.select_for_update().filter(entity=e, pk=str(data.get("flock") or "") or None).first()
        if f is None:
            raise FarmError("Flock not found")
        d = FlockDaily.objects.filter(flock=f, day=on).first() or FlockDaily(entity=e, owner=user, flock=f, day=on)
        old_feed, old_eggs = Decimal(d.feed_kg or 0), int(d.eggs or 0)
        for k in ints:
            if k in data and data[k] not in (None, ""):
                setattr(d, k, int(_dec(data[k], k.replace("_", " "), places="1")))
        if data.get("feed_kg") not in (None, ""):
            d.feed_kg = _dec(data["feed_kg"], "feed", places="0.01")
        for k, places in (("water_litres", "0.01"), ("temp_min_c", "0.1"), ("temp_max_c", "0.1")):
            if data.get(k) not in (None, ""):
                setattr(d, k, _dec(data[k], k.replace("_", " "), low=Decimal("-20"), places=places))
        for k in ("avg_weight_g", "humidity_pct"):
            if data.get(k) not in (None, ""):
                setattr(d, k, int(_dec(data[k], k.replace("_", " "), places="1")))
        if data.get("feed_input"):
            d.feed_input = _get(FarmInput, e, data.get("feed_input"), "Feed")
        d.note = _str(data.get("note"), 300)
        d.by = user
        d.save()
        # Feed: only the change comes out of the store.
        feed_delta = Decimal(d.feed_kg or 0) - old_feed
        if d.feed_input_id and feed_delta > 0:
            issue_input(user, {"item": str(d.feed_input_id), "quantity": str(_feed_quantity(d.feed_input, feed_delta)),
                               "flock": str(f.pk), "note": f"{f.title} feed {on:%d %b}"})
        # Eggs into the egg produce (trays of 30), unless the flock is under egg withdrawal.
        egg_delta = (int(d.eggs or 0) - int(d.eggs_broken or 0)) - old_eggs
        held = bool(f.eggs_withdrawal_until and f.eggs_withdrawal_until >= on)
        p = None
        if egg_delta and not held:
            p = f.egg_produce or _produce(e, user, "EGGS", "Eggs (tray of 30)", "tray", Decimal("1.8"))
            if not f.egg_produce_id:
                f.egg_produce = p
                f.save(update_fields=["egg_produce", "updated"])
            if p.project_id is None and f.project_id:
                FarmProduce.objects.filter(pk=p.pk).update(project=f.project)
            p = _add_produce(p, (Decimal(egg_delta) / 30).quantize(Decimal("0.001")), user, "HARVEST",
                             f"eggs:{f.pk}:{on}"[:64], f"{f.title} {on:%d %b}: {egg_delta} eggs")
    if p is not None:
        _mirror("PRODUCE", p, "HARVEST", user, note="Eggs")
    band = schedules.temp_band((on - f.hatched_on).days)
    warn = []
    if d.temp_max_c is not None and Decimal(d.temp_max_c) > band[1] + 2:
        warn.append(f"House too hot ({d.temp_max_c} °C; {band[0]}-{band[1]} °C is right at this age): open vents, add water.")
    if d.temp_min_c is not None and Decimal(d.temp_min_c) < band[0] - 2:
        warn.append(f"House too cold ({d.temp_min_c} °C; {band[0]}-{band[1]} °C is right at this age): close curtains, add heat.")
    alive = _alive(f)
    if alive and d.mortality > max(alive * 0.005, 2):
        warn.append(f"{d.mortality} birds died today: isolate sick birds and call the vet.")
    if held and egg_delta:
        warn.append(f"Eggs not added to stock: the flock is under drug withdrawal until {f.eggs_withdrawal_until:%d %b}.")
    return {"flock": flock_out(f), "day": day_out(d), "warnings": warn}


def treat_flock(user, data):
    e = _farm(user)
    f = _get(Flock, e, data.get("flock"), "Flock")
    if not data.get("input"):
        raise FarmError("Pick the drug or vaccine used")
    res = issue_input(user, {"item": data.get("input"), "quantity": data.get("quantity") or 1, "flock": str(f.pk),
                             "note": _str(data.get("note"), 300) or f"Treatment {f.title}"})
    item = FarmInput.objects.get(pk=data.get("input"))
    on = timezone.localdate()
    _withdrawal(f, "eggs_withdrawal_until", on, item.withdrawal_eggs_days)
    _withdrawal(f, "meat_withdrawal_until", on, item.withdrawal_meat_days)
    f.save(update_fields=["eggs_withdrawal_until", "meat_withdrawal_until", "updated"])
    return {"flock": flock_out(f), "move": res["move"]}


def record_house_reading(user, data):
    e = _farm(user)
    house = _get(FarmPlot, e, data.get("house"), "House")
    t = _dec(data.get("temperature_c"), "temperature", low=Decimal("-20"), required=False, places="0.1")
    h = data.get("humidity_pct")
    if t is None and h in (None, ""):
        raise FarmError("Enter the temperature or humidity")
    r = HouseReading.objects.create(
        entity=e, owner=user, house=house, temperature_c=t, humidity_pct=int(h) if h not in (None, "") else None,
        read_at=timezone.now(), source="SENSOR" if str(data.get("source") or "").upper() == "SENSOR" else "MANUAL", by=user,
    )
    f = Flock.objects.filter(house=house, status="ACTIVE").order_by("-placed_on").first()
    band = schedules.temp_band((timezone.localdate() - f.hatched_on).days) if f else schedules.ADULT_C
    status = "OK"
    if t is not None and t > band[1] + 2:
        status = "HOT"
    elif t is not None and t < band[0] - 2:
        status = "COLD"
    if status != "OK" and f is not None:
        from farms.insights import tell_admins

        tell_admins(e, f"{house.title} is too {status.lower()}",
                    f"{house.title}: {t} °C; {band[0]}-{band[1]} °C is right for {f.title} at {(timezone.localdate() - f.hatched_on).days // 7} weeks.",
                    sms=True)
    return {"reading": {"read_at": r.read_at.isoformat(), "temperature_c": str(t) if t is not None else None,
                        "humidity_pct": r.humidity_pct}, "band_c": band, "status": status}


def get_house_readings(user, data):
    e = _farm(user)
    house = _get(FarmPlot, e, data.get("house"), "House")
    hours = min(max(int(data.get("hours") or 48), 1), 24 * 30)
    since = timezone.now() - timedelta(hours=hours)
    qs = HouseReading.objects.filter(house=house, read_at__gte=since).order_by("read_at")
    f = Flock.objects.filter(house=house, status="ACTIVE").order_by("-placed_on").first()
    band = schedules.temp_band((timezone.localdate() - f.hatched_on).days) if f else schedules.ADULT_C
    return {"house": house.title, "band_c": band, "humidity_band": schedules.HUMIDITY_PCT,
            "flock": f.title if f else None,
            "average_c": _q2(qs.aggregate(a=Avg("temperature_c"))["a"]) if qs.exists() else None,
            "readings": [{"at": r.read_at.isoformat(), "temperature_c": str(r.temperature_c) if r.temperature_c is not None else None,
                          "humidity_pct": r.humidity_pct, "source": r.source} for r in qs[:2000]]}

