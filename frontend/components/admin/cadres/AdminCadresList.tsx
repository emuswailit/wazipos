// components/admin/cadres/AdminCadresList.tsx
import { ConfigDetailsSheet, DetailsDock } from '@/components/common/listScreen';
import { cadresConfig } from './cadresConfig';
import cadresService from '@/api/cadresApi';
import { useAlert } from '@/components/common/AlertProvider';
import { useAuth } from '@/context/AuthContext';
import { useCadresSync } from '@/context/CadresSyncContext';
import { CadreItem } from '@/databases/types';
import useApi from '@/hooks/useApi';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StatusBar, View } from 'react-native';

import AdminCadreEditModal from './AdminCadreEditModal';
import AdminCadresMobileView from './AdminCadresMobileView';
import AdminCadresWebView from './AdminCadresWebView';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export interface AdminCadresSharedProps {
    query: string;
    setQuery: (v: string) => void;
    onRefresh: () => void;
    refreshing: boolean;
    sourceLabel: string;
    sourceTone: 'server' | 'cache' | 'none';
    lastSyncedTime?: string;
    items: CadreItem[];
    /** Whole filtered list; the mobile view shows all of it. */
    allItems?: CadreItem[];
    emptyComponent?: React.ReactElement | null;
    onOpenCreate: () => void;
    onPressItem: (item: CadreItem) => void;
    onEditItem: (item: CadreItem) => void;
    page: number;
    pageSize: PageSize;
    totalItems: number;
    totalPages: number;
    pageStart: number;
    pageEnd: number;
    onPrev: () => void;
    onNext: () => void;
    onPageSizeChange: (size: PageSize) => void;
}

export default function AdminCadresList() {
    const { theme, isDarkMode } = useAuth();
    const isLargeScreen = useIsWide();
    const alert = useAlert();

    const {
        cadresList,
        isCadresSyncing,
        isCadresRefreshing,
        forceCadresRefresh,
        lastSyncedTime,
        sourceTone,
    } = useCadresSync();

    useFocusEffect(
        useCallback(() => {
            forceCadresRefresh();
        }, [forceCadresRefresh])
    );

    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<CadreItem | null>(null);
    const [viewingItem, setViewingItem] = useState<CadreItem | null>(null);

    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(PAGE_SIZE_OPTIONS[0]);

    const mutateCadreApi = useApi<any>(async (payload: any) => {
        if (payload.action === "UpdateCadre") {
            return await cadresService.updateCadre(payload);
        }
        return await cadresService.createCadre(payload);
    });

    const filteredCadres = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return cadresList;
        const hit = (v?: string | null) => (v || '').toLowerCase().includes(q);
        // Search by title or cluster name
        return cadresList.filter(
            (c) => hit(c.title) || hit(c.cluster_title) || hit(c.cluster)
        );
    }, [cadresList, query]);

    const totalItems = filteredCadres.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

    useEffect(() => { setPage(1); }, [query, pageSize]);
    useEffect(() => { setPage((p) => Math.min(p, totalPages)); }, [totalPages]);

    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);
    const paginated = useMemo(
        () => filteredCadres.slice(pageStart, pageEnd),
        [filteredCadres, pageStart, pageEnd],
    );

    const handleFormSubmit = async (values: any, { resetForm }: any) => {
        try {
            // 🟢 Matches your exact Postman payload
            const payload = {
                action: editingItem ? "UpdateCadre" : "CreateCadre",
                cadre_details: {
                    ...(editingItem ? { id: editingItem.id } : {}),
                    title: values.title,
                    cluster: values.cluster,
                }
            };

            const response = await mutateCadreApi.request(payload);
            const isSuccess = response?.ok === true;

            if (isSuccess) {
                resetForm();
                setIsFormModalOpen(false);
                setEditingItem(null);
                await forceCadresRefresh();
                alert(t('Success'), t('Cadre {value} successfully.', { value: editingItem ? t('updated') : t('created') }), undefined, 'success');
            } else {
                alert(t('Failed'), t('Could not save the cadre.'), undefined, 'danger');
            }
        } catch (err: any) {
            alert(t('Error'), err?.message || t('Unexpected error.'), undefined, 'danger');
        }
    };

    const sharedProps: AdminCadresSharedProps = {
        query, setQuery,
        onRefresh: forceCadresRefresh,
        refreshing: isCadresSyncing || isCadresRefreshing,
        sourceLabel: sourceTone === 'server' ? t('Server') : t('Offline'),
        sourceTone,
        lastSyncedTime,
        items: paginated,
        allItems: filteredCadres,
        onOpenCreate: () => { setEditingItem(null); setIsFormModalOpen(true); },
        // Tap: details (beside the list on wide screens); Edit from there or the row's pencil.
        onPressItem: (item) => setViewingItem(item),
        onEditItem: (item) => { setEditingItem(item); setIsFormModalOpen(true); },
        page, pageSize, totalItems, totalPages, pageStart, pageEnd,
        onPrev: () => setPage((p) => Math.max(1, p - 1)),
        onNext: () => setPage((p) => Math.min(totalPages, p + 1)),
        onPageSizeChange: (size) => { setPageSize(size); setPage(1); },
    };

    return (
        <View className="flex-1" style={{ backgroundColor: theme.background }}>
            <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} backgroundColor={theme.background} />
            <DetailsDock
                placeholder={t('Pick a cadre to see its details here.')}
                pane={
                    <ConfigDetailsSheet
                        config={cadresConfig}
                        item={viewingItem}
                        onClose={() => setViewingItem(null)}
                        onEdit={(item) => { setViewingItem(null); setEditingItem(item); setIsFormModalOpen(true); }}
                    />
                }
            >
                {isLargeScreen ? <AdminCadresWebView {...sharedProps} /> : <AdminCadresMobileView {...sharedProps} />}
            </DetailsDock>

            <AdminCadreEditModal
                visible={isFormModalOpen}
                onClose={() => { setIsFormModalOpen(false); setEditingItem(null); }}
                isDarkMode={isDarkMode}
                theme={theme}
                isSubmittingRemote={mutateCadreApi.loading}
                onSubmitTrigger={handleFormSubmit}
                initialData={editingItem}
            />
        </View>
    );
}