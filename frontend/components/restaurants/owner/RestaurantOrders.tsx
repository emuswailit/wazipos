// components/restaurants/owner/RestaurantOrders.tsx
//
// The kitchen / front-of-house board for the restaurant the user works in:
// new orders and table bookings, moved along RECEIVED -> Preparing -> Ready ->
// Served / Collected / dispatched. Delivery orders are handed to a delivery
// person from the Delivery section (paid + ready). Cash at the counter is
// recorded here. Refreshes every 15 s.

import { C } from '@/utils/looks';
import { BillTaxNote } from '@/components/taxes/SaleTax';
import diningApi, { errorText, isOk, SERVICE_META, STATUS_META, type FoodOrder } from '@/api/diningApi';
import { ShipmentTracker } from '@/components/deliveries/ShipmentTracker';
import { AdminListView, AdminSheet, SheetButton, useListTokens, type AdminListConfig } from '@/components/common/listScreen';
import type { PageSize } from '@/components/common/PaginationBar';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { FoodStatusPill, kes, PaidPill, when } from '../shared';
import StaffWalkIn from '../walkin/StaffWalkIn';
import { useDiningKind } from '../diningKind';
import ChargeToRoom from '@/components/hotels/ChargeToRoom';
import hotelApi from '@/api/hotelApi';


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t as tx } from '@/utils/i18n';
type Filter = 'ALL' | 'RECEIVED' | 'PROCESSING' | 'READY' | 'OUT' | 'BOOKINGS' | 'DONE';

const config: AdminListConfig<FoodOrder> = {
    title: 'Restaurant orders',
    noun: ['order', 'orders'],
    icon: 'restaurant-outline',
    searchPlaceholder: 'Reference, name or phone',
    addLabel: 'Walk-in order',
    emptyTitle: 'No orders right now',
    emptyMessage: 'New orders and table bookings appear here as they come in.',
    keyOf: (o) => o.id,
    titleOf: (o) => o.customer_name || 'Guest',
    subtitleOf: (o) =>
        [SERVICE_META[o.service_type]?.label, o.table, o.reference, o.reservation_at ? `${when(o.reservation_at)} · ${o.party_size} ppl` : null].filter(Boolean).join(' · '),
    avatarOf: (o) => ({ icon: (SERVICE_META[o.service_type]?.icon as any) ?? 'restaurant-outline' }),
    badgesOf: (o) => [
        { label: STATUS_META[o.status]?.label ?? o.status, tone: STATUS_META[o.status]?.tone ?? 'neutral' },
        o.charged_to_room
            ? { label: tx('On {value} bill', { value: o.charged_to_room.room || tx('room') }), tone: 'violet' }
            : o.is_paid
              ? { label: tx('Paid'), tone: 'success' }
              : { label: tx('Not paid'), tone: 'warning' },
    ],
    metaOf: (o) => (o.created ? when(o.created) : null),
    metaIcon: 'time-outline',
    metricOf: (o) => ({ value: kes(o.total), label: tx("{value} items", { value: o.items.reduce((s, i) => s + i.quantity, 0) }) }),
    primaryColumn: { label: 'Customer', flex: 2 },
    columns: [
        { key: 'svc', label: 'Service', flex: 1.1, render: (o) => SERVICE_META[o.service_type]?.label ?? o.service_type },
        { key: 'when', label: 'For', flex: 1.4, render: (o) => (o.reservation_at ? `${when(o.reservation_at)} · ${o.party_size}` : 'Now') },
        { key: 'items', label: 'Items', flex: 2, render: (o) => o.items.map((i) => `${i.quantity}× ${i.title}`).join(', ') || '—' },
        { key: 'status', label: 'Status', flex: 1, render: (o) => <FoodStatusPill order={o} /> },
        { key: 'paid', label: 'Payment', flex: 0.9, render: (o) => <PaidPill order={o} /> },
        { key: 'total', label: 'Total', flex: 0.9, align: 'right', render: (o) => kes(o.total) },
    ],
};

