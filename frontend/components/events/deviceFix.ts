// components/events/deviceFix.ts
//
// The desk device's GPS fix (with accuracy) for event check-in / check-out at the venue.
// Native: expo-location; web: the browser's geolocation. A fix younger than MAX_AGE_MS is
// reused, so a queue of scans at the exit doesn't wait on the GPS each time.

import * as Location from 'expo-location';
import { Platform } from 'react-native';

import type { DeviceFix } from '@/api/eventsApi';

export type FixResult = { ok: true; fix: DeviceFix } | { ok: false; message: string };

const MAX_AGE_MS = 45 * 1000;
let last: { fix: DeviceFix; at: number } | null = null;

async function webFix(): Promise<FixResult> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return { ok: false, message: 'This browser can’t share its location.' };
    try {
        const p = await new Promise<GeolocationPosition>((res, rej) =>
            navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: MAX_AGE_MS }),
        );
        return { ok: true, fix: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) } };
    } catch (e: any) {
        if (e?.code === 1) return { ok: false, message: 'Location is blocked for this site. Allow it in the browser’s site settings.' };
        return { ok: false, message: 'Location isn’t available. Turn on location (GPS / Wi-Fi) and try again.' };
    }
}

async function nativeFix(): Promise<FixResult> {
    try {
        if (!(await Location.hasServicesEnabledAsync().catch(() => true))) {
            if (Platform.OS === 'android') await Location.enableNetworkProviderAsync().catch(() => undefined);
            if (!(await Location.hasServicesEnabledAsync().catch(() => false))) return { ok: false, message: 'Location is turned off. Turn it on to check people in at the venue.' };
        }
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return { ok: false, message: 'Allow location access: check-in and check-out are done at the venue.' };
        const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        return { ok: true, fix: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) } };
    } catch (e: any) {
        return { ok: false, message: e?.message || 'Could not read this device’s location.' };
    }
}

/** Current fix (cached briefly unless fresh is asked for). */
export async function deviceFix(fresh = false): Promise<FixResult> {
    if (!fresh && last && Date.now() - last.at < MAX_AGE_MS) return { ok: true, fix: last.fix };
    const r = Platform.OS === 'web' ? await webFix() : await nativeFix();
    if (r.ok) last = { fix: r.fix, at: Date.now() };
    return r;
}

/** Metres between two points (haversine), for showing "at the venue · 40 m". */
export function metres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
    const r = 6371000;
    const rad = (d: number) => (d * Math.PI) / 180;
    const dp = rad(b.latitude - a.latitude);
    const dl = rad(b.longitude - a.longitude);
    const h = Math.sin(dp / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dl / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(h));
}

export const far = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
