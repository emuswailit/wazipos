// app/(admin)/jambopayProfile/index.tsx
//
// The main tenant's own JamboPay profile (GET /wallet/profile). System super admin
// (is_superuser) only: the menu hides it from everyone else (navigationData superuserOnly,
// routeAccess) and the backend refuses anyone else.

import JambopayTenantProfile from '@/components/admin/jambopay/JambopayTenantProfile';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isSuperUser } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { t } from '@/utils/i18n';

export default function AdminJambopayProfileRoute() {
    const { user, theme } = useAuth() as any;
    if (!isSuperUser(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState
                    icon="lock-closed-outline"
                    title={t('Super admin only')}
                    message={t('Only the system super admin can see the JamboPay tenant profile.')}
                    actionLabel={t('Go home')}
                    onAction={() => router.replace('/' as any)}
                />
            </View>
        );
    }
    return <JambopayTenantProfile />;
}
