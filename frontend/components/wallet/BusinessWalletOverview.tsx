// components/wallet/BusinessWalletOverview.tsx
//
// Business wallet reports (/businessWallet/overview): the current business's own collection
// wallet, separate from the person's My Wallet. Balance, what is waiting (payouts going through
// approvals, settlements due, escrow), repayments of existing WaziPOS Credit loans, this month vs last,
// six months of in / out, where money came from and went, and the full activity list.
// Same sections as My Wallet (components/wallet/WalletOverview.tsx), fed by
// walletApi.businessSummary / businessActivity (backend payments/utils/business_wallet_summary.py).
// Payouts themselves are requested and approved on the Payouts tab of the Business wallet screen
// (components/wallet/BusinessWallet.tsx), which shows this as its first tab (`embedded`).

import walletApi from '@/api/walletApi';
import { useIsWide, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t as tt } from '@/utils/i18n';

import { Activity, InOutChart, MonthCompare, SourceBreakdown, Upcoming, WaitingStrip, kes, useWalletSummary } from './WalletOverview';
import PayoutReminderCard from './PayoutReminderCard';

/** embedded: inside the Business wallet screen, which has the title and scrolls. onPayouts: opens its Payouts tab. */
export default function BusinessWalletOverview({ embedded, onPayouts }: { embedded?: boolean; onPayouts?: () => void } = {}) {
    const t = useListTokens();
    const { theme } = t;
    const wide = useIsWide();
    const overview = useWalletSummary(walletApi.businessSummary);
    const [reloadKey, setReloadKey] = useState(0);

    const reload = useCallback(() => {
        setReloadKey((k) => k + 1);
        void overview.load();
    }, [overview.load]);

    useFocusEffect(
        useCallback(() => {
            reload();
        }, [reload]),
    );

    const s = overview.summary;

    const body = (
        <>
            {embedded ? null : <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tt('Business wallet')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {s?.entity?.title
                        ? tt('{business}: customer payments, settlements and payouts', { business: s.entity.title })
                        : tt('Customer payments, settlements and payouts')}
                </Text>
            </View>}

            {overview.error ? (
                <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: '#f43f5e18' }}>
                    <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>{overview.error}</Text>
                </View>
            ) : null}
            {!s && overview.loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}

            {s ? (
                <>
                    <View className="rounded-2xl p-5" style={{ backgroundColor: '#0f766e', gap: 10 }}>
                        <View className="flex-row items-center justify-between gap-3">
                            <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12.5 }}>{tt('Available balance')}</Text>
                            <Pressable onPress={reload} hitSlop={8} disabled={overview.loading} accessibilityRole="button" accessibilityLabel={tt('Refresh')}>
                                {overview.loading ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="refresh" size={18} color="#fff" />}
                            </Pressable>
                        </View>
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 30 }}>{s.balance === null ? tt('Unavailable') : kes(s.balance)}</Text>
                        <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 10 }}>
                            <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>
                                {tt('Wallet {account_number}', { account_number: s.wallet.account_number })}
                            </Text>
                            <Pressable
                                onPress={onPayouts}
                                accessibilityRole="button"
                                className="flex-row items-center rounded-lg px-3 py-2"
                                style={{ gap: 6, backgroundColor: 'rgba(255,255,255,0.18)' }}
                            >
                                <Ionicons name="arrow-up-circle-outline" size={15} color="#fff" />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12 }}>{tt('Payouts')}</Text>
                            </Pressable>
                        </View>
                    </View>
                    <WaitingStrip summary={s} business />
                    <PayoutReminderCard scope="BUSINESS" />
                    <Upcoming summary={s} business />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16 }}>
                        <View style={wide ? { flex: 1, minWidth: 0 } : undefined}>
                            <MonthCompare summary={s} />
                        </View>
                        <View style={wide ? { flex: 1, minWidth: 0 } : undefined}>
                            <InOutChart summary={s} />
                        </View>
                    </View>
                    <SourceBreakdown summary={s} />
                    <Activity summary={s} reloadKey={reloadKey} onChanged={reload} fetcher={walletApi.businessActivity} />
                </>
            ) : null}
        </>
    );
    if (embedded) return <View style={{ gap: 16 }}>{body}</View>;
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 16, maxWidth: 1040, width: '100%', alignSelf: 'center', paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={overview.loading && !!s} onRefresh={reload} />}
        >
            {body}
        </ScrollView>
    );
}
