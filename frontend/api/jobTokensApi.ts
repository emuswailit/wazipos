// api/jobTokensApi.ts: WaziPOS admins' side of the tokens people spend on jobs (backend jobtokens/views.py).
// Buying tokens and a person's own history are in api/aiConsoleApi.ts: it is the same balance.

import client from './client';
import type { LedgerRow, TokenExpiry } from './aiConsoleApi';
import type { Answer } from './ridesApi';

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// /** Boda rides, pickups and lorries. */
// export type JobService = 'BODA' | 'HAUL';
/** Boda rides, pickups and lorries, matatu trips. */
export type JobService = 'BODA' | 'HAUL' | 'MATATU';

export interface TokenFigures {
    used: string;
    returned: string;
    free: string;
    sold: string;
    sold_kes: string;
}
export interface TokenPurchase {
    id: string;
    name: string;
    phone: string;
    tokens: string;
    amount: string;
    status: string;
    message: string;
    reference: string;
    created: string;
    credited: boolean;
}
export interface TokenPerson {
    name: string;
    phone: string;
    balance: string;
    expiry?: TokenExpiry;
    page: number;
    count: number;
    results: LedgerRow[];
}

export async function jobTokensAdmin<T>(action: 'Overview' | 'Purchases' | 'Recheck' | 'Person' | 'Adjust', data: Record<string, any> = {}): Promise<Answer<T>> {
    const res: any = await client.post('/job-tokens/', { action, ...data });
    const body = res?.data;
    if (res?.ok && String(body?.response_code) === '0') return { ok: true, data: body.data as T };
    return { ok: false, error: body?.response_message || "We couldn't reach WaziPOS. Check your connection and try again.", code: body?.code || '' };
}
