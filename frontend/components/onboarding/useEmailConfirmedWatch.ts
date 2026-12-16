// components/onboarding/useEmailConfirmedWatch.ts
//
// The confirmation link is usually opened somewhere else (the mail app, another browser), so
// whoever is waiting for it shouldn't need an "I've opened it" tap: while `enabled`, this asks
// the server every few seconds, and at once when the person comes back to the app or tab,
// and calls onConfirmed the first time the email shows as confirmed.
// Used by the sign-up wizard (GetStartedWizard EmailStep) and the business form's EmailGate.

import verifyApi from '@/api/verifyApi';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

const EVERY_MS = 5000;
const STOP_AFTER_MS = 20 * 60_000; // then only on return to the app / tab

export function useEmailConfirmedWatch(enabled: boolean, onConfirmed: () => void) {
    const cb = useRef(onConfirmed);
    cb.current = onConfirmed;

    useEffect(() => {
        if (!enabled) return;
        let done = false;
        let busy = false;
        const started = Date.now();
        const check = async () => {
            if (done || busy) return;
            busy = true;
            try {
                const res: any = await verifyApi.status();
                if (!done && res?.data?.verification?.email_verified) {
                    done = true;
                    cb.current();
                }
            } catch {
                // offline or server busy: try again on the next tick
            } finally {
                busy = false;
            }
        };
        const timer = setInterval(() => {
            if (Date.now() - started < STOP_AFTER_MS) void check();
        }, EVERY_MS);
        const app = AppState.addEventListener('change', (s) => s === 'active' && void check());
        const onVisible = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible') void check();
        };
        if (Platform.OS === 'web' && typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onVisible);
            window.addEventListener('focus', onVisible);
        }
        return () => {
            done = true;
            clearInterval(timer);
            app.remove();
            if (Platform.OS === 'web' && typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisible);
                window.removeEventListener('focus', onVisible);
            }
        };
    }, [enabled]);
}

/** A web-mail inbox for well-known addresses ("Open Gmail"), or null. */
export function inboxFor(email: string | null | undefined): { label: string; url: string } | null {
    const domain = String(email || '').split('@')[1]?.toLowerCase() || '';
    if (['gmail.com', 'googlemail.com'].includes(domain)) return { label: 'Gmail', url: 'https://mail.google.com/mail/u/0/#search/wazipos' };
    if (/^(outlook|hotmail|live|msn)\./.test(domain)) return { label: 'Outlook', url: 'https://outlook.live.com/mail/' };
    if (/^(yahoo|ymail)\./.test(domain)) return { label: 'Yahoo Mail', url: 'https://mail.yahoo.com/' };
    if (domain === 'icloud.com' || domain === 'me.com') return { label: 'iCloud Mail', url: 'https://www.icloud.com/mail' };
    return null;
}
