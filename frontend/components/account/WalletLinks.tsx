// components/account/WalletLinks.tsx
//
// Profile: the way to the person's own wallet and, for people with a part in it, to the wallet of the
// business they are signed in to. Links only: balances and payouts are on those screens.

import { C } from '@/utils/looks';
import { useRouter } from 'expo-router';
import React from 'react';
import { View } from 'react-native';

import { useIsWide } from '@/components/common/listScreen';
import { Card, Row } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { useBusinessWalletAccess } from '@/utils/businessWalletAccess';
import { displayName } from '@/utils/displayName';
import { t } from '@/utils/i18n';

export default function WalletLinks() {
    const router = useRouter();
    const wide = useIsWide();
    const { user } = useAuth() as any;
    const business = useBusinessWalletAccess();
    const box = wide ? { flex: 1, minWidth: 0 } : undefined;
    return (
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 20 : 10, marginBottom: 20 }}>
            <View style={box}>
                <Card padded={false}>
                    <Row first icon="wallet-outline" title={t('My Wallet')} subtitle={t('Your own money')} onPress={() => router.push('/myWallet' as any)} />
                </Card>
            </View>
            {business.visible ? (
                <View style={box}>
                    <Card padded={false}>
                        <Row
                            first
                            icon="business-outline"
                            color={C.strong}
                            title={t('Business wallet')}
                            subtitle={business.title || displayName(user?.entity_title) || undefined}
                            onPress={() => router.push('/businessWallet' as any)}
                        />
                    </Card>
                </View>
            ) : null}
        </View>
    );
}
