// utils/deviceLocation.ts — the one way the app reads this device's location.
//
// WaziPOS leans on location (nearby shops, delivery pins, business pins, riders on duty,
// shift check-ins, event venues). Every screen asks through getDeviceLocation() so people
// get the same, actionable guidance:
//
//   phone/tablet app   location off       -> Android shows the "turn on location" prompt;
//                                            otherwise "Turn on location" + Open settings
//                      permission not yet -> the system permission prompt
//                      permission refused -> asked again while the system allows; once it
//                                            won't ("don't ask again"), Open settings
//   web                no geolocation /   -> "use the WaziPOS app on a phone with location on"
//                      blocked / no fix      (desktops rarely have GPS; browsers block it)
//
// Screens show failures with <LocationNotice> (components/common/LocationNotice.tsx).

import { t } from '@/utils/i18n';
import { Alert, Linking, Platform } from 'react-native';

// expo-location stays out of the web bundle (the browser's geolocation is used there).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Location: typeof import('expo-location') | null = Platform.OS === 'web' ? null : require('expo-location');

export type LocationProblem =
    | 'off' // location services off on the device
    | 'denied' // permission refused, can ask again
    | 'blocked' // permission refused for good: only the device settings can change it
    | 'unsupported' // this browser / device can't give a location
    | 'unavailable' // no fix (indoors, no GPS on a laptop, timeout)
    | 'error';

export interface DeviceCoords {
    latitude: number;
    longitude: number;
    /** Metres, when known. */
    accuracy: number | null;
}

export type LocationResult =
    | { ok: true; coords: DeviceCoords }
    | { ok: false; problem: LocationProblem; message: string; canOpenSettings: boolean; usePhone: boolean };

export interface LocationOptions {
    /** What the location is for, finishing "…so we can ___" (e.g. "show shops near you"). */
    purpose?: string;
    /** High for pins and check-ins; balanced for "near me" lists. */
    accuracy?: 'high' | 'balanced';
    /** Accept a recent cached fix (native) up to this age, in ms. */
    maxAgeMs?: number;
}

export const isWebPlatform = Platform.OS === 'web';

const PHONE_HINT_EN = 'For this, open WaziPOS on a phone with location turned on.';
/** Messages are built in the app's language (utils/i18n). */
const phoneHint = () => t(PHONE_HINT_EN);

function fail(problem: LocationProblem, message: string, extra: Partial<{ canOpenSettings: boolean; usePhone: boolean }> = {}): LocationResult {
    return { ok: false, problem, message, canOpenSettings: !!extra.canOpenSettings, usePhone: !!extra.usePhone };
}

const why = (o: LocationOptions) => (o.purpose ? t(' so we can {purpose}', { purpose: t(o.purpose) }) : '');

async function webLocation(o: LocationOptions): Promise<LocationResult> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return fail('unsupported', t("This browser can't share its location. {hint}", { hint: phoneHint() }), { usePhone: true });
    }
    const opts: PositionOptions = { enableHighAccuracy: o.accuracy === 'high', timeout: 15000, maximumAge: o.maxAgeMs ?? 60000 };
    try {
        const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, opts));
        return { ok: true, coords: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null } };
    } catch (e: any) {
        if (e?.code === 1) {
            return fail('denied', t("Location is blocked for this site. Allow it in your browser's site settings (the icon left of the address), then try again — or open WaziPOS on a phone with location turned on."), { usePhone: true });
        }
        return fail('unavailable', t("We couldn't find this computer's location. {hint}", { hint: phoneHint() }), { usePhone: true });
    }
}

async function nativeLocation(o: LocationOptions): Promise<LocationResult> {
    if (!Location) return fail('unsupported', t("Location isn't available on this device. {hint}", { hint: phoneHint() }), { usePhone: true });
    try {
        // 1. Location services (GPS / network) switched on?
        let on = await Location.hasServicesEnabledAsync().catch(() => true);
        if (!on && Platform.OS === 'android') {
            await Location.enableNetworkProviderAsync().catch(() => undefined); // system "turn on location" dialog
            on = await Location.hasServicesEnabledAsync().catch(() => false);
        }
        if (!on) {
            return fail('off', t('Location is turned off on this device. Turn it on{why}.', { why: why(o) }), { canOpenSettings: true });
        }

        // 2. Permission: ask while the system lets us; otherwise send them to settings.
        let perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
            return perm.canAskAgain
                ? fail('denied', t('Allow WaziPOS to use your location{why}.', { why: why(o) }))
                : fail('blocked', t('Location access is off for WaziPOS. Open Settings → Permissions → Location and choose "Allow while using the app"{why}.', { why: why(o) ? `,${why(o)}` : '' }), { canOpenSettings: true });
        }

        // 3. A fix: a recent cached one when allowed, else a fresh one.
        const last = o.maxAgeMs ? await Location.getLastKnownPositionAsync({ maxAge: o.maxAgeMs, requiredAccuracy: o.accuracy === 'high' ? 100 : 3000 }).catch(() => null) : null;
        const p = last ?? (await Location.getCurrentPositionAsync({ accuracy: o.accuracy === 'high' ? Location.Accuracy.High : Location.Accuracy.Balanced }));
        return { ok: true, coords: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy != null ? Math.round(p.coords.accuracy) : null } };
    } catch (e: any) {
        return fail('unavailable', t("We couldn't get your location. Move somewhere with a clearer sky or signal and try again."));
    }
}

/** This device's location, or a problem with a ready-to-show message and the actions that fix it. */
export function getDeviceLocation(o: LocationOptions = {}): Promise<LocationResult> {
    return isWebPlatform ? webLocation(o) : nativeLocation(o);
}

/** Phone settings for this app (native). */
export function openLocationSettings() {
    if (isWebPlatform) return;
    void Linking.openSettings().catch(() => undefined);
}

/** Show a failed read as a dialog: Open settings on phones when that's the fix; plain alert on web. */
export function explainLocationProblem(r: Extract<LocationResult, { ok: false }>, title = 'Location needed') {
    if (isWebPlatform) {
        if (typeof window !== 'undefined') window.alert(`${title}\n\n${r.message}`);
        return;
    }
    Alert.alert(
        title,
        r.message,
        r.canOpenSettings ? [{ text: t('Not now'), style: 'cancel' }, { text: t('Open settings'), onPress: openLocationSettings }] : [{ text: 'OK' }],
    );
}

/** Coordinates, or null after explaining what to do (dialog). For one-tap "use my location" buttons. */
export async function getLocationOrExplain(o: LocationOptions = {}, title?: string): Promise<DeviceCoords | null> {
    const r = await getDeviceLocation(o);
    if (r.ok) return r.coords;
    explainLocationProblem(r, title);
    return null;
}
