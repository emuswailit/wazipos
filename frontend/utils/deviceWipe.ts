// utils/deviceWipe.ts
//
// NOT USED ON SIGN-OUT ANY MORE: the app never wipes a device (utils/storageScope gives
// each person + business their own space; only uninstalling clears it). Kept for a
// possible future "clear this device" tool.
//
// Everything WaziPOS keeps on this device, removed: used on sign-out and when switching
// business (context/AuthContext login), so nothing of one session reaches the next.
//
//   all platforms  AsyncStorage, the local database (databases/db wipeLocalData)
//   phones         SecureStore keys (token, sign-up details, sync timestamps…) and the
//                  app's cache folder (exports, picked photos)
//   web            localStorage, sessionStorage, every IndexedDB database, Cache Storage
//   memory         module-level caches that outlive a remount (menu preferences)
//
// Never called while anything made on this device is unsent: AuthContext checks
// utils/offlineGuard.unsyncedSummary() first and refuses (or keeps the data) instead.
//
// SecureStore can't list its keys: any new key the app writes there belongs in SECURE_KEYS.

import { wipeLocalData } from '@/databases/db';
import { Platform } from 'react-native';

export const SECURE_KEYS = [
    'wazipos_auth_token',
    'registrationDetails',
    'wazipos_last_offline_alert_timestamp',
    // Sync timestamps: left behind, the next session would sync only "changes since"
    // the previous business's last sync and miss most of its own data.
    'entities_last_sync_time',
    'locations_last_sync_time',
    'frequencies_last_sync_time',
    'preparations_last_sync_time',
    'products_last_sync_time',
    'routes_last_sync_time',
];

async function wipeSecureStore() {
    const SecureStore = require('expo-secure-store');
    await Promise.allSettled(SECURE_KEYS.map((k) => SecureStore.deleteItemAsync(k)));
}

async function wipeFileCache() {
    try {
        const FileSystem = require('expo-file-system/legacy');
        const dir: string | null = FileSystem.cacheDirectory;
        if (!dir) return;
        const names: string[] = await FileSystem.readDirectoryAsync(dir);
        await Promise.allSettled(names.map((n) => FileSystem.deleteAsync(`${dir}${n}`, { idempotent: true })));
    } catch (e) {
        if (__DEV__) console.warn('[deviceWipe] cache folder not cleared:', e);
    }
}

async function wipeWebStores() {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage?.clear();
    } catch {
        /* storage blocked */
    }
    try {
        const idb: any = window.indexedDB;
        if (idb?.databases) {
            const dbs: { name?: string }[] = await idb.databases();
            await Promise.allSettled(
                dbs.filter((d) => d.name).map(
                    (d) =>
                        new Promise<void>((resolve) => {
                            const req = idb.deleteDatabase(d.name);
                            req.onsuccess = req.onerror = req.onblocked = () => resolve();
                        })
                )
            );
        }
    } catch {
        /* older browsers: the app's own database is cleared by wipeLocalData */
    }
    try {
        const cacheStorage: any = (window as any).caches;
        if (cacheStorage?.keys) {
            const keys: string[] = await cacheStorage.keys();
            await Promise.allSettled(keys.map((k) => cacheStorage.delete(k)));
        }
    } catch {
        /* no Cache Storage */
    }
}

function resetMemoryCaches() {
    try {
        require('@/utils/menuPrefs').resetMenuPrefsCache?.();
    } catch {
        /* never block a wipe */
    }
}

/** Remove everything WaziPOS stored on this device. Never throws. */
export async function wipeDeviceData(): Promise<void> {
    await wipeLocalData().catch(() => undefined);
    if (Platform.OS === 'web') await wipeWebStores();
    else await Promise.allSettled([wipeSecureStore(), wipeFileCache()]);
    resetMemoryCaches();
    if (__DEV__) console.log('[deviceWipe] device storage cleared');
}
