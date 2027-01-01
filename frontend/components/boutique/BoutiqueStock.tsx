// components/boutique/BoutiqueStock.tsx — Sizes & colours at every tier: shops / boutiques,
// wholesalers, distributors and manufacturers (backend products/variants.py). Manufacturers
// "make" batches per size / colour; everyone else "receives" stock lines.
//
// Items are generic products ("Men's slim-fit chinos"); each size / colour is a variant.
// Here the shop: adds an item, picks its sizes and colours (the grid), receives stock per
// size / colour (each becomes its own stock line), sets prices (one for all or per size /
// colour) and sees what's left. Selling is the normal till: "CHINOS — 32 / NAVY".

import { C } from '@/utils/looks';
import boutiqueApi, { COLOR_SWATCHES, draftId, errorText, isOk, kes, type BoutiqueProduct, type SizeScale, type VariantStock } from '@/api/boutiqueApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SegmentedControl, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Chip, Notice } from '@/components/salons/shared';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Tab = 'STOCK' | 'RECEIVE' | 'PRICES' | 'SIZES';

const MANUFACTURERS = ['GeneralManufacturer', 'PharmaceuticalManufacturer', 'AgrovetManufacturer', 'Publisher'];
const BATCHED = [...MANUFACTURERS, 'GeneralDistributor', 'PharmaceuticalDistributor', 'AgrovetDistributor', 'GeneralWholesaler', 'PharmaceuticalWholesaler', 'AgrovetWholesaler'];

/** Manufacturers make batches; others receive stock. */
function useTier() {
    const { user } = useAuth() as any;
    const type = String(user?.entity_type ?? user?.entity?.entity_type ?? '');
    const maker = MANUFACTURERS.includes(type);
    return { maker, batched: BATCHED.includes(type), receiveLabel: maker ? tx('Make') : tx('Receive'), sellerWord: maker ? 'distributors' : 'buyers' };
}

export default function BoutiqueStock() {
    const { theme, border, cardShadow } = useListTokens();
    const tier = useTier();
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<BoutiqueProduct[]>([]);
    const [scales, setScales] = useState<SizeScale[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<BoutiqueProduct | null>(null);
    const [creating, setCreating] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        const res: any = await boutiqueApi.catalogue(q.trim() || undefined).catch(() => null);
        setLoading(false);
        if (isOk(res)) {
            setRows(res.data.products ?? []);
            setError(null);
        } else setError(errorText(res, tx("Could not load your items.")));
    }, [q]);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    useEffect(() => {
        boutiqueApi.scales().then((r: any) => isOk(r) && setScales(r.data.scales ?? [])).catch(() => undefined);
    }, []);

    const replace = (p: BoutiqueProduct) => {
        setRows((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [p, ...prev]));
        setOpen(p);
    };

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 980, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Sizes & colours')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                    {tx('One item, many sizes and colours. Each size / colour has its own stock and price')}{tier.maker ? tx(' (a batch per size / colour)') : ''}{tx(', and sells like any product.')}
                </Text>
                <View className="flex-row" style={{ gap: 8, alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                        <SearchField value={q} onChangeText={setQ} placeholder={tx('Search items…')} />
                    </View>
                    <SheetButton label={tx('New item')} icon="add" onPress={() => setCreating(true)} />
                </View>
                {error ? <Notice text={error} /> : null}
                {loading && !rows.length ? <ActivityIndicator color={theme.primary} /> : null}
                {!loading && !rows.length && !error ? <Notice tone="info" text={tx('No items with sizes yet. Add your first — e.g. Men\'s slim-fit chinos.')} /> : null}
                {rows.map((p) => (
                    <Pressable key={p.id} onPress={() => setOpen(p)} style={[{ padding: 14, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 6 }, cardShadow]}>
                        <View className="flex-row items-center" style={{ gap: 10 }}>
                            <Ionicons name="shirt-outline" size={20} color={theme.primary} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>{p.title}</Text>
                            <AdminBadgePill badge={{ label: tx('{in_stock} in stock', { in_stock: p.in_stock }), tone: p.in_stock ? 'success' : 'neutral' } as any} />
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                            {[p.sizes.length ? `Sizes ${p.sizes.join(', ')}` : null, p.colors.length ? p.colors.join(', ') : null].filter(Boolean).join(' · ') || tx('No sizes or colours yet')}
                        </Text>
                        <View className="flex-row flex-wrap" style={{ gap: 4 }}>
                            {uniqueColors(p.variants).map((v) => (
                                <View key={v.color} style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 1, borderColor: border, backgroundColor: v.color_hex || '#ccc' }} />
                            ))}
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {creating ? <NewItemSheet scales={scales} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); replace(p); }} /> : null}
            {open ? <ItemSheet product={open} scales={scales} onClose={() => setOpen(null)} onChanged={replace} /> : null}
        </>
    );
}

