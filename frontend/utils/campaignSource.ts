// utils/campaignSource.ts — which marketing link brought this person (first touch).
//
// Social posts link to e.g. https://wazipos.co.ke/?utm_source=tiktok&utm_campaign=vendors-dec
// (or ?ref=<agent code>). The web app saves those on the first visit; when the sign-up
// wizard finishes, they go to the server with CompleteMySignup and appear in the admin
// "new sign-up" email as "CAME FROM: …". Native installs have no URL, so nothing is sent.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const KEY = 'wazipos_campaign_source';
const KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref'] as const;

export type CampaignSource = Partial<Record<(typeof KEYS)[number] | 'landing', string>>;

/** Web: remember the campaign parameters of the first visit that had any. */
export async function captureCampaignSource(): Promise<void> {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
        const params = new URLSearchParams(window.location.search);
        const found: CampaignSource = {};
        for (const k of KEYS) {
            const v = params.get(k);
            if (v) found[k] = v.slice(0, 80);
        }
        if (!Object.keys(found).length) return;
        if (await AsyncStorage.getItem(KEY)) return; // first touch wins
        found.landing = window.location.pathname.slice(0, 80);
        await AsyncStorage.setItem(KEY, JSON.stringify(found));
    } catch {
        // storage unavailable: tracking is best-effort
    }
}

export async function getCampaignSource(): Promise<CampaignSource | null> {
    try {
        const raw = await AsyncStorage.getItem(KEY);
        return raw ? (JSON.parse(raw) as CampaignSource) : null;
    } catch {
        return null;
    }
}
