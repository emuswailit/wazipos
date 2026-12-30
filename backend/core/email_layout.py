# core/email_layout.py
#
# The one WaziPOS email look (2026-12-16 redesign), in the app's brand colours
# (frontend context/AuthContext PALETTE): cobalt #2a6ff3 -> sky #22b8f0 gradient band with the
# WaziPOS wordmark, a white card with a navy (#0b1733) title, calm slate text, a cobalt
# call-to-action button, and a quiet footer.
#
# core.utils.send_email applies it to EVERY email, so callers may pass:
#   - plain text: blank lines split paragraphs, and the text is laid out for them —
#       a paragraph that is only a link            -> a button ("Open in WaziPOS" / "Open link")
#       lines that are all "Label: value"           -> a details table
#       lines that all start with "- " / "• "       -> a bullet list
#       URLs anywhere else                          -> links
#   - inner HTML built with the helpers below (paragraph, button, code_block, details, bullets);
#   - nothing branded twice: HTML already carrying BRAND_MARK is sent as it is.
#
# Built for email clients, not browsers: tables, inline styles, a solid colour behind every
# gradient (Outlook), 600 px wide, light colour scheme only (no ugly dark-mode inversion).

import re

from django.conf import settings
from django.utils.html import escape

# Marks HTML that already has the layout, so send_email never wraps it twice.
BRAND_MARK = "<!--wazipos-email-->"
DEFAULT_FOOTER = "You're getting this email because you use WaziPOS."
SUPPORT_EMAIL = getattr(settings, "WAZIPOS_SUPPORT_EMAIL", "") or "info@wazipos.co.ke"
SITE_URL = "https://wazipos.co.ke"
SUPPORT_PHONE = "+254 700 829 309"  # calls and WhatsApp (same as the welcome page's CONTACT)
SUPPORT_TEL = "+254700829309"

# The same contacts squeezed into one SMS line, added to SMS receipts (money received / paid out).
# Kept short: every 160 characters is another SMS to pay for.
SMS_CONTACT_LINE = "Help: 0700 829 309 (call/WhatsApp). FB & TikTok @wazipos, IG @wazipos2025"


def sms_receipt(text, limit=300):
    """`text` with SMS_CONTACT_LINE after it, the whole within `limit` characters (the text is cut, never the line)."""
    text = str(text or "").strip()
    room = limit - len(SMS_CONTACT_LINE) - 1
    if room < 40:  # no space worth having: the receipt itself matters more
        return text[:limit]
    if len(text) > room:
        text = text[:room - 3].rstrip() + "..."  # plain dots: "…" would make the SMS unicode (dearer)
    return f"{text} {SMS_CONTACT_LINE}"

# Where WaziPOS is on social media (frontend app/welcome CONTACT). Shown as small pills in each
# company's colour: email apps block icon fonts and most images, so text pills are what shows.
# (label, url, background, background-image or "", text colour)
SOCIAL = (
    ("WhatsApp", "https://wa.me/254700829309", "#25D366", "", "#ffffff"),
    ("Facebook", "https://www.facebook.com/profile.php?id=61597339634011", "#1877F2", "", "#ffffff"),
    ("Instagram", "https://www.instagram.com/wazipos2025/", "#DD2A7B", "linear-gradient(45deg,#F58529,#DD2A7B,#8134AF)", "#ffffff"),
    ("TikTok", "https://www.tiktok.com/@wazipos", "#010101", "", "#ffffff"),
)


def _social_pills():
    cells = []
    for label, url, bg, image, fg in SOCIAL:
        img = f"background-image:{image};" if image else ""
        cells.append(
            f'<td style="padding:0 4px 8px"><a href="{escape(url)}" target="_blank" '
            f'style="display:inline-block;background:{bg};{img}color:{fg};text-decoration:none;font-size:12px;'
            f'font-weight:700;line-height:1;padding:8px 13px;border-radius:999px;font-family:{FONT}">{escape(label)}</a></td>'
        )
    return ('<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto">'
            f'<tr>{"".join(cells)}</tr></table>')

