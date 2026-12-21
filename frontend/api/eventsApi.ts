// api/eventsApi.ts
//
// Events organisers (entity type EventOrganizer) — POST /events. Backend: events/services.py.
//   Events / EventDetail / SaveEvent / SaveParticipant / RemoveParticipant /
//   ImportParticipants (rows read from Excel / CSV in the app) / CheckIn / CheckOut / RetryStipends
// Check-in by national ID, passport or phone issues a QR coupon; scanning it checks out.
// A pinned venue makes both happen at the venue: the desk device's GPS is sent and checked.
// Events with a stipend pay it at check-out from the organiser's business wallet.

import { ApiResponse } from 'apisauce';

import client from './client';

export type EventStatus = 'UPCOMING' | 'LIVE' | 'ENDED' | 'CANCELLED';
export type StipendStatus = 'NONE' | 'REQUESTED' | 'PAID' | 'FAILED' | 'INSUFFICIENT_FUNDS' | 'NO_WALLET' | 'NO_PHONE';

export interface OrgEvent {
    id: string;
    title: string;
    description: string | null;
    venue: string | null;
    starts_at: string;
    ends_at: string;
    stipend_amount: string;
    is_active: boolean;
    status: EventStatus;
    participants: number;
    checked_in: number;
    checked_out: number;
    stipends_paid: number;
    stipends_waiting: number;
    /** Venue pin: when set, check-in / check-out must be done within geofence_m of it. */
    latitude: number | null;
    longitude: number | null;
    geofence_m: number;
    has_location: boolean;
}

/** The desk device's GPS fix, sent with check-in / check-out. */
export interface DeviceFix {
    latitude: number;
    longitude: number;
    accuracy?: number;
}

export interface Participant {
    id: string;
    event: string;
    event_title: string;
    first_name: string;
    middle_name: string | null;
    last_name: string;
    name: string;
    gender: string | null;
    id_type: 'NationalId' | 'Passport' | null;
    id_number: string | null;
    phone: string | null;
    email: string | null;
    checked_in_at: string | null;
    checked_out_at: string | null;
    /** Metres from the venue pin when checked in / out (null: event not pinned). */
    check_in_distance_m: number | null;
    check_out_distance_m: number | null;
    coupon_code: string | null;
    /** What the QR holds: the coupon code and the masked phone, e.g. "EV-7KQ2M9XA|0712***678". */
    coupon_qr: string | null;
    /** Phone with digits hidden, e.g. 0712***678 (for slips). */
    phone_masked: string | null;
    stipend_status: StipendStatus;
    stipend_label: string;
    stipend_note: string | null;
    /** PNG data URI of the coupon's QR code (check-in replies only). */
    qr?: string;
}

export interface EventDetail {
    event: OrgEvent;
    is_admin: boolean;
    wallet: { open: boolean; account_number?: string; available: string | null };
    participants: Participant[];
}

export interface ParticipantInput {
    participant?: string;
    first_name: string;
    middle_name?: string;
    last_name: string;
    gender?: string;
    id_type?: 'NationalId' | 'Passport' | '';
    id_number?: string;
    phone?: string;
    email?: string;
}

export interface ImportResult {
    created: number;
    updated: number;
    skipped: number;
    problems: { row: number; error: string }[];
    event: OrgEvent;
}

const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post('/events/', { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    list: (when?: 'UPCOMING' | 'PAST') => call('Events', when ? { when } : {}),
    detail: (event: string, q?: string, state?: string) => call('EventDetail', { event, ...(q ? { q } : {}), ...(state ? { state } : {}) }),
    saveEvent: (input: { event?: string; title: string; starts_at: string; ends_at: string; venue?: string; description?: string; stipend_amount?: string; is_active?: boolean; latitude?: number; longitude?: number; clear_location?: boolean; geofence_m?: number }) =>
        call('SaveEvent', input),
    saveParticipant: (event: string, input: ParticipantInput) => call('SaveParticipant', { event, ...input }),
    removeParticipant: (event: string, participant: string) => call('RemoveParticipant', { event, participant }),
    importParticipants: (event: string, rows: Record<string, any>[]) => call('ImportParticipants', { event, rows }),
    /** query: national ID, passport or phone. event optional (default: events running now). */
    checkIn: (input: { query?: string; event?: string; participant?: string }, at?: DeviceFix | null) => call('CheckIn', { ...input, ...(at ?? {}) }),
    checkOut: (code: string, at?: DeviceFix | null) => call('CheckOut', { code, ...(at ?? {}) }),
    /** Pin (or clear) the venue later. */
    setLocation: (event: string, pin: { latitude: number; longitude: number } | null, geofence_m?: number) =>
        call('SetEventLocation', { event, ...(pin ?? { clear_location: true }), ...(geofence_m ? { geofence_m } : {}) }),
    retryStipends: (event: string) => call('RetryStipends', { event }),
};
