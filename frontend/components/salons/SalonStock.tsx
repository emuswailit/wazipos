// components/salons/SalonStock.tsx
//
// Consumables (shampoo, relaxer, blades, extensions, nail polish…): what's in
// stock and what it's worth, what's running low or expiring. Receive stock (cost
// averages in), count it, record what was used in a service without charging,
// or what was spoilt. Items marked "Sold to clients" can go on a client's bill
// or be sold on their own (Sales).

import { C } from '@/utils/looks';
import salonsApi, { errorText, isOk, kes, type SalonProduct } from '@/api/salonsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';

import { Notice } from './shared';
import { t as tx } from '@/utils/i18n';

type Mode = 'RECEIVE' | 'COUNT' | 'USE' | 'WASTE';

export default function SalonStock() {
    const { theme, border } = useListTokens();
    const [rows, setRows] = useState<SalonProduct[]>([]);
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [edit, setEdit] = useState<SalonProduct | 'new' | null>(null);
    const [moveFor, setMoveFor] = useState<SalonProduct | null>(null);

    const load = useCallback(async () => {
        const res: any = await salonsApi.products().catch(() => null);
        if (isOk(res)) {
            setRows(res.data.products ?? []);
            setError(null);
        } else setError(errorText(res, tx("Could not load stock.")));
        setLoading(false);
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    const upsert = (p: SalonProduct) => setRows((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p].sort((a, b) => a.title.localeCompare(b.title))));
    const shown = useMemo(() => rows.filter((p) => p.title.toLowerCase().includes(q.trim().toLowerCase())), [rows, q]);
    const value = rows.reduce((s, p) => s + Number(p.stock_value || 0), 0);
    const low = rows.filter((p) => p.is_low).length;
    const soon = (p: SalonProduct) => !!p.expiry_date && new Date(p.expiry_date).getTime() - Date.now() < 30 * 86400000;

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row items-center justify-between gap-3">
                    <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Consumables')}</Text>
                    <SheetButton label={tx('Add item')} icon="add" onPress={() => setEdit('new')} />
                </View>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label={tx('Items')} value={String(rows.length)} />
                    <StatChip label={tx('Stock value')} value={kes(value)} />
                    <StatChip label={tx('Running low')} value={String(low)} color={low ? C.quiet : undefined} />
                    <StatChip label={tx('Expiring ≤30 days')} value={String(rows.filter(soon).length)} color={rows.some(soon) ? C.danger : undefined} />
                </View>
                <SearchField value={q} onChangeText={setQ} placeholder={tx('Search stock…')} />
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Notice text={error} /> : null}
                {!loading && !rows.length && !error ? <Notice text={tx('Add the products you use and sell — stock goes down as they go on clients\' bills.')} tone="info" /> : null}
                {shown.map((p) => (
                    <Pressable key={p.id} onPress={() => setMoveFor(p)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                        <Ionicons name="cube-outline" size={20} color={theme.primary} />
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }} numberOfLines={1}>{p.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {p.sells_retail ? `${kes(p.price)} / ${p.unit}` : tx('Used in services only')} {tx('· cost {cost}', { cost: kes(p.cost) })}
                            </Text>
                            <View className="flex-row flex-wrap" style={{ gap: 4 }}>
                                {p.is_low ? <AdminBadgePill badge={{ label: tx('Low'), tone: 'warning' }} /> : null}
                                {soon(p) ? <AdminBadgePill badge={{ label: tx('Expires {expiry_date}', { expiry_date: p.expiry_date }), tone: 'danger' }} /> : null}
                                {!p.is_available ? <AdminBadgePill badge={{ label: tx('Off'), tone: 'neutral' }} /> : null}
                            </View>
                        </View>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                            {Number(p.stock)} <Text style={{ fontSize: 13, color: theme.textDark }}>{p.unit}</Text>
                        </Text>
                    </Pressable>
                ))}
            </ScrollView>
            {edit ? <ProductSheet product={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={(p) => (upsert(p), setEdit(null))} /> : null}
            {moveFor ? (
                <MoveSheet
                    product={moveFor}
                    onClose={() => setMoveFor(null)}
                    onSaved={(p) => (upsert(p), setMoveFor(null))}
                    onEdit={() => {
                        setEdit(moveFor);
                        setMoveFor(null);
                    }}
                />
            ) : null}
        </>
    );
}

