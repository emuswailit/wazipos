// components/common/SocialButtons.tsx
//
// Round Facebook / Instagram / TikTok buttons for WaziPOS's own social pages
// (addresses in utils/socialLinks.ts). On the website each one opens in a new tab,
// so the visitor keeps the WaziPOS page; in the app it opens the social app or browser.

import { activeSocialLinks, type SocialLink } from '@/utils/socialLinks';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Linking, Platform, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';

export function openSocial(url: string) {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
    }
    Linking.openURL(url).catch(() => undefined);
}

type Props = {
    /** Light icons for dark backgrounds (footer, gradient cards). */
    dark?: boolean;
    size?: number;
    links?: SocialLink[];
};

export default function SocialButtons({ dark = false, size = 40, links = activeSocialLinks() }: Props) {
    if (!links.length) return null;
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {links.map((s) => (
                <Pressable
                    key={s.key}
                    onPress={() => openSocial(s.url)}
                    accessibilityRole="link"
                    accessibilityLabel={tx('WaziPOS on {network}', { network: s.label })}
                    hitSlop={4}
                    style={({ pressed }) => ({
                        width: size,
                        height: size,
                        borderRadius: size / 2,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1,
                        borderColor: dark ? 'rgba(255,255,255,0.22)' : '#D4E6FD',
                        backgroundColor: dark ? 'rgba(255,255,255,0.08)' : '#F5F8FF',
                        opacity: pressed ? 0.8 : 1,
                    })}
                >
                    <Ionicons name={s.icon} size={Math.round(size * 0.48)} color={dark ? '#ffffff' : '#0B1733'} />
                </Pressable>
            ))}
        </View>
    );
}
