// components/manufacturers/ManufacturerProducts.tsx
//
// Manufacturer -> Products: your product master, the source of everything sold on
// WaziPOS. Each product (name, barcode, category, pack size, unit / pack weight and
// size, VAT, and for pharmaceutical manufacturers the drug preparation) is what every
// distributor, wholesaler, retailer, restaurant and hotel stocks. Weights matter:
// deliveries are planned and priced from them. Each row also shows how far the
// product has reached: how many distributors, wholesalers and retailers stock it now.
// Backend: manufacturers/staff GetMyProducts / SaveProduct.

import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { manufacturerStaffApi, type ManufacturerProduct, type ProductScope } from '@/api/manufacturersApi';
import { AdminFormSheet, AdminListView, ConfigDetailsSheet, DetailsDock, FormRow, FormSection, textOr, type AdminListConfig } from '@/components/admin/kit';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import LiveSearchAutocompletePicker from '@/components/common/LiveSearchAutocompletePicker';
import { SwitchField } from '@/components/common/SwitchField';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import * as Yup from 'yup';

import { errorText, ok } from './OrderDetailsSheet';
import UnitLadderFields, { ladderInitialValues, ladderPayload } from '@/components/common/units/UnitLadderFields';
import VariantGridFields from '@/components/common/variants/VariantGridFields';
import { SelectDropdown } from '@/components/common/SelectDropdown';


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';

/** Products' VAT classes (KRA eTIMS codes). Sellers that are not VAT-registered never charge VAT, whatever the class. */
const VAT_CLASS_OPTIONS = [
    { value: 'B', label: 'Standard rate VAT (16%)' },
    { value: 'E', label: 'Reduced rate VAT (8%): fuel' },
    { value: 'C', label: 'Zero-rated (0%)' },
    { value: 'A', label: 'Exempt from VAT' },
];
const kg = (v: string | null | undefined) => (v ? t("{value} kg", { value: Number(v).toLocaleString() }) : '—');

export const productsConfig: AdminListConfig<ManufacturerProduct> = {
    title: 'Products',
    noun: ['product', 'products'],
    icon: 'pricetags-outline',
    searchPlaceholder: 'Name or barcode',
    addLabel: 'New product',
    emptyMessage: 'Add the products you make. Every business on WaziPOS stocks them from your master.',
    keyOf: (p) => p.id,
    titleOf: (p) => p.title,
    subtitleOf: (p) => [p.packaging, p.units_per_pack ? `${p.units_per_pack} per pack` : null, p.category_title].filter(Boolean).join(' · ') || null,
    avatarOf: (p) => ({ label: p.title }),
    badgesOf: (p) => [
        p.active ? { label: t('Active'), tone: 'success' } : { label: t('Inactive'), tone: 'neutral' },
        ...(p.weight_captured ? [] : [{ label: t('Weight missing'), tone: 'warning' as const }]),
        ...(p.preparation ? [{ label: t('Medicine'), tone: 'violet' as const }] : []),
        ...(p.batches ? [{ label: t('{batches} batch(es) in stock', { batches: p.batches }), tone: 'info' as const }] : []),
    ],
    metricOf: (p) => ({ value: String(p.reach.distributors + p.reach.wholesalers + p.reach.retailers), label: t('stocking it') }),
    primaryColumn: { label: 'Product', flex: 2.2 },
    columns: [
        { key: 'code', label: 'Barcode', flex: 1, render: (p) => textOr(p.bar_code) },
        { key: 'pack', label: 'Per pack', flex: 0.6, align: 'right', render: (p) => String(p.units_per_pack ?? '—') },
        { key: 'weight', label: 'Unit weight', flex: 0.8, align: 'right', render: (p) => kg(p.weight_kg) },
        { key: 'stock', label: 'In stock', flex: 0.8, align: 'right', render: (p) => p.units_in_stock.toLocaleString() },
        { key: 'dist', label: 'Distributors', flex: 0.8, align: 'right', render: (p) => String(p.reach.distributors) },
        { key: 'whole', label: 'Wholesalers', flex: 0.8, align: 'right', render: (p) => String(p.reach.wholesalers) },
        { key: 'retail', label: 'Retailers', flex: 0.8, align: 'right', render: (p) => String(p.reach.retailers) },
    ],
};


