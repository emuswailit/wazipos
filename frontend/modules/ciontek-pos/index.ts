// modules/ciontek-pos — Ciontek CS30 / CS30Pro / CS30G hand-held (eTIMS SmartPOS): built-in
// thermal printer and scanner (Android only; native code in android/). `null`-safe: on other
// phones, on web, or in an app built without the vendor SDK, available() is false and callers
// fall back (printing through the Android print dialog).

import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type SlipItem =
    | { kind: 'text'; text: string; size?: 'small' | 'normal' | 'large' }
    | { kind: 'qr'; value: string; size?: number }
    | { kind: 'line' }
    | { kind: 'feed'; lines?: number };

type Native = {
    isAvailable(): boolean;
    status(): Promise<number | null>;
    printSlip(items: SlipItem[], gray: number | null): Promise<void>;
    configureScanner(): boolean;
};

const native: Native | null = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('CiontekPos') : null;

/** True on a Ciontek hand-held running a build that includes the SDK. */
export function available(): boolean {
    try {
        return !!native?.isAvailable();
    } catch {
        return false;
    }
}

/** Print one slip on the built-in printer (rejects with a readable message: paper, heat, battery…). */
export async function printSlip(items: SlipItem[], gray?: 1 | 2 | 3): Promise<void> {
    if (!native) throw new Error('This device has no Ciontek printer');
    await native.printSlip(items, gray ?? null);
}

/** Built-in scanner: type scanned codes into the focused field and press Enter. */
export function configureScanner(): boolean {
    try {
        return !!native?.configureScanner();
    } catch {
        return false;
    }
}

export default { available, printSlip, configureScanner };
