// hooks/useNearbyShops.ts
//
// Adjacent Stores: shops and pharmacies near the shopper.
//
//   1. On open, ask for the device location (the app / browser prompts the
//      shopper to turn it on). Denied or switched off: say so, offer to try
//      again, and let them browse by county instead.
//   2. With a location: shops and pharmacies around them, nearest first, each
//      with how far it is (GetAdjacentRetailersByLocation, backend
//      retailers/utils/retailer_utils.py).
//   3. Second line: pick a county (and sub-county) to browse further afield;
//      distances still show when the location is known.
//   4. Search ("eggs", "shave", "pilau"): the server lists every business near the shopper
//      selling it — shops and farms with stock, barbers, restaurants, hotels, clinics — and
//      says what matched, cheapest first (backend core/market_search.py).

import retailersApi from '@/api/retailersApi';
import { apiError } from '@/api/deliveriesApi';
import type { Coords } from '@/types/shop';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { t as tx } from '@/utils/i18n';

export type LocationState = 'asking' | 'granted' | 'denied' | 'off' | 'unavailable';
export type ShopsMode = 'NEARBY' | 'COUNTY';

export interface NearbyShop {
    id: string;
    name: string;
    entityType: string;
    isPharmacy: boolean;
    categories: string[];
    primaryCategory: string;
    /** Km from the shopper; null when their location isn't known. */
    distanceKm: number | null;
    rating: number;
    image?: string;
    phone?: string;
    latitude: number;
    longitude: number;
    town: string;
    subCountyTitle: string;
    countyTitle: string;
    subCountyId: string | null;
    /** The vendor's switches: closed for today, and whether it takes delivery orders now. */
    openToday: boolean;
    takesDelivery: boolean;
    closedNote?: string;
    isFarm: boolean;
    /** What matched the search in this shop's stock (cheapest first), when searching. */
    matches: { count: number; items: { id: string; title: string; price: number; kind: string; unit: string }[] } | null;
}

/** How the shop can get an order to the shopper at this distance (backend logistics tiers). */
export function deliveryHint(km: number | null): string | null {
    if (km === null) return null;
    if (km < 5) return tx('Walking delivery or rider');
    if (km <= 20) return tx('Rider delivery');
    return tx('Rider or long-haul courier');
}

export function formatKm(km: number | null): string {
    if (km === null) return '';
    if (km < 1) return tx('{max} m away', { max: Math.max(50, Math.round((km * 1000) / 50) * 50) });
    return tx('{value} km away', { value: km < 10 ? km.toFixed(1) : Math.round(km) });
}

const PHARMACY_TYPES = new Set(['PharmaceuticalRetailer', 'PharmaceuticalWholesaler', 'Dispensary', 'Clinic']);

function normalize(x: any): NearbyShop {
    const [lng, lat] = x?.point?.coordinates ?? x?.point ?? [0, 0];
    const cats: string[] = Array.isArray(x?.categories_array) ? x.categories_array.map((c: any) => c?.title).filter(Boolean) : [];
    const far = x?.farness;
    const km = far === null || far === undefined || far === '' ? null : Number(far);
    const images = Array.isArray(x?.images) ? x.images : [];
    return {
        id: String(x.id),
        name: x.title || x.entity_title || 'Shop',
        entityType: x.entity_type || 'Retailer',
        isPharmacy: x.is_pharmacy ?? PHARMACY_TYPES.has(x.entity_type),
        categories: cats,
        primaryCategory: cats[0] ?? (PHARMACY_TYPES.has(x.entity_type) ? 'Pharmacy' : 'Shop'),
        distanceKm: km !== null && Number.isFinite(km) ? km : null,
        rating: Number(x.rating) || 0,
        image: images[0]?.thumbnail || images[0]?.image || images[0]?.url || undefined,
        phone: x.phone || undefined,
        latitude: Number(lat) || 0,
        longitude: Number(lng) || 0,
        town: x.town || '',
        subCountyTitle: x.constituency_title || '',
        countyTitle: x.county_title || '',
        subCountyId: x.constituency != null ? String(x.constituency) : null,
        openToday: x.open_today !== false,
        takesDelivery: x.takes_delivery !== false,
        closedNote: x.closed_note || undefined,
        isFarm: x.entity_type === 'Farm',
        matches: x.matches
            ? {
                  count: Number(x.matches.count) || 0,
                  items: (x.matches.items ?? []).map((i: any) => ({ id: String(i.id), title: String(i.title ?? ''), price: Number(i.price) || 0, kind: String(i.kind ?? 'product'), unit: String(i.unit ?? '') })),
              }
            : null,
    };
}

/* ---------------------------------------------------------------- location */

export type Fix = { ok: true; coords: Coords } | { ok: false; state: LocationState; message: string; failure: LocationFailure };
type LocationFailure = Extract<LocationResult, { ok: false }>;

const STATE: Record<LocationFailure['problem'], LocationState> = {
    off: 'off',
    denied: 'denied',
    blocked: 'denied',
    unsupported: 'unavailable',
    unavailable: 'unavailable',
    error: 'unavailable',
};

