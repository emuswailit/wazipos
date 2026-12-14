// hooks/useSystemTillBalanceSocket.ts
//
// ws/payments/system-till-balance/?token=<jwt> (backend payments/consumers.SystemTillBalanceConsumer):
// the WaziPOS system till's balance (WAZIPOS_SYSTEM_TILL — every pay-in lands there, every payout
// leaves from it), for the system super user. A reading arrives as soon as the socket connects,
// then every 5 minutes; refresh() asks for one now (once per 30 s).
//
// Reconnects with backoff; stops on 4001-4003 (sign-in) and 4403 (not the super user).

import { useAuth } from '@/context/AuthContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '@/utils/i18n';

const WS_URL = 'wss://api.wazipos.co.ke/ws/payments/system-till-balance/';
const STOP_CODES = new Set([4001, 4002, 4003, 4403]);
const MAX_BACKOFF_MS = 60_000;
const PING_MS = 60_000;

export interface TillBalance {
    account_number: string | null;
    /** null when JamboPay couldn't be read (see error). */
    balance: string | null;
    currency: string;
    checked_at: string | null;
    next_in: number | null;
    error: string | null;
    /** WAZIPOS_SYSTEM_TILL_PIN has a value in backend/.env (false: payouts from the till are on hold). */
    pin_set: boolean | null;
}

export function useSystemTillBalanceSocket(enabled = true) {
    const { token } = useAuth() as { token?: string | null };
    const [till, setTill] = useState<TillBalance | null>(null);
    const [live, setLive] = useState(false);
    const [checking, setChecking] = useState(false);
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
            setChecking(true); // the server sends a reading straight away
            ws.onopen = () => {
                attempt = 0;
                setLive(true);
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
                if (data?.event === 'till.balance') {
                    setTill({
                        account_number: data.account_number ?? null,
                        balance: data.balance ?? null,
                        currency: data.currency || 'KES',
                        checked_at: data.checked_at ?? null,
                        next_in: data.next_in ?? null,
                        error: data.error ?? null,
                        pin_set: typeof data.pin_set === 'boolean' ? data.pin_set : null,
                    });
                    setChecking(false);
                    setNotice(null);
                } else if (data?.event === 'till.throttled') {
                    setChecking(false);
                    setNotice(t('Checked moments ago — again in {value} s.', { value: data.retry_in ?? 30 }));
                }
            };
            ws.onclose = (e) => {
                if (ping) clearInterval(ping);
                ping = null;
                if (wsRef.current === ws) wsRef.current = null;
                setLive(false);
                setChecking(false);
                if (STOP_CODES.has(e.code)) return;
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

    const refresh = useCallback(() => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        setChecking(true);
        setNotice(null);
        ws.send(JSON.stringify({ type: 'refresh' }));
        return true;
    }, []);

    return { till, live, checking, notice, refresh };
}
