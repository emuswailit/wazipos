// api/expressStaffApi.ts
//
// Express "add a person" (POST /employees/express; backend employees/express.py).
// IPRS check (Kenya) -> photos + phone + email -> code read by the person -> user created,
// placed (employee / transport staff / bodaboda rider / sacco member) and a password SMSed ->
// emailed link -> a new password by SMS and email.

import type { ApiResponse } from 'apisauce';

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';

import client from './client';
import multipartClient from './multipartClient';

export type ExpressStatus = 'ID_CHECKED' | 'PHONE_PENDING' | 'EMAIL_PENDING' | 'COMPLETE' | 'CANCELLED';
export type ExpressCategory = 'EMPLOYEE' | 'TRANSPORT_STAFF' | 'BODABODA' | 'MEMBER' | 'NETWORK_AGENT' | 'FIELD_ASSISTANT';

export interface ExpressPlacement {
    roles?: string[];
    role_titles?: string[];
    designation?: string | null;
    branch?: string | null;
    can_deliver?: boolean;
    hire_date?: string;
    personnel_type?: string;
    tenure?: string;
    retire_date?: string;
    /** Barbershops, salons, garages, car washes: they take bookings (stylist / mechanic / washer). */
    bookable?: boolean;
    commission_pct?: string;
    /** Bodaboda riders: a motorcycle to register, one from the sacco's pool, or none yet. */
    motorcycle?: { mode: 'NONE' | 'NEW' | 'EXISTING'; registration?: string; title?: string; vehicle?: string; logbook_name?: string };
}

/** What the photo of the ID / passport says against the typed number. OFF: nothing read it, compare by eye. */
export interface IdPhotoCheck {
    status: 'MATCH' | 'MISMATCH' | 'UNREADABLE' | 'OFF';
    read: string | null;
    by_eye?: boolean;
}

export interface RiderMotorcycle {
    id: string;
    registration: string;
    title: string | null;
}

export interface ExistingPerson {
    id: string;
    names: string;
    phone: string;
    email: string;
    iprs_verified: boolean;
}

export interface ExpressOnboarding {
    id: string;
    status: ExpressStatus;
    status_label: string;
    category: ExpressCategory;
    category_label: string;
    identifier_type: 'NationalId' | 'Passport';
    identifier_number: string;
    iprs_checked: boolean;
    names: string;
    first_name: string;
    middle_name: string;
    last_name: string;
    gender: string | null;
    date_of_birth: string | null;
    dial_code: string;
    phone: string;
    email: string;
    photos: { id_front: string | null; id_back: string | null; photo: string | null };
    placement: ExpressPlacement;
    existing_user: boolean;
    code_sent_at: string | null;
    code_expires_at: string | null;
    codes_left: number;
    sms_error: string | null;
    phone_confirmed_at: string | null;
    password_sms_at: string | null;
    email_sent_at: string | null;
    email_confirmed_at: string | null;
    completed_at: string | null;
    notes: string | null;
    created: string | null;
    /** Bodaboda riders. */
    id_check?: IdPhotoCheck | null;
    /** The new motorcycle's logbook is already uploaded. */
    has_logbook?: boolean;
    wallet?: { status: 'OPEN' | 'PENDING' | 'SUSPENDED'; account: string | null; note: string | null } | null;
    motorcycle?: RiderMotorcycle | null;
    existing?: ExistingPerson | null;
    reused?: boolean;
}

export interface ExpressOptions {
    platform_admin: boolean;
    international: boolean;
    iprs_cost: string;
    /** False: names are typed from the ID, and its number is compared with the photo. */
    iprs_on?: boolean;
    entity: { id: string; title: string; entity_type: string; kenyan: boolean; transport: boolean; bookings?: boolean; iso: string; verified: boolean };
    categories: { value: ExpressCategory; title: string; hint: string; employee: boolean }[];
    roles: { id: string; title: string; value: string }[];
    designations: { id: string; title: string }[];
    branches: { id: string; title: string }[];
    countries: { iso: string; title: string; dial: string }[];
    default_dial: string;
    jobs: string[];
    member_jobs: string[];
    tenures: string[];
    onboardings: ExpressOnboarding[];
    /** Saccos: adding bodaboda riders. problem = why this business can't. */
    rider?: { problem: string | null; passports: boolean; reads_id_photo: boolean; motorcycles: RiderMotorcycle[] } | null;
}

