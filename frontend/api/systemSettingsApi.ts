// api/systemSettingsApi.ts — system-wide constants, system super admin only.
// Backend: authentication/system_settings.py (POST /authentication/system-settings).
// Every change is confirmed with a code SMSed to the super admin, and kept in the history.

import client from './client';

export type SettingType = 'int' | 'money' | 'pct' | 'tiers' | 'bands' | 'date';
export interface Tier { name: string; min_active: number; bonus_pct: number }
export interface Band { max_skus: number | null; tokens: number }

export interface SystemSetting {
    key: string;
    type: SettingType;
    value: any;
    default: any;
    min: number | null;
    max: number | null;
    category: string;
    label: string;
    help: string;
    is_default: boolean;
    updated: string | null;
    updated_by: string | null;
    /** type 'date' only (a token charge that starts on a day; null = off). */
    is_on?: boolean;
    /** Earliest day that can be picked: businesses get notice first. */
    first_day?: string;
    /** What the last 30 days would have brought in. Null where it can't be worked out. */
    would_have?: { tokens: string; businesses: number } | null;
}
export interface SettingChange { key: string; old: any; new: any; reason: string; by: string | null; at: string }

const PATH = '/authentication/system-settings';
const call = (action: string, data: Record<string, any> = {}) => client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) =>
    (Array.isArray(res?.data?.errors) && res.data.errors.length ? res.data.errors.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;

export default {
    get: () => call('GetSystemSettings'),
    requestOtp: () => call('RequestSystemSettingsOtp'),
    change: (key: string, value: any, otp: string, reason?: string, reset?: boolean) =>
        call('ChangeSystemSetting', { key, value, otp, ...(reason ? { reason } : {}), ...(reset ? { reset: true } : {}) }),
};
