// components/events/deviceFix.ts
//
// The desk device's GPS fix (with accuracy) for event check-in / check-out at the venue.
// Read through utils/deviceLocation (native GPS / the browser). A fix younger than MAX_AGE_MS is
// reused, so a queue of scans at the exit doesn't wait on the GPS each time.

import { getDeviceLocation } from '@/utils/deviceLocation';

import type { DeviceFix } from '@/api/eventsApi';
import { t } from '@/utils/i18n';

export type FixResult = { ok: true; fix: DeviceFix } | { ok: false; message: string };

const MAX_AGE_MS = 45 * 1000;
let last: { fix: DeviceFix; at: number } | null = null;

/** Shared device location (utils/deviceLocation): turn-on / permission prompts; web advises a phone. */
async function readFix(): Promise<FixResult> {
    const r = await getDeviceLocation({ purpose: 'check people in and out at the venue', accuracy: 'high' });
    if (!r.ok) return { ok: false, message: r.message };
    return { ok: true, fix: { latitude: r.coords.latitude, longitude: r.coords.longitude, accuracy: r.coords.accuracy ?? 0 } };
}

/** Current fix (cached briefly unless fresh is asked for). */
export async function deviceFix(fresh = false): Promise<FixResult> {
    if (!fresh && last && Date.now() - last.at < MAX_AGE_MS) return { ok: true, fix: last.fix };
    const r = await readFix();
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

export const far = (m: number) => (m >= 1000 ? t("{value} km", { value: (m / 1000).toFixed(1) }) : `${Math.round(m)} m`);
