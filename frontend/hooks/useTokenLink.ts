// hooks/useTokenLink.ts
//
// Live link to the business's WaziPOS tokens: ws/billing/tokens/ (backend billing/outage.py).
// While tokens are out, staff devices keep cash sales here (utils/offlineGuard). When tokens are
// bought the server says so to every connected device, and this one sends what it kept at once.
// The owner and administrator also see live every device online (Profile, OnlineDevicesCard) and
// what waits on staff devices (BillingHub).
//
// Reconnects with backoff and when the app returns to the front; stops on auth close codes.

import { useAuth } from '@/context/AuthContext';
import { onPendingOrdersChanged } from '@/services/pendingOrdersSignal';
import { reportUnsentWork } from '@/utils/unsentReporter';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

const WS_URL = 'wss://api.wazipos.co.ke/ws/billing/tokens/';
const STOP_CODES = new Set([4001, 4002, 4003, 4403]);
const MAX_BACKOFF_MS = 60_000;
const PING_MS = 30_000;
const REPORT_AFTER_MS = 3_000;

export interface WaitingDevice {
    id: string;
    name: string;
    device: string;
    total: number;
    items: { key: string; label: string; count: number }[];
    reported_at: string;
    online: boolean;
    signed_out: boolean;
}

/** A device connected to the business now. */
export interface OnlineDevice {
    id: string;
    name: string;
    role: string;
    device: string;
    source: string;
    signed_in_at: string;
    waiting: number;
}

export interface TokenState {
    entity: string;
    can_operate: boolean;
    /** Owner and administrator only. */
    devices?: WaitingDevice[];
    online?: OnlineDevice[];
}

let current: TokenState | null = null;
const listeners = new Set<(s: TokenState | null) => void>();
const publish = (s: TokenState | null) => {
    current = s;
    listeners.forEach((fn) => fn(s));
};

/** The last thing the server said about this business's tokens (null: not connected yet). */
export function useTokenState(): TokenState | null {
    const [s, setS] = useState(current);
    useEffect(() => {
        setS(current);
        listeners.add(setS);
        return () => {
            listeners.delete(setS);
        };
    }, []);
    return s;
}

/** Keep the link open while someone is signed in (call once, high in the app). onTokens: send what is kept here. */
export function useTokenLink(onTokens: () => Promise<{ remaining: number } | null>) {
    const { token, user } = useAuth() as any;
    const inBusiness = !!user?.entity && !['', 'Default'].includes(String(user?.entity_type ?? ''));
    const send = useRef(onTokens);
    send.current = onTokens;

    useEffect(() => {
        publish(null);
        if (!token || !inBusiness) return;
        let ws: WebSocket | null = null;
        let stopped = false;
        let attempt = 0;
        let open = false;
        let wasOut = false;
        let retry: ReturnType<typeof setTimeout> | null = null;
        let ping: ReturnType<typeof setInterval> | null = null;
        let report: ReturnType<typeof setTimeout> | null = null;

        const sendKept = async () => {
            // A pass already running may have been refused before the tokens came: then go once more.
            const first = await send.current();
            if (!stopped && first?.remaining) await send.current();
        };
        const connect = () => {
            if (stopped) return;
            const socket = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
            ws = socket;
            socket.onopen = () => {
                attempt = 0;
                open = true;
                ping = setInterval(() => {
                    if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'ping' }));
                }, PING_MS);
            };
            socket.onmessage = (msg) => {
                let data: any = null;
                try {
                    data = JSON.parse(String(msg.data));
                } catch {
                    return;
                }
                if (stopped || data?.event !== 'tokens') return;
                publish(data as TokenState);
                if (!data.can_operate) wasOut = true;
                else if (wasOut) {
                    wasOut = false;
                    void sendKept();
                }
            };
            socket.onclose = (e) => {
                open = false;
                if (ping) clearInterval(ping);
                ping = null;
                if (stopped || STOP_CODES.has(e.code)) return;
                retry = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++));
            };
        };

        const app = AppState.addEventListener('change', (state) => {
            if (state !== 'active' || open || stopped || ws?.readyState === 0) return;
            if (retry) clearTimeout(retry);
            attempt = 0;
            connect();
        });
        // A sale was kept here or sent: the owner sees the new count within seconds.
        const offPending = onPendingOrdersChanged(() => {
            if (report) clearTimeout(report);
            report = setTimeout(() => void reportUnsentWork(), REPORT_AFTER_MS);
        });

        connect();
        return () => {
            stopped = true;
            app.remove();
            offPending();
            if (retry) clearTimeout(retry);
            if (ping) clearInterval(ping);
            if (report) clearTimeout(report);
            ws?.close();
        };
    }, [token, inBusiness]);
}
