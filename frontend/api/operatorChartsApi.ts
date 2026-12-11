// api/operatorChartsApi.ts
//
// WaziPOS system admins (is_staff / is_superuser): operators' price charts, READ ONLY —
// POST /logistics/charts-admin (backend logistics/admin_charts.py). Nothing here changes data.
//   ChartOperators {kind: courier | intracity | transport, q?}
//   CourierRateChartsOf {entity}  long-distance courier rate charts
//   IntracityCourierOf {entity}   delivery company: rates per mode + riders with status
//   FareChartOf {entity}          transport operator: routes with from -> to fares

import { ApiResponse } from 'apisauce';

import type { RateCard } from './deliveriesApi';
import client from './client';

export type OperatorKind = 'courier' | 'intracity' | 'transport';

export interface ChartOperator {
    id: string;
    title: string;
    entity_type: string;
    town?: string | null;
    // courier
    cards?: number;
    active_cards?: number;
    // transport
    routes?: number;
    fares?: number;
    // intracity
    platform_status?: string | null;
    platform_status_label?: string;
    rating?: string | null;
    riders?: number;
    active_riders?: number;
    on_duty?: number;
    service_radius_km?: string | null;
}

export interface FareLine {
    id: string;
    from: string;
    to: string;
    fare: string;
    fare_peak: string;
    is_route_start: boolean;
    is_route_end: boolean;
    description: string | null;
    charges: { title: string; price: string; description: string | null }[];
    updated: string | null;
}

export interface FareRoute {
    id: string | null;
    title: string;
    description: string | null;
    peak_hours: { morning: (string | null)[]; evening: (string | null)[] } | null;
    fares: FareLine[];
}

export type RiderStatus = 'ON_DELIVERY' | 'ON_DUTY' | 'ON_DUTY_UNAVAILABLE' | 'OFF_DUTY' | 'INACTIVE';

export interface Rider {
    id: string;
    name: string;
    phone: string | null;
    mode: string;
    mode_label: string;
    vehicle_registration: string | null;
    max_weight_kg: string | null;
    status: RiderStatus;
    status_label: string;
    is_active: boolean;
    checked_in_at: string | null;
    last_seen_at: string | null;
    phone_verified: boolean;
    id_verified: boolean;
}

export interface ModeRate {
    mode: string;
    mode_label: string;
    base_fee: string;
    rate_per_km: string;
    rate_per_kg: string;
    min_fee: string;
    value_percent: string;
    max_distance_km: string | null;
    max_weight_kg: string | null;
    is_active: boolean;
    updated: string | null;
}

export interface IntracityDetail {
    operator: ChartOperator;
    rates: ModeRate[];
    riders: Rider[];
    rider_counts: Partial<Record<RiderStatus, number>>;
}

const PATH = '/logistics/charts-admin';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = Array.isArray(res?.data?.errors) ? res.data.errors : [];
    return (e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    operators: (kind: OperatorKind, q?: string) => call('ChartOperators', { kind, ...(q ? { q } : {}) }),
    courierCharts: (entity: string) => call('CourierRateChartsOf', { entity }),
    intracity: (entity: string) => call('IntracityCourierOf', { entity }),
    fareChart: (entity: string) => call('FareChartOf', { entity }),
};

export type { RateCard };
