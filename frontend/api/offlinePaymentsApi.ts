// api/offlinePaymentsApi.ts
//
// WaziPOS admins: offline fare payments and the vehicle they map to —
// POST /transport/ticketing (backend transport/utils/offline_payments.py).
// Offline = Lipa na M-Pesa paybill payments (captured from M-Pesa), cash, credit and
// other offline methods. Paybill payments whose account number matched no vehicle
// wallet are listed as unmatched and can be mapped to a vehicle.

import { ApiResponse } from 'apisauce';

import client from './client';

export type OfflineKind = 'PAYBILL' | 'CASH' | 'OTHER';

export interface OfflinePayment {
    id: string;
    reference: string;
    method: string;
    kind: OfflineKind;
    amount: string;
    status: string;
    msisdn: string | null;
    description: string | null;
    created: string;
    matched: boolean;
    vehicle: { id: string; registration: string | null; title: string | null; sacco: string | null; service_scope: string | null } | null;
    trip: string | null;
    collection_account: string | null;
    /** Intercity vehicles without their own wallet: the sacco's collection wallet it went to. */
    sacco_wallet: { account_number: string; sacco: string | null } | null;
    recorded_by: string | null;
}

export interface OfflinePage {
    count: number;
    total: string;
    unmatched_count: number;
    unmatched_total: string;
    page: number;
    pages: number;
    /** JamboPay notices that could not be verified: not counted, never a fare until they are. */
    unverified?: { count: number; results: { ref: string; receipt: string; account: string; amount: string; created: string }[] };
    results: OfflinePayment[];
}

export interface OfflineFilters {
    method?: 'ALL' | OfflineKind;
    match?: 'ALL' | 'MATCHED' | 'UNMATCHED';
    q?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
}

const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post('/transport/ticketing', { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    list: (filters: OfflineFilters = {}) => call('AdminOfflinePayments', filters),
    map: (payment: string, registration: string) => call('AdminMapOfflinePayment', { payment, registration }),
};
