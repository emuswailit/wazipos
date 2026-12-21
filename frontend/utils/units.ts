// utils/units.ts — a product's unit ladder on the device (backend products/ladder.py).
// Rows carry `units`: [{code, name, plural, base_qty, is_stock_unit, can_sell, can_buy, price}].
// A sale in any unit becomes the stock engine's terms:
//   the stock unit and bigger (bottle, carton)  -> whole units x ratio (a carton = 12 bottles)
//   smaller (tot, kg, strip)                     -> parts x base units (a strip = 10 tablets)

import type { SaleUnit } from '@/utils/parts';

export interface Rung {
    code: string;
    name: string;
    plural?: string;
    base_qty: number;
    is_stock_unit: boolean;
    can_sell: boolean;
    can_buy: boolean;
    price?: string | null;
}

export const rungsOf = (row: any): Rung[] => (Array.isArray(row?.units) ? row.units : []);
export const stockRung = (row: any): Rung | null => rungsOf(row).find((r) => r.is_stock_unit) ?? rungsOf(row)[0] ?? null;
export const sellRungs = (row: any): Rung[] => rungsOf(row).filter((r) => r.can_sell);

/** How a quantity of `code` is taken from stock: mode and multiplier. */
export function rungTerms(row: any, code: string): { mode: SaleUnit; ratio: number; rung: Rung | null } {
    const rungs = rungsOf(row);
    const r = rungs.find((x) => x.code === code) ?? null;
    const s = stockRung(row);
    if (!r || !s) return { mode: 'FULL', ratio: 1, rung: r };
    if (r.base_qty >= s.base_qty) return { mode: 'FULL', ratio: Math.max(1, Math.round(r.base_qty / s.base_qty)), rung: r };
    return { mode: 'PART', ratio: r.base_qty, rung: r };
}
