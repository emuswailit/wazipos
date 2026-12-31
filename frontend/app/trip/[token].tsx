// app/trip/[token].tsx
//
// Public: a boda trip someone shared so that others can follow it (/trip/<token>). No sign-in;
// see app/_layout.tsx (the "trip" route is open to everyone).

import SharedTrip from '@/components/rides/SharedTrip';
import { t } from '@/utils/i18n';
import { Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';

export default function SharedTripRoute() {
    const { token } = useLocalSearchParams<{ token: string }>();
    return (
        <>
            <Stack.Screen options={{ title: t('Live boda trip'), headerShown: false }} />
            <SharedTrip token={String(token || '')} />
        </>
    );
}
