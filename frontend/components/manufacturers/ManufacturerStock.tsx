// components/manufacturers/ManufacturerStock.tsx
//
// Manufacturer -> Stock: the lots you sell to distributors — quantity, cost (never
// shown to buyers), list price, the price after a running discount, and whether
// it's listed for distributors. Receive a new lot or edit one (a count sets the
// quantity in stock). Backend: manufacturers/staff GetStock / SaveStockLot.

import { C } from '@/utils/looks';
import ReceiveAsPicker from '@/components/common/units/ReceiveAsPicker';
import { manufacturerStaffApi, type ManufacturerLot, type StockScope } from '@/api/manufacturersApi';
import { AdminFormSheet, AdminListView, ChoiceChips, DetailsDock, ConfigDetailsSheet, formatDate, FormRow, FormSection, textOr, type AdminListConfig } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import LiveSearchAutocompletePicker from '@/components/common/LiveSearchAutocompletePicker';
import { SwitchField } from '@/components/common/SwitchField';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import * as Yup from 'yup';

import { errorText, ok } from './OrderDetailsSheet';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const UNITS = ['Carton', 'Box', 'Pack', 'Piece', 'Bottle', 'Bag', 'Strip', 'Tube', 'Sachet', 'Crate', 'Pallet'];

export const stockConfig: AdminListConfig<ManufacturerLot> = {
    title: 'Batches',
    noun: ['batch', 'batches'],
    icon: 'cube-outline',
    searchPlaceholder: 'Product, barcode or batch',
    addLabel: 'New batch',
    emptyMessage: 'Record each production batch of your products to sell it to distributors.',
    keyOf: (l) => l.id,
    titleOf: (l) => l.title,
    subtitleOf: (l) => [l.batch ? `Batch ${l.batch}` : null, l.expiry_date ? `Expires ${formatDate(l.expiry_date)}` : null].filter(Boolean).join(' · ') || null,
    avatarOf: (l) => ({ label: l.title }),
    badgesOf: (l) => [
        l.current_quantity > 0 ? { label: `${l.current_quantity} ${l.unit_of_issue}`, tone: 'success' } : { label: t('Out of stock'), tone: 'danger' },
        ...(l.is_listed === false ? [{ label: t('Not listed'), tone: 'neutral' as const }] : []),
        ...(Number(l.discount_unit_price) > 0 ? [{ label: t('On offer'), tone: 'violet' as const }] : []),
        ...(l.quantity_discount ? [{ label: t('Buy {limit_quantity} get {awarded_quantity}', { limit_quantity: l.quantity_discount.limit_quantity, awarded_quantity: l.quantity_discount.awarded_quantity }), tone: 'info' as const }] : []),
    ],
    metricOf: (l) => ({ value: formatKES(l.final_unit_price), label: `per ${l.unit_of_issue.toLowerCase()}` }),
    primaryColumn: { label: 'Product', flex: 2.2 },
    columns: [
        { key: 'qty', label: 'In stock', flex: 0.9, align: 'right', render: (l) => `${l.current_quantity} ${l.unit_of_issue}` },
        { key: 'cost', label: 'Cost', flex: 0.9, align: 'right', render: (l) => formatKES(l.unit_cost) },
        { key: 'price', label: 'Price', flex: 0.9, align: 'right', render: (l) => formatKES(l.unit_price) },
        { key: 'final', label: 'Sells at', flex: 0.9, align: 'right', render: (l) => formatKES(l.final_unit_price) },
        { key: 'batch', label: 'Batch', flex: 0.9, render: (l) => textOr(l.batch) },
        { key: 'exp', label: 'Expires', flex: 0.9, render: (l) => formatDate(l.expiry_date) },
        { key: 'listed', label: 'Listed', flex: 0.6, render: (l) => (l.is_listed === false ? 'No' : 'Yes') },
    ],
};

