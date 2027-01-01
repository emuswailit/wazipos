// components/retailers/productRequests/statusPrimitives.tsx
//
// Shared status / urgency primitives for the retailer request views.
//
// Single source of truth for:
//   - The canonical status list (STATUS_OPTIONS) with tints + labels
//   - The filter-strip shape (STATUS_FILTERS) for callers that only
//     need value/label pairs
//   - Tint lookups for status, urgency, and offer status
//   - Retailer-voice label translation for offer statuses
//   - Pill / badge components used by the list views and modals
//   - Status count aggregation for the filter strip
//
// Consumers:
//   - RetailerProductRequestsList.tsx   (shell — counts, options)
//   - RetailerProductRequestsWebView.tsx (table + filter strip)
//   - RetailerProductRequestsMobileView.tsx (cards + filter strip)
//   - OfferReviewModal.tsx              (offer status badges)
//   - ViewRequestDetailsModal.tsx       (request + offer badges)

/* =========================================================
 * Canonical request status list
 *
 * Order matters — the filter strip renders left to right in this
 * order. `ALL` is a synthetic filter; the rest map 1:1 to server
 * statuses.
 * ======================================================= */

import { C } from '@/utils/looks';
import { t } from '@/utils/i18n';
interface RequestStatusOption {
    value: string;
    label: string;
    bg: string;
    fg: string;
    dot: string;
}

export const STATUS_OPTIONS: RequestStatusOption[] = [
    {
        value: 'ALL',
        label: 'All',
        get bg() { return C.a(C.strong, 0.15); },
        get fg() { return C.strong; },
        get dot() { return C.strong; },
    },
    {
        value: 'DRAFT',
        label: 'Draft',
        bg: 'rgba(148,163,184,0.15)',
        get fg() { return C.subtle; },
        get dot() { return C.subtle; },
    },
    {
        value: 'PUBLISHED',
        label: 'Published',
        get bg() { return C.a(C.strong, 0.15); },
        get fg() { return C.strong; },
        get dot() { return C.strong; },
    },
    {
        value: 'ACKNOWLEDGED',
        label: 'With offers',
        get bg() { return C.a(C.strong, 0.15); },
        get fg() { return C.strong; },
        get dot() { return C.strong; },
    },
    {
        value: 'PARTIALLY_FULFILLED',
        label: 'Partial',
        get bg() { return C.a(C.quiet, 0.15); },
        get fg() { return C.quiet; },
        get dot() { return C.quiet; },
    },
    {
        value: 'FULFILLED',
        label: 'Fulfilled',
        get bg() { return C.a(C.strong, 0.15); },
        get fg() { return C.strong; },
        get dot() { return C.strong; },
    },
    {
        value: 'CANCELLED',
        label: 'Cancelled',
        get bg() { return C.a(C.danger, 0.15); },
        get fg() { return C.danger; },
        get dot() { return C.danger; },
    },
    {
        value: 'EXPIRED',
        label: 'Expired',
        bg: 'rgba(148,163,184,0.15)',
        get fg() { return C.subtle; },
        get dot() { return C.subtle; },
    },
];

/* =========================================================
 * Label translation
 *
 * The API's `status_display` on an offer is authored from the
 * wholesaler's perspective — "Awaiting retailer". When the
 * retailer views the same offer, that phrasing reads as if they
 * are the ones waiting. This translates the status code to a
 * neutral, retailer-facing label.
 * ======================================================= */

export function offerStatusLabel(
    status?: string | null,
    fallbackDisplay?: string | null
): string {
    const key = String(status ?? '').trim().toUpperCase();
    switch (key) {
        case 'OFFERED':
            return t('Awaiting decision');
        case 'ACCEPTED':
        case 'CONFIRMED':
            return t('Accepted');
        case 'DECLINED':
        case 'REJECTED':
            return t('Declined');
        case 'CANCELLED':
            return t('Cancelled by wholesaler');
        case 'WITHDRAWN':
            return t('Withdrawn by wholesaler');
        case 'EXPIRED':
            return t('Expired');
        default:
            return (
                (fallbackDisplay ?? '').trim() ||
                key ||
                t('Unknown')
            );
    }
}

/* =========================================================
 * Count aggregation
 * ======================================================= */

/**
 * Compute per-status counts from a request array. Used for
 * the status filter counts.
 *
 * Always includes an `ALL` key whose value is the total. Status
 * codes with zero occurrences are still reported as 0 for the
 * callers that want them.
 */
export function computeStatusCounts(
    requests: { status?: string | null }[]
): Record<string, number> {
    const counts: Record<string, number> = {
        ALL: requests.length,
    };
    for (const r of requests) {
        const key = String(r.status ?? '')
            .trim()
            .toUpperCase();
        if (!key) continue;
        counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
}