function uniqueColors(vs: VariantStock[]) {
    const seen = new Map<string, VariantStock>();
    vs.forEach((v) => v.color && !seen.has(v.color) && seen.set(v.color, v));
    return [...seen.values()];
}

// ---------------------------------------------------------------- new item

function NewItemSheet({ scales, onClose, onCreated }: { scales: SizeScale[]; onClose: () => void; onCreated: (p: BoutiqueProduct) => void }) {
    const [title, setTitle] = useState('');
    const [scale, setScale] = useState('CLOTHING');
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async () => {
        setBusy(true);
        setError(null);
        const res: any = await boutiqueApi.createProduct({ title: title.trim(), size_scale: scale, description: description.trim() || undefined }).catch(() => null);
        setBusy(false);
        if (isOk(res)) onCreated(res.data.product);
        else setError(errorText(res, 'Not saved.'));
    };
    return (
        <AdminSheet visible onClose={onClose} title={tx('New item')} icon="shirt-outline" width={520}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Item')} required value={title} onChangeText={setTitle} placeholder={tx('e.g. Men\'s slim-fit chinos')} />
                <Text style={{ fontWeight: '600', fontSize: 13.5 }}>{tx('How is it sized?')}</Text>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {(scales.length ? scales : [{ value: 'CLOTHING', label: tx('Clothing XS–XXXL'), sizes: [] }]).map((s) => (
                        <Chip key={s.value} label={s.label} active={scale === s.value} onPress={() => setScale(s.value)} />
                    ))}
                </View>
                <CustomTextField label={tx('Description (optional)')} value={description} onChangeText={setDescription} multiline />
                <Notice tone="info" text={tx('Items are shared across WaziPOS (no price or stock). Next you pick its sizes and colours; your prices and stock are yours alone.')} />
                {error ? <Notice text={error} /> : null}
                <SheetButton label={tx('Add item')} icon="checkmark" loading={busy} disabled={title.trim().length < 3} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}

// ---------------------------------------------------------------- one item

function ItemSheet({ product, scales, onClose, onChanged }: { product: BoutiqueProduct; scales: SizeScale[]; onClose: () => void; onChanged: (p: BoutiqueProduct) => void }) {
    const tier = useTier();
    const [tab, setTab] = useState<Tab>(product.variants.length ? 'STOCK' : 'SIZES');
    return (
        <AdminSheet visible onClose={onClose} title={product.title} subtitle={tx('{count} sizes / colours · {in_stock} in stock', { count: product.variants.length, in_stock: product.in_stock })} icon="shirt-outline" width={760}>
            <View style={{ gap: 12 }}>
                <SegmentedControl<Tab>
                    variant="mobile"
                    value={tab}
                    onChange={setTab}
                    options={[
                        { key: 'STOCK', label: tx('Stock') },
                        { key: 'RECEIVE', label: tier.receiveLabel },
                        { key: 'PRICES', label: tx('Prices') },
                        { key: 'SIZES', label: tx('Sizes & colours') },
                    ]}
                />
                {tab === 'STOCK' ? <StockGrid product={product} /> : null}
                {tab === 'RECEIVE' ? <ReceiveGrid product={product} onDone={(p) => { onChanged(p); setTab('STOCK'); }} /> : null}
                {tab === 'PRICES' ? <PriceGrid product={product} onDone={(p) => { onChanged(p); setTab('STOCK'); }} /> : null}
                {tab === 'SIZES' ? <SizesEditor product={product} scales={scales} onDone={(p) => { onChanged(p); setTab('RECEIVE'); }} /> : null}
            </View>
        </AdminSheet>
    );
}

/** Rows = sizes, columns = colours; each cell = one variant. */
function useGrid(product: BoutiqueProduct) {
    return useMemo(() => {
        const sizes = product.sizes.length ? product.sizes : [''];
        const colors = product.colors.length ? product.colors : [''];
        const at = (size: string, color: string) => product.variants.find((v) => v.size === size && v.color === color) ?? null;
        const hex = (color: string) => product.variants.find((v) => v.color === color)?.color_hex || '#ccc';
        return { sizes, colors, at, hex };
    }, [product]);
}

