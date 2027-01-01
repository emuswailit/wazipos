// components/wallet/MyJambopayAccountsCard.tsx
//
// Shortcuts by `scope` (on the profile until 2026-12-31): My Wallet → vehicle tills they hold;
// Business wallet → the other businesses they run; WaziPOS's own accounts for the platform owner.
// Without a scope: every one of them. Shortcuts to the person's accounts AS WAZIPOS KNOWS THEM (walletApi.
// jambopayAccounts → backend payments/utils/my_jambopay_accounts.py): their own WaziPOS wallet,
// vehicle tills they hold, and the collection account of every business they own or administer
// (WaziPOS's own accounts too, for the platform owner). JamboPay is never asked to list accounts on
// a phone number (that would include wallets opened through other JamboPay partners), and no
// balances are read here: each account's page reads its own.
//
// Shortcuts: own wallet → My Wallet; the current business's account → Business wallet;
// any other open account → its account page (/jambopayAccount/<number>).

import { C } from '@/utils/looks';
import walletApi, { errorOf, isOk, type MyJambopayAccounts, type MyWaziposAccount } from '@/api/walletApi';
import { useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const ICONS: Record<string, any> = {
    PERSONAL: 'wallet-outline',
    BUSINESS: 'storefront-outline',
    VEHICLE: 'bus-outline',
    ESCROW: 'shield-checkmark-outline',
};

type Scope = 'personal' | 'business' | 'platform';
const inScope = (a: MyWaziposAccount, scope?: Scope) =>
    !scope || scope === (a.kind === 'PERSONAL' || a.kind === 'VEHICLE' ? 'personal' : a.kind === 'BUSINESS' ? 'business' : 'platform');

/** With a scope, nothing at all shows when there is no such account; `render` puts the list in the screen's section. */
export default function MyJambopayAccountsCard({ scope, render }: { scope?: Scope; render?: (body: React.ReactNode) => React.ReactElement } = {}) {
    const tk = useListTokens();
    const { theme } = tk;
    const { user } = useAuth() as any;
    const router = useRouter();
    const [data, setData] = useState<MyJambopayAccounts | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await walletApi.jambopayAccounts();
            if (isOk(res)) {
                setData(res.data.jambopay_accounts);
                setError(null);
            } else setError(errorOf(res, t('Could not load your accounts.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const currentEntity = String(user?.entity_id || user?.entity || '');
    const isCurrentBusiness = (a: MyWaziposAccount) => a.kind === 'BUSINESS' && !!a.entity && a.entity.id === currentEntity;
    const target = (a: MyWaziposAccount): string | null => {
        if (a.kind === 'PERSONAL') return '/myWallet';
        if (isCurrentBusiness(a)) return a.usable ? '/businessWallet/overview' : '/businessWallet';
        if (a.account_number && a.usable) return `/jambopayAccount/${a.account_number}`;
        return null;
    };
    const roleText: Record<string, string> = { HOLDER: t('Yours'), OWNER: t('You own it'), ADMINISTRATOR: t('You administer it') };

    // My Wallet and Business wallet already show the account they are about.
    const shown = (data?.accounts ?? []).filter((a) => inScope(a, scope) && !(scope && (a.kind === 'PERSONAL' || isCurrentBusiness(a))));
    if (scope && !shown.length) return null;

    const body = (
        <View style={{ gap: 10 }}>
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            {!data && loading ? <ActivityIndicator color={theme.primary} /> : null}
            {data && !data.has_wallet && !scope ? (
                <Pressable
                    onPress={() => router.push('/myWallet' as any)}
                    accessibilityRole="button"
                    className="flex-row items-center rounded-xl p-3"
                    style={{ gap: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.primary }}
                >
                    <Ionicons name="add-circle-outline" size={20} color={theme.primary} />
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Open your WaziPOS wallet')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {t('Free. Money paid to you lands in it, and you pay out from it.')}
                        </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                </Pressable>
            ) : null}
            {shown
                .filter((a) => a.kind !== 'PERSONAL' || data?.has_wallet)
                .map((a) => {
                    const to = target(a);
                    return (
                        <Pressable
                            key={a.id}
                            onPress={() => to && router.push(to as any)}
                            disabled={!to}
                            accessibilityRole="button"
                            accessibilityLabel={t('Open {name}', { name: a.title })}
                            className="flex-row items-center rounded-xl p-3"
                            style={{ gap: 10, borderWidth: 1, borderColor: tk.cardBorder, backgroundColor: theme.panel }}
                        >
                            <View className="w-9 h-9 rounded-lg items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                                <Ionicons name={ICONS[a.kind] || 'card-outline'} size={18} color={theme.primary} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                                    {a.kind === 'PERSONAL' ? t('Your WaziPOS wallet') : a.title}
                                </Text>
                                <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {[a.kind === 'PERSONAL' ? null : t(a.kind_label), a.account_number, a.kind === 'PERSONAL' ? null : roleText[a.role]]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </Text>
                            </View>
                            <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: a.usable ? C.a(C.strong, 0.09) : C.a(C.quiet, 0.09) }}>
                                <Text style={{ color: a.usable ? C.strong : C.quiet, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{t(a.status_label)}</Text>
                            </View>
                            {to ? <Ionicons name="chevron-forward" size={18} color={theme.textDark} /> : null}
                        </Pressable>
                    );
                })}
            {data && data.count === 0 && data.has_wallet ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('No accounts yet.')}</Text>
            ) : null}
        </View>
    );
    return render ? render(body) : body;
}