const SIZE_SCALE_OPTIONS_M = [
    { value: '', label: 'No sizes / colours' },
    { value: 'CLOTHING', label: 'Clothing XS–XXXL' },
    { value: 'SHOES_EU', label: 'Shoes EU 35–47' },
    { value: 'WAIST', label: 'Waist 28–42' },
    { value: 'KIDS', label: 'Kids' },
    { value: 'ONE_SIZE', label: 'One size (colours only)' },
    { value: 'CUSTOM', label: 'Custom sizes' },
];

export default function ManufacturerProducts() {
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [scope, setScope] = useState<ProductScope>('ALL');
    const [rows, setRows] = useState<ManufacturerProduct[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<ManufacturerProduct | null>(null);
    const [editing, setEditing] = useState<ManufacturerProduct | 'new' | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await manufacturerStaffApi.products(scope);
            if (ok(res)) {
                setRows(res.data.products ?? []);
                setLoadError(null);
            } else setLoadError(errorText(res, t("Could not load your products.")));
        } finally {
            setRefreshing(false);
        }
    }, [scope]);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const items = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? rows.filter((p) => `${p.title} ${p.bar_code ?? ''} ${p.packaging}`.toLowerCase().includes(q)) : rows;
    }, [rows, query]);

    return (
        <>
            <DetailsDock placeholder={t('Pick a product to see it.')} pane={<ConfigDetailsSheet config={productsConfig} item={viewing} heading={t('Product')} onClose={() => setViewing(null)} onEdit={(p) => { setViewing(null); setEditing(p); }} />}>
                <AdminListView<ManufacturerProduct, ProductScope>
                    variant={isLarge ? 'web' : 'mobile'}
                    config={productsConfig}
                    query={query}
                    setQuery={setQuery}
                    onRefresh={load}
                    refreshing={refreshing}
                    sourceLabel={loadError ? t('Not loaded') : t('Server')}
                    sourceTone={loadError ? 'none' : 'server'}
                    error={loadError}
                    items={items}
                    allItems={items}
                    onOpenCreate={() => setEditing('new')}
                    onPressItem={setViewing}
                    onEditItem={(p) => setEditing(p)}
                    stats={[
                        { label: t('Products'), value: rows.length.toLocaleString() },
                        { label: t('Weight missing'), value: rows.filter((p) => !p.weight_captured).length.toLocaleString(), color: C.quiet },
                        { label: t('Distributors stocking'), value: Math.max(0, ...rows.map((p) => p.reach.distributors)).toLocaleString() },
                        { label: t('Retailers stocking'), value: Math.max(0, ...rows.map((p) => p.reach.retailers)).toLocaleString(), color: C.strong },
                    ]}
                    filters={{
                        options: [
                            { key: 'ALL', label: t('All'), icon: 'apps-outline' },
                            { key: 'ACTIVE', label: t('Active'), icon: 'checkmark-circle-outline' },
                            { key: 'INACTIVE', label: t('Inactive'), icon: 'pause-circle-outline' },
                            { key: 'NO_WEIGHT', label: t('Weight missing'), icon: 'scale-outline' },
                        ],
                        value: scope,
                        onChange: setScope,
                        allKey: 'ALL',
                    }}
                    page={1}
                    pageSize={100 as any}
                    totalItems={items.length}
                    totalPages={1}
                    pageStart={0}
                    pageEnd={items.length}
                    onPrev={() => {}}
                    onNext={() => {}}
                    onPageSizeChange={() => {}}
                />
            </DetailsDock>
            <ProductSheet product={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
        </>
    );
}

