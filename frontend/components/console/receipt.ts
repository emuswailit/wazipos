// components/console/receipt.ts — desktop console only
//
// Till receipts for 58 / 80 mm thermal printers (XPrinter and other ESC/POS printers installed
// with their Windows driver). The receipt is HTML printed silently to the chosen printer
// (desktop main.js wazipos:print, receipt mode: no margins); the cash drawer is opened with
// ESC/POS through the same printer (desktop/rawPrinter.js).

import { CONTACT } from '@/utils/contact';
import { escapeHtml } from '@/services/printHtml';
import { desktopBridge, type DesktopPrinter } from '@/utils/desktop';

import { getConsoleSettings } from './settings';
import { t as tx } from '@/utils/i18n';

export interface ReceiptLine {
    title: string;
    quantity: number;
    unit?: string | null;
    price: number;
    discount: number;
    total: number;
}

export interface ReceiptData {
    business: string;
    businessPhone?: string | null;
    branch?: string | null;
    cashier: string;
    orderNumber?: string | null;
    when: Date;
    lines: ReceiptLine[];
    subtotal: number;
    discount: number;
    delivery: number;
    total: number;
    paymentMethod: string;
    tendered?: number | null;
    change?: number | null;
    customer?: string | null;
    offline?: boolean;
    /** The sale's tax block (POST /taxes/ GetReceiptTax): seller's KRA PIN, VAT per rate, invoice number. Absent while taxes are silent (utils/taxes.ts). */
    tax?: ReceiptTaxBlock | null;
}

export interface ReceiptTaxBlock {
    invoice_number: string | null;
    seller_kra_pin: string;
    vat_registered: boolean;
    prices_include_vat: boolean;
    tax_total: string;
    by_code: { code: string; label: string; rate: string; net: string; tax: string }[];
}

function taxSection(t: ReceiptTaxBlock | null | undefined, row: (l: string, r: string, cls?: string) => string): string {
    if (!t) return '';
    const out: string[] = ['<hr>'];
    if (t.seller_kra_pin) out.push(row('KRA PIN', escapeHtml(t.seller_kra_pin)));
    if (t.invoice_number) out.push(row(tx("Tax invoice"), escapeHtml(t.invoice_number)));
    if (t.vat_registered) {
        for (const c of t.by_code) {
            const rate = Number(c.rate) ? ` ${Number(c.rate)}%` : '';
            out.push(row(`${escapeHtml(c.code)} ${escapeHtml(c.label)}${rate}`, fmt(Number(c.net))));
            if (Number(c.tax)) out.push(row('&nbsp;&nbsp;VAT', fmt(Number(c.tax)), 'muted'));
        }
        out.push(row(t.prices_include_vat ? tx("VAT included") : 'VAT', fmt(Number(t.tax_total))));
    } else {
        out.push('<div class="c muted">Seller not VAT-registered: no VAT charged</div>');
    }
    return out.join('\n');
}

