// api/transportApi.ts
//
// Transport operators (saccos, transport companies) and their crew: POST /transport/ticketing
// (backend transport/views.py). Who may call what is checked on the server first
// (transport/access.py): operator admins, active crew, or WaziPOS staff; ids must be the
// caller's own business's.
//   Console     GetTransportOverview, GetVehicleWallets, GetTowns {q}, GetCrewDesk
//   Routes      GetEntityRoutes, CreateOperationalRoute / UpdateOperationalRoute {route_details}
//   Fares       GetEntityDestinations, CreateDestination / UpdateDestination {destination_details}
//   Charges     GetEntityCharges, CreateCharge / UpdateCharge {charge_details}
//   Vehicles    GetEntityVehicles, CreateVehicle / UpdateVehicle {vehicle_details},
//               Attach / DetachVehiclePersonnel {attachment_details}, GetVehicleRegistrationFlags,
//               OpenVehicleCollectionAccount {vehicle}, OpenEntityCollectionAccount
//   Crew        GetSaccoPersonnel, UpdateSaccoPersonnel {sacco_personnel_details}
//               (people are added through Team -> Add a person)
//   Trips       GetEntityTrips {from_date, to_date}, CreateTrip / UpdateTrip {trip_details},
//               GetTripDetails {trip}
//   Takings     GetEntityTickets / GetEntityTicketPayments / GetEntityTicketPaymentSettlements
//               {from_date, to_date}, GetSaccoSubscriptionPayments
//   Dues        GetSaccoSubscriptions, CreateSaccoSubscription / UpdateSaccoSubscription
//               {subscription_details}
//   Intercity   GetAllJourneys / GetAllJourneyBookings / GetAllTransfers / GetAllTransferBookings
//               {from_date, to_date}, Create/UpdateJourney {journey_details}, Create/UpdateTransfer
//               {transfer_details}, GetEntityTransferPoints, Create/UpdateTransferPoint
//               {transfer_point_details}
//   Crew desk   CreateBatchedTickets, GetPaymentMethods, GetVehicleWalletBalance
//               {vehicle_registration}, VehicleCollectionTo{Mpesa,Airtel,Bank,Till,Paybill}
//               (two steps: AWAITING_OTP + otp_ref, then {otp_ref, otp}), GetMyBodaDues,
//               CreateVehicleSubscriptionPayment {vehicle, subscription} (same two steps)
// Lists come back paginated ({results}); an empty list may come back as response_code 1.

import client from './client';

export type TF = 'true' | 'false';

export interface Route {
    id: string;
    title: string;
    description: string | null;
    morning_peak_start: string | null;
    morning_peak_end: string | null;
    evening_peak_start: string | null;
    evening_peak_end: string | null;
    is_peak?: boolean;
}

export interface Charge {
    id: string;
    destination: string;
    destination_title?: string;
    title: string;
    price: string;
    description: string | null;
}

export interface Fare {
    id: string;
    route: string;
    route_title?: string;
    destination_from: string;
    destination_to: string;
    fare: string;
    fare_peak: string;
    fare_now?: string;
    description: string | null;
    charges?: Charge[];
}

export interface Vehicle {
    id: string;
    registration: string;
    title: string | null;
    description: string | null;
    vehicle_type: string | null;
    service_scope: 'INTRACITY' | 'INTERCITY' | string;
    seats: number;
    is_active: TF | string;
    administrator: string | null;
    administrator_title?: string | null;
    driver: string | null;
    driver_title?: string | null;
    conductor: string | null;
    conductor_title?: string | null;
    collector: string | null;
    collector_title?: string | null;
    routes: { id: string; title: string }[] | any[];
    sacco_subscriptions: any[];
}

export interface Personnel {
    id: string;
    user: string;
    first_name: string | null;
    last_name: string | null;
    phone: string | null;
    email: string | null;
    personnel_type: string;
    tenure: string;
    is_active: TF | string;
    basic_salary: string;
    house_allowance: string;
    hire_date: string | null;
    retire_date: string | null;
    administered_vehicles?: any;
    driven_vehicle?: any;
    conducted_vehicle?: any;
}

export interface Trip {
    id: string;
    vehicle: string;
    vehicle_registration: string | null;
    vehicle_seats?: number;
    route: string | null;
    route_title: string | null;
    departure_date: string;
    departure_time: string;
    expected_arrival_date: string | null;
    expected_arrival_time: string | null;
    is_active: TF | string;
    sold_seats?: any;
    all_seats?: any;
    trip_tickets?: Ticket[];
    created: string;
}

