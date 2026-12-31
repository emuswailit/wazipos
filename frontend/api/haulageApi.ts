// api/haulageApi.ts
//
// Pickups and lorries for hire (backend haulage/views.py):
//   /haulage/owner      registering; every action answers with the owner's whole state
//   /haulage/customer   post a request, compare quotes, follow the job, pay
//   /haulage/work       an approved owner: check in, requests near them, quotes, jobs
//   /haulage/admin      WaziPOS admins

import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';
import type { TokenExpiry } from './aiConsoleApi';
import type { LatLng, Place } from './ridesApi';
import type { MyIdentity } from './sellerOnboardingApi';

import client from './client';
import multipartClient from './multipartClient';

export const GOODS_TYPES = ['Pickup', 'Van', 'Lorry', 'Tipper', 'Trailer'] as const;
export type GoodsType = (typeof GOODS_TYPES)[number];
export const isGoodsType = (t?: string | null): t is GoodsType => (GOODS_TYPES as readonly string[]).includes(String(t ?? ''));

/** Registered on their own by their owners, like goods vehicles, but they carry passengers. Never bodabodas: those are under a sacco. */
export const PASSENGER_TYPES = ['Matatu', 'Shuttle', 'Bus'] as const;
export type PassengerType = (typeof PASSENGER_TYPES)[number];
export type VehicleKind = GoodsType | PassengerType;

/** The most each kind carries, in tonnes, and the loads people usually mean. Mirrors backend transport/utils/goods_vehicles.py. */
export const LOADS: Record<GoodsType, { most: number; usual: string[] }> = {
    Pickup: { most: 5, usual: ['1', '1.5', '2'] },
    Van: { most: 5, usual: ['1', '1.5', '3'] },
    Lorry: { most: 30, usual: ['3', '5', '7', '10', '15'] },
    Tipper: { most: 35, usual: ['7', '10', '18', '25'] },
    Trailer: { most: 40, usual: ['28', '30'] },
};

/** Why this load can't be right, or null. */
export function loadProblem(type: GoodsType, raw: string): 'number' | 'heavy' | null {
    const n = Number(String(raw).trim().replace(',', '.'));
    if (!raw.trim() || !Number.isFinite(n) || n <= 0) return 'number';
    return n > LOADS[type].most ? 'heavy' : null;
}

export type CheckStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';

export type CrewRole = 'DRIVER' | 'CONDUCTOR';
export interface MatatuCrew {
    id: string;
    name: string;
    phone: string | null;
    role: CrewRole;
}

export interface HaulVehicle {
    id: string;
    registration: string;
    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    // vehicle_type: GoodsType;
    vehicle_type: VehicleKind;
    vehicle_make: string | null;
    vehicle_model: string | null;
    tonnage: string | null;
    photo: string | null;
    is_active: boolean;
    /** A matatu, shuttle or bus: the fields down to sacco_request are only there then. */
    passenger: boolean;
    seats?: number;
    /** The sacco or company it is licensed under, as the owner typed it. */
    licensed_operator?: string;
    wallet?: { open: boolean; account_number: string | null };
    takes_payments?: boolean;
    crew?: MatatuCrew[];
    /** The sacco that took it in: its admins manage it from then on. */
    sacco?: { id: string; title: string } | null;
    sacco_request?: { id: string; sacco: string; status: 'PENDING' | 'DECLINED'; reason: string | null; created: string } | null;
    /** WaziPOS's check of the vehicle and its logbook. */
    status: CheckStatus;
    reason: string | null;
    submitted_at: string | null;
    logbook_name?: string;
    has_logbook?: boolean;
    /** A link to the private copy, good for 30 minutes. */
    logbook?: string | null;
}

export interface AdminHaulVehicle extends HaulVehicle {
    /** The name on the logbook is the owner's own. Another name (a bank) is allowed, only shown. */
    logbook_is_owner: boolean;
    owner?: string;
    owner_phone?: string | null;
}

