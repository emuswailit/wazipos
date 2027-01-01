// components/accounts/businessesMapShared.ts — shared by BusinessesMap (phones) and
// BusinessesMap.web: Kenya's extent and how each business's pin is coloured.

import { C } from '@/utils/looks';
import type { MyEntity } from '@/api/myEntitiesApi';

/** The whole of Kenya (≈ 4.7°S–5.0°N, 33.9°E–41.9°E). */
export const KENYA = {
    center: { latitude: 0.17, longitude: 37.9 },
    latitudeDelta: 10.4,
    longitudeDelta: 8.6,
    bounds: { north: 5.1, south: -4.8, west: 33.8, east: 42.0 },
};

export interface BusinessesMapProps {
    entities: MyEntity[];
    selectedId: string | null;
    onSelect: (e: MyEntity) => void;
    height: number;
    isDarkMode: boolean;
}

export const located = (rows: MyEntity[]) =>
    rows.filter((e) => typeof e.latitude === 'number' && typeof e.longitude === 'number') as (MyEntity & { latitude: number; longitude: number })[];

/** Working in it: green · approved: blue · awaiting approval: amber · set-up / changes needed: red · deactivated: grey. */
export function pinColor(e: MyEntity): string {
    if (e.is_active === false) return C.subtle;
    if (e.current) return C.strong;
    if (e.approval === 'PENDING') return C.quiet;
    if (e.approval === 'SETUP' || e.approval === 'REJECTED') return C.danger;
    return C.strong;
}

export const PIN_LEGEND = [
    { get color() { return C.strong; }, label: 'Working in' },
    { get color() { return C.strong; }, label: 'Approved' },
    { get color() { return C.quiet; }, label: 'Awaiting approval' },
    { get color() { return C.danger; }, label: 'Needs setup' },
];
