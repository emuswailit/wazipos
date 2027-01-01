// components/admin/subscriptionPayments/SubscriptionPaymentsDetailsModal.tsx
//
// Read-only details for a subscription payment.

import { C } from '@/utils/looks';
import { AdminDetailsSheet, formatDateTime, textOr } from '@/components/admin/kit';
import type { SubscriptionPaymentNormalized } from '@/databases/types';

import { formatKES, paymentBadge } from './subscriptionPaymentsConfig';
import { t } from '@/utils/i18n';

interface Props {
    item: SubscriptionPaymentNormalized | null;
    onClose: () => void;
}

export function SubscriptionPaymentsDetailsModal({ item: p, onClose }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!p}
            onClose={onClose}
            heading={t('Payment details')}
            icon="receipt-outline"
            title={p ? formatKES(p.amount) : ''}
            subtitle={textOr(p?.entity_title, t("Subscription payment"))}
            avatar={{ icon: 'receipt-outline', color: p?.status === 'SUCCESS' ? C.strong : p?.status === 'PENDING' ? C.quiet : C.quiet }}
            badges={p ? [paymentBadge(p)] : []}
            sections={[
                {
                    title: t('References'),
                    icon: 'barcode-outline',
                    fields: [
                        { label: t('Reference'), value: textOr(p?.reference_number, ''), mono: true },
                        { label: t('Mobile money reference'), value: textOr(p?.psp_reference_number, ''), mono: true },
                        { label: t('Provider reference'), value: textOr(p?.provider_reference_number, ''), mono: true },
                        { label: t('Payment ID'), value: textOr(p?.id, ''), mono: true, full: true },
                    ],
                },
                {
                    title: t('Payment'),
                    icon: 'card-outline',
                    fields: [
                        { label: t('Description'), value: textOr(p?.description, ''), full: true },
                        { label: t('Created'), value: formatDateTime(p?.created) },
                        { label: t('Updated'), value: formatDateTime(p?.updated) },
                    ],
                },
            ]}
        />
    );
}
