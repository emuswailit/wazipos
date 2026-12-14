// components/legal/LegalPage.tsx
//
// Public legal pages (privacy, terms, data deletion): open to everyone, signed in or
// not, at wazipos.co.ke/privacy, /terms and /data-deletion (Facebook / Google / app
// stores link to them). Mobile first: one readable column, capped on wide screens.

import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { t, tr } from '@/utils/i18n';

export const LEGAL_CONTACT_EMAIL = 'info@wazipos.co.ke';
export const LEGAL_UPDATED = '10 December 2026';

export type LegalBlock =
    | { h: string }
    | { p: string }
    | { list: string[] };

const LINKS: { label: string; path: string }[] = [
    { label: 'Privacy', path: '/privacy' },
    { label: 'Terms', path: '/terms' },
    { label: 'Data deletion', path: '/data-deletion' },
];

/** Block text is English-as-key; {email} is filled with the contact address. */
const lt = (text: string) => t(text, { email: LEGAL_CONTACT_EMAIL });

export default function LegalPage({ title, intro, blocks, current }: { title: string; intro: string; blocks: LegalBlock[]; current: string }) {
    const { theme, user } = useAuth() as any;

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 20, paddingBottom: 48, width: '100%', maxWidth: 820, alignSelf: 'center', gap: 14 }}>
            <View className="flex-row items-center justify-between gap-3 flex-wrap" style={{ gap: 10 }}>
                <View className="flex-row items-center" style={{ gap: 12 }}>
                    {router.canGoBack() ? (
                        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('Back')} hitSlop={10}>
                            <Ionicons name="arrow-back" size={22} color={theme.text} />
                        </Pressable>
                    ) : null}
                    <Pressable onPress={() => router.replace((user ? '/(tabs)' : '/welcome') as any)} accessibilityRole="link">
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 22 }}>{t('wazipos')}</Text>
                    </Pressable>
                </View>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    {LINKS.map((l) => {
                        const active = l.path === current;
                        return (
                            <Pressable
                                key={l.path}
                                onPress={() => router.replace(l.path as any)}
                                accessibilityRole="link"
                                style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: active ? `${theme.primary}18` : 'transparent', borderWidth: 1, borderColor: active ? theme.primary : theme.border }}
                            >
                                <Text style={{ color: active ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>{tr(l.label)}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            </View>

            <View style={{ gap: 6, marginTop: 8 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 28 }} accessibilityRole="header">
                    {title}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('Last updated {LEGAL_UPDATED}', { LEGAL_UPDATED })}</Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 15, lineHeight: 23, marginTop: 6 }}>{intro}</Text>
            </View>

            {blocks.map((b, i) =>
                'h' in b ? (
                    <Text key={i} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18, marginTop: 10 }} accessibilityRole="header">
                        {lt(b.h)}
                    </Text>
                ) : 'p' in b ? (
                    <Text key={i} style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14.5, lineHeight: 22 }}>
                        {lt(b.p)}
                    </Text>
                ) : (
                    <View key={i} style={{ gap: 6 }}>
                        {b.list.map((item, j) => (
                            <View key={j} className="flex-row" style={{ gap: 10 }}>
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14.5, lineHeight: 22 }}>•</Text>
                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 14.5, lineHeight: 22 }}>{lt(item)}</Text>
                            </View>
                        ))}
                    </View>
                ),
            )}

            <View style={{ marginTop: 18, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.panel, gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Questions?')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>
                    {t('Email')}
                    <Text onPress={() => void Linking.openURL(`mailto:${LEGAL_CONTACT_EMAIL}`)} style={{ color: theme.primary, fontFamily: theme.font.bold }}>
                        {LEGAL_CONTACT_EMAIL}
                    </Text>
                    .
                </Text>
            </View>
        </ScrollView>
    );
}
