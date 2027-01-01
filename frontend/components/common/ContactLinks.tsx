// components/common/ContactLinks.tsx
//
// How to reach WaziPOS: phone, WhatsApp, email and social media, as see-through buttons in each
// company's own colours. Used by the welcome page (on its blue "Talk to us" panel: variant
// "onColor") and the profile page (on an ordinary card: variant "plain").
// The same links are in every email's footer: backend core/email_layout.SOCIAL. Keep them in step.

import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import { CONTACT } from '@/utils/contact';

type IconName = keyof typeof Ionicons.glyphMap;

export { CONTACT };

type BrandKey = 'phone' | 'whatsapp' | 'email' | 'facebook' | 'instagram' | 'tiktok';

const ICONS: Record<BrandKey, IconName> = {
    phone: 'call', whatsapp: 'logo-whatsapp', email: 'mail', facebook: 'logo-facebook', instagram: 'logo-instagram', tiktok: 'logo-tiktok',
};

/** One quiet colour for every channel; the logo's shape says which it is. */
const flat = (bg: string) => ({ backgroundColor: bg });

const open = (url: string) => Linking.openURL(url).catch(() => undefined);

export const CONTACT_LINKS: { key: BrandKey; label: () => string; url: string }[] = [
    { key: 'phone', label: () => CONTACT.phone, url: `tel:${CONTACT.tel}` },
    { key: 'whatsapp', label: () => t('WhatsApp'), url: CONTACT.whatsappUrl },
    { key: 'email', label: () => CONTACT.email, url: `mailto:${CONTACT.email}` },
    { key: 'facebook', label: () => t('Facebook'), url: CONTACT.facebookUrl },
    { key: 'instagram', label: () => t('Instagram'), url: CONTACT.instagramUrl },
    { key: 'tiktok', label: () => t('TikTok'), url: CONTACT.tiktokUrl },
];

export default function ContactLinks({ variant = 'plain', center = false }: { variant?: 'plain' | 'onColor' | 'icons'; center?: boolean }) {
    const { theme } = useAuth() as any;
    const onColor = variant === 'onColor';
    if (variant === 'icons') {
        // Narrow places (the app menu): just the round logos; the name is read out and shown on hover.
        return (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: center ? 'center' : 'flex-start' }}>
                {CONTACT_LINKS.map((c) => {
                    const label = c.label();
                    return (
                        <Pressable
                            key={c.key}
                            onPress={() => open(c.url)}
                            accessibilityRole="link"
                            accessibilityLabel={label}
                            {...(Platform.OS === 'web' ? ({ title: label } as any) : {})}
                            style={({ pressed }: { pressed: boolean }) => [
                                { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 },
                                flat(theme.surfaceAlt),
                            ]}
                        >
                            <Ionicons name={ICONS[c.key]} size={18} color={theme.text} />
                        </Pressable>
                    );
                })}
            </View>
        );
    }
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: onColor ? 12 : 10, justifyContent: center ? 'center' : 'flex-start' }}>
            {CONTACT_LINKS.map((c) => {
                const label = c.label();
                const size = onColor ? 36 : 32;
                return (
                    <Pressable
                        key={c.key}
                        onPress={() => open(c.url)}
                        accessibilityRole="link"
                        accessibilityLabel={label}
                        style={({ pressed }: { pressed: boolean }) => ({
                            height: onColor ? 48 : 44,
                            paddingLeft: 5,
                            paddingRight: 16,
                            borderRadius: 999,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 9,
                            borderWidth: 1.5,
                            borderColor: onColor ? 'rgba(255,255,255,0.5)' : theme.border,
                            backgroundColor: onColor
                                ? pressed ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.07)'
                                : pressed ? theme.surfaceAlt : 'transparent',
                        })}
                    >
                        <View
                            style={[
                                { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' },
                                flat(onColor ? '#fff' : theme.surfaceAlt),
                            ]}
                        >
                            <Ionicons name={ICONS[c.key]} size={onColor ? 19 : 17} color={onColor ? theme.navy : theme.text} />
                        </View>
                        <Text style={{ color: onColor ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: onColor ? 16 : 15 }}>{label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
