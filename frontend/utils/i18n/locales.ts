// utils/i18n/locales.ts
//
// Languages the app is translated into, and the countries WaziPOS serves (user request
// 2026-12-13: Swahili now, country selection as WaziPOS spreads across Africa).
//
// A country lists the languages offered there; only languages with a dictionary
// (utils/i18n/index.tsx DICTIONARIES) can be chosen. Countries marked `active: false`
// are shown as "coming soon" and can't be picked yet. Kenya: English and Swahili.

export type LanguageCode = 'en' | 'sw';

export interface Language {
    code: LanguageCode;
    /** The language's name in English. */
    name: string;
    /** The language's name in itself, as shown in the picker. */
    native: string;
}

export const LANGUAGES: Record<LanguageCode, Language> = {
    en: { code: 'en', name: 'English', native: 'English' },
    sw: { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
};

export interface Country {
    /** ISO 3166-1 alpha-2. */
    code: string;
    name: string;
    flag: string;
    dialCode: string;
    currency: string;
    /** In the order offered; the first is the default for the country. */
    languages: LanguageCode[];
    active: boolean;
}

export const COUNTRIES: Country[] = [
    { code: 'KE', name: 'Kenya', flag: '🇰🇪', dialCode: '+254', currency: 'KES', languages: ['en', 'sw'], active: true },
    // Coming soon: listed so the picker shows where WaziPOS is heading; not selectable yet.
    { code: 'UG', name: 'Uganda', flag: '🇺🇬', dialCode: '+256', currency: 'UGX', languages: ['en', 'sw'], active: false },
    { code: 'TZ', name: 'Tanzania', flag: '🇹🇿', dialCode: '+255', currency: 'TZS', languages: ['sw', 'en'], active: false },
    { code: 'RW', name: 'Rwanda', flag: '🇷🇼', dialCode: '+250', currency: 'RWF', languages: ['en', 'sw'], active: false },
    { code: 'BI', name: 'Burundi', flag: '🇧🇮', dialCode: '+257', currency: 'BIF', languages: ['sw', 'en'], active: false },
    { code: 'SS', name: 'South Sudan', flag: '🇸🇸', dialCode: '+211', currency: 'SSP', languages: ['en'], active: false },
    { code: 'ET', name: 'Ethiopia', flag: '🇪🇹', dialCode: '+251', currency: 'ETB', languages: ['en'], active: false },
    { code: 'NG', name: 'Nigeria', flag: '🇳🇬', dialCode: '+234', currency: 'NGN', languages: ['en'], active: false },
    { code: 'GH', name: 'Ghana', flag: '🇬🇭', dialCode: '+233', currency: 'GHS', languages: ['en'], active: false },
    { code: 'ZM', name: 'Zambia', flag: '🇿🇲', dialCode: '+260', currency: 'ZMW', languages: ['en'], active: false },
    { code: 'MW', name: 'Malawi', flag: '🇲🇼', dialCode: '+265', currency: 'MWK', languages: ['en'], active: false },
    { code: 'ZA', name: 'South Africa', flag: '🇿🇦', dialCode: '+27', currency: 'ZAR', languages: ['en'], active: false },
];

export const DEFAULT_COUNTRY = 'KE';

export function countryOf(code: string | null | undefined): Country {
    return COUNTRIES.find((c) => c.code === code && c.active) ?? COUNTRIES.find((c) => c.code === DEFAULT_COUNTRY)!;
}
