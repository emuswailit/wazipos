// components/community/ProfileSaccosCard.tsx
//
// Profile: the saccos the person belongs to, one tap from each one's page (utils/mySaccos).
// Nothing at all for people who aren't in a sacco; `render` puts it in the profile's own section.

import { C } from '@/utils/looks';
import { useRouter } from 'expo-router';
import React from 'react';
import { View } from 'react-native';

import { SACCO_ROLE_LABEL } from '@/api/saccoCommunityApi';
import { Row } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import { useMySaccos } from '@/utils/mySaccos';

export default function ProfileSaccosCard({ render }: { render: (body: React.ReactNode) => React.ReactElement }) {
    const router = useRouter();
    const saccos = useMySaccos();
    if (!saccos.length) return null;
    return render(
        <View>
            {saccos.map((s, i) => (
                <Row
                    key={s.id}
                    first={i === 0}
                    icon="people-outline"
                    color={C.strong}
                    title={s.title}
                    subtitle={s.my_roles.map((r) => t(SACCO_ROLE_LABEL[r])).join(' · ')}
                    onPress={() => router.push(`/mySacco?sacco=${s.id}` as any)}
                />
            ))}
        </View>,
    );
}
