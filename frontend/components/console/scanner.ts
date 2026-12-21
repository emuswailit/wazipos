// components/console/scanner.ts — desktop console only
//
// USB (and Bluetooth HID) barcode scanners act as keyboards: they type the code very fast and
// press Enter. This tells a scan from a person typing by speed: at least MIN_LENGTH characters,
// each within MAX_GAP_MS of the previous, ended by Enter (or Tab). A scan is handed to whoever
// listens (the till adds the product); anywhere else the console says what was scanned.
//
// When the cursor is in a text box the scanner's characters land there too: the listener
// takes them back out, so a scan never leaves a code behind in a search or quantity field.

import { useEffect, useRef, useSyncExternalStore } from 'react';

const MAX_GAP_MS = 45;
const MIN_LENGTH = 3;

type ScanHandler = (code: string) => boolean | void;

/** Most recent first: the screen in front gets the scan; return true when handled. */
const handlers: ScanHandler[] = [];
let fallback: ((code: string) => void) | null = null;

/** Listen for scans while mounted (the till, stock screens…). */
export function useScan(handler: ScanHandler, enabled = true) {
    const ref = useRef(handler);
    ref.current = handler;
    useEffect(() => {
        if (!enabled) return;
        const h: ScanHandler = (code) => ref.current(code);
        handlers.unshift(h);
        return () => {
            const i = handlers.indexOf(h);
            if (i >= 0) handlers.splice(i, 1);
        };
    }, [enabled]);
}

// A scanner needs no set-up: it is "connected" from its first scan this session.
let scannerSeen = false;
const seenListeners = new Set<() => void>();

/** Whether a scanner has scanned since the app opened (the console shows it as connected). */
export function useScannerSeen(): boolean {
    return useSyncExternalStore(
        (l) => {
            seenListeners.add(l);
            return () => seenListeners.delete(l);
        },
        () => scannerSeen,
        () => scannerSeen,
    );
}

function dispatch(code: string) {
    if (!scannerSeen) {
        scannerSeen = true;
        seenListeners.forEach((l) => l());
    }
    for (const h of handlers) {
        if (h(code) !== false) return;
    }
    fallback?.(code);
}

/** Set the value of a React-controlled input/textarea so React sees the change. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Start listening (the console shell, once). `onUnhandled` runs for scans no screen took.
 * Returns a stop function.
 */
export function startScannerListener(isEnabled: () => boolean, onUnhandled: (code: string) => void): () => void {
    fallback = onUnhandled;
    let buffer = '';
    let last = 0;
    let target: HTMLInputElement | HTMLTextAreaElement | null = null;
    let valueBefore = '';

    const reset = () => {
        buffer = '';
        target = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (!isEnabled()) return;
        const now = performance.now();
        const gap = now - last;
        last = now;

        if (e.key === 'Enter' || e.key === 'Tab') {
            if (buffer.length >= MIN_LENGTH && gap <= MAX_GAP_MS * 3) {
                e.preventDefault();
                e.stopPropagation();
                const code = buffer;
                // Take the scanned characters back out of the text box they went into.
                if (target && target.value.endsWith(code)) setNativeValue(target, valueBefore);
                reset();
                dispatch(code);
                return;
            }
            reset();
            return;
        }

        if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) {
            if (e.key !== 'Shift') reset();
            return;
        }

        if (buffer && gap > MAX_GAP_MS) reset();
        if (!buffer) {
            const el = document.activeElement;
            target = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
            valueBefore = target ? target.value : '';
        }
        buffer += e.key;
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
        window.removeEventListener('keydown', onKeyDown, true);
        fallback = null;
    };
}
