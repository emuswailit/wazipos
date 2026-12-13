// components/admin/routes/AdminRouteDetailsModal.tsx
//
// Read-only details for a route of administration.

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { DrugRouteItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: DrugRouteItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: DrugRouteItem) => void;
}

export default function AdminRouteDetailsModal({ routeItem, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    const r = routeItem;
    return (
        <AdminDetailsSheet
            visible={!!r}
            onClose={onClose}
            heading={t('Route details')}
            icon="git-branch-outline"
            title={textOr(r?.title, t("Untitled route"))}
            subtitle={t('Route of administration')}
            avatar={{ icon: 'git-branch-outline', label: r?.title }}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('How it is given'), value: textOr(r?.description, ''), full: true }] },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: r ? formatDateHandler(r.created) : '' },
                        { label: t('Last updated'), value: r ? formatDateHandler(r.updated) : '' },
                    ],
                },
            ]}
            onEdit={
                r
                    ? () => {
                        onClose();
                        onOpenEditTrigger(r);
                    }
                    : undefined
            }
            editLabel={t('Edit route')}
        />
    );
}
