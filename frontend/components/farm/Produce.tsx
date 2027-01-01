// components/farm/Produce.tsx — what the farm sells: stock, price, listing on the market (shoppers
// find it from the home page search, e.g. "eggs"), harvests in, and sales. Selling reuses the shops:
// shop orders (delivery, escrow, payouts) and the point of sale at the farm gate.

import { C } from '@/utils/looks';
import farmsApi, { ksh, type Produce } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SheetButton, StatChip } from '@/components/common/listScreen';
import { Card, DateRange, daysAgo, IconButton, Muted, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { HarvestSheet } from './Crops';
import { t } from '@/utils/i18n';

const CATS = [
    { value: 'EGGS', label: 'Eggs' },
    { value: 'DAIRY', label: 'Milk & dairy' },
    { value: 'POULTRY', label: 'Poultry' },
    { value: 'MEAT', label: 'Meat & livestock' },
    { value: 'VEGETABLES', label: 'Vegetables' },
    { value: 'FRUITS', label: 'Fruits' },
    { value: 'CEREALS', label: 'Cereals & pulses' },
    { value: 'FISH', label: 'Fish' },
    { value: 'HONEY', label: 'Honey' },
    { value: 'CASH_CROPS', label: 'Tea, coffee & cash crops' },
    { value: 'OTHER', label: 'Other' },
];

export default function ProduceTab() {
    const router = useRouter();
    const alert = useAlert();
    const list = useLoad(() => farmsApi.produce());
    const [range, setRange] = useState({ from: daysAgo(29), to: today() });
    const sales = useLoad<any>(() => farmsApi.sales(range), [range.from, range.to]);
    const [sheet, setSheet] = useState<{ kind: 'edit' | 'harvest' | 'count'; p?: Produce } | null>(null);
    const toggle = async (p: Produce) => {
        try {
            await farmsApi.saveProduce({ produce: p.id, is_listed: !p.is_listed });
            void list.reload();
        } catch (e: any) {
            alert(t('Not listed'), e?.message, undefined, 'danger');
        }
    };
    return (
        <View style={{ gap: 12 }}>
            <Card
                title={t('Produce')}
                sub={t('Listed produce shows to shoppers searching for it nearby; orders, delivery and payment work like any shop.')}
                right={
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        <SheetButton label={t('Harvest in')} variant="secondary" onPress={() => setSheet({ kind: 'harvest' })} />
                        <SheetButton label={t('Add produce')} icon="add" onPress={() => setSheet({ kind: 'edit' })} />
                    </View>
                }
            >
                <Status error={list.error} loading={list.loading && !list.data} />
                <Row head cells={['Produce', 'In stock', 'Price', 'Market', '']} flex={[1.6, 1, 1, 1, 1.6]} />
                {(list.data ?? []).map((p) => (
                    <Row
                        key={p.id}
                        flex={[1.6, 1, 1, 1, 1.6]}
                        cells={[
                            p.title,
                            `${Number(p.quantity).toLocaleString()} ${p.unit}`,
                            Number(p.unit_price) ? `${ksh(p.unit_price)} / ${p.unit}` : t("No price"),
                            p.is_listed ? <Pill key="l" label={t('Listed')} color={C.strong} /> : <Pill key="l" label={t('Not listed')} color={C.quiet} />,
                            <View key="a" className="flex-row flex-wrap" style={{ gap: 10 }}>
                                <IconButton icon={p.is_listed ? 'eye-off-outline' : 'megaphone-outline'} label={p.is_listed ? t('Unlist') : t('List')} onPress={() => void toggle(p)} />
                                <IconButton icon="create-outline" label={t('Edit')} onPress={() => setSheet({ kind: 'edit', p })} />
                                <IconButton icon="calculator-outline" label={t('Count')} onPress={() => setSheet({ kind: 'count', p })} />
                            </View>,
                        ]}
                    />
                ))}
                {list.data && !list.data.length ? <Muted>{t('Add what you sell: eggs (tray), fresh milk (litre), maize (90 kg bag), tomatoes (crate)…')}</Muted> : null}
            </Card>
            <Card title={t('Sell')} sub={t('The farm gate uses the point of sale; buyers’ orders arrive with the shop orders.')}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <SheetButton label={t('Sell at the gate')} icon="cash-outline" onPress={() => router.push('/newCustomerOrder?tab=newCustomerOrder' as any)} />
                    <SheetButton label={t('Buyers’ orders')} icon="receipt-outline" variant="secondary" onPress={() => router.push('/customerOrders?tab=customerOrders' as any)} />
                    <SheetButton label={t('Packing & delivery')} icon="bicycle-outline" variant="secondary" onPress={() => router.push('/customerOrderFulfilment?tab=customerOrderFulfilment' as any)} />
                </View>
            </Card>
            <Card title={t('Sales')} sub={t('Paid orders and point-of-sale receipts of your produce.')}>
                <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
                {sales.data ? (
                    <>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <StatChip label={t('Sales')} value={ksh(sales.data.total)} color={C.strong} />
                            <StatChip label={t('Orders')} value={String(sales.data.orders)} />
                        </View>
                        {sales.data.by_produce.map((r: any) => (
                            <Row key={r.produce} cells={[r.produce, `${r.quantity} ${r.unit}`, ksh(r.amount)]} />
                        ))}
                    </>
                ) : (
                    <Status error={sales.error} loading={sales.loading} />
                )}
            </Card>
            {sheet?.kind === 'edit' ? <ProduceSheet p={sheet.p} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'harvest' ? <HarvestSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'count' && sheet.p ? <CountSheet p={sheet.p} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
        </View>
    );
}

function ProduceSheet({ p, onClose, onSaved }: { p?: Produce; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({
        produce: p?.id ?? '', title: p?.title ?? '', category: p?.category ?? 'VEGETABLES', unit: p?.unit ?? 'kg', unit_price: p?.unit_price ?? '', unit_cost: p?.unit_cost ?? '',
        min_order: p?.min_order ?? '1', description: p?.description ?? '', is_listed: p?.is_listed ?? false,
    });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={p ? t('Edit {title}', { title: p.title }) : t('Add produce')} icon="pricetags-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveProduce(v), onSaved)}>
            <FormSection title={t('Produce')}>
                <CustomTextField label={t('Name')} required placeholder={t('Eggs (tray of 30)')} {...bind('title')} />
                <ChoiceChips label={t('Kind')} options={CATS} value={v.category} onChange={(x) => set('category', x)} />
                <FormRow>
                    <CustomTextField label={t('Sold per')} placeholder={t('tray, litre, kg, bag (90 kg), crate')} {...bind('unit')} />
                    <CustomTextField label={t('Price (KES)')} keyboardType="decimal-pad" {...bind('unit_price')} />
                    <CustomTextField label={t('Cost (KES)')} keyboardType="decimal-pad" {...bind('unit_cost')} />
                    <CustomTextField label={t('Minimum order')} keyboardType="decimal-pad" {...bind('min_order')} />
                </FormRow>
                <CustomTextField label={t('Description')} multiline placeholder={t('Fresh daily, free range, delivered in Kiambu…')} {...bind('description')} />
                <ChoiceChips label={t('On the market')} options={[{ value: 'yes', label: t('Listed: shoppers can order') }, { value: 'no', label: t('Not listed') }]} value={v.is_listed ? 'yes' : 'no'} onChange={(x) => set('is_listed', x === 'yes')} />
            </FormSection>
        </AdminFormSheet>
    );
}

function CountSheet({ p, onClose, onSaved }: { p: Produce; onClose: () => void; onSaved: () => void }) {
    const { v, bind } = useFields({ quantity: p.quantity, note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Count {title}', { title: p.title })} icon="calculator-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.countProduce(p.id, v.quantity, v.note), onSaved)}>
            <CustomTextField label={t('Counted ({unit})', { unit: p.unit })} keyboardType="decimal-pad" {...bind('quantity')} />
            <CustomTextField label={t('Note')} placeholder={t('Spoilt, eaten at home, given away…')} {...bind('note')} />
        </AdminFormSheet>
    );
}