/** WaziPOS admins: a person who registered, with the ID photos and every vehicle. */
export interface AdminHaulOwner {
    id: string;
    name: string;
    phone: string | null;
    id_number: string | null;
    business: string | null;
    status: CheckStatus;
    reason: string | null;
    submissions: number;
    submitted_at: string | null;
    parks_at: string;
    location: { latitude: number; longitude: number } | null;
    id_front: string | null;
    id_back: string | null;
    missing: string[];
    vehicles: AdminHaulVehicle[];
}

export interface MyHaulage {
    registered: boolean;
    /** The owner's business that keeps the vehicles. null = none: the owner's own wallet is paid. */
    business: { id: string; title: string } | null;
    /** They now work in a business of their own: the vehicles can move there. */
    can_move_to: { id: string; title: string } | null;
    identity: MyIdentity;
    steps: { key: 'identity' | 'vehicle' | 'logbook' | 'place'; label: string; done: boolean; detail: string }[];
    can_submit: boolean;
    status: 'NEW' | CheckStatus;
    reason: string | null;
    submitted_at: string | null;
    parks_at: string;
    vehicles: HaulVehicle[];
    /** Matatus other owners added this person to. */
    crew_on: { vehicle: string; registration: string; role: CrewRole; owner: string }[];
    wallet: { status: 'OPEN' | 'PENDING' | 'SUSPENDED'; account: string | null; note: string | null } | null;
}

export interface VehicleInput {
    vehicle?: string;
    registration?: string;
    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    // vehicle_type: GoodsType;
    // vehicle_make: string;
    // vehicle_model: string;
    // tonnage: string;
    // END REPLACED
    vehicle_type: VehicleKind;
    vehicle_make: string;
    vehicle_model: string;
    tonnage?: string;
    seats?: string;
    licensed_operator?: string;
    /** Ask this sacco to take the matatu in. */
    sacco?: string;
    logbook_name: string;
}

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

function answer<T>(res: any, key: string, fallback: string): Answer<T> {
    const d = res?.data;
    if (res?.ok && String(d?.response_code) === '0') return { ok: true, data: d[key] as T };
    const errors = Array.isArray(d?.errors) ? d.errors.map(String) : [];
    const offline = res?.problem === 'NETWORK_ERROR' || !res;
    return { ok: false, error: errors.join('\n') || d?.response_message || (offline ? 'Could not reach the server.' : fallback), code: d?.code };
}

/* ------------------------------------------------------------ hiring and working */

export type HaulKind = 'MOVE' | 'GOODS' | 'SAND' | 'STONES' | 'OTHER';
export type HaulStatus = 'OPEN' | 'CONFIRMED' | 'ON_WAY' | 'ARRIVED' | 'LOADED' | 'DELIVERED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
export type HaulMethod = 'WALLET' | 'MOBILE' | 'CASH';
export type HaulSize = 'SMALL' | 'LIGHT' | 'MEDIUM' | 'HEAVY';
/** Sand and stones: the owner knows where to load. */
export const isMaterial = (k: HaulKind | null) => k === 'SAND' || k === 'STONES';

