// api/adminUsersApi.ts
//
// Platform admins manage users — POST /authentication/users/admin
// (backend authentication/utils/admin_users.py):
//   AdminGetUsers, AdminCreateUser, AdminUpdateUser (multipart when an ID /
//   passport file is attached), AdminSendConsent, AdminConfirmConsent.
// The person confirms SMS/call consent themselves on /consent:
//   POST /authentication/users/consent  ConfirmContactConsent (no sign-in).

import { ApiResponse } from 'apisauce';

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';

import client from './client';
import clientOpen from './clientOpen';
import multipartClient from './multipartClient';

export type ConsentStatus = 'NONE' | 'PENDING' | 'EXPIRED' | 'CONFIRMED' | 'REVOKED';
export type IdentifierType = 'NationalId' | 'Passport';

export interface AdminUser {
    id: string;
    first_name: string;
    middle_name: string | null;
    last_name: string;
    name: string;
    email: string;
    phone: string | null;
    gender: 'Female' | 'Male' | 'Other' | null;
    date_of_birth: string | null;
    identifier_type: IdentifierType | null;
    identifier_number: string | null;
    document_url: string | null;
    document_type: string | null;
    entity: string | null;
    entity_title: string | null;
    roles: string[];
    is_active: boolean;
    is_staff: boolean;
    registration_method: 'Email' | 'Google' | 'Facebook' | 'Admin' | string;
    consent_status: ConsentStatus;
    consent_confirmed_at: string | null;
    consent_sms_error: string | null;
    /** Phone proven: the SMS code came back (read out or entered). */
    phone_verified?: boolean;
    phone_verified_at?: string | null;
    /** False when the login is a placeholder (<phone>@users.wazipos.co.ke). */
    has_email?: boolean;
    email_verified?: boolean;
    email_verified_at?: string | null;
    email_link_sent_at?: string | null;
    /** An active payout account (UserPayoutAccounts) is set up. */
    has_payout_account?: boolean;
    /** Locked after too many wrong password-reset codes, until this time (ISO); support can unlock. */
    locked_until?: string | null;
    /** Businesses they own or run (not the platform's own Default business). */
    entities_held?: string[];
    /** JamboPay business collection accounts they hold, and how many are open. */
    business_accounts?: number;
    business_accounts_open?: number;
    /** Their own wallet: ACTIVE / REOPEN when usable, else its status, or null if never opened. */
    wallet_status?: string | null;
    has_wallet?: boolean;
    created: string | null;
    /** After a save: what happened with the consent SMS. */
    consent_note?: string | null;
}

export interface AdminUserDetails {
    first_name: string;
    middle_name?: string;
    last_name: string;
    email?: string;
    phone: string;
    gender?: string;
    date_of_birth?: string;
    identifier_type?: IdentifierType | '';
    identifier_number?: string;
    /** Optional: otherwise the user joins the default WAZIPOS entity. */
    entity?: string;
    is_active: boolean;
}

/** A picked ID / passport scan (components/common/imagePicker). */
export type PickedDocument = PickedImage;

const ENDPOINT = '/authentication/users/admin';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action, ...data });

function asForm(action: string, details: Record<string, any>, doc: PickedDocument): FormData {
    const form = new FormData();
    form.append('action', action);
    for (const [k, v] of Object.entries(details)) {
        if (v === undefined || v === null) continue;
        form.append(k, typeof v === 'boolean' ? String(v) : String(v));
    }
    appendToFormData(form, 'document', doc);
    return form;
}

function save(action: 'AdminCreateUser' | 'AdminUpdateUser', details: Record<string, any>, doc?: PickedDocument | null) {
    return doc ? multipartClient.post(ENDPOINT, asForm(action, details, doc)) : call(action, details);
}

/** A person's ID or passport as their agent or a WaziPOS admin sees it (backend id_documents.identity_json). */
export interface OwnerIdentity {
    user: string;
    name: string;
    /** Number and photos are in, and the number isn't different on the photo. */
    ready: boolean;
    identifier_type: IdentifierType | null;
    identifier_number: string | null;
    missing_photos: ('FRONT' | 'BACK')[];
    id_photos: { front: string | null; back: string | null };
    number_check: { status: '' | 'MATCH' | 'MISMATCH' | 'UNREADABLE' | 'PENDING' | 'BY_EYE'; read: string | null } | null;
}

