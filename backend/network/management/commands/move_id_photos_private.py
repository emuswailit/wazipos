# network/management/commands/move_id_photos_private.py
#
# Moves ID photos (authentication.UserDocuments: document + thumbnail) out of the public media
# folder into PRIVATE_MEDIA_ROOT, under the same names, so the database rows need no change.
# Run once right after the migration that puts UserDocuments on private storage:
#     python manage.py move_id_photos_private --dry-run
#     python manage.py move_id_photos_private
# Safe to run again: files already moved are skipped.

import os
import shutil

from django.conf import settings
from django.core.management.base import BaseCommand

from network.storage import private_storage


class Command(BaseCommand):
    help = "Move ID photos (UserDocuments) from public media to private storage"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Only count what would move")

    def handle(self, *args, **opts):
        from authentication.models import UserDocuments

        dry = opts["dry_run"]
        public_root = str(settings.MEDIA_ROOT)
        moved = already = missing = 0
        for doc in UserDocuments.objects.all().only("pk", "document", "thumbnail").iterator():
            for f in (doc.document, doc.thumbnail):
                name = getattr(f, "name", "") or ""
                if not name:
                    continue
                src = os.path.join(public_root, name)
                dst = private_storage.path(name)
                if os.path.exists(dst):
                    already += 1
                    if not dry and os.path.exists(src):
                        os.remove(src)  # a copy left behind by an earlier run
                    continue
                if not os.path.exists(src):
                    missing += 1
                    continue
                moved += 1
                if not dry:
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.move(src, dst)
                    os.chmod(dst, 0o640)
        verb = "Would move" if dry else "Moved"
        self.stdout.write(f"{verb} {moved} file(s); {already} already private; {missing} missing on disk")
