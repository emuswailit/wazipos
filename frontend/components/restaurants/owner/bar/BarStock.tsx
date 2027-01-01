// components/restaurants/owner/bar/BarStock.tsx
//
// Drinks stock in bottles (+ tots in the open bottle). Receive bottles, count
// the stock (full bottles + tots left), record spills/breakage, and add / edit
// drinks — from the product catalogue or by name — with bottle size, tot size
// and prices for a bottle and a tot. Other bar items (cigarettes, condoms,
// snacks… kind ITEM) are sold by the piece. All of it works offline.

import { C } from '@/utils/looks';
import diningApi, { isOk, type CatalogueProduct, type Drink } from '@/api/diningApi';
import { AdminSheet, ChoiceChips, FormRow, SearchField, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SwitchField } from '@/components/common/SwitchField';
import { newDraftId } from '@/services/diningOutbox';
import { Ionicons } from '@expo/vector-icons';
import { Formik } from 'formik';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';

import { kes } from '../../shared';
import { stockLabel, type BarData } from './useBarData';
import { t as tx } from '@/utils/i18n';

/** How much of a bottle one tot takes: 1 / tots per bottle (set on the product), as the server does. */
function totFraction(d: any): number {
    const n = Number(d?.tots_per_bottle || 0);
    if (n > 0) return 1 / n;
    return d?.tot_ml && d?.volume_ml ? Number(d.tot_ml) / Number(d.volume_ml) : 0;
}

