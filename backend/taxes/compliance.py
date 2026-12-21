# taxes/compliance.py — keeping businesses tax-ready, and the reports they file from.
#
#   daily()          (taxes.tasks.tax_daily, 06:30)
#     reminders      businesses with tax details missing (legal form, registration, KRA PIN,
#                    PIN certificate) are reminded every tax.reminder_days days by email + app
#     turnover       sales invoiced on WaziPOS over the last 12 months:
#                      >= tax.tot_threshold_kes, not VAT-registered   Turnover Tax note (paid by the
#                                                                     business, never charged to buyers)
#                      >= tax.vat_threshold_kes, not VAT-registered   VAT registration is compulsory
#                    each notice once a quarter at most (only WaziPOS sales are seen: say so)
#     deadlines      on tax.deadline_reminder_day of the month: VAT-registered businesses get last
#                    month's VAT summary; others with a TOT notice get their turnover; due on the 20th
#   summary(entity, month)   VAT on sales by code (taxes/invoices.py register) for returns
#   csv(entity, from, to)    every invoice and credit note, for the accountant

import calendar
import csv
import datetime
import io
import logging
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from taxes import rules
from taxes.models import EntityTaxProfile, TaxInvoices, VatStatus

log = logging.getLogger(__name__)
ZERO = Decimal("0.00")


def _setting(key):
    from authentication import system_settings

    return system_settings.get(key)


def _money(v):
    return f"KES {Decimal(str(v or 0)):,.2f}"


def _businesses():
    from authentication.models import Entities

    return (Entities.objects.filter(is_active=True, is_demo=False, closed_on__isnull=True)
            .exclude(entity_type__in=rules.NOT_TAXED_TYPES))


# ---------------------------------------------------------------- reminders

def remind_missing(now=None):
    """Remind businesses whose tax details are incomplete. Returns how many were reminded."""
    from core.notify import notify_entity
    from taxes.profiles import profile_for

    now = now or timezone.now()
    every = int(_setting("tax.reminder_days"))
    due = now - datetime.timedelta(days=every)
    n = 0
    for entity in _businesses().iterator():
        p = profile_for(entity)
        gaps = rules.missing(p)
        if not gaps or (p.reminded_at and p.reminded_at > due):
            continue
        notify_entity(entity, "Complete your tax details", [
            f"{entity.title}: WaziPOS still needs " + ", ".join(gaps) + ".",
            "Open Business → Tax details. It takes a minute, and documents are optional photos or PDFs.",
            "Until your VAT registration is checked, no VAT is charged on your sales and your receipts say you are not VAT-registered.",
        ], email=True, sms=False, push=True)
        p.reminded_at = now
        p.save(update_fields=["reminded_at", "updated"])
        n += 1
    return n


# ---------------------------------------------------------------- turnover

def turnover(entity, days=365, now=None):
    """Sales invoiced on WaziPOS in the last `days` days (invoices less credit notes), VAT included."""
    now = now or timezone.now()
    total = TaxInvoices.objects.filter(seller=entity, issued_at__gte=now - datetime.timedelta(days=days)).aggregate(t=Sum("gross_total"))["t"]
    return Decimal(str(total or 0))


def notice_level(sales, vat_status, tot_from, vat_from):
    """"VAT", "TOT" or "" for this turnover (pure, for tests)."""
    if vat_status == VatStatus.VERIFIED:
        return ""
    if sales >= vat_from:
        return "VAT"
    if sales >= tot_from:
        return "TOT"
    return ""


