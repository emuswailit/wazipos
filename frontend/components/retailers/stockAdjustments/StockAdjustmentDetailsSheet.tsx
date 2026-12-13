// components/retailers/stockAdjustments/StockAdjustmentDetailsSheet.tsx
//
// Read-only details for a stock adjustment, with Edit / Delete.

import { AdminDetailsSheet, SheetButton, formatDateTime, textOr, useSheetIsWide } from '@/components/common/listScreen';
import React from 'react';

import { adjustmentBadges, directionColor, intentLabel, isIncrement, signedQty } from './stockAdjustmentsConfig';
import type { StockAdjustment } from './StockAdjustmentsList';
import { t } from '@/utils/i18n';

export function StockAdjustmentDetailsSheet({
    item: a,
    onClose,
    onEdit,
    onDelete,
}: {
    item: StockAdjustment | null;
    onClose: () => void;
    onEdit: (a: StockAdjustment) => void;
    onDelete: (a: StockAdjustment) => void;
}) {
    const wide = useSheetIsWide();
    return (
        <AdminDetailsSheet
            visible={!!a}
            onClose={onClose}
            heading={t('Stock adjustment')}
            icon="swap-vertical-outline"
            title={textOr(a?.retailer_receipt_title, t("Unknown item"))}
            subtitle={a ? (isIncrement(a) ? t('Stock added') : t('Stock removed')) : ''}
            avatar={a ? { icon: isIncrement(a) ? 'arrow-up-circle-outline' : 'arrow-down-circle-outline', color: directionColor(a) } : undefined}
            badges={a ? adjustmentBadges(a) : []}
            stats={a ? [{ label: t('Quantity'), value: `${signedQty(a)} units`, color: directionColor(a) }, { label: t('Reason'), value: intentLabel(a) || 'Correction' }] : []}
            sections={[
                { title: t('Justification'), icon: 'chatbox-ellipses-outline', fields: [{ label: t('Why'), value: textOr(a?.justification, ''), full: true }] },
                ...(a?.linked_return_status
                    ? [{ title: t('Linked return'), icon: 'return-down-back-outline' as const, fields: [{ label: t('Status'), value: textOr(a.linked_return_status, '') }] }]
                    : []),
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Recorded'), value: formatDateTime(a?.created) },
                        { label: t('Last updated'), value: formatDateTime(a?.updated) },
                    ],
                },
            ]}
            actions={a ? <SheetButton label={t('Delete')} icon="trash-outline" variant="danger" onPress={() => (onClose(), onDelete(a))} grow={!wide} /> : null}
            onEdit={a ? () => (onClose(), onEdit(a)) : undefined}
            editLabel={t('Edit')}
        />
    );
}
