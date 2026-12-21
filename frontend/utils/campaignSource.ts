// utils/campaignSource.ts — which marketing link brought this person (first touch).
//
// Social posts link to e.g. https://wazipos.co.ke/?utm_source=tiktok&utm_campaign=vendors-dec
// (or ?ref=<code>; an agent's referral link adds ?agent=<agent id>, see components/network/MyNetwork). The web app saves those on the first visit; when the sign-up
// wizard finishes, they go to the server with CompleteMySignup and appear in the admin
// "new sign-up" email as "CAME FROM: …". Native installs have no URL, so nothing is sent.

import AsyncStorage from '@/utils/scopedAsyncStorage';
import { Platform } from 'react-native';

const KEY = 'wazipos_campaign_source';
const KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref', 'agent'] as const;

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
        // Facebook adds ?fbclid=… to every outbound link: a visit from Facebook even when the
        // ad's link carries no utm_source.
        if (!found.utm_source && params.get('fbclid')) found.utm_source = 'facebook';
        if (!Object.keys(found).length) return;
        const saved = await AsyncStorage.getItem(KEY);
        if (saved) {
            // First touch wins, except that an agent's referral link (?agent=<id>) is always kept.
            const prev = JSON.parse(saved) as CampaignSource;
            if (found.agent && !prev.agent) await AsyncStorage.setItem(KEY, JSON.stringify({ ...prev, agent: found.agent }));
            return;
        }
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
