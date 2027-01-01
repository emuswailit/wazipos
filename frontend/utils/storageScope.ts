// utils/storageScope.ts
//
// Nothing on this device is ever wiped by the app (only uninstalling clears it).
// Instead every person + business gets its own space: every stored key is prefixed
// with the signed-in user and business ("ws_<user>_<entity>__<key>"), and on the web
// the local database is one IndexedDB per person + business. Signing out just closes
// the space; signing back in reopens it where they left off (unsent sales included).
// Another person, or the same person in another business, sees only their own space.
//
//   setStorageScope(claims)   AuthContext: at start-up, sign-in and sign-out
//   scopedKey(key)            the key as stored for the current space
//   scopedLocal               window.localStorage, scoped (web)
//   scopedSecure              expo-secure-store, scoped (phones)
//   utils/scopedAsyncStorage  AsyncStorage, scoped (everything else imports this)
//
// A few keys are the device's, not a person's (GLOBAL_KEYS): the sign-in token,
// the sign-up wizard's details, the last contact with the server, the language and country.
//
// Data saved before this existed (no prefix) is moved once into the space of the
// person signed in at the time (migrateLegacy).

import { Platform } from 'react-native';

const PREFIX = 'ws_';
const ANON = `${PREFIX}anon__`;
const MIGRATED_KEY = 'wazipos_scope_migrated_v1';
const DB_LEGACY_OWNER_KEY = 'wazipos_db_legacy_owner';
const LEGACY_DB = 'WaziposInventoryDB';

export const GLOBAL_KEYS = new Set<string>([
    'wazipos_auth_token',
    'token',
    'authToken',
    'registrationDetails',
    'wazipos_last_server_contact',
    'wazipos_unsynced_owner',
    'wazipos_look_v1', // colour and light / dark (utils/looks): the device's too
    'wazipos_locale', // language + country (utils/i18n): the device's, not a person's
    // The ad / link that first brought this device (utils/campaignSource): saved while signed
    // out, read after sign-up, so it can't live in a person's space.
    'wazipos_campaign_source',
    MIGRATED_KEY,
    DB_LEGACY_OWNER_KEY,
]);

let scope = ''; // "ws_<user>_<entity>__", or '' when signed out
let scopeEntity = ''; // the business of the open space (its entity id), or ''

const clean = (v: any) => String(v ?? '').replace(/[^A-Za-z0-9-]/g, '');

/** The space a decoded login token opens. */
export function scopeOf(claims: any): string {
    const user = clean(claims?.user_id ?? claims?.id);
    if (!user) return '';
    return `${PREFIX}${user}_${clean(claims?.entity_id) || 'none'}__`;
}

export function currentScope(): string {
    return scope;
}

/** The business whose space is open. Work stored in this space belongs to it alone. */
export function currentScopeEntity(): string {
    return scopeEntity;
}

/** The key as stored for the current space (device keys and already-scoped keys unchanged). */
export function scopedKey(key: string): string {
    if (GLOBAL_KEYS.has(key) || key.startsWith(PREFIX)) return key;
    return `${scope || ANON}${key}`;
}

const listeners = new Set<() => void>();
export function onStorageScopeChange(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** Open the space for this sign-in (null: signed out). Moves pre-existing data in once. */
export async function setStorageScope(claims: any | null): Promise<void> {
    const next = claims ? scopeOf(claims) : '';
    if (next && next !== scope) await migrateLegacy(next).catch((e) => console.warn('[storageScope] migration failed:', e));
    if (next === scope) return;
    scope = next;
    scopeEntity = next ? String(claims?.entity_id ?? '') : '';
    try {
        require('@/utils/menuPrefs').resetMenuPrefsCache?.();
    } catch {
        /* memory caches are best effort */
    }
    listeners.forEach((l) => {
        try {
            l();
        } catch {
            /* never block a sign-in */
        }
    });
}

/* ---------------------------------------------------------------- web: localStorage */

const webStorage = (): Storage | null => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
    try {
        return window.localStorage;
    } catch {
        return null;
    }
};

export const scopedLocal = {
    getItem(key: string): string | null {
        return webStorage()?.getItem(scopedKey(key)) ?? null;
    },
    setItem(key: string, value: string) {
        webStorage()?.setItem(scopedKey(key), value);
    },
    removeItem(key: string) {
        webStorage()?.removeItem(scopedKey(key));
    },
};

/* ---------------------------------------------------------------- phones: SecureStore */

export const scopedSecure = {
    getItemAsync(key: string): Promise<string | null> {
        return require('expo-secure-store').getItemAsync(scopedKey(key));
    },
    setItemAsync(key: string, value: string): Promise<void> {
        return require('expo-secure-store').setItemAsync(scopedKey(key), value);
    },
    deleteItemAsync(key: string): Promise<void> {
        return require('expo-secure-store').deleteItemAsync(scopedKey(key));
    },
};