function ProductSheet({ product, onClose, onSaved }: { product: ManufacturerProduct | 'new' | null; onClose: () => void; onSaved: () => void }) {
    const { theme, isDarkMode } = useAuth();
    const p = product && product !== 'new' ? product : null;
    const [lookups, setLookups] = useState<{ categories: { id: string; title: string }[]; sub_categories: { id: string; title: string; category: string | null }[]; pharmaceutical: boolean } | null>(null);
    const [preps, setPreps] = useState<{ id: string; title: string }[]>([]);
    const [searching, setSearching] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!product || lookups) return;
        manufacturerStaffApi.productLookups().then((res: any) => ok(res) && setLookups(res.data.data));
    }, [product, lookups]);
    const searchPreps = useCallback(async (q: string) => {
        if (q.trim().length < 2) return;
        setSearching(true);
        try {
            const res: any = await manufacturerStaffApi.searchPreparations(q.trim());
            if (ok(res)) setPreps(res.data.preparations ?? []);
        } finally {
            setSearching(false);
        }
    }, []);

    return (
        <Formik
            key={p?.id ?? (product ? 'new' : 'closed')}
            initialValues={{
                title: p?.title ?? '',
                packaging: p?.packaging ?? '',
                bar_code: p?.bar_code ?? '',
                category: p?.category ?? '',
                sub_category: p?.sub_category ?? '',
                units_per_pack: p?.units_per_pack ? String(p.units_per_pack) : '1',
                weight_kg: p?.weight_captured ? String(Number(p.weight_kg)) : '',
                pack_weight_kg: p?.pack_weight_kg ? String(Number(p.pack_weight_kg)) : '',
                length_cm: p?.length_cm ? String(Number(p.length_cm)) : '',
                width_cm: p?.width_cm ? String(Number(p.width_cm)) : '',
                height_cm: p?.height_cm ? String(Number(p.height_cm)) : '',
                description: p?.description ?? '',
                preparation: p?.preparation ?? '',
                is_vatable: p ? p.is_vatable : true,
                // VAT class every seller uses (backend core/tax.py): B 16%, E 8%, C zero-rated, A exempt.
                tax_code: (p as any)?.tax_code ?? 'B',
                etims_item_class_code: (p as any)?.etims_item_class_code ?? '',
                is_pom: p ? p.is_pom : false,
                active: p ? p.active : true,
                // Sizes / colours (products/variants.py): added on save; existing ones are kept.
                size_scale: (p as any)?.size_scale ?? '',
                ...ladderInitialValues(p),
                sizes: [] as string[],
                colors: [] as { name: string; hex: string }[],
            }}
            validationSchema={Yup.object({
                title: Yup.string().trim().required(t("Name the product")),
                category: Yup.string().required(t("Pick the category")),
                units_per_pack: Yup.number().typeError(t("A number")).integer().min(1, t("At least 1")).required('Units per pack'),
                weight_kg: Yup.number().typeError('Enter kg').moreThan(0, 'Above 0').required('Weight of one unit (kg)'),
                pack_weight_kg: Yup.number().typeError('Enter kg').moreThan(0).nullable(),
            })}
            onSubmit={async (v) => {
                setSaving(true);
                setError(null);
                try {
                    const res: any = await manufacturerStaffApi.saveProduct({
                        ...(p ? { product: p.id } : {}),
                        title: v.title.trim(),
                        packaging: v.packaging.trim(),
                        bar_code: v.bar_code.trim(),
                        category: v.category,
                        sub_category: v.sub_category || '',
                        units_per_pack: v.units_per_pack,
                        weight_kg: v.weight_kg,
                        pack_weight_kg: v.pack_weight_kg,
                        length_cm: v.length_cm,
                        width_cm: v.width_cm,
                        height_cm: v.height_cm,
                        description: v.description,
                        ...(lookups?.pharmaceutical ? { preparation: v.preparation || '', is_pom: v.is_pom } : {}),
                        is_vatable: v.tax_code === 'B' || v.tax_code === 'E',
                        tax_code: v.tax_code,
                        etims_item_class_code: v.etims_item_class_code.trim(),
                        active: v.active,
                        size_scale: v.size_scale || '',
                        ...ladderPayload(v),
                        ...(v.sizes.length ? { sizes: v.sizes } : {}),
                        ...(v.colors.length ? { colors: v.colors } : {}),
                    } as any);
                    if (ok(res)) onSaved();
                    else setError(errorText(res, t("Could not save the product.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => {
                const subs = (lookups?.sub_categories ?? []).filter((s) => !f.values.category || s.category === f.values.category);
                return (
                    <AdminFormSheet visible={!!product} onClose={onClose} title={p ? t('Edit · {title}', { title: p.title }) : t('New product')} icon="pricetags-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={640}>
                        <FormSection title={t('Product')} zIndex={30}>
                            <CustomTextField name="title" label={t('Name')} required placeholder={t('e.g. Maize flour 2 kg')} />
                            <FormRow>
                                <CustomTextField name="packaging" label={t('Packaging')} placeholder={t('e.g. Paper bag, 500 ml bottle')} />
                                <CustomTextField name="bar_code" label={t('Barcode')} placeholder={t('Scan or type')} />
                            </FormRow>
                            <FormRow zIndex={30}>
                                <CustomAutocompletePicker name="category" label={t('Category')} options={lookups?.categories ?? []} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick a category…')} loading={!lookups} initialTitle={p?.category_title ?? undefined} />
                                <CustomAutocompletePicker name="sub_category" label={t('Sub-category (optional)')} options={subs} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick…')} initialTitle={p?.sub_category_title ?? undefined} />
                            </FormRow>
                            <CustomTextField name="description" label={t('Description')} multiline />
                        </FormSection>
                        {lookups?.pharmaceutical ? (
                            <FormSection title={t('Medicine')} hint={t('Medicines can only be stocked by pharmaceutical businesses, and every batch needs an expiry date.')} zIndex={20}>
                                <LiveSearchAutocompletePicker name="preparation" label={t('Drug preparation (leave empty if not a medicine)')} options={preps} theme={theme} isDarkMode={isDarkMode} loading={searching} placeholder={t('Type the preparation…')} loadingPlaceholder={t('Searching…')} noMatchText={t('No preparations found.')} emptyText={t('Type at least 2 letters.')} onSearch={(q) => void searchPreps(q)} initialTitle={p?.preparation_title ?? undefined} />
                                <SwitchField name="is_pom" label={t('Prescription only (POM)')} />
                            </FormSection>
                        ) : null}
                        <FormSection title={t('Pack and weight')} hint={t('Every order is weighed from these to plan and price its delivery. Weigh one unit as sold loose; the pack weight includes packaging (blank = unit weight × units per pack).')}>
                            <FormRow>
                                <CustomTextField name="units_per_pack" label={t('Units per pack')} required keyboardType="number-pad" />
                                <CustomTextField name="weight_kg" label={t('Weight of one unit (kg)')} required keyboardType="decimal-pad" placeholder="e.g. 0.25" />
                                <CustomTextField name="pack_weight_kg" label={t('Pack weight (kg)')} keyboardType="decimal-pad" />
                            </FormRow>
                            <FormRow>
                                <CustomTextField name="length_cm" label={t('Length (cm)')} keyboardType="decimal-pad" />
                                <CustomTextField name="width_cm" label={t('Width (cm)')} keyboardType="decimal-pad" />
                                <CustomTextField name="height_cm" label={t('Height (cm)')} keyboardType="decimal-pad" />
                            </FormRow>
                        </FormSection>
                        <FormSection title={t('Units')} hint={t('How it is counted, bought and sold everywhere: e.g. tot → bottle → carton, kg → bag, tablet → strip → box.')} zIndex={12}>
                            <UnitLadderFields />
                        </FormSection>
                        <FormSection title={t('Sizes & colours')} hint={t('Clothes, shoes, bags: pick how it is sized, then its sizes and colours. Each size / colour gets its own batches and price (Sizes & colours).')} zIndex={10}>
                            <SelectDropdown name="size_scale" label={t('Sized as')} options={SIZE_SCALE_OPTIONS_M} placeholder={t('No sizes / colours')} />
                            <VariantGridFields />
                        </FormSection>
                        <FormSection title={t('Selling')}>
                            {/* VAT class and KRA item code: hidden while WaziPOS is silent on taxes (utils/taxes.ts). */}
                            {TAXES_ACTIVE ? (
                                <>
                                    <SelectDropdown
                                        name="tax_code"
                                        label={t('VAT class')}
                                        options={VAT_CLASS_OPTIONS}
                                        placeholder={t('Pick the VAT class')}
                                    />
                                    <CustomTextField
                                        name="etims_item_class_code"
                                        label={t('KRA item classification code (optional)')}
                                        placeholder={t('For eTIMS, when you have it')}
                                    />
                                </>
                            ) : null}
                            <SwitchField name="active" label={t('Active')} hint={t('Inactive products can\'t be sold in new batches or orders.')} />
                        </FormSection>
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}
