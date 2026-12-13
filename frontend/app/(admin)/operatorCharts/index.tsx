// app/(admin)/operatorCharts/index.tsx
//
// Admin Panel → Operator charts: couriers' rate charts, intracity couriers' rates and riders
// (with status), transport operators' fare charts. WaziPOS system admins only, READ ONLY
// (backend logistics/admin_charts.py enforces both).

import OperatorCharts from '@/components/admin/operatorCharts/OperatorCharts';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { t } from '@/utils/i18n';

export default function OperatorChartsRoute() {
    const { user, theme } = useAuth() as any;
    if (!isPlatformAdmin(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState
                    icon="lock-closed-outline"
                    title={t('Admins only')}
                    message={t('Only WaziPOS system admins view operators\' charts.')}
                    actionLabel={t('Go home')}
                    onAction={() => router.replace('/' as any)}
                />
            </View>
        );
    }
    return <OperatorCharts />;
}
