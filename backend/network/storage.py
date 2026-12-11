# network/storage.py — private files (ID photos, certificates, CR12s).
#
# Kept OUTSIDE the public media folder (which wazi/urls.py serves to anyone with the link): under
# PRIVATE_MEDIA_ROOT (backend/.env; default <backend>/private_media). They are only ever streamed by
# network.views.documentAPIView to the people allowed to see them (WaziPOS admins, the super agent's
# approvers, the person themselves).

import os

from decouple import config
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

    def url(self, name):  # never a public link
        raise ValueError("Private file: stream it through network.views.documentAPIView")


private_storage = PrivateStorage()