# Brand colours (frontend context/AuthContext.tsx PALETTE).
COBALT = "#2a6ff3"
SKY = "#22b8f0"
NAVY = "#0b1733"
TEXT = "#33405f"
MUTED = "#7a86a3"
LINE = "#e3e9f5"
PAGE = "#f2f5fb"
SOFT = "#f5f8ff"
FONT = "'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif"

_URL = re.compile(r"(https?://[^\s<>\"']+)")
_ONLY_URL = re.compile(r"^\s*(?:[\w ]{0,30}:\s*)?(https?://\S+)\s*$")
_KV = re.compile(r"^\s*([A-Za-z][\w /()&.'-]{0,38}?)\s*:\s+(\S.*)$")
_BULLET = re.compile(r"^\s*[-•*]\s+(.*)$")
_PREFIX = re.compile(r"^\s*wazipos\s*[·:\-|]\s*", re.IGNORECASE)
_TAGS = re.compile(r"<[^>]+>")


def title_from_subject(subject):
    """'WaziPOS · Order paid' -> 'Order paid' (the header already says WaziPOS)."""
    return _PREFIX.sub("", str(subject or "")).strip() or "WaziPOS"


def _linkify(escaped_text):
    return _URL.sub(
        lambda m: f"<a href='{m.group(1)}' style='color:{COBALT};text-decoration:underline;word-break:break-all'>{m.group(1)}</a>",
        escaped_text,
    )


# ------------------------------------------------------------------ building blocks

def paragraph(text, muted=False, html=False):
    """One paragraph: plain text (escaped, links clickable, line breaks kept), or `html=True`
    for inner HTML the caller has already escaped (e.g. a <b> around an escaped value)."""
    inner = str(text) if html else _linkify(escape(str(text)))
    inner = inner.replace("\n", "<br>")
    color, size = (MUTED, "13px") if muted else (TEXT, "15px")
    return f"<p style='margin:0 0 14px;color:{color};font-size:{size};line-height:1.65'>{inner}</p>"


def button(label, url):
    """The call-to-action: a cobalt button that works in every mail client (table-based)."""
    u, l = escape(url), escape(label)
    return (
        "<table role='presentation' cellpadding='0' cellspacing='0' border='0' style='margin:22px 0 8px'><tr>"
        f"<td bgcolor='{COBALT}' style='border-radius:12px;background:{COBALT};background-image:linear-gradient(100deg,{COBALT},{SKY})'>"
        f"<a href='{u}' style=\"display:inline-block;padding:14px 26px;font-family:{FONT};font-size:15px;font-weight:700;"
        f"color:#ffffff;text-decoration:none;border-radius:12px\">{l}&nbsp;&rarr;</a></td></tr></table>"
        f"<p style='margin:0 0 16px;color:{MUTED};font-size:12px;line-height:1.5'>Button not working? Open this link: "
        f"<a href='{u}' style='color:{COBALT};word-break:break-all'>{u}</a></p>"
    )


def code_block(code):
    """A one-time code, big and easy to copy."""
    spaced = "&nbsp;".join(escape(str(code)))
    return (
        "<table role='presentation' cellpadding='0' cellspacing='0' border='0' width='100%' style='margin:8px 0 18px'><tr>"
        f"<td align='center' bgcolor='{SOFT}' style='background:{SOFT};border:1px dashed {COBALT};border-radius:14px;padding:18px'>"
        f"<span style='font-family:Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:4px;color:{NAVY}'>{spaced}</span>"
        "</td></tr></table>"
    )


def details(rows):
    """Label / value rows as a neat table. rows: [(label, value), …] (plain text)."""
    cells = []
    for i, (k, v) in enumerate(rows):
        top = "0" if i == 0 else f"1px solid {LINE}"
        cells.append(
            f"<tr><td style='padding:10px 14px;border-top:{top};color:{MUTED};font-size:13px;width:38%;vertical-align:top'>{escape(str(k))}</td>"
            f"<td style='padding:10px 14px;border-top:{top};color:{NAVY};font-size:14px;font-weight:600;vertical-align:top'>{_linkify(escape(str(v)))}</td></tr>"
        )
    return (
        "<table role='presentation' cellpadding='0' cellspacing='0' border='0' width='100%' "
        f"style='margin:4px 0 18px;border:1px solid {LINE};border-radius:12px;border-collapse:separate;background:#ffffff'>{''.join(cells)}</table>"
    )


