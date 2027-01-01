// components/admin/subscriptions/SubscriptionDetailsModal.tsx
//
// Read-only details for a subscription.

import { C } from '@/utils/looks';
import { AdminDetailsSheet, formatDate, textOr } from '@/components/admin/kit';
import type { SubscriptionNormalized } from '@/databases/types';

import { daysLeft, subscriptionBadges } from './subscriptionsConfig';
import { t } from '@/utils/i18n';

interface Props {
    item: SubscriptionNormalized | null;
    onClose: () => void;
}

export function SubscriptionDetailsModal({ item: s, onClose }: Props) {
    const left = s ? daysLeft(s) : null;
    return (
        <AdminDetailsSheet
            visible={!!s}
            onClose={onClose}
            heading={t('Subscription details')}
            icon="card-outline"
            title={textOr(s?.entity_title, 'Subscription')}
            subtitle={textOr(s?.type, 'Plan')}
            avatar={{ icon: 'card-outline', color: s?.isActive ? C.strong : C.quiet }}
            badges={s ? subscriptionBadges(s) : []}
            stats={[
                { label: t('Duration'), value: `${s?.months ?? 0} ${s?.months === 1 ? 'month' : 'months'}` },
                { label: s?.isActive ? t('Days left') : t('Status'), value: s?.isActive ? String(Math.max(0, left ?? 0)) : 'Expired', color: s?.isActive && left !== null && left <= 7 ? C.quiet : undefined },
            ]}
            sections={[
                {
                    title: t('Period'),
                    icon: 'calendar-outline',
                    fields: [
                        { label: t('Starts'), value: formatDate(s?.startDate) },
                        { label: t('Ends'), value: formatDate(s?.endDate) },
                        { label: t('Created'), value: formatDate(s?.created) },
                    ],
                },
            ]}
        />
    );
}
