// components/admin/drugSubClasses/AdminDrugSubClassDetailsModal.tsx
//
// Read-only details for a drug sub-class.

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { DrugSubClassItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: DrugSubClassItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: DrugSubClassItem) => void;
}

export default function AdminDrugSubClassDetailsModal({ routeItem: c, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!c}
            onClose={onClose}
            heading={t('Sub-class details')}
            icon="git-network-outline"
            title={textOr(c?.title, t("Untitled sub-class"))}
            subtitle={t('Drug sub-class')}
            avatar={{ label: c?.title }}
            badges={c?.drug_class_title ? [{ label: c.drug_class_title, tone: 'info', icon: 'layers-outline' }] : [{ label: t('No class'), tone: 'warning' }]}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('About this sub-class'), value: textOr(c?.description, ''), full: true }] },
                { title: t('Classification'), icon: 'layers-outline', fields: [{ label: t('Drug class'), value: textOr(c?.drug_class_title, '') }] },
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
            editLabel={t('Edit sub-class')}
        />
    );
}
