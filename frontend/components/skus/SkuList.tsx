// components/skus/SkuList.tsx — Items & prices: a business's SKUs at any tier (shops, wholesalers,
// distributors, manufacturers). One row per thing sold (product + size / colour), with its
// total stock across deliveries. Set the one selling price (copied to every delivery), the
// business's own code, the reorder level, and whether buyers see it; see its deliveries
// in the order they'll be sold (expiring first).

import { C } from '@/utils/looks';
import skusApi, { errorText, isOk, type SkuLineRow, type SkuRow, type StockMovementRow } from '@/api/skusApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Chip, Notice } from '@/components/salons/shared';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Scope = '' | 'IN_STOCK' | 'REORDER';
const kes = (v: unknown) => (v == null ? '—' : `KES ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);

export default function SkuList() {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [scope, setScope] = useState<Scope>('');
    const [rows, setRows] = useState<SkuRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<SkuRow | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        const res: any = await skusApi.mine(q.trim() || undefined, scope).catch(() => null);
        setLoading(false);
        if (isOk(res)) {
            setRows(res.data.skus ?? []);
            setError(null);
        } else setError(errorText(res, tx("Could not load your items.")));
    }, [q, scope]);
    useFocusEffect(
        useCallback(() => {
            const t = setTimeout(() => void load(), 250);
            return () => clearTimeout(t);
        }, [load]),
    );

    const reorder = rows.filter((r) => r.below_reorder).length;

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 1000, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Items & prices')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                    {tx('Each item is one row however many deliveries it came in. Its price is the price of all its stock; sales and orders take the stock that expires first.')}
                </Text>
                <SearchField value={q} onChangeText={setQ} placeholder={tx('Name, code or barcode')} />
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <Chip label={tx('All')} active={!scope} onPress={() => setScope('')} />
                    <Chip label={tx('In stock')} active={scope === 'IN_STOCK'} onPress={() => setScope('IN_STOCK')} />
                    <Chip label={tx('To reorder{value}', { value: reorder && scope !== 'REORDER' ? ` · ${reorder}` : '' })} icon="alert-circle-outline" active={scope === 'REORDER'} onPress={() => setScope('REORDER')} />
                </View>
                {error ? <Notice text={error} /> : null}
                {loading && !rows.length ? <ActivityIndicator color={theme.primary} /> : null}
                {!loading && !rows.length && !error ? <Notice tone="info" text={tx('No items yet — they appear as stock is received.')} /> : null}
                {rows.map((r) => (
                    <Pressable key={r.sku} onPress={() => setOpen(r)} style={{ padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 4, opacity: r.is_active ? 1 : 0.55 }}>
                        <View className="flex-row items-center" style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14, flex: 1 }} numberOfLines={1}>{r.title}</Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {kes(r.price)}{r.sells_in_parts && r.part_price ? ` · ${kes(r.part_price)}/${r.part_label || 'part'}` : ''}
                            </Text>
                        </View>
                        <View className="flex-row items-center flex-wrap" style={{ gap: 6 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{r.code}</Text>
                            <Text style={{ color: r.in_stock > 0 ? theme.text : C.danger, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('· {in_stock} in stock', { in_stock: r.in_stock })}</Text>
                            {r.next_expiry ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('· next expiry {next_expiry}', { next_expiry: r.next_expiry })}</Text> : null}
                            {r.below_reorder ? <AdminBadgePill badge={{ label: tx('Reorder'), tone: 'warning' } as any} /> : null}
                            {!r.is_listed ? <AdminBadgePill badge={{ label: tx('Hidden from buyers'), tone: 'neutral' } as any} /> : null}
                            {r.supply_class !== 'OTC' ? <AdminBadgePill badge={{ label: r.supply_class === 'CONTROLLED' ? tx('Controlled') : tx('Prescription'), tone: 'danger' } as any} /> : null}
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {open ? (
                <SkuSheet
                    row={open}
                    onClose={() => setOpen(null)}
                    onSaved={(r) => {
                        setRows((p) => p.map((x) => (x.sku === r.sku ? r : x)));
                        setOpen(r);
                    }}
                />
            ) : null}
        </>
    );
}

function SkuSheet({ row, onClose, onSaved }: { row: SkuRow; onClose: () => void; onSaved: (r: SkuRow) => void }) {
    const { theme, border } = useListTokens();
    const [code, setCode] = useState(row.code);
    const [price, setPrice] = useState(row.price ? String(Number(row.price)) : '');
    const [reorder, setReorder] = useState(String(row.reorder_level ?? 0));
    const [partPrice, setPartPrice] = useState(row.part_price ? String(Number(row.part_price)) : '');
    const [listed, setListed] = useState(row.is_listed);
    const [active, setActive] = useState(row.is_active);
    const [lines, setLines] = useState<SkuLineRow[] | null>(null);
    const [moves, setMoves] = useState<StockMovementRow[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        skusApi.lines(row.sku).then((res: any) => isOk(res) && setLines(res.data.detail.lines ?? [])).catch(() => setLines([]));
        // Every receipt, sale (whole or parts), return, count and adjustment of this item.
        skusApi.movements({ sku: row.sku }).then((res: any) => setMoves(isOk(res) ? res.data.movements ?? [] : [])).catch(() => setMoves([]));
    }, [row.sku]);

    const save = async () => {
        setBusy(true);
        setMsg(null);
        const res: any = await skusApi
            .update(row.sku, {
                ...(code.trim() !== row.code ? { code: code.trim() } : {}),
                ...(price && Number(price) !== Number(row.price ?? 0) ? { selling_price: price } : {}),
                ...(row.sells_in_parts && partPrice && Number(partPrice) !== Number(row.part_price ?? 0) ? { part_price: partPrice } : {}),
                reorder_level: Number(reorder) || 0,
                is_listed: listed,
                is_active: active,
            })
            .catch(() => null);
        setBusy(false);
        if (isOk(res)) {
            onSaved(res.data.sku);
            setMsg({ ok: true, text: tx('Saved. The price now applies to all its stock.') });
        } else setMsg({ ok: false, text: errorText(res, 'Not saved.') });
    };

    const toggle = (label: string, hint: string, value: boolean, onChange: (v: boolean) => void) => (
        <View className="flex-row items-center" style={{ gap: 10 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{label}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{hint}</Text>
            </View>
            <Switch value={value} onValueChange={onChange} />
        </View>
    );

    return (
        <AdminSheet visible onClose={onClose} title={row.title} subtitle={tx('{code} · {in_stock} in stock', { code: row.code, in_stock: row.in_stock })} icon="pricetag-outline" width={620}>
            <View style={{ gap: 12 }}>
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Selling price (KES)')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" hint={tx('Applies to every delivery of this item')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Reorder at (units)')} value={reorder} onChangeText={(t) => setReorder(t.replace(/\D/g, ''))} keyboardType="number-pad" hint={tx('0 = no alert')} />
                    </View>
                </View>
                {row.sells_in_parts ? (
                    <CustomTextField
                        label={tx('Price per {value} (KES)', { value: row.part_label || tx('part') })}
                        value={partPrice}
                        onChangeText={setPartPrice}
                        keyboardType="decimal-pad"
                        hint={tx('e.g. a tot of this bottle — one price for all its stock; poured from the open bottle first')}
                    />
                ) : null}
                <CustomTextField label={tx('Your code (SKU)')} value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" />
                {toggle(tx("Shown to buyers"), tx("In your online shop / marketplace listing"), listed, setListed)}
                {toggle('On sale', tx("Off: kept for records, not sold"), active, setActive)}
                {msg ? <Notice text={msg.text} tone={msg.ok ? 'success' : 'danger'} /> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />

                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14, marginTop: 6 }}>{tx('Deliveries (sold in this order)')}</Text>
                {lines === null ? <ActivityIndicator color={theme.primary} /> : null}
                {lines && !lines.length ? <Notice tone="info" text={tx('No stock left.')} /> : null}
                {(lines ?? []).map((l, i) => (
                    <View key={l.id} className="flex-row items-center" style={{ gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: border }}>
                        <Text style={{ width: 22, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13 }}>{i + 1}</Text>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('{quantity} left', { quantity: l.quantity })}{l.batch ? tx(' · batch {batch}', { batch: l.batch }) : ''}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {[l.expiry_date ? `expires ${l.expiry_date}` : 'no expiry', l.received ? `received ${l.received.slice(0, 10)}` : null].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                    </View>
                ))}

                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14, marginTop: 6 }}>{tx('Movements')}</Text>
                {moves === null ? <ActivityIndicator color={theme.primary} /> : null}
                {moves && !moves.length ? <Notice tone="info" text={tx('No movements recorded yet.')} /> : null}
                {(moves ?? []).slice(0, 100).map((m) => {
                    const into = Number(m.quantity) > 0;
                    return (
                        <View key={m.id} className="flex-row items-center" style={{ gap: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: border }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                                    {m.kind_label}{m.reference ? ` · ${m.reference}` : ''}
                                </Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {[new Date(m.created).toLocaleString(), m.batch ? `batch ${m.batch}` : null, m.by].filter(Boolean).join(' · ')}
                                </Text>
                            </View>
                            <Text style={{ color: into ? C.strong : C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>{m.description || m.quantity}</Text>
                        </View>
                    );
                })}
            </View>
        </AdminSheet>
    );
}
