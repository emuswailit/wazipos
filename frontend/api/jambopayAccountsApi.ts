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

/** The main tenant's own JamboPay profile (GET /wallet/profile). ID masked, year of birth only. */
export interface JambopayTenantProfile {
    id: string | null;
    first_name: string | null;
    last_name: string | null;
    identity_type: string | null;
    identity_number_masked: string | null;
    birth_year: string | null;
    gender: string | null;
    phone: string | null;
    email: string | null;
    county: string | null;
    physical_address: string | null;
    jp_auth_id: string | null;
    is_active: boolean | null;
    created: string | null;
    modified: string | null;
    created_by: string | null;
    modified_by: string | null;
}

/** Every account under the main tenant (GET /wallet/accounts/tenant/{jpAuthId}, all pages). */
export interface JambopayTenantAccounts {
    jp_auth_id: string;
    accounts: (Omit<JambopayAccount, 'holder_name' | 'holder_phone' | 'tenant'> & { phone: string | null; holder: string | null })[];
    totals: { count: number; active: number; linked: number; current_balance: string; book_balance: string };
    /** Paging problems (the list may be incomplete). */
    notes: string[];
}
/** POST /wallet/balance for one account, never cached. A figure JamboPay didn't send is null. */
export interface JambopayLiveBalance {
    account_number: string;
    available: string | null;
    current: string | null;
    book: string | null;
    currency: string;
    checked_at: string;
}
/** GET /wallet/account?phoneNumber=… — every account on one number and its holder (ID masked, birth year only). */
export interface JambopayAccountDetails {
    phone: string;
    holder: {
        id: string | null;
        first_name: string | null;
        last_name: string | null;
        identity_type: string | null;
        identity_number_masked: string | null;
        birth_year: string | null;
        gender: string | null;
        phone: string | null;
        email: string | null;
        county: string | null;
        is_active: boolean | null;
        created: string | null;
    } | null;
    accounts: (Omit<JambopayAccount, 'holder_name' | 'holder_phone' | 'tenant'> & { modified: string | null })[];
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
    /** Set when the profile is the system till's: WAZIPOS_SYSTEM_TILL_PIN must be updated too. */
    note?: string;
}

/** The WaziPOS escrow's PIN card (backend payments/utils/escrow_pin_admin.py). The PIN itself is never sent back. */
export type EscrowPinAction =
    | 'EscrowPinStatus'
    | 'EscrowCheckEnvPin'
    | 'EscrowSetPin'
    | 'EscrowChangePin'
    | 'EscrowPauseAutoRelease'
    | 'EscrowResumeAutoRelease';
/** ESCROW: the escrow (WAZIPOS_SYSTEM_TILL_PIN); COLLECTION: the collection account (WAZIPOS_COLLECTION_PIN). */
export type PinAccount = 'ESCROW' | 'COLLECTION';
export interface EscrowPinStatus {
    account?: PinAccount;
    /** Automatic payouts leave from this account now. */
    active?: boolean;
    pin_key?: string;
    phone_key?: string;
    state: 'ON' | 'PAUSED' | 'NO_PIN' | 'REFUSED' | 'OFF' | 'NO_ESCROW' | 'INACTIVE';
    state_text: string;
    escrow_account: string | null;
    holder_phone: string | null;
    auto_release_env: boolean;
    paused: boolean;
    pin_loaded: boolean;
    /** Masked: length, digits only, fingerprint. */
    pin_description: string;
    pin_accepted: boolean;
    pin_refused: string;
    due_count: number;
    due_total: string;
    note?: string;
}

/** One payout from the system till (backend payments/utils/order_payouts.payout_out). */
export interface TillPayout {
    id: string;
    payee_kind: string;
    payee_kind_label: string;
    payee: string | null;
    order_kind: string;
    order_reference: string;
    seller: string | null;
    gross_amount: string;
    commission_amount: string;
    amount: string;
    status: 'DUE' | 'AWAITING_OTP' | 'PROCESSING' | 'PAID' | 'FAILED' | 'NO_ACCOUNT' | 'SELLER_PAYS' | string;
    status_label: string;
    note: string | null;
    account: string | null;
    /** The account it is paid from: the escrow till, or WaziPOS's own collection account (commissions, bonuses). */
    source_account?: string | null;
    from_wazipos_account?: boolean;
    reference_number: string | null;
    psp_reference: string | null;
    due_at: string | null;
    paid_at: string | null;
}

/** One recipient's share of an escrow pay-in (payments.EscrowEntries). */
export interface PayInShare {
    payee_kind: string;
    payee_kind_label: string;
    payee: string | null;
    destination_kind: '' | 'ENTITY_WALLET' | 'USER_WALLET' | 'PAYOUT_ACCOUNT';
    destination: string | null;
    amount: string;
    released_amount: string;
    retained_amount: string;
    status: 'HELD' | 'RELEASED' | 'REFUNDED';
    status_label: string;
    released_at: string | null;
}

