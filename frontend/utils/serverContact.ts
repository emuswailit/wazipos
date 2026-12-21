// utils/serverContact.ts
//
// When this device last got an answer from the WaziPOS API. The API clients record
// it on every response (utils/clientContext); utils/offlineGuard limits offline
// work to a day since then. No other imports: the API clients load this.

import AsyncStorage from '@/utils/scopedAsyncStorage';

const CONTACT_KEY = 'wazipos_last_server_contact';
let lastContact = 0;
let lastWritten = 0;

/** Any HTTP answer from the API: the device is in touch. */
export function recordServerContact() {
    lastContact = Date.now();
    if (lastContact - lastWritten > 60_000) {
        lastWritten = lastContact;
        AsyncStorage.setItem(CONTACT_KEY, String(lastContact)).catch(() => undefined);
    }
}

export async function lastServerContact(): Promise<number> {
    if (lastContact) return lastContact;
    try {
        lastContact = Number(await AsyncStorage.getItem(CONTACT_KEY)) || 0;
    } catch {
        lastContact = 0;
    }
    return lastContact;
}
