// components/admin/drugClasses/AdminDrugClassDetailsModal.tsx
//
// Read-only details for a drug class.

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { DrugClassItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: DrugClassItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: DrugClassItem) => void;
}

export default function AdminDrugClassDetailsModal({ routeItem: c, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!c}
            onClose={onClose}
            heading={t('Class details')}
            icon="layers-outline"
            title={textOr(c?.title, t("Untitled class"))}
            subtitle={t('Drug class')}
            avatar={{ label: c?.title }}
            badges={c?.category_title ? [{ label: c.category_title, tone: 'info', icon: 'albums-outline' }] : [{ label: t('No category'), tone: 'warning' }]}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('About this class'), value: textOr(c?.description, ''), full: true }] },
                {
                    title: t('Classification'),
                    icon: 'albums-outline',
                    fields: [{ label: t('Category'), value: textOr(c?.category_title, '') }],
                },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: c ? formatDateHandler(c.created) : '' },
                        { label: t('Last updated'), value: c ? formatDateHandler(c.updated) : '' },
                    ],
                },
            ]}
            onEdit={c ? () => (onClose(), onOpenEditTrigger(c)) : undefined}
            editLabel={t('Edit class')}
        />
    );
}