export interface Ticket {
    id: string;
    reference_number: string | null;
    first_name: string | null;
    last_name: string | null;
    passenger_phone: string | null;
    seat: string | null;
    fare: string;
    is_paid: string;
    route_title: string | null;
    destination_title: string | null;
    vehicle_registration: string | null;
    payment_method_title: string | null;
    owner_title: string | null;
    created: string;
}

export interface TicketPayment {
    id: string;
    reference_number: string | null;
    vehicle_title: string | null;
    trip_title: string | null;
    payment_method_title: string | null;
    amount: string;
    status: string;
    telco: string | null;
    msisdn?: string | null;
    is_settled: boolean;
    created: string;
}

export interface Settlement {
    id: string;
    reference_number: string | null;
    vehicle_title: string | null;
    administrator_title: string | null;
    account_from: string | null;
    account_to: string | null;
    amount: string;
    created: string;
}

export interface Subscription {
    id: string;
    title: string;
    description: string | null;
    principal_amount: string;
    interest_amount: string;
    repayment_amount: string;
    schedule: string | null;
    per_crew: TF | string;
    is_active: TF | string;
}

export interface SubscriptionPayment {
    id: string;
    vehicle: string;
    sacco_subscription_title: string | null;
    reference_number: string | null;
    status: string;
    amount: string;
    valid_from: string | null;
    valid_to: string | null;
    is_valid: boolean;
    created: string;
}

export interface TransferPoint {
    id: string;
    city: string;
    city_title: string | null;
    title: string;
    abbreviation: string | null;
    is_active: TF | string;
}

export interface Transfer {
    id: string;
    town: string;
    town_title: string | null;
    origin_transfer_point: string;
    origin_transfer_point_title: string | null;
    destination_transfer_point: string;
    destination_transfer_point_title: string | null;
    transfer_fare: string;
    transfer_date: string;
    reporting_time: string;
    departure_time: string;
    vehicle: string | null;
    vehicle_registration: string | null;
    driver: string | null;
    driver_title: string | null;
    official_pick_up_point: string | null;
    is_active: TF | string;
}

export interface Journey {
    id: string;
    origin_town: string | null;
    origin_town_title: string | null;
    destination_town: string | null;
    destination_town_title: string | null;
    journey_fare: string;
    departure_date: string;
    departure_time: string;
    reporting_time: string;
    expected_arrival_date: string | null;
    expected_arrival_time: string | null;
    vehicle: string | null;
    vehicle_registration: string | null;
    drivers: string[];
    conductors: string[];
    official_pick_up_point: string | null;
    available_seats?: any;
    sold_seats?: any;
    is_active: TF | string;
}

export interface Booking {
    id: string;
    first_name: string | null;
    last_name: string | null;
    passenger_phone: string | null;
    seat?: string | null;
    status: string | null;
    is_paid: string;
    amount?: string;
    reference_number?: string | null;
    preferred_pick_up_point: string | null;
    created: string;
}

export interface RegistrationFlag {
    id: string;
    registration: string;
    status: string;
    status_title: string;
    holding_entity_title: string | null;
    created: string;
}

export interface Overview {
    entity: { id: string; title: string; entity_type: string };
    counts: { vehicles: number; active_vehicles: number; routes: number; fares: number; crew: number; open_trips: number; journeys_ahead: number };
    today: { date: string; trips: number; tickets: number; takings: string; payments: number; pending: number };
    sacco_wallet: { account_number: string; account_name: string } | null;
    vehicles_without_wallet: number;
}

export type WalletStatus = 'ACTIVE' | 'FAILED' | 'NONE' | 'RIDER';

export interface VehicleWallet {
    vehicle: string;
    registration: string;
    service_scope: string;
    vehicle_type: string | null;
    status: WalletStatus;
    account_number: string | null;
    note: string | null;
}

export interface DeskVehicle {
    id: string;
    registration: string;
    title: string | null;
    vehicle_type: string | null;
    service_scope: string;
    seats: number;
    is_active: boolean;
    my_roles: ('driver' | 'standby_driver' | 'conductor' | 'standby_conductor' | 'administrator')[];
    routes: { id: string; title: string }[];
    current_trip: { id: string; route: string | null; route_title: string | null; departure_date: string; departure_time: string } | null;
    wallet: { status: WalletStatus; account_number: string | null; note: string | null; holder?: string | null };
}

