// components/agents/RoleGate.tsx
//
// Refuses a typed-in URL to a screen the user may not see (the menu already
// hides it; the backend enforces the same rule).

import { EmptyState } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isAgent, isOnboarder, isPlatformAdmin } from '@/utils/platformAdmin';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { t } from '@/utils/i18n';

export default function RoleGate({ role, children }: { role: 'admin' | 'agent' | 'onboarder'; children: React.ReactNode }) {
    const { user, theme } = useAuth() as any;
    const allowed = role === 'admin' ? isPlatformAdmin(user) : role === 'agent' ? isAgent(user) : isOnboarder(user);
    if (allowed) return <>{children}</>;
    return (
        <View style={{ flex: 1, justifyContent: 'center', backgroundColor: theme?.background }}>
            <EmptyState
                icon="lock-closed-outline"
                title={role === 'admin' ? t('Admins only') : role === 'agent' ? t('Agents only') : t('Field assistants only')}
                message={
                    role === 'admin'
                        ? t('Only platform administrators can manage agents.')
                        : role === 'agent'
                            ? t('This is for WaziPOS agents. Ask a super agent to add you, finish your checks in My network, then sign in again.')
                            : t('This is for an agent\'s field assistants. Ask your agent to hire you, finish your checks in My network, then sign in again.')
                }
                actionLabel={t('Go home')}
                onAction={() => router.replace('/' as any)}
            />
        </View>
    );
}
