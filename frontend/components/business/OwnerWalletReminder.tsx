// components/business/OwnerWalletReminder.tsx
//
// New sale screen, under the payment methods: reminds the business OWNER (nobody else can open it)
// to create the business wallet when there is none, as mobile money is hidden and customers can't
// order remotely without it. The full banner on the Business tab is CollectionWalletPrompt.

import { C } from '@/utils/looks';
import walletApi, { isOk, type BusinessWallet } from '@/api/walletApi';
import { useAuth } from '@/context/AuthContext';
import { useSellerMobileMoney } from '@/hooks/useStaffPaymentMethods';
import { useFocusEffect, useRouter } from 'expo-router';
import { ChevronRight, Wallet } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export type OwnerWalletState = 'none' | 'create' | 'code';

/** 'create' / 'code' (started, SMS code not entered yet) for an owner without a wallet; otherwise 'none'. */
export function useOwnerWalletReminder(): OwnerWalletState {
    const { user } = useAuth() as any;
    const cannotTake = useSellerMobileMoney(user?.entity_id || user?.entity) === 'no';
    const [state, setState] = useState<OwnerWalletState>('none');

    // Asked again on coming back to the screen, so it goes once the wallet is open.
    useFocusEffect(
        useCallback(() => {
            if (!cannotTake) {
                setState('none');
                return;
            }
            let alive = true;
            void (async () => {
                const res: any = await walletApi.businessWallet().catch(() => null);
                if (!alive) return;
                const w: BusinessWallet | null = isOk(res) ? res.data.collection_wallet : null;
                // can_set_gates: the caller owns the business. rule: this kind of business can have a wallet.
                if (!w || !w.can_set_gates || !w.rule || w.wallet || w.collect_all) setState('none');
                else setState(w.setup?.status === 'AWAITING_PHONE_CODE' ? 'code' : 'create');
            })();
            return () => {
                alive = false;
            };
        }, [cannotTake]),
    );
    return state;
}

export function OwnerWalletReminder({ state }: { state: OwnerWalletState }) {
    const { theme } = useAuth() as any;
    const router = useRouter();
    if (state === 'none') return null;
    return (
        <Pressable
            onPress={() => router.push('/businessWallet' as any)}
            accessibilityRole="button"
            style={{
                flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1,
                borderColor: C.a(C.quiet, 0.45), backgroundColor: C.a(C.quiet, 0.09),
                ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null),
            }}
        >
            <Wallet size={20} color={C.quiet} strokeWidth={2.2} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>
                    {state === 'code' ? t('Finish creating your business wallet') : t('Create your business wallet')}
                </Text>
                <Text style={{ fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17, color: theme.textDark }}>
                    {state === 'code'
                        ? t('Enter the code we texted you to start receiving remote orders and mobile money payments.')
                        : t('You need one to receive remote orders and mobile money payments.')}
                </Text>
            </View>
            <ChevronRight size={18} color={C.quiet} />
        </Pressable>
    );
}