export interface HaulRow {
    id: string;
    code: string;
    status: HaulStatus;
    kind: HaulKind;
    what: string;
    origin: string;
    destination: string;
    /** null = now. */
    date: string | null;
    price: number | null;
    created: string;
    /** The customer's own open request: quotes in so far. */
    quotes?: number;
}
export interface OfferRow extends HaulRow {
    km_away: number;
    my_price: number | null;
}
export interface HiredVehicle {
    id: string;
    vehicle_type: GoodsType;
    vehicle_make: string | null;
    vehicle_model: string | null;
    tonnage: string | null;
    photo: string | null;
    registration?: string;
    /** For the owner: what a job with it costs them. 0 while tokens are off. */
    tokens?: number;
}
export interface HaulQuote {
    id: string;
    total: number;
    transport: number;
    material: number;
    trips: number;
    includes: string;
    comes: string;
    km_away: number | null;
    has_permit: boolean;
    status: string;
    owner: { name: string; rating: number | null; ratings: number; jobs: number };
    vehicle: HiredVehicle;
}
export interface HaulPayment {
    id: string;
    method: HaulMethod;
    status: 'AWAITING_OTP' | 'PENDING' | 'SUCCESS' | 'FAILED';
    amount: number;
    message: string;
    reference: string;
}
/** One request. The middle part is there once a quote is picked. */
export interface HaulJob extends Omit<HaulRow, 'origin' | 'destination' | 'quotes'> {
    size: HaulSize;
    trips: number;
    helpers: number;
    floors: number;
    origin: Place | null;
    destination: Place;
    km: number | null;
    is_estimate: boolean;
    guide: number | null;
    photos: string[];
    closes_at: string;
    is_demo: boolean;
    questions: { id: string; question: string; answer: string }[];

    new_price?: number | null;
    new_price_reason?: string;
    plate?: string;
    vehicle?: HiredVehicle | null;
    route?: string;
    method?: HaulMethod;
    comes?: string;
    includes?: string;
    position?: LatLng | null;
    seen_seconds?: number | null;
    km_left?: number | null;
    minutes_left?: number | null;
    arrived_at?: string | null;
    completed_at?: string | null;
    cleared?: boolean;
    payment?: HaulPayment | null;
    cancelled_by?: string;
    cancel_reason?: string;
    my_rating?: { stars: number; comment: string } | null;
}
/** The business's order a request is for (backend services/orders.py). The owner sees who it is for once picked. */
export interface HaulOrder {
    reference: string;
    weight_kg: number;
    business?: string;
    recipient?: string;
    recipient_phone?: string;
    delivery_fee?: number;
    /** The business's wallet payment is on its way. */
    paying?: boolean;
}
/** A request filled in from an order (OrderLoad). */
export interface OrderLoad {
    shipment: string;
    reference: string;
    weight_kg: number;
    size: HaulSize;
    origin: Place | null;
    destination: Place | null;
    delivery_fee: number;
}
/** An approved owner's vehicle a business can invite (backend services/vendors.py). */
export interface VendorVehicle extends HiredVehicle {
    name: string;
    parks_at: string;
    km_away: number | null;
    on_duty: boolean;
    rating: number | null;
    ratings: number;
    jobs: number;
    invited: boolean;
    on_team: boolean;
}
export interface CustomerJob extends HaulJob {
    order?: HaulOrder | null;
    quotes?: HaulQuote[];
    owner?: { name: string; phone: string | null; rating: number | null; jobs: number };
    start_code?: string | null;
    can_pay_wallet?: boolean;
}
export interface OwnerJob extends HaulJob {
    order?: HaulOrder | null;
    customer: { name: string; phone: string | null };
    km_away?: number;
    my_quote?: HaulQuote | null;
    others?: number;
    vehicles?: HiredVehicle[];
}
export interface HireHome {
    open: boolean;
    testing: boolean;
    search: boolean;
    phone: string | null;
    has_wallet: boolean;
    sizes: { key: HaulSize; up_to: number }[];
    live: HaulRow[];
    past: HaulRow[];
}
export interface WorkHome {
    open: boolean;
    blocked: string | null;
    on_duty: boolean;
    since: string | null;
    duty_vehicle: string | null;
    busy: boolean;
    rating: number | null;
    done: number;
    has_place: boolean;
    requests: OfferRow[];
    jobs: HaulRow[];
    past: HaulRow[];
    tokens: { balance: string; per_job: number; enough: boolean; jobs_left: number; free: number; expiry?: TokenExpiry } | null;
    search_km: number;
}

const ask = async <T>(door: string, action: string, data: Record<string, any> = {}, fallback = 'Something went wrong. Try again.') =>
    answer<T>(await client.post(`/haulage/${door}`, { action, ...data }).catch(() => null), 'data', fallback);
