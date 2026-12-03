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
import clientOpen from './clientOpen';

export type WalletStatus = 'ACTIVE' | 'FAILED' | 'SUSPENDED';
export type WalletTxStatus = 'AWAITING_PIN' | 'PENDING' | 'SUCCESS' | 'FAILED';

export interface WalletTransaction {
    id: string;
    kind: 'TOPUP' | 'PAYOUT';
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

export interface MyWallet {
    wallet: { id: string; account_number: string | null; status: WalletStatus; note: string | null; currency: string; created: string } | null;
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
}

export interface OpenWalletInput {
    identifier_type?: 'NationalId' | 'Passport' | '';
    identifier_number?: string;
    date_of_birth?: string;
    gender?: string;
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
const ERROR_CODES = new Set(['PIN_NOT_SET']);

export const errorOf = (res: any, fallback: string) => {
    const e = (Array.isArray(res?.data?.errors) ? res.data.errors : []).filter((x: any) => !ERROR_CODES.has(String(x)));
    return (e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

/** The payout was refused because the wallet has no PIN yet (backend payments/utils/payout_core.PinNotSet). */
export const pinNotSet = (res: any) => Array.isArray(res?.data?.errors) && res.data.errors.includes('PIN_NOT_SET');

export default {
    get: (token?: string) => call('GetMyWallet', {}, token),
    open: (input: OpenWalletInput = {}, token?: string) => call('OpenMyWallet', input, token),
    topUp: (amount: number, phone?: string) => call('TopUpMyWallet', { amount, ...(phone ? { phone } : {}) }),
    requestPayout: (amount: number, destination: PayoutDestination) => call('RequestWalletPayout', { amount, ...destination }),
    authorizePayout: (transaction: string, pin: string) => call('AuthorizeWalletPayout', { transaction, pin }),
    cancelPayout: (transaction: string) => call('CancelWalletPayout', { transaction }),
    refresh: (transaction: string) => call('RefreshWalletTransaction', { transaction }),
    // The PIN of the caller's OWN wallet: the server always uses their account's phone
    // (backend payments/utils/wallet_pin_admin.manage_my_pin). PINs are never stored or returned.
    checkPin: () => call('CheckMyWalletPin'),
    setPin: (pin: string) => call('SetMyWalletPin', { pin }),
    changePin: (current_pin: string, pin: string) => call('ChangeMyWalletPin', { current_pin, pin }),
    // The signed-in business's own collection wallet (backend payments/utils/entity_wallets.py).
    businessWallet: () => call('GetMyCollectionWallet'),
    openBusinessWallet: () => call('OpenMyCollectionWallet'),
};

export interface BusinessWallet {
    rule: 'OPTIONAL' | 'REQUIRED' | null;
    wallet: { account_number: string; account_name: string } | null;
}
