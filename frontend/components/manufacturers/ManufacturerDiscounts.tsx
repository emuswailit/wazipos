// components/manufacturers/ManufacturerDiscounts.tsx
//
// Manufacturer -> Discounts for distributors:
//   Price   a lower price on a lot for a period (offer price, or percent off; never below cost)
//   Quantity buy N, get M free (repeats: buy 2N, get 2M)
// Running discounts are applied by the server when distributors order.
// Backend: manufacturers/staff GetDiscounts / SavePriceDiscount / SaveQuantityDiscount.

import { C } from '@/utils/looks';
import { manufacturerStaffApi, type Discount, type ManufacturerLot } from '@/api/manufacturersApi';
import { AdminFormSheet, AdminListView, formatDate, FormRow, FormSection, SegmentedControl, type AdminListConfig } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { SwitchField } from '@/components/common/SwitchField';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useMemo, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import * as Yup from 'yup';

import { errorText, ok } from './OrderDetailsSheet';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
type Kind = 'PRICE' | 'QUANTITY';

const config = (kind: Kind): AdminListConfig<Discount> => ({
    title: kind === 'PRICE' ? t('Price discounts') : t('Quantity discounts'),
    noun: ['discount', 'discounts'],
    icon: 'pricetag-outline',
    searchPlaceholder: t('Search title or product…'),
    addLabel: t('Add discount'),
    emptyMessage: kind === 'PRICE' ? t('Offer a lower price on a lot for a period.') : t('Give free units when distributors buy a set quantity.'),
    keyOf: (d) => d.id,
    titleOf: (d) => d.title,
    subtitleOf: (d) => `${d.product_title} · ${formatDate(d.start)} – ${formatDate(d.end)}`,
    avatarOf: (d) => ({ label: d.product_title }),
    badgesOf: (d) => [d.running ? { label: t('Running'), tone: 'success' } : d.is_active ? { label: t('Scheduled / ended'), tone: 'neutral' } : { label: t('Off'), tone: 'neutral' }],
    metricOf: (d) => (kind === 'PRICE' ? { value: formatKES(d.offer_price), label: `was ${formatKES(d.normal_price)}` } : { value: `${d.limit_quantity}+${d.awarded_quantity}`, label: t('buy + free') }),
    primaryColumn: { label: t('Discount'), flex: 1.6 },
    columns: [
        { key: 'product', label: t('Product'), flex: 1.8, render: (d) => d.product_title },
        kind === 'PRICE'
            ? { key: 'offer', label: t('Offer'), flex: 1.2, render: (d) => t("{value} (was {value2})", { value: formatKES(d.offer_price), value2: formatKES(d.normal_price) }) }
            : { key: 'deal', label: t('Deal'), flex: 1.2, render: (d) => t("Buy {limit_quantity}, get {awarded_quantity} free", { limit_quantity: d.limit_quantity, awarded_quantity: d.awarded_quantity }) },
        { key: 'dates', label: t('Runs'), flex: 1.5, render: (d) => `${formatDate(d.start)} – ${formatDate(d.end)}` },
        { key: 'state', label: t('State'), flex: 0.8, render: (d) => (d.running ? 'Running' : d.is_active ? 'Not now' : 'Off') },
    ],
});

export default function ManufacturerDiscounts() {
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [kind, setKind] = useState<Kind>('PRICE');
    const [rows, setRows] = useState<Discount[]>([]);
    const [lots, setLots] = useState<ManufacturerLot[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState<Discount | 'new' | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [d, s]: any[] = await Promise.all([manufacturerStaffApi.discounts(kind), manufacturerStaffApi.stock('ALL')]);
            if (ok(d)) {
                setRows(d.data.discounts ?? []);
                setLoadError(null);
            } else setLoadError(errorText(d, t("Could not load discounts.")));
            if (ok(s)) setLots(s.data.stock ?? []);
        } finally {
            setRefreshing(false);
        }
    }, [kind]);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const items = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? rows.filter((d) => `${d.title} ${d.product_title}`.toLowerCase().includes(q)) : rows;
    }, [rows, query]);

    return (
        <>
            <AdminListView<Discount, string>
                variant={isLarge ? 'web' : 'mobile'}
                config={config(kind)}
                query={query}
                setQuery={setQuery}
                onRefresh={load}
                refreshing={refreshing}
                sourceLabel={loadError ? t('Not loaded') : t('Server')}
                sourceTone={loadError ? 'none' : 'server'}
                error={loadError}
                header={<View style={{ marginBottom: 8 }}><SegmentedControl<Kind> value={kind} onChange={setKind} options={[{ key: 'PRICE', label: t('Price') }, { key: 'QUANTITY', label: t('Quantity (free units)') }]} /></View>}
                items={items}
                allItems={items}
                onOpenCreate={() => setEditing('new')}
                onPressItem={(d) => setEditing(d)}
                onEditItem={(d) => setEditing(d)}
                stats={[
                    { label: t('Discounts'), value: rows.length.toLocaleString() },
                    { label: t('Running'), value: rows.filter((d) => d.running).length.toLocaleString(), color: C.strong },
                ]}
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
            <DiscountSheet kind={kind} discount={editing} lots={lots} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
        </>
    );
}

