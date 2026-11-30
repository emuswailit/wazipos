// components/wallet/ProfileBusinessWalletCard.tsx
//
// Profile → Business wallet: the signed-in business's own collection wallet
// (backend payments/utils/entity_wallets.py). Shops, wholesalers, groceries,
// restaurants and hotels may open one (optional); transport companies must have one
// (opened automatically; retried here if it failed). Hidden for other business types.

import walletApi, { errorOf, isOk, type BusinessWallet } from '@/api/walletApi';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

export default function ProfileBusinessWalletCard({ theme, render }: { theme: any; render: (body: React.ReactNode) => React.ReactNode }) {
    const alert = useAlert();
    const [data, setData] = useState<BusinessWallet | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        const res: any = await walletApi.businessWallet().catch(() => null);
        setData(isOk(res) ? res.data.collection_wallet : null);
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    if (!data || !data.rule) return null;

    const open = async () => {
        setBusy(true);
        try {
            const res: any = await walletApi.openBusinessWallet();
            if (isOk(res)) {
                setData(res.data.collection_wallet);
                alert('Wallet open', 'Customer payments now land in your business wallet.', undefined, 'success');
            } else alert('Not opened', errorOf(res, 'The collection wallet could not be opened.'));
        } finally {
            setBusy(false);
        }
    };

    const body = (
        <View style={{ padding: 14, gap: 10 }}>
            {data.wallet ? (
                <View className="flex-row items-center" style={{ gap: 12 }}>
                    <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: '#10b98118' }}>
                        <Ionicons name="business-outline" size={20} color="#10b981" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{data.wallet.account_name}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>Wallet {data.wallet.account_number} · customer payments land here</Text>
                    </View>
                </View>
            ) : (
                <>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                        {data.rule === 'REQUIRED'
                            ? 'Your business must have a collection wallet: every ticket and booking payment ends in it. It is not open yet.'
                            : 'Optional: open your own collection wallet so customer payments land straight in it. Without it, WaziPOS collects them and pays your payout account.'}
                    </Text>
                    <Pressable onPress={open} disabled={busy} className="flex-row items-center justify-center rounded-xl h-11" style={{ backgroundColor: theme.primary, gap: 8, opacity: busy ? 0.7 : 1 }}>
                        {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="add-circle-outline" size={18} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{busy ? 'Opening…' : 'Open business wallet'}</Text>
                    </Pressable>
                </>
            )}
        </View>
    );
    return <>{render(body)}</>;
}
