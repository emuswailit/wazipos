// api/walletApi.ts
//
// A person's own WaziPOS (JamboPay) wallet — POST /payments/accounts.
// Backend: payments/utils/user_wallets.py. Open to every signed-in user, with or
// without a business; separate from entity payout accounts. The user can pick
// it as their own payout account (payout accounts, type WALLET).
//
//   GetMyWallet / OpenMyWallet / TopUpMyWallet / RequestWalletPayout /
//   AuthorizeWalletPayout / CancelWalletPayout / RefreshWalletTransaction
//
// Right after sign-up the app isn't signed in yet: pass the new account's token.

import { ApiResponse } from 'apisauce';

import client from './client';
import type { MyPhones } from './verifyApi';
import clientOpen from './clientOpen';

/** REOPEN: JamboPay won't pay out of it (opened under an older setup): ReopenMyWallet. */
export type WalletStatus = 'ACTIVE' | 'FAILED' | 'SUSPENDED' | 'REOPEN';
/** AWAITING_PIN = waiting for the OTP JamboPay SMSed the owner (value kept for older apps). */
export type WalletTxStatus = 'AWAITING_PIN' | 'PENDING' | 'SUCCESS' | 'FAILED';

export interface WalletTransaction {
    id: string;
    kind: 'TOPUP' | 'PAYOUT' | 'PURCHASE' | 'RECEIVED';
    amount: string;
    status: WalletTxStatus;
    reference_number: string;
    phone: string | null;
    destination_type: 'MOBILE' | 'TILL' | 'PAYBILL' | 'BANK' | 'WALLET' | null;
    destination_number: string | null;
    destination_ref: string | null;
    destination_name: string | null;
    note: string | null;
    created: string;
    updated: string;
}

/** An optional reminder to pay out of a wallet (backend payments/utils/payout_reminders.py). */
export interface ReminderAccount {
    id: string;
    account_type: string;
    account_name: string;
    /** Masked: only the last four digits. */
    account_number: string;
}

export interface PayoutReminder {
    id: string;
    /** NONE: only when the balance reaches min_balance. */
    frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'NONE';
    /** Monday = 0. */
    weekday: number;
    month_day: number;
    min_balance: string | null;
    payout_account: ReminderAccount | null;
    email: boolean;
    push: boolean;
    sms: boolean;
    is_active: boolean;
    /** Plain words, e.g. "Every Friday, if at least KES 5,000 is available". */
    summary: string;
    last_sent_at: string | null;
}

export interface PayoutReminderDetails {
    frequency: PayoutReminder['frequency'];
    weekday?: number;
    month_day?: number;
    min_balance?: string;
    payout_account?: string;
    email?: boolean;
    push?: boolean;
    sms?: boolean;
    is_active?: boolean;
}

export interface MyWallet {
    /** WaziPOS collects every payment and pays people out to their payout accounts (no wallet needed). */
    collect_all?: boolean;
    payout_accounts?: number;
    /** phone: the number the wallet is opened on. */
    wallet: { id: string; account_number: string | null; status: WalletStatus; note: string | null; currency: string; created: string; phone?: string | null } | null;
    /** Numbers the wallet can be opened on: the account phone + additional phones. */
    phones?: MyPhones | null;
    /** User fields still needed before a wallet can be opened. */
    missing: string[];
    phone_verified: boolean;
    /** Google / Facebook sign-ups: verify phone + national ID (IPRS) first (components/identity/IdentityVerify). */
    identity_required?: boolean;
    /** Available balance as a string, or null when JamboPay could not be asked. */
    balance: string | null;
    transactions: WalletTransaction[];
    /** The wallet is their active payout account. */
    uses_as_payout_account: boolean;
    /** Has a wallet whose PIN they can manage on their profile (WaziPOS wallet or an older wallet account). */
    pin_wallet?: boolean;
    /** status REOPEN: why, the old account and what it still holds. */
    reopen?: { message: string; old_account: string | null; old_balance: string | null };
}

export interface OpenWalletInput {
    identifier_type?: 'NationalId' | 'Passport' | '';
    identifier_number?: string;
    date_of_birth?: string;
    gender?: string;
    /** "primary" (account phone) or the id of a confirmed additional phone. */
    wallet_phone?: string;
}

