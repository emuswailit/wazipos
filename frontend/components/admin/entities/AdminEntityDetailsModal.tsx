// components/admin/entities/AdminEntityDetailsModal.tsx
//
// Read-only details for an entity.

import { AdminDetailsSheet, ChipList, textOr } from '@/components/admin/kit';
import type { ComponentProps, ReactNode } from 'react';
import type { EntityItem } from '@/databases/types';

import { entityBadges, entityImage, entityTypeLabel } from './entitiesConfig';
import { t } from '@/utils/i18n';

interface Props {
    visible: boolean;
    onClose: () => void;
    onEdit: () => void;
    item: EntityItem | null;
    formatDateHandler: (s?: string | null) => string;
    /** Shown after Location (agents: subscription and onboarding). */
    extraSections?: ComponentProps<typeof AdminDetailsSheet>['sections'];
    /** Extra footer buttons, before Edit. */
    actions?: ReactNode;
}

const titleCase = (s?: string | null) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');

export default function AdminEntityDetailsModal({ visible, onClose, onEdit, item: e, formatDateHandler, extraSections, actions }: Props) {
    const categories = Array.isArray((e as any)?.categories_array) ? (e as any).categories_array.map((c: any) => c?.title).filter(Boolean) : [];
    const phones = [e?.phone, e?.phone1, e?.phone2, e?.phone3].filter(Boolean).map(String);
    const hasBank = !!(e?.bank_title || e?.account_number || e?.bank_code);

    return (
        <AdminDetailsSheet
            visible={visible && !!e}
            onClose={onClose}
            heading={t('Entity details')}
            icon="storefront-outline"
            title={textOr(e?.title, t("Untitled entity"))}
            subtitle={[entityTypeLabel(e?.entity_type), titleCase(e?.entity_ownership)].filter(Boolean).join(' · ')}
            avatar={{ uri: entityImage(e), label: e?.title }}
            badges={e ? entityBadges(e) : []}
            sections={[
                {
                    title: t('Contact'),
                    icon: 'call-outline',
                    fields: [
                        { label: t('Phone'), value: phones.join(', ') },
                        { label: t('Email'), value: textOr(e?.email, '') },
                        { label: t('Entity code'), value: textOr(e?.entity_code, ''), mono: true },
                    ],
                },
                {
                    title: t('Location'),
                    icon: 'location-outline',
                    fields: [
                        { label: t('Country'), value: textOr(e?.country_title || e?.country, '') },
                        { label: t('County'), value: textOr(e?.county_title || e?.county, '') },
                        { label: t('Town'), value: textOr(e?.town, '') },
                        { label: t('Road'), value: textOr(e?.road, '') },
                        { label: t('Building'), value: textOr(e?.building, ''), full: true },
                    ],
                },
                ...(extraSections ?? []),
                ...(hasBank
                    ? [
                        {
                            title: t('Bank account'),
                            icon: 'card-outline' as const,
                            fields: [
                                { label: t('Bank'), value: textOr(e?.bank_title, '') },
                                { label: t('Account number'), value: textOr(e?.account_number, ''), mono: true },
                                { label: t('Account name'), value: textOr(e?.account_name, '') },
                                { label: t('Bank code'), value: textOr(e?.bank_code, ''), mono: true },
                            ],
                        },
                    ]
                    : []),
                ...(categories.length
                    ? [{ title: t('Categories'), icon: 'pricetags-outline' as const, fields: [{ label: t('Sells'), value: <ChipList items={categories} />, full: true }] }]
                    : []),
                {
                    title: t('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: t('Created'), value: formatDateHandler(e?.created) },
                        { label: t('Last updated'), value: formatDateHandler(e?.updated) },
                    ],
                },
            ]}
            onEdit={onEdit}
            actions={actions}
            editLabel={t('Edit entity')}
        />
    );
}
