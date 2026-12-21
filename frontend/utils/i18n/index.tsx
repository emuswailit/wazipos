// utils/i18n/index.tsx
//
// App translation (user request 2026-12-13). No library: the English text IS the key.
//
//   const { t } = useT();            in a component: re-renders when the language changes
//   t('Sign in')                     -> 'Ingia' in Swahili, 'Sign in' in English
//   t('Hello {name}', { name })      -> placeholders in {braces}, filled in either language
//   t(item.title)                    -> menu titles, tab names... translated where they're shown
//
// Anything not in the dictionary shows in English, so screens can be translated one at a
// time and nothing ever shows blank. To translate a screen: wrap its words in t(...) and
// add the English -> Swahili pairs to utils/i18n/sw.ts. In development the console lists
// each English text still missing from the dictionary once (window.__wazipos_missing_sw on web).
//
// The language and country belong to the device, not to whoever signs in: they're kept
// under one device-wide key (utils/storageScope GLOBAL_KEYS) and set from the sign-in page,
// the home page and Profile. Every component that calls useAuth() or useT() re-renders when
// the language changes, so plain t('…') calls in them update without a reload. The first time, the phone's / browser's language is used
// (Swahili if it's set to Swahili, else English). API requests say the language in an
// Accept-Language header (api/client*), so the server can answer in it later.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { countryOf, COUNTRIES, DEFAULT_COUNTRY, LANGUAGES, type Country, type Language, type LanguageCode } from './locales';
import SW from './sw';  // utils/i18n/sw/: one file per area, merged in sw/index.ts

export { COUNTRIES, LANGUAGES, countryOf };
export type { Country, Language, LanguageCode };

export const LOCALE_STORAGE_KEY = 'wazipos_locale';

const DICTIONARIES: Partial<Record<LanguageCode, Record<string, string>>> = { sw: SW };

interface LocaleState {
    lang: LanguageCode;
    country: string;
}

function deviceLanguage(): LanguageCode {
    try {
        const tag = Intl.DateTimeFormat().resolvedOptions().locale || '';
        if (tag.toLowerCase().startsWith('sw')) return 'sw';
    } catch {
        /* no Intl: English */
    }
    if (Platform.OS === 'web' && typeof navigator !== 'undefined') {
        const langs: string[] = (navigator as any).languages ?? [navigator.language];
        if (langs.some((l) => String(l || '').toLowerCase().startsWith('sw'))) return 'sw';
    }
    return 'en';
}

/** A stored or chosen pair made valid: an active country, and a language offered there. */
function settle(s: Partial<LocaleState>): LocaleState {
    const country = countryOf(s.country ?? DEFAULT_COUNTRY);
    const wanted = s.lang && LANGUAGES[s.lang] ? s.lang : deviceLanguage();
    const lang = country.languages.includes(wanted) ? wanted : country.languages[0];
    return { lang, country: country.code };
}

function readSync(): Partial<LocaleState> {
    // Web: AsyncStorage is window.localStorage under the same key, so read it before the
    // first paint (no flash of English for a Swahili user).
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
        try {
            return JSON.parse(window.localStorage.getItem(LOCALE_STORAGE_KEY) || '{}') || {};
        } catch {
            return {};
        }
    }
    return {};
}

let state: LocaleState = settle(readSync());
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

let loaded = Platform.OS === 'web';
/** Phones: the saved choice is read once at start-up (app/_layout). */
export async function loadLocale(): Promise<void> {
    if (loaded) return;
    loaded = true;
    try {
        const saved = JSON.parse((await AsyncStorage.getItem(LOCALE_STORAGE_KEY)) || '{}') || {};
        const next = settle(saved);
        if (next.lang !== state.lang || next.country !== state.country) {
            state = next;
            emit();
        }
    } catch {
        /* keep the device default */
    }
}

function save() {
    void AsyncStorage.setItem(LOCALE_STORAGE_KEY, JSON.stringify(state)).catch(() => undefined);
}

export function getLanguage(): LanguageCode {
    return state.lang;
}

export function getCountry(): Country {
    return countryOf(state.country);
}

export function setLanguage(lang: LanguageCode) {
    const next = settle({ ...state, lang });
    if (next.lang === state.lang) return;
    state = next;
    save();
    emit();
}

/** Changing country keeps the language if the new country offers it, else its first language. */
export function setCountry(code: string) {
    const next = settle({ ...state, country: code });
    if (next.country === state.country && next.lang === state.lang) return;
    state = next;
    save();
    emit();
}

/** The languages the chosen country offers that the app has been translated into (English always). */
export function availableLanguages(country: Country = getCountry()): Language[] {
    return country.languages.filter((c) => c === 'en' || DICTIONARIES[c]).map((c) => LANGUAGES[c]);
}

const missing = new Set<string>();
let translated: Set<string> | null = null;
function noteMissing(text: string) {
    if (!__DEV__ || missing.has(text) || !/[a-z]/.test(text)) return;
    // Text that is already in the chosen language (translated twice) isn't missing.
    translated ??= new Set(Object.values(DICTIONARIES[state.lang] ?? {}));
    if (translated.has(text)) return;
    missing.add(text);
    if (Platform.OS === 'web' && typeof window !== 'undefined') (window as any).__wazipos_missing_sw = Array.from(missing);
}

/**
 * The text in the chosen language. Works anywhere (no hook), but a component must call
 * useT() to re-render when the language changes.
 */
export type TVars = Record<string, string | number | boolean | null | undefined>;

export function t(text: string | null | undefined, vars?: TVars): string {
    if (text == null) return '';
    if (typeof text !== 'string') return String(text);
    let out = text;
    if (state.lang !== 'en') {
        const hit = DICTIONARIES[state.lang]?.[text];
        if (hit !== undefined) out = hit;
        else noteMissing(text);
    }
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));
    return out;
}

/** For shared components whose props may be text or an element: text is translated, anything else passes through. */
export function tr<T>(v: T): T {
    return (typeof v === 'string' ? t(v) : v) as T;
}

/** n with the singular or plural form: tn(3, '{n} shop', '{n} shops'). */
export function tn(n: number, one: string, many: string, vars?: TVars): string {
    return t(n === 1 ? one : many, { n, ...(vars ?? {}) });
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export function onLocaleChange(fn: () => void) {
    return subscribe(fn);
}

const snapshot = () => `${state.lang}|${state.country}`;

/** Re-renders the component when the language or country changes (useAuth() calls it too). */
export function useLocaleRefresh(): string {
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Re-renders the component when the language or country changes. */
export function useT() {
    useLocaleRefresh();
    return {
        t,
        tn,
        lang: state.lang,
        language: LANGUAGES[state.lang],
        country: countryOf(state.country),
        languages: availableLanguages(countryOf(state.country)),
        setLanguage,
        setCountry,
    };
}
