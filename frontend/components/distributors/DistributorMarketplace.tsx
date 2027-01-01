// components/distributors/DistributorMarketplace.tsx
//
// Wholesaler -> Buy from distributors: find distributors you may buy from (near
// you, or anywhere — by name or by a product they stock), open one, add to cart
// and order remotely. Pay by mobile money from the order (OrderDetailsSheet),
// collect with your pickup code, then receive into your stock.
// Backend: distributors/buy DiscoverDistributors / GetCatalogue / PlaceOrder.

import { C } from '@/utils/looks';
import { CheckoutBar, InlineNotice, QtyStepper, softShadow } from '@/components/ui/pos';
import { wholesalerBuyApi, type DistributorLot, type DistributorSummary, type WholesalerOrder } from '@/api/distributorsApi';
import { AdminSheet, ChoiceChips, formatDate, SearchField, SegmentedControl, SheetButton, useListTokens } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';

import type { DeliveryOption } from '@/api/deliveriesApi';
import DeliveryOptionList from '@/components/deliveries/DeliveryOptionList';

import OrderDetailsSheet, { errorText, ok } from './OrderDetailsSheet';
import { t as tx } from '@/utils/i18n';

type Mode = 'ADJACENT' | 'ALL';

export default function DistributorMarketplace() {
    const { theme, border, cardShadow } = useListTokens();
    const [mode, setMode] = useState<Mode>('ALL');
    const [search, setSearch] = useState('');
    const [product, setProduct] = useState('');
    const [rows, setRows] = useState<DistributorSummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [open, setOpen] = useState<DistributorSummary | null>(null);
    const [placed, setPlaced] = useState<WholesalerOrder | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await wholesalerBuyApi.discover({ mode, search: search.trim() || undefined, product: product.trim() || undefined, radius_km: 50 });
            if (ok(res)) {
                setRows(res.data.distributors ?? []);
                setError(null);
            } else setError(errorText(res, 'Could not load distributors.'));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setRefreshing(false);
        }
    }, [mode, search, product]);
    useEffect(() => {
        const t = setTimeout(() => void load(), 300);
        return () => clearTimeout(t);
    }, [load]);

    if (open) return <Catalogue distributor={open} onBack={() => setOpen(null)} onPlaced={(o) => { setOpen(null); setPlaced(o); }} />;

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView
                contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 960, width: '100%', alignSelf: 'center' }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={theme.primary} />}
            >
                <View style={{ gap: 2 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{tx('Buy from distributors')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Order stock remotely, pay by mobile money, collect with your pickup code.')}</Text>
                </View>
                <SegmentedControl<Mode> value={mode} onChange={setMode} options={[{ key: 'ALL', label: tx('All distributors') }, { key: 'ADJACENT', label: tx('Near me (50 km)') }]} />
                <SearchField variant="mobile" value={search} onChangeText={setSearch} placeholder={tx('Distributor or town')} />
                <SearchField variant="mobile" value={product} onChangeText={setProduct} placeholder={tx('Product or barcode')} />
                {rows === null && !error ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <InlineNotice tone="danger" message={error} /> : null}
                {rows && rows.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, textAlign: 'center', marginTop: 20 }}>{tx('No distributors found.')}</Text> : null}
                <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                    {(rows ?? []).map((d) => (
                        <Pressable key={d.id} onPress={() => setOpen(d)} style={{ flexGrow: 1, flexBasis: 280, padding: 14, gap: 6, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                                    <Ionicons name="business" size={20} color={theme.primary} />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={1}>{d.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                                        {[d.road, d.town].filter(Boolean).join(', ') || tx('Location not set')}{d.distance_km != null ? tx(' · {distance_km} km', { distance_km: d.distance_km.toFixed(1) }) : ''}
                                    </Text>
                                </View>
                                <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                            </View>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{products_in_stock} product(s) in stock', { products_in_stock: d.products_in_stock })}{d.matches.length ? tx(' · has {matches}', { matches: d.matches.slice(0, 3).join(', ') }) : ''}
                            </Text>
                        </Pressable>
                    ))}
                </View>
            </ScrollView>
            {placed ? <OrderDetailsSheet order={placed} role="buyer" onClose={() => setPlaced(null)} onChanged={setPlaced} /> : null}
        </View>
    );
}

interface CartLine { lot: DistributorLot; quantity: number }

function Catalogue({ distributor, onBack, onPlaced }: { distributor: DistributorSummary; onBack: () => void; onPlaced: (o: WholesalerOrder) => void }) {
    const { theme, border, chipBg } = useListTokens();
    const [q, setQ] = useState('');
    const [lots, setLots] = useState<DistributorLot[] | null>(null);
    const [cart, setCart] = useState<Record<string, CartLine>>({});
    const [checkout, setCheckout] = useState(false);
    const [notes, setNotes] = useState('');
    const [placing, setPlacing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [method, setMethod] = useState<'SELF' | 'COURIER'>('SELF');
    const [options, setOptions] = useState<DeliveryOption[] | null>(null);
    const [option, setOption] = useState<DeliveryOption | null>(null);
    const [optionsBusy, setOptionsBusy] = useState(false);
    const draft = useRef(`wo-${Date.now()}`);

    useEffect(() => {
        const t = setTimeout(async () => {
            const res: any = await wholesalerBuyApi.catalogue(distributor.id, q.trim() || undefined);
            setLots(ok(res) ? res.data.data.lots ?? [] : []);
        }, 250);
        return () => clearTimeout(t);
    }, [distributor.id, q]);

    const setQty = (lot: DistributorLot, qty: number) =>
        setCart((c) => {
            const n = { ...c };
            const clamped = Math.max(0, Math.min(qty, lot.current_unit_quantity));
            if (clamped <= 0) delete n[lot.id];
            else n[lot.id] = { lot, quantity: clamped };
            return n;
        });
    const lines = Object.values(cart);
    const total = useMemo(() => lines.reduce((s, l) => s + Number(l.lot.final_unit_selling_price) * l.quantity, 0), [lines]);
    const free = (l: CartLine) => (l.lot.quantity_discount ? Math.floor(l.quantity / l.lot.quantity_discount.limit_quantity) * l.lot.quantity_discount.awarded_quantity : 0);

    // Delivery: priced options for this cart and distance (walking / rider / courier).
    const cartItems = () => lines.map((l) => ({ lot: l.lot.id, quantity: l.quantity, ...((l.lot as any).sku ? { sku: (l.lot as any).sku, split_by_sku: true } : {}) }));
    const loadOptions = async (office?: string, keepCourier?: string) => {
        setOptionsBusy(true);
        setError(null);
        try {
            const res: any = await wholesalerBuyApi.deliveryOptions(distributor.id, cartItems(), office);
            if (!ok(res)) {
                setOptions([]);
                setOption(null);
                return setError(errorText(res, 'No delivery options.'));
            }
            const next: DeliveryOption[] = res.data.data.options ?? [];
            setOptions(next);
            setOption((cur) => next.find((o) => o.key === cur?.key) ?? (keepCourier ? next.find((o) => o.courier === keepCourier) ?? null : null));
        } finally {
            setOptionsBusy(false);
        }
    };
    useEffect(() => {
        if (checkout && method === 'COURIER') void loadOptions();
        if (method === 'SELF') setOption(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checkout, method]);

    const place = async () => {
        if (method === 'COURIER' && !option) return setError(tx('Choose how it should be delivered'));
        setPlacing(true);
        setError(null);
        try {
            const res: any = await wholesalerBuyApi.placeOrder({
                distributor: distributor.id,
                items: lines.map((l) => ({ lot: l.lot.id, quantity: l.quantity, ...((l.lot as any).sku ? { sku: (l.lot as any).sku, split_by_sku: true } : {}) })),
                delivery_method: method,
                ...(method === 'COURIER' && option ? { delivery_option: option.key } : {}),
                notes: notes.trim() || undefined,
                draft_id: draft.current,
            });
            if (ok(res)) {
                draft.current = `wo-${Date.now()}`;
                setCheckout(false);
                onPlaced(res.data.order);
            } else setError(errorText(res, 'Could not place the order.'));
        } finally {
            setPlacing(false);
        }
    };

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View style={{ padding: 16, gap: 10, maxWidth: 960, width: '100%', alignSelf: 'center' }}>
                <Pressable onPress={onBack} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="arrow-back" size={18} color={theme.primary} />
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold }}>{tx('All distributors')}</Text>
                </Pressable>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{distributor.title}</Text>
                <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search products…')} />
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120, gap: 10, maxWidth: 960, width: '100%', alignSelf: 'center' }}>
                {lots === null ? <ActivityIndicator color={theme.primary} /> : null}
                {lots && lots.length === 0 ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                        {q.trim() ? tx('Nothing in stock matches.') : tx('{title} has nothing in stock to sell right now, so there is nothing to order. Check back later or pick another distributor.', { title: distributor.title })}
                    </Text>
                ) : null}
                {(lots ?? []).map((l) => {
                    const qty = cart[l.id]?.quantity ?? 0;
                    const offer = Number(l.discount_unit_selling_price) > 0;
                    return (
                        <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: qty ? theme.primary : border, backgroundColor: theme.panel, ...softShadow }}>
                            <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 16 }}>{String(l.title || '?').trim().charAt(0).toUpperCase()}</Text>
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>{l.title}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>
                                    {formatKES(l.final_unit_selling_price)} / {l.unit_of_receipt.toLowerCase()}{offer ? tx(' (was {unit_selling_price})', { unit_selling_price: formatKES(l.unit_selling_price) }) : ''}{tx('· {current_unit_quantity} left', { current_unit_quantity: l.current_unit_quantity })}{l.expiry_date ? tx(' · exp {expiry_date}', { expiry_date: formatDate(l.expiry_date) }) : ''}
                                </Text>
                                {l.quantity_discount ? <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Buy {limit_quantity}, get {awarded_quantity} free', { limit_quantity: l.quantity_discount.limit_quantity, awarded_quantity: l.quantity_discount.awarded_quantity })}</Text> : null}
                            </View>
                            {qty ? (
                                <QtyStepper value={String(qty)} onChangeText={(t) => setQty(l, Number(t.replace(/[^0-9]/g, '') || 0))} onStep={(d) => setQty(l, qty + d)} />
                            ) : (
                                <SheetButton label={tx('Add')} icon="add" variant="secondary" onPress={() => setQty(l, 1)} />
                            )}
                        </View>
                    );
                })}
            </ScrollView>
            {lines.length ? (
                <CheckoutBar
                    caption={tx('{count} {value} · Total', { count: lines.length, value: lines.length === 1 ? tx('product') : tx('products') })}
                    total={total}
                    actionLabel={tx('Review order')}
                    onPress={() => setCheckout(true)}
                />
            ) : null}
            <AdminSheet
                visible={checkout}
                onClose={() => !placing && setCheckout(false)}
                title={tx('Order from {title}', { title: distributor.title })}
                subtitle={`${formatKES(total)}${option ? ` + ${formatKES(option.total)} delivery` : ''}`}
                icon="cart-outline"
                width={560}
                footer={
                    <>
                        <SheetButton label={tx('Back')} variant="ghost" onPress={() => setCheckout(false)} />
                        <SheetButton label={tx('Place order')} icon="checkmark" loading={placing} onPress={() => void place()} />
                    </>
                }
            >
                <View style={{ gap: 10 }}>
                    <View style={{ borderRadius: 16, backgroundColor: theme.surfaceAlt, padding: 12, gap: 10 }}>
                        {lines.map((l) => (
                            <View key={l.lot.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <View style={{ minWidth: 30, height: 26, paddingHorizontal: 6, borderRadius: 8, backgroundColor: theme.panel, alignItems: 'center', justifyContent: 'center' }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{l.quantity}×</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }} numberOfLines={1}>{l.lot.title}</Text>
                                    {free(l) ? <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('+{free} free', { free: free(l) })}</Text> : null}
                                </View>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{formatKES(Number(l.lot.final_unit_selling_price) * l.quantity)}</Text>
                            </View>
                        ))}
                    </View>
                    <ChoiceChips<'SELF' | 'COURIER'>
                        label={tx('How you\'ll get it')}
                        options={[{ value: 'SELF', label: tx('Collect (pickup)'), icon: 'walk-outline' }, { value: 'COURIER', label: tx('Deliver to me'), icon: 'bicycle-outline' }]}
                        value={method}
                        onChange={setMethod}
                    />
                    {method === 'COURIER' ? (
                        options === null || optionsBusy && !options.length ? (
                            <ActivityIndicator color={theme.primary} />
                        ) : options.length ? (
                            <DeliveryOptionList
                                options={options}
                                selectedKey={option?.key ?? null}
                                onSelect={setOption}
                                busy={optionsBusy}
                                onPickOffice={(o, office) => void loadOptions(office, o.courier)}
                            />
                        ) : (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('This distributor has no delivery for your location; choose pickup.')}</Text>
                        )
                    ) : null}
                    <TextInput value={notes} onChangeText={setNotes} placeholder={tx('Note to the distributor (optional)')} placeholderTextColor={theme.textDark}
                        style={{ height: 46, paddingHorizontal: 14, borderRadius: 12, backgroundColor: theme.surfaceAlt, color: theme.text, fontFamily: theme.font.medium, fontSize: 15, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null) }} />
                    <View style={{ padding: 12, borderRadius: 14, backgroundColor: theme.primarySoft }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                            {method === 'COURIER'
                                ? tx('Prices and delivery are confirmed by the system when you place the order. You pay both by mobile money; once ready, the distributor sends it with one of their delivery persons or a rider (or to the courier office), and you give your delivery code on arrival.')
                                : tx('Prices are confirmed by the distributor\'s system when you place the order. Next you pay by mobile money; once paid they prepare it and you collect with your pickup code.')}
                        </Text>
                    </View>
                    {error ? <InlineNotice tone="danger" message={error} /> : null}
                </View>
            </AdminSheet>
        </View>
    );
}