export interface CrewDesk {
    entity: { id: string; title: string; entity_type: string } | null;
    is_operator: boolean;
    personnel: { id: string; personnel_type: string; tenure: string; is_active: boolean } | null;
    vehicles: DeskVehicle[];
}

export interface BodaDue {
    vehicle: string;
    registration: string;
    sacco: string;
    subscription: string;
    title: string;
    schedule: string | null;
    amount: string;
    paid_to: string | null;
    due: boolean;
}

export interface PaymentMethod {
    id: string;
    title: string;
}

export type PayoutChannel = 'Mpesa' | 'Airtel' | 'Bank' | 'Till' | 'Paybill';

/* ------------------------------------------------------------------ helpers */

export const VEHICLE_TYPES = ['Matatu', 'Bus', 'Shuttle', 'Taxi', 'Bodaboda', 'Tuktuk'] as const;
export const PERSONNEL_TYPES: { value: string; label: string }[] = [
    { value: 'DRIVER', label: 'Driver' },
    { value: 'CONDUCTOR', label: 'Conductor' },
    { value: 'BODABODA', label: 'Boda rider' },
    { value: 'ADMINISTRATOR', label: 'Administrator' },
    { value: 'BOOKING_ASSISTANT', label: 'Booking assistant' },
    { value: 'TICKET_INSPECTOR', label: 'Ticket inspector' },
    { value: 'MECHANIC', label: 'Mechanic' },
    { value: 'LOADER', label: 'Loader' },
    { value: 'MEMBER', label: 'Member' },
    { value: 'INVESTOR', label: 'Investor' },
];
export const TENURES = ['PERMANENT', 'CONTRACTUAL', 'TEMPORARY', 'INTERNSHIP'] as const;
export const SCHEDULES = ['DAILY', 'WEEKLY', 'MONTHLY', 'ANNUALLY', 'ONCE'] as const;
export const SLOT_LABEL: Record<string, string> = {
    driver: 'Driver',
    standby_driver: 'Standby driver',
    conductor: 'Conductor',
    standby_conductor: 'Standby conductor',
    administrator: 'Owner (administrator)',
};

