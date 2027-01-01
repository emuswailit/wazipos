// components/common/units/UnitLadderFields.tsx — a product's units, one definition for every
// business (backend products/ladder.py). Formik fields:
//   units: [{ name, base_qty, is_stock_unit, can_sell, can_buy }]   (base unit first, base_qty 1)
//   base_measure: 'COUNT' | 'VOLUME' | 'MASS', base_content: what one base unit holds (25 ml, 1000 g)
//
//   sugar    kg (1)     · BAG holds 50 kg (stock unit)
//   whisky   tot (1)    · BOTTLE holds 30 tots (stock unit) · carton holds 360 tots
//   tablets  tablet (1) · strip holds 10 · BOX holds 100 (stock unit)
// Stock is counted in the stock unit; anything can be received in any "buy" unit and sold
// in any "sell" unit — converted through the base unit.

import { C } from '@/utils/looks';
import { ChoiceChips } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFormikContext } from 'formik';
import React from 'react';
import { Switch, Text, View } from 'react-native';
import { t as tx, tr } from '@/utils/i18n';

export interface LadderRow {
    name: string;
    base_qty: string;
    is_stock_unit: boolean;
    can_sell: boolean;
    can_buy: boolean;
}

const PRESETS: { label: string; measure: string; content: string; rows: LadderRow[] }[] = [
    { label: 'Whole item only', measure: 'COUNT', content: '', rows: [{ name: 'piece', base_qty: '1', is_stock_unit: true, can_sell: true, can_buy: true }] },
    {
        label: 'Bottle by the tot', measure: 'VOLUME', content: '25',
        rows: [
            { name: 'tot', base_qty: '1', is_stock_unit: false, can_sell: true, can_buy: false },
            { name: 'bottle', base_qty: '30', is_stock_unit: true, can_sell: true, can_buy: true },
            { name: 'carton', base_qty: '360', is_stock_unit: false, can_sell: true, can_buy: true },
        ],
    },
    {
        label: 'Bag by the kg', measure: 'MASS', content: '1000',
        rows: [
            { name: 'kg', base_qty: '1', is_stock_unit: false, can_sell: true, can_buy: false },
            { name: 'bag', base_qty: '50', is_stock_unit: true, can_sell: true, can_buy: true },
        ],
    },
    {
        label: 'Box of strips', measure: 'COUNT', content: '',
        rows: [
            { name: 'tablet', base_qty: '1', is_stock_unit: false, can_sell: true, can_buy: false },
            { name: 'strip', base_qty: '10', is_stock_unit: false, can_sell: true, can_buy: false },
            { name: 'box', base_qty: '100', is_stock_unit: true, can_sell: true, can_buy: true },
        ],
    },
    {
        label: 'Tray of eggs', measure: 'COUNT', content: '',
        rows: [
            { name: 'egg', base_qty: '1', is_stock_unit: false, can_sell: true, can_buy: false },
            { name: 'tray', base_qty: '30', is_stock_unit: true, can_sell: true, can_buy: true },
        ],
    },
];

const MEASURES = [
    { value: 'COUNT', label: 'Counted' },
    { value: 'VOLUME', label: 'Volume (ml)' },
    { value: 'MASS', label: 'Weight (g)' },
];

/** Form values from a product (its `units` ladder, else its older parts fields). */
export function ladderInitialValues(p: any) {
    const units = Array.isArray(p?.units) && p.units.length
        ? p.units.map((u: any) => ({ name: String(u.name), base_qty: String(u.base_qty), is_stock_unit: !!u.is_stock_unit, can_sell: u.can_sell !== false, can_buy: u.can_buy !== false }))
        : PRESETS[0].rows.map((r) => ({ ...r, name: String(p?.packaging || '').trim().toLowerCase().split(' ')[0] || 'piece' }));
    return {
        units,
        base_measure: String(p?.measure || 'COUNT'),
        base_content: p?.sold_in_parts && Number(p?.part_size) > 0 ? String(Number(p.part_size)) : '',
    };
}

/** What the product API takes. */
export function ladderPayload(values: any) {
    const rows: LadderRow[] = (values?.units ?? []).filter((r: LadderRow) => String(r.name).trim());
    return {
        units: rows.map((r) => ({ name: r.name.trim(), base_qty: Number(r.base_qty) || 0, is_stock_unit: r.is_stock_unit, can_sell: r.can_sell, can_buy: r.can_buy })),
        base_measure: values?.base_measure || 'COUNT',
        ...(String(values?.base_content ?? '').trim() ? { base_content: String(values.base_content).trim() } : {}),
    };
}

