// components/retailers/salesReturns/SalesReturnDetailsSheet.tsx
//
// Read-only details for a sales return, with Edit / Delete.

import { C } from '@/utils/looks';
import { AdminDetailsSheet, SheetButton, formatDateTime, textOr, useSheetIsWide } from '@/components/common/listScreen';
import React from 'react';

import { isUnsynced, returnQty } from './salesReturnsConfig';
import type { SalesReturn } from './SalesReturnsList';
import { t } from '@/utils/i18n';

export function SalesReturnDetailsSheet({
    item: r,
    onClose,
    onEdit,
    onDelete,
}: {
    item: SalesReturn | null;
    onClose: () => void;
    onEdit: (r: SalesReturn) => void;
    onDelete: (r: SalesReturn) => void;
}) {
    const wide = useSheetIsWide();
    return (
        <AdminDetailsSheet
            visible={!!r}
            onClose={onClose}
            heading={t('Sales return')}
            icon="return-up-back-outline"
            title={textOr(r?.retailer_receipt_title, t("Unknown item"))}
            subtitle={r?.customer_order_number ? t('Order {customer_order_number}', { customer_order_number: r.customer_order_number }) : t('Customer return')}
            avatar={{ icon: 'return-up-back-outline', color: C.strong }}
            badges={r && isUnsynced(r) ? [{ label: t('Not uploaded'), tone: 'info', icon: 'cloud-upload-outline' }] : []}
            stats={r ? [{ label: t('Units returned'), value: returnQty(r).toLocaleString() }, { label: t('Order'), value: textOr(r.customer_order_number) }] : []}
            sections={[
                { title: t('Justification'), icon: 'chatbox-ellipses-outline', fields: [{ label: t('Why'), value: textOr(r?.justification, ''), full: true }] },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Recorded'), value: formatDateTime(r?.created) },
                        { label: t('Last updated'), value: formatDateTime(r?.updated) },
                    ],
                },
            ]}
            actions={r ? <SheetButton label={t('Delete')} icon="trash-outline" variant="danger" onPress={() => (onClose(), onDelete(r))} grow={!wide} /> : null}
            onEdit={r ? () => (onClose(), onEdit(r)) : undefined}
            editLabel={t('Edit')}
        />
    );
}