export const personnelLabel = (v: string | null | undefined) => PERSONNEL_TYPES.find((p) => p.value === v)?.label ?? (v ? v.replace(/_/g, ' ').toLowerCase() : '—');
export const personName = (p: { first_name?: string | null; last_name?: string | null } | null | undefined) =>
    [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Unnamed';
export const isTrue = (v: any) => v === true || String(v).toLowerCase() === 'true';
export const ksh = (v: string | number | null | undefined) =>
    v === null || v === undefined || v === '' ? '—' : `KSh ${Number(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code ?? '0') === '0';

/** Readable error words from any transport reply (errors list, DRF validation, message). */
export function errorOf(res: any, fallback: string): string {
    const d = res?.data;
    const flat = (x: any): string[] =>
        x == null ? [] : Array.isArray(x) ? x.flatMap(flat) : typeof x === 'object' ? Object.values(x).flatMap(flat) : [String(x)];
    const words = [...flat(d?.errors), ...(Array.isArray(d) ? flat(d) : []), ...flat(d?.detail)].filter((s) => s && s !== 'OTP_REQUIRED');
    if (words.length) return words.join(' ');
    if (d?.response_message && String(d?.response_code) !== '0') return String(d.response_message);
    return res?.problem === 'NETWORK_ERROR' ? 'Could not reach the server.' : fallback;
}

const call = (action: string, data: Record<string, any> = {}) => client.post('/transport/ticketing', { action, ...data });

/** A paginated list; "No … retrieved" (response_code 1, no errors) is an empty list. */
async function list<T>(action: string, data: Record<string, any> = {}): Promise<T[]> {
    const res: any = await call(action, data);
    if (res?.ok && Array.isArray(res.data?.results)) return res.data.results as T[];
    if (res?.ok && Array.isArray(res.data)) return res.data as T[];
    if (res?.ok && String(res.data?.response_code) === '1' && !(res.data?.errors ?? []).length) return [];
    throw new Error(errorOf(res, 'Could not load this list.'));
}

/** A single result under `key`; throws with the server's words when refused. */
async function one<T>(action: string, data: Record<string, any>, key: string, fallback: string): Promise<T> {
    const res: any = await call(action, data);
    if (isOk(res)) return res.data?.[key] as T;
    throw new Error(errorOf(res, fallback));
}

const raw = call;

/** A bus company's office (authentication.CollectionPoints): passengers board and alight there. */
export interface FareOffice {
    id: string;
    title: string;
    code: string | null;
    point_type: string;
    county: string | null;
    county_title: string | null;
    physical_address: string | null;
    phone_number: string | null;
    is_active: boolean;
    latitude: number | null;
    longitude: number | null;
    fares_from: number | null;
}

/** The fare from one office to another (null: not set, so seats can't be sold). */
export interface OfficeFareRow {
    destination: string;
    destination_title: string;
    county_title: string | null;
    fare: string | null;
    fare_peak: string | null;
    is_approximate: boolean;
}

export interface FareGaps {
    complete: boolean;
    offices: number;
    pairs: number;
    priced: number;
    approximate: number;
    missing_count: number;
    missing: { from: string; to: string }[];
    summary: string;
}

export default {
    raw,
    // console
    overview: () => one<Overview>('GetTransportOverview', {}, 'result', 'Could not load the overview.'),
    vehicleWallets: () => one<VehicleWallet[]>('GetVehicleWallets', {}, 'result', 'Could not load vehicle wallets.'),
    towns: (q: string) => one<{ id: string; title: string }[]>('GetTowns', { q }, 'result', 'Could not load towns.'),
    crewDesk: () => one<CrewDesk>('GetCrewDesk', {}, 'result', 'Could not load your desk.'),
    // offices and the fare between every pair (backend transport/utils/office_fares.py)
    fareOffices: () => one<FareOffice[]>('GetFareOffices', {}, 'result', 'Could not load your offices.'),
    saveFareOffice: (details: Record<string, any>) => one<FareOffice>('SaveFareOffice', { details }, 'result', 'The office was not saved.'),
    officeFares: (origin: string) =>
        one<{ origin: FareOffice; fares: OfficeFareRow[]; missing: number }>('GetOfficeFares', { origin }, 'result', 'Could not load the fares.'),
    saveOfficeFares: (origin: string, fares: { destination: string; fare: string; fare_peak?: string }[], both_ways = true) =>
        one<{ saved: number }>('SaveOfficeFares', { origin, fares, both_ways }, 'result', 'The fares were not saved.'),
    fareGaps: () => one<FareGaps>('GetFareGaps', {}, 'result', 'Could not check your fares.'),
    fillApproximateFares: (overwrite = false) =>
        one<{ added: number; updated: number; skipped_pairs: number; note: string }>('FillApproximateFares', { overwrite }, 'result', 'Approximate fares were not filled.'),
    openSaccoWallet: () => one<any>('OpenEntityCollectionAccount', {}, 'collection_account', 'The collection wallet was not opened.'),

    // routes, fares, charges
    routes: () => list<Route>('GetEntityRoutes'),
    saveRoute: (route_details: Record<string, any>) =>
        one<Route>(route_details.route_id ? 'UpdateOperationalRoute' : 'CreateOperationalRoute', { route_details }, 'route', 'The route was not saved.'),
    fares: () => list<Fare>('GetEntityDestinations'),
    saveFare: (destination_details: Record<string, any>) =>
        one<Fare>(destination_details.destination_id ? 'UpdateDestination' : 'CreateDestination', { destination_details }, 'route', 'The fare was not saved.'),
    charges: () => list<Charge>('GetEntityCharges'),
    saveCharge: (charge_details: Record<string, any>) =>
        one<Charge>(charge_details.charge_id ? 'UpdateCharge' : 'CreateCharge', { charge_details }, 'charge', 'The charge was not saved.'),

    // fleet
    vehicles: () => list<Vehicle>('GetEntityVehicles'),
    saveVehicle: (vehicle_details: Record<string, any>) =>
        one<Vehicle>(vehicle_details.id ? 'UpdateVehicle' : 'CreateVehicle', { vehicle_details }, 'vehicle', 'The vehicle was not saved.'),
    attach: (vehicle: string, sacco_personnel: string, role: string) =>
        one<Vehicle>('AttachVehiclePersonnel', { attachment_details: { vehicle, sacco_personnel, role } }, 'vehicle', 'Not attached.'),
    detach: (vehicle: string, role: string) => one<Vehicle>('DetachVehiclePersonnel', { attachment_details: { vehicle, role } }, 'vehicle', 'Not detached.'),
    registrationFlags: () => list<RegistrationFlag>('GetVehicleRegistrationFlags'),
    openVehicleWallet: (vehicle: string) => one<any>('OpenVehicleCollectionAccount', { vehicle }, 'collection_account', 'The vehicle wallet was not opened.'),

    // crew
    crew: () => list<Personnel>('GetSaccoPersonnel'),
    saveCrew: (sacco_personnel_details: Record<string, any>) =>
        one<Personnel>('UpdateSaccoPersonnel', { sacco_personnel_details }, 'vehicle', 'The crew member was not saved.'),

    // trips
    trips: (from_date: string, to_date: string) => list<Trip>('GetEntityTrips', { from_date, to_date }),
    trip: (trip: string) => one<Trip>('GetTripDetails', { trip }, 'trip', 'Could not load the trip.'),
    saveTrip: (trip_details: Record<string, any>) =>
        one<Trip>(trip_details.trip_id ? 'UpdateTrip' : 'CreateTrip', { trip_details }, 'trip', 'The trip was not saved.'),

    // takings
    tickets: (from_date: string, to_date: string) => list<Ticket>('GetEntityTickets', { from_date, to_date }),
    payments: (from_date: string, to_date: string) => list<TicketPayment>('GetEntityTicketPayments', { from_date, to_date }),
    settlements: (from_date: string, to_date: string) => list<Settlement>('GetEntityTicketPaymentSettlements', { from_date, to_date }),

    // subscriptions (sacco dues per vehicle)
    subscriptions: () => list<Subscription>('GetSaccoSubscriptions'),
    saveSubscription: (subscription_details: Record<string, any>) =>
        one<Subscription>(subscription_details.subscription_id ? 'UpdateSaccoSubscription' : 'CreateSaccoSubscription', { subscription_details }, 'subscription', 'The subscription was not saved.'),
    subscriptionPayments: () => list<SubscriptionPayment>('GetSaccoSubscriptionPayments'),

    // intercity
    transferPoints: () => list<TransferPoint>('GetEntityTransferPoints'),
    saveTransferPoint: (transfer_point_details: Record<string, any>) =>
        one<TransferPoint>(transfer_point_details.transfer_point_id ? 'UpdateTransferPoint' : 'CreateTransferPoint', { transfer_point_details }, 'transfer_point', 'The pick-up point was not saved.'),
    transfers: (from_date: string, to_date: string) => list<Transfer>('GetAllTransfers', { from_date, to_date }),
    saveTransfer: (transfer_details: Record<string, any>) =>
        one<Transfer>(transfer_details.transfer_id ? 'UpdateTransfer' : 'CreateTransfer', { transfer_details }, 'transfer', 'The transfer was not saved.'),
    transferBookings: (from_date: string, to_date: string) => list<Booking>('GetAllTransferBookings', { from_date, to_date }),
    journeys: (from_date: string, to_date: string) => list<Journey>('GetAllJourneys', { from_date, to_date }),
    saveJourney: (journey_details: Record<string, any>) =>
        one<Journey>(journey_details.journey_id ? 'UpdateJourney' : 'CreateJourney', { journey_details }, 'journey', 'The journey was not saved.'),
    journeyBookings: (from_date: string, to_date: string) => list<Booking>('GetAllJourneyBookings', { from_date, to_date }),

    // crew desk
    paymentMethods: () => list<PaymentMethod>('GetPaymentMethods'),
    sellTickets: (data: Record<string, any>) => call('CreateBatchedTickets', data),
    walletBalance: (vehicle_registration: string) =>
        one<{ account_number: string; balance: string }>('GetVehicleWalletBalance', { vehicle_registration }, 'balance', 'Could not read the balance.'),
    payout: (channel: PayoutChannel, data: Record<string, any>) => call(`VehicleCollectionTo${channel}`, data),
    bodaDues: () => one<{ wallet: string | null; dues: BodaDue[] }>('GetMyBodaDues', {}, 'data', 'Could not load your dues.'),
    payDue: (data: Record<string, any>) => call('CreateVehicleSubscriptionPayment', data),
};
