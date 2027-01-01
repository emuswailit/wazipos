// components/common/PendingSyncBanner.tsx
//
// A loud notice that orders were saved on this device while offline and have
// not reached the server yet. They upload by themselves as soon as the
// connection is back (hooks/useOfflineOrderSync); "Sync now" forces a try.
// kind: "customer" (counter orders), "wholesale" (retailer orders made by
// wholesaler staff) or "all".

import { C } from '@/utils/looks';
import { storageService } from '@/components/retailers/customerOrders/storageService';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { uploadPendingCustomerOrders } from '@/services/customerOrderUploader';
import { onPendingOrdersChanged } from '@/services/pendingOrdersSignal';
import { getPendingWholesaleOrders, uploadPendingWholesaleOrders } from '@/services/wholesaleOrderUploader';
import { flushDiningOutbox, getDiningOutbox } from '@/services/diningOutbox';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

type Kind = 'customer' | 'wholesale' | 'dining' | 'all';

export default function PendingSyncBanner({ kind = 'all' }: { kind?: Kind }) {
    const { theme } = useAuth();
    const { isOnline } = useNetworkStatus();
    const [count, setCount] = useState(0);
    const [firstError, setFirstError] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);

    const refresh = useCallback(async () => {
        let n = 0;
        let err: string | null = null;
        if (kind === 'dining' || kind === 'all') {
            const pending = await getDiningOutbox();
            n += pending.length;
            err = err ?? (pending.find((o) => o.error)?.error ?? null);
        }
        if (kind === 'customer' || kind === 'all') {
            const pending = await storageService.getPendingOrders().catch(() => [] as any[]);
            n += pending.length;
            err = err ?? (pending.find((o: any) => o?.sync_error)?.sync_error ?? null);
        }
        if (kind === 'wholesale' || kind === 'all') {
            const pending = await getPendingWholesaleOrders();
            n += pending.length;
            err = err ?? (pending.find((o) => o.sync_error)?.sync_error ?? null);
        }
        setCount(n);
        setFirstError(err);
    }, [kind]);

    useEffect(() => {
        void refresh();
        return onPendingOrdersChanged(() => void refresh());
    }, [refresh]);

    const syncNow = async () => {
        setSyncing(true);
        try {
            if (kind === 'customer' || kind === 'all') await uploadPendingCustomerOrders();
            if (kind === 'wholesale' || kind === 'all') await uploadPendingWholesaleOrders();
            if (kind === 'dining' || kind === 'all') await flushDiningOutbox();
        } finally {
            setSyncing(false);
            void refresh();
        }
    };

    if (count === 0) return null;

    const tone = firstError && isOnline ? C.danger : C.quiet;
    return (
        <View
            accessibilityRole="alert"
            className="w-full rounded-2xl px-4 py-3 mb-3 flex-row items-center"
            style={{ backgroundColor: `${tone}18`, borderWidth: 2, borderColor: tone, gap: 12 }}
        >
            <Ionicons name={isOnline ? 'cloud-upload' : 'cloud-offline'} size={26} color={tone} />
            <View className="flex-1 min-w-0" style={{ gap: 2 }}>
                <Text style={{ color: tone, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {count} {kind === 'dining' ? t('change') : t('order')}{t('{value} waiting to sync', { value: count === 1 ? '' : 's' })}
                </Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {isOnline
                        ? firstError
                            ? t('The server refused one: {firstError}', { firstError })
                            : t('Saved while offline — sending them to the server now.')
                        : kind === 'dining'
                            ? t('You\'re offline. Sales and stock changes are saved on this device and sync automatically when the connection is back.')
                            : t('You\'re offline. These cash orders are saved on this device and will sync automatically when the connection is back. Don\'t clear the app\'s data.')}
                </Text>
            </View>
            {isOnline ? (
                <Pressable
                    onPress={syncNow}
                    disabled={syncing}
                    className="flex-row items-center gap-1.5 px-3 h-9 rounded-xl"
                    style={{ backgroundColor: theme.primary, opacity: syncing ? 0.6 : 1 }}
                >
                    {syncing ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="sync" size={15} color="#fff" />}
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13.5 }}>{t('Sync now')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
