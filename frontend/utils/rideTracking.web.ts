// utils/rideTracking.web.ts: in a browser a rider is followed only while this page is open and in front.

import { rider as askRider } from '@/api/ridesApi';

export type Pace = 'WAITING' | 'RIDING';
const EVERY_MS: Record<Pace, number> = { WAITING: 20_000, RIDING: 5_000 };

let watchId: number | null = null;
let last = 0;
let here: { latitude: number; longitude: number; heading: number | null } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let every = EVERY_MS.WAITING;

function tell() {
    if (!here || Date.now() - last < every - 500) return;
    last = Date.now();
    void askRider<{ online: boolean }>('Position', { ...here, at: last }).then((r) => {
        if (r.ok && !r.data.online) void stopTracking();
    });
}

export async function startTracking(next: Pace): Promise<boolean> {
    every = EVERY_MS[next];
    if (typeof navigator === 'undefined' || !navigator.geolocation) return false;
    if (watchId !== null) return true;
    watchId = navigator.geolocation.watchPosition(
        (p) => {
            here = { latitude: p.coords.latitude, longitude: p.coords.longitude, heading: p.coords.heading };
            tell();
        },
        () => {
            here = null; // no longer known: say nothing rather than an old place
        },
        { enableHighAccuracy: true, maximumAge: 5000 },
    );
    // A browser says nothing while the rider stands still: they are still there, so say so.
    timer = setInterval(tell, 5000);
    return true;
}

export async function stopTracking() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    if (timer) clearInterval(timer);
    watchId = null;
    timer = null;
    here = null;
}

export const TRACKS_IN_BACKGROUND = false;
