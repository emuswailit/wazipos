// components/events/printCoupon.ts
//
// Prints an event participant's QR coupon at check-in.
//   eTIMS SmartPOS hand-held CS30G (Ciontek): straight to the built-in 58 mm printer through the
//     vendor SDK (modules/ciontek-pos) — no dialog; the QR is drawn by the printer from the code.
//   Any other device: a 58 mm HTML slip through the Android / browser print dialog
//     (services/printHtml.ts -> expo-print), with the QR PNG the backend returns at check-in.
// Check-out is then done on any phone by scanning the printed QR with the camera.

import AsyncStorage from '@/utils/scopedAsyncStorage';

import type { Participant } from '@/api/eventsApi';
import ciontek, { type SlipItem } from '@/modules/ciontek-pos';
import { escapeHtml, printHtmlDocument } from '@/services/printHtml';
import { t } from '@/utils/i18n';

const AUTO_KEY = 'events.desk.autoPrint';

export const autoPrint = {
    get: async () => (await AsyncStorage.getItem(AUTO_KEY).catch(() => null)) === '1',
    set: (on: boolean) => AsyncStorage.setItem(AUTO_KEY, on ? '1' : '0').catch(() => undefined),
};

export function couponHtml(p: Participant, organiser?: string | null): string {
    const when = p.checked_in_at
        ? new Date(p.checked_in_at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';
    const id = p.id_number ? `${p.id_type === 'Passport' ? 'Passport' : 'ID'}: ${p.id_number}` : p.phone_masked ? t("Phone: {phone_masked}", { phone_masked: p.phone_masked }) : '';
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(p.coupon_code)}</title>
<style>
  @page { size: 58mm auto; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: 48mm; margin: 0 auto; padding: 3mm 0 6mm; font-family: Arial, Helvetica, sans-serif; text-align: center; }
  .org { font-size: 9pt; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }
  .event { font-size: 10.5pt; font-weight: 700; margin-top: 1mm; line-height: 1.2; }
  .rule { border-top: 1px dashed #000; margin: 2.5mm 0; }
  .name { font-size: 12pt; font-weight: 700; line-height: 1.2; }
  .meta { font-size: 8.5pt; margin-top: .8mm; }
  .qr { width: 40mm; height: 40mm; margin: 2mm auto 1mm; display: block; image-rendering: pixelated; }
  .code { font-family: "Courier New", monospace; font-size: 14pt; font-weight: 700; letter-spacing: 1px; }
  .note { font-size: 8pt; line-height: 1.3; margin-top: 2mm; }
</style></head>
<body>
  ${organiser ? `<div class="org">${escapeHtml(organiser)}</div>` : ''}
  <div class="event">${escapeHtml(p.event_title)}</div>
  <div class="rule"></div>
  <div class="name">${escapeHtml(p.name)}</div>
  ${id ? `<div class="meta">${escapeHtml(id)}</div>` : ''}
  ${when ? `<div class="meta">Checked in: ${escapeHtml(when)}</div>` : ''}
  ${p.qr ? `<img class="qr" src="${p.qr}" alt="QR" />` : ''}
  <div class="code">${escapeHtml(p.coupon_code)}</div>
  <div class="rule"></div>
  <div class="note">Keep this coupon. Show it at the exit:<br/>the QR is scanned to check you out.</div>
</body></html>`;
}

/** The same coupon as printer commands for the Ciontek built-in printer. */
export function couponSlip(p: Participant, organiser?: string | null): SlipItem[] {
    const when = p.checked_in_at
        ? new Date(p.checked_in_at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';
    const id = p.id_number ? `${p.id_type === 'Passport' ? 'Passport' : 'ID'}: ${p.id_number}` : p.phone_masked ? t("Phone: {phone_masked}", { phone_masked: p.phone_masked }) : '';
    const items: SlipItem[] = [];
    if (organiser) items.push({ kind: 'text', text: organiser.toUpperCase(), size: 'small' });
    items.push({ kind: 'text', text: p.event_title, size: 'large' }, { kind: 'line' }, { kind: 'text', text: p.name, size: 'large' });
    if (id) items.push({ kind: 'text', text: id, size: 'small' });
    if (when) items.push({ kind: 'text', text: t("Checked in: {when}", { when }), size: 'small' });
    if (p.coupon_code) items.push({ kind: 'qr', value: p.coupon_qr || p.coupon_code, size: 300 }, { kind: 'text', text: p.coupon_code, size: 'large' });
    items.push({ kind: 'line' }, { kind: 'text', text: t("Keep this coupon. Show it at the exit: the QR is scanned to check you out."), size: 'small' }, { kind: 'feed', lines: 4 });
    return items;
}

/** True when coupons go straight to a built-in printer (no dialog). */
export const directPrinter = () => ciontek.available();

/** Print the coupon slip (rejects with a readable error if printing failed). */
export function printCoupon(p: Participant, organiser?: string | null) {
    if (ciontek.available()) return ciontek.printSlip(couponSlip(p, organiser));
    return printHtmlDocument(couponHtml(p, organiser), { title: p.coupon_code || t('Event coupon') });
}