export function BarStock({ bar }: { bar: BarData }) {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [lowOnly, setLowOnly] = useState(false);
    const [openId, setOpenId] = useState<string | null>(null);
    const [form, setForm] = useState<Drink | 'new' | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const selected = bar.drinks.find((d) => d.id === openId) ?? null;
    const shown = useMemo(() => {
        const s = q.trim().toLowerCase();
        return bar.drinks.filter((d) => (!lowOnly || d.is_low) && (!s || `${d.title} ${d.category ?? ''}`.toLowerCase().includes(s)));
    }, [bar.drinks, q, lowOnly]);
    const worth = bar.drinks.reduce((s, d) => s + Math.max(0, Number(d.stock_bottles)) * Number(d.bottle_cost), 0);

    return (
        <>
            <ScrollView
                contentContainerStyle={{ padding: 12, gap: 10 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await bar.refresh(); setRefreshing(false); }} tintColor={theme.primary} />}
            >
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <SearchField value={q} onChangeText={setQ} placeholder={tx('Search drinks…')} variant="mobile" />
                    </View>
                    <SheetButton label={tx('Add item')} icon="add" onPress={() => setForm('new')} />
                </View>
                <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                    <Pressable onPress={() => setLowOnly((v) => !v)} className="flex-row items-center rounded-full px-3 h-8" style={{ gap: 5, borderWidth: 1, borderColor: lowOnly ? C.quiet : border, backgroundColor: lowOnly ? C.a(C.quiet, 0.1) : 'transparent' }}>
                        <Ionicons name="alert-circle-outline" size={14} color={lowOnly ? C.quiet : theme.textDark} />
                        <Text style={{ color: lowOnly ? C.quiet : theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Low stock · {count}', { count: bar.drinks.filter((d) => d.is_low).length })}</Text>
                    </Pressable>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{count} items · stock at cost {worth}', { count: bar.drinks.length, worth: kes(worth) })}</Text>
                </View>
                {shown.map((d) => (
                    <Pressable key={d.id} onPress={() => setOpenId(d.id)} className="flex-row items-center rounded-2xl p-3" style={{ gap: 12, backgroundColor: theme.panel, borderWidth: 1, borderColor: d.is_low ? C.a(C.quiet, 0.5) : border }}>
                        <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: d.sells_tots ? C.a(C.strong, 0.12) : `${theme.primary}14` }}>
                            <Ionicons name={d.kind === 'ITEM' ? 'pricetag-outline' : d.sells_tots ? 'wine' : 'beer-outline'} size={20} color={d.sells_tots ? C.strong : theme.primary} />
                        </View>
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>{d.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                                {d.kind === 'ITEM' ? tx('Bar item · {bottle_price} each', { bottle_price: kes(d.bottle_price) }) : tx('{volume_ml} ml · bottle {bottle_price}{value}', { volume_ml: d.volume_ml, bottle_price: kes(d.bottle_price), value: d.sells_tots ? ` · tot ${d.tot_ml} ml ${kes(d.tot_price)}` : '' })}
                            </Text>
                        </View>
                        <View className="items-end">
                            <Text style={{ color: d.is_low ? C.quiet : theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{stockLabel(d)}</Text>
                            {!d.is_available ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Hidden')}</Text> : null}
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {selected ? <DrinkSheet drink={selected} bar={bar} onClose={() => setOpenId(null)} onEdit={() => { setOpenId(null); setForm(selected); }} /> : null}
            {form ? <DrinkForm drink={form === 'new' ? null : form} bar={bar} onClose={() => setForm(null)} /> : null}
        </>
    );
}

/* ------------------------------------------------------------ receive / count / waste */

function DrinkSheet({ drink, bar, onClose, onEdit }: { drink: Drink; bar: BarData; onClose: () => void; onEdit: () => void }) {
    const { theme } = useListTokens();
    const [mode, setMode] = useState<'RECEIVE' | 'COUNT' | 'WASTE'>('RECEIVE');
    const [bottles, setBottles] = useState('');
    const [cost, setCost] = useState(String(Number(drink.bottle_cost) || ''));
    const [full, setFull] = useState(String(drink.full_bottles));
    const [tots, setTots] = useState(String(drink.open_bottle_tots ?? 0));
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

    const counted = Number(full || 0) + (drink.sells_tots && totFraction(drink) > 0 ? Number(tots || 0) * totFraction(drink) : 0);

    const save = async () => {
        setBusy(true);
        setMsg(null);
        try {
            const draft_id = newDraftId();
            let action = 'ReceiveDrinks';
            let payload: Record<string, any> = { drink: drink.id, draft_id };
            let local = Number(drink.stock_bottles);
            if (mode === 'RECEIVE') {
                payload = { ...payload, bottles, bottle_cost: cost, supplier: reason };
                local += Number(bottles || 0);
            } else if (mode === 'COUNT') {
                action = 'CountDrink';
                payload = { ...payload, counted_bottles: counted.toFixed(4), reason: reason || tx("Stock count") };
                local = counted;
            } else {
                action = 'WasteDrink';
                payload = { ...payload, ...(drink.sells_tots && Number(tots) && !Number(bottles) ? { tots } : { bottles }), reason: reason || tx("Spilled / broken") };
                local -= Number(bottles || 0) || Number(tots || 0) * totFraction(drink);
            }
            const r = await bar.write(action, payload, `${mode.toLowerCase()} ${drink.title}`);
            if (!r.ok) return setMsg({ text: r.error || tx('Not saved.'), ok: false });
            if (r.res?.data?.drink) bar.upsertDrink(r.res.data.drink);
            else {
                const stock = Math.max(0, local);
                const f = Math.floor(stock);
                bar.upsertDrink({ ...drink, stock_bottles: stock.toFixed(4), full_bottles: f, open_bottle_tots: drink.sells_tots && totFraction(drink) > 0 ? Math.floor((stock - f) / totFraction(drink) + 1e-9) : null });
            }
            setMsg({ text: r.queued ? tx('Saved offline — syncs when you’re back online.') : tx('Saved.'), ok: true });
            setBottles('');
            setReason('');
        } finally {
            setBusy(false);
        }
    };

    return (
        <AdminSheet visible onClose={onClose} title={drink.title} subtitle={tx('{stockLabel} · {volume_ml} ml', { stockLabel: stockLabel(drink), volume_ml: drink.volume_ml })} icon={drink.sells_tots ? 'wine-outline' : 'beer-outline'} width={540}>
            <View style={{ gap: 14 }}>
                <ChoiceChips<'RECEIVE' | 'COUNT' | 'WASTE'>
                    options={[
                        { value: 'RECEIVE', label: tx('Receive'), icon: 'download-outline' },
                        { value: 'COUNT', label: tx('Count'), icon: 'calculator-outline' },
                        { value: 'WASTE', label: tx('Spill / broken'), icon: 'warning-outline' },
                    ]}
                    value={mode}
                    onChange={(m) => { setMode(m); setMsg(null); }}
                />
                {mode === 'RECEIVE' ? (
                    <View style={{ gap: 10 }}>
                        <FormRow>
                            <CustomTextField label={tx('Bottles received')} value={bottles} onChangeText={setBottles} keyboardType="decimal-pad" placeholder="e.g. 12" />
                            <CustomTextField label={tx('Cost per bottle (KES)')} value={cost} onChangeText={setCost} keyboardType="decimal-pad" />
                        </FormRow>
                        <CustomTextField label={tx('Supplier (optional)')} value={reason} onChangeText={setReason} />
                    </View>
                ) : mode === 'COUNT' ? (
                    <View style={{ gap: 10 }}>
                        <FormRow>
                            <CustomTextField label={tx('Full bottles')} value={full} onChangeText={setFull} keyboardType="number-pad" />
                            {drink.sells_tots ? <CustomTextField label={tx('Tots left in the open bottle (of {tots_per_bottle})', { tots_per_bottle: drink.tots_per_bottle })} value={tots} onChangeText={setTots} keyboardType="number-pad" /> : null}
                        </FormRow>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {tx('Counted {counted} bottles · was {stock_bottles} ({value})', { counted: counted.toFixed(2), stock_bottles: Number(drink.stock_bottles).toFixed(2), value: (counted - Number(drink.stock_bottles)).toFixed(2) })}
                        </Text>
                    </View>
                ) : (
                    <View style={{ gap: 10 }}>
                        <FormRow>
                            <CustomTextField label={tx('Bottles')} value={bottles} onChangeText={setBottles} keyboardType="decimal-pad" placeholder="0" />
                            {drink.sells_tots ? <CustomTextField label={tx('…or tots')} value={tots} onChangeText={setTots} keyboardType="number-pad" placeholder="0" /> : null}
                        </FormRow>
                        <CustomTextField label={tx('What happened')} value={reason} onChangeText={setReason} placeholder={tx('e.g. Bottle broke')} />
                    </View>
                )}
                {msg ? <Text style={{ color: msg.ok ? C.strong : C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{msg.text}</Text> : null}
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <SheetButton label={tx('Save')} icon="checkmark" loading={busy} loadingLabel={tx('Saving…')} onPress={() => void save()} />
                    <SheetButton label={tx('Edit drink')} icon="create-outline" variant="secondary" onPress={onEdit} />
                </View>
            </View>
        </AdminSheet>
    );
}

/* ------------------------------------------------------------ add / edit */

const SIZES = [250, 330, 350, 500, 750, 1000];
const TOTS = [25, 30, 35, 50];

const schema = Yup.object({
    kind: Yup.string().oneOf(['DRINK', 'ITEM']),
    title: Yup.string().trim().required('Name it'),
    volume_ml: Yup.number().when('kind', { is: 'ITEM', then: (s) => s.notRequired(), otherwise: (s) => s.typeError('ml').min(50).max(5000).required() }),
    bottle_price: Yup.number().typeError('Enter a price').positive('Enter a price').required('Enter a price'),
    sells_tots: Yup.boolean(),
    tot_ml: Yup.number().when('sells_tots', { is: true, then: (s) => s.typeError('ml').min(10).required('Tot size'), otherwise: (s) => s.notRequired() }),
    tot_price: Yup.number().when('sells_tots', { is: true, then: (s) => s.typeError('Price').positive('Enter a price').required(tx("Tot price")), otherwise: (s) => s.notRequired() }),
});

function DrinkForm({ drink, bar, onClose }: { drink: Drink | null; bar: BarData; onClose: () => void }) {
    const { theme, border } = useListTokens();
    const [search, setSearch] = useState('');
    const [results, setResults] = useState<CatalogueProduct[] | null>(null);
    const [product, setProduct] = useState<CatalogueProduct | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (search.trim().length < 2 || !bar.isOnline) {
            setResults(null);
            return;
        }
        const t = setTimeout(async () => {
            const res: any = await diningApi.searchCatalogue(search.trim()).catch(() => null);
            setResults(isOk(res) ? res.data.products ?? [] : []);
        }, 350);
        return () => clearTimeout(t);
    }, [search, bar.isOnline]);

    return (
        <Formik
            initialValues={{
                kind: drink?.kind ?? 'DRINK',
                title: drink?.title ?? '',
                volume_ml: String(drink?.volume_ml ?? 750),
                bottle_price: drink ? String(Number(drink.bottle_price)) : '',
                bottle_cost: drink ? String(Number(drink.bottle_cost)) : '',
                sells_tots: drink?.sells_tots ?? false,
                tot_ml: String(drink?.tot_ml ?? 30),
                tot_price: drink ? String(Number(drink.tot_price) || '') : '',
                reorder_level: drink ? String(Number(drink.reorder_level)) : '2',
                is_available: drink?.is_available ?? true,
            }}
            validationSchema={schema}
            onSubmit={async (v) => {
                setError(null);
                const body = v.kind === 'ITEM' ? { ...v, sells_tots: false, volume_ml: '1' } : v;
                const r = await bar.write('SaveDrink', { ...(drink ? { id: drink.id } : {}), ...(product ? { product: product.id, bar_code: product.bar_code } : {}), ...body }, `${drink ? 'Edit' : 'Add'} ${v.title}`);
                if (!r.ok) return setError(r.error || tx('Not saved.'));
                if (r.res?.data?.drink) bar.upsertDrink(r.res.data.drink);
                if (r.queued) setError(tx('Saved offline — the drink appears once it syncs.'));
                else onClose();
            }}
        >
            {(f) => {
                const item = f.values.kind === 'ITEM';
                const fixed = !!(product?.parts?.sold_in_parts && product.parts.measure === 'VOLUME');
                const productTots = fixed ? Number(product?.parts?.parts_in_unit || product?.parts?.parts_per_unit || 0) : 0;
                const tpb = !item && f.values.sells_tots ? productTots || (Number(f.values.tot_ml) ? Math.floor(Number(f.values.volume_ml) / Number(f.values.tot_ml)) : 0) : 0;
                return (
                    <AdminSheet
                        visible
                        onClose={onClose}
                        title={drink ? (item ? tx('Edit bar item') : tx('Edit drink')) : item ? tx('Add a bar item') : tx('Add a drink')}
                        icon={item ? 'pricetag-outline' : 'wine-outline'}
                        width={600}
                        footer={<SheetButton label={drink ? tx('Save') : tx('Add')} icon="checkmark" loading={f.isSubmitting} loadingLabel={tx('Saving…')} onPress={() => f.handleSubmit()} grow />}
                    >
                        <View style={{ gap: 14 }}>
                            {!drink ? (
                                <View style={{ gap: 6 }}>
                                    <SearchField value={search} onChangeText={setSearch} placeholder={tx('Product catalogue')} variant="mobile" />
                                    {results === null && search.trim().length >= 2 && bar.isOnline ? <ActivityIndicator color={theme.primary} /> : null}
                                    {(results ?? []).slice(0, 8).map((p) => (
                                        <Pressable
                                            key={p.id}
                                            onPress={() => {
                                                setProduct(p);
                                                // The product sets the bottle size and tots per bottle (bars set only prices).
                                                if (p.parts?.sold_in_parts && p.parts.measure === 'VOLUME') {
                                                    f.setFieldValue('volume_ml', String(Math.round(Number(p.parts.content_per_unit))));
                                                    f.setFieldValue('sells_tots', true);
                                                    f.setFieldValue('tot_ml', String(Math.round(Number(p.parts.part_size))));
                                                }
                                                f.setFieldValue('title', p.title);
                                                setResults(null);
                                                setSearch('');
                                            }}
                                            className="flex-row items-center rounded-xl px-3 py-2"
                                            style={{ gap: 8, borderWidth: 1, borderColor: border }}
                                        >
                                            <Ionicons name="pricetag-outline" size={15} color={theme.textDark} />
                                            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }} numberOfLines={1}>{p.title}</Text>
                                        </Pressable>
                                    ))}
                                    {product ? <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('From the catalogue: {title}', { title: product.title })}</Text> : null}
                                </View>
                            ) : null}
                            <ChoiceChips<string>
                                label={tx('What is it?')}
                                options={[
                                    { value: 'DRINK', label: tx('Drink') },
                                    { value: 'ITEM', label: tx('Other bar item') },
                                ]}
                                value={f.values.kind}
                                onChange={(k) => f.setFieldValue('kind', k)}
                                hint={item ? tx('Sold by the piece: cigarettes, condoms, snacks, airtime…') : undefined}
                            />
                            <CustomTextField name="title" label={item ? tx('Item') : tx('Drink')} required placeholder={item ? tx('e.g. Sportsman cigarettes (single)') : tx('e.g. Jameson 750 ml')} />
                            {fixed && !item ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{volume_ml} ml bottle · {tpb} tots per bottle — set on the product for every bar; you set the prices.', { volume_ml: f.values.volume_ml, tpb })}
                                </Text>
                            ) : null}
                            {!item && !fixed ? (
                                <ChoiceChips<string>
                                    label={tx('Bottle size (ml)')}
                                    options={SIZES.map((s) => ({ value: String(s), label: s >= 1000 ? `${s / 1000} L` : tx("{s} ml", { s }) }))}
                                    value={f.values.volume_ml}
                                    onChange={(s) => f.setFieldValue('volume_ml', s)}
                                />
                            ) : null}
                            <FormRow>
                                <CustomTextField name="bottle_price" label={item ? tx('Price each (KES)') : tx('Bottle price (KES)')} required keyboardType="decimal-pad" />
                                <CustomTextField name="bottle_cost" label={item ? tx('Cost each') : tx('Cost per bottle')} keyboardType="decimal-pad" placeholder={tx('Optional')} />
                            </FormRow>
                            {!item ? <SwitchField name="sells_tots" label={tx('Also sold by the tot')} hint={tx('Spirits like whisky, gin or vodka.')} /> : null}
                            {!item && f.values.sells_tots ? (
                                <View style={{ gap: 10 }}>
                                    {fixed ? null : <ChoiceChips<string>
                                        label={tx('Tot size')}
                                        options={TOTS.map((t) => ({ value: String(t), label: tx("{t} ml", { t }) }))}
                                        value={f.values.tot_ml}
                                        onChange={(t) => f.setFieldValue('tot_ml', t)}
                                        hint={tpb ? tx('{tpb} tots per bottle', { tpb }) : undefined}
                                    />}
                                    <CustomTextField name="tot_price" label={tx('Tot price (KES)')} required keyboardType="decimal-pad" />
                                    {tpb && Number(f.values.tot_price) ? (
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                            {tx('A bottle sold as tots brings {kes} vs {bottle_price} as a bottle.', { kes: kes(tpb * Number(f.values.tot_price)), bottle_price: kes(f.values.bottle_price) })}
                                        </Text>
                                    ) : null}
                                </View>
                            ) : null}
                            <FormRow>
                                <CustomTextField name="reorder_level" label={item ? tx('Warn below (pieces)') : tx('Warn below (bottles)')} keyboardType="decimal-pad" />
                                <View style={{ flex: 1, justifyContent: 'center' }}>
                                    <SwitchField name="is_available" label={tx('On sale')} />
                                </View>
                            </FormRow>
                            {error ? <Text style={{ color: error.startsWith('Saved offline') ? C.quiet : C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
                        </View>
                    </AdminSheet>
                );
            }}
        </Formik>
    );
}
