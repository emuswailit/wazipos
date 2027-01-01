// components/common/inventory/inventoryHelpers.ts
//
// Shared by the retailer inventory and the wholesaler inventory screens:
// stock health (expired / low / expiring), filters, formatting and the
// list-row config pieces (badges, stock cell).

import { C } from '@/utils/looks';
import { resolveImageUrl } from '@/lib/images';
import type { AdminBadge } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { t as tx } from '@/utils/i18n';

export const INVENTORY_FILTERS = ['ALL', 'ACTIVE', 'LOW', 'OUT', 'EXPIRING', 'EXPIRED', 'UNSYNCED'] as const;
export type InventoryFilter = (typeof INVENTORY_FILTERS)[number];

export const INVENTORY_FILTER_LABELS: Record<InventoryFilter, string> = {
    ALL: 'All',
    ACTIVE: 'In date',
    LOW: 'Low stock',
    OUT: 'Out of stock',
    EXPIRING: 'Expiring soon',
    EXPIRED: 'Expired',
    UNSYNCED: 'Not synced',
};

export const INVENTORY_FILTER_ICONS: Record<InventoryFilter, keyof typeof Ionicons.glyphMap> = {
    ALL: 'apps-outline',
    ACTIVE: 'checkmark-circle-outline',
    LOW: 'trending-down-outline',
    OUT: 'remove-circle-outline',
    EXPIRING: 'hourglass-outline',
    EXPIRED: 'close-circle-outline',
    UNSYNCED: 'cloud-upload-outline',
};

/** Stock at or below this (but above zero) counts as low. */
const LOW_STOCK_THRESHOLD = 5;
/** Batches expiring within this many days count as "expiring soon". */
const EXPIRING_SOON_DAYS = 90;

export function isUnsynced(item: any): boolean {
    const s = item?.synced;
    return s === false || s === 'false' || s === 'FALSE' || s === 0 || s === '0';
}

export function isExpired(item: any): boolean {
    return (typeof item?.days_to_expiry === 'number' && item.days_to_expiry <= 0) || item?.expiry_status === 'EXPIRED';
}

/**
 * Stock in whole units. Products sold in parts (utils/parts.ts) also count what's
 * left in the opened unit, as a fraction — so half a bottle isn't "out of stock"
 * and is still valued.
 */
export function stockQty(item: any): number {
    const n = Number(item?.current_unit_quantity ?? 0);
    const whole = Number.isFinite(n) ? n : 0;
    const p = item?.parts;
    if (!p?.sold_in_parts) return whole;
    const per = Number(p.parts_per_unit) || 0;
    const open = Number(p.open_parts) || 0;
    return per > 0 && open > 0 ? whole + open / per : whole;
}

/** "11 bottles + 14 tots" for products sold in parts, else null. */
export function partsStockLabel(item: any): string | null {
    return item?.parts?.sold_in_parts && item.parts.label ? String(item.parts.label) : null;
}

/** "+ 14 tots" — what's left in the opened unit, else null. */
export function openPartsLabel(item: any): string | null {
    const p = item?.parts;
    const open = Number(p?.open_parts) || 0;
    if (!p?.sold_in_parts || open <= 0) return null;
    const label = String(p.part_label || 'part');
    const many = open !== 1 && !label.endsWith('s') && !['ml', 'g', 'kg', 'l', 'cl'].includes(label);
    return `+ ${open} ${label}${many ? 's' : ''}`;
}

export function isOutOfStock(item: any): boolean {
    return stockQty(item) <= 0;
}

export function isLowStock(item: any): boolean {
    const q = stockQty(item);
    return q > 0 && q <= LOW_STOCK_THRESHOLD;
}

export function isExpiringSoon(item: any): boolean {
    if (isExpired(item)) return false;
    const status = String(item?.expiry_status || '').toUpperCase();
    if (status === 'EXPIRING' || status === 'EXPIRING_SOON') return true;
    return typeof item?.days_to_expiry === 'number' && item.days_to_expiry <= EXPIRING_SOON_DAYS;
}

export function matchesInventoryFilter(item: any, filter: InventoryFilter): boolean {
    switch (filter) {
        case 'ACTIVE':
            return !isExpired(item);
        case 'LOW':
            return isLowStock(item);
        case 'OUT':
            return isOutOfStock(item);
        case 'EXPIRING':
            return isExpiringSoon(item);
        case 'EXPIRED':
            return isExpired(item);
        case 'UNSYNCED':
            return isUnsynced(item);
        default:
            return true;
    }
}

