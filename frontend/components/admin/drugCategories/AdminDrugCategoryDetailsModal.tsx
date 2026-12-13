// components/admin/drugCategories/AdminDrugCategoryDetailsModal.tsx
//
// Read-only details for a drug category (body system).

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { DrugCategoryItem } from './AdminDrugCategoriesList';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: DrugCategoryItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: DrugCategoryItem) => void;
}

export default function AdminDrugCategoryDetailsModal({ routeItem: c, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!c}
            onClose={onClose}
            heading={t('Category details')}
            icon="albums-outline"
            title={textOr(c?.title, t("Untitled category"))}
            subtitle={t('Drug category · body system')}
            avatar={{ label: c?.title }}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('About this category'), value: textOr(c?.description, ''), full: true }] },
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
            editLabel={t('Edit category')}
        />
    );
}
