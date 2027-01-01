// utils/rideTracking.ts: a boda rider's location while they are online (phones).
//
// Android: a location "foreground service", the kind with a notification that stays up while it
// runs. It is started by the rider tapping "Go online" with the app open, keeps working with the
// screen off or another app in front, and needs only "while using the app" location (expo-location
// LocationModule.kt), so WaziPOS never asks for "allow all the time". It stops when the rider goes
// offline or the app is killed; the server then takes them offline after 15 minutes.
//
// iPhone: only while WaziPOS is open for now (Android first).
//
// Needs a development / store build made after app.json was changed; it doesn't work in Expo Go.

import { C } from '@/utils/looks';
import { rider as askRider } from '@/api/ridesApi';
import { storageService } from '@/hooks/storage';
import { t } from '@/utils/i18n';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

const TASK = 'WAZIPOS_RIDER_LOCATION';
export type Pace = 'WAITING' | 'RIDING';

const OPTIONS: Record<Pace, { timeInterval: number; distanceInterval: number; accuracy: Location.Accuracy }> = {
    // Waiting: enough to be offered rides nearby. Riding: the passenger follows it live.
    WAITING: { timeInterval: 20_000, distanceInterval: 0, accuracy: Location.Accuracy.Balanced },
    RIDING: { timeInterval: 5_000, distanceInterval: 0, accuracy: Location.Accuracy.High },
};

type Point = { latitude: number; longitude: number; heading: number | null; at: number };
let kept: Point[] = []; // positions that couldn't be sent yet (no network)
let sending = false;
let watch: Location.LocationSubscription | null = null;
let pace: Pace | null = null;

const point = (l: Location.LocationObject): Point => ({ latitude: l.coords.latitude, longitude: l.coords.longitude, heading: l.coords.heading ?? null, at: l.timestamp });

async function send(points: Point[]) {
    kept = [...kept, ...points].slice(-60);
    if (sending || !kept.length) return;
    sending = true;
    const batch = kept;
    try {
        if (!(await storageService.getToken())) return void (await stopTracking()); // signed out
        const res = await askRider<{ online: boolean }>('Position', { points: batch });
        if (res.ok) {
            kept = kept.filter((p) => !batch.includes(p));
            if (!res.data.online) await stopTracking(); // taken offline by the server
        }
    } catch {
        /* sent with the next one */
    } finally {
        sending = false;
    }
}

TaskManager.defineTask(TASK, async ({ data, error }: any) => {
    if (error || !data?.locations?.length) return;
    await send((data.locations as Location.LocationObject[]).map(point));
});

/** Start, or change how often (call with the app open). False when the phone won't allow it. */
export async function startTracking(next: Pace): Promise<boolean> {
    try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') return false;
        if (Platform.OS === 'android') {
            const running = await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false);
            if (running && pace === next) return true;
            await Location.startLocationUpdatesAsync(TASK, {
                ...OPTIONS[next],
                foregroundService: {
                    notificationTitle: next === 'RIDING' ? t('You are on a ride') : t('You are online for WaziPOS'),
                    notificationBody: next === 'RIDING' ? t('Your passenger can see where you are.') : t('Your location is used to offer you work nearby. Go offline to stop.'),
                    notificationColor: C.strong,
                    killServiceOnDestroy: true,
                },
            });
        } else {
            if (watch && pace === next) return true;
            watch?.remove();
            watch = await Location.watchPositionAsync(OPTIONS[next], (l) => void send([point(l)]));
        }
        pace = next;
        return true;
    } catch (e: any) {
        console.warn('[rides] location sharing did not start', e?.message || e);
        return false;
    }
}

export async function stopTracking() {
    pace = null;
    kept = [];
    watch?.remove();
    watch = null;
    if (Platform.OS !== 'android') return;
    try {
        if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
    } catch {
        /* nothing running */
    }
}

/** Sharing continues with the app in the background. */
export const TRACKS_IN_BACKGROUND = Platform.OS === 'android';
