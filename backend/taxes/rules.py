# taxes/rules.py — what each kind of business is, and what KRA expects of it (no database here).
#
# Kenya, as WaziPOS applies it (confirm rates with a tax adviser; the numbers are system settings):
#   KRA PIN       A + 9 digits + letter for individuals, P + 9 digits + letter for everyone else.
#                 A sole proprietor's business name has no PIN of its own: it trades on the OWNER's
#                 personal PIN. Informal traders too.
#   VAT           only VAT-registered businesses charge it. Registration is compulsory once taxable
#                 sales reach tax.vat_threshold_kes in 12 months (KES 5 million).
#   Turnover tax  businesses NOT VAT-registered with turnover between tax.tot_threshold_kes and
#                 tax.tot_ceiling_kes pay tax.tot_pct of gross sales themselves. Never charged to buyers.
#   Returns       VAT, TOT and withholding tax are filed and paid by the 20th of the next month.
#   Withholding   income-tax withholding does NOT apply to goods sold between private businesses, so
#                 WaziPOS never deducts it from order payouts. It applies to commissions and fees
#                 WaziPOS pays people (agent network: network/earnings.py). Withholding VAT applies
#                 only when the BUYER is a KRA-appointed withholding VAT agent (not supported yet).

import re

from taxes.models import LegalForm

PIN_RE = re.compile(r"^[AP]\d{9}[A-Z]$")

# Individuals trade on their own (A...) PIN; every other legal form has its own (P...) PIN.
INDIVIDUAL_FORMS = {LegalForm.INFORMAL, LegalForm.SOLE_PROPRIETOR}
REGISTERED_FORMS = {f for f in LegalForm.values if f != LegalForm.INFORMAL}

REGISTRATION_HINTS = {
    LegalForm.SOLE_PROPRIETOR: "Business name number, e.g. BN-ABC1234",
    LegalForm.PARTNERSHIP: "Business name number, e.g. BN-ABC1234",
    LegalForm.LIMITED_COMPANY: "Company number, e.g. PVT-ABC1234 or CPR/2015/123456",
    LegalForm.LLP: "LLP number, e.g. LLP-ABC123",
    LegalForm.COOPERATIVE: "Co-operative registration number",
    LegalForm.NGO: "NGO / charity registration number",
    LegalForm.SOCIETY: "Society registration number",
    LegalForm.PUBLIC_BODY: "Gazette or establishment reference",
}

PIN_HINTS = {
    LegalForm.INFORMAL: "The owner's personal KRA PIN (starts with A)",
    LegalForm.SOLE_PROPRIETOR: "The owner's personal KRA PIN (starts with A): a business name has no PIN of its own",
}

# Entity types that never sell (WaziPOS itself, banks ...): no reminders.
NOT_TAXED_TYPES = {"Default"}


def clean_pin(value):
    return re.sub(r"\s+", "", str(value or "")).upper()


def pin_errors(pin, legal_form=""):
    """Problems with a KRA PIN for this legal form ([] when fine or empty)."""
    if not pin:
        return []
    if not PIN_RE.match(pin):
        return ["A KRA PIN is a letter (A or P), 9 digits and a letter, e.g. A012345678Z"]
    if legal_form in INDIVIDUAL_FORMS and pin[0] != "A":
        return ["Sole proprietors and informal traders use the owner's personal KRA PIN, which starts with A"]
    if legal_form and legal_form not in INDIVIDUAL_FORMS and pin[0] != "P":
        return ["Companies, partnerships and organisations have their own KRA PIN, which starts with P"]
    return []


def registration_errors(legal_form, number):
    if legal_form == LegalForm.INFORMAL and number:
        return ["Informal businesses have no registration number: pick the right business type, or leave it empty"]
    if number and not re.match(r"^[A-Za-z0-9/\-. ]{3,40}$", number):
        return ["Type the registration number as on the certificate (letters, digits, / and - only)"]
    return []


def missing(profile_like):
    """What is still missing from a tax profile, in words (for reminders). Works on any object with the fields."""
    out = []
    form = getattr(profile_like, "legal_form", "") or ""
    if not form:
        out.append("what kind of business it is (informal, sole proprietor, company ...)")
    if form in REGISTERED_FORMS and not getattr(profile_like, "registration_number", ""):
        out.append("the registration number")
    if not getattr(profile_like, "kra_pin", ""):
        out.append("the KRA PIN")
    elif not getattr(profile_like, "kra_pin_certificate", None):
        out.append("the KRA PIN certificate (needed before VAT can be charged)")
    return out
