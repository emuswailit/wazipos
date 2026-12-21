"""
Fill APPROXIMATE prices between every pair of offices — DEMO businesses only (Entities.is_demo):

  long-haul couriers  a line per office pair on their "Approximate prices (demo)" rate card,
                      plus dispatch / pickup charges (logistics/utils/rate_charts.fill_approximate)
  bus companies       a passenger fare (and peak fare) per office pair, marked approximate
                      (transport/utils/office_fares.fill_approximate)

Prices come from road distance (office pin, else county headquarters: core/kenya_geo.py).
Pairs that already have a price are left alone unless --overwrite (approximate ones only).
A demo business with fewer than two offices first gets one office at each county headquarters
(with its location), so a new "Test Courier" / "Test Bus Company" can be demoed straight away.

  python manage.py fill_approximate_prices --entity <uuid>
  python manage.py fill_approximate_prices --couriers      # every demo Courier business
  python manage.py fill_approximate_prices --buses         # every demo Sacco / TransportCompany with 2+ offices
"""

from django.core.management.base import BaseCommand, CommandError

from authentication.models import CollectionPoints, Entities

BUS_TYPES = ("Sacco", "TransportCompany")


def _county_key(title):
    from core.kenya_geo import _county_key as key

    return key(title)


class Command(BaseCommand):
    def _demo_offices(self, entity):
        """Demo businesses with fewer than two offices: one office per county headquarters."""
        from django.contrib.gis.geos import Point

        from authentication.models import Counties
        from core.kenya_geo import COUNTY_HQ

        if not entity.is_demo or CollectionPoints.objects.filter(entity=entity, is_active=True).count() >= 2:
            return 0
        kind = CollectionPoints.PointType.COURIER_DEPOT if entity.entity_type == "Courier" else CollectionPoints.PointType.BUS_OFFICE
        made = 0
        for county in Counties.objects.all():
            point = COUNTY_HQ.get(_county_key(county.title))
            if point is None or CollectionPoints.objects.filter(entity=entity, county=county).exists():
                continue
            CollectionPoints.objects.create(
                entity=entity, owner=entity.owner, county=county, point_type=kind,
                title=f"{str(county.title).title()} office", location=Point(point[1], point[0], srid=4326), is_active=True,
            )
            made += 1
        return made

    help = "Fill approximate prices between every pair of a courier's or bus company's offices (demo / first draft)."

    def add_arguments(self, parser):
        parser.add_argument("--entity", help="One courier or bus company (entity id)")
        parser.add_argument("--couriers", action="store_true", help="Every Courier business")
        parser.add_argument("--buses", action="store_true", help="Every Sacco / TransportCompany with two or more offices")
        parser.add_argument("--overwrite", action="store_true", help="Recompute approximate prices already filled")
        parser.add_argument("--no-offices", action="store_true", help="Don't add county-headquarters offices to demo businesses without offices")

    def handle(self, *args, **opts):
        targets = []
        if opts["entity"]:
            e = Entities.objects.filter(id=opts["entity"]).first()
            if not e:
                raise CommandError("No business with that id")
            if not e.is_demo:
                raise CommandError(f"{e.title} isn't a demo business. Approximate prices are for demo businesses only.")
            targets.append(e)
        if opts["couriers"]:
            targets += list(Entities.objects.filter(entity_type="Courier", is_demo=True))
        if opts["buses"]:
            # Every demo bus company: those with fewer than two offices get county offices below.
            targets += list(Entities.objects.filter(entity_type__in=BUS_TYPES, is_demo=True))
        if not (opts["entity"] or opts["couriers"] or opts["buses"]):
            raise CommandError("Name --entity, --couriers or --buses")
        if not targets:
            raise CommandError("No demo couriers or bus companies yet. Run: python manage.py load_demo_data --create-missing --prefix Test")
        for e in targets:
            if not opts["no_offices"] and e.entity_type in ("Courier",) + BUS_TYPES:
                made = self._demo_offices(e)
                if made:
                    self.stdout.write(f"{e.title}: {made} demo offices added (one per county headquarters)")
            if e.entity_type == "Courier":
                from logistics.utils.rate_charts import fill_approximate

                errors, out = fill_approximate(e, overwrite=opts["overwrite"])
                msg = "; ".join(errors) if errors else f"{out['lines_added']} lines added, {out['skipped_pairs']} pairs skipped"
            elif e.entity_type in BUS_TYPES:
                from transport.utils.office_fares import FareError, fill_approximate

                try:
                    out = fill_approximate(e, overwrite=opts["overwrite"])
                    msg = f"{out['added']} fares added, {out['updated']} updated, {out['skipped_pairs']} pairs skipped"
                except FareError as err:
                    msg = "; ".join(err.errors)
            else:
                msg = f"skipped: {e.entity_type} isn't a courier or bus company"
            self.stdout.write(f"{e.title}: {msg}")
