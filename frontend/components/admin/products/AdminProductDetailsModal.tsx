// components/admin/products/AdminProductDetailsModal.tsx
//
// Read-only details for a catalogue product.

import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { AdminDetailsSheet, ChipList, textOr } from '@/components/admin/kit';
import ImageWithFallback from '@/components/common/ImageWithFallback';
import { resolveImageUrl } from '@/lib/images';
import { ScrollView, View } from 'react-native';

import { isVatable, productBadges, productImage } from './productsConfig';
import type { ProductItem } from './types';
import { t as tx } from '@/utils/i18n';

interface Props {
    routeItem: ProductItem | null;
    onClose: () => void;
    theme?: any;
    formatDateHandler: (dateString: string) => string;
    onOpenEditTrigger: (item: ProductItem) => void;
}

export default function AdminProductDetailsModal({ routeItem: p, onClose, formatDateHandler, onOpenEditTrigger }: Props) {
    const images = (p?.images ?? []).map((i: any) => resolveImageUrl(i?.thumbnail || i?.image || i)).filter(Boolean) as string[];
    const allowed = p?.allowed_entities_titles?.length ? p.allowed_entities_titles : (p?.allowed_entities ?? []).map((t) => t.replace(/([a-z])([A-Z])/g, '$1 $2'));

    return (
        <AdminDetailsSheet
            visible={!!p}
            onClose={onClose}
            heading={tx('Product details')}
            icon="cube-outline"
            title={textOr(p?.title, 'Untitled product')}
            subtitle={textOr(p?.long_preparation_title || p?.preparation_title, '') || textOr(p?.manufacturer_title, '')}
            avatar={{ uri: productImage(p), label: p?.title }}
            badges={p ? productBadges(p) : []}
            stats={[
                { label: tx('Units / pack'), value: p?.units_per_pack ? String(p.units_per_pack) : '—' },
                { label: tx('Pack tag'), value: textOr(p?.pack_tag) },
                ...(TAXES_ACTIVE ? [{ label: 'VAT', value: isVatable(p) ? 'Vatable' : 'Exempt', color: isVatable(p) ? C.strong : undefined }] : []),
            ]}
            sections={[
                ...(images.length > 1
                    ? [
                        {
                            title: tx('Images'),
                            icon: 'images-outline' as const,
                            children: (
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                                    {images.map((uri) => (
                                        <View key={uri} style={{ borderRadius: 14, overflow: 'hidden' }}>
                                            <ImageWithFallback uri={uri} width={88} height={88} borderRadius={14} fallback="📦" />
                                        </View>
                                    ))}
                                </ScrollView>
                            ),
                        },
                    ]
                    : []),
                {
                    title: tx('Product'),
                    icon: 'medkit-outline',
                    fields: [
                        { label: tx('Preparation'), value: textOr(p?.long_preparation_title || p?.preparation_title, '') },
                        { label: tx('Formulation'), value: textOr(p?.formulation_title, '') },
                        { label: tx('Category'), value: textOr(p?.category_title, '') },
                        { label: tx('Manufacturer'), value: textOr(p?.manufacturer_title, '') },
                        { label: tx('Country of origin'), value: textOr(p?.country_of_origin, '') },
                        { label: tx('Barcode'), value: textOr(p?.bar_code, ''), mono: true },
                        { label: tx('Description'), value: textOr(p?.description, ''), full: true },
                    ],
                },
                {
                    title: tx('Who can stock it'),
                    icon: 'storefront-outline',
                    fields: [{ label: tx('Allowed entity types'), value: <ChipList items={allowed} empty={tx("Not restricted")} />, full: true }],
                },
                {
                    title: tx('Record'),
                    icon: 'time-outline',
                    fields: [
                        { label: tx('Created'), value: p ? formatDateHandler(p.created) : '' },
                        { label: tx('Last updated'), value: p ? formatDateHandler(p.updated) : '' },
                    ],
                },
            ]}
            onEdit={p ? () => (onClose(), onOpenEditTrigger(p)) : undefined}
            editLabel={tx('Edit product')}
        />
    );
}
