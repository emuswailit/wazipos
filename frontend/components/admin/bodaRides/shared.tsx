// components/admin/bodaRides/shared.tsx: types and small pieces of the admin Boda rides page.

import { ridesAdmin, type Answer, type LatLng, type Place, type RideMethod, type RidePayment, type RiderProfile, type RideStatus } from '@/api/ridesApi';
import { SheetButton } from '@/components/common/listScreen';
import { Banner } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface LiveRider extends LatLng {
    id: string;
    name: string;
    ride: string | null;
    ride_status: RideStatus | null;
    plate: string;
    seen_seconds: number | null;
    takes_rides: boolean;
    takes_deliveries: boolean;
}
export interface LiveTrip {
    id: string;
    code: string;
    status: RideStatus;
    passenger: string;
    rider: string | null;
    pickup: Place;
    destination: Place;
    fare: string;
    created: string;
}
export interface AdminTripRow {
    id: string;
    code: string;
    status: RideStatus;
    passenger: string;
    rider: string | null;
    plate: string;
    sacco: string | null;
    pickup: string;
    destination: string;
    fare: string;
    km: number;
    method: RideMethod;
    is_demo: boolean;
    created: string;
}
export interface Report {
    id: string;
    kind: string;
    kind_label: string;
    status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
    status_label: string;
    details: string;
    outcome: string;
    raised_by: string;
    phone: string | null;
    ride: string | null;
    code: string | null;
    point: LatLng | null;
    created: string;
    handled_at: string | null;
}
export interface AdminTrip extends AdminTripRow {
    cancel_reason: string;
    cancelled_by: string;
    cleared_reason: string;
    passenger_phone: string;
    rider_phone: string | null;
    rider_id: string | null;
    is_estimate: boolean;
    took: { to_accept: number | null; to_arrive: number | null; trip: number | null };
    travelled_km: number;
    events: { kind: string; note: string; by: string | null; at: string }[];
    offers: { rider: string; status: string; label: string; km_away: number; at: string }[];
    payments: RidePayment[];
    ratings: { by: 'PASSENGER' | 'RIDER'; stars: number; comment: string }[];
    reports: Report[];
    route_views: { by: string; at: string }[];
}
export interface TripRoute {
    pickup: Place;
    destination: Place;
    planned: string;
    to_pickup: LatLng[];
    on_trip: LatLng[];
    deleted: boolean;
}
export interface AdminRiderRow {
    id: string;
    name: string;
    phone: string;
    status: RiderProfile['status'];
    status_label: string;
    sacco: string | null;
    plate: string | null;
    online: boolean;
    rating: number | null;
    papers: string[];
    /** Registered with a passport that a WaziPOS admin still has to check. */
    check_passport?: boolean;
    licence_expiry: string | null;
    insurance_expiry: string | null;
}
export interface AdminRider extends RiderProfile {
    user: string;
    name: string;
    phone: string;
    sacco: string | null;
    plate: string | null;
    missing: string[];
    /** Only for riders registered with a passport. */
    passport?: {
        number: string;
        name: string;
        date_of_birth: string | null;
        photo_page: string | null;
        stamp_page: string | null;
        status: 'MATCH' | 'MISMATCH' | 'UNREADABLE' | 'OFF';
        read: string | null;
        matches: boolean;
        confirmed: boolean;
        confirmed_by: string | null;
        confirmed_at: string | null;
    } | null;
    acceptance: number | null;
    trips: number;
    left_30: number;
    earned_30: string;
    reports: number;
    reviewed_by: string | null;
    reviewed_at: string | null;
    comments: { stars: number; comment: string; at: string }[];
}

/** Ask the admin door; ask again every `every` ms when given. */
export function useAsk<T>(action: string | null, data: Record<string, any> = {}, every = 0) {
    const [value, setValue] = useState<T | null>(null);
    const [error, setError] = useState('');
    const key = JSON.stringify([action, data]);
    const latest = useRef(key);
    latest.current = key;
    const reload = useCallback(async () => {
        const [a, d] = JSON.parse(key);
        if (!a) return;
        const r = await ridesAdmin<T>(a, d);
        if (latest.current !== key) return; // an older question
        if (r.ok) setValue(r.data);
        setError(r.ok ? '' : t(r.error));
    }, [key]);
    useEffect(() => {
        setValue(null);
        void reload();
        if (!every) return;
        const timer = setInterval(() => void reload(), every);
        return () => clearInterval(timer);
    }, [reload, every]);
    return { value, setValue, error, reload };
}

/** A list that comes in pages. */
export function usePages<T>(action: string, field: string, data: Record<string, any>) {
    const [rows, setRows] = useState<T[] | null>(null);
    const [error, setError] = useState('');
    const [more, setMore] = useState(false);
    const page = useRef(1);
    const key = JSON.stringify(data);
    const latest = useRef(key);
    latest.current = key;
    const load = useCallback(
        async (n: number) => {
            const r: Answer<any> = await ridesAdmin(action, { ...JSON.parse(key), page: n });
            if (latest.current !== key) return;
            setError(r.ok ? '' : t(r.error));
            if (!r.ok) return setRows((x) => x ?? []);
            page.current = n;
            setMore(r.data.more);
            setRows((x) => (n === 1 ? r.data[field] : [...(x ?? []), ...r.data[field]]));
        },
        [action, field, key],
    );
    useEffect(() => {
        const timer = setTimeout(() => void load(1), 300); // typing in the search box
        return () => clearTimeout(timer);
    }, [load]);
    return { rows, error, reload: () => load(1), more: more ? <SheetButton label={t('Show more')} variant="secondary" onPress={() => void load(page.current + 1)} /> : null };
}

export const Problem = ({ text, retry }: { text: string; retry?: () => void }) => (text ? <Banner tone="danger" text={text} action={retry ? { label: t('Try again'), onPress: retry } : undefined} /> : null);
