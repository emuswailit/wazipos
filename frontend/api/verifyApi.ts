// api/verifyApi.ts
//
// The signed-in person verifies their own contacts — POST /authentication/users:
//   GetMyVerification   where phone and email stand
//   SendMyPhoneCode     text a new 6-digit code to my phone
//   ConfirmMyPhone      {code} → phone verified (+ SMS/call consent)
//   SendMyEmailLink     email me a new confirmation link (email is verified only
//                       by opening it: /verify-email)
// Right after sign-up the app isn't signed in yet, so pass the new account's
// access token explicitly.

import { ApiResponse } from 'apisauce';

import client from './client';
import clientOpen from './clientOpen';

export interface MyVerification {
    phone: string | null;
    phone_verified: boolean;
    phone_code_pending: boolean;
    phone_sms_error: string | null;
    email: string | null;
    has_email: boolean;
    email_verified: boolean;
    email_link_sent_at: string | null;
}

/** One of my phone numbers: the account phone (id "primary") or an additional one. */
export interface MyPhone {
    id: string;
    phone: string | null;
    label?: string;
    verified: boolean;
    /** Additional phones: a code was sent and is still valid. */
    code_pending?: boolean;
    network: 'MPESA' | 'AIRTELMONEY' | string | null;
    /** My WaziPOS wallet is opened on this number. */
    is_wallet_phone: boolean;
}

export interface MyPhones {
    primary: MyPhone;
    extra: MyPhone[];
    max_extra: number;
}

const PATH = '/authentication/users';
const call = (action: string, data: Record<string, any> = {}, token?: string): Promise<ApiResponse<any>> =>
    token ? clientOpen.post(PATH, { action, ...data }, { headers: { Authorization: `Bearer ${token}` } }) : client.post(PATH, { action, ...data });

export default {
    status: (token?: string) => call('GetMyVerification', {}, token),
    /** phone: add a number (Google / Facebook sign-ups) or correct it; a changed number is confirmed again. */
    sendPhoneCode: (token?: string, phone?: string) => call('SendMyPhoneCode', phone ? { phone } : {}, token),
    /** Sign-up wizard finished: WaziPOS is emailed a summary built on the server (reply key: signup). */
    completeSignup: (source?: Record<string, string> | null) => call('CompleteMySignup', source ? { source } : {}),
    confirmPhone: (code: string, token?: string) => call('ConfirmMyPhone', { code }, token),
    sendEmailLink: (token?: string) => call('SendMyEmailLink', {}, token),
    // Additional phone numbers (backend authentication/utils/extra_phones.py; reply key: phones).
    myPhones: () => call('GetMyPhones'),
    /** Texts a 6-digit code to the new number; confirm it with confirmExtraPhone. */
    addPhone: (phone: string, label?: string) => call('AddMyPhone', { phone, ...(label ? { label } : {}) }),
    resendPhoneCode: (id: string) => call('ResendMyPhoneCode', { id }),
    confirmExtraPhone: (id: string, code: string) => call('ConfirmMyExtraPhone', { id, code }),
    removePhone: (id: string) => call('RemoveMyPhone', { id }),
    /** Delete my account: what still blocks it (owned business, wallet balance), masked contacts. */
    deleteStatus: () => call('GetDeleteAccountStatus'),
    /** Code to the account phone (email if no phone), valid 10 minutes. */
    sendDeleteCode: () => call('SendDeleteAccountCode'),
    /** Anonymises and deactivates the account; legal records are kept. confirm must be "DELETE". */
    deleteMyAccount: (code: string, confirm: string) => call('DeleteMyAccount', { code, confirm }),
    /** Demo mode: see only demo businesses (sample shops, restaurants, hotels); no real money moves. */
    demoMode: () => call('GetDemoMode'),
    setDemoMode: (on: boolean) => call('SetDemoMode', { on }),
    /** The business's switches: open or closed today, deliveries on or off (core/shop_status.py). */
    shopStatus: () => call('GetShopStatus'),
    setShopStatus: (data: { open_today?: boolean; delivery_enabled?: boolean; closed_note?: string }) => call('SetShopStatus', data),
};
