// api/skusApi.ts — a business's SKUs (backend products/skus.py, POST /products/skus).
// A SKU is one thing a business sells (product + size / colour, + pack for manufacturers);
// it holds the one selling price, the business's own code, the reorder level and whether
// buyers see it. Its stock lines are the deliveries (batch, expiry, cost, quantity).

import type { ApiResponse } from 'apisauce';

import client from './client';

export interface SkuRow {
    sku: string;
    code: string;
    title: string;
    product: string;
    product_title: string;
    variant: string | null;
    variant_label: string | null;
    pack: string;
    price: string | null;
    in_stock: number;
    next_expiry: string | null;
    line: string | null;
    is_listed: boolean;
    is_active: boolean;
    supply_class: 'OTC' | 'POM' | 'CONTROLLED';
    /** Sold in parts (a tot of a bottle, a kg of a bag): the one part price. */
    sells_in_parts?: boolean;
    part_label?: string | null;
    part_price?: string | null;
    bar_code: string;
    reorder_level?: number;
    below_reorder?: boolean;
    lines?: number;
    tier?: string;
}

/** One stock movement (backend products/movements.py): quantity in base units (tots, kg, pieces). */
export interface StockMovementRow {
    id: string;
    created: string;
    kind: string;
    kind_label: string;
    quantity: string;
    balance: string;
    description: string;
    reference: string;
    note: string;
    batch: string;
    by: string | null;
}

export interface SkuLineRow {
    id: string;
    batch: string | null;
    expiry_date: string | null;
    quantity: number;
    price: string;
    received: string | null;
}

const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> =>
    client.post('/products/skus', { action, ...data }, { timeout: 30000 });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorText = (res: any, fallback: string) => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.join(' ');
    if (res?.problem === 'NETWORK_ERROR') return 'No connection — check your internet and try again.';
    return res?.data?.response_message || res?.data?.detail || res?.problem || fallback;
};

const skusApi = {
    mine: (q?: string, scope?: '' | 'IN_STOCK' | 'REORDER') => call('GetMySkus', { q, scope: scope || undefined }),
    update: (sku: string, data: { code?: string; selling_price?: string; part_price?: string; reorder_level?: number; is_listed?: boolean; is_active?: boolean }) =>
        call('UpdateSku', { sku, ...data }),
    lines: (sku: string) => call('GetSkuLines', { sku }),
    movements: (filters: { sku?: string; product?: string; line?: string; kind?: string; from?: string; to?: string }) => call('GetStockMovements', filters),
    seller: (seller: string, q?: string) => call('GetSellerSkus', { seller, q }),
};

export default skusApi;
