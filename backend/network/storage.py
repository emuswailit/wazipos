# network/storage.py — private files (ID photos, certificates, CR12s).
#
# Kept OUTSIDE the public media folder (which wazi/urls.py serves to anyone with the link): under
# PRIVATE_MEDIA_ROOT (backend/.env; default <backend>/private_media). Super agent documents are
# streamed by network.views.documentAPIView to the people allowed to see them. ID photos
# (authentication.UserDocuments, moved here by `manage.py move_id_photos_private`) keep working
# with `.url`: it is a SIGNED link that expires after LINK_MINUTES, served by
# network.views.privateFileAPIView — only code that already decided the viewer may see the photo
# asks for one.

import os

from decouple import config
from django.core import signing
from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.utils.deconstruct import deconstructible


@deconstructible
class PrivateStorage(FileSystemStorage):
    def __init__(self, **kwargs):
        root = config("PRIVATE_MEDIA_ROOT", default="") or os.path.join(settings.BASE_DIR, "private_media")
        kwargs.setdefault("location", root)
        kwargs.setdefault("base_url", None)
        super().__init__(**kwargs)

    def url(self, name):  # never a public link: a signed one that expires
        return "/api/v1/network/file?t=" + signing.dumps(name, salt=SALT)


SALT = "wazipos-private-file"
LINK_MINUTES = 30


def name_from_token(token):
    """The file name a signed link points at, or None when it is forged or expired."""
    try:
        return signing.loads(token, salt=SALT, max_age=LINK_MINUTES * 60)
    except signing.BadSignature:
        return None


private_storage = PrivateStorage()
