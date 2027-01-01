// components/wallet/WalletHero.tsx
//
// The balance at the top of My Wallet and Business wallet: one flat block of the
// look's colour, one big figure, one main action and, next to it, a quiet second one.

import { C } from '@/utils/looks';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t as tt } from '@/utils/i18n';

type Action = { label: string; icon: keyof typeof Ionicons.glyphMap; onPress?: () => void };

/** "KES 48,250.5" -> the currency small, the figure big. */
export default function WalletHero({ balance, account, onRefresh, refreshing, main, second, children }: {
    balance: string | number | null | undefined;
    account: string;
    onRefresh: () => void;
    refreshing?: boolean;
    main?: Action;
    second?: Action;
    children?: React.ReactNode;
}) {
    const { theme } = useListTokens();
    const known = balance !== null && balance !== undefined && balance !== '';
    const figure = known ? Number(balance).toLocaleString('en-KE', { maximumFractionDigits: 2 }) : tt('Unavailable');
    const button = (a: Action, primary: boolean) => (
        <Pressable
            onPress={a.onPress}
            accessibilityRole="button"
            style={{
                flexGrow: 1, flexBasis: 130, height: 54, borderRadius: 18, paddingHorizontal: 10,
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
                backgroundColor: primary ? theme.cta : 'transparent', borderWidth: primary ? 0 : 2, borderColor: '#fff',
            }}
        >
            <Ionicons name={a.icon} size={19} color={primary ? theme.ctaText : '#fff'} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: primary ? theme.ctaText : '#fff', fontFamily: theme.font.bold, fontSize: 16 }}>{a.label}</Text>
        </Pressable>
    );
    return (
        <View style={{ borderRadius: 24, overflow: 'hidden' }}>
            <View style={{ backgroundColor: theme.hero, padding: 22, gap: 6 }}>
                <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                    <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.medium, fontSize: 16 }}>{tt('Available balance')}</Text>
                    <Pressable onPress={onRefresh} hitSlop={12} disabled={refreshing} accessibilityRole="button" accessibilityLabel={tt('Refresh')}>
                        {refreshing ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="refresh" size={22} color="#fff" />}
                    </Pressable>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                    {known ? <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 22 }}>{tt('KES')}</Text> : null}
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.black, fontSize: known ? 52 : 34, lineHeight: known ? 60 : 44, letterSpacing: -1.5 }}>
                        {figure}
                    </Text>
                </View>
                <Text style={{ color: C.pale, fontFamily: theme.font.regular, fontSize: 14.5 }}>{account}</Text>
                {main || second ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12, maxWidth: 520 }}>
                        {main ? button(main, true) : null}
                        {second ? button(second, false) : null}
                    </View>
                ) : null}
                {children}
            </View>
        </View>
    );
}
