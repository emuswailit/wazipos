# core/email_test.py
#
# Test of the branded email layout (core/email_layout.py), sent from the server:
#   python manage.py send_test_email [--to info@wazipos.co.ke]
# The email shows every building block (paragraphs, details table, bullets, code, button).
# Its button opens /email-test/<signed token>/ on the API: the server checks its database,
# cache and clock and answers with a branded page. Read-only: nothing is changed, the
# click is only logged. Links are signed and expire after 7 days.

import time

from django.conf import settings
from django.core import signing
from django.http import HttpResponse
from django.utils import timezone
from django.views.decorators.http import require_GET

from utils.logging import create_log

SALT = "wazipos-email-test"
MAX_AGE = 7 * 24 * 3600


def api_base():
    from decouple import config

    return str(config("API_URL", default="https://api.wazipos.co.ke") or "https://api.wazipos.co.ke").rstrip("/")


def test_link(to):
    token = signing.TimestampSigner(salt=SALT).sign(signing.b64_encode(str(to).encode()).decode())
    return f"{api_base()}/email-test/{token}/"


def send_test_email(to="info@wazipos.co.ke"):
    from core import email_layout as el
    from core.utils import send_email

    now = timezone.localtime()
    subject = "WaziPOS email test"
    html = "".join([
        el.paragraph("Hello from the WaziPOS server. This email checks that the branded layout looks right in your mail app."),
        el.paragraph("Below is every building block our emails use. The button runs a quick health check on the server."),
        el.details([
            ("Sent", now.strftime("%d %b %Y, %H:%M")),
            ("Server", getattr(settings, "DOMAIN", "api.wazipos.co.ke")),
            ("To", to),
            ("Website", "https://wazipos.co.ke"),
        ]),
        el.bullets([
            "Paragraphs and links: https://wazipos.co.ke",
            "A details table (above)",
            "A one-time code (below)",
            "A call-to-action button",
        ]),
        el.code_block("482913"),
        el.paragraph("The code above is only a sample.", muted=True),
        el.button("Run a server check", test_link(to)),
    ])
    body = (
        "Hello from the WaziPOS server. This email checks the branded layout.\n\n"
        f"Run a server check: {test_link(to)}"
    )
    return send_email(to=to, subject=subject, body=body, html_body=el.branded_html(subject, html))


def _checks():
    rows = []
    t0 = time.monotonic()
    try:
        from django.db import connection

        with connection.cursor() as c:
            c.execute("SELECT 1")
            c.fetchone()
        rows.append(("Database", f"OK ({(time.monotonic() - t0) * 1000:.0f} ms)"))
    except Exception as e:  # noqa: BLE001
        rows.append(("Database", f"Problem: {type(e).__name__}"))
    t1 = time.monotonic()
    try:
        from django.core.cache import cache

        cache.set("wazipos:email-test", "ok", 30)
        ok = cache.get("wazipos:email-test") == "ok"
        rows.append(("Cache", f"OK ({(time.monotonic() - t1) * 1000:.0f} ms)" if ok else "Not answering"))
    except Exception as e:  # noqa: BLE001
        rows.append(("Cache", f"Problem: {type(e).__name__}"))
    rows.append(("Server time", timezone.localtime().strftime("%d %b %Y, %H:%M:%S")))
    return rows


@require_GET
def email_test_view(request, token):
    from core import email_layout as el

    try:
        to = signing.b64_decode(signing.TimestampSigner(salt=SALT).unsign(token, max_age=MAX_AGE).encode()).decode()
    except signing.SignatureExpired:
        return HttpResponse(el.branded_html("Link expired", el.paragraph("This test link has expired. Send a new test email.")), status=410)
    except Exception:  # noqa: BLE001 - bad or tampered token
        return HttpResponse(el.branded_html("Link not valid", el.paragraph("This test link isn't valid.")), status=400)

    rows = _checks()
    create_log("info", f"Email test button clicked for {to}: " + "; ".join(f"{k} {v}" for k, v in rows))
    healthy = all(not str(v).startswith(("Problem", "Not")) for _, v in rows)
    html = "".join([
        el.paragraph("The button reached the WaziPOS server. " + ("Everything answered." if healthy else "Something needs a look.")),
        el.details(rows),
        el.paragraph("Nothing was changed. This check is only logged.", muted=True),
    ])
    return HttpResponse(el.branded_html("Server check", html))
