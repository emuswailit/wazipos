// components/network/checkin.ts
//
// The agent's device location when they register a business ("checkin": {lat, lng}). The backend
// (network/services.py attribute) compares it with the business's pin; a missing or far-away
// check-in flags the business, and a flagged business earns nothing until WaziPOS clears it.

import * as Location from 'expo-location';

export async function readCheckin(timeoutMs = 10000): Promise<{ lat: number; lng: number } | null> {
    try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') return null;
        const pos = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
        ]);
        return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
    } catch {
        return null;
    }
}