export default function RestaurantOrders() {
    const { Noun } = useDiningKind();
    const kindConfig = React.useMemo(() => ({ ...config, title: tx("{Noun} orders", { Noun }) }), [Noun]);
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [open, setOpen] = useState<FoodOrder[]>([]);
    const [done, setDone] = useState<FoodOrder[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('ALL');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(25);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [lastSynced, setLastSynced] = useState<string | undefined>();
    // Counter service: food and drinks for a walk-in customer on one pad.
    const [walkIn, setWalkIn] = useState(false);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [a, b]: any[] = await Promise.all([diningApi.restaurantOrders('open'), diningApi.restaurantOrders('done')]);
            if (isOk(a)) setOpen(a.data.food_orders ?? []);
            else setError(errorText(a, tx("Could not load orders.")));
            if (isOk(b)) setDone(b.data.food_orders ?? []);
            if (isOk(a)) {
                setError(null);
                setLastSynced(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            }
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setRefreshing(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
            const t = setInterval(load, 15000);
            return () => clearInterval(t);
        }, [load]),
    );

    const counts = useMemo(
        () => ({
            RECEIVED: open.filter((o) => o.status === 'RECEIVED').length,
            PROCESSING: open.filter((o) => o.status === 'PROCESSING').length,
            READY: open.filter((o) => o.status === 'READY').length,
            OUT: open.filter((o) => ['DISPATCHED', 'ASSIGNED'].includes(o.status)).length,
            BOOKINGS: open.filter((o) => o.service_type === 'DINE_IN').length,
        }),
        [open],
    );

    const filtered = useMemo(() => {
        let base = filter === 'DONE' ? done : open;
        if (filter === 'OUT') base = open.filter((o) => ['DISPATCHED', 'ASSIGNED'].includes(o.status));
        else if (filter === 'BOOKINGS') base = open.filter((o) => o.service_type === 'DINE_IN');
        else if (!['ALL', 'DONE'].includes(filter)) base = open.filter((o) => o.status === filter);
        const q = query.trim().toLowerCase();
        return q ? base.filter((o) => `${o.reference} ${o.customer_name ?? ''} ${o.customer_phone ?? ''}`.toLowerCase().includes(q)) : base;
    }, [open, done, filter, query]);

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    useEffect(() => setPage(1), [query, filter, pageSize]);
    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);
    const selected = [...open, ...done].find((o) => o.id === selectedId) ?? null;

    const replace = (o: FoodOrder) => {
        const isOpen = ['RECEIVED', 'PROCESSING', 'READY', 'DISPATCHED', 'ASSIGNED'].includes(o.status);
        setOpen((prev) => (isOpen ? (prev.some((x) => x.id === o.id) ? prev.map((x) => (x.id === o.id ? o : x)) : [o, ...prev]) : prev.filter((x) => x.id !== o.id)));
        setDone((prev) => (isOpen ? prev.filter((x) => x.id !== o.id) : [o, ...prev.filter((x) => x.id !== o.id)]));
    };

    if (walkIn) return <StaffWalkIn onClose={() => { setWalkIn(false); void load(); }} onPlaced={() => void load()} />;

    return (
        <>
            <AdminListView<FoodOrder, Filter>
                variant={isLarge ? 'web' : 'mobile'}
                config={kindConfig}
                query={query}
                setQuery={setQuery}
                onRefresh={load}
                refreshing={refreshing}
                sourceLabel={tx('Live · every 15 s')}
                sourceTone="server"
                lastSyncedTime={lastSynced}
                error={error}
                items={filtered.slice(pageStart, pageEnd)}
                allItems={filtered}
                onOpenCreate={() => setWalkIn(true)}
                onPressItem={(o) => setSelectedId(o.id)}
                rowActions={(o) => [{ icon: 'open-outline', label: tx('Open order'), onPress: () => setSelectedId(o.id), tone: 'primary' }]}
                stats={[
                    { label: tx('New'), value: String(counts.RECEIVED), color: counts.RECEIVED ? C.strong : undefined },
                    { label: tx('Preparing'), value: String(counts.PROCESSING) },
                    { label: tx('Ready'), value: String(counts.READY), color: counts.READY ? C.strong : undefined },
                    { label: tx('Bookings'), value: String(counts.BOOKINGS) },
                ]}
                filters={{
                    options: [
                        { key: 'ALL', label: tx('All open'), icon: 'apps-outline', count: open.length },
                        { key: 'RECEIVED', label: tx('New'), icon: 'notifications-outline', count: counts.RECEIVED },
                        { key: 'PROCESSING', label: tx('Preparing'), icon: 'flame-outline', count: counts.PROCESSING },
                        { key: 'READY', label: tx('Ready'), icon: 'checkmark-done-outline', count: counts.READY },
                        { key: 'OUT', label: tx('Out for delivery'), icon: 'bicycle-outline', count: counts.OUT },
                        { key: 'BOOKINGS', label: tx('Table bookings'), icon: 'calendar-outline', count: counts.BOOKINGS },
                        { key: 'DONE', label: tx('Done'), icon: 'archive-outline', count: done.length },
                    ],
                    value: filter,
                    onChange: setFilter,
                    allKey: 'ALL',
                }}
                page={page}
                pageSize={pageSize}
                totalItems={totalItems}
                totalPages={totalPages}
                pageStart={pageStart}
                pageEnd={pageEnd}
                onPrev={() => setPage((p) => Math.max(1, p - 1))}
                onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
                onPageSizeChange={(s) => {
                    setPageSize(s);
                    setPage(1);
                }}
            />
            <OrderSheet order={selected} onClose={() => setSelectedId(null)} onChanged={replace} onReload={load} />
        </>
    );
}

