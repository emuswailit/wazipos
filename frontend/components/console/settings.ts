// components/console/settings.ts — desktop console only (blocked in web / phone builds: metro.config.js)
//
// This till's hardware and display settings: the receipt printer, paper, cash drawer, barcode
// scanner and display size. They describe the machine, not the person, so they are device-wide
// (plain localStorage, one key), unlike work data, which lives in per-person spaces
// (utils/storageScope).

import { useSyncExternalStore } from 'react';

import { desktopBridge } from '@/utils/desktop';

export type PaperWidth = 58 | 80;

export interface ConsoleSettings {
    /** Display size: 1 = standard. Applied to the whole window (desktop main.js). */
    zoom: number;
    /**
     * Receipts: 'auto' (default) = a receipt printer that is plugged in, found by itself, else
     * no receipt; 'none' = never print; 'ask' = the print dialog; else one printer's Windows name.
     */
    printer: string;
    paperWidthMm: PaperWidth;
    /** Print a receipt as soon as a sale is saved. */
    autoPrint: boolean;
    copies: 1 | 2;
    /** Kick the cash drawer (through the receipt printer) after cash sales. */
    openDrawerOnCash: boolean;
    /** Send the receipt's own length as the page size (for drivers without a roll size). */
    fitPage: boolean;
    /** Listen for USB / Bluetooth scanners (on by default: nothing happens until one scans). */
    scanner: boolean;
    /** Beep on each scan. */
    scanBeep: boolean;
    /** Last line of every receipt. */
    footer: string;
}

const KEY = 'wazipos_console_settings';

export const DEFAULT_SETTINGS: ConsoleSettings = {
    zoom: 1,
    printer: 'auto',
    paperWidthMm: 80,
    autoPrint: true,
    copies: 1,
    openDrawerOnCash: true,
    fitPage: false,
    scanner: true,
    scanBeep: true,
    footer: 'Thank you for shopping with us!',
};

function read(): ConsoleSettings {
    try {
        const raw = typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null;
        const saved = raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
        // 1.1.0 test builds used '' for "ask each time": now automatic.
        return saved.printer ? saved : { ...saved, printer: 'auto' };
    } catch {
        return DEFAULT_SETTINGS;
    }
}

let current: ConsoleSettings = read();
const listeners = new Set<() => void>();

export function getConsoleSettings(): ConsoleSettings {
    return current;
}

export function updateConsoleSettings(patch: Partial<ConsoleSettings>) {
    current = { ...current, ...patch };
    try {
        window.localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
        // Storage full or blocked: the settings still apply until the app closes.
    }
    if ('zoom' in patch) applyZoom();
    listeners.forEach((l) => l());
}

export function useConsoleSettings(): ConsoleSettings {
    return useSyncExternalStore(
        (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        () => current,
        () => current,
    );
}

/** Apply the saved display size to the window (on start and when it changes). */
export function applyZoom() {
    const bridge = desktopBridge();
    if (bridge?.setZoom) void bridge.setZoom(current.zoom).catch(() => undefined);
}

export const ZOOM_STEPS: { value: number; label: string }[] = [
    { value: 0.9, label: 'Compact' },
    { value: 1, label: 'Standard' },
    { value: 1.15, label: 'Large' },
    { value: 1.3, label: 'Extra large' },
];