/** A pay-in and where it was sent (payments.PayInRoutes). */
export interface PayIn {
    id: string;
    reference: string;
    route: 'DIRECT' | 'ESCROW' | 'FALLBACK' | 'USER_WALLET' | 'WAZIPOS' | 'DEMO';
    route_label: string;
    channel: string;
    to: string | null;
    account_to: string;
    payer: string;
    origin_account: string | null;
    amount: string | null;
    order_kind: string;
    order_id: string;
    created: string;
    recipients: PayInShare[];
}

/** Summary counts cover the last 30 days. */
export interface PayIns {
    summary: Record<string, { count: number; amount: string }>;
    rows: PayIn[];
    route: string;
}

export interface TillPayouts {
    summary: Record<string, { count: number; amount: string }>;
    rows: TillPayout[];
    till: string | null;
    status: string;
}

const ADMIN = '/payments/admin';

/** "Check till setup" (backend payments/utils/till_payouts_admin.check_till_setup). */
export interface TillSetupCheck {
    checks: { key: string; label: string; ok: boolean | null; detail: string }[];
    verdict: string;
    holder: { name: string | null; phone: string | null; account_name: string | null; account_type: string | null; active: boolean } | null;
}

/** The WaziPOS collection account (WAZIPOS_SYSTEM_TILL) linked to the platform business (payments/utils/wazipos_collection_link.py). */
/** One of WaziPOS's own accounts: WALLET (token payments end here) or ESCROW (held payments). */
export interface WaziposOwnAccount {
    key: 'WALLET' | 'ESCROW';
    title: string;
    description: string;
    /** WRONG_KIND: the number is recorded as another kind of account. */
    status: 'LINKED' | 'MISSING' | 'WRONG_KIND';
    account_number: string | null;
    /** Named in backend/.env (else created in the app). */
    from_env: boolean;
    can_create: boolean;
    message?: string;
}

export interface WaziposCollectionLink {
    status: 'LINKED' | 'MISSING' | 'NO_TILL' | 'NO_PLATFORM' | 'NO_OWNER';
    /** The escrow account number (older apps). */
    till: string | null;
    entity: { id: string; title: string } | null;
    owner: { id: string; name: string } | null;
    account: { account_number: string; account_type: string } | null;
    accounts: WaziposOwnAccount[];
    message: string;
    can_create: boolean;
}

/** One of WaziPOS's own records of a JamboPay account (backend payments/utils/db_accounts_admin.py). */
export interface DbAccount {
    id: string;
    kind: string;
    kind_label: string;
    status: string;
    status_label: string;
    account_number: string | null;
    account_name: string | null;
    phone: string | null;
    holder: string | null;
    entity: { id: string; title: string; entity_type: string | null } | null;
    vehicle: string | null;
    /** One of WaziPOS's own accounts (escrow, collection…) or on the WaziPOS business. */
    wazipos: boolean;
    /** e.g. "WaziPOS escrow (in use)". */
    roles: string[];
    note: string | null;
    created: string | null;
    /** From JamboPay's tenant list (shared for 5 minutes); null when JamboPay doesn't list it. */
    balance: { current: string; book: string; active: boolean } | null;
}
export interface DbAccountsReport {
    scope: 'ENTITY' | 'USER';
    accounts: DbAccount[];
    totals: { count: number; with_balance: number; not_at_jambopay: number; current_balance: string; book_balance: string };
    balances_at: string | null;
    notes: string[];
    truncated: boolean;
}
export interface DbActivityItem {
    id: string;
    what: string;
    detail: string | null;
    amount: string | null;
    status: string;
    reference: string | null;
    created: string | null;
}
export interface DbAccountActivity {
    account: { id: string; kind_label: string; status: string; account_number: string | null; account_name: string | null; holder: string | null; entity: string | null };
    pay_ins: DbActivityItem[];
    payouts: DbActivityItem[];
    unread: string[];
}