export default function UnitLadderFields() {
    const { theme, border } = useListTokens();
    const f = useFormikContext<any>();
    const rows: LadderRow[] = f.values.units ?? [];
    const set = (next: LadderRow[]): void => {
        void f.setFieldValue('units', next);
    };
    const update = (i: number, patch: Partial<LadderRow>): void => set(rows.map((r, j) => (j === i ? { ...r, ...patch } : patch.is_stock_unit ? { ...r, is_stock_unit: false } : r)));
    const sorted = [...rows].map((r, i) => ({ r, i })).sort((a, b) => (Number(a.r.base_qty) || 0) - (Number(b.r.base_qty) || 0));
    const base = sorted[0]?.r;
    const stock = rows.find((r) => r.is_stock_unit) ?? base;
    const measureUnit = f.values.base_measure === 'VOLUME' ? 'ml' : f.values.base_measure === 'MASS' ? 'g' : '';

    const preview = sorted
        .filter(({ r }) => Number(r.base_qty) > 1)
        .map(({ r }) => {
            const n = Number(r.base_qty);
            const s = Number(stock?.base_qty || 1);
            const inStock = s > 1 && n > s && n % s === 0 ? ` = ${n / s} ${stock?.name}s` : '';
            return `1 ${r.name}${inStock} = ${n} ${base?.name}${n === 1 ? '' : 's'}`;
        });

    return (
        <View style={{ gap: 10 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                {tx('The smallest unit it is ever sold in is the base (a tot, a kg, a tablet, a piece). Every other unit holds a whole number of it. Stock is counted in the stock unit; any “buy” unit can be received, any “sell” unit sold — at every shop, wholesaler, bar and hotel.')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {PRESETS.map((p) => (
                    <Pressable key={p.label} onPress={() => { set(p.rows.map((r) => ({ ...r }))); f.setFieldValue('base_measure', p.measure); f.setFieldValue('base_content', p.content); }}
                        style={{ paddingHorizontal: 10, height: 30, borderRadius: 999, borderWidth: 1, borderColor: border, justifyContent: 'center' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{tr(p.label)}</Text>
                    </Pressable>
                ))}
            </View>

            <ChoiceChips label={tx('The base unit is')} options={MEASURES} value={f.values.base_measure} onChange={(v: string) => f.setFieldValue('base_measure', v)} />
            {f.values.base_measure !== 'COUNT' ? (
                <CustomTextField name="base_content" label={tx('One {value} holds ({measureUnit})', { value: base?.name || tx('base unit'), measureUnit })} keyboardType="decimal-pad" placeholder={f.values.base_measure === 'VOLUME' ? '25' : '1000'} />
            ) : null}

            {sorted.map(({ r, i }, idx) => (
                <View key={i} style={{ gap: 6, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: r.is_stock_unit ? theme.primary : border }}>
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                        <View style={{ flex: 1.2 }}>
                            <CustomTextField label={idx === 0 ? tx('Base unit') : tx('Unit')} value={r.name} onChangeText={(t) => update(i, { name: t })} placeholder={idx === 0 ? tx('tot / kg / tablet / piece') : tx('bottle / bag / box / carton')} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <CustomTextField
                                label={idx === 0 ? tx('Holds') : tx('Holds ({value}s)', { value: base?.name || tx('base') })}
                                value={idx === 0 ? '1' : r.base_qty}
                                editable={idx !== 0}
                                onChangeText={(t) => update(i, { base_qty: t.replace(/\D/g, '') })}
                                keyboardType="number-pad"
                            />
                        </View>
                        {idx !== 0 ? (
                            <Pressable onPress={() => set(rows.filter((_, j) => j !== i))} style={{ paddingBottom: 12 }}>
                                <Ionicons name="trash-outline" size={18} color={C.danger} />
                            </Pressable>
                        ) : null}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                        <Pressable onPress={() => update(i, { is_stock_unit: true })} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name={r.is_stock_unit ? 'radio-button-on' : 'radio-button-off'} size={18} color={r.is_stock_unit ? theme.primary : theme.textDark} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Stock unit')}</Text>
                        </Pressable>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Sell')}</Text>
                            <Switch value={r.can_sell} onValueChange={(v) => update(i, { can_sell: v })} />
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Buy / receive')}</Text>
                            <Switch value={r.can_buy} onValueChange={(v) => update(i, { can_buy: v })} />
                        </View>
                    </View>
                </View>
            ))}
            <Pressable onPress={() => set([...rows, { name: '', base_qty: '', is_stock_unit: false, can_sell: true, can_buy: true }])} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="add-circle-outline" size={18} color={theme.primary} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('Add a unit (carton, crate, strip…)')}</Text>
            </Pressable>
            {preview.length ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{preview.join('  ·  ')}</Text>
            ) : null}
        </View>
    );
}
