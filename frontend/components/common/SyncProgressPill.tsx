// components/common/SyncProgressPill.tsx
//
// A floating card while data is being loaded into or read from this device's
// storage (services/syncActivity): how many datasets are stored out of how many, a
// progress bar, and the names of the ones still loading. Quick loads (under
// SHOW_DELAY_MS) never show it; when a visible load finishes it says so
// briefly, then fades away.

import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { useSyncActivity } from '@/services/syncActivity';
import { CircleCheck, CloudDownload } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/utils/i18n';

const SHOW_DELAY_MS = 500;
const DONE_HOLD_MS = 1_400;
const MAX_NAMES = 3;

type Phase = 'hidden' | 'loading' | 'done';

export default function SyncProgressPill() {
    const { theme } = useAuth();
    const { isOnline } = useNetworkStatus();
    const insets = useSafeAreaInsets();
    const { isActive, done, total, activeLabels } = useSyncActivity();

    const [phase, setPhase] = useState<Phase>('hidden');
    const phaseRef = useRef<Phase>('hidden');
    phaseRef.current = phase;

    const fade = useRef(new Animated.Value(0)).current;
    const bar = useRef(new Animated.Value(0)).current;

    // Show after a short delay (no flicker for quick loads); hold a "done" state
    // briefly once a visible load finishes.
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        if (isActive) {
            if (phaseRef.current === 'loading') return;
            timer = setTimeout(() => setPhase('loading'), phaseRef.current === 'done' ? 0 : SHOW_DELAY_MS);
        } else if (phaseRef.current === 'loading') {
            setPhase('done');
            timer = setTimeout(() => setPhase('hidden'), DONE_HOLD_MS);
        }
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [isActive]);

    useEffect(() => {
        Animated.timing(fade, {
            toValue: phase === 'hidden' ? 0 : 1,
            duration: 220,
            useNativeDriver: Platform.OS !== 'web',
        }).start();
    }, [phase, fade]);

    const ratio = total > 0 ? done / total : 0;
    useEffect(() => {
        Animated.timing(bar, {
            toValue: phase === 'done' ? 1 : ratio,
            duration: 300,
            useNativeDriver: false, // animates width
        }).start();
    }, [ratio, phase, bar]);

    if (phase === 'hidden') return null;

    const isDone = phase === 'done';
    const names = activeLabels.slice(0, MAX_NAMES).join(', ');
    const extra = activeLabels.length - MAX_NAMES;
    const detail = isDone
        ? t("{total} {value} up to date", { total, value: total === 1 ? 'dataset' : 'datasets' })
        : t("Loading {names}{value}", { names, value: extra > 0 ? ` +${extra} more` : '' });

    // Sits just above the offline pill when both are up.
    const base = insets.bottom + (Platform.OS === 'web' ? 18 : 88);
    const bottom = base + (isOnline ? 0 : 46);
    const accent = isDone ? theme.success ?? C.strong : theme.primary;

    return (
        <View
            pointerEvents="none"
            style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center', zIndex: 99989, elevation: 89, paddingHorizontal: 16 }}
        >
            <Animated.View
                accessibilityRole="progressbar"
                accessibilityLiveRegion="polite"
                accessibilityLabel={isDone ? t('Data ready on this device') : t('Loading data on this device, {done} of {total}. {detail}', { done, total, detail })}
                accessibilityValue={{ min: 0, max: total, now: done }}
                style={{
                    opacity: fade,
                    transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
                    width: '100%',
                    maxWidth: 360,
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                    borderRadius: 16,
                    backgroundColor: theme.navy ?? C.ink,
                    shadowColor: C.ink,
                    shadowOpacity: 0.3,
                    shadowRadius: 16,
                    shadowOffset: { width: 0, height: 6 },
                    elevation: 8,
                    gap: 8,
                }}
            >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    {isDone ? (
                        <CircleCheck size={18} color={accent} strokeWidth={2.4} />
                    ) : (
                        <CloudDownload size={18} color="#fff" strokeWidth={2.2} />
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>
                            {isDone ? t('Data ready on this device') : t('Loading data on this device')}
                        </Text>
                        <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.72)', fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }}>
                            {detail}
                        </Text>
                    </View>
                    {isDone ? null : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 13, fontVariant: ['tabular-nums'] }}>
                                {done}/{total}
                            </Text>
                            <ActivityIndicator size="small" color="#fff" />
                        </View>
                    )}
                </View>
                <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                    <Animated.View
                        style={{
                            height: 4,
                            borderRadius: 2,
                            backgroundColor: accent,
                            width: bar.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
                        }}
                    />
                </View>
            </Animated.View>
        </View>
    );
}
