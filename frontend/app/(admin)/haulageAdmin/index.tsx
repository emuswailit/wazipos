// app/(admin)/haulageAdmin/index.tsx
//
// Pickup & lorry hire: who is at work, jobs, problems, tokens and prices, and the on/off switch.
// Platform admins only (the backend enforces it).

import AdminHaulageDesk from '@/components/admin/haulage/AdminHaulageDesk';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';

export default function AdminHaulageRoute() {
    const { user, theme } = useAuth() as any;
    if (!isPlatformAdmin(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState icon="lock-closed-outline" title={t('Admins only')} message={t('Only platform administrators see this page.')} actionLabel={t('Go home')} onAction={() => router.replace('/' as any)} />
            </View>
        );
    }
    return <AdminHaulageDesk />;
}
