// components/admin/formulations/AdminFormulationDetailsModal.tsx
//
// Read-only details for a formulation (dosage form).

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { FormulationItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: FormulationItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: FormulationItem) => void;
}

export default function AdminFormulationDetailsModal({ routeItem: f, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!f}
            onClose={onClose}
            heading={t('Formulation details')}
            icon="flask-outline"
            title={textOr(f?.title, t("Untitled formulation"))}
            subtitle={t('Dosage form')}
            avatar={{ icon: 'flask-outline', label: f?.title }}
            sections={[
                { title: t('Description'), icon: 'document-text-outline', fields: [{ label: t('About this formulation'), value: textOr(f?.description, ''), full: true }] },
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: f ? formatDateHandler(f.created) : '' },
                        { label: t('Last updated'), value: f ? formatDateHandler(f.updated) : '' },
                    ],
                },
            ]}
            onEdit={f ? () => (onClose(), onOpenEditTrigger(f)) : undefined}
            editLabel={t('Edit formulation')}
        />
    );
}
