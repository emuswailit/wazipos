// app/(admin)/jobConversations/index.tsx
//
// Job conversations: every talk between a business and a job seeker, for WaziPOS admins
// (the backend, employees/job_talk.admin_threads, enforces the same rule and logs each read).

import AdminJobConversations from '@/components/jobs/AdminJobConversations';
import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { t } from '@/utils/i18n';

export default function AdminJobConversationsRoute() {
    const { user, theme } = useAuth() as any;
    if (!isPlatformAdmin(user)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
                <EmptyState
                    icon="lock-closed-outline"
                    title={t('Admins only')}
                    message={t('Only WaziPOS administrators can read job conversations.')}
                    actionLabel={t('Go home')}
                    onAction={() => router.replace('/' as any)}
                />
            </View>
        );
    }
    return <AdminJobConversations />;
}