const fmt = (n: number) => Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildReceiptHtml(r: ReceiptData, widthMm: number, footer: string): string {
    // Printable width: 58 mm rolls print ~48 mm, 80 mm rolls ~72 mm.
    const printable = widthMm <= 58 ? 48 : 72;
    const base = widthMm <= 58 ? 11 : 12.5;
    const row = (left: string, right: string, cls = '') =>
        `<div class="row ${cls}"><span>${left}</span><span>${right}</span></div>`;
    const date = r.when.toLocaleString('en-KE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    const lines = r.lines
        .map((l) => {
            const qty = `${l.quantity}${l.unit ? ` ${escapeHtml(l.unit)}` : ''} × ${fmt(l.price)}`;
            return `<div class="item"><div class="name">${escapeHtml(l.title)}</div>${row(qty, fmt(l.total))}${
                l.discount > 0 ? row('&nbsp;&nbsp;Discount', `−${fmt(l.discount)}`, 'muted') : ''
            }</div>`;
        })
        .join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt</title><style>
@page { margin: 0; size: ${widthMm}mm auto; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${printable}mm; margin: 0 auto; padding: 2mm 0 4mm; font: ${base}px/1.35 'Consolas', 'Courier New', monospace; }
.c { text-align: center; }
.biz { font-size: ${base + 5}px; font-weight: 700; letter-spacing: .3px; }
.muted { color: #000; opacity: .8; }
.row { display: flex; justify-content: space-between; gap: 6px; }
.row span:last-child { white-space: nowrap; }
.item { margin: 1.2mm 0; }
.name { font-weight: 700; word-break: break-word; }
hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
.total { font-size: ${base + 4}px; font-weight: 700; }
.big { font-size: ${base + 2}px; font-weight: 700; }
</style></head><body>
<div class="c biz">${escapeHtml(r.business)}</div>
${r.branch ? `<div class="c">${escapeHtml(r.branch)}</div>` : ''}
${r.businessPhone ? `<div class="c">Tel ${escapeHtml(r.businessPhone)}</div>` : ''}
<hr>
${row('Receipt', escapeHtml(r.orderNumber || (r.offline ? tx("Saved offline") : '—')))}
${row('Date', escapeHtml(date))}
${row(tx("Served by"), escapeHtml(r.cashier))}
${r.customer ? row('Customer', escapeHtml(r.customer)) : ''}
<hr>
${lines}
<hr>
${row('Subtotal', fmt(r.subtotal + r.discount))}
${r.discount > 0 ? row('Discount', `−${fmt(r.discount)}`) : ''}
${r.delivery > 0 ? row('Delivery', fmt(r.delivery)) : ''}
${row('TOTAL KES', fmt(r.total), 'total')}
${taxSection(r.tax, row)}
<hr>
${row('Paid by', escapeHtml(r.paymentMethod))}
${r.tendered != null && r.tendered > 0 ? row('Cash given', fmt(r.tendered)) : ''}
${r.change != null && r.change > 0 ? row('Change', fmt(r.change), 'big') : ''}
${r.offline ? '<div class="c muted" style="margin-top:2mm">Saved offline — synced when the till is back online.</div>' : ''}
<hr>
<div class="c">${escapeHtml(footer)}</div>
<div class="c muted" style="margin-top:1.5mm">Powered by WaziPOS · wazipos.co.ke</div>
<div class="c muted" style="font-size:${base - 1.5}px">Call/WhatsApp ${escapeHtml(CONTACT.phoneLocal)}</div>
<div class="c muted" style="font-size:${base - 1.5}px">Facebook &amp; TikTok ${escapeHtml(CONTACT.facebook)}</div>
<div class="c muted" style="font-size:${base - 1.5}px">Instagram ${escapeHtml(CONTACT.instagram)}</div>
</body></html>`;
}

/** About how long the receipt is, in mm (for printers that need the page length). */
function estimateHeightMm(r: ReceiptData): number {
    const tax = r.tax ? 12 + (r.tax.vat_registered ? r.tax.by_code.length * 8 : 0) : 0;
    return Math.ceil(95 + r.lines.length * 9 + r.lines.filter((l) => l.discount > 0).length * 4 + (r.customer ? 5 : 0) + tax);
}

export interface PrintOutcome {
    ok: boolean;
    /** Nothing printed on purpose (no printer attached, receipts off): not an error. */
    skipped?: boolean;
    error?: string;
}

/** Virtual printers (PDF, XPS, fax, OneNote, remote-desktop) are never receipt printers. */
const VIRTUAL = /pdf|xps|onenote|fax|anydesk|teamviewer|remote|redirected|send to/i;
/** What receipt printers are called (XPrinter XP-58 / XP-80, Epson TM, Rongta, Gprinter…). */
const RECEIPT = /xprinter|\bxp-?\d|receipt|thermal|\bpos\b|pos-?\d|tm-?[a-z]?\d|rongta|gprinter|bixolon|citizen|star\s?(tsp|sp)|sewoo|zjiang|58\s?mm|80\s?mm/i;

export function isVirtualPrinter(p: DesktopPrinter) {
    return VIRTUAL.test(`${p.name} ${p.driver || ''} ${p.port || ''}`) || /^(portprompt|nul|shrfax)/i.test(p.port || '');
}

/** A receipt printer by its name, driver, or a USB port. */
export function looksLikeReceiptPrinter(p: DesktopPrinter) {
    if (isVirtualPrinter(p)) return false;
    return RECEIPT.test(`${p.name} ${p.driver || ''}`) || /^usb/i.test(p.port || '');
}

export async function listPrinters(): Promise<DesktopPrinter[]> {
    const bridge = desktopBridge();
    if (!bridge) return [];
    try {
        return await bridge.listPrinters();
    } catch {
        return [];
    }
}

export type ResolvedPrinter =
    | { kind: 'printer'; name: string }
    | { kind: 'ask' }
    | { kind: 'none'; reason?: string };

/**
 * Where a receipt goes now. `manual` = the cashier pressed Print: when no printer is attached
 * the print dialog opens instead of nothing.
 */
export async function resolvePrinter(manual = false): Promise<ResolvedPrinter> {
    const choice = getConsoleSettings().printer || 'auto';
    if (choice === 'ask') return { kind: 'ask' };
    if (choice === 'none') return manual ? { kind: 'ask' } : { kind: 'none' };
    const printers = await listPrinters();
    if (choice === 'auto') {
        const ready = printers.filter((p) => p.online !== false && looksLikeReceiptPrinter(p));
        if (ready.length) return { kind: 'printer', name: (ready.find((p) => /^usb/i.test(p.port || '')) ?? ready[0]).name };
        return manual ? { kind: 'ask' } : { kind: 'none' };
    }
    const chosen = printers.find((p) => p.name === choice);
    if (chosen && chosen.online !== false) return { kind: 'printer', name: chosen.name };
    if (manual) return { kind: 'ask' };
    return { kind: 'none', reason: chosen ? tx("{choice} is not connected", { choice }) : tx("{choice} is not installed on this computer", { choice }) };
}

/**
 * Print a receipt. After a sale (manual = false) it prints only on a receipt printer that is
 * plugged in, and otherwise skips quietly; Print receipt (manual) falls back to the dialog.
 */
export async function printReceipt(r: ReceiptData, manual = false): Promise<PrintOutcome> {
    const bridge = desktopBridge();
    if (!bridge) return { ok: false, error: tx("Receipts print from the WaziPOS desktop app.") };
    const target = await resolvePrinter(manual);
    if (target.kind === 'none') return { ok: true, skipped: true, error: target.reason };
    const s = getConsoleSettings();
    const html = buildReceiptHtml(r, s.paperWidthMm, s.footer);
    const copies = target.kind === 'printer' ? Math.max(1, s.copies) : 1;
    for (let i = 0; i < copies; i++) {
        const res = await bridge.printHtml(html, {
            title: tx('Receipt'),
            silent: target.kind === 'printer',
            deviceName: target.kind === 'printer' ? target.name : undefined,
            receipt: true,
            paperWidthMm: s.paperWidthMm,
            heightMm: s.fitPage ? estimateHeightMm(r) : undefined,
        });
        if (!res.ok) return res.cancelled ? { ok: true, skipped: true } : { ok: false, error: res.error || 'Printing failed.' };
    }
    return { ok: true };
}

/** Open the cash drawer wired to the receipt printer (only when that printer is attached). */
export async function openCashDrawer(manual = false): Promise<PrintOutcome> {
    const bridge = desktopBridge();
    if (!bridge?.rawPrint) return { ok: false, error: tx("Update the WaziPOS desktop app to open the drawer.") };
    const target = await resolvePrinter(false);
    if (target.kind !== 'printer') {
        return manual
            ? { ok: false, error: tx("No receipt printer is connected: the drawer opens through it.") }
            : { ok: true, skipped: true };
    }
    const res = await bridge.rawPrint(target.name, 'drawer');
    return res.ok ? { ok: true } : { ok: false, error: res.error || tx("The drawer did not open.") };
}

/** A short test receipt (Console settings → Test print). */
export function testReceipt(business: string, cashier: string): ReceiptData {
    return {
        business,
        cashier,
        orderNumber: 'TEST',
        when: new Date(),
        lines: [
            { title: tx('Test item one'), quantity: 2, price: 50, discount: 0, total: 100 },
            { title: tx('A longer product name that wraps onto two lines'), quantity: 1, price: 249.5, discount: 20, total: 229.5 },
        ],
        subtotal: 329.5,
        discount: 20,
        delivery: 0,
        total: 329.5,
        paymentMethod: 'Cash',
        tendered: 500,
        change: 170.5,
    };
}
