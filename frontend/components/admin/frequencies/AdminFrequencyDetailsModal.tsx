// components/admin/frequencies/AdminFrequencyDetailsModal.tsx
//
// Read-only details for a dosing frequency.

import { AdminDetailsSheet, textOr } from '@/components/admin/kit';

import type { FrequencyItem } from './types';
import { t } from '@/utils/i18n';

interface Props {
    routeItem: FrequencyItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: FrequencyItem) => void;
}

export default function AdminFrequencyDetailsModal({ routeItem: f, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    return (
        <AdminDetailsSheet
            visible={!!f}
            onClose={onClose}
            heading={t('Frequency details')}
            icon="time-outline"
            title={textOr(f?.title, t("Untitled frequency"))}
            subtitle={textOr(f?.latin, 'Dosing frequency')}
            avatar={{ label: f?.abbreviation || f?.title }}
            badges={f?.abbreviation ? [{ label: f.abbreviation, tone: 'primary' }] : []}
            stats={[
                { label: t('Doses per day'), value: `${Number(f?.numerical ?? 0)}×` },
                { label: t('Prescription code'), value: textOr(f?.abbreviation) },
            ]}
            sections={[
                {
                    title: t('Dosing'),
                    icon: 'medkit-outline',
                    fields: [
                        { label: t('Latin term'), value: textOr(f?.latin, '') },
                        { label: t('Code (SIG)'), value: textOr(f?.abbreviation, '') },
                        { label: t('Description'), value: textOr(f?.description, ''), full: true },
                    ],
                },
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
            editLabel={t('Edit frequency')}
        />
    );
}
