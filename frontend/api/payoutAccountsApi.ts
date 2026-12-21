// api/payoutAccountsApi.ts
//
// Platform-admin payout accounts (any entity) — /payments/admin.
// Backend: payments/utils/admin_payout_accounts.py.

import { ApiResponse } from 'apisauce';

import client from './client';

export type PayoutAccountType = 'BANK' | 'MOBILE' | 'PAYBILL' | 'SACCO' | 'TILL' | 'WALLET';

export interface PayoutAccount {
    id: string;
    entity: string | null;
    entity_title: string | null;
    /** The bank (an entity of type "Bank") for bank accounts. */
    account_entity: string | null;
    account_entity_title?: string | null;
    /** Bank accounts: the branch (authentication.Branches) holding the account. */
    bank_branch?: string | null;
    bank_branch_title?: string | null;
    bank_branch_code?: string | null;
    account_type: PayoutAccountType;
    /** "true" / "false" string on the server. */
    is_active: string | boolean;
    account_code: string | null;
    account_name: string;
    account_number: string;
    business_number: string | null;
    description: string | null;
    owner: string | null;
    owner_title: string | null;
    is_verified: boolean;
    verified_by: string | null;
    verified_by_title: string | null;
    created: string;
    updated: string;
}

export interface PayoutAccountDetails {
    entity: string;
    account_type: PayoutAccountType;
    account_name: string;
    account_number: string;
    account_code?: string;
    /** Bank accounts: the bank entity; the server sets account_code from its bank_code. */
    account_entity?: string;
    /** Bank accounts: a branch of that bank. */
    bank_branch?: string;
    business_number?: string;
    description?: string;
    is_active: boolean;
    is_verified: boolean;
}

const ADMIN_PAYMENTS_ENDPOINT = '/payments/admin';

const getPayoutAccounts = (filters: { search?: string; entity?: string; account_type?: string; is_active?: string } = {}): Promise<ApiResponse<any>> =>
    client.post(ADMIN_PAYMENTS_ENDPOINT, { action: 'AdminGetPayoutAccounts', ...filters });

const createPayoutAccount = (details: PayoutAccountDetails): Promise<ApiResponse<any>> =>
    client.post(ADMIN_PAYMENTS_ENDPOINT, { action: 'AdminCreatePayoutAccount', payout_account_details: details });

const updatePayoutAccount = (id: string, details: Partial<PayoutAccountDetails>): Promise<ApiResponse<any>> =>
    client.post(ADMIN_PAYMENTS_ENDPOINT, { action: 'AdminUpdatePayoutAccount', payout_account_id: id, payout_account_details: details });

/* ---- A person's own payout accounts (e.g. delivery earnings) — /payments/accounts ---- */

const USER_ACCOUNTS_ENDPOINT = '/payments/accounts';

const getMyPayoutAccounts = (): Promise<ApiResponse<any>> =>
    client.post(USER_ACCOUNTS_ENDPOINT, { action: 'GetMyPayoutAccounts' });

/** Create, or update with id. The server ignores entity / is_verified here. */
const saveMyPayoutAccount = (details: Partial<PayoutAccountDetails>, id?: string): Promise<ApiResponse<any>> =>
    client.post(USER_ACCOUNTS_ENDPOINT, { action: 'SaveMyPayoutAccount', payout_account_id: id, payout_account_details: details });

/* ---- The signed-in business's own payout accounts, for its super admin — /payments/entity-payout-accounts ---- */
/* Backend: payments/utils/admin_payout_accounts.py (entity_*). One account per business is active. */

const ENTITY_ACCOUNTS_ENDPOINT = '/payments/entity-payout-accounts';

const getEntityPayoutAccounts = (): Promise<ApiResponse<any>> =>
    client.post(ENTITY_ACCOUNTS_ENDPOINT, { action: 'GetEntityPayoutAccounts' });

/** Create, or update with id. The server sets the business and never verifies here. */
const saveEntityPayoutAccount = (details: Partial<PayoutAccountDetails>, id?: string): Promise<ApiResponse<any>> =>
    client.post(ENTITY_ACCOUNTS_ENDPOINT, { action: 'SaveEntityPayoutAccount', payout_account_id: id, payout_account_details: details });

