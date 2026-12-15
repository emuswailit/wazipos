// utils/unsentReporter.ts
//
// Tells the server what this device holds unsent (utils/offlineGuard unsyncedSummary), so a
// business's admins hear about work stuck on a staff device (backend
// authentication/utils/unsent_alerts.py, ReportUnsentWork). Sent after every sync pass
// (hooks/useOfflineOrderSync: on start, on reconnect, every 2 minutes while online) only when
// the picture changed or every few hours, and once more just before signing out.

import { Platform } from 'react-native';

import sessionsApi from '@/api/sessionsApi';
import { unsyncedSummary } from '@/utils/offlineGuard';

const RESEND_MS = 6 * 3600_000;
let lastSig = '';
let lastAt = 0;
let lastToken = '';

async function storedToken(): Promise<string> {
    try {
        if (Platform.OS === 'web') return typeof window !== 'undefined' ? window.localStorage.getItem('wazipos_auth_token') || '' : '';
        return (await require('expo-secure-store').getItemAsync('wazipos_auth_token')) || '';
    } catch {
        return '';
    }
}

/** Report this device's unsent work (skipped when unchanged, unless `force`). Never throws. */
export async function reportUnsentWork(force = false): Promise<void> {
    try {
        const token = await storedToken();
        if (!token) return; // not signed in: nothing to report to
        if (token !== lastToken) {
            // A new sign-in (or business switch): report afresh.
            lastToken = token;
            lastSig = '';
        }
        const { items } = await unsyncedSummary();
        const sig = JSON.stringify(items.map((i) => [i.key, i.count]));
        if (!force && sig === lastSig && Date.now() - lastAt < RESEND_MS) return;
        const res: any = await sessionsApi.reportUnsent(items).catch(() => null);
        if (res?.ok) {
            lastSig = sig;
            lastAt = Date.now();
        }
    } catch {
        // best effort: the next sync pass tries again
    }
}