export interface ExpressDetails {
    onboarding?: string;
    entity?: string;
    category: ExpressCategory;
    confirm_match: boolean;
    /** The photo's number differs from the typed one, and the admin checked it by eye. */
    confirm_number?: boolean;
    identifier_type?: 'NationalId' | 'Passport';
    identifier_number?: string;
    first_name?: string;
    middle_name?: string;
    last_name?: string;
    gender?: string;
    date_of_birth?: string;
    dial_code: string;
    phone: string;
    email: string;
    placement: ExpressPlacement;
}

export interface ExpressPhotos {
    id_front?: PickedImage | null;
    id_back?: PickedImage | null;
    photo?: PickedImage | null;
    /** Riders with a new motorcycle: its logbook, a photo or PDF. */
    logbook?: PickedImage | null;
}

const ENDPOINT = '/employees/express';

/**
 * Agent network mode (super agent console / agent desk): people are added to the caller's super
 * agent (agents, or an agent's field assistants), whatever business they are signed in to.
 * Set by <ExpressStaff network /> while it is on screen.
 */
let networkMode = false;
export const setExpressNetworkMode = (on: boolean) => {
    networkMode = on;
};
const withMode = (data: Record<string, any>) => (networkMode ? { ...data, network: true } : data);
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action, ...withMode(data) }, { timeout: 30000 });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorText = (res: any, fallback: string) => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.join(' ');
    if (res?.problem === 'NETWORK_ERROR') return 'No connection — check your internet and try again.';
    if (res?.problem === 'TIMEOUT_ERROR') return 'The server took too long — check your connection and try again.';
    return res?.data?.response_message || res?.data?.detail || res?.problem || fallback;
};

/** "DRIVER" -> "Driver", "BOOKING_ASSISTANT" -> "Booking assistant". */
export const jobLabel = (v: string) => (v ? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ') : '');

/** "+254 712 345 678" style, from international digits. */
export const showPhone = (digits: string) => (digits ? `+${digits}` : '');

const expressStaffApi = {
    options: (entity?: string) => call('GetExpressOptions', { entity }),
    searchEntities: (q: string) => call('SearchExpressEntities', { q }),
    onboardings: (entity?: string, status?: ExpressStatus) => call('GetExpressOnboardings', { entity, status }),
    checkId: (id_number: string, category: ExpressCategory, entity?: string) => call('CheckExpressId', { id_number, category, entity }),
    submit: (details: ExpressDetails, photos: ExpressPhotos) => {
        const form = new FormData();
        form.append('action', 'SubmitExpressDetails');
        if (networkMode) form.append('network', 'true');
        for (const [k, v] of Object.entries(details)) {
            if (v === undefined || v === null || v === '') continue;
            form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
        }
        if (photos.id_front) appendToFormData(form, 'id_front', photos.id_front);
        if (photos.id_back) appendToFormData(form, 'id_back', photos.id_back);
        if (photos.photo) appendToFormData(form, 'photo', photos.photo);
        if (photos.logbook) appendToFormData(form, 'logbook', photos.logbook);
        return multipartClient.post(ENDPOINT, form, { timeout: 60000 });
    },
    resendCode: (onboarding: string, entity?: string) => call('ResendExpressCode', { onboarding, entity }),
    confirmCode: (onboarding: string, code: string, entity?: string) => call('ConfirmExpressCode', { onboarding, code, entity }),
    resendEmail: (onboarding: string, entity?: string) => call('ResendExpressEmail', { onboarding, entity }),
    /** Riders: compare the document photo with the typed number while the form is open. Saves nothing. */
    readIdPhoto: (identifier_number: string, id_front: PickedImage, entity?: string) => {
        const form = new FormData();
        form.append('action', 'ReadExpressIdPhoto');
        form.append('identifier_number', identifier_number);
        if (entity) form.append('entity', entity);
        appendToFormData(form, 'id_front', id_front);
        return multipartClient.post(ENDPOINT, form, { timeout: 60000 });
    },
    /** Riders: try again to open the wallet (Jambopay can be slow). */
    retryWallet: (onboarding: string, entity?: string): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action: 'RetryExpressWallet', ...withMode({ onboarding, entity }) }, { timeout: 100000 }),
    cancel: (onboarding: string, entity?: string) => call('CancelExpressOnboarding', { onboarding, entity }),
};

export default expressStaffApi;
