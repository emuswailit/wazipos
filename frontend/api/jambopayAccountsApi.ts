// api/jambopayAccountsApi.ts
//
// System super admin only: every wallet account WaziPOS holds at JamboPay, with balances
// and what WaziPOS links to each account number. /payments/admin, action
// SuperuserGetJambopayAccounts. Backend: payments/utils/jambopay_accounts.py.

import client from './client';

export interface JambopayLink {
    kind: 'Platform' | 'User wallet' | 'Business wallet' | 'Charity wallet' | 'Vehicle wallet' | string;
    label: string | null;
    status: string | null;
}

export interface JambopayAccount {
    id: string;
    account_number: string;
    name: string | null;
    description: string | null;
    /** JamboPay's type: Individual / Business / Whitelabel. */
    account_type: string | null;
    currency: string;
    current_balance: string;
    book_balance: string;
    is_active: boolean;
    is_default: boolean;
    holder_name: string | null;
    holder_phone: string | null;
    tenant: string | null;
    created: string | null;
    linked_to: JambopayLink[];
}

export interface JambopayReport {
    accounts: JambopayAccount[];
    /** WaziPOS records whose account number JamboPay did not return. */
    missing_at_jambopay: (JambopayLink & { account_number: string })[];
    totals: { count: number; active: number; linked: number; unlinked: number; current_balance: string; book_balance: string };
    /** Some pages failed: the list may be incomplete (see errors). */
    partial: boolean;
    errors: string[];
}

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    if (Array.isArray(e) && e.length) return e.join(' ');
    if (res?.problem === 'NETWORK_ERROR') return 'No connection — check your internet and try again.';
    return res?.data?.response_message || res?.problem || fallback;
};

/** System super admin: a JamboPay wallet profile's PIN, by phone (backend payments/utils/wallet_pin_admin.py). */
export type WalletPinAction = 'CheckWalletPin' | 'ValidateWalletPin' | 'SetWalletPin' | 'UpdateWalletPin';

export interface WalletPinResult {
    phone_number: string;
    /** JamboPay's reply, PIN values removed. */
    jambopay: Record<string, any> | null;
    /** Set when the profile is the system till's: JAMBOPAY_COLLECTION_PIN must be updated too. */
    note?: string;
}

export default {
    getAccounts: () => client.post('/payments/admin', { action: 'SuperuserGetJambopayAccounts' }, { timeout: 120000 }),
    /** The PIN is sent to JamboPay through our server and never stored or returned. */
    walletPin: (action: WalletPinAction, phone_number: string, pin?: string) =>
        client.post('/payments/admin/wallet-pin', { action, phone_number, ...(pin ? { pin } : {}) }, { timeout: 60000 }),
};