def bullets(items):
    lis = "".join(f"<li style='margin:0 0 6px'>{_linkify(escape(str(x)))}</li>" for x in items)
    return f"<ul style='margin:0 0 14px;padding-left:20px;color:{TEXT};font-size:15px;line-height:1.6'>{lis}</ul>"


def _block(text):
    """One plain-text paragraph -> the best-fitting block."""
    lines = [l for l in str(text).split("\n") if l.strip()]
    if not lines:
        return ""
    if len(lines) == 1:
        m = _ONLY_URL.match(lines[0])
        if m:
            url = m.group(1)
            return button("Open in WaziPOS" if "wazipos" in url.lower() else "Open link", url)
    if len(lines) >= 2 and all(_KV.match(l) and not _ONLY_URL.match(l) for l in lines):
        return details([_KV.match(l).groups() for l in lines])
    if len(lines) >= 2 and all(_BULLET.match(l) for l in lines):
        return bullets([_BULLET.match(l).group(1) for l in lines])
    return paragraph(text)


def text_to_html(body):
    """Plain email text -> laid-out blocks (split on blank lines)."""
    parts = [p.strip("\n") for p in re.split(r"\n\s*\n", str(body or "")) if p.strip()]
    return "".join(_block(p) for p in parts)


def lines_to_html(lines):
    """Notification lines (core/notify.py): runs of 'Label: value' lines become one details
    table, a lone link becomes a button, anything else a paragraph."""
    out, run = [], []

    def flush():
        if len(run) >= 2:
            out.append(details([_KV.match(l).groups() for l in run]))
        else:
            out.extend(paragraph(l) for l in run)
        run.clear()

    for line in (lines or []):
        if not line:
            continue
        line = str(line)
        if "\n" not in line and _KV.match(line) and not _ONLY_URL.match(line):
            run.append(line)
            continue
        flush()
        out.append(_block(line))
    flush()
    return "".join(out)


# ------------------------------------------------------------------ the page

def _preheader(content_html, preheader=None):
    """The grey preview line mail apps show under the subject."""
    if preheader:
        text = escape(str(preheader)[:120])
    else:
        text = re.sub(r"\s+", " ", _TAGS.sub(" ", content_html or "")).strip()[:120]
    return (
        f"<div style='display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:{PAGE};opacity:0'>"
        f"{text}{'&#847;&zwnj;&nbsp;' * 30}</div>"
    )


def _sacco_html(subject, content_html, footer, preheader, look):
    """The same layout for a white-label SACCO's email (saccos/whitelabel.Brand): its name, main
    colour and contacts, and none of WaziPOS's. Colours were checked (#rrggbb) when saved."""
    lead = re.compile(rf"^\s*{re.escape(look.name)}\s*[·:\-|]\s*", re.IGNORECASE)
    title = escape(lead.sub("", str(subject or "")).strip() or look.name)
    name, color = escape(look.name), look.primary
    # The building blocks are drawn in WaziPOS's colours: recolour them.
    content_html = content_html.replace(COBALT, color).replace(SKY, color)
    help_ = []
    if look.support_email:
        help_.append(f'write to <a href="mailto:{escape(look.support_email)}" style="color:{color};text-decoration:none;font-weight:600">{escape(look.support_email)}</a>')
    if look.support_phone:
        tel = re.sub(r"[^\d+]", "", look.support_phone)
        help_.append(f'call <a href="tel:{tel}" style="color:{color};text-decoration:none;font-weight:600;white-space:nowrap">{escape(look.support_phone)}</a>')
    contact = " or ".join(help_)
    contact = f"Need help? {contact[0].upper()}{contact[1:]}" if contact else f"Need help? Contact {name}."
    site = f'<a href="{escape(look.site_url)}" style="color:{MUTED};text-decoration:none;font-weight:700">{name}</a>' if look.site_url else f"<b>{name}</b>"
    return f"""<!DOCTYPE html>{BRAND_MARK}
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{title}</title></head>
<body style="margin:0;padding:0;background:{PAGE};-webkit-text-size-adjust:100%">
{_preheader(content_html, preheader)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{PAGE}" style="background:{PAGE}">
<tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;font-family:{FONT}">
<tr><td bgcolor="{color}" style="background:{color};border-bottom:4px solid {look.secondary};border-radius:18px 18px 0 0;padding:22px 28px;font-size:20px;font-weight:800;color:#ffffff;font-family:{FONT}">{name}</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:30px 28px 12px;border-left:1px solid {LINE};border-right:1px solid {LINE}">
  <h1 style="margin:0 0 18px;font-size:23px;line-height:1.3;font-weight:800;color:{color};font-family:{FONT}">{title}</h1>
  {content_html}
</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:6px 28px 26px;border:1px solid {LINE};border-top:0;border-radius:0 0 18px 18px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid {LINE};padding-top:16px;font-size:13px;line-height:1.6;color:{MUTED};font-family:{FONT}">{contact}</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:20px 18px 0;font-size:12px;line-height:1.6;color:{MUTED};font-family:{FONT}">{escape(footer or f"You're getting this email because you have an account with {look.title}.")}<br>{site}</td></tr>
</table>
</td></tr></table>
</body></html>"""


