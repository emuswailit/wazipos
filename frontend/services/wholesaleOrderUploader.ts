// services/wholesaleOrderUploader.ts
//
// Retailer orders that wholesaler staff made while offline (CASH only).
//
// Each one is kept on the device (AsyncStorage — localStorage on web) with the exact
// CreateStaffRetailerOrder payload, including the CASH payment method. When the
// connection is back it is sent as-is; the backend is idempotent on draft_id, so a
// retry after a lost response can't create a duplicate, and records the cash
// payment in the same call. A rejected order keeps the server's reason
// (sync_error) and stays queued, so no sale is lost.

import wholesalersApi, { type CreateStaffRetailerOrderPayload } from '@/api/wholesalersApi';
import AsyncStorage from '@/utils/scopedAsyncStorage';
import { sessionStillOwns, stillIn } from '@/utils/spaceGuard';
import { currentScope } from '@/utils/storageScope';

import { notifyPendingOrdersChanged } from './pendingOrdersSignal';
import { t } from '@/utils/i18n';

const KEY = 'wazipos_pending_wholesale_orders';
const NETWORK_PROBLEMS = ['NETWORK_ERROR', 'TIMEOUT_ERROR', 'CONNECTION_ERROR', 'SERVER_ERROR'];

export interface PendingWholesaleOrder {
    draft_id: string;
    payload: CreateStaffRetailerOrderPayload;
    retailer_title: string;
    total: number;
    items: number;
    created: string;
    sync_error?: string | null;
    sync_attempted_at?: string | null;
}

export interface WholesaleUploadSummary {
    uploaded: number;
    failed: number;
    remaining: number;
    offline: boolean;
}

async function readAll(): Promise<PendingWholesaleOrder[]> {
    try {
        const raw = await AsyncStorage.getItem(KEY);
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

async function writeAll(list: PendingWholesaleOrder[]): Promise<void> {
    await AsyncStorage.setItem(KEY, JSON.stringify(list));
    notifyPendingOrdersChanged();
}

export async function getPendingWholesaleOrders(): Promise<PendingWholesaleOrder[]> {
    return readAll();
}

export async function queueWholesaleOrder(order: PendingWholesaleOrder): Promise<void> {
    const list = await readAll();
    // Marked as made offline: the server checks it comes from the business admin and
    // records it free of tokens (backend billing.services.offline_problem).
    const marked: PendingWholesaleOrder = {
        ...order,
        payload: { ...order.payload, retailer_order_details: { ...order.payload.retailer_order_details, offline: true } },
    };
    if (!list.some((o) => o.draft_id === order.draft_id)) list.push(marked);
    await writeAll(list);
}

let running: Promise<WholesaleUploadSummary> | null = null;

/** Upload every queued offline retailer order. Concurrent calls share one run. */
export function uploadPendingWholesaleOrders(): Promise<WholesaleUploadSummary> {
    if (!running) {
        running = doUpload().finally(() => {
            running = null;
        });
    }
    return running;
}

async function doUpload(): Promise<WholesaleUploadSummary> {
    const summary: WholesaleUploadSummary = { uploaded: 0, failed: 0, remaining: 0, offline: false };
    // These orders belong to the business whose storage space is open (utils/spaceGuard).
    const space = currentScope();
    if (!space) return summary;
    const pending = await readAll();
    if (!pending.length) return summary;

    const done = new Set<string>();
    const errors = new Map<string, string>();
    for (const order of pending) {
        if (!(await sessionStillOwns(space))) {
            summary.offline = true;
            break;
        }
        const res: any = await wholesalersApi.wholesaleRetailerOrdersStaffAction(order.payload).catch(() => null);
        if (!res || NETWORK_PROBLEMS.includes(res.problem) || res.status === 401) {
            summary.offline = true;
            break;
        }
        const body = res.data;
        if (res.ok && String(body?.response_code) === '0' && body?.retailer_order?.id) {
            done.add(order.draft_id);
            summary.uploaded += 1;
        } else {
            const errs = body?.errors;
            const msg = Array.isArray(errs)
                ? errs.join(' · ')
                : errs && typeof errs === 'object'
                    ? Object.values(errs).flat().join(' · ')
                    : body?.response_message || t("Upload failed (HTTP {value})", { value: res.status ?? '?' });
            errors.set(order.draft_id, String(msg));
            summary.failed += 1;
        }
    }

    // Switched business mid-run: this queue isn't the open one any more. Leave both alone;
    // the server ignores a draft_id it already has, so the next run here tidies up.
    if (!stillIn(space)) {
        summary.offline = true;
        return summary;
    }
    // Re-read: an order may have been queued while uploading.
    const now = new Date().toISOString();
    const next = (await readAll())
        .filter((o) => !done.has(o.draft_id))
        .map((o) => (errors.has(o.draft_id) ? { ...o, sync_error: errors.get(o.draft_id)!, sync_attempted_at: now } : o));
    await writeAll(next);
    summary.remaining = next.length;
    return summary;
}
