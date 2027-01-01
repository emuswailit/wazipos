// components/retailers/purchasesReturns/RetailerPurchasesReturnsWebView.tsx
//
// Wide screens: purchases returns table (shared list-screen kit).
// Also exports the view contract + list wiring shared with the mobile view.

import { C } from '@/utils/looks';
import { AdminListView, DateRangeFilter, type AdminListViewProps } from '@/components/common/listScreen';
import type { PageSize } from '@/components/common/PaginationBar';
import React from 'react';

import { formatKES, purchasesReturnsConfig, type ReturnStatus } from './purchasesReturnsConfig';
import type { PurchasesReturn, ReturnStatusFilter } from './RetailerPurchasesReturnsList';
import { t } from '@/utils/i18n';

export type RetailerPurchasesReturnsViewProps = {
    returns: PurchasesReturn[];
    allReturns?: PurchasesReturn[];
    counts: { all: number; visible: number; byStatus: Record<ReturnStatus, number>; refunded: number; totalQuantity: number };
    query: string;
    onQueryChange: (q: string) => void;
    statusFilter: ReturnStatusFilter;
    onStatusChange: (s: ReturnStatusFilter) => void;
    dateFrom: string;
    onDateFromChange: (d: string) => void;
    dateTo: string;
    onDateToChange: (d: string) => void;
    onClearFilters: () => void;
    loading: boolean;
    error: string | null;
    onRefresh: () => void;
    /** Where the list came from (hooks/useCachedList). */
    sourceLabel?: string;
    sourceTone?: 'server' | 'cache' | 'none';
    lastSyncedTime?: string;
    onNewReturn: () => void;
    onViewReturn: (r: PurchasesReturn) => void;

    page: number;
    pageSize: PageSize;
    totalItems: number;
    totalPages: number;
    pageStart: number;
    pageEnd: number;
    onPrev: () => void;
    onNext: () => void;
    onPageSizeChange: (size: PageSize) => void;
};

/** Maps the shell's props onto the shared list view. */
export function purchasesReturnsListProps(p: RetailerPurchasesReturnsViewProps, variant: 'mobile' | 'web'): AdminListViewProps<PurchasesReturn, ReturnStatusFilter> {
    const s = p.counts.byStatus;
    return {
        variant,
        config: purchasesReturnsConfig,
        query: p.query,
        setQuery: p.onQueryChange,
        onRefresh: p.onRefresh,
        refreshing: p.loading,
        error: p.error,
        sourceLabel: p.sourceLabel,
        sourceTone: p.sourceTone,
        lastSyncedTime: p.lastSyncedTime,
        items: p.returns,
        allItems: p.allReturns,
        onOpenCreate: p.onNewReturn,
        onPressItem: p.onViewReturn,
        filters: {
            options: [
                { key: 'ALL', label: t('All'), icon: 'apps-outline' },
                { key: 'PENDING', label: t('Awaiting'), icon: 'time-outline', count: s.PENDING },
                { key: 'ACCEPTED', label: t('Accepted'), icon: 'checkmark-circle-outline', count: s.ACCEPTED },
                { key: 'REJECTED', label: t('Rejected'), icon: 'close-circle-outline', count: s.REJECTED },
                { key: 'CANCELLED', label: t('Cancelled'), icon: 'remove-circle-outline', count: s.CANCELLED },
            ],
            value: p.statusFilter,
            onChange: p.onStatusChange,
            allKey: 'ALL',
        },
        stats: [
            { label: t('Returns'), value: p.counts.all.toLocaleString() },
            { label: t('Awaiting'), value: s.PENDING.toLocaleString(), color: s.PENDING ? C.quiet : undefined },
            { label: t('Refunded'), value: formatKES(p.counts.refunded), color: p.counts.refunded ? C.strong : undefined },
        ],
        toolbar: <DateRangeFilter from={p.dateFrom} to={p.dateTo} onFromChange={p.onDateFromChange} onToChange={p.onDateToChange} variant={variant} />,
        toolbarActive: !!p.dateFrom || !!p.dateTo,
        onClearToolbar: p.onClearFilters,
        page: p.page,
        pageSize: p.pageSize,
        totalItems: p.totalItems,
        totalPages: p.totalPages,
        pageStart: p.pageStart,
        pageEnd: p.pageEnd,
        onPrev: p.onPrev,
        onNext: p.onNext,
        onPageSizeChange: p.onPageSizeChange,
    };
}

export function RetailerPurchasesReturnsWebView(props: RetailerPurchasesReturnsViewProps) {
    return <AdminListView {...purchasesReturnsListProps(props, 'web')} />;
}