export default {
    /** Super admin: WaziPOS's records of JamboPay accounts with balances. res.data.db_accounts: DbAccountsReport. */
    getDbAccounts: (scope: 'ENTITY' | 'USER', q = '', status = 'CURRENT') =>
        client.post(ADMIN, { action: 'SuperuserGetDbAccounts', scope, status, ...(q ? { q } : {}) }, { timeout: 120000 }),
    /** Super admin: one account's last 20 pay-ins and 20 payouts (display only). res.data.activity: DbAccountActivity. */
    getDbAccountActivity: (account: string) => client.post(ADMIN, { action: 'SuperuserGetDbAccountActivity', account }, { timeout: 60000 }),
    /** Super admin: record an existing JamboPay account as WaziPOS's collection (or escrow) account on the WaziPOS business. */
    setWaziposAccount: (number: string, escrow: boolean, phone = '') =>
        client.post(ADMIN, { action: 'SuperuserSetWaziposAccount', number, escrow, ...(phone ? { phone } : {}) }, { timeout: 60000 }),
    /** Superuser: links the platform business's owner-held collection-account row for the till (auto). */
    getCollectionLink: () => client.post(ADMIN, { action: 'SuperuserGetWaziposCollectionLink' }),
    /** Platform owner: open a missing WaziPOS account at JamboPay (on their phone), recorded on the platform business in their name. */
    createCollectionAccount: (account?: 'WALLET' | 'ESCROW') =>
        client.post(ADMIN, { action: 'SuperuserCreateWaziposCollectionAccount', ...(account ? { account } : {}) }, { timeout: 60000 }),
    /** status: 'OPEN' (due, being paid, failed, no account) | a single status. */
    /** Every pay-in and where it went (direct to a wallet, or escrow with each recipient's share). route: ALL | DIRECT | ESCROW | FALLBACK | USER_WALLET | WAZIPOS | DEMO. */
    getPayIns: (route = 'ALL', q = '') => client.post(ADMIN, { action: 'SuperuserGetPayIns', route, ...(q ? { q } : {}) }),
    getTillPayouts: (status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserGetTillPayouts', status }),
    payOutNow: (status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserPayOutNow', status }),
    retryTillPayout: (payout: string, status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserRetryTillPayout', payout, status }),
    retryAllFailed: (status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserRetryAllFailedPayouts', status }),
    /** Payouts from the till are released with the OTP JamboPay texts to the till holder (2026-12-11). */
    requestTillOtp: (payout: string, status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserRequestTillOtp', payout, status }, { timeout: 60000 }),
    /** OTPs for the oldest due payouts (up to 10 at once, one SMS each). */
    requestTillOtps: (status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserRequestTillOtps', status }, { timeout: 120000 }),
    releaseTillPayout: (payout: string, otp: string, status = 'OPEN') => client.post(ADMIN, { action: 'SuperuserReleaseTillPayout', payout, otp, status }, { timeout: 60000 }),
    /** The till on our JamboPay profile, active, and whose phone gets the payout OTPs. */
    checkTillSetup: () => client.post(ADMIN, { action: 'SuperuserCheckTillSetup' }, { timeout: 90000 }),
    getAccounts: () => client.post('/payments/admin', { action: 'SuperuserGetJambopayAccounts' }, { timeout: 120000 }),
    /** System super admin: the main tenant's JamboPay profile. res.data.profile: JambopayTenantProfile. */
    getTenantProfile: () => client.post('/payments/admin', { action: 'SuperuserGetJambopayTenantProfile' }),
    /** System super admin: every account under the tenant. res.data.tenant_accounts: JambopayTenantAccounts. */
    getTenantAccounts: () => client.post('/payments/admin', { action: 'SuperuserGetJambopayTenantAccounts' }, { timeout: 120000 }),
    /** System super admin: GET /wallet/account?phoneNumber=… res.data.account_details: JambopayAccountDetails. */
    /** System super admin: one account's balance asked of JamboPay now. res.data.balance: JambopayLiveBalance. */
    checkBalance: (account_number: string) => client.post('/payments/admin', { action: 'SuperuserCheckJambopayBalance', account_number }, { timeout: 60000 }),
    /** WaziPOS's own IPRS wallet: paybill + its account number, STK top-up, and its status. */
    platformTopUpInfo: (account = 'IPRS') => client.post('/payments/admin', { action: 'PlatformTopUpInfo', account }),
    platformTopUp: (amount: number, phone: string, account = 'IPRS') =>
        client.post('/payments/admin', { action: 'PlatformTopUp', account, amount, phone }, { timeout: 60000 }),
    platformTopUpStatus: (reference: string) => client.post('/payments/admin', { action: 'PlatformTopUpStatus', reference }),
    getAccountByPhone: (phone: string) => client.post('/payments/admin', { action: 'SuperuserGetJambopayAccountByPhone', phone }, { timeout: 60000 }),
    /** The PIN is sent to JamboPay through our server and never stored or returned. */
    escrowPin: (action: EscrowPinAction, pin?: string, account: PinAccount = 'ESCROW') =>
        client.post('/payments/admin/wallet-pin', { action, account, ...(pin ? { pin } : {}) }, { timeout: 60000 }),
    walletPin: (action: WalletPinAction, phone_number: string, pin?: string) =>
        client.post('/payments/admin/wallet-pin', { action, phone_number, ...(pin ? { pin } : {}) }, { timeout: 60000 }),
};
