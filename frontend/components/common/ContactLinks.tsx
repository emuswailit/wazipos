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

type Brand = { icon: IconName; iconColor: string; badge: [string, string]; ring: string };
type BrandKey = 'phone' | 'whatsapp' | 'email' | 'facebook' | 'instagram' | 'tiktok';

const BRANDS: Record<BrandKey, Brand> = {
    phone: { icon: 'call', iconColor: '#ffffff', badge: ['#22c55e', '#16a34a'], ring: 'rgba(34,197,94,0.75)' },
    whatsapp: { icon: 'logo-whatsapp', iconColor: '#ffffff', badge: ['#25D366', '#128C7E'], ring: 'rgba(37,211,102,0.8)' },
    email: { icon: 'mail', iconColor: '#ffffff', badge: ['#EA4335', '#C5221F'], ring: 'rgba(234,67,53,0.75)' },
    facebook: { icon: 'logo-facebook', iconColor: '#ffffff', badge: ['#1877F2', '#1877F2'], ring: 'rgba(24,119,242,0.75)' },
    instagram: { icon: 'logo-instagram', iconColor: '#ffffff', badge: ['#F58529', '#DD2A7B'], ring: 'rgba(221,42,123,0.8)' },
    tiktok: { icon: 'logo-tiktok', iconColor: '#ffffff', badge: ['#010101', '#010101'], ring: 'rgba(37,244,238,0.75)' },
};
// On a blue background Facebook's blue disappears: its logo goes on a white disc instead.
const ON_COLOR: Partial<Record<BrandKey, Partial<Brand>>> = {
    facebook: { iconColor: '#1877F2', badge: ['#ffffff', '#ffffff'], ring: 'rgba(255,255,255,0.7)' },
};

const gradient = (a: string, b: string): any =>
    Platform.OS === 'web' ? { backgroundImage: `linear-gradient(135deg, ${a}, ${b})` } : { backgroundColor: a };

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
                    const brand = BRANDS[c.key];
                    const label = c.label();
                    return (
                        <Pressable
                            key={c.key}
                            onPress={() => open(c.url)}
                            accessibilityRole="link"
                            accessibilityLabel={label}
                            {...(Platform.OS === 'web' ? ({ title: label } as any) : {})}
                            style={({ pressed }: { pressed: boolean }) => [
                                { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1, borderWidth: c.key === 'tiktok' ? 1 : 0, borderColor: '#FE2C55' },
                                gradient(brand.badge[0], brand.badge[1]),
                            ]}
                        >
                            <Ionicons name={brand.icon} size={16} color={brand.iconColor} />
                        </Pressable>
                    );
                })}
            </View>
        );
    }
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: onColor ? 12 : 10, justifyContent: center ? 'center' : 'flex-start' }}>
            {CONTACT_LINKS.map((c) => {
                const brand = { ...BRANDS[c.key], ...(onColor ? ON_COLOR[c.key] : null) } as Brand;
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
                            borderColor: brand.ring,
                            backgroundColor: onColor
                                ? pressed ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.07)'
                                : pressed ? `${brand.badge[1]}22` : 'transparent',
                        })}
                    >
                        <View
                            style={[
                                { width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', borderWidth: c.key === 'tiktok' ? 1 : 0, borderColor: '#FE2C55' },
                                gradient(brand.badge[0], brand.badge[1]),
                            ]}
                        >
                            <Ionicons name={brand.icon} size={onColor ? 19 : 17} color={brand.iconColor} />
                        </View>
                        <Text style={{ color: onColor ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: onColor ? 14.5 : 13.5 }}>{label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
