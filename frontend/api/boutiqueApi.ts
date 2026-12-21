// api/boutiqueApi.ts — sizes & colours at every tier: shops, wholesalers, distributors and
// manufacturers (backend products/variants.py, POST /products/variants), plus
// and the dispensing register for pharmacies / agrovets (retailers/dispensing.py).
//
// The product stays generic; each size / colour is a variant (no price, no stock).
// The shop prices and stocks each variant as its own stock line, so the normal till,
// online shop and orders sell it ("CHINOS — 32 / NAVY").

import type { ApiResponse } from 'apisauce';

import client from './client';

export interface VariantStock {
    id: string;
    size: string;
    color: string;
    color_hex: string;
    label: string;
    sku: string;
    bar_code: string;
    is_active: boolean;
    in_stock?: number;
    price?: string | null;
    lines?: number;
}

export interface BoutiqueProduct {
    id: string;
    title: string;
    description: string | null;
    size_scale: string | null;
    category: string | null;
    sizes: string[];
    colors: string[];
    variants: VariantStock[];
    in_stock: number;
    added?: number;
    received_lines?: number;
    updated_lines?: number;
}

export interface SizeScale {
    value: string;
    label: string;
    sizes: string[];
}

export interface DispensingRow {
    id: string;
    created: string;
    order_number: string | null;
    product_title: string;
    supply_class: 'POM' | 'CONTROLLED';
    use_domain: string;
    batch: string | null;
    quantity: string;
    buyer_name: string;
    buyer_phone: string;
    buyer_id_number: string;
    prescriber_name: string;
    prescriber_reg_no: string;
    prescription_ref: string;
    species: string;
    withdrawal_note: string;
    purpose: string;
    dispensed_by: string | null;
}

/** Common colours offered as one-tap swatches. */
export const COLOR_SWATCHES: { name: string; hex: string }[] = [
    { name: 'Black', hex: '#111111' }, { name: 'White', hex: '#ffffff' }, { name: 'Grey', hex: '#8a8f98' },
    { name: 'Navy', hex: '#1f2a44' }, { name: 'Blue', hex: '#2563eb' }, { name: 'Red', hex: '#dc2626' },
    { name: 'Maroon', hex: '#7f1d1d' }, { name: 'Pink', hex: '#ec4899' }, { name: 'Green', hex: '#16a34a' },
    { name: 'Olive', hex: '#6b7b3a' }, { name: 'Khaki', hex: '#c3b091' }, { name: 'Beige', hex: '#e8dcc4' },
    { name: 'Brown', hex: '#7c4a21' }, { name: 'Tan', hex: '#c68e5b' }, { name: 'Yellow', hex: '#facc15' },
    { name: 'Orange', hex: '#f97316' }, { name: 'Purple', hex: '#7c3aed' },
];

const call = (endpoint: string, action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> =>
    client.post(endpoint, { action, ...data }, { timeout: 30000 });
const B = '/products/variants';

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorText = (res: any, fallback: string) => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.join(' ');
    if (res?.problem === 'NETWORK_ERROR') return 'No connection — check your internet and try again.';
    return res?.data?.response_message || res?.data?.detail || res?.problem || fallback;
};
export const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const draftId = () => `bq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const boutiqueApi = {
    scales: () => call(B, 'GetSizeScales'),
    catalogue: (q?: string) => call(B, 'GetVariantProducts', { q }),
    createProduct: (input: { title: string; size_scale: string; description?: string; category?: string; sizes?: string[]; colors?: { name: string; hex?: string }[] }) =>
        call(B, 'CreateVariantProduct', input),
    saveVariants: (product: string, sizes: string[], colors: { name: string; hex?: string }[]) => call(B, 'SaveProductVariants', { product, sizes, colors }),
    updateVariant: (variant: string, data: { sku?: string; bar_code?: string; color_hex?: string; is_active?: boolean }) => call(B, 'UpdateVariant', { variant, ...data }),
    stock: (product: string) => call(B, 'GetVariantStock', { product }),
    receive: (input: {
        product: string; draft_id: string; unit_buying_price: string; unit_selling_price: string; supplier_invoice?: string; batch?: string;
        lines: { variant: string; quantity: number; unit_selling_price?: string }[];
    }) => call(B, 'ReceiveVariantStock', input),
    setPrices: (product: string, price?: string, prices?: Record<string, string>) => call(B, 'SetVariantPrices', { product, price, prices }),
    register: (filters: { from?: string; to?: string; supply_class?: string; q?: string }) => call('/retailers/dispensing', 'GetDispensingRegister', filters),
};

export default boutiqueApi;
