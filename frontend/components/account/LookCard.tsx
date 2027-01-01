// components/account/LookCard.tsx
//
// Profile > Look and feel: pick the app's colour and light or dark. The whole app changes at once,
// so the screen behind the card is the preview. Kept on this device (utils/looks).

import { SegmentedControl, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';
import { LOOKS } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';

export default function LookCard() {
    const { theme, cardBorder } = useListTokens();
    const { look, setLook, isDarkMode, toggleTheme } = useAuth();
    return (
        <View style={{ backgroundColor: theme.panel, borderWidth: 1, borderColor: cardBorder, borderRadius: 20, padding: 16, gap: 16, marginBottom: 20 }}>
            <View style={{ gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{t('Look and feel')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14.5 }}>{t('Pick a colour for the app on this device.')}</Text>
            </View>
            <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {LOOKS.map((l) => {
                    const on = l.key === look;
                    return (
                        <Pressable
                            key={l.key}
                            onPress={() => setLook(l.key)}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: on }}
                            accessibilityLabel={t(l.name)}
                            style={{ width: '48%', maxWidth: 200, borderRadius: 16, borderWidth: 2, borderColor: on ? theme.primary : cardBorder, padding: 8, gap: 8 }}
                        >
                            {/* A tiny screen in that look: header, a line of text, the main button. */}
                            <View style={{ borderRadius: 10, overflow: 'hidden', backgroundColor: isDarkMode ? l.ink : l.mist }}>
                                <View style={{ height: 30, backgroundColor: isDarkMode ? l.primaryDark : l.primary }} />
                                <View style={{ padding: 8, gap: 6 }}>
                                    <View style={{ height: 6, width: '70%', borderRadius: 3, backgroundColor: isDarkMode ? '#FFFFFF' : l.ink }} />
                                    <View style={{ height: 14, width: '55%', borderRadius: 5, backgroundColor: l.cta }} />
                                </View>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 20 }}>
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: on ? theme.font.bold : theme.font.medium, fontSize: 14.5 }}>{t(l.name)}</Text>
                                {on ? <Ionicons name="checkmark-circle" size={19} color={theme.primary} /> : null}
                            </View>
                        </Pressable>
                    );
                })}
            </View>
            <SegmentedControl<'LIGHT' | 'DARK'>
                variant="mobile"
                value={isDarkMode ? 'DARK' : 'LIGHT'}
                onChange={(v) => {
                    if ((v === 'DARK') !== isDarkMode) toggleTheme();
                }}
                options={[
                    { key: 'LIGHT', label: 'Light' },
                    { key: 'DARK', label: 'Dark' },
                ]}
            />
        </View>
    );
}