export default function ManufacturerStock() {
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [scope, setScope] = useState<StockScope>('ALL');
    const [rows, setRows] = useState<ManufacturerLot[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<ManufacturerLot | null>(null);
    const [editing, setEditing] = useState<ManufacturerLot | 'new' | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await manufacturerStaffApi.stock(scope);
            if (ok(res)) {
                setRows(res.data.stock ?? []);
                setLoadError(null);
            } else setLoadError(errorText(res, t("Could not load stock.")));
        } finally {
            setRefreshing(false);
        }
    }, [scope]);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const items = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? rows.filter((l) => `${l.title} ${l.bar_code ?? ''} ${l.batch ?? ''}`.toLowerCase().includes(q)) : rows;
    }, [rows, query]);
    const value = rows.reduce((s, l) => s + Number(l.unit_cost || 0) * l.current_quantity, 0);

    return (
        <>
            <DetailsDock placeholder={t('Pick a batch to see it.')} pane={<ConfigDetailsSheet config={stockConfig} item={viewing} heading={t('Production batch')} onClose={() => setViewing(null)} onEdit={(l) => { setViewing(null); setEditing(l); }} />}>
                <AdminListView<ManufacturerLot, StockScope>
                    variant={isLarge ? 'web' : 'mobile'}
                    config={stockConfig}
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
                    onEditItem={(l) => setEditing(l)}
                    stats={[
                        { label: t('Batches'), value: rows.length.toLocaleString() },
                        { label: t('In stock'), value: rows.filter((l) => l.current_quantity > 0).length.toLocaleString(), color: C.strong },
                        { label: t('Out of stock'), value: rows.filter((l) => l.current_quantity <= 0).length.toLocaleString(), color: C.danger },
                        { label: t('Stock value (cost)'), value: formatKES(value) },
                    ]}
                    filters={{
                        options: [
                            { key: 'ALL', label: t('All'), icon: 'apps-outline' },
                            { key: 'IN_STOCK', label: t('In stock'), icon: 'checkmark-circle-outline' },
                            { key: 'OUT_OF_STOCK', label: t('Out of stock'), icon: 'alert-circle-outline' },
                            { key: 'UNLISTED', label: t('Not listed'), icon: 'eye-off-outline' },
                            { key: 'EXPIRING', label: t('Expiring (90 days)'), icon: 'time-outline' },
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
            <LotSheet lot={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
        </>
    );
}

function LotSheet({ lot, onClose, onSaved }: { lot: ManufacturerLot | 'new' | null; onClose: () => void; onSaved: () => void }) {
    const { theme, isDarkMode } = useAuth();
    const existing = lot && lot !== 'new' ? lot : null;
    const [products, setProducts] = useState<{ id: string; title: string }[]>([]);
    const [searching, setSearching] = useState(false);
    // Each product's unit ladder (backend products/ladder.py), for "Received as".
    const [unitsById, setUnitsById] = useState<Record<string, any>>({});
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const draft = useRef(`lot-${Date.now()}`);

    const onSearch = useCallback(async (q: string) => {
        if (q.trim().length < 2) return;
        setSearching(true);
        try {
            const res: any = await manufacturerStaffApi.searchProducts(q.trim());
            if (ok(res)) {
                const found = res.data.products ?? [];
                setProducts(found.map((p: any) => ({ id: p.id, title: p.bar_code ? `${p.title} · ${p.bar_code}` : p.title })));
                setUnitsById((prev) => ({ ...prev, ...Object.fromEntries(found.map((p: any) => [p.id, p.units ?? null])) }));
            }
        } finally {
            setSearching(false);
        }
    }, []);

    return (
        <Formik
            key={existing?.id ?? (lot ? 'new' : 'closed')}
            initialValues={{
                product: existing?.product ?? '',
                unit_code: '',
                received: '',
                current: existing ? String(existing.current_quantity) : '',
                unit: existing?.unit_of_issue ?? 'Carton',
                buying: existing ? String(Number(existing.unit_cost)) : '',
                selling: existing ? String(Number(existing.unit_price)) : '',
                batch: existing?.batch ?? '',
                manufactured: existing?.manufacture_date ?? '',
                expiry: existing?.expiry_date ?? '',
                packs: existing ? String(existing.packs_per_unit ?? 1) : '1',
                moq: existing ? String(existing.minimum_order_quantity ?? 1) : '1',
                listed: existing ? existing.is_listed !== false : true,
            }}
            validationSchema={Yup.object({
                product: existing ? Yup.string() : Yup.string().required(t("Pick one of your products")),
                batch: Yup.string().trim().required(t("Enter the batch number")),
                received: existing ? Yup.string() : Yup.number().typeError('Enter a number').integer().min(1, t("At least 1")).required(t("How many came in?")),
                buying: Yup.number().typeError(t("Enter an amount")).min(0).required(t("Cost per unit")),
                selling: Yup.number().typeError(t("Enter an amount")).moreThan(0, 'Above 0').required(t("Price per unit")),
            })}
            onSubmit={async (v) => {
                setSaving(true);
                setError(null);
                try {
                    const res: any = await manufacturerStaffApi.saveLot({
                        ...(existing ? { lot: existing.id, current_quantity: v.current } : { product: v.product, ...(v.unit_code ? { unit_code: v.unit_code } : {}), produced_quantity: v.received, draft_id: draft.current }),
                        unit_of_issue: v.unit,
                        unit_cost: v.buying,
                        unit_price: v.selling,
                        batch: v.batch.trim(),
                        manufacture_date: v.manufactured ? v.manufactured.slice(0, 10) : '',
                        expiry_date: v.expiry ? v.expiry.slice(0, 10) : '',
                        is_listed: v.listed,
                        packs_per_unit: v.packs || '1',
                        minimum_order_quantity: v.moq || '1',
                    });
                    if (ok(res)) {
                        draft.current = `lot-${Date.now()}`;
                        onSaved();
                    } else setError(errorText(res, t("Could not save the stock.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => (
                <AdminFormSheet visible={!!lot} onClose={onClose} title={existing ? t('Edit · {title}', { title: existing.title }) : t('New production batch')} icon="cube-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={600}>
                    {!existing ? (
                        <FormSection title={t('Product')} zIndex={20}>
                            <LiveSearchAutocompletePicker name="product" label={t('Product')} options={products} theme={theme} isDarkMode={isDarkMode} loading={searching} placeholder={t('Type the product name or barcode…')} loadingPlaceholder={t('Searching…')} noMatchText={t('No products found.')} emptyText={t('Type at least 2 letters.')} onSearch={(q) => void onSearch(q)} />
                            <ReceiveAsPicker
                                product={{ units: unitsById[f.values.product] }}
                                value={f.values.unit_code}
                                onChange={(code) => f.setFieldValue('unit_code', code)}
                                quantity={f.values.received}
                            />
                        </FormSection>
                    ) : null}
                    <FormSection title={t('Quantity')}>
                        <FormRow>
                            {existing ? <CustomTextField name="current" label={t('In stock now (count)')} keyboardType="number-pad" /> : <CustomTextField name="received" label={t('Quantity produced')} required keyboardType="number-pad" />}
                        </FormRow>
                        {/* Made in a unit of the product's ladder: the batch is sold by it (the server sets unit and packs). */}
                        {f.values.unit_code && !existing ? null : <ChoiceChips<string> label={t('Sold by the')} options={UNITS.map((u) => ({ value: u, label: u }))} value={f.values.unit} onChange={(u) => f.setFieldValue('unit', u)} />}
                        <FormRow>
                            {f.values.unit_code && !existing ? null : <CustomTextField name="packs" label={t('Packs per {unit}', { unit: String(f.values.unit).toLowerCase() })} keyboardType="number-pad" hint={t('How many of the product\'s packs one unit holds (1 if sold by the pack).')} />}
                            <CustomTextField name="moq" label={t('Minimum order')} keyboardType="number-pad" />
                        </FormRow>
                    </FormSection>
                    <FormSection title={t('Prices (per unit)')} hint={t('Cost is never shown to distributors. Price discounts lower the selling price for a period.')}>
                        <FormRow>
                            <CustomTextField name="buying" label={t('Production cost (KES)')} required keyboardType="decimal-pad" />
                            <CustomTextField name="selling" label={t('Selling price (KES)')} required keyboardType="decimal-pad" />
                        </FormRow>
                    </FormSection>
                    <FormSection title={t('Batch')} hint={t('Medicines need an expiry date.')}>
                        <CustomTextField name="batch" label={t('Batch number')} required autoCapitalize="characters" />
                        <FormRow>
                            <DateField name="manufactured" label={t('Manufactured')} />
                            <DateField name="expiry" label={t('Expires')} />
                        </FormRow>
                    </FormSection>
                    <FormSection title={t('Listing')}>
                        <SwitchField name="listed" label={t('Listed for distributors')} hint={t('Unlisted lots are kept out of distributors\' catalogues.')} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}