def branded_html(subject, content_html, footer=None, preheader=None, brand=None):
    """Wrap inner HTML in the WaziPOS layout (a full HTML document), or in a white-label SACCO's."""
    if brand is not None:
        return _sacco_html(subject, content_html, footer, preheader, brand)
    title = escape(title_from_subject(subject))
    foot = escape(footer or DEFAULT_FOOTER)
    support = escape(SUPPORT_EMAIL)
    return f"""<!DOCTYPE html>{BRAND_MARK}
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{title}</title></head>
<body style="margin:0;padding:0;background:{PAGE};-webkit-text-size-adjust:100%">
{_preheader(content_html, preheader)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{PAGE}" style="background:{PAGE}">
<tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;font-family:{FONT}">

<tr><td bgcolor="{COBALT}" style="background:{COBALT};background-image:linear-gradient(100deg,{COBALT} 0%,{SKY} 100%);border-radius:18px 18px 0 0;padding:22px 28px">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td width="36" height="36" align="center" valign="middle" bgcolor="#ffffff" style="background:#ffffff;border-radius:10px;width:36px;height:36px;font-size:19px;font-weight:800;color:{COBALT};font-family:{FONT}">W</td>
    <td style="padding-left:11px;font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;font-family:{FONT}">Wazi<span style="color:#dff4ff">POS</span></td>
  </tr></table>
</td></tr>

<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:30px 28px 12px;border-left:1px solid {LINE};border-right:1px solid {LINE}">
  <h1 style="margin:0 0 18px;font-size:23px;line-height:1.3;font-weight:800;color:{NAVY};letter-spacing:-0.3px;font-family:{FONT}">{title}</h1>
  {content_html}
</td></tr>

<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:6px 28px 26px;border:1px solid {LINE};border-top:0;border-radius:0 0 18px 18px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid {LINE};padding-top:16px;font-size:13px;line-height:1.6;color:{MUTED};font-family:{FONT}">
    Need help? Write to <a href="mailto:{support}" style="color:{COBALT};text-decoration:none;font-weight:600">{support}</a>
    or call / WhatsApp <a href="tel:{SUPPORT_TEL}" style="color:{COBALT};text-decoration:none;font-weight:600;white-space:nowrap">{SUPPORT_PHONE}</a>
  </td></tr></table>
</td></tr>

<tr><td align="center" style="padding:20px 18px 4px">{_social_pills()}</td></tr>

<tr><td align="center" style="padding:6px 18px 0;font-size:12px;line-height:1.6;color:{MUTED};font-family:{FONT}">
  {foot}<br>
  <a href="{SITE_URL}" style="color:{MUTED};text-decoration:none;font-weight:700">WaziPOS</a> &middot; wazipos.co.ke
</td></tr>

</table>
</td></tr></table>
</body></html>"""


def brand(subject, body=None, html_body=None, footer=None, brand=None):
    """The branded HTML for an email: keeps already-branded HTML, wraps anything else."""
    if html_body and BRAND_MARK in html_body:
        return html_body
    return branded_html(subject, html_body if html_body else text_to_html(body), footer, brand=brand)
