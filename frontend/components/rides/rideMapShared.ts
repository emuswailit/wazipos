// components/rides/rideMapShared.ts: shared by RideMap (phones) and RideMap.web.

import { C } from '@/utils/looks';
import type { LatLng } from '@/api/ridesApi';

export type PinKind = 'pickup' | 'destination' | 'boda' | 'busy' | 'person' | 'waiting' | 'alert';
export interface Pin extends LatLng {
    id: string;
    kind: PinKind;
    title?: string;
    onPress?: () => void;
}
export interface Path {
    points: LatLng[];
    color?: string;
    dashed?: boolean;
}
export interface RideMapProps {
    pins?: Pin[];
    paths?: Path[];
    /** Where the map opens when there is nothing to show yet. */
    center?: LatLng | null;
    /** Tap the map to choose a place. */
    onPick?: (p: LatLng) => void;
    /** The map frames its pins again when this changes (not on every movement). */
    fitKey?: string;
    /** Areas, e.g. where the service runs. */
    circles?: (LatLng & { id: string; km: number })[];
}

export const PIN_COLOR: Record<PinKind, string> = {
    get pickup() { return C.strong; },
    get destination() { return C.danger; },
    get boda() { return C.strong; },
    get busy() { return C.quiet; },
    get person() { return C.strong; },
    get waiting() { return C.strong; },
    get alert() { return C.danger; },
};
export const NAIROBI: LatLng = { latitude: -1.286389, longitude: 36.817223 };

/** Google's encoded polyline -> points. */
export function decodeRoute(line?: string | null): LatLng[] {
    if (!line) return [];
    const out: LatLng[] = [];
    let i = 0;
    let lat = 0;
    let lng = 0;
    const next = () => {
        let shift = 0;
        let value = 0;
        let byte = 0;
        do {
            byte = line.charCodeAt(i++) - 63;
            value |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20 && i < line.length);
        return value & 1 ? ~(value >> 1) : value >> 1;
    };
    while (i < line.length) {
        lat += next();
        lng += next();
        out.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
    }
    return out;
}
