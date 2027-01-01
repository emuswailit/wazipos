// components/retailers/retailerInventory/RetailerInventoryList.tsx
//
// The shop's stock (retailer receipts), kept on the device and synced with the
// server (InventorySyncContext): works offline, shows where sync stands, and
// lists stock as cards on phones / a table on wide screens.

import { C } from '@/utils/looks';
import { InventorySyncStrip } from '@/components/common/inventory/InventorySyncStrip';
import { INVENTORY_FILTER_ICONS, INVENTORY_FILTER_LABELS, INVENTORY_FILTERS, formatKES, type InventoryFilter } from '@/components/common/inventory/inventoryHelpers';
import { buildInventoryConfig } from '@/components/common/inventory/inventoryListConfig';
import { useForecastHints } from '@/components/common/inventory/useForecastHints';
import { useInventoryList } from '@/components/common/inventory/useInventoryList';
import { AdminListView, DetailsDock } from '@/components/common/listScreen';
import PendingSyncBanner from '@/components/common/PendingSyncBanner';
import { useAuth } from '@/context/AuthContext';
import { useInventorySync } from '@/context/InventorySyncContext';
import React, { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { InventoryDetailsModal } from './InventoryDetailsModal';
import RetailerInventoryAddModal from './RetailerInventoryAddModal';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const configArgs = {
    title: 'Inventory',
    addLabel: 'Receive stock',
    emptyMessage: 'Stock you receive (or receive from wholesaler orders) shows here.',
    showBuyingPrice: true,
};

export default function RetailerInventoryList() {
    const forecastHints = useForecastHints();
    const config = useMemo(() => buildInventoryConfig({ ...configArgs, forecast: forecastHints }), [forecastHints]);
    const {
        retailerReceipts,
        forceManualRefresh,
        isLiveConnected,
        isManualRefreshing,
        isPushSyncing,
        isSyncing,
        isOnline,
        pendingCount,
        lastSyncedTime,
        lastSyncError,
    } = useInventorySync();
    const { isDarkMode } = useAuth();
    const isLarge = useIsWide();

    const inv = useInventoryList<any>(retailerReceipts);
    const [details, setDetails] = useState<any | null>(null);
    const [editing, setEditing] = useState<any | null>(null);
    const [formOpen, setFormOpen] = useState(false);

    const refresh = useCallback(() => void forceManualRefresh(), [forceManualRefresh]);
    const openEdit = useCallback((item: any | null) => {
        setDetails(null);
        setEditing(item);
        setFormOpen(true);
    }, []);

    const header = useMemo(
        () => (
            <View style={{ gap: 8 }}>
                <InventorySyncStrip
                    online={isOnline}
                    live={isLiveConnected}
                    syncing={isManualRefreshing || isPushSyncing}
                    pending={pendingCount}
                    error={lastSyncError}
                    lastSynced={lastSyncedTime}
                    onSync={refresh}
                />
                <PendingSyncBanner kind="customer" />
            </View>
        ),
        [isOnline, isLiveConnected, isManualRefreshing, isPushSyncing, pendingCount, lastSyncError, lastSyncedTime, refresh],
    );

    return (
        <>
            <DetailsDock
                placeholder={t('Pick a stock item to see its details here.')}
                pane={
                    <InventoryDetailsModal item={details} onClose={() => setDetails(null)} onEdit={openEdit} />
                }
            >
                <AdminListView<any, InventoryFilter>
                    variant={isLarge ? 'web' : 'mobile'}
                    config={config}
                    header={header}
                    query={inv.query}
                    setQuery={inv.setQuery}
                    onRefresh={refresh}
                    refreshing={isManualRefreshing || isSyncing}
                    sourceLabel={isLiveConnected ? t('Live sync') : isOnline ? t('Connecting…') : t('Offline · on this device')}
                    sourceTone={isLiveConnected ? 'server' : 'cache'}
                    lastSyncedTime={lastSyncedTime}
                    onOpenCreate={() => openEdit(null)}
                    onPressItem={setDetails}
                    onEditItem={openEdit}
                    rowActions={(r) => [
                        { icon: 'eye-outline', label: t('View'), onPress: () => setDetails(r) },
                        { icon: 'create-outline', label: t('Edit'), onPress: () => openEdit(r), tone: 'primary' },
                    ]}
                    stats={[
                        { label: t('Items'), value: inv.total.toLocaleString() },
                        { label: t('Stock value'), value: `KES ${formatKES(inv.stockWorth)}` },
                        { label: t('Low'), value: inv.counts.LOW.toLocaleString(), color: inv.counts.LOW ? C.quiet : undefined },
                        { label: t('Expired'), value: inv.counts.EXPIRED.toLocaleString(), color: inv.counts.EXPIRED ? C.danger : undefined },
                    ]}
                    filters={{
                        options: INVENTORY_FILTERS.filter((f) => f !== 'UNSYNCED' || inv.counts.UNSYNCED > 0).map((f) => ({
                            key: f,
                            label: INVENTORY_FILTER_LABELS[f],
                            icon: INVENTORY_FILTER_ICONS[f],
                            count: inv.counts[f],
                        })),
                        value: inv.filter,
                        onChange: inv.setFilter,
                        allKey: 'ALL',
                    }}
                    {...inv.paging}
                />
            </DetailsDock>

            <RetailerInventoryAddModal
                isOpen={formOpen}
                onClose={() => {
                    setFormOpen(false);
                    setEditing(null);
                }}
                onSuccess={refresh}
                isDarkMode={isDarkMode}
                theme={undefined as any}
                inventoryToEdit={editing}
            />
        </>
    );
}
