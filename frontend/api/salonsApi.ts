// api/salonsApi.ts
//
// Barbershops & salons (backend salons/services.py), POST /salons/ {action}.
// Clients: find a barber / salon, pick services, see free slots, book, move or
//   cancel a visit, pay the bill by mobile money (into the WaziPOS collection
//   account; WaziPOS pays the business's payout account).
// Staff (entity type Barbershop / Salon): the day's book, services with how long
//   each takes, hours and chairs, stylists, consumables stock, and one bill per
//   visit (services + products) — or a product-only counter sale.

import type { ApiResponse } from 'apisauce';

import client from './client';

export type AppointmentStatus = 'BOOKED' | 'CONFIRMED' | 'IN_SERVICE' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
type Tone = 'info' | 'warning' | 'success' | 'danger' | 'violet' | 'primary' | 'neutral';

export const APPOINTMENT_META: Record<string, { label: string; tone: Tone }> = {
    BOOKED: { label: 'New', tone: 'info' },
    CONFIRMED: { label: 'Confirmed', tone: 'primary' },
    IN_SERVICE: { label: 'In the chair', tone: 'violet' },
    COMPLETED: { label: 'Done', tone: 'success' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
    NO_SHOW: { label: 'No show', tone: 'neutral' },
};

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Kinds of bookable-service business (backend salons/services.SALON_TYPES). */
export type SalonKind = 'BARBERSHOP' | 'SALON' | 'GARAGE' | 'CARWASH' | 'BEAUTY' | 'MOTOR';
export const VEHICLE_TYPES = ['Garage', 'CarWash'];
export const isVehicleType = (t?: string | null) => !!t && VEHICLE_TYPES.includes(t);

/** The words each kind of business uses for the same things. */
export function salonTerms(entityType?: string | null) {
    switch (entityType) {
        case 'Garage':
            return { business: 'Garage', seat: 'Bay', seats: 'Bays', seatsHint: 'Service bays / lifts', attendant: 'Mechanic', attendants: 'Mechanics', inService: 'In the bay', icon: 'construct' as const, stock: 'Parts & supplies', vehicle: true };
        case 'CarWash':
            return { business: 'Car wash', seat: 'Bay', seats: 'Wash bays', seatsHint: 'Cars washed at once', attendant: 'Washer', attendants: 'Washers', inService: 'Being washed', icon: 'car' as const, stock: 'Supplies', vehicle: true };
        case 'Barbershop':
            return { business: 'Barbershop', seat: 'Chair', seats: 'Chairs', seatsHint: 'Clients served at once', attendant: 'Barber', attendants: 'Barbers', inService: 'In the chair', icon: 'cut' as const, stock: 'Consumables', vehicle: false };
        default:
            return { business: 'Salon', seat: 'Chair', seats: 'Chairs / stations', seatsHint: 'Clients served at once', attendant: 'Stylist', attendants: 'Stylists', inService: 'In the chair', icon: 'sparkles' as const, stock: 'Consumables', vehicle: false };
    }
}

export interface SalonSummaryRow {
    id: string;
    title: string;
    entity_type: 'Barbershop' | 'Salon' | 'Garage' | 'CarWash' | string;
    town: string | null;
    road: string | null;
    building: string | null;
    phone: string | null;
    latitude: number | null;
    longitude: number | null;
    distance_km: number | null;
    services: number;
    price_from: string | null;
    books_online: boolean;
}

export interface SalonSettings {
    opens_at: string;
    closes_at: string;
    open_days: number[];
    slot_minutes: number;
    /** Seats / chairs: clients at once never exceed this. */
    chairs: number;
    /** Attendants on duty when no stylists are listed by name. */
    attendants: number;
    /** Clean-up time kept free after each client. */
    buffer_minutes: number;
    break_starts: string | null;
    break_ends: string | null;
    /** Different hours on some days: { "5": { opens, closes } } (Monday = 0). */
    day_hours: Record<string, { opens: string; closes: string }>;
    min_notice_minutes: number;
    max_days_ahead: number;
    accepts_online_booking: boolean;
    about: string | null;
}

export interface SalonServiceItem {
    id: string;
    title: string;
    category: string | null;
    description: string | null;
    price: string;
    duration_minutes: number;
    is_available: boolean;
}

export interface Stylist {
    id: string;
    name: string;
    specialties: string | null;
    is_active: boolean;
    phone?: string | null;
    /** Their usual chair (1..chairs). */
    chair?: number | null;
    work_days?: number[];
    shift_starts?: string | null;
    shift_ends?: string | null;
    /** Services they do; empty = all. */
    services?: string[];
    /** The employee (WaziPOS user) this is — needed to pay them commission. */
    user?: string | null;
    /** Share of the services on bills they attend to, paid to their own payout account. */
    commission_pct?: string;
}

/** The business's employees, to link to a stylist / mechanic / washer. */
export interface TeamMember {
    user: string;
    name: string;
    phone: string | null;
    has_payout_account: boolean;
}

export interface SalonProduct {
    id: string;
    title: string;
    product: string | null;
    bar_code: string | null;
    unit: string;
    cost: string;
    price: string;
    stock: string;
    reorder_level: string;
    is_low: boolean;
    sells_retail: boolean;
    is_available: boolean;
    expiry_date: string | null;
    stock_value: string;
}

export interface SalonPage {
    salon: { id: string; title: string; entity_type: string; town: string | null; road: string | null; building: string | null; phone: string | null };
    settings: SalonSettings;
    services: SalonServiceItem[];
    stylists: Stylist[];
    products: SalonProduct[];
}

export interface InvoiceLine {
    id: string;
    kind: 'SERVICE' | 'PRODUCT';
    title: string;
    quantity: string;
    unit_price: string;
    amount: string;
    is_void: boolean;
    service: string | null;
    product: string | null;
}

export interface SalonInvoice {
    id: string;
    reference: string;
    status: 'OPEN' | 'PAID' | 'CANCELLED';
    salon: string;
    salon_title: string | null;
    appointment: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    lines: InvoiceLine[];
    services_total: string;
    products_total: string;
    total: string;
    paid: string;
    amount_due: string;
    is_paid: boolean;
    last_payment: { reference: string; status: string; description: string } | null;
    created: string | null;
    paid_at: string | null;
}

export interface Appointment {
    id: string;
    reference: string;
    status: AppointmentStatus;
    status_label: string;
    salon: string;
    salon_title: string | null;
    salon_type: string | null;
    salon_phone: string | null;
    customer_name: string;
    customer_phone: string | null;
    stylist: Stylist | null;
    /** The seat (or bay) given at booking. */
    chair?: number | null;
    /** Garages and car washes: the vehicle. */
    vehicle_reg?: string | null;
    vehicle_desc?: string | null;
    starts_at: string;
    ends_at: string;
    duration_minutes: number;
    services: { id: string | null; title: string; price: string; duration_minutes: number }[];
    origin: 'CUSTOMER' | 'STAFF';
    notes: string | null;
    reschedule_count: number;
    can_reschedule: boolean;
    invoice: SalonInvoice | null;
    created: string | null;
}

export interface FreeSlots {
    date: string;
    duration_minutes: number;
    price: string;
    slots: { starts_at: string; ends_at: string }[];
}

export interface SalonDaySummary {
    today: string;
    appointments_today: number;
    waiting: number;
    in_service: number;
    to_confirm: number;
    takings_today: string;
    open_bills: number;
    low_stock: number;
}

const ENDPOINT = '/salons/';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(ENDPOINT, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorText = (res: any, fallback: string) => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.join(' ');
    if (res?.problem === 'NETWORK_ERROR') return 'No connection — check your internet and try again.';
    return res?.data?.response_message || res?.data?.detail || res?.problem || fallback;
};

export const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const minutesLabel = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const draftId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const salonsApi = {
    // clients
    find: (kind?: SalonKind, q?: string, latitude?: number, longitude?: number) => call('FindSalons', { kind, q, latitude, longitude }),
    page: (salon: string) => call('SalonPage', { salon }),
    freeSlots: (salon: string, date: string, services: string[], stylist?: string | null, appointment?: string) =>
        call('FreeSlots', { salon, date, services, stylist: stylist || undefined, appointment }),
    book: (input: { salon?: string; services: string[]; starts_at: string; stylist?: string | null; notes?: string; customer_name?: string; customer_phone?: string; vehicle_reg?: string; vehicle_desc?: string; draft_id: string }) =>
        call('BookAppointment', { ...input, stylist: input.stylist || undefined }),
    reschedule: (appointment: string, starts_at: string, stylist?: string | null) =>
        call('RescheduleAppointment', { appointment, starts_at, ...(stylist !== undefined ? { stylist: stylist || '' } : {}) }),
    cancel: (appointment: string) => call('CancelAppointment', { appointment }),
    mine: () => call('MyAppointments'),
    pay: (invoice: string, mobile_money_phone: string) => call('PayInvoice', { invoice, mobile_money_phone }),
    refreshPayment: (reference: string) => call('RefreshSalonPayment', { reference }),

    // staff
    summary: () => call('SalonSummary'),
    setup: () => call('SalonSetup'),
    saveSettings: (s: Partial<SalonSettings>) => call('SaveSalonSettings', s),
    saveService: (s: Record<string, any>) => call('SaveSalonService', s),
    saveStylist: (s: Record<string, any>) => call('SaveStylist', s),
    appointments: (scope: 'day' | 'upcoming' | 'done', date?: string) => call('Appointments', { scope, date }),
    updateAppointment: (appointment: string, status: AppointmentStatus) => call('UpdateAppointment', { appointment, status }),
    products: () => call('Products'),
    saveProduct: (p: Record<string, any>) => call('SaveProduct', p),
    receiveProduct: (product: string, quantity: string, cost?: string, supplier?: string) => call('ReceiveProduct', { product, quantity, cost, supplier, draft_id: draftId() }),
    countProduct: (product: string, counted: string) => call('CountProduct', { product, counted, draft_id: draftId() }),
    useProduct: (product: string, quantity: string, reason?: string) => call('UseProduct', { product, quantity, reason, draft_id: draftId() }),
    wasteProduct: (product: string, quantity: string, reason?: string) => call('WasteProduct', { product, quantity, reason, draft_id: draftId() }),
    invoices: (scope: 'open' | 'paid' | 'all' = 'open') => call('Invoices', { scope }),
    newSale: (items: { product: string; quantity: number }[], customer_name?: string, customer_phone?: string) =>
        call('NewSale', { items, customer_name, customer_phone, draft_id: draftId() }),
    addProductLine: (invoice: string, product: string, quantity: number) => call('AddInvoiceLine', { invoice, product, quantity }),
    addServiceLine: (invoice: string, service: string) => call('AddInvoiceLine', { invoice, service }),
    voidLine: (line: string) => call('VoidInvoiceLine', { line }),
    recordPayment: (invoice: string, payment_method?: string | null) => call('RecordSalonPayment', { invoice, payment_method }),
};

export default salonsApi;
