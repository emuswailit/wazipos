// api/ridesApi.ts
//
// Hailing a bodaboda: backend rides/views.py. POST /rides/<door> {action, ...}:
//   passenger  any signed-in user          rider  a boda rider's own desk
//   admin      WaziPOS platform admins     shared the public "share my trip" link
//   papers     the rider's licence, insurance and photo (multipart)
// Every answer is { response_code, response_message, data | errors, code }.

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';
import { API_BASE_URL } from '@/lib/images';
import type { TokenExpiry } from './aiConsoleApi';
import client from './client';
import multipartClient from './multipartClient';

export type LatLng = { latitude: number; longitude: number };
export type Place = LatLng & { name: string };
export type RideMethod = 'WALLET' | 'MOBILE' | 'CASH';
export type RideStatus = 'SEARCHING' | 'ACCEPTED' | 'ARRIVED' | 'ONGOING' | 'ENDED' | 'COMPLETED' | 'CANCELLED' | 'NO_RIDER';

export interface RidePayment {
    id: string;
    method: RideMethod;
    status: 'AWAITING_OTP' | 'PENDING' | 'SUCCESS' | 'FAILED';
    amount: string;
    message: string;
    paid_from: string;
    created: string;
    settled_at: string | null;
    is_extra: boolean;
    reference: string;
}

export interface Rates {
    base: string;
    per_km: string;
    minimum: string;
}

export interface Ride {
    id: string;
    code: string;
    status: RideStatus;
    status_label: string;
    pickup: Place;
    destination: Place;
    km: number;
    minutes: number;
    route: string;
    is_estimate: boolean;
    rates: Rates;
    fare: string;
    method: RideMethod;
    is_demo: boolean;
    plate: string;
    sacco: string | null;
    created: string;
    started_at: string | null;
    ended_at: string | null;
    completed_at: string | null;
    cancelled_by: string;
    cancel_reason: string;
    cleared: boolean;
    position?: (LatLng & { heading: number | null }) | null;
    seen_seconds?: number | null;
    km_left?: number;
    minutes_left?: number;
    // passenger
    start_code?: string | null;
    share_token?: string | null;
    rider?: { name: string; photo: string | null; rating: number | null; trips: number; phone: string | null } | null;
    search_seconds_left?: number;
    asked?: number;
    payment?: RidePayment | null;
    my_rating?: { stars: number; comment: string } | null;
    // rider
    passenger?: { name: string; rating: number | null; phone: string | null; position: LatLng | null };
}

export interface HailConfig {
    open: boolean;
    testing: boolean;
    search: boolean;
    demo: boolean;
    has_wallet: boolean;
    phone: string | null;
    emergency_number: string;
    rates: Rates;
    ride: Ride | null;
    is_rider: boolean;
    name: string;
}

export interface Quote {
    quote: string;
    fare: string;
    old_fare?: string;
    km: number;
    minutes: number;
    is_estimate: boolean;
    route: string;
    rates: Rates;
    destination: Place;
}

export interface TripRow {
    id: string;
    code: string;
    status: RideStatus;
    status_label: string;
    fare: string;
    km: number;
    pickup: string;
    destination: string;
    method: RideMethod;
    created: string;
    with: string | null;
    plate: string;
    rated: boolean;
}

export type Work = 'RIDES' | 'DELIVERIES' | 'BOTH';

export interface RideOffer {
    id: string;
    ride: string;
    fare: string;
    km_away: number;
    km: number;
    minutes: number;
    pickup: Place;
    destination: Place;
    method: RideMethod;
    passenger_rating: number | null;
    seconds_left: number;
}

export interface RiderProfile {
    id: string;
    status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
    status_label: string;
    status_reason: string;
    licence_number: string;
    licence_expiry: string | null;
    licence_photo: string | null;
    insurance_number: string;
    insurance_expiry: string | null;
    insurance_photo: string | null;
    photo: string | null;
    rating: number | null;
    rating_count: number;
    online: boolean;
    online_since: string | null;
    work: Work;
}

export interface RiderHome {
    is_rider: boolean;
    open: boolean;
    sacco: string | null;
    plate: string | null;
    profile: RiderProfile | null;
    missing: { code: string; text: string }[];
    offer: RideOffer | null;
    ride: Ride | null;
    unpaid: Ride[];
    today: { total: string; trips: number } | null;
    /** null while tokens are switched off. */
    tokens: { balance: string; per_ride: number; enough: boolean; rides_left: number; free: number; expiry?: TokenExpiry } | null;
}

export interface Earnings {
    week: number;
    from: string;
    to: string;
    days: { date: string; total: string; trips: number }[];
    total: string;
    trips: number;
    to_wallet: string;
    cash: string;
    acceptance: number | null;
    rating: number | null;
}

export type ReportKind = 'EMERGENCY' | 'SAFETY' | 'BEHAVIOUR' | 'FARE' | 'PAYMENT' | 'LOST_ITEM' | 'OTHER';

/** The answer's data, or why it was refused (code: what the app can react to). */
export type Answer<T> = { ok: true; data: T } | { ok: false; error: string; code: string };

const FALLBACK = "We couldn't reach WaziPOS. Check your connection and try again.";

function read<T>(res: any): Answer<T> {
    const body = res?.data;
    if (res?.ok && String(body?.response_code) === '0') return { ok: true, data: body.data as T };
    const e = Array.isArray(body?.errors) ? body.errors.filter(Boolean).join(' ') : '';
    return { ok: false, error: e || body?.response_message || body?.detail || FALLBACK, code: body?.code || (body ? '' : 'NETWORK') };
}

const ask = async <T>(door: string, action: string, data: Record<string, any> = {}): Promise<Answer<T>> => read<T>(await client.post(`/rides/${door}`, { action, ...data }));

export const passenger = <T = Ride>(action: string, data?: Record<string, any>) => ask<T>('passenger', action, data);
export const rider = <T = RiderHome>(action: string, data?: Record<string, any>) => ask<T>('rider', action, data);
export const ridesAdmin = <T = any>(action: string, data?: Record<string, any>) => ask<T>('admin', action, data);
export const sharedTrip = <T = any>(token: string) => ask<T>('shared', 'Trip', { token });

export async function savePapers(fields: Record<string, string>, photos: Record<string, PickedImage | null>): Promise<Answer<RiderHome>> {
    const form = new FormData();
    form.append('action', 'SavePapers');
    Object.entries(fields).forEach(([k, v]) => v && form.append(k, v));
    Object.entries(photos).forEach(([k, v]) => v && appendToFormData(form, k, v));
    return read<RiderHome>(await multipartClient.post('/rides/papers', form));
}

/** WaziPOS admins: read the number off a passport rider's photo page again, or from a clearer photo. */
export async function checkPassport<T>(riderId: string, photo?: PickedImage | null): Promise<Answer<T>> {
    if (!photo) return ridesAdmin<T>('CheckPassport', { rider: riderId });
    const form = new FormData();
    form.append('action', 'CheckPassport');
    form.append('rider', riderId);
    appendToFormData(form, 'photo_page', photo);
    return read<T>(await multipartClient.post('/rides/admin', form));
}

/** Rider photos and papers: signed links that expire, so they are used as they are. */
export const fileUrl = (path?: string | null) => (path ? (path.startsWith('http') ? path : `${API_BASE_URL}${path}`) : null);

export const shareUrl = (token: string) => `https://wazipos.co.ke/trip/${token}`;
