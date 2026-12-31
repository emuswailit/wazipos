// app/(admin)/bodaRides/index.tsx
//
// Boda rides: the live map, trips, riders, problems, fares and the on/off switch.
// Platform admins only (the backend enforces it).

import AdminBodaRides from '@/components/admin/bodaRides/AdminBodaRides';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';

export default function AdminBodaRidesRoute() {
    const { user, theme } = useAuth() as any;
    if (!isPlatformAdmin(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState icon="lock-closed-outline" title={t('Admins only')} message={t('Only platform administrators see boda rides.')} actionLabel={t('Go home')} onAction={() => router.replace('/' as any)} />
            </View>
        );
    }
    return <AdminBodaRides />;
}
