// components/business/CollectionWalletPrompt.tsx
//
// The business the person is working in has no JamboPay collection account (wallet) yet. Without
// one it takes NO payments through WaziPOS and NO remote orders (user rule, 2026-12-15): it is left
// out of the online market and can only record cash and credit sales. This banner says so loudly,
// to everyone working there, and can't be dismissed: the owner / administrator opens the account
// (app/businessWallet: national ID with IPRS → SMS code → open); others are told to ask them.
// Hidden once the account is open, and for business types that can't have one.

import { C } from '@/utils/looks';
import walletApi, { isOk, type BusinessWallet } from '@/api/walletApi';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';



export default function CollectionWalletPrompt() {
    const { theme } = useAuth() as any;
    const router = useRouter();
    const [status, setStatus] = useState<BusinessWallet | null>(null);

    useFocusEffect(
        useCallback(() => {
            let alive = true;
            void (async () => {
                const res: any = await walletApi.businessWallet().catch(() => null);
                if (alive) setStatus(isOk(res) ? res.data.collection_wallet : null);
            })();
            return () => {
                alive = false;
            };
        }, []),
    );

    if (status?.collect_all) {
        // WaziPOS collects every payment and pays it out: the business needs a payout account only.
        if (status.has_payout_account) return null;
        const who = status.entity?.title || t('your business');
        return (
            <View className="w-full rounded-2xl p-4" style={{ gap: 10, borderWidth: 2, borderColor: C.quiet, backgroundColor: `${C.quiet}14` }} accessibilityRole="alert">
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{t('Add a payout account for {name}', { name: who })}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>
                    {t('WaziPOS collects your M-Pesa, Airtel Money and online payments and pays them out to your payout account as soon as each payment goes through. Add one so your money is not kept waiting.')}
                </Text>
                <Pressable
                    onPress={() => router.push('/payoutAccounts?tab=payoutAccounts' as any)}
                    className="flex-row items-center justify-center rounded-xl h-12"
                    style={{ gap: 6, backgroundColor: C.quietFill }}
                    accessibilityRole="button"
                >
                    <Ionicons name="add-circle-outline" size={18} color="#fff" />
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Add payout account')}</Text>
                </Pressable>
            </View>
        );
    }
    if (!status || !status.rule || status.wallet) return null;
    const name = status.entity?.title || t('your business');
    const canOpen = status.can_manage || (status.my_roles || []).includes('ADMINISTRATOR');
    const waitingForCode = status.setup?.status === 'AWAITING_PHONE_CODE';

    const missing = [t('Orders from the WaziPOS online market'), t('M-Pesa, Airtel Money and wallet payments'), t('Customers finding you in search and on the map')];

    return (
        <View
            className="w-full rounded-2xl p-4"
            style={{ gap: 12, borderWidth: 2, borderColor: C.quiet, backgroundColor: `${C.quiet}14` }}
            accessibilityRole="alert"
        >
            <View className="flex-row items-start" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: C.quietFill }}>
                    <Ionicons name="storefront-outline" size={22} color="#fff" />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>
                        {t('{name} is missing out on the online market', { name })}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>
                        {t('Without a collection account you can only take cash and credit sales. Open one to get:')}
                    </Text>
                </View>
            </View>
            <View style={{ gap: 6, paddingLeft: 4 }}>
                {missing.map((m) => (
                    <View key={m} className="flex-row items-center" style={{ gap: 8 }}>
                        <Ionicons name="close-circle" size={16} color={C.quiet} />
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{m}</Text>
                    </View>
                ))}
            </View>
            {canOpen ? (
                <>
                    {waitingForCode ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                            {t('Enter the code we texted to {value} to open it.', { value: status.setup?.phone || t('your phone') })}
                        </Text>
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                            {t('It takes a few minutes: your national ID (checked with IPRS) and a mobile-money number. Payments then land straight in it.')}
                        </Text>
                    )}
                    <Pressable
                        onPress={() => router.push('/businessWallet' as any)}
                        className="flex-row items-center justify-center rounded-xl h-12"
                        style={{ gap: 6, backgroundColor: C.quietFill }}
                        accessibilityRole="button"
                    >
                        <Ionicons name={waitingForCode ? 'keypad-outline' : 'add-circle-outline'} size={18} color="#fff" />
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14.5 }}>
                            {waitingForCode ? t('Enter code') : t('Open collection account')}
                        </Text>
                    </Pressable>
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                    {t('Ask the business owner to open its collection account.')}
                </Text>
            )}
        </View>
    );
}
