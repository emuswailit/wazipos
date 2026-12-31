// api/billingApi.ts — WaziPOS Tokens (backend billing/, POST /api/v1/billing/).
//
// Pay per use instead of a monthly fee: 1 token = KES 1, each order processed
// uses a few tokens priced on its value (busier months cost less per order, and
// there is a monthly ceiling). The first month from approval is free.

import { ApiResponse } from 'apisauce';

import client from './client';

/** EXEMPT = a kind of business WaziPOS does not bill (Publisher). */
export type BillingMode = 'SETUP' | 'LEGACY' | 'TOKENS' | 'EXEMPT';
export type LedgerKind = 'TOPUP' | 'BONUS' | 'WELCOME' | 'WELCOME_EXPIRED' | 'TOPUP_EXPIRED' | 'USAGE' | 'COVERED' | 'ADJUST' | 'SERVICE';

export interface LedgerEntry {
    id: string;
    kind: LedgerKind;
    meter: string;
    meter_label: string;
    tokens: string;
    list_tokens: string;
    balance_after: string;
    order_value: string;
    reference: string;
    note: string;
    created: string;
}

export interface TokenPack {
    code: string;
    label: string;
    kes: string;
    /** What is charged: kes less the testing discount (= kes when none). */
    pay_kes?: string;
    bonus: string;
    tokens: string;
}

export interface BillingPricing {
    token_kes: string;
    /** Every token lasts this many days (backend .env BILLING_TOKEN_DAYS). */
    token_days?: number;
    /** Free tokens on approval (the business type's monthly ceiling), valid welcome_days. */
    welcome_days: number;
    welcome_tokens: string;
    /** Bought tokens are valid this many days from payment, oldest used first. */
    topup_days?: number;
    monthly_cap: string;
    overdraft: string;
    meters: {
        meter: string; label: string; rate_pct: string; min: string; max: string;
        /** The price in words, for a flat one ('' = rate, min and max). */
        price_text?: string;
        /** Not charged now; starts_on = the day it will be (null: no day set). */
        free_now?: boolean; starts_on?: string | null;
    }[];
    /** Changes with a day still to come (backend billing/charges.py). */
    upcoming?: { key: string; label: string; line: string; starts_on: string }[];
    /** SMS WaziPOS sends this business's customers: free ones a month, then tokens each. */
    auto_sms?: { free: number; tokens: string; free_now: boolean; starts_on: string | null } | null;
    /** The most welcome tokens that can go to SMS, ID checks and AI. */
    welcome_service_limit?: string;
    tiers: { from_orders: number; pays_pct: number; label: string }[];
    packs: TokenPack[];
    custom: { min: string; max: string };
    /** Testing only: % off every pack ('0' = normal prices). */
    test_discount_pct?: string;
}

export interface BillingStatus {
    entity: { id: string; title: string; entity_type: string };
    mode: BillingMode;
    can_operate: boolean;
    blocked_reason: string | null;
    /** Out of tokens, and not the owner or administrator: "Contact your administrator". */
    contact_admin?: boolean;
    /** This person may keep cash sales on this device now. */
    can_work_offline?: boolean;
    approval: 'SETUP' | 'PENDING' | 'APPROVED' | 'REJECTED' | null;
    balance: string;
    low_balance_at: string;
    is_low: boolean;
    has_topped_up: boolean;
    /** Welcome tokens not yet used, and when they expire (null once used up or expired). */
    welcome_left: string;
    welcome_expires_at: string | null;
    welcome_days_left: number | null;
    /** Bought and given tokens still held, soonest expiry first. */
    topups?: { tokens: string; bought: string; expires_at: string; days_left: number }[];
    legacy_until: string | null;
    runway_days: number | null;
    /** About how many days the tokens last at the recent pace (null: no recent use). */
    days_left?: number | null;
    month: {
        orders: number;
        charged: string;
        listed: string;
        value: string;
        projected: string;
        cap: string;
        cap_used_pct: number;
        by_meter: { meter: string; label: string; orders: number; listed: string; charged: string; value: string; free_now?: boolean }[];
    };
    /** Automatic SMS sent this month. */
    auto_sms_month?: number;
    is_admin: boolean;
    pricing: BillingPricing;
    applies: string[];
    recent: LedgerEntry[];
}

export interface TopUp {
    payment_id: string;
    reference_number?: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | string;
    description?: string;
    kes: string;
    tokens: string;
    bonus?: string;
    balance?: string;
}

export interface WalletRow {
    entity: string;
    title: string;
    entity_type: string;
    town: string | null;
    balance: string;
    mode: BillingMode;
    welcome_expires_at: string | null;
    has_topped_up: boolean;
    month_orders: number;
    month_charged: string;
    month_listed: string;
}

/** WaziPOS admins: one business's token purchase (backend billing.services.admin_token_payments). */
export interface TokenPaymentRow {
    id: string;
    reference_number: string | null;
    provider_reference_number: string | null;
    psp_reference_number: string | null;
    entity: string | null;
    entity_title: string | null;
    entity_type: string | null;
    payer: string | null;
    payer_phone: string | null;
    payer_email: string | null;
    amount: string;
    tokens: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | string;
    description: string | null;
    created: string | null;
    updated: string | null;
    /** Tokens put in the wallet for it (top-up + bonus); null when none were. */
    tokens_credited: string | null;
    /** The money paid on from the collection account to WaziPOS's bank. */
    payout_status: string | null;
    payout_status_label: string | null;
    payout_note: string | null;
}

export interface TokenPaymentsPage {
    payments: TokenPaymentRow[];
    totals: {
        count: number;
        paid_count: number;
        paid_kes: string;
        paid_tokens: string;
        pending_count: number;
        pending_kes: string;
        failed_count: number;
    };
    page: number;
    page_size: number;
    has_more: boolean;
}

const PATH = '/billing/';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

export default {
    status: () => call('GetBilling'),
    ledger: (params: { kind?: 'IN' | 'OUT'; page?: number } = {}) => call('GetLedger', params),
    pricing: () => call('GetPricing'),
    buy: (params: { pack?: string; amount?: number; phone: string }) => call('BuyTokens', params),
    refreshTopUp: (payment_id: string) => call('RefreshTopUp', { payment_id }),
    /** Business admins: remind me when the tokens fall to this many (0 = only by pace). */
    setReminder: (tokens: number) => call('SetTokenReminder', { tokens }),
    adminWallets: (q?: string) => call('AdminWallets', q ? { q } : {}),
    adminAdjust: (entity: string, tokens: number, note: string) => call('AdminAdjustTokens', { entity, tokens, note }),
    /** WaziPOS admins: trial tokens a business has had / can still get (max 100 in total). */
    adminTrialTokens: (entity: string) => call('AdminTrialTokens', { entity }),
    /** WaziPOS admins: every business's token purchases. */
    adminTokenPayments: (params: { status?: string; q?: string; days?: number; page?: number; page_size?: number } = {}) => call('AdminTokenPayments', params),
    /** WaziPOS admins: ask JamboPay about a pending token payment now (credits it if paid). */
    adminRecheckTokenPayment: (payment_id: string) => call('AdminRecheckTokenPayment', { payment_id }),
    adminSendTrialTokens: (entity: string, tokens: number, note?: string) => call('AdminSendTrialTokens', { entity, tokens, note }),
};