function MoveSheet({ product, onClose, onSaved, onEdit }: { product: SalonProduct; onClose: () => void; onSaved: (p: SalonProduct) => void; onEdit: () => void }) {
    const [mode, setMode] = useState<Mode>('RECEIVE');
    const [qty, setQty] = useState('');
    const [cost, setCost] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any =
                mode === 'RECEIVE'
                    ? await salonsApi.receiveProduct(product.id, qty, cost || undefined, note || undefined)
                    : mode === 'COUNT'
                      ? await salonsApi.countProduct(product.id, qty)
                      : mode === 'USE'
                        ? await salonsApi.useProduct(product.id, qty, note || undefined)
                        : await salonsApi.wasteProduct(product.id, qty, note || undefined);
            if (isOk(res)) onSaved(res.data.product);
            else setError(errorText(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={product.title} subtitle={tx('{stock} {unit} in stock', { stock: Number(product.stock), unit: product.unit })} icon="cube-outline" width={500}>
            <View style={{ gap: 12 }}>
                <SegmentedControl<Mode>
                    variant="mobile"
                    value={mode}
                    onChange={setMode}
                    options={[
                        { key: 'RECEIVE', label: tx('Received') },
                        { key: 'COUNT', label: tx('Count') },
                        { key: 'USE', label: tx('Used') },
                        { key: 'WASTE', label: tx('Spoilt') },
                    ]}
                />
                <CustomTextField
                    label={mode === 'COUNT' ? tx('Counted ({unit})', { unit: product.unit }) : tx('Quantity ({unit})', { unit: product.unit })}
                    value={qty}
                    onChangeText={setQty}
                    keyboardType="decimal-pad"
                    hint={mode === 'USE' ? tx('Used up in a service and not charged to the client.') : undefined}
                />
                {mode === 'RECEIVE' ? <CustomTextField label={tx('Cost per {unit} (KES)', { unit: product.unit })} value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder={String(Number(product.cost))} /> : null}
                {mode !== 'COUNT' ? <CustomTextField label={mode === 'RECEIVE' ? tx('Supplier (optional)') : tx('Note (optional)')} value={note} onChangeText={setNote} /> : null}
                {error ? <Notice text={error} /> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} disabled={!qty.trim()} onPress={() => void save()} />
                <SheetButton label={tx('Edit item')} icon="create-outline" variant="secondary" onPress={onEdit} />
            </View>
        </AdminSheet>
    );
}

function ProductSheet({ product, onClose, onSaved }: { product: SalonProduct | null; onClose: () => void; onSaved: (p: SalonProduct) => void }) {
    const { theme } = useListTokens();
    const [v, setV] = useState({
        title: product?.title ?? '',
        unit: product?.unit ?? 'piece',
        price: product?.price ? String(Number(product.price)) : '',
        cost: product?.cost ? String(Number(product.cost)) : '',
        reorder_level: product?.reorder_level ? String(Number(product.reorder_level)) : '',
        expiry_date: product?.expiry_date ?? '',
        sells_retail: product?.sells_retail ?? true,
        is_available: product?.is_available ?? true,
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (k: keyof typeof v, x: any) => setV((p) => ({ ...p, [k]: x }));
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.saveProduct({ ...(product ? { id: product.id } : {}), ...v });
            if (isOk(res)) onSaved(res.data.product);
            else setError(errorText(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    const toggle = (label: string, k: 'sells_retail' | 'is_available', hint?: string) => (
        <View className="flex-row items-center" style={{ gap: 10 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{hint}</Text> : null}
            </View>
            <Switch value={v[k]} onValueChange={(x) => set(k, x)} />
        </View>
    );
    return (
        <AdminSheet visible onClose={onClose} title={product ? tx('Edit item') : tx('Add an item')} icon="cube-outline" width={520}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Item')} required value={v.title} onChangeText={(t) => set('title', t)} placeholder={tx('e.g. Dark & Lovely relaxer 250 ml')} />
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Counted in')} value={v.unit} onChangeText={(t) => set('unit', t)} placeholder={tx('piece, bottle, pack')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Warn below')} value={v.reorder_level} onChangeText={(t) => set('reorder_level', t)} keyboardType="decimal-pad" />
                    </View>
                </View>
                {toggle(tx("Sold to clients"), 'sells_retail', tx("Can go on a bill or be sold on its own."))}
                <View className="flex-row" style={{ gap: 10 }}>
                    {v.sells_retail ? (
                        <View style={{ flex: 1 }}>
                            <CustomTextField label={tx('Price to clients (KES)')} required value={v.price} onChangeText={(t) => set('price', t)} keyboardType="decimal-pad" />
                        </View>
                    ) : null}
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Buying cost (KES)')} value={v.cost} onChangeText={(t) => set('cost', t)} keyboardType="decimal-pad" />
                    </View>
                </View>
                <CustomTextField label={tx('Expiry date (optional)')} value={v.expiry_date} onChangeText={(t) => set('expiry_date', t)} placeholder="YYYY-MM-DD" />
                {toggle('In use', 'is_available')}
                {error ? <Notice text={error} /> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}