export function matchesInventoryQuery(item: any, q: string): boolean {
    if (!q) return true;
    return [item?.title, item?.product_title, item?.long_title, item?.bar_code, item?.batch, item?.received_from_title]
        .some((v) => String(v ?? '').toLowerCase().includes(q));
}

export function filterCounts(items: any[]): Record<InventoryFilter, number> {
    const out = Object.fromEntries(INVENTORY_FILTERS.map((f) => [f, 0])) as Record<InventoryFilter, number>;
    for (const it of items) for (const f of INVENTORY_FILTERS) if (matchesInventoryFilter(it, f)) out[f] += 1;
    return out;
}

/* ---------------------------------------------------------------- formatting */

export function expiryLabel(item: any): string {
    if (isExpired(item)) return 'EXPIRED';
    if (isExpiringSoon(item)) return 'EXPIRING';
    if (!item?.expiry_status || item.expiry_status === 'UNKNOWN') return 'ACTIVE';
    return item.expiry_status;
}

/** "in 45 days" / "12 days ago" / "today", from days_to_expiry. */
export function expiryRelative(item: any): string | null {
    const d = item?.days_to_expiry;
    if (typeof d !== 'number') return null;
    if (d === 0) return 'today';
    if (d < 0) return tx("{value} day{value2} ago", { value: Math.abs(d), value2: d === -1 ? '' : 's' });
    return `in ${d} day${d === 1 ? '' : 's'}`;
}

export function formatKES(raw: any): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '0.00';
    return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDate(raw: string | null | undefined): string {
    if (!raw) return '—';
    const d = new Date(String(raw).replace(' ', 'T'));
    if (isNaN(d.getTime())) return String(raw);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' });
}

export function productTitle(item: any): string {
    const t = item?.title || item?.product_title || item?.long_title || item?.product_name;
    return String(t ?? '').trim() || tx('Unnamed product');
}

/** The preparation (strength / form / pack), or null when absent or already part of the product title. */
export function preparationTitle(item: any): string | null {
    const prep = String(item?.preparation_title ?? '').trim();
    if (!prep) return null;
    if (productTitle(item).toLowerCase().includes(prep.toLowerCase())) return null;
    return prep;
}

export function unitPrice(item: any): number {
    const p = parseFloat(item?.final_unit_selling_price ?? item?.unit_selling_price ?? '0');
    return Number.isFinite(p) ? p : 0;
}

export function stockValue(item: any): number {
    return Math.max(0, stockQty(item)) * unitPrice(item);
}

export function itemImageUrl(item: any): string | null {
    return resolveImageUrl(item?.thumbnail_url || item?.image_url || item?.images?.[0]) as any;
}

/** Red for expired / out of stock, amber for low, orange for expiring, green otherwise. */
export function healthColor(item: any): string {
    if (isExpired(item) || isOutOfStock(item)) return C.danger;
    if (isLowStock(item)) return C.quiet;
    if (isExpiringSoon(item)) return C.quiet;
    return C.strong;
}

/* ---------------------------------------------------------------- badges */

export function expiryBadge(item: any): AdminBadge {
    if (isExpired(item)) return { label: tx('Expired'), tone: 'danger', icon: 'close-circle' };
    if (isExpiringSoon(item)) {
        const rel = expiryRelative(item);
        return { label: rel ? tx('Expires {rel}', { rel }) : tx('Expiring'), tone: 'warning', icon: 'hourglass-outline' };
    }
    if (!item?.expiry_date) return { label: tx('No expiry'), tone: 'neutral' };
    return { label: tx('In date'), tone: 'success', icon: 'checkmark-circle' };
}

export function stockBadge(item: any): AdminBadge | null {
    if (isOutOfStock(item)) return { label: tx('Out of stock'), tone: 'danger' };
    if (isLowStock(item)) return { label: tx('Low stock'), tone: 'warning', icon: 'trending-down' };
    return null;
}

export function syncBadge(item: any): AdminBadge | null {
    if (!isUnsynced(item)) return null;
    return item?.sync_error
        ? { label: tx('Sync failed'), tone: 'danger', icon: 'alert-circle' }
        : { label: tx('Not synced'), tone: 'info', icon: 'cloud-upload-outline' };
}

export function inventoryBadges(item: any): AdminBadge[] {
    return [expiryBadge(item), stockBadge(item), syncBadge(item)].filter(Boolean) as AdminBadge[];
}
