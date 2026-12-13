// components/business/CollectionWalletPrompt.tsx
//
// The business the person is working in has no JamboPay collection wallet yet: prompt its owner /
// administrator to open one (customers' mobile-money payments then land straight in it). Hidden when
// the business has a wallet (or one is being opened and waits for its SMS code — the prompt then
// says so), when its type can't have one, and for anyone who can't open it. "Not now" hides it for
// 7 days per business. "Open wallet" → app/businessWallet (national ID with IPRS → SMS code → open).

import walletApi, { isOk, type BusinessWallet } from '@/api/walletApi';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@/utils/scopedAsyncStorage';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const SNOOZE_DAYS = 7;
const snoozeKey = (entityId: string) => `wazipos_wallet_prompt_snooze_${entityId}`;

export default function CollectionWalletPrompt() {
    const { theme } = useAuth() as any;
    const router = useRouter();
    const [status, setStatus] = useState<BusinessWallet | null>(null);
    const [hidden, setHidden] = useState(true);

    useFocusEffect(
        useCallback(() => {
            let alive = true;
            void (async () => {
                const res: any = await walletApi.businessWallet().catch(() => null);
                const s: BusinessWallet | null = isOk(res) ? res.data.collection_wallet : null;
                if (!alive) return;
                setStatus(s);
                const eligible = !!s && !!s.rule && !s.wallet && (s.can_manage || (s.my_roles || []).includes('ADMINISTRATOR'));
                if (!eligible || !s?.entity?.id) {
                    setHidden(true);
                    return;
                }
                const until = Number((await AsyncStorage.getItem(snoozeKey(s.entity.id)).catch(() => null)) || 0);
                if (alive) setHidden(Date.now() < until);
            })();
            return () => {
                alive = false;
            };
        }, []),
    );

    if (hidden || !status) return null;
    const name = status.entity?.title || 'your business';
    const waitingForCode = status.setup?.status === 'AWAITING_PHONE_CODE';

    const snooze = async () => {
        setHidden(true);
        if (status.entity?.id) await AsyncStorage.setItem(snoozeKey(status.entity.id), String(Date.now() + SNOOZE_DAYS * 86400000)).catch(() => null);
    };

    return (
        <View className="w-full rounded-2xl p-4" style={{ gap: 10, borderWidth: 1.5, borderColor: theme.primary, backgroundColor: `${theme.primary}0d` }}>
            <View className="flex-row items-start" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: theme.primary }}>
                    <Ionicons name="wallet-outline" size={22} color="#fff" />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                        {waitingForCode ? t('Finish opening {name}\'s wallet', { name }) : t('Open a JamboPay wallet for {name}', { name })}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                        {waitingForCode
                            ? t('Enter the code we texted to {value} to open it.', { value: status.setup?.phone || t('your phone') })
                            : t('Customers\' M-Pesa and Airtel Money payments land straight in it, and you pay out from it. Needs your national ID (checked with IPRS) and a mobile-money number.')}
                    </Text>
                </View>
            </View>
            <View className="flex-row" style={{ gap: 10 }}>
                <Pressable
                    onPress={() => router.push('/businessWallet' as any)}
                    className="flex-1 flex-row items-center justify-center rounded-xl h-11"
                    style={{ gap: 6, backgroundColor: theme.primary }}
                    accessibilityRole="button"
                >
                    <Ionicons name={waitingForCode ? 'keypad-outline' : 'add-circle-outline'} size={17} color="#fff" />
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{waitingForCode ? t('Enter code') : t('Open wallet')}</Text>
                </Pressable>
                <Pressable onPress={() => void snooze()} className="px-4 items-center justify-center rounded-xl h-11" style={{ borderWidth: 1, borderColor: theme.border }} accessibilityRole="button">
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13.5 }}>{t('Not now')}</Text>
                </Pressable>
            </View>
        </View>
    );
}