/** One order: what's on it, what to do next. */
function OrderSheet({ order, onClose, onChanged, onReload }: { order: FoodOrder | null; onClose: () => void; onChanged: (o: FoodOrder) => void; onReload: () => void }) {
    const { theme, border } = useListTokens();
    const { kind } = useDiningKind();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => setError(null), [order?.id]);
    if (!order) return null;

    const act = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        setError(null);
        try {
            const res: any = await fn();
            if (isOk(res)) onChanged(res.data.food_order);
            else setError(errorText(res, tx("That did not work.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const move = (status: string, label: string, icon: any, variant: 'primary' | 'secondary' | 'danger' = 'primary') => (
        <SheetButton key={status} label={label} icon={icon} variant={variant} loading={busy === status} loadingLabel={tx('Saving…')} onPress={() => void act(status, () => diningApi.updateStatus(order.id, status))} />
    );

    const s = order.status;
    const svc = order.service_type;
    const unpaid = !order.is_paid && s !== 'CANCELLED';

    return (
        <AdminSheet visible onClose={onClose} title={`${order.customer_name || 'Guest'} · ${order.reference}`} subtitle={`${SERVICE_META[svc]?.label} · ${when(order.created)}`} icon={(SERVICE_META[svc]?.icon as any) ?? 'restaurant-outline'} width={600}>
            <View style={{ gap: 14 }}>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    <FoodStatusPill order={order} />
                    {order.charged_to_room ? null : <PaidPill order={order} />}
                </View>
                {order.charged_to_room ? (
                    <View className="flex-row items-center rounded-2xl p-3" style={{ gap: 8, backgroundColor: C.a(C.strong, 0.1) }}>
                        <Text className="flex-1" style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {tx('On')} {order.charged_to_room.room || tx('a room')}{tx('\'s bill · {value} — paid at check-out', { value: order.charged_to_room.guest || order.charged_to_room.reference })}
                        </Text>
                        {s !== 'CANCELLED' ? (
                            <SheetButton
                                label={tx('Take off')}
                                variant="ghost"
                                loading={busy === 'unroom'}
                                onPress={() =>
                                    void (async () => {
                                        setBusy('unroom');
                                        setError(null);
                                        const res: any = await hotelApi.removeFoodFromRoom(order.id).catch(() => null);
                                        setBusy(null);
                                        if (isOk(res)) onReload();
                                        else setError(errorText(res, tx("Could not take it off the room.")));
                                    })()
                                }
                            />
                        ) : null}
                    </View>
                ) : null}
                {svc === 'DINE_IN' ? (
                    <View className="rounded-2xl p-3" style={{ backgroundColor: `${theme.primary}0d`, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Table for {party_size} · {when}', { party_size: order.party_size, when: when(order.reservation_at) })}</Text>
                        {order.table ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Table {table}', { table: order.table })}</Text> : null}
                    </View>
                ) : null}
                <View className="rounded-2xl p-3" style={{ borderWidth: 1, borderColor: border, gap: 5 }}>
                    {order.items.length ? (
                        order.items.map((i, k) => (
                            <View key={k} className="flex-row" style={{ gap: 8 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{i.quantity}×</Text>
                                <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{i.title}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{kes(i.line_total)}</Text>
                            </View>
                        ))
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('No food ordered ahead — they\'ll order at the table.')}</Text>
                    )}
                    {Number(order.shipping_cost) > 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Delivery {shipping_cost}', { shipping_cost: kes(order.shipping_cost) })}</Text> : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5, marginTop: 4 }}>{tx('Total {total}', { total: kes(order.total) })}</Text>
                    <BillTaxNote tax={(order as any).tax} />
                </View>
                {(order.custom_recipes ?? []).map((r) => (
                    <View key={r.id} className="rounded-2xl p-3" style={{ gap: 3, backgroundColor: C.a(C.quiet, 0.1) }}>
                        <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Custom: {title} × {servings}', { title: r.title, servings: r.servings })}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 18 }}>{r.instructions}</Text>
                    </View>
                ))}
                {order.notes ? (
                    <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Note: {notes}', { notes: order.notes })}</Text>
                ) : null}
                {order.customer_phone ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Phone {customer_phone}', { customer_phone: order.customer_phone })}</Text> : null}

                {/* Next steps */}
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {s === 'RECEIVED' ? move('PROCESSING', svc === 'DINE_IN' ? tx("Confirm booking") : tx("Accept & start"), 'flame-outline') : null}
                    {s === 'PROCESSING' ? move('READY', svc === 'DINE_IN' ? tx("Table / food ready") : tx("Food ready"), 'checkmark-done-outline') : null}
                    {s === 'READY' && svc === 'DINE_IN' ? move('SERVED', 'Served', 'restaurant-outline') : null}
                    {s === 'READY' && svc === 'PICKUP' ? move('COMPLETED', 'Collected', 'bag-check-outline') : null}
                    {s === 'SERVED' ? move('COMPLETED', tx("Close the bill"), 'receipt-outline') : null}
                    {['RECEIVED', 'PROCESSING'].includes(s) ? move('CANCELLED', 'Cancel', 'close-circle-outline', 'danger') : null}
                    {unpaid && Number(order.amount_due) > 0 ? (
                        <SheetButton label={tx('Took cash {amount_due}', { amount_due: kes(order.amount_due) })} icon="cash-outline" variant="secondary" loading={busy === 'cash'} loadingLabel={tx('Saving…')} onPress={() => void act('cash', () => diningApi.recordPayment(order.id))} />
                    ) : null}
                </View>
                {/* Hotels: an unpaid dine-in / pickup order can go on an in-house guest's room bill. */}
                {kind === 'hotel' && unpaid && !order.charged_to_room && svc !== 'DELIVERY' && Number(order.amount_due) > 0 && Number(order.amount_due) >= Number(order.total) && order.last_payment?.status !== 'PENDING' ? (
                    <ChargeToRoom kind="food" id={order.id} onDone={() => onReload()} />
                ) : null}
                {svc === 'DELIVERY' && s === 'RECEIVED' && !order.is_paid ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Delivery orders start once the customer has paid.')}</Text>
                ) : null}
                {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}

                {/* Delivery: pick the delivery person once paid + ready */}
                {svc === 'DELIVERY' && order.has_delivery ? (
                    <View style={{ gap: 6 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{tx('DELIVERY')}</Text>
                        {s !== 'READY' && !order.shipment_status?.match(/CONFIRMED|IN_TRANSIT|DELIVERED/) ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Mark the food ready, then assign a delivery person here.')}</Text>
                        ) : null}
                        <ShipmentTracker link={{ food_order: order.id }} version={`${order.status}|${order.shipment_status ?? ''}`} viewer="wholesaler" paid={order.is_paid && s === 'READY'} onOrderChanged={onReload} />
                    </View>
                ) : null}
            </View>
        </AdminSheet>
    );
}
