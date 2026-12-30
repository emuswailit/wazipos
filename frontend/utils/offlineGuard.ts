// utils/offlineGuard.ts
//
// Business continuity offline, with two hard rules:
//
// 1. Who may work offline, and for how long (canWorkOffline):
//      - only the business admin's device (login claim can_work_offline: its administrator,
//        else its owner; one account = one device) or the desktop the admin approved as the
//        shop desktop (claim, or the last billing status if approved since sign-in); other
//        staff devices only while the business is out of tokens (user rule, 2026-12-30);
//      - out of tokens, those devices still save cash sales here; they are sent (free) once
//        tokens are bought (businessOutOfTokens);
//      - only businesses that keep inventory the server can catch up with later
//        (shops, pharmacies, agrovets, boutiques, groceries, restaurants, bars,
//        hotels, hospitals, clinics, wholesalers);
//      - for at most OFFLINE_LIMIT_HOURS since this device last reached the
//        server. After that: connect and sign in again.
//
// 2. Nothing unsent is ever wiped (unsyncedSummary):
//      - sign-out is refused while anything made on this device hasn't reached
//        the server (sales, orders to suppliers, goods received, requests...);
//      - when the device is signed out anyway (the account signed in on another
//        device, or the sign-in expired) the token goes but the data stays, tagged
//        with whose it is; only that person may sign in on the device until it's sent.

import { storageService } from '@/components/retailers/customerOrders/storageService';
import { db, dbInstance } from '@/databases/db';
import { getDiningOutbox } from '@/services/diningOutbox';
import { readAllLocal } from '@/services/inventoryLocalStore';
import { getPendingWholesaleOrders } from '@/services/wholesaleOrderUploader';
import { entityTypeOf } from '@/utils/syncPlan';
import AsyncStorage from '@/utils/scopedAsyncStorage';
import { Platform } from 'react-native';

export const OFFLINE_LIMIT_HOURS = 24;

/** Businesses that keep inventory the server can reconcile later. */
export const OFFLINE_ENTITY_TYPES = new Set([
    'GeneralRetailer', 'PharmaceuticalRetailer', 'AgrovetRetailer', 'Boutique', 'Grocery', 'Dispensary',
    'Restaurant', 'Bar', 'Hotel', 'Hospital', 'Clinic',
    'GeneralWholesaler', 'PharmaceuticalWholesaler', 'AgrovetWholesaler',
]);

import { lastServerContact } from './serverContact';
import { t } from '@/utils/i18n';

export { recordServerContact, lastServerContact } from './serverContact';

/** May this signed-in person save work on this device without a connection right now? */
export async function canWorkOffline(user: any): Promise<{ ok: boolean; reason: string | null }> {
    const type = entityTypeOf(user);
    if (!OFFLINE_ENTITY_TYPES.has(type)) {
        return { ok: false, reason: t("You're offline. This business can only work online — connect to the internet and try again.") };
    }
    // Only the business admin's device and the approved shop desktop work offline
    // (backend billing.services.can_work_offline). Being out of tokens doesn't stop them:
    // the sales wait on the device until tokens are bought.
    const billing = await cachedBilling(user);
    // Out of tokens, every employee's device may too. The last billing status decides: the login
    // claim may have been made during an earlier outage.
    const allowed = typeof billing?.can_work_offline === 'boolean' ? billing.can_work_offline : String(user?.can_work_offline ?? '').toLowerCase() === 'true';
    if (!allowed) {
        return { ok: false, reason: t("You're offline. Only the business admin's device and the shop desktop can sell offline — connect to the internet and try again.") };
    }
    const seen = await lastServerContact();
    if (!seen || Date.now() - seen > OFFLINE_LIMIT_HOURS * 3600_000) {
        return {
            ok: false,
            reason: t("You've been offline for more than a day. Connect to the internet and sign in again to keep selling — everything saved on this device is kept and will sync."),
        };
    }
    return { ok: true, reason: null };
}

/** The last billing status the server gave for the signed-in business (components/billing/TokenBanner). */
async function cachedBilling(user: any): Promise<any> {
    const billing = await safe(async () => JSON.parse((await AsyncStorage.getItem('wazipos_billing_v1')) || 'null'), null as any);
    return billing && String(billing?.entity?.id ?? '') === String(user?.entity_id ?? user?.entity ?? '') ? billing : null;
}

