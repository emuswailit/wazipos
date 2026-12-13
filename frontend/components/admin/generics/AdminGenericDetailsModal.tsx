// components/admin/generics/AdminGenericDetailsModal.tsx
//
// Read-only details for a generic (active ingredient).

import { AdminDetailsSheet, ChipList, textOr } from '@/components/admin/kit';

import { splitTitles } from './genericsConfig';
import type { GenericItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: GenericItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: GenericItem) => void;
}

export default function AdminGenericDetailsModal({ routeItem: g, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    const classes = splitTitles(g?.drug_class_titles);
    const subclasses = splitTitles(g?.drug_sub_class_titles);
    return (
        <AdminDetailsSheet
            visible={!!g}
            onClose={onClose}
            heading={t('Generic details')}
            icon="beaker-outline"
            title={textOr(g?.title, t("Untitled generic"))}
            subtitle={g?.synonym ? t('Also known as {synonym}', { synonym: g.synonym }) : t('Active ingredient')}
            avatar={{ label: g?.title }}
            stats={[
                { label: t('Drug classes'), value: String(classes.length) },
                { label: 'Sub-classes', value: String(subclasses.length) },
            ]}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('About this generic'), value: textOr(g?.description, ''), full: true }] },
                {
                    title: t('Classification'),
                    icon: 'layers-outline',
                    fields: [
                        { label: t('Drug classes'), value: <ChipList items={classes} empty={t("Not classified")} />, full: true },
                        { label: 'Sub-classes', value: <ChipList items={subclasses} empty="None" />, full: true },
                    ],
                },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: g ? formatDateHandler(g.created) : '' },
                        { label: t('Last updated'), value: g ? formatDateHandler(g.updated) : '' },
                    ],
                },
            ]}
            onEdit={g ? () => (onClose(), onOpenEditTrigger(g)) : undefined}
            editLabel={t('Edit generic')}
        />
    );
}
