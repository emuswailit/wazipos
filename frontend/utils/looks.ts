// utils/looks.ts
//
// The looks a person can pick under Profile > Look and feel (components/account/LookCard).
// Every look follows the same rules: one colour with its light tints, a near-black for text and
// dark mode, and one accent kept for the single main button on a screen. Calm blue is the default.
// The choice is kept on the device, for whoever uses it, and applies from the next screen drawn.

import AsyncStorage from '@react-native-async-storage/async-storage';

export type LookKey = 'blue' | 'green' | 'plum' | 'teal' | 'black';

export interface Look {
    key: LookKey;
    /** English name; run it through t() to show it. */
    name: string;
    /** The one colour: headers, links, chosen items. White text sits on it. */
    primary: string;
    primaryDark: string;
    /** The same colour in dark mode: lighter, but still dark enough for white text. */
    primaryNight: string;
    /** Icons and links on a dark background. */
    light: string;
    pale: string;
    mist: string;
    line: string;
    ink: string;
    nightPanel: string;
    nightField: string;
    nightLine: string;
    /** Main button and its text. */
    cta: string;
    ctaText: string;
}

const MANGO = '#FFC02E';

export const LOOKS: Look[] = [
    { key: 'blue', name: 'Calm blue', primary: '#1D4DFF', primaryDark: '#1638C2', primaryNight: '#5B80FF', light: '#8FABFF', pale: '#B9C8F7', mist: '#EEF2FB', line: '#DDE4F3', ink: '#0A1430', nightPanel: '#121D3D', nightField: '#182549', nightLine: '#25335C', cta: MANGO, ctaText: '#0A1430' },
    { key: 'green', name: 'Forest green', primary: '#0B6B4B', primaryDark: '#07503A', primaryNight: '#2F9A70', light: '#8FD9BD', pale: '#BFE3D4', mist: '#EDF6F2', line: '#D9E9E2', ink: '#0A211A', nightPanel: '#0F2D24', nightField: '#15382D', nightLine: '#23493C', cta: MANGO, ctaText: '#0A211A' },
    { key: 'plum', name: 'Plum', primary: '#7A2E8E', primaryDark: '#5B1F6C', primaryNight: '#B06DC4', light: '#DDB0EA', pale: '#E4CDEB', mist: '#F7F0F9', line: '#EADDEE', ink: '#220A2A', nightPanel: '#2F1438', nightField: '#3A1B45', nightLine: '#4D2A59', cta: MANGO, ctaText: '#220A2A' },
    { key: 'teal', name: 'Lake teal', primary: '#00687A', primaryDark: '#004E5C', primaryNight: '#2B93A4', light: '#8AD3E0', pale: '#B8E0E7', mist: '#ECF6F8', line: '#D6E8EC', ink: '#06222A', nightPanel: '#0B2F39', nightField: '#113A46', nightLine: '#1E4C59', cta: MANGO, ctaText: '#06222A' },
    { key: 'black', name: 'Black and white', primary: '#1B1F2A', primaryDark: '#2A3040', primaryNight: '#7C87A3', light: '#C3C9D6', pale: '#CDD2DC', mist: '#F1F2F5', line: '#E0E3E9', ink: '#12151C', nightPanel: '#1C2029', nightField: '#272C38', nightLine: '#373D4B', cta: MANGO, ctaText: '#12151C' },
];

export const DEFAULT_LOOK = LOOKS[0];
export const lookOf = (key?: string | null): Look => LOOKS.find((l) => l.key === key) ?? DEFAULT_LOOK;

const STORE_KEY = 'wazipos_look_v1';

export interface SavedLook {
    look: LookKey;
    dark: boolean;
}

export async function readLook(): Promise<SavedLook> {
    try {
        const saved = JSON.parse((await AsyncStorage.getItem(STORE_KEY)) || 'null');
        return { look: lookOf(saved?.look).key, dark: !!saved?.dark };
    } catch {
        return { look: DEFAULT_LOOK.key, dark: false };
    }
}

export const saveLook = (v: SavedLook) => AsyncStorage.setItem(STORE_KEY, JSON.stringify(v)).catch(() => undefined);

/* ------------------------------------------------------------------ tones */

/**
 * Colours for status tones, for code that reads them outside a component. Good news is the look's
 * own colour, waiting is slate, and red is only for what failed. AuthProvider keeps it in step.
 */
let now: { look: Look; dark: boolean } = { look: DEFAULT_LOOK, dark: false };
export const setCurrentLook = (look: Look, dark: boolean) => {
    now = { look, dark };
};
export const toneNow = {
    get strong() { return now.dark ? now.look.light : now.look.primary; },
    get quiet() { return now.dark ? '#A9B6D6' : '#4A5675'; },
    get danger() { return now.dark ? '#F2847C' : '#B3261E'; },
};

/** `#rrggbb` with an opacity from 0 to 1. */
const withAlpha = (hex: string, alpha: number) => `${hex}${Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0')}`;

/**
 * The look's colours by job, for code without `theme` at hand. Read them while drawing (or through a
 * getter), never into a constant: they change when the person picks another look or dark mode.
 */
export const C = {
    /** The look's colour as an icon or text on the page; `primary` as a fill under white text. */
    get strong() { return toneNow.strong; },
    get primary() { return now.dark ? now.look.primaryNight : now.look.primary; },
    /** Waiting, neutral, secondary text. */
    get quiet() { return toneNow.quiet; },
    quietFill: '#4A5675',
    get subtle() { return now.dark ? '#8C9AC0' : '#5D6987'; },
    /** Failed or removing; `dangerFill` under white text. */
    get danger() { return toneNow.danger; },
    dangerFill: '#B3261E',
    get ink() { return now.look.ink; },
    get pale() { return now.look.pale; },
    get mist() { return now.look.mist; },
    get line() { return now.look.line; },
    get nightPanel() { return now.look.nightPanel; },
    get nightField() { return now.look.nightField; },
    get nightLine() { return now.look.nightLine; },
    nightText: '#DCE4FA',
    /** A light wash of the look's colour, in either mode. */
    get soft() { return withAlpha(toneNow.strong, now.dark ? 0.16 : 0.1); },
    get field() { return now.dark ? now.look.nightField : now.look.mist; },
    a: withAlpha,
};
