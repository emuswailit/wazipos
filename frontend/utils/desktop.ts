// utils/desktop.ts
//
// The WaziPOS desktop app (frontend/desktop, Electron) runs this same web build, served
// from http://localhost:47821 on the computer itself. It talks to the same API.
// window.waziposDesktop is its bridge (desktop/preload.js).

import { Platform } from 'react-native';

/** The public website: links and QR codes meant for other people's phones point here. */
export const PUBLIC_SITE = 'https://wazipos.co.ke';

export type DesktopPrinter = {
    name: string;
    displayName: string;
    isDefault: boolean;
    /** Can print now (desktop 1.1+): false when e.g. a USB printer is unplugged. */
    online?: boolean;
    /** Windows port (USB001…) and driver (desktop 1.1+). */
    port?: string;
    driver?: string;
};
export type DesktopPrintResult = { ok: boolean; cancelled?: boolean; error?: string };

export type DesktopBridge = {
    isDesktop: true;
    platform: 'win32' | 'darwin' | 'linux' | string;
    version: string;
    printHtml: (
        html: string,
        options?: { title?: string; silent?: boolean; deviceName?: string; receipt?: boolean; paperWidthMm?: number; heightMm?: number },
    ) => Promise<DesktopPrintResult>;
    listPrinters: () => Promise<DesktopPrinter[]>;
    /** ESC/POS to a receipt printer (desktop 1.1+): open the cash drawer, cut the paper. */
    rawPrint?: (printer: string, action: 'drawer' | 'cut' | 'bytes', base64?: string) => Promise<DesktopPrintResult>;
    /** Display size 0.8–1.6 (desktop 1.1+). */
    setZoom?: (factor: number) => Promise<number>;
    /** Full screen on/off; omit to ask (desktop 1.1+). */
    setFullScreen?: (on?: boolean) => Promise<boolean>;
    openExternal: (url: string) => Promise<void>;
};

/** The desktop bridge, or undefined in a browser and on phones. */
export function desktopBridge(): DesktopBridge | undefined {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const bridge = (window as any).waziposDesktop;
    return bridge && bridge.isDesktop ? (bridge as DesktopBridge) : undefined;
}

/** True inside the desktop app (also when it shows the dev server). */
export function isDesktop(): boolean {
    return Platform.OS === 'web' && (process.env.EXPO_PUBLIC_DESKTOP === '1' || !!desktopBridge());
}

/**
 * The site address for links other people open (menu QR codes, shared links).
 * In a browser that is the site itself; the desktop app's own address
 * (localhost) only works on that computer, so it uses the public site.
 */
export function publicSiteOrigin(): string | undefined {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    return isDesktop() ? PUBLIC_SITE : window.location.origin;
}