/* ---------------------------------------------------------------- web: the local database */

/** The IndexedDB name for the current space. The old shared database stays with its owner. */
export function localDbName(): string {
    const ls = webStorage();
    if (!scope) return `${LEGACY_DB}_anon`;
    if (!ls) return `${LEGACY_DB}_${scope.slice(PREFIX.length, -2)}`;
    let owner = ls.getItem(DB_LEGACY_OWNER_KEY);
    if (!owner) {
        owner = scope;
        ls.setItem(DB_LEGACY_OWNER_KEY, owner);
    }
    return owner === scope ? LEGACY_DB : `${LEGACY_DB}_${scope.slice(PREFIX.length, -2)}`;
}

/* ---------------------------------------------------------------- one-time move of old data */

const SECURE_LEGACY_KEYS = [
    'wazipos_last_offline_alert_timestamp',
    'entities_last_sync_time',
    'locations_last_sync_time',
    'frequencies_last_sync_time',
    'preparations_last_sync_time',
    'products_last_sync_time',
    'routes_last_sync_time',
    'wazipos_secure_customer_orders_payload',
];

/**
 * Data from before spaces existed has no prefix. It belongs to whoever was signed in at
 * the time — or, if the device was signed out with unsent work, to the person recorded
 * then (wazipos_unsynced_owner). Moved once; never deleted.
 */
async function migrateLegacy(target: string) {
    const AsyncStorage = require('@react-native-async-storage/async-storage').default;
    if (await AsyncStorage.getItem(MIGRATED_KEY)) return;
    let into = target;
    try {
        const marker = JSON.parse((await AsyncStorage.getItem('wazipos_unsynced_owner')) || 'null');
        if (marker) into = scopeOf(marker) || target;
    } catch {
        /* no marker */
    }
    const keys: string[] = (await AsyncStorage.getAllKeys()).filter((k: string) => !k.startsWith(PREFIX) && !GLOBAL_KEYS.has(k));
    if (keys.length) {
        const pairs: [string, string | null][] = await AsyncStorage.multiGet(keys);
        await AsyncStorage.multiSet(pairs.filter(([, v]) => v !== null).map(([k, v]) => [`${into}${k}`, v as string]));
        await AsyncStorage.multiRemove(keys);
    }
    if (Platform.OS === 'web') {
        const ls = webStorage();
        if (ls && !ls.getItem(DB_LEGACY_OWNER_KEY)) ls.setItem(DB_LEGACY_OWNER_KEY, into);
    } else {
        const SecureStore = require('expo-secure-store');
        for (const k of SECURE_LEGACY_KEYS) {
            try {
                const v = await SecureStore.getItemAsync(k);
                if (v !== null && v !== undefined) {
                    await SecureStore.setItemAsync(`${into}${k}`, v);
                    await SecureStore.deleteItemAsync(k);
                }
            } catch {
                /* best effort */
            }
        }
    }
    await AsyncStorage.removeItem('wazipos_unsynced_owner');
    await AsyncStorage.setItem(MIGRATED_KEY, '1');
}

/* ---------------------------------------------------------------- web start-up */

// The web app reloads on every sign-in and sign-out, so the space can be opened right
// here, before anything reads storage (and before the local database picks its name).
if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
        const raw = window.localStorage.getItem('wazipos_auth_token');
        if (raw) {
            const part = raw.split('.')[1] || '';
            const json = decodeURIComponent(
                atob(part.replace(/-/g, '+').replace(/_/g, '/'))
                    .split('')
                    .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                    .join('')
            );
            const claims = JSON.parse(json);
            scope = scopeOf(claims);
            scopeEntity = scope ? String(claims?.entity_id ?? '') : '';
            // Old data (no prefix) moves into this space synchronously, before any store reads it.
            const ls = window.localStorage;
            if (scope && !ls.getItem(MIGRATED_KEY)) {
                let into = scope;
                try {
                    const marker = JSON.parse(ls.getItem('wazipos_unsynced_owner') || 'null');
                    if (marker) into = scopeOf(marker) || scope;
                } catch {
                    /* no marker */
                }
                const keys: string[] = [];
                for (let i = 0; i < ls.length; i++) {
                    const k = ls.key(i);
                    if (k && !k.startsWith(PREFIX) && !GLOBAL_KEYS.has(k)) keys.push(k);
                }
                for (const k of keys) {
                    const v = ls.getItem(k);
                    if (v !== null) ls.setItem(`${into}${k}`, v);
                    ls.removeItem(k);
                }
                if (!ls.getItem(DB_LEGACY_OWNER_KEY)) ls.setItem(DB_LEGACY_OWNER_KEY, into);
                ls.removeItem('wazipos_unsynced_owner');
                ls.setItem(MIGRATED_KEY, '1');
            }
        }
    } catch {
        scope = '';
    }
}