export const hire = <T = CustomerJob>(action: string, data?: Record<string, any>) => ask<T>('customer', action, data);
export const work = <T = OwnerJob>(action: string, data?: Record<string, any>) => ask<T>('work', action, data);
/** A business's admins: owners near it, and inviting them to its delivery team. */
export const haulVendor = <T = any>(action: string, data?: Record<string, any>) => ask<T>('vendor', action, data);
export const haulAdmin = <T = any>(action: string, data?: Record<string, any>) => ask<T>('admin', action, data);

export async function addLoadPhoto(request: string, photo: PickedImage) {
    const form = new FormData();
    form.append('action', 'AddPhoto');
    form.append('request', request);
    appendToFormData(form, 'photo', photo);
    return answer<CustomerJob>(await multipartClient.post('/haulage/customer', form, { timeout: 90000 }).catch(() => null), 'data', 'The photo was not saved.');
}

const owner = async (action: string, data: Record<string, any> = {}) =>
    answer<MyHaulage>(await client.post('/haulage/owner', { action, ...data }).catch(() => null), 'haulage', 'Not saved. Try again.');
const admin = async <T>(action: string, data: Record<string, any> = {}) =>
    answer<T>(await client.post('/haulage/admin', { action, ...data }).catch(() => null), 'data', 'Could not load this.');

export default {
    mine: () => owner('GetMyHaulage'),
    saveVehicle: async (input: VehicleInput, files: { photo?: PickedImage | null; logbook?: PickedImage | null }) => {
        const form = new FormData();
        form.append('action', 'SaveVehicle');
        for (const [k, v] of Object.entries(input)) if (v !== undefined) form.append(k, String(v));
        if (files.photo) appendToFormData(form, 'photo', files.photo);
        if (files.logbook) appendToFormData(form, 'logbook', files.logbook);
        return answer<MyHaulage>(await multipartClient.post('/haulage/owner', form, { timeout: 90000 }).catch(() => null), 'haulage', 'The vehicle was not saved.');
    },
    setActive: (vehicle: string, on: boolean) => owner('SetVehicleActive', { vehicle, on }),
    savePlace: (parks_at: string, at: { latitude: number; longitude: number } | null) => owner('SavePlace', { parks_at, ...(at ?? {}) }),
    submit: () => owner('Submit'),
    useMyBusiness: () => owner('UseMyBusiness'),
    // matatus
    addCrew: (vehicle: string, phone: string, role: CrewRole) => owner('AddCrew', { vehicle, phone, role }),
    removeCrew: (vehicle: string, person: string) => owner('RemoveCrew', { vehicle, person }),
    leaveCrew: (vehicle: string) => owner('LeaveCrew', { vehicle }),
    findSaccos: async (q: string) => answer<{ id: string; title: string }[]>(await client.post('/haulage/owner', { action: 'FindSaccos', q }).catch(() => null), 'saccos', 'Could not load this.'),
    askToJoin: (vehicle: string, sacco: string) => owner('AskToJoin', { vehicle, sacco }),
    cancelJoin: (vehicle: string) => owner('CancelJoin', { vehicle }),
    adminOwners: (status: CheckStatus, q = '') =>
        admin<{ results: AdminHaulOwner[]; counts: Record<string, number>; vehicles_waiting: number }>('Owners', { status, q }),
    decideOwner: (id: string, approve: boolean, reason = '') => admin<{ status: CheckStatus }>('DecideOwner', { owner: id, approve, reason }),
    adminVehicles: (status: CheckStatus, q = '') =>
        admin<{ results: AdminHaulVehicle[]; counts: Record<string, number> }>('Vehicles', { status, q }),
    decideVehicle: (vehicle: string, approve: boolean, reason = '') => admin<{ status: CheckStatus }>('DecideVehicle', { vehicle, approve, reason }),
};
