// hooks/useJambopayAccountsSocket.ts
//
// ws/payments/jambopay-accounts/?token=<jwt> (backend payments/consumers.py): every JamboPay
// wallet account and its balance for the system super user. The server sends the latest
// report on connect and a new one every 5 minutes while the screen is open; refresh()
// asks for one now (the server allows that once every 30 s).
//
// Reconnects with backoff; stops on 4001-4003 (sign-in) and 4403 (not the super user).

import type { JambopayReport } from '@/api/jambopayAccountsApi';
import { useAuth } from '@/context/AuthContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '@/utils/i18n';

const WS_URL = 'wss://api.wazipos.co.ke/ws/payments/jambopay-accounts/';
const STOP_CODES: Record<number, string> = {
    4001: 'Please sign in again.',
    4002: 'Your session is not valid. Please sign in again.',
    4003: 'Your session has expired. Please sign in again.',
    4403: 'Only the system super admin can see JamboPay accounts.',
};
const MAX_BACKOFF_MS = 60_000;
const PING_MS = 60_000;

export type SocketStatus = 'connecting' | 'live' | 'reconnecting' | 'stopped';

export interface JambopayLiveState {
    report: JambopayReport | null;
    generatedAt: string | null;
    /** Seconds between server runs (300). */
    nextIn: number | null;
    status: SocketStatus;
    /** A run is going on the server right now. */
    refreshing: boolean;
    /** The last run failed (the report shown is the previous good one). */
    runErrors: string[];
    /** Why the socket stopped for good (sign-in / not allowed). */
    stopReason: string | null;
    notice: string | null;
    refresh: () => boolean;
}

export function useJambopayAccountsSocket(enabled = true): JambopayLiveState {
    const { token } = useAuth() as { token?: string | null };
    const [report, setReport] = useState<JambopayReport | null>(null);
    const [generatedAt, setGeneratedAt] = useState<string | null>(null);
    const [nextIn, setNextIn] = useState<number | null>(null);
    const [status, setStatus] = useState<SocketStatus>('connecting');
    const [refreshing, setRefreshing] = useState(false);
    const [runErrors, setRunErrors] = useState<string[]>([]);
    const [stopReason, setStopReason] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const wsRef = useRef<WebSocket | null>(null);

    useEffect(() => {
        if (!enabled || !token) return;
        let stopped = false;
        let attempt = 0;
        let retry: ReturnType<typeof setTimeout> | null = null;
        let ping: ReturnType<typeof setInterval> | null = null;

        const schedule = () => {
            if (stopped) return;
            setStatus('reconnecting');
            retry = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++));
        };
        const connect = () => {
            if (stopped) return;
            let ws: WebSocket;
            try {
                ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
            } catch {
                schedule();
                return;
            }
            wsRef.current = ws;
            ws.onopen = () => {
                attempt = 0;
                setStatus('live');
                setStopReason(null);
                ping = setInterval(() => {
                    try {
                        ws.send(JSON.stringify({ type: 'ping' }));
                    } catch {
                        /* closed */
                    }
                }, PING_MS);
            };
            ws.onmessage = (msg) => {
                let data: any;
                try {
                    data = JSON.parse(String(msg.data));
                } catch {
                    return;
                }
                switch (data?.event) {
                    case 'jambopay.accounts':
                        setReport(data.report ?? null);
                        setGeneratedAt(data.generated_at ?? null);
                        setNextIn(data.next_in ?? null);
                        setRunErrors([]);
                        setRefreshing(false);
                        setNotice(null);
                        break;
                    case 'jambopay.refreshing':
                    case 'jambopay.waiting':
                        setRefreshing(true);
                        break;
                    case 'jambopay.error':
                        setRunErrors(Array.isArray(data.errors) ? data.errors : ['The last update failed.']);
                        setRefreshing(false);
                        break;
                    case 'jambopay.throttled':
                        setNotice(t('Just updated — you can refresh again in {value} seconds.', { value: data.retry_in ?? 30 }));
                        setRefreshing(false);
                        break;
                }
            };
            ws.onclose = (e) => {
                if (ping) clearInterval(ping);
                ping = null;
                if (wsRef.current === ws) wsRef.current = null;
                setRefreshing(false);
                if (STOP_CODES[e.code]) {
                    setStatus('stopped');
                    setStopReason(STOP_CODES[e.code]);
                    return;
                }
                schedule();
            };
            ws.onerror = () => {
                try {
                    ws.close();
                } catch {
                    /* already closed */
                }
            };
        };

        const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active' && !wsRef.current && !stopped) {
                if (retry) clearTimeout(retry);
                attempt = 0;
                connect();
            }
        });

        setStatus('connecting');
        connect();
        return () => {
            stopped = true;
            sub.remove();
            if (retry) clearTimeout(retry);
            if (ping) clearInterval(ping);
            try {
                wsRef.current?.close();
            } catch {
                /* already closed */
            }
            wsRef.current = null;
        };
    }, [enabled, token]);

    /** Ask the server for a run now. False when the socket isn't open. */
    const refresh = useCallback(() => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        setNotice(null);
        setRefreshing(true);
        ws.send(JSON.stringify({ type: 'refresh' }));
        return true;
    }, []);

    return { report, generatedAt, nextIn, status, refreshing, runErrors, stopReason, notice, refresh };
}
