// utils/socialLinks.ts
//
// WaziPOS's own social media pages, in one place. The website's footer and contact
// section build their buttons from this list, so changing a link here changes it
// everywhere. Leave a url as '' to hide that button until the page exists.
//
// TODO(Omaria): confirm the Instagram and TikTok addresses below. They are placeholders
// guessed from the @wazipos handle; check each one opens the real WaziPOS page.

import { Ionicons } from '@expo/vector-icons';

export type SocialLink = {
    key: 'facebook' | 'instagram' | 'tiktok';
    label: string;
    handle: string;
    url: string;
    icon: keyof typeof Ionicons.glyphMap;
};

export const SOCIAL_LINKS: SocialLink[] = [
    { key: 'facebook', label: 'Facebook', handle: '@wazipos', url: 'https://www.facebook.com/wazipos', icon: 'logo-facebook' },
    { key: 'instagram', label: 'Instagram', handle: '@wazipos', url: 'https://www.instagram.com/wazipos', icon: 'logo-instagram' }, // placeholder
    { key: 'tiktok', label: 'TikTok', handle: '@wazipos', url: 'https://www.tiktok.com/@wazipos', icon: 'logo-tiktok' }, // placeholder
];

/** Only the links that have an address. */
export const activeSocialLinks = () => SOCIAL_LINKS.filter((s) => !!s.url);

export const socialLink = (key: SocialLink['key']) => SOCIAL_LINKS.find((s) => s.key === key);