export interface SaveOwnerIdentity {
    identifier_type: IdentifierType;
    id_number: string;
    /** The ID's front, or the passport's photo page. */
    front?: PickedImage | null;
    /** The ID's back, or the passport's stamp, visa or permit page (optional). */
    back?: PickedImage | null;
    /** WaziPOS admins: I looked at the photo and the number is right. */
    confirm_number?: boolean;
}

/** {Agent,Admin}SaveUserIdentity as a form (reply key: identity). */
export function identityForm(action: string, user: string, input: SaveOwnerIdentity): FormData {
    const form = new FormData();
    form.append('action', action);
    form.append('user', user);
    form.append('identifier_type', input.identifier_type);
    form.append('id_number', input.id_number);
    if (input.confirm_number) form.append('confirm_number', 'true');
    if (input.front) appendToFormData(form, 'id_front', input.front);
    if (input.back) appendToFormData(form, 'id_back', input.back);
    return form;
}

/** The owner's ID on the business form (components/identity/OwnerIdentityCard). */
export const ownerIdentityApi = {
    getIdentity: (user: string) => call('AdminGetUserIdentity', { user }),
    saveIdentity: (user: string, input: SaveOwnerIdentity): Promise<ApiResponse<any>> =>
        multipartClient.post(ENDPOINT, identityForm('AdminSaveUserIdentity', user, input), { timeout: 60000 }),
};

/** What the users screen and form need; agents use the same shape (api/agentsApi.ts). */
export interface UsersApi {
    getUsers: (params?: { q?: string }) => Promise<ApiResponse<any>>;
    createUser: (details: AdminUserDetails, doc?: PickedDocument | null) => Promise<ApiResponse<any>>;
    updateUser: (id: string, details: AdminUserDetails, doc?: PickedDocument | null) => Promise<ApiResponse<any>>;
    sendConsent: (user: string) => Promise<ApiResponse<any>>;
    confirmConsent: (user: string, code: string) => Promise<ApiResponse<any>>;
    sendEmailVerification: (user: string) => Promise<ApiResponse<any>>;
    /** WaziPOS support only: unlock and send a new password to the registered phone + email. */
    unlockUser?: (user: string) => Promise<ApiResponse<any>>;
    /** WaziPOS admins only: block (false: can't sign in, signed out everywhere) or unblock. */
    setActive?: (user: string, is_active: boolean) => Promise<ApiResponse<any>>;
}

export default {
    getUsers: (params: { q?: string; entity?: string } = {}) => call('AdminGetUsers', params),
    createUser: (details: AdminUserDetails, doc?: PickedDocument | null) => save('AdminCreateUser', details as any, doc),
    updateUser: (id: string, details: AdminUserDetails, doc?: PickedDocument | null) => save('AdminUpdateUser', { user: id, ...details }, doc),
    sendConsent: (user: string) => call('AdminSendConsent', { user }),
    /** The person read their code out to the admin. */
    confirmConsent: (user: string, code: string) => call('AdminConfirmConsent', { user, code }),
    /** Email the user a one-time verification link (again). */
    sendEmailVerification: (user: string) => call('AdminSendEmailVerification', { user }),
    /** Lift a password-reset lock; a new password goes to the registered phone and email. */
    unlockUser: (user: string) => call('AdminUnlockUser', { user }),
    setActive: (user: string, is_active: boolean) => call('AdminSetUserActive', { user, is_active }),
    /** Public: the person opened the emailed link (/verify-email?u=&t=). */
    confirmEmail: (user: string, token: string): Promise<ApiResponse<any>> =>
        clientOpen.post('/authentication/users/consent', { action: 'ConfirmEmail', user, token }),
    /** Public: the person enters the code themselves. */
    confirmOwnConsent: (phone: string, code: string): Promise<ApiResponse<any>> =>
        clientOpen.post('/authentication/users/consent', { action: 'ConfirmContactConsent', phone, code }),
};