function DiscountSheet({ kind, discount, lots, onClose, onSaved }: { kind: Kind; discount: Discount | 'new' | null; lots: ManufacturerLot[]; onClose: () => void; onSaved: () => void }) {
    const { theme, isDarkMode } = useAuth();
    const existing = discount && discount !== 'new' ? discount : null;
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const lotOptions = lots.map((l) => ({ id: l.id, title: `${l.title}${l.batch ? ` · ${l.batch}` : ''} · ${formatKES(l.unit_price)}` }));

    return (
        <Formik
            key={`${kind}-${existing?.id ?? (discount ? 'new' : 'closed')}`}
            initialValues={{
                lot: existing?.lot ?? '',
                title: existing?.title ?? '',
                offer_price: existing?.offer_price ? String(Number(existing.offer_price)) : '',
                percent: existing?.percent && Number(existing.percent) ? String(Number(existing.percent)) : '',
                limit_quantity: existing?.limit_quantity ? String(existing.limit_quantity) : '',
                awarded_quantity: existing?.awarded_quantity ? String(existing.awarded_quantity) : '',
                start: existing?.start ?? '',
                end: existing?.end ?? '',
                is_active: existing ? existing.is_active : true,
            }}
            validationSchema={Yup.object({
                lot: existing ? Yup.string() : Yup.string().required(t("Pick the stock lot")),
                title: Yup.string().trim().required(t("Give it a title")),
                start: Yup.string().required('Start date'),
                end: Yup.string().required('End date'),
                ...(kind === 'QUANTITY'
                    ? {
                        limit_quantity: Yup.number().typeError('Enter a number').integer().min(1).required(t("Buy how many?")),
                        awarded_quantity: Yup.number().typeError('Enter a number').integer().min(1).required(t("How many free?")),
                    }
                    : {}),
            })}
            onSubmit={async (v) => {
                setSaving(true);
                setError(null);
                try {
                    const base = { ...(existing ? { discount: existing.id } : { lot: v.lot }), title: v.title.trim(), start: v.start.slice(0, 10), end: v.end.slice(0, 10), is_active: v.is_active };
                    const res: any = kind === 'PRICE'
                        ? await manufacturerStaffApi.savePriceDiscount({ ...base, offer_price: v.offer_price || 0, percent: v.percent || 0 })
                        : await manufacturerStaffApi.saveQuantityDiscount({ ...base, limit_quantity: v.limit_quantity, awarded_quantity: v.awarded_quantity });
                    if (ok(res)) onSaved();
                    else setError(errorText(res, t("Could not save the discount.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => (
                <AdminFormSheet visible={!!discount} onClose={onClose} title={existing ? t('Edit discount') : kind === 'PRICE' ? t('New price discount') : t('New quantity discount')} icon="pricetag-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={560}>
                    <FormSection title={t('Discount')} zIndex={20}>
                        {!existing ? <CustomAutocompletePicker name="lot" label={t('Stock lot')} options={lotOptions} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick a lot…')} /> : null}
                        <CustomTextField name="title" label={t('Title')} required placeholder={kind === 'PRICE' ? t('e.g. December offer') : t('e.g. Buy 10 get 1')} />
                    </FormSection>
                    {kind === 'PRICE' ? (
                        <FormSection title={t('Offer')} hint={t('Enter an offer price, or a percent off the list price. Never below the lot\'s cost.')}>
                            <FormRow>
                                <CustomTextField name="offer_price" label={t('Offer price (KES)')} keyboardType="decimal-pad" />
                                <CustomTextField name="percent" label={t('Or percent off')} keyboardType="decimal-pad" />
                            </FormRow>
                        </FormSection>
                    ) : (
                        <FormSection title={t('Deal')} hint={t('Repeats: buying twice the quantity gives twice the free units.')}>
                            <FormRow>
                                <CustomTextField name="limit_quantity" label={t('Buy')} required keyboardType="number-pad" />
                                <CustomTextField name="awarded_quantity" label={t('Get free')} required keyboardType="number-pad" />
                            </FormRow>
                        </FormSection>
                    )}
                    <FormSection title={t('Runs')}>
                        <FormRow>
                            <DateField name="start" label={t('From')} required />
                            <DateField name="end" label={t('Until')} required />
                        </FormRow>
                        <SwitchField name="is_active" label={t('On')} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}
