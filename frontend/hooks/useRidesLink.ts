// hooks/useRidesLink.ts: the live link for boda rides, ws/rides/ (backend rides/consumers.py).
//
// It says that something changed, or where the rider is; screens then ask for the details. Screens
// also ask by themselves every few seconds, so a lost link only makes them slower. Same shape as
// hooks/useTokenLink.ts: backs off, reconnects when the app comes to the front, stops on auth codes.

import { useAuth } from '@/context/AuthContext';
import type { LatLng } from '@/api/ridesApi';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

const WS_URL = 'wss://api.wazipos.co.ke/ws/rides/';
const STOP_CODES = new Set([4001, 4002, 4003, 4403]);
const MAX_BACKOFF_MS = 30_000;
const PING_MS = 30_000;

export interface RideEvent {
    event: 'changed' | 'position' | 'offer' | 'offer_gone' | 'passenger' | 'rider' | 'report' | 'settings' | 'pong';
    ride?: string;
    offer?: string;
    position?: (LatLng & { heading: number | null }) | null;
    km_left?: number;
    minutes_left?: number;
    seen_seconds?: number | null;
    latitude?: number;
    longitude?: number;
}

/** Listen while `on`. Returns whether the link is up. */
export function useRidesLink(onEvent: (e: RideEvent) => void, on = true): boolean {
    const { token } = useAuth() as any;
    const handler = useRef(onEvent);
    handler.current = onEvent;
    const [up, setUp] = useState(false);

    useEffect(() => {
        if (!token || !on) return;
        let ws: WebSocket | null = null;
        let stopped = false;
        let attempt = 0;
        let retry: ReturnType<typeof setTimeout> | null = null;
        let ping: ReturnType<typeof setInterval> | null = null;
        const connect = () => {
            if (stopped) return;
            const socket = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
            ws = socket;
            socket.onopen = () => {
                attempt = 0;
                setUp(true);
                ping = setInterval(() => {
                    if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'ping' }));
                }, PING_MS);
            };
            socket.onmessage = (msg) => {
                try {
                    const data = JSON.parse(String(msg.data));
                    if (!stopped && data?.event !== 'pong') handler.current(data);
                } catch {
                    /* not for us */
                }
            };
            socket.onclose = (e) => {
                setUp(false);
                if (ping) clearInterval(ping);
                ping = null;
                if (stopped || STOP_CODES.has(e.code)) return;
                retry = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++));
            };
        };
        const app = AppState.addEventListener('change', (state) => {
            if (state !== 'active' || stopped || ws?.readyState === 1 || ws?.readyState === 0) return;
            if (retry) clearTimeout(retry);
            attempt = 0;
            connect();
        });
        connect();
        return () => {
            stopped = true;
            app.remove();
            if (retry) clearTimeout(retry);
            if (ping) clearInterval(ping);
            ws?.close();
            setUp(false);
        };
    }, [token, on]);
    return up;
}
