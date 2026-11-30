// components/common/units/ReceiveAsPicker.tsx — "Received as": pick the unit stock arrived in
// (carton, bag, bottle…) from the product's ladder (utils/units.ts). Quantity and prices are
// then entered per that unit and converted to the stock unit (receiveInStock).

import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { rungsOf, stockRung, type Rung } from '@/utils/units';
import React from 'react';
import { Text, View } from 'react-native';

/** Units stock can arrive in: buyable, the stock unit or bigger (stock arrives sealed). */
export function buyRungs(product: any): Rung[] {
    const s = stockRung(product);
    return rungsOf(product).filter((r) => r.can_buy && (!s || r.base_qty >= s.base_qty));
}

/** A receipt in `code` as stock units: quantity x ratio, prices / ratio. */
export function receiveInStock(product: any, code: string | null | undefined, quantity: number, prices: Record<string, string | number | null | undefined>) {
    const s = stockRung(product);
    const r = rungsOf(product).find((x) => x.code === code);
    const ratio = r && s && r.base_qty >= s.base_qty ? Math.max(1, Math.round(r.base_qty / s.base_qty)) : 1;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(prices)) {
        if (v === null || v === undefined || String(v).trim() === '') continue;
        out[k] = (Number(v) / ratio).toFixed(2);
    }
    return { quantity: Math.round(Number(quantity || 0) * ratio), prices: out, ratio, stockName: s?.name ?? 'unit' };
}

export default function ReceiveAsPicker({ product, value, onChange, quantity }: { product: any; value: string | null | undefined; onChange: (code: string) => void; quantity?: number | string }) {
    const { theme, border } = useListTokens();
    const rungs = buyRungs(product);
    if (rungs.length < 2) return null;
    const s = stockRung(product);
    const current = rungs.find((r) => r.code === value) ?? s ?? rungs[0];
    const ratio = s && current ? Math.max(1, Math.round(current.base_qty / s.base_qty)) : 1;
    const q = Number(quantity || 0);
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>Received as</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {rungs.map((r) => {
                    const on = current?.code === r.code;
                    return (
                        <Pressable key={r.code} onPress={() => onChange(r.code)} style={{ paddingHorizontal: 12, height: 32, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : border, justifyContent: 'center', backgroundColor: on ? `${theme.primary}14` : theme.panel }}>
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{r.name}</Text>
                        </Pressable>
                    );
                })}
            </View>
            {ratio > 1 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                    Quantity and prices per {current?.name}. {q > 0 ? `${q} ${current?.name}${q === 1 ? '' : 's'} = ${q * ratio} ${s?.plural || `${s?.name}s`} in stock.` : `1 ${current?.name} = ${ratio} ${s?.plural || `${s?.name}s`}.`}
                </Text>
            ) : null}
        </View>
    );
}
