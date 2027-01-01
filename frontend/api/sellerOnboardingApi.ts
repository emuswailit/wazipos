// api/sellerOnboardingApi.ts
//
// From shopper to seller — POST /authentication/users
// (backend authentication/utils/seller_onboarding.py):
//   GetSellerReadiness     what's missing before opening a shop
//   CompleteSellerProfile  phone + ID / passport type & number + a copy (mandatory)
//   CreateMyBusiness       open the shop; replies with fresh tokens (new roles)

import { ApiResponse } from 'apisauce';

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';

import client from './client';
import multipartClient from './multipartClient';

/**
 * phone · phone_confirmed (SMS code) · iprs (national ID checked with IPRS) ·
 * document (passport holders only: a copy, checked by WaziPOS at approval).
 */
export type SellerRequirement = 'phone' | 'phone_confirmed' | 'iprs' | 'id_photos' | 'document';
/** id_photos: photos of both sides of the ID, kept for WaziPOS records. */
export type IdentityStep = 'phone' | 'phone_confirmed' | 'iprs' | 'id_photos';

/** The identity gate: needed to open a business, and for Google / Facebook sign-ups to open a wallet. */
/** The number on the photo of the ID / passport against the typed one (Claude reads it; PENDING: not yet; BY_EYE: WaziPOS looked). */
export interface IdNumberCheck {
    status: '' | 'MATCH' | 'MISMATCH' | 'UNREADABLE' | 'PENDING' | 'BY_EYE';
    read: string | null;
}

export interface MyIdentity {
    /** False: no register check; the number and its photos identify the person. */
    iprs_on?: boolean;
    checked_with_iprs?: boolean;
    number_check?: IdNumberCheck | null;
    status: 'VERIFIED' | 'PASSPORT' | 'UNVERIFIED';
    /** Signed up with Google / Facebook (email only). */
    social: boolean;
    registration_method: string | null;
    /** What is still needed, in order ([] = through the gate). */
    missing: IdentityStep[];
    phone: string | null;
    phone_verified: boolean;
    identifier_type: 'NationalId' | 'Passport' | null;
    identifier_number: string | null;
    /** Official names from IPRS once verified. */
    names: string;
    first_name: string | null;
    middle_name: string | null;
    last_name: string | null;
    gender: string | null;
    date_of_birth: string | null;
    verified_at: string | null;
    /** Photos of the ID on file (URLs). */
    id_photos?: { front: string | null; back: string | null };
    /** e.g. "We sent a code to your phone". */
    note?: string | null;
}

/** What a person's profile still lacks (sketch profiles: email-only Google / Facebook sign-ups). */
export interface ProfileGaps {
    sketch: boolean;
    complete: boolean;
    gaps: { key: 'names' | 'phone' | 'phone_confirmed' | 'email' | 'email_confirmed'; label: string }[];
    first_name: string;
    middle_name: string;
    last_name: string;
    /** Names came from the verified ID (IPRS): not editable. */
    names_locked: boolean;
}

export interface SellerReadiness {
    profile?: ProfileGaps;
    ready: boolean;
    identity?: MyIdentity;
    missing: SellerRequirement[];
    /** A business also needs a confirmed (real) email: create_my_business refuses without it. */
    email_confirmed?: boolean;
    has_email?: boolean;
    phone: string | null;
    identifier_type: 'NationalId' | 'Passport' | null;
    identifier_number: string | null;
    document_url: string | null;
    consent_status: string;
    /** Every business the user owns; `current` is the one they're working in. */
    businesses: { id: string; title: string; entity_type: string; type_label: string; town: string | null; current: boolean; has_location: boolean; approval?: 'SETUP' | 'PENDING' | 'APPROVED' | 'REJECTED' | null }[];
    business_types: { value: string; label: string }[];
    consent_note?: string | null;
}

export interface SellerProfileInput {
    phone: string;
    identifier_type: 'NationalId' | 'Passport';
    identifier_number: string;
}

export interface MyBusinessInput {
    /** Optional: where the business is paid (components/payouts/EntityPayoutFields). */
    payout_account?: Record<string, string>;
    /** Open the business's own collection wallet (optional for shops, restaurants, hotels…). */
    collection_wallet?: boolean;
    /** The owner's mobile-money number for it (payout OTPs go there); default: their phone. */
    collection_wallet_phone?: string;
    title: string;
    entity_type: string;
    /** Saccos: what it does, at least one (utils/saccoActivities). */
    sacco?: { activities: string[] };
    town: string;
    road: string;
    building: string;
    description?: string;
    /** Required for shops, groceries, wholesalers, restaurants and hotels (utils/entityLocation); else optional. */
    latitude: number | null;
    longitude: number | null;
    /** Optional: legal form, registration number, KRA PIN (components/taxes/TaxIdentityFields). */
    tax?: { legal_form?: string; registration_number?: string; kra_pin?: string };
}

const ENDPOINT = '/authentication/users';

export default {
    getReadiness: (): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action: 'GetSellerReadiness' }),
    /** Sketch profiles: replace the placeholder name (not once the ID is verified). */
    updateMyNames: (names: { first_name: string; middle_name?: string; last_name: string }): Promise<ApiResponse<any>> =>
        client.post(ENDPOINT, { action: 'UpdateMyNames', ...names }),
    completeProfile: (input: SellerProfileInput, document: PickedImage | null): Promise<ApiResponse<any>> => {
        if (!document) return client.post(ENDPOINT, { action: 'CompleteSellerProfile', ...input });
        const form = new FormData();
        form.append('action', 'CompleteSellerProfile');
        for (const [k, v] of Object.entries(input)) form.append(k, String(v));
        appendToFormData(form, 'document', document);
        return multipartClient.post(ENDPOINT, form);
    },
    createBusiness: (details: MyBusinessInput): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action: 'CreateMyBusiness', entity_details: details }),
    /** Where the identity gate stands (reply key: identity). */
    getIdentity: (): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action: 'GetMyIdentity' }),
    /** Phone + ID or passport number and photos (front = a passport's photo page). A new phone gets an SMS code (reply key: identity). */
    completeIdentity: (
        phone: string,
        id_number: string,
        photos: { front?: PickedImage | null; back?: PickedImage | null } = {},
        identifier_type: 'NationalId' | 'Passport' = 'NationalId',
    ): Promise<ApiResponse<any>> => {
        // Both sides of the ID are required unless already on file for this ID number.
        if (!photos.front && !photos.back) return client.post(ENDPOINT, { action: 'CompleteMyIdentity', phone, id_number, identifier_type });
        const form = new FormData();
        form.append('action', 'CompleteMyIdentity');
        form.append('phone', phone);
        form.append('id_number', id_number);
        form.append('identifier_type', identifier_type);
        if (photos.front) appendToFormData(form, 'id_front', photos.front);
        if (photos.back) appendToFormData(form, 'id_back', photos.back);
        return multipartClient.post(ENDPOINT, form);
    },
};
