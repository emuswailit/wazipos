// components/manufacturers/ManufacturerOrders.tsx
//
// Manufacturer -> Orders: distributors' orders (placed remotely, or taken here by
// staff with "New order"). Open one to take payment, prepare -> pack -> ready,
// and hand over with the buyer's pickup code. Backend: manufacturers/staff.

import { C } from '@/utils/looks';
import { manufacturerStaffApi, ORDER_STATUS_META, type ManufacturerLot, type DistributorOrder } from '@/api/manufacturersApi';
import { AdminFormSheet, AdminListView, ChoiceChips, DetailsDock, formatDate, FormSection, SegmentedControl, SheetButton, useListTokens, type AdminListConfig } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, useWindowDimensions, View } from 'react-native';

import OrderDetailsSheet, { errorText, ok } from './OrderDetailsSheet';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t as tx } from '@/utils/i18n';
type Scope = 'OPEN' | 'DONE';

export const ordersConfig = (side: 'seller' | 'buyer'): AdminListConfig<DistributorOrder> => ({
    title: side === 'seller' ? tx('Distributor orders') : tx('Manufacturer orders'),
    noun: ['order', 'orders'],
    icon: 'cube-outline',
    searchPlaceholder: side === 'seller' ? tx('Search reference or distributor…') : tx('Search reference or manufacturer…'),
    addLabel: side === 'seller' ? tx('New order') : undefined,
    emptyTitle: tx('No orders'),
    emptyMessage: side === 'seller' ? tx('Orders distributors place with you appear here.') : tx('Order from a manufacturer under Buy from manufacturers.'),
    keyOf: (o) => o.id,
    titleOf: (o) => (side === 'seller' ? o.distributor_title : o.manufacturer_title),
    subtitleOf: (o) => tx('{reference_number} · {count} product(s) · {value}', { reference_number: o.reference_number, count: o.items.length, value: o.delivery_method === 'SELF' ? tx('pickup') : tx('delivery') }),
    avatarOf: (o) => ({ label: side === 'seller' ? o.distributor_title : o.manufacturer_title }),
    badgesOf: (o) => [
        { label: ORDER_STATUS_META[o.status].label, tone: ORDER_STATUS_META[o.status].tone },
        ...(o.order_origin === 'STAFF' && side === 'seller' ? [{ label: tx('Taken here'), tone: 'neutral' as const }] : []),
    ],
    metaOf: (o) => formatDate(o.created),
    metaIcon: 'calendar-outline',
    metricOf: (o) => ({ value: formatKES(o.final_price_total), label: o.status === 'SUBMITTED' ? 'unpaid' : 'paid' }),
    primaryColumn: { label: side === 'seller' ? tx('Distributor') : tx('Manufacturer'), flex: 1.8 },
    columns: [
        { key: 'ref', label: tx('Reference'), flex: 1, render: (o) => o.reference_number },
        { key: 'status', label: tx('Status'), flex: 1.1, render: (o) => ORDER_STATUS_META[o.status].label },
        { key: 'items', label: tx('Products'), flex: 0.7, align: 'right', render: (o) => String(o.items.length) },
        { key: 'total', label: tx('Total'), flex: 1, align: 'right', render: (o) => formatKES(o.final_price_total) },
        { key: 'how', label: tx('Fulfilment'), flex: 0.9, render: (o) => (o.delivery_method === 'SELF' ? 'Pickup' : 'Delivery') },
        { key: 'date', label: tx('Placed'), flex: 1, render: (o) => formatDate(o.created) },
    ],
});