def watch_turnover(now=None):
    from core.notify import notify_entity

    now = now or timezone.now()
    tot_from, vat_from = Decimal(str(_setting("tax.tot_threshold_kes"))), Decimal(str(_setting("tax.vat_threshold_kes")))
    tot_ceiling, tot_pct = Decimal(str(_setting("tax.tot_ceiling_kes"))), Decimal(str(_setting("tax.tot_pct")))
    sellers = TaxInvoices.objects.filter(issued_at__gte=now - datetime.timedelta(days=365)).values("seller").annotate(
        t=Sum("gross_total")).filter(t__gte=tot_from)
    n = 0
    for row in sellers:
        p = EntityTaxProfile.objects.select_related("entity").filter(entity_id=row["seller"]).first()
        if p is None or p.entity.is_demo:
            continue
        level = notice_level(Decimal(str(row["t"])), p.vat_status, tot_from, vat_from)
        if not level:
            continue
        recent = p.turnover_notice_at and p.turnover_notice_at > now - datetime.timedelta(days=90)
        if p.turnover_notice == level and recent:
            continue
        sales = _money(row["t"])
        if level == "VAT":
            lines = [f"{p.entity.title} sold {sales} through WaziPOS in the last 12 months.",
                     f"Kenyan law requires VAT registration once taxable sales reach {_money(vat_from)} in 12 months; "
                     "register with KRA within 30 days, then declare it in Business → Tax details.",
                     "Until WaziPOS checks your VAT registration, no VAT is charged on your sales."]
            subject = "VAT registration may be required"
        else:
            lines = [f"{p.entity.title} sold {sales} through WaziPOS in the last 12 months.",
                     f"Businesses that are not VAT-registered with turnover between {_money(tot_from)} and {_money(tot_ceiling)} "
                     f"a year pay Turnover Tax ({tot_pct}% of gross sales) to KRA by the 20th of each month. "
                     "It is paid by the business, never added to customers' bills.",
                     "Your accountant or KRA can confirm what applies to you; sales outside WaziPOS count too."]
            subject = "Turnover Tax may apply"
        notify_entity(p.entity, subject, lines, email=True, sms=False, push=True)
        p.turnover_notice, p.turnover_notice_at = level, now
        p.save(update_fields=["turnover_notice", "turnover_notice_at", "updated"])
        n += 1
    return n


# ---------------------------------------------------------------- monthly summary and deadlines

def month_bounds(year, month):
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.datetime(year, month, 1), tz)
    last = calendar.monthrange(year, month)[1]
    end = timezone.make_aware(datetime.datetime(year, month, last, 23, 59, 59, 999999), tz)
    return start, end


def previous_month(today=None):
    today = today or timezone.localdate()
    first = today.replace(day=1)
    prev = first - datetime.timedelta(days=1)
    return prev.year, prev.month


def summary(entity, year, month):
    """VAT on sales for one month: totals per tax code, invoices and credit notes, for the VAT return."""
    from core import tax as T

    start, end = month_bounds(year, month)
    qs = TaxInvoices.objects.filter(seller=entity, issued_at__gte=start, issued_at__lte=end)
    by = {}
    count = {"invoices": 0, "credit_notes": 0}
    for inv in qs.only("by_code", "kind"):
        count["credit_notes" if inv.kind == TaxInvoices.Kind.CREDIT_NOTE else "invoices"] += 1
        for code, r in (inv.by_code or {}).items():
            row = by.setdefault(code, {"net": ZERO, "tax": ZERO, "gross": ZERO})
            for k in ("net", "tax", "gross"):
                row[k] += Decimal(str(r.get(k) or 0))
    rows = [{"code": c, "label": T.CODE_LABELS.get(c, c), "rate": str(T.rate_pct(c)),
             **{k: str(T.q(v)) for k, v in r.items()}} for c, r in sorted(by.items())]
    totals = {k: str(T.q(sum((Decimal(r[k]) for r in rows), ZERO))) for k in ("net", "tax", "gross")}
    return {"year": year, "month": month, "label": f"{calendar.month_name[month]} {year}",
            "rows": rows, "totals": totals, **count,
            "due": f"20 {calendar.month_name[month % 12 + 1]} {year + (1 if month == 12 else 0)}",
            "note": "Sales recorded on WaziPOS only. VAT you paid on purchases (input VAT) is on your suppliers' invoices."}


