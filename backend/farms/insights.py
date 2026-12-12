# farms/insights.py — what the farmer should do today, worked out from the farm's own records.
#
#   FarmAlerts → [{level: URGENT | WARN | INFO, kind, title, text, subject?}] for the console's "Today":
#     overdue tasks and vaccinations due · poultry houses out of the right temperature for the birds'
#     age · deaths above normal · egg production dropping > 10% · cows' milk dropping > 20% ·
#     drug withdrawal holds (milk / eggs / meat not to be sold) · births, dry-offs, heats due ·
#     inputs below reorder level · flocks without today's record · crops not yet safe to harvest
#
# Every morning (farms.tasks.farm_morning_brief, 06:00) each farm's admins get the list by email
# and, when something is urgent, a short SMS (notification policy: email always, SMS on action).

from datetime import timedelta
from decimal import Decimal


from django.utils import timezone

from farms import schedules
from farms.models import Animal, FarmInput, FarmTask, Flock, FlockDaily, HouseReading, MilkRecord, Planting
from farms.services import _farm

ZERO = Decimal("0")


def tell_admins(e, subject, text, sms=False):
    """Email the farm's admins (and SMS when they need to act), after the transaction commits."""
    try:
        from core.notify import deliver_to_entity, later

        later(lambda: deliver_to_entity(e, subject, [text], email=True, sms=sms, push=True, sms_text=text[:300]))
    except Exception:  # noqa: BLE001 - alerts never break the record being saved
        pass


def _a(level, kind, title, text, subject=None):
    return {"level": level, "kind": kind, "title": title, "text": text, "subject": subject}