function GridFrame({ product, cell }: { product: BoutiqueProduct; cell: (v: VariantStock) => React.ReactNode }) {
    const { theme, border } = useListTokens();
    const { sizes, colors, at, hex } = useGrid(product);
    if (!product.variants.length) return <Notice tone="info" text={tx('Pick the sizes and colours first (Sizes & colours).')} />;
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ gap: 6 }}>
                <View className="flex-row" style={{ gap: 6 }}>
                    <View style={{ width: 64 }} />
                    {colors.map((c) => (
                        <View key={c || 'none'} style={{ width: 112, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            {c ? <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: border, backgroundColor: hex(c) }} /> : null}
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }} numberOfLines={1}>{c || tx('Colour')}</Text>
                        </View>
                    ))}
                </View>
                {sizes.map((s) => (
                    <View key={s || 'none'} className="flex-row items-center" style={{ gap: 6 }}>
                        <Text style={{ width: 64, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{s || tx('Size')}</Text>
                        {colors.map((c) => {
                            const v = at(s, c);
                            return (
                                <View key={`${s}-${c}`} style={{ width: 112, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: border, padding: 6, justifyContent: 'center', opacity: v ? 1 : 0.35 }}>
                                    {v ? cell(v) : <Text style={{ color: theme.textDark, fontSize: 12.5 }}>—</Text>}
                                </View>
                            );
                        })}
                    </View>
                ))}
            </View>
        </ScrollView>
    );
}

function StockGrid({ product }: { product: BoutiqueProduct }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 8 }}>
            <GridFrame
                product={product}
                cell={(v) => (
                    <>
                        <Text style={{ color: (v.in_stock ?? 0) > 0 ? theme.text : C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('{value} left', { value: v.in_stock ?? 0 })}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{v.price ? kes(v.price) : tx('no price')}</Text>
                    </>
                )}
            />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Each size / colour sells as its own line — at the till, in your online listing and in orders from your buyers.')}</Text>
        </View>
    );
}

function ReceiveGrid({ product, onDone }: { product: BoutiqueProduct; onDone: (p: BoutiqueProduct) => void }) {
    const { theme } = useListTokens();
    const tier = useTier();
    const [batch, setBatch] = useState('');
    const [qty, setQty] = useState<Record<string, string>>({});
    const [buy, setBuy] = useState('');
    const [sell, setSell] = useState(product.variants.find((v) => v.price)?.price ? String(Number(product.variants.find((v) => v.price)!.price)) : '');
    const [invoice, setInvoice] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [draft] = useState(draftId);
    const total = Object.values(qty).reduce((a, b) => a + (Number(b) || 0), 0);
    const save = async () => {
        setBusy(true);
        setError(null);
        const lines = Object.entries(qty).filter(([, n]) => Number(n) > 0).map(([variant, n]) => ({ variant, quantity: Number(n) }));
        const res: any = await boutiqueApi.receive({ product: product.id, draft_id: draft, unit_buying_price: buy || '0', unit_selling_price: sell, supplier_invoice: invoice || undefined, batch: batch.trim() || undefined, lines }).catch(() => null);
        setBusy(false);
        if (isOk(res)) onDone(res.data.product);
        else setError(errorText(res, tx("Stock not received.")));
    };
    return (
        <View style={{ gap: 10 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tier.maker ? tx('How many of each did you make?') : tx('How many of each arrived?')}</Text>
            <GridFrame
                product={product}
                cell={(v) => (
                    <CustomTextField value={qty[v.id] ?? ''} onChangeText={(t) => setQty((p) => ({ ...p, [v.id]: t.replace(/\D/g, '') }))} keyboardType="number-pad" placeholder="0" />
                )}
            />
            <View className="flex-row" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tier.maker ? tx('Production cost each (KES)') : tx('Cost each (KES)')} value={buy} onChangeText={setBuy} keyboardType="decimal-pad" />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Selling price (KES)')} required value={sell} onChangeText={setSell} keyboardType="decimal-pad" hint={tx('Change single sizes later under Prices')} />
                </View>
            </View>
            {tier.batched ? <CustomTextField label={tier.maker ? tx('Batch number') : tx('Batch (optional)')} value={batch} onChangeText={setBatch} placeholder={tier.maker ? 'e.g. 2026-11-A' : ''} /> : null}
            {!tier.maker ? <CustomTextField label={tx('Supplier invoice (optional)')} value={invoice} onChangeText={setInvoice} /> : null}
            {error ? <Notice text={error} /> : null}
            <SheetButton label={tx("{receiveLabel} {total} piece{value}", { receiveLabel: tier.receiveLabel, total, value: total === 1 ? '' : 's' })} icon="download-outline" loading={busy} disabled={!total || !(Number(sell) > 0)} onPress={() => void save()} />
        </View>
    );
}