export default function ManufacturerOrders() {
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [scope, setScope] = useState<Scope>('OPEN');
    const [rows, setRows] = useState<DistributorOrder[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<DistributorOrder | null>(null);
    const [creating, setCreating] = useState(false);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await manufacturerStaffApi.orders(scope);
            if (ok(res)) {
                setRows(res.data.orders ?? []);
                setLoadError(null);
            } else setLoadError(errorText(res, tx("Could not load orders.")));
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        } finally {
            setRefreshing(false);
        }
    }, [scope]);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const items = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? rows.filter((o) => `${o.reference_number} ${o.distributor_title}`.toLowerCase().includes(q)) : rows;
    }, [rows, query]);
    const upsert = (o: DistributorOrder) => setRows((prev) => (prev.some((x) => x.id === o.id) ? prev.map((x) => (x.id === o.id ? o : x)) : [o, ...prev]));

    return (
        <>
            <DetailsDock
                placeholder={tx('Pick an order to work on it.')}
                pane={viewing ? <OrderDetailsSheet order={viewing} role="seller" onClose={() => setViewing(null)} onChanged={upsert} /> : null}
            >
                <AdminListView<DistributorOrder, string>
                    variant={isLarge ? 'web' : 'mobile'}
                    config={ordersConfig('seller')}
                    query={query}
                    setQuery={setQuery}
                    onRefresh={load}
                    refreshing={refreshing}
                    sourceLabel={loadError ? tx('Not loaded') : tx('Server')}
                    sourceTone={loadError ? 'none' : 'server'}
                    error={loadError}
                    header={<View style={{ marginBottom: 8 }}><SegmentedControl<Scope> value={scope} onChange={setScope} options={[{ key: 'OPEN', label: tx('Open') }, { key: 'DONE', label: tx('Done') }]} /></View>}
                    items={items}
                    allItems={items}
                    onOpenCreate={() => setCreating(true)}
                    onPressItem={setViewing}
                    stats={[
                        { label: tx('Orders'), value: rows.length.toLocaleString() },
                        { label: tx('Awaiting payment'), value: rows.filter((o) => o.status === 'SUBMITTED').length.toLocaleString(), color: C.quiet },
                        { label: tx('To prepare'), value: rows.filter((o) => ['PAID', 'PREPARING', 'PACKED'].includes(o.status)).length.toLocaleString(), color: C.strong },
                        { label: tx('Ready'), value: rows.filter((o) => o.status === 'READY').length.toLocaleString(), color: C.strong },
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
            </DetailsDock>
            <StaffOrderSheet visible={creating} onClose={() => setCreating(false)} onCreated={(o) => { setCreating(false); upsert(o); setViewing(o); }} />
        </>
    );
}

/* ------------------------------------------------------------------ staff order */

interface Line { lot: ManufacturerLot; quantity: string; discount: string }

function StaffOrderSheet({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: (o: DistributorOrder) => void }) {
    const { theme, border, chipBg } = useListTokens();
    const alert = useAlert();
    const [wq, setWq] = useState('');
    const [distributors, setDistributors] = useState<{ id: string; title: string; town: string | null }[]>([]);
    const [distributor, setDistributor] = useState<{ id: string; title: string } | null>(null);
    const [lq, setLq] = useState('');
    const [stock, setStock] = useState<ManufacturerLot[]>([]);
    const [lines, setLines] = useState<Line[]>([]);
    const [terms, setTerms] = useState<'CASH' | 'CREDIT'>('CASH');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [draft, setDraft] = useState(() => `so-${Date.now()}`);

    useEffect(() => {
        if (!visible) return;
        setDistributor(null); setLines([]); setError(null); setWq(''); setLq(''); setDraft(`so-${Date.now()}`);
        void (async () => {
            const res: any = await manufacturerStaffApi.stock('IN_STOCK');
            if (ok(res)) setStock(res.data.stock ?? []);
        })();
    }, [visible]);
    useEffect(() => {
        if (!visible || wq.trim().length < 2) return setDistributors([]);
        const t = setTimeout(async () => {
            const res: any = await manufacturerStaffApi.searchDistributors(wq.trim());
            if (ok(res)) setDistributors(res.data.distributors ?? []);
        }, 300);
        return () => clearTimeout(t);
    }, [wq, visible]);

    const picks = useMemo(() => {
        const q = lq.trim().toLowerCase();
        if (!q) return [];
        return stock.filter((l) => l.title.toLowerCase().includes(q) && !lines.some((x) => x.lot.id === l.id)).slice(0, 8);
    }, [lq, stock, lines]);
    const total = lines.reduce((s, l) => s + Number(l.lot.final_unit_price) * Number(l.quantity || 0) - Number(l.discount || 0), 0);

    const submit = async () => {
        if (!distributor) return setError(tx('Pick the distributor'));
        if (!lines.length) return setError(tx('Add at least one product'));
        setSaving(true);
        setError(null);
        try {
            const res: any = await manufacturerStaffApi.createOrder({
                distributor: distributor.id,
                order_terms: terms,
                draft_id: draft,
                items: lines.map((l) => ({ batch_id: l.lot.id, quantity: Number(l.quantity), ...(l.discount ? { discount: l.discount } : {}) })),
            });
            if (ok(res)) onCreated(res.data.order);
            else setError(errorText(res, tx("Could not create the order.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setSaving(false);
        }
    };

    const field = (value: string, onChange: (t: string) => void, placeholder: string, extra: any = {}) => (
        <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={theme.textDark}
            style={{ height: 40, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.medium, ...extra.style }} {...extra} />
    );

    return (
        <AdminFormSheet visible={visible} onClose={onClose} title={tx('New order')} subtitle={tx('Taken by your staff for a distributor')} icon="cart-outline" submitLabel={tx('Create · {total}', { total: formatKES(total) })} submitting={saving} onSubmit={() => void submit()} error={error} width={640}>
            <FormSection title={tx('Distributor')}>
                {distributor ? (
                    <Pressable onPress={() => setDistributor(null)} style={{ padding: 10, borderRadius: 10, backgroundColor: chipBg }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold }}>{tx('{title} · change', { title: distributor.title })}</Text>
                    </Pressable>
                ) : (
                    <>
                        {field(wq, setWq, tx("Search distributors by name or town…"))}
                        {distributors.map((w) => (
                            <Pressable key={w.id} onPress={() => setDistributor(w)} style={{ paddingVertical: 8 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.medium }}>{w.title}{w.town ? ` · ${w.town}` : ''}</Text>
                            </Pressable>
                        ))}
                    </>
                )}
                <ChoiceChips<'CASH' | 'CREDIT'> label={tx('Terms')} options={[{ value: 'CASH', label: tx('Cash') }, { value: 'CREDIT', label: tx('Credit') }]} value={terms} onChange={setTerms} />
            </FormSection>
            <FormSection title={tx('Products')} hint={tx('Price is the lot\'s price after any running discount; add a counter discount if agreed (never below cost).')}>
                {field(lq, setLq, 'Search your stock…')}
                {picks.map((l) => (
                    <Pressable key={l.id} onPress={() => { setLines((x) => [...x, { lot: l, quantity: '1', discount: '' }]); setLq(''); }} style={{ paddingVertical: 8 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium }}>{tx('{title} · {final_unit_price} · {current_quantity} {unit_of_issue} left', { title: l.title, final_unit_price: formatKES(l.final_unit_price), current_quantity: l.current_quantity, unit_of_issue: l.unit_of_issue })}</Text>
                    </Pressable>
                ))}
                {lines.map((l, idx) => (
                    <View key={l.lot.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: border }}>
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>{l.lot.title}</Text>
                        {field(l.quantity, (t) => setLines((x) => x.map((y, j) => (j === idx ? { ...y, quantity: t.replace(/[^0-9]/g, '') } : y))), 'Qty', { keyboardType: 'number-pad', style: { width: 64, textAlign: 'center' } })}
                        {field(l.discount, (t) => setLines((x) => x.map((y, j) => (j === idx ? { ...y, discount: t.replace(/[^0-9.]/g, '') } : y))), 'Disc.', { keyboardType: 'decimal-pad', style: { width: 80, textAlign: 'right' } })}
                        <SheetButton label="" icon="trash-outline" variant="ghost" onPress={() => setLines((x) => x.filter((_, j) => j !== idx))} />
                    </View>
                ))}
            </FormSection>
        </AdminFormSheet>
    );
}
