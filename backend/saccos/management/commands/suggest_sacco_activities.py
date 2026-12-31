# saccos/management/commands/suggest_sacco_activities.py
#
# Saccos made before "What does this sacco do?" existed: saves the choice their own data shows
# (saccos/activities.py suggested). Saccos with a choice already, and those whose data says
# nothing, are left alone (they keep every menu until someone picks). Safe to run again.
#     python manage.py suggest_sacco_activities --dry-run
#     python manage.py suggest_sacco_activities

from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Fill in what existing saccos do (Savings / Matatu / Bodaboda) from what they have"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Only show what would be saved")

    def handle(self, *args, **o):
        from authentication.models import Entities
        from saccos import activities

        for entity in Entities.objects.filter(entity_type=activities.SACCO_TYPE).order_by("title"):
            picked = activities.chosen(entity)
            if picked:
                self.stdout.write(f"{entity.title}: already {', '.join(picked)}")
                continue
            found = activities.suggested(entity)
            if not found:
                self.stdout.write(f"{entity.title}: unclear, left open")
                continue
            if not o["dry_run"]:
                activities.save(entity, found)
            self.stdout.write(self.style.SUCCESS(f"{entity.title}: {'would be ' if o['dry_run'] else ''}{', '.join(found)}"))