function PriceGrid({ product, onDone }: { product: BoutiqueProduct; onDone: (p: BoutiqueProduct) => void }) {
    const { theme } = useListTokens();
    const [every, setEvery] = useState('');
    const [per, setPer] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const stocked = product.variants.some((v) => (v.lines ?? 0) > 0);
    const save = async () => {
        setBusy(true);
        setError(null);
        const prices = Object.fromEntries(Object.entries(per).filter(([, p]) => Number(p) > 0));
        const res: any = await boutiqueApi.setPrices(product.id, every || undefined, Object.keys(prices).length ? prices : undefined).catch(() => null);
        setBusy(false);
        if (isOk(res)) onDone(res.data.product);
        else setError(errorText(res, tx("Prices not saved.")));
    };
    if (!stocked) return <Notice tone="info" text={tx('Prices sit on your stock — receive some first, then adjust prices here.')} />;
    return (
        <View style={{ gap: 10 }}>
            <CustomTextField label={tx('One price for every size and colour (KES)')} value={every} onChangeText={setEvery} keyboardType="decimal-pad" />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('…or set some on their own (e.g. XXL costs more):')}</Text>
            <GridFrame
                product={product}
                cell={(v) =>
                    (v.lines ?? 0) > 0 ? (
                        <CustomTextField value={per[v.id] ?? ''} onChangeText={(t) => setPer((p) => ({ ...p, [v.id]: t }))} keyboardType="decimal-pad" placeholder={v.price ? String(Number(v.price)) : 'price'} />
                    ) : (
                        <Text style={{ color: theme.textDark, fontSize: 12.5 }}>{tx('not stocked')}</Text>
                    )
                }
            />
            {error ? <Notice text={error} /> : null}
            <SheetButton label={tx('Save prices')} icon="pricetag-outline" loading={busy} disabled={!every && !Object.values(per).some((p) => Number(p) > 0)} onPress={() => void save()} />
        </View>
    );
}

function SizesEditor({ product, scales, onDone }: { product: BoutiqueProduct; scales: SizeScale[]; onDone: (p: BoutiqueProduct) => void }) {
    const { theme, border } = useListTokens();
    const scale = scales.find((s) => s.value === product.size_scale);
    const [sizes, setSizes] = useState<string[]>(product.sizes.length ? product.sizes : scale?.sizes ?? []);
    const [colors, setColors] = useState<{ name: string; hex: string }[]>(
        product.colors.map((c) => ({ name: c, hex: product.variants.find((v) => v.color === c)?.color_hex || '' })),
    );
    const [customSize, setCustomSize] = useState('');
    const [customColor, setCustomColor] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const toggleSize = (s: string) => setSizes((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
    const toggleColor = (c: { name: string; hex: string }) => setColors((p) => (p.some((x) => x.name === c.name) ? p.filter((x) => x.name !== c.name) : [...p, c]));
    const combos = Math.max(1, sizes.length) * Math.max(1, colors.length);
    const save = async () => {
        setBusy(true);
        setError(null);
        const res: any = await boutiqueApi.saveVariants(product.id, sizes, colors).catch(() => null);
        setBusy(false);
        if (isOk(res)) onDone(res.data.product);
        else setError(errorText(res, 'Not saved.'));
    };
    const allSizes = Array.from(new Set([...(scale?.sizes ?? []), ...sizes]));
    return (
        <View style={{ gap: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Sizes')}</Text>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {allSizes.map((s) => <Chip key={s} label={s} active={sizes.includes(s)} onPress={() => toggleSize(s)} />)}
            </View>
            <View className="flex-row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField value={customSize} onChangeText={setCustomSize} placeholder={tx('Another size, e.g. 44 or 32x34')} />
                </View>
                <SheetButton label={tx('Add')} variant="secondary" onPress={() => { const s = customSize.trim().toUpperCase(); if (s && !sizes.includes(s)) setSizes((p) => [...p, s]); setCustomSize(''); }} />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Colours')}</Text>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {[...COLOR_SWATCHES, ...colors.filter((c) => !COLOR_SWATCHES.some((s) => s.name === c.name))].map((c) => {
                    const on = colors.some((x) => x.name === c.name);
                    return (
                        <Pressable key={c.name} onPress={() => toggleColor(c)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 34, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : theme.panel }}>
                            <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: border, backgroundColor: c.hex || '#ccc' }} />
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{c.name}</Text>
                        </Pressable>
                    );
                })}
            </View>
            <View className="flex-row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField value={customColor} onChangeText={setCustomColor} placeholder={tx('Another colour, e.g. Mustard')} />
                </View>
                <SheetButton label={tx('Add')} variant="secondary" onPress={() => { const c = customColor.trim(); if (c && !colors.some((x) => x.name.toLowerCase() === c.toLowerCase())) setColors((p) => [...p, { name: c, hex: '' }]); setCustomColor(''); }} />
            </View>
            <Notice tone="info" text={tx("{combos} size / colour combination{value}. Ones already there are kept; removing a chip here doesn't delete stock.", { combos, value: combos === 1 ? '' : 's' })} />
            {error ? <Notice text={error} /> : null}
            <SheetButton label={tx('Save sizes & colours')} icon="checkmark" loading={busy} disabled={!sizes.length && !colors.length} onPress={() => void save()} />
        </View>
    );
}