/** The business is out of WaziPOS tokens, as last heard from the server: online selling waits,
 *  but the admin's device and the shop desktop keep cash sales on the device. */
export async function businessOutOfTokens(user: any): Promise<{ out: boolean; reason: string | null }> {
    const billing = await cachedBilling(user);
    if (billing && billing.can_operate === false) {
        return { out: true, reason: billing.blocked_reason || t('Selling is paused for now. Contact your administrator.') };
    }
    return { out: false, reason: null };
}

/** canWorkOffline for the person signed in on this device (reads the stored sign-in). */
export async function canWorkOfflineNow(): Promise<{ ok: boolean; reason: string | null }> {
    let claims: any = null;
    try {
        const { jwtDecode } = require('jwt-decode');
        const raw =
            Platform.OS === 'web'
                ? typeof window !== 'undefined'
                    ? window.localStorage.getItem('wazipos_auth_token')
                    : null
                : await require('expo-secure-store').getItemAsync('wazipos_auth_token');
        claims = raw ? jwtDecode(raw) : null;
    } catch {
        claims = null;
    }
    if (!claims) return { ok: false, reason: t("You're offline and not signed in. Connect to the internet and sign in.") };
    return canWorkOffline(claims);
}

/* ---------------------------------------------------------------- unsent data */

export type UnsyncedItem = { key: string; label: string; count: number };

const isFalse = (v: any) => v === false || v === 'false' || v === 'FALSE' || v === 0 || v === '0';
const safe = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
        return await fn();
    } catch {
        return fallback;
    }
};

async function pendingWholesalerReceipts(): Promise<number> {
    const KEY = 'wazipos_async_wholesaler_receipts_registry';
    const rows: any[] = [];
    rows.push(...(await safe(async () => JSON.parse((await AsyncStorage.getItem(KEY)) || '[]'), [] as any[])));
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
        rows.push(...(await safe(async () => JSON.parse(window.localStorage.getItem(KEY) || '[]'), [] as any[])));
    }
    rows.push(...(await safe(async () => ((dbInstance as any)?.wholesalerReceipts ? await (dbInstance as any).wholesalerReceipts.toArray() : []), [] as any[])));
    const keys = new Set<string>();
    for (const r of rows) {
        const synced = r?.synced === true || r?.synced === 'true';
        if (synced || !(r?.draft_id || r?.remote_id)) continue;
        keys.add(String(r.draft_id || r.remote_id));
    }
    return keys.size;
}

/** Everything made on this device that hasn't reached the server yet. */
export async function unsyncedSummary(): Promise<{ total: number; items: UnsyncedItem[] }> {
    const [sales, wholesale, dining, indents, reqCreates, reqOffers, receipts, wReceipts] = await Promise.all([
        safe(() => storageService.getPendingOrders(), [] as any[]),
        safe(() => getPendingWholesaleOrders(), [] as any[]),
        safe(() => getDiningOutbox(), [] as any[]),
        safe(() => db.countPendingIndentOps(), 0),
        safe(async () => ((await (db as any).getRetailerProductRequestPendingCreates?.()) || []) as any[], [] as any[]),
        safe(async () => ((await (db as any).getRetailerProductRequestPendingOffers?.()) || []) as any[], [] as any[]),
        safe(async () => ((await readAllLocal()) as any[]).filter((r) => isFalse(r?.synced)), [] as any[]),
        safe(() => pendingWholesalerReceipts(), 0),
    ]);
    const items: UnsyncedItem[] = [
        { key: 'sales', label: t('sales to customers'), count: sales.length },
        { key: 'wholesale', label: t('sales to retailers'), count: wholesale.length },
        { key: 'dining', label: t('bar sales and stock changes'), count: dining.length },
        { key: 'indents', label: t('orders to suppliers'), count: Number(indents) || 0 },
        { key: 'requests', label: t('product requests'), count: reqCreates.length + reqOffers.length },
        { key: 'receipts', label: t('stock received'), count: receipts.length },
        { key: 'wreceipts', label: t('goods received (wholesale)'), count: Number(wReceipts) || 0 },
    ].filter((i) => i.count > 0);
    return { total: items.reduce((n, i) => n + i.count, 0), items };
}

export const describeUnsynced = (items: UnsyncedItem[]) => items.map((i) => `${i.count} ${i.label}`).join(', ');