def purchases(entity, year, month):
    """VAT paid to suppliers on WaziPOS orders this month (input VAT, claimable when VAT-registered)."""
    from core import tax as T

    start, end = month_bounds(year, month)
    qs = TaxInvoices.objects.filter(buyer=entity, issued_at__gte=start, issued_at__lte=end).order_by("issued_at")
    rows = [{"invoice_number": i.invoice_number, "issued_at": i.issued_at.date().isoformat(), "supplier": i.seller_name,
             "supplier_kra_pin": i.seller_kra_pin, "net": str(i.net_total), "tax": str(i.tax_total), "gross": str(i.gross_total)}
            for i in qs[:2000]]
    tax = T.q(sum((Decimal(r["tax"]) for r in rows), ZERO))
    return {"rows": rows, "tax_total": str(tax)}


def remind_deadlines(today=None):
    """Before the 20th: last month's VAT summary to VAT-registered businesses, turnover to TOT ones."""
    from core.notify import notify_entity

    today = today or timezone.localdate()
    if today.day != int(_setting("tax.deadline_reminder_day")):
        return 0
    year, month = previous_month(today)
    n = 0
    qs = EntityTaxProfile.objects.select_related("entity").filter(
        Q(vat_status=VatStatus.VERIFIED) | Q(turnover_notice="TOT")).exclude(deadline_reminded_on=today)
    for p in qs:
        if p.entity.is_demo or not p.entity.is_active:
            continue
        s = summary(p.entity, year, month)
        if p.vat_status == VatStatus.VERIFIED:
            lines = [f"{p.entity.title}: your VAT return for {s['label']} is due by {s['due']}.",
                     f"On WaziPOS you sold {_money(s['totals']['gross'])} with {_money(s['totals']['tax'])} VAT "
                     f"({s['invoices']} invoices, {s['credit_notes']} credit notes).",
                     "Business → Tax details → Reports has the breakdown and the CSV for your accountant."]
            subject = f"VAT return due {s['due']}"
        else:
            pct = Decimal(str(_setting("tax.tot_pct")))
            lines = [f"{p.entity.title}: Turnover Tax for {s['label']} is due by {s['due']}.",
                     f"On WaziPOS you sold {_money(s['totals']['gross'])}; at {pct}% that is about "
                     f"{_money(Decimal(s['totals']['gross']) * pct / 100)} (sales outside WaziPOS count too)."]
            subject = f"Turnover Tax due {s['due']}"
        notify_entity(p.entity, subject, lines, email=True, sms=False, push=True)
        p.deadline_reminded_on = today
        p.save(update_fields=["deadline_reminded_on", "updated"])
        n += 1
    return n


def _sweep_invoices():
    from taxes.invoices import sweep

    return sum(sweep(days=3).values())


def daily():
    from core.tax import active

    if not active():
        return {}  # silent until eTIMS (core/tax.py)
    out = {}
    for name, fn in (("invoices", _sweep_invoices), ("reminders", remind_missing),
                     ("turnover", watch_turnover), ("deadlines", remind_deadlines)):
        try:
            out[name] = fn()
        except Exception as e:  # noqa: BLE001 - one part failing never stops the others
            log.exception("Tax daily %s failed: %s", name, e)
            out[name] = f"failed: {e}"
    return out


# ---------------------------------------------------------------- CSV

def invoices_csv(entity, start, end):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Invoice", "Kind", "Date", "Sale", "Reference", "Buyer", "Buyer KRA PIN", "Prices include VAT",
                "Net", "VAT", "Gross", "A exempt", "B 16%", "C zero-rated", "D non-VAT", "E 8%", "eTIMS"])
    qs = TaxInvoices.objects.filter(seller=entity, issued_at__gte=start, issued_at__lte=end).order_by("issued_at")
    for i in qs.iterator():
        by = i.by_code or {}
        w.writerow([i.invoice_number, i.get_kind_display(), timezone.localtime(i.issued_at).strftime("%Y-%m-%d %H:%M"),
                    i.order_kind, i.order_reference, i.buyer_name, i.buyer_kra_pin, "yes" if i.prices_include_vat else "no",
                    i.net_total, i.tax_total, i.gross_total,
                    *[(by.get(c) or {}).get("gross", "") for c in ("A", "B", "C", "D", "E")], i.get_etims_status_display()])
    return out.getvalue()
