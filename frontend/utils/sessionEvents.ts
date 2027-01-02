import { t } from '@/utils/i18n';
// utils/sessionEvents.ts
//
// One device at a time (backend authentication/session_auth.py): when this
// device's sign-in session has ended (the account signed in on another device,
// or this device was signed out from Profile -> Devices & sign-ins or from the
// "this wasn't me" email) the API answers 401 {code: "session_ended", detail}.
// Every API client reports it here (utils/clientContext.ts); AuthContext
// listens, tells the user why and signs this device out.

type Listener = (reason: string) => void;

const listeners = new Set<Listener>();
let fired = false;

export const SESSION_ENDED = 'session_ended';

export function onSessionEnded(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** Called by the API clients; only the first 401 of a burst is passed on. */
export function reportSessionEnded(reason?: string) {
    if (fired) return;
    fired = true;
    const why = reason || t("You were signed out. Please sign in again.");
    listeners.forEach((l) => {
        try {
            l(why);
        } catch {
            // a listener must never break the request pipeline
        }
    });
}

/** Signing out on purpose: later "session ended" answers are expected, not news. */
export function muteSessionEnded() {
    fired = true;
}

/** After signing in again. */
export function resetSessionEnded() {
    fired = false;
}

/** The reason when an API response says this device's session has ended, else null. */
export function sessionEndedReason(status?: number, data?: any): string | null {
    if (status !== 401 || !data) return null;
    const code = data.code ?? data.detail?.code;
    // The sign-in ran out (24 hours): the server refuses the old token, or the app already dropped it
    // (hooks/storage.ts getToken) and sent none. Ignored when nobody is signed in (AuthContext).
    if (code === 'token_not_valid' || (!code && /credentials were not provided/i.test(String(data.detail ?? '')))) {
        return t('Your sign-in has expired. Please sign in again.');
    }
    // Blocked by WaziPOS (Admin, Users, Block).
    if (code === 'user_inactive') return t('Your account is blocked. Contact WaziPOS support.');
    if (code !== SESSION_ENDED) return null;
    const detail = typeof data.detail === 'string' ? data.detail : data.detail?.detail;
    return String(detail || t("You were signed out. Please sign in again."));
}
