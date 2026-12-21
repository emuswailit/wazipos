// utils/skuGroups.ts — show a business's stock one row per SKU (backend products/skus.py).
//
// Stock is held as stock lines (one per delivery: batch, expiry, quantity). The till shows
// one row per SKU (product + size / colour): its total quantity, its one price, and the line
// the next sale comes from (expiring first, then oldest). Selling sends the SKU and the server
// splits the quantity across its lines; offline, the same split is applied to the local copy.
// Lines not linked to a SKU yet (before `backfill_skus`) stay as they are.

import type { RetailerReceipt } from '@/databases/types';

export interface SkuLine {
    id: string;
    qty: number;
    expiry: string | null;
}

const idOf = (r: any) => String(r?.remote_id ?? r?.remote_key ?? r?.id ?? '');
const qtyOf = (r: any) => Number(r?.current_unit_quantity) || 0;

/** Expiring first (no expiry last), then the order they arrived in. */
function fefo(a: any, b: any) {
    const ea = a?.expiry_date ? String(a.expiry_date) : '9999';
    const eb = b?.expiry_date ? String(b.expiry_date) : '9999';
    return ea < eb ? -1 : ea > eb ? 1 : 0;
}

export function groupBySku(receipts: RetailerReceipt[]): RetailerReceipt[] {
    const out: RetailerReceipt[] = [];
    const groups = new Map<string, RetailerReceipt[]>();
    for (const r of receipts ?? []) {
        const key = (r as any)?.sku ? String((r as any).sku) : '';
        if (!key) {
            out.push(r);
            continue;
        }
        groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    for (const [, lines] of groups) {
        const sorted = [...lines].sort(fefo);
        // Sold in parts (tots, kg): the line with the open bottle / bag represents the item, so
        // parts are poured from it and a second unit isn't opened. Otherwise the next to sell.
        const opened = sorted.find((l: any) => Number(l?.open_content) > 0);
        const rep = opened ?? sorted.find((l) => qtyOf(l) > 0) ?? sorted[0];
        const total = sorted.reduce((n, l) => n + qtyOf(l), 0);
        out.push({
            ...(rep as any),
            current_unit_quantity: total,
            ...((rep as any)?.available !== undefined ? { available: sorted.reduce((n, l: any) => n + (Number(l?.available ?? qtyOf(l)) || 0), 0) } : {}),
            sku_lines: sorted.map((l) => ({ id: idOf(l), qty: qtyOf(l), expiry: (l as any)?.expiry_date ?? null })),
        } as any);
    }
    return out;
}

/** Split a whole-unit sale of a SKU row across its lines (expiring first). */
export function splitAcrossLines(row: any, quantity: number): { retailer_receipt: string; purchased_quantity: number }[] {
    const lines: SkuLine[] = row?.sku_lines ?? [];
    if (!lines.length) return [{ retailer_receipt: idOf(row), purchased_quantity: quantity }];
    const out: { retailer_receipt: string; purchased_quantity: number }[] = [];
    let need = quantity;
    for (const l of lines) {
        if (need <= 0) break;
        const take = Math.min(Math.max(l.qty, 0), need);
        if (take > 0) {
            out.push({ retailer_receipt: l.id, purchased_quantity: take });
            need -= take;
        }
    }
    // More than the lines hold: the rest goes on the first line (the server checks stock).
    if (need > 0) out.push({ retailer_receipt: lines[0].id, purchased_quantity: need });
    return out;
}
