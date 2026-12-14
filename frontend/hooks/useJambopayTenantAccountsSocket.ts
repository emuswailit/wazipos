// hooks/useJambopayTenantAccountsSocket.ts
//
// ws/payments/jambopay-tenant-accounts/?token=<jwt> (backend payments/consumers.JambopayTenantAccountsConsumer):
// every account under the main JamboPay tenant, for the system super user. A report arrives as soon
// as the socket connects, then every 5 minutes; refresh() asks for one now (once per 30 s).
//
// Reconnects with backoff; stops on 4001-4003 (sign-in) and 4403 (not the super user).

import type { JambopayTenantAccounts } from '@/api/jambopayAccountsApi';
import { useAuth } from '@/context/AuthContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { t } from '@/utils/i18n';

const WS_URL = 'wss://api.wazipos.co.ke/ws/payments/jambopay-tenant-accounts/';
const STOP_CODES = new Set([4001, 4002, 4003, 4403]);
const MAX_BACKOFF_MS = 60_000;
const PING_MS = 60_000;

export function useJambopayTenantAccountsSocket(enabled = true) {
    const { token } = useAuth() as { token?: string | null };
    const [report, setReport] = useState<JambopayTenantAccounts | null>(null);
    const [errors, setErrors] = useState<string[]>([]);
    const [generatedAt, setGeneratedAt] = useState<string | null>(null);
    const [nextIn, setNextIn] = useState<number | null>(null);
    const [live, setLive] = useState(false);
    const [checking, setChecking] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    /** Signed out / not the super user: the socket gave up for good. */
    const [stopped, setStopped] = useState(false);
    const wsRef = useRef<WebSocket | null>(null);

    useEffect(() => {
        if (!enabled || !token) return;
        let closed = false;
        let attempt = 0;
        let retry: ReturnType<typeof setTimeout> | null = null;
        let ping: ReturnType<typeof setInterval> | null = null;
        setStopped(false);

        const schedule = () => {
            if (closed) return;
            retry = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++));
        };
        const connect = () => {
            if (closed) return;
            let ws: WebSocket;
            try {
                ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
            } catch {
                schedule();
                return;
            }
            wsRef.current = ws;
            setChecking(true); // the server sends a report straight away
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
                if (data?.event === 'tenant.accounts') {
                    if (data.report) setReport(data.report); // keep the last good list when a run fails
                    setErrors(Array.isArray(data.errors) ? data.errors : []);
                    setGeneratedAt(data.generated_at ?? null);
                    setNextIn(data.next_in ?? null);
                    setChecking(false);
                    setNotice(null);
                } else if (data?.event === 'tenant.refreshing') {
                    setChecking(true);
                } else if (data?.event === 'tenant.throttled') {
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
                if (STOP_CODES.has(e.code)) {
                    setStopped(true);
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
            if (state === 'active' && !wsRef.current && !closed) {
                if (retry) clearTimeout(retry);
                attempt = 0;
                connect();
            }
        });
        connect();
        return () => {
            closed = true;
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

    return { report, errors, generatedAt, nextIn, live, checking, notice, stopped, refresh, setReport };
}
