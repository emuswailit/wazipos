// components/common/LocationNotice.tsx — shows why location isn't available and how to fix it
// (Try again, Open settings on phones, or "use a phone" on web). Pairs with utils/deviceLocation.

import { C } from '@/utils/looks';
import { useListTokens, webPointer } from '@/components/common/listScreen';
import { openLocationSettings, type LocationResult } from '@/utils/deviceLocation';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';
import { Pressable } from './StablePressable';
import { t } from '@/utils/i18n';

type Failure = Extract<LocationResult, { ok: false }>;

export default function LocationNotice({ failure, onRetry, compact }: { failure: Failure; onRetry?: () => void; compact?: boolean }) {
    const { theme } = useListTokens();
    const color = C.quiet;
    return (
        <View style={{ padding: compact ? 10 : 14, gap: 10, borderRadius: 14, borderWidth: 1, borderColor: `${color}55`, backgroundColor: `${color}12` }}>
            <View className="flex-row" style={{ gap: 10 }}>
                <Ionicons name={failure.usePhone ? 'phone-portrait-outline' : 'location-outline'} size={18} color={color} style={{ marginTop: 1 }} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>{failure.message}</Text>
            </View>
            {onRetry || failure.canOpenSettings ? (
                <View className="flex-row flex-wrap" style={{ gap: 8, paddingLeft: 28 }}>
                    {failure.canOpenSettings ? <Action label={t('Open settings')} icon="settings-outline" onPress={openLocationSettings} primary /> : null}
                    {onRetry ? <Action label={t('Try again')} icon="refresh" onPress={onRetry} primary={!failure.canOpenSettings} /> : null}
                </View>
            ) : null}
        </View>
    );
}

function Action({ label, icon, onPress, primary }: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; onPress: () => void; primary?: boolean }) {
    const { theme, border } = useListTokens();
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: primary ? theme.primary : border, backgroundColor: primary ? theme.primary : theme.panel, opacity: pressed ? 0.85 : 1, ...webPointer })}
        >
            <Ionicons name={icon} size={14} color={primary ? '#fff' : theme.text} />
            <Text style={{ color: primary ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{label}</Text>
        </Pressable>
    );
}