/** Shared device location (utils/deviceLocation): asks to turn location on / allow it; web advises a phone. */
async function locate(): Promise<Fix> {
    const r = await getDeviceLocation({ purpose: 'show shops near you', accuracy: 'balanced', maxAgeMs: 5 * 60 * 1000 });
    if (r.ok) return { ok: true, coords: { latitude: r.coords.latitude, longitude: r.coords.longitude } };
    return { ok: false, state: STATE[r.problem], message: r.message, failure: r };
}

/* ---------------------------------------------------------------- hook */

export function useNearbyShops() {
    const [locationState, setLocationState] = useState<LocationState>('asking');
    const [locationMessage, setLocationMessage] = useState<string | null>(null);
    const [locationFailure, setLocationFailure] = useState<LocationFailure | null>(null);
    const [coords, setCoords] = useState<Coords | null>(null);
    const [mode, setMode] = useState<ShopsMode>('NEARBY');
    const [county, setCounty] = useState('');
    const [subCounty, setSubCounty] = useState('');
    const [categoryIds, setCategoryIds] = useState<string[]>([]);
    const [shops, setShops] = useState<NearbyShop[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [refreshTick, setRefreshTick] = useState(0);
    const [search, setSearchNow] = useState('');
    const [searchTyped, setSearch] = useState('');
    // Ask the server only once typing pauses.
    useEffect(() => {
        const t = setTimeout(() => setSearchNow(searchTyped.trim().length >= 2 ? searchTyped.trim() : ''), 400);
        return () => clearTimeout(t);
    }, [searchTyped]);
    const reqId = useRef(0);

    /** Ask for the location (prompts the shopper to turn it on / allow it). */
    const requestLocation = useCallback(async () => {
        setLocationState('asking');
        setLocationMessage(null);
        setLocationFailure(null);
        const fix = await locate();
        if (fix.ok) {
            setCoords(fix.coords);
            setLocationState('granted');
            setMode('NEARBY');
        } else {
            setCoords(null);
            setLocationState(fix.state);
            setLocationMessage(fix.message);
            setLocationFailure(fix.failure);
            // No location: browse by county instead.
            setMode('COUNTY');
        }
    }, []);

    useEffect(() => {
        void requestLocation();
    }, [requestLocation]);

    // Load shops for the current mode.
    useEffect(() => {
        const id = ++reqId.current;
        const run = async () => {
            if (mode === 'NEARBY' && !coords) return;
            if (mode === 'COUNTY' && !county) {
                setShops([]);
                setError(null);
                return;
            }
            setLoading(true);
            setError(null);
            try {
                const location = coords ? { latitude: coords.latitude, longitude: coords.longitude } : undefined;
                const payload =
                    mode === 'NEARBY'
                        ? { action: 'GetAdjacentRetailersByLocation', location, categories: categoryIds, radius_km: 30, ...(search ? { q: search } : {}) }
                        : { action: 'GetRetailersByCountyAndCategories', county, categories: categoryIds, ...(location ? { location } : {}), ...(search ? { q: search } : {}) };
                // Shopper endpoint: any signed-in user, no business subscription needed.
                let res: any = await retailersApi.clientOrdersAction(payload);
                // A server not yet updated doesn't know these actions there: use the
                // older receipts endpoint (needs a subscribed business).
                if (!res?.ok && /is unknown/i.test(JSON.stringify(res?.data ?? ''))) {
                    res = await retailersApi.retailerReceiptsAction(payload as any);
                }
                if (id !== reqId.current) return;
                if (!res?.ok) {
                    setError(apiError(res, tx("Could not load shops.")));
                    return;
                }
                const rows = Array.isArray(res.data) ? res.data : res.data?.results ?? [];
                setShops(rows.map(normalize));
            } catch (e: any) {
                if (id === reqId.current) setError(e?.message || tx('Could not reach the server.'));
            } finally {
                if (id === reqId.current) setLoading(false);
            }
        };
        void run();
    }, [mode, coords, county, categoryIds, refreshTick, search]);

    const visible = useMemo(() => {
        const list = mode === 'COUNTY' && subCounty ? shops.filter((s) => s.subCountyId === subCounty || s.subCountyTitle === subCounty) : shops;
        // Nearest first; shops closed today go after the open ones.
        return [...list].sort((a, b) => Number(!a.openToday) - Number(!b.openToday) || (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9) || a.name.localeCompare(b.name));
    }, [shops, mode, subCounty]);

    return {
        // location
        locationState,
        locationMessage,
        /** For <LocationNotice>: the message plus Open settings / use-a-phone advice. */
        locationFailure,
        coords,
        requestLocation,
        // what's listed
        mode,
        setMode,
        county,
        setCounty: (c: string) => {
            setSubCounty('');
            setCounty(c);
        },
        subCounty,
        setSubCounty,
        categoryIds,
        setCategoryIds,
        /** What the shopper typed: the server finds shops and farms stocking it. */
        search,
        setSearch,
        shops: visible,
        loading,
        error,
        refresh: () => setRefreshTick((t) => t + 1),
    };
}

/** The device's location (asks permission; web uses the browser). Used by "Find a church". */
export function readDeviceLocation(): Promise<Fix> {
    return locate();
}
