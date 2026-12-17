// app/(admin)/entityAccounts/index.tsx
//
// Every business / vehicle / WaziPOS account WaziPOS has recorded, with balances (display only).
// System super admin (is_superuser) only: the menu hides it from everyone else and the backend refuses them.

import DbAccountsList from '@/components/admin/jambopay/DbAccountsList';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';
import { isSuperUser } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';

export default function AdminEntityAccountsRoute() {
    const { user, theme } = useAuth() as any;
    if (!isSuperUser(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState icon="lock-closed-outline" title={t('Super admin only')} message={t('Only the system super admin can see these accounts.')} actionLabel={t('Go home')} onAction={() => router.replace('/' as any)} />
            </View>
        );
    }
    return <DbAccountsList scope="ENTITY" />;
}
