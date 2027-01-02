# core/real_email.py
#
# email_problem(address) -> None, or why the address can't be a real one: badly written,
# a domain kept for examples, or a domain that doesn't exist / takes no email.
# When the domain can't be looked up (slow or broken DNS) the address is let through.

import logging

import dns.exception
import dns.resolver
from email_validator import EmailNotValidError, validate_email

log = logging.getLogger(__name__)

INVALID = "Enter a valid email address"
NO_SUCH = "This email address can't receive mail. Check the part after @ and try again."
EXAMPLES = ("example.com", "example.org", "example.net", "example.edu", "example")


def _takes_mail(domain):
    resolver = dns.resolver.Resolver()
    resolver.lifetime = 4
    for kind in ("MX", "A", "AAAA"):
        try:
            answer = resolver.resolve(domain, kind)
        except dns.resolver.NoAnswer:
            continue
        # A single "." mail server means "no email here" (RFC 7505).
        return kind != "MX" or any(str(r.exchange) != "." for r in answer)
    return False


def email_problem(address):
    try:
        checked = validate_email(str(address or "").strip(), check_deliverability=False)
    except EmailNotValidError:
        return INVALID
    domain = checked.ascii_domain.lower()
    if any(domain == d or domain.endswith("." + d) for d in EXAMPLES):
        return NO_SUCH
    try:
        return None if _takes_mail(domain) else NO_SUCH
    except dns.resolver.NXDOMAIN:
        return NO_SUCH
    except Exception as e:  # can't tell: never turn a real person away
        log.warning("email domain not checked: %s", type(e).__name__)
        return None
