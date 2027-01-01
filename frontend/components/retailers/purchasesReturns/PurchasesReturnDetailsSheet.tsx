// components/retailers/purchasesReturns/PurchasesReturnDetailsSheet.tsx
//
// Read-only details for a purchases return (stock sent back to a wholesaler).

import { C } from '@/utils/looks';
import { AdminDetailsSheet, formatDateTime, textOr } from '@/components/common/listScreen';
import React from 'react';

import { STATUS_COLOR, formatKES, reasonLabel, statusBadge, type ReturnStatus } from './purchasesReturnsConfig';
import type { PurchasesReturn } from './RetailerPurchasesReturnsList';
import { t } from '@/utils/i18n';

const STATUS_NOTE: Record<ReturnStatus, string> = {
    PENDING: 'Waiting for the wholesaler to accept or reject this return.',
    ACCEPTED: 'The wholesaler accepted the return.',
    REJECTED: 'The wholesaler rejected the return.',
    CANCELLED: 'This return was cancelled.',
};

export function PurchasesReturnDetailsSheet({ item: r, onClose }: { item: PurchasesReturn | null; onClose: () => void }) {
    const status = (r?.status ?? 'PENDING') as ReturnStatus;
    return (
        <AdminDetailsSheet
            visible={!!r}
            onClose={onClose}
            heading={t('Purchases return')}
            icon="return-down-back-outline"
            title={textOr(r?.product_title, t("Unknown product"))}
            subtitle={r?.wholesaler_title ? t('Back to {wholesaler_title}', { wholesaler_title: r.wholesaler_title }) : t('Return to wholesaler')}
            avatar={{ icon: 'return-down-back-outline', color: STATUS_COLOR[status] ?? C.quiet }}
            badges={r ? [statusBadge(r)] : []}
            stats={[
                { label: t('Units returned'), value: Number(r?.quantity ?? 0).toLocaleString() },
                { label: t('Refund'), value: r?.total_refund_amount ? formatKES(r.total_refund_amount) : '—', color: status === 'ACCEPTED' ? C.strong : undefined },
            ]}
            sections={[
                {
                    title: t('Status'),
                    icon: 'flag-outline',
                    fields: [{ label: t('Where it stands'), value: STATUS_NOTE[status] ?? textOr(r?.status_display, ''), full: true }],
                },
                {
                    title: t('Return'),
                    icon: 'cube-outline',
                    fields: [
                        { label: t('Reason'), value: r ? reasonLabel(r) : '' },
                        { label: t('Wholesaler'), value: textOr(r?.wholesaler_title, '') },
                        { label: t('Reference'), value: textOr(r?.id, ''), mono: true, full: true },
                    ],
                },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: formatDateTime(r?.created) },
                        { label: t('Last updated'), value: formatDateTime(r?.updated) },
                    ],
                },
            ]}
        />
    );
}