export type PayoutDestination =
    | { payout_account: string }
    | { account_type: 'MOBILE'; network?: 'MPESA' | 'AIRTELMONEY'; account_number?: string; account_name?: string }
    /** account_entity: the bank (an entity of type Bank; the server reads its bank code). account_name: the holder. */
    | { account_type: 'BANK'; account_entity: string; account_number: string; account_name: string }
    | { account_type: 'TILL'; account_number: string; account_name?: string }
    | { account_type: 'PAYBILL'; business_number: string; account_number: string; account_name?: string }
    | { account_type: 'WALLET'; account_number: string; account_name?: string };

const PATH = '/payments/accounts';
const call = (action: string, data: Record<string, any> = {}, token?: string): Promise<ApiResponse<any>> =>
    token ? clientOpen.post(PATH, { action, ...data }, { headers: { Authorization: `Bearer ${token}` } }) : client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
/** Codes the server puts among the errors for the app to act on (not shown as text). */
const ERROR_CODES = new Set(['PIN_NOT_SET', 'WALLET_REOPEN']);

export const errorOf = (res: any, fallback: string) => {
    const e = (Array.isArray(res?.data?.errors) ? res.data.errors : []).filter((x: any) => !ERROR_CODES.has(String(x)) && !String(x).startsWith(RAW_MARK));
    return (e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

const RAW_MARK = 'JAMBOPAY_RAW:';
/** JamboPay's exact reply to a refused payout (HTTP status, endpoint, body), when the server passed it on. */
export const jambopayRaw = (res: any): string | null => {
    const hit = (Array.isArray(res?.data?.errors) ? res.data.errors : []).find((x: any) => String(x).startsWith(RAW_MARK));
    return hit ? String(hit).slice(RAW_MARK.length) : null;
};

/** The payout was refused because the wallet has no PIN yet (backend payments/utils/payout_core.PinNotSet). */
/** JamboPay won't pay out of this wallet: it needs reopening (backend user_wallets.REOPEN_CODE). */
export const needsReopen = (res: any) => Array.isArray(res?.data?.errors) && res.data.errors.includes('WALLET_REOPEN');

export const pinNotSet = (res: any) => Array.isArray(res?.data?.errors) && res.data.errors.includes('PIN_NOT_SET');

/* ---------------------------------------------------------------- overview + activity
 * backend payments/utils/wallet_summary.py. Amounts are strings (KES). */

export type WalletEntryStatus = 'DONE' | 'PENDING' | 'NEEDS_OTP' | 'FAILED';
export type WalletSource =
    | 'TOPUP' | 'RECEIVED' | 'DELIVERY' | 'COMMISSION' | 'STOCKTAKE' | 'FARES' | 'EARNINGS'
    | 'PURCHASE' | 'WITHDRAWAL' | 'TRANSFER' | 'COMMUNITY' | 'DONATION'
    // business collection wallets (backend payments/utils/business_wallet_summary.py)
    | 'SALES' | 'ORDERS' | 'LENDING' | 'PAYOUT';

export interface WalletEntry {
    id: string;
    /** A personal wallet transaction's id (refresh / cancel apply); null otherwise. */
    transaction: string | null;
    /** WALLET / LEDGER: personal wallet. PAYIN / LEDGER / PAYOUT / PURCHASE: business wallet. */
    kind: 'WALLET' | 'LEDGER' | 'PAYIN' | 'PAYOUT' | 'PURCHASE';
    source: WalletSource;
    source_label: string;
    direction: 'IN' | 'OUT';
    amount: string;
    status: WalletEntryStatus;
    title: string;
    reference: string;
    note: string | null;
    at: string;
}

export interface WalletSourceAmount { source: WalletSource; label: string; amount: string }

export interface WalletUpcoming {
    kind: 'CREDIT' | 'COMMUNITY';
    title: string;
    detail: string;
    amount: string;
    due_on: string;
    overdue: boolean;
    /** Community: the payment is prepared from the wallet on the due date. */
    auto: boolean;
    link: string;
}

export interface WalletSummary {
    /** Business wallet summaries only. */
    entity?: { id: string; title: string };
    wallet: { account_number: string | null; currency: string; status: WalletStatus };
    balance: string | null;
    this_month: { month: string; in: string; out: string };
    last_month: { month: string; in: string; out: string };
    months: { month: string; in: string; out: string }[];
    sources: {
        in: { this: WalletSourceAmount[]; last: WalletSourceAmount[] };
        out: { this: WalletSourceAmount[]; last: WalletSourceAmount[] };
    };
    pending: {
        out: { amount: string; count: number; needs_otp: number };
        in: { amount: string; count: number };
        /** Held in escrow until the work is done (e.g. a delivery). */
        held: string;
    };
    upcoming: WalletUpcoming[];
    sources_all: { source: WalletSource; label: string; direction: 'IN' | 'OUT' }[];
}

export interface WalletActivityQuery {
    direction?: 'IN' | 'OUT' | '';
    source?: WalletSource | '';
    status?: WalletEntryStatus | '';
    from?: string;
    to?: string;
    page?: number;
    page_size?: number;
}

export interface WalletActivity {
    items: WalletEntry[];
    page: number;
    page_size: number;
    total: number;
    /** Completed only, across every page of the filter. */
    totals: { in: string; out: string; net: string };
}

/** One JamboPay account on one of the person's own confirmed phones. */
export interface MyJambopayAccount {
    account_number: string;
    name: string | null;
    description: string | null;
    account_type: string | null;
    currency: string;
    current_balance: string;
    book_balance: string;
    is_active: boolean;
    is_default: boolean;
    created: string | null;
    /** What WaziPOS ties it to for this person (their wallet, a collection wallet they hold), else null. */
    in_wazipos: string | null;
    /** WAZIPOS: opened under WaziPOS; OTHER: under another JamboPay partner; null: unknown. */
    opened_through: 'WAZIPOS' | 'OTHER' | null;
    partner: string | null;
}
/** Profile → My accounts: the person's accounts as WaziPOS knows them (no JamboPay listing). */
export interface MyWaziposAccount {
    id: string;
    kind: 'PERSONAL' | 'VEHICLE' | 'BUSINESS' | 'ESCROW' | 'PLATFORM_COLLECTION' | 'PLATFORM_PAYOUT' | 'PLATFORM_WHITELABEL' | 'PLATFORM_IPRS' | 'PLATFORM_DEFAULT';
    kind_label: string;
    title: string;
    account_number: string | null;
    name: string | null;
    status: string;
    status_label: string;
    usable: boolean;
    entity: { id: string; title: string } | null;
    /** HOLDER: on their JamboPay profile · OWNER / ADMINISTRATOR of the business it belongs to. */
    role: 'HOLDER' | 'OWNER' | 'ADMINISTRATOR';
}
export interface MyJambopayAccounts {
    accounts: MyWaziposAccount[];
    count: number;
    has_wallet: boolean;
    checked_at: string;
}

/** One entry of an account's recent activity (what WaziPOS recorded; JamboPay has no statement API). */
export interface AccountActivity {
    id: string;
    /** WALLET: the WaziPOS wallet ledger · ACCOUNT: a payout started on the account page ·
     *  COLLECTION: a business-wallet payout · PAYIN: a pay-in WaziPOS routed here. */
    source: 'WALLET' | 'ACCOUNT' | 'COLLECTION' | 'PAYIN';
    direction: 'IN' | 'OUT';
    kind: string;
    amount: string | null;
    status: string;
    counterparty: string | null;
    destination_type?: string | null;
    destination_number?: string | null;
    destination_ref?: string | null;
    destination_name?: string | null;
    reference: string | null;
    note: string | null;
    created: string;
}
export interface MyJambopayAccountDetails {
    account: MyJambopayAccount;
    phone: string;
    phone_label: string | null;
    /** No longer sent (accounts come from WaziPOS's records, not a JamboPay listing). */
    holder: null;
    /** WALLET: their WaziPOS wallet · FREE: unused by WaziPOS · MANAGED: payouts happen where WaziPOS manages it. */
    role: 'WALLET' | 'FREE' | 'MANAGED';
    role_label: string | null;
    can_pay_out: boolean;
    balance: { account_number: string; available: string | null; current: string | null; book: string | null; currency: string; checked_at: string } | null;
    balance_error: string | null;
    /** The JamboPay profile (phone) has a wallet PIN; null when JamboPay didn't say. */
    has_pin: boolean | null;
    activity: AccountActivity[];
    /** History sources the server couldn't read just now (the rest of the page still works). */
    activity_unread?: string[];
    checked_at: string;
}
export type AccountPinAction = 'Check' | 'Set' | 'Change';

export default {
    get: (token?: string) => call('GetMyWallet', {}, token),
    /** Every JamboPay account on my own confirmed phones. res.data.jambopay_accounts: MyJambopayAccounts. */
    jambopayAccounts: () => call('GetMyJambopayAccounts'),
    /** One of my JamboPay accounts (ownership checked on the server). res.data.account: MyJambopayAccountDetails. */
    jambopayAccount: (account_number: string) => call('GetMyJambopayAccount', { account_number }),
    /** res.data.transaction: AccountActivity (status AWAITING_OTP: JamboPay SMSed the holder an OTP). */
    accountPayout: (account_number: string, amount: number, destination: PayoutDestination) =>
        // The paying account goes as from_account: the destination has its own account_number.
        call('StartMyJambopayAccountPayout', { ...destination, amount, from_account: account_number }),
    accountAuthorize: (tx: AccountActivity, otp: string) => call('AuthorizeMyJambopayAccountPayout', { transaction: tx.id, source: tx.source, otp }),
    accountResendOtp: (tx: AccountActivity) => call('ResendMyJambopayAccountPayoutOtp', { transaction: tx.id, source: tx.source }),
    accountCancel: (tx: AccountActivity) => call('CancelMyJambopayAccountPayout', { transaction: tx.id, source: tx.source }),
    accountRefresh: (tx: AccountActivity) => call('RefreshMyJambopayAccountPayout', { transaction: tx.id, source: tx.source }),
    /** Mobile money prompt to ANY Safaricom / Airtel number, paid straight into this account. res.data.transaction */
    accountTopUp: (account_number: string, amount: number, phone: string) => call('TopUpMyJambopayAccount', { account_number, amount, phone }),
    /** The PIN of the JamboPay profile the account is on (one PIN per phone). PINs go to JamboPay only. */
    accountPin: (account_number: string, pin_action: AccountPinAction, pin?: string, current_pin?: string) =>
        call('MyJambopayAccountPin', { account_number, pin_action, ...(pin ? { pin } : {}), ...(current_pin ? { current_pin } : {}) }),
    /** res.data.summary: WalletSummary */
    summary: () => call('GetMyWalletSummary'),
    /** res.data.activity: WalletActivity */
    activity: (q: WalletActivityQuery = {}) => call('GetMyWalletActivity', q as Record<string, unknown>),
    /** The current business's collection wallet: res.data.summary (WalletSummary) / res.data.activity (WalletActivity).
     *  Owner, makers, checkers, the business administrator and WaziPOS staff only. */
    businessSummary: () => call('GetCollectionWalletSummary'),
    businessActivity: (q: WalletActivityQuery = {}) => call('GetCollectionWalletActivity', q as Record<string, unknown>),
    open: (input: OpenWalletInput = {}, token?: string) => call('OpenMyWallet', input, token),
    /** A wallet JamboPay won't pay out of gets a new account on the same number. */
    /** Reopen a REOPEN wallet; KYC details missing since sign-up (ID, date of birth, gender) go with it. */
    reopen: (details: Record<string, string> = {}) => call('ReopenMyWallet', details),
    /** "Get paid": an M-Pesa / Airtel prompt on somebody else's phone; what they pay lands in this wallet. */
    askPayment: (phone: string, amount: number, reason?: string) => call('AskWalletPayment', { phone, amount, ...(reason ? { reason } : {}) }),
    topUp: (amount: number, phone?: string) => call('TopUpMyWallet', { amount, ...(phone ? { phone } : {}) }),
    requestPayout: (amount: number, destination: PayoutDestination) => call('RequestWalletPayout', { amount, ...destination }),
    /** Release a payout with the OTP JamboPay SMSed the owner (no PINs). */
    authorizePayout: (transaction: string, otp: string) => call('AuthorizeWalletPayout', { transaction, otp }),
    /** The OTP expired or never came: a fresh one for the same payout. */
    resendPayoutOtp: (transaction: string) => call('ResendWalletPayoutOtp', { transaction }),
    cancelPayout: (transaction: string) => call('CancelWalletPayout', { transaction }),
    refresh: (transaction: string) => call('RefreshWalletTransaction', { transaction }),
    // The PIN of the caller's OWN wallet: the server always uses their account's phone
    // (backend payments/utils/wallet_pin_admin.manage_my_pin). PINs are never stored or returned.
    checkPin: () => call('CheckMyWalletPin'),
    setPin: (pin: string) => call('SetMyWalletPin', { pin }),
    changePin: (current_pin: string, pin: string) => call('ChangeMyWalletPin', { current_pin, pin }),
    // The signed-in business's own collection wallet (backend payments/utils/entity_wallets.py).
    // Opened on its administrator's JamboPay profile (IPRS-verified national ID + mobile-money
    // number). Payouts: a maker (where set) -> every checker (where set) -> the business administrator
    // (when not the owner) -> the owner's OTP. No PINs. Only the owner sets makers / checkers and the administrator.
    businessWallet: () => call('GetMyCollectionWallet'),
    /** For the menu: may I see it? No balance, JamboPay not asked. res.data.access: BusinessWalletAccess. */
    businessAccess: () => call('GetBusinessWalletAccess'),
    /** Owner: appoint an employee (administrator), or start it for themselves.
     *  Administrator: step 1 {id_number, phone} (phone only while IPRS is off) -> a code is SMSed to the phone;
     *  step 2 {code} -> the wallet opens; {resend: true} -> a new code. */
    openBusinessWallet: (input: { administrator?: string; id_number?: string; phone?: string; code?: string; resend?: boolean } = {}) =>
        call('OpenMyCollectionWallet', input),
    /** Owner only. Lists of user ids (empty list clears). */
    setBusinessWalletRoles: (roles: { makers?: string[]; checkers?: string[] }) => call('SetCollectionWalletRoles', roles),
    /** Owner only: an active employee, or '' for the owner themselves. */
    setBusinessAdministrator: (user: string) => call('SetBusinessAdministrator', { user }),
    requestBusinessPayout: (amount: number, destination: PayoutDestination, narration?: string) =>
        call('RequestCollectionWalletPayout', { amount, ...destination, ...(narration ? { narration } : {}) }),
    approveBusinessPayout: (payout: string) => call('ApproveCollectionWalletPayout', { payout }),
    rejectBusinessPayout: (payout: string, reason?: string) => call('RejectCollectionWalletPayout', { payout, reason }),
    cancelBusinessPayout: (payout: string) => call('CancelCollectionWalletPayout', { payout }),
    sendBusinessPayoutOtp: (payout: string) => call('SendCollectionWalletPayoutOtp', { payout }),
    authorizeBusinessPayout: (payout: string, otp: string) => call('AuthorizeCollectionWalletPayout', { payout, otp }),
    /** The administrator releases it with their own wallet PIN instead of an OTP (when BusinessWallet.pin_option). */
    releaseBusinessPayoutWithPin: (payout: string, pin: string) => call('ReleaseCollectionWalletPayoutWithPin', { payout, pin }),
    refreshBusinessPayout: (payout: string) => call('RefreshCollectionWalletPayout', { payout }),
    // Optional payout reminders: PERSONAL = my own wallet, BUSINESS = the current business's
    // collection wallet (owner / administrator). res.data.payout_reminder.
    getPayoutReminder: (scope: 'PERSONAL' | 'BUSINESS') => call('GetMyPayoutReminder', { scope }),
    savePayoutReminder: (scope: 'PERSONAL' | 'BUSINESS', details: PayoutReminderDetails) =>
        call('SaveMyPayoutReminder', { scope, ...(details as unknown as Record<string, unknown>) }),
    deletePayoutReminder: (scope: 'PERSONAL' | 'BUSINESS') => call('DeleteMyPayoutReminder', { scope }),
};

export interface WalletPerson {
    id: string;
    name: string;
    phone: string | null;
}

export type BusinessPayoutStatus =
    | 'PENDING_MAKER'
    | 'PENDING_CHECKER'
    | 'PENDING_BIZ_ADMIN'
    | 'PENDING_ADMIN'
    | 'OTP_SENT'
    | 'PROCESSING'
    | 'SUCCESS'
    | 'FAILED'
    | 'REJECTED'
    | 'CANCELLED';

export interface BusinessPayout {
    id: string;
    amount: string;
    status: BusinessPayoutStatus;
    status_label: string;
    destination_type: string;
    destination_number: string;
    destination_ref: string | null;
    destination_name: string | null;
    narration: string | null;
    note: string | null;
    reference_number: string | null;
    requested_by: WalletPerson | null;
    maker_approved_by: WalletPerson | null;
    maker_approved_at: string | null;
    checker_approved_by: WalletPerson | null;
    checker_approved_at: string | null;
    authorized_by: WalletPerson | null;
    authorized_at: string | null;
    otp_sent_at: string | null;
    created: string;
    updated: string;
    consents?: { role: 'MAKER' | 'CHECKER' | 'BUSINESS_ADMIN'; role_label: string; person: WalletPerson | null; at: string | null }[];
    /** Whose consent (or release) it still waits for. */
    waiting_for?: WalletPerson[];
}

/** ADMINISTRATOR = the wallet holder (always the owner); BUSINESS_ADMINISTRATOR = the business's administrator when not the owner. */
export type WalletRole = 'ADMINISTRATOR' | 'MAKER' | 'CHECKER' | 'OWNER' | 'BUSINESS_ADMINISTRATOR';

export interface BusinessWalletAccess {
    entity: { id: string; title: string } | null;
    can_see: boolean;
    /** null: this kind of business has no wallet, or the caller may not see it. */
    state: 'OPEN' | 'SETUP' | 'NONE' | null;
}

export interface BusinessWallet {
    rule: 'OPTIONAL' | 'REQUIRED' | null;
    /** WaziPOS collects every payment and pays it out to a payout account (no collection wallet needed). */
    collect_all?: boolean;
    has_payout_account?: boolean;
    /** False: no IPRS check, so no ID number is asked for; the owner's ID and photos must be in (owner_identified). */
    iprs_on?: boolean;
    owner_identified?: boolean;
    /** Saccos only: which number to open the wallet on. Their payouts are in Sacco console → Money. */
    sacco_guide?: string | null;
    entity?: { id: string; title: string };
    wallet: { account_number: string; account_name: string; phone: string | null } | null;
    /** A wallet not open yet: AWAITING_ADMIN (appointed employee must start it), AWAITING_PHONE_CODE
     *  (enter the code SMSed to the mobile-money number), PENDING, FAILED. */
    setup: { status: 'AWAITING_ADMIN' | 'AWAITING_PHONE_CODE' | 'PENDING' | 'FAILED' | 'OPEN' | 'DISCONNECTED'; note: string | null; phone: string | null; administrator: WalletPerson | null } | null;
    roles: {
        administrator: WalletPerson | null;
        maker: WalletPerson | null;
        checker: WalletPerson | null;
        makers?: WalletPerson[];
        checkers?: WalletPerson[];
        business_administrator?: WalletPerson | null;
    };
    my_roles: WalletRole[];
    /** The caller's user id. */
    me: string | null;
    /** Owner / administrator: may open the wallet and set the maker and checker. */
    can_manage: boolean;
    /** Payouts may be released with the administrator's wallet PIN as well as the default OTP. */
    pin_option?: boolean;
    /** The caller owns the business: only they add / change the maker and checker. */
    can_set_gates?: boolean;
    /** The owner and active employees (for the role pickers). */
    candidates: WalletPerson[];
    /** The collection account is always held by the business owner (2026-12-11). */
    owner_only?: boolean;
    owner?: WalletPerson | null;
    balance: string | null;
    payouts: BusinessPayout[];
    payout_accounts: { id: string; account_type: string; account_name: string; account_number: string; business_number: string | null }[];
}