def alerts(e):
    today = timezone.localdate()
    out = []

    # ---- tasks
    due = FarmTask.objects.filter(entity=e, status__in=("TODO", "DOING"), due_on__lte=today).select_related("flock", "animal", "planting")
    for t in due.order_by("due_on")[:40]:
        late = (today - t.due_on).days
        vaccine = t.kind == "VACCINATE"
        level = "URGENT" if vaccine and late >= 1 else "WARN" if late >= 1 else "INFO"
        what = t.flock.title if t.flock_id else (t.animal.tag if t.animal_id else (t.planting.crop if t.planting_id else ""))
        out.append(_a(level, "TASK", t.title, (f"{what}: " if what else "") + (f"{late} days late" if late else "due today")
                      + (f" — buy/issue {t.suggested_input}" if t.suggested_input else ""), {"task": str(t.pk)}))

    # ---- poultry
    for f in Flock.objects.filter(entity=e, status="ACTIVE").select_related("house"):
        age = (today - f.hatched_on).days
        lo, hi = schedules.temp_band(age)
        if not f.days.filter(day=today).exists() and timezone.localtime().hour >= 17:
            out.append(_a("WARN", "RECORD", f"Record today for {f.title}", "Eggs, deaths, feed and temperature take a minute.", {"flock": str(f.pk)}))
        if f.house_id:
            r = HouseReading.objects.filter(house=f.house, read_at__gte=timezone.now() - timedelta(hours=6)).order_by("-read_at").first()
            if r and r.temperature_c is not None and not (lo - 2 <= Decimal(r.temperature_c) <= hi + 2):
                out.append(_a("URGENT", "TEMPERATURE", f"{f.house.title}: {r.temperature_c} °C",
                              f"{lo}-{hi} °C is right for {f.title} at {age // 7} weeks.", {"flock": str(f.pk)}))
        week = list(FlockDaily.objects.filter(flock=f, day__gt=today - timedelta(days=7)))
        before = list(FlockDaily.objects.filter(flock=f, day__lte=today - timedelta(days=7), day__gt=today - timedelta(days=14)))
        dead = sum(d.mortality for d in week)
        alive = max(f.placed_count, 1)
        if dead > max(alive * 0.01, 3):
            out.append(_a("URGENT", "MORTALITY", f"{dead} birds died this week in {f.title}",
                          "Above normal: isolate sick birds, check water, feed and ventilation, call the vet.", {"flock": str(f.pk)}))
        if week and before and f.kind in ("LAYERS", "BREEDERS", "KIENYEJI"):
            now = sum(d.eggs for d in week) / len(week)
            then = sum(d.eggs for d in before) / len(before)
            if then and now < then * 0.9:
                out.append(_a("WARN", "EGGS", f"Eggs down {round((1 - now / then) * 100)}% in {f.title}",
                              "Check feed (layers mash, calcium), water, light hours, disease and stress.", {"flock": str(f.pk)}))
        if f.eggs_withdrawal_until and f.eggs_withdrawal_until >= today:
            out.append(_a("WARN", "WITHDRAWAL", f"Don't sell eggs from {f.title}",
                          f"Drug withdrawal until {f.eggs_withdrawal_until:%d %b}.", {"flock": str(f.pk)}))

    # ---- dairy and other animals
    animals = Animal.objects.filter(entity=e, status="ACTIVE")
    for a in animals.filter(milk_withdrawal_until__gte=today):
        out.append(_a("WARN", "WITHDRAWAL", f"Keep {a.tag}'s milk out of the can",
                      f"Treatment withdrawal until {a.milk_withdrawal_until:%d %b}.", {"animal": str(a.pk)}))
    for a in animals.filter(expected_calving_on__range=(today, today + timedelta(days=14))):
        out.append(_a("INFO", "CALVING", f"{a.tag} due {a.expected_calving_on:%d %b}", "Prepare a clean, dry pen; watch closely.", {"animal": str(a.pk)}))
    since = today - timedelta(days=10)
    for a in animals.filter(in_milk=True):
        recs = {}
        for m in MilkRecord.objects.filter(animal=a, milked_on__gte=since):
            recs[m.milked_on] = recs.get(m.milked_on, ZERO) + Decimal(m.litres)
        if len(recs) >= 5:
            vals = [recs[d] for d in sorted(recs)]
            avg, last = sum(vals[:-2], ZERO) / max(len(vals) - 2, 1), sum(vals[-2:], ZERO) / 2
            if avg and last < avg * Decimal("0.8"):
                out.append(_a("WARN", "MILK", f"{a.tag}'s milk down {round((1 - last / avg) * 100)}%",
                              "Check the udder for mastitis, feed and water.", {"animal": str(a.pk)}))

    # ---- crops
    for x in Planting.objects.filter(entity=e, status__in=("GROWING", "HARVESTING"), safe_harvest_from__gt=today):
        out.append(_a("INFO", "PHI", f"Don't harvest {x.crop} ({x.plot.title}) yet",
                      f"Safe from {x.safe_harvest_from:%d %b} after the last spray.", {"planting": str(x.pk)}))

    # ---- store
    for i in FarmInput.objects.filter(entity=e):
        if Decimal(i.quantity) <= Decimal(i.reorder_level) and Decimal(i.reorder_level) > 0:
            out.append(_a("WARN", "RESTOCK", f"Low on {i.title}", f"{i.quantity} {i.unit} left: buy from an agrovet (Inputs → Where to buy).", {"input": str(i.pk)}))

    order = {"URGENT": 0, "WARN": 1, "INFO": 2}
    return sorted(out, key=lambda r: order[r["level"]])


def get_alerts(user, data):
    return alerts(_farm(user))


def morning_brief(e):
    rows = alerts(e)
    if not rows:
        return 0
    urgent = [r for r in rows if r["level"] == "URGENT"]
    lines = [f"{'⚠ ' if r['level'] == 'URGENT' else ''}{r['title']} — {r['text']}" for r in rows[:25]]
    try:
        from core.notify import deliver_to_entity

        deliver_to_entity(e, f"{e.title}: today on the farm ({len(rows)})", lines, email=True, push=True,
                          sms=bool(urgent), sms_text=(f"{e.title}: " + "; ".join(r["title"] for r in urgent[:3]))[:300])
    except Exception:  # noqa: BLE001
        return 0
    return len(rows)