/** Activating one switches the business's other accounts off. */
const setEntityPayoutAccountActive = (id: string, active: boolean): Promise<ApiResponse<any>> =>
    client.post(ENTITY_ACCOUNTS_ENDPOINT, { action: 'SetEntityPayoutAccountActive', payout_account_id: id, is_active: active });

// WaziPOS admins (Profile): WaziPOS's own bank accounts and settling money from the
// collection account to the active one (backend payments/utils/wazipos_settlement.py).
const WAZIPOS_SETTLEMENT_ENDPOINT = '/payments/wazipos-settlement';

export interface WaziposSettlement {
    /** No WAZIPOS business yet: it is created with the first bank account. */
    wazipos_missing?: boolean;
    /** The platform business's current title (type Default; it can change). */
    platform_title?: string | null;
    /** Only the platform business's owner (the system super admin) may add / change its bank accounts. */
    can_change_accounts?: boolean;
    /** Collection account balance at JamboPay; null when it couldn't be read. */
    collection_balance: string | null;
    /** The account settlements leave from: WaziPOS's collection account (tokens in), else the till. */
    source_account?: string | null;
    /** Agent network earnings earned but not yet paid out (kept back from settling). */
    network_reserved?: string;
    /** Payouts not yet paid from this account (commissions, bonuses, settlements in flight) plus network_reserved. */
    owed: string;
    /** What can be settled now: balance - owed; null when the balance is unknown. */
    available: string | null;
    min_amount: string;
    active_account: { id: string; account_name: string; account_number: string; bank: string | null } | null;
    payouts: {
        id: string;
        payee_kind: string;
        payee_kind_label: string;
        order_kind?: string;
        order_reference: string;
        amount: string;
        status: string;
        status_label: string;
        note: string;
        account: string | null;
        due_at: string | null;
        paid_at: string | null;
    }[];
    payout_accounts: PayoutAccount[];
}

const getWaziposSettlement = (): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'GetWaziposSettlement' });

/** Bank only: account_entity (the bank), optional bank_branch, account_name, account_number. */
const saveWaziposBankAccount = (
    details: { account_entity: string; bank_branch?: string; account_name: string; account_number: string; is_active?: boolean },
    id?: string,
): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'SaveWaziposBankAccount', payout_account_id: id, payout_account_details: details });

const setWaziposBankAccountActive = (id: string, active: boolean): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'SetWaziposBankAccountActive', payout_account_id: id, is_active: active });

/** Whole shillings, from the collection account to the active bank account. */
const settleToBank = (amount: number, note?: string): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'SettleToBank', amount, note });

/** Check one payout to WaziPOS now: asks JamboPay (being paid), sends it (due) or retries it (failed). */
const checkWaziposPayout = (payoutId: string): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'CheckWaziposPayout', payout_id: payoutId });

/** Send (or resend) the OTP that releases a payout to WaziPOS (to the paying account holder's phone). */
const requestWaziposPayoutOtp = (payoutId: string): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'RequestWaziposPayoutOtp', payout_id: payoutId });

/** Release a payout to WaziPOS with that OTP. */
const releaseWaziposPayout = (payoutId: string, otp: string): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'ReleaseWaziposPayout', payout_id: payoutId, otp });

/** Clear a pending payout to WaziPOS (nothing paid yet), or 'ALL' pending ones. */
const cancelWaziposPayout = (payoutId: string | 'ALL'): Promise<ApiResponse<any>> =>
    client.post(WAZIPOS_SETTLEMENT_ENDPOINT, { action: 'CancelWaziposPayout', payout_id: payoutId });

export default {
    cancelWaziposPayout,
    checkWaziposPayout,
    requestWaziposPayoutOtp,
    releaseWaziposPayout,
    getWaziposSettlement,
    saveWaziposBankAccount,
    setWaziposBankAccountActive,
    settleToBank,
    getPayoutAccounts,
    createPayoutAccount,
    updatePayoutAccount,
    getMyPayoutAccounts,
    saveMyPayoutAccount,
    getEntityPayoutAccounts,
    saveEntityPayoutAccount,
    setEntityPayoutAccountActive,
};
