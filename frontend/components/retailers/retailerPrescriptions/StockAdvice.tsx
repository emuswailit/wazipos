// components/retailers/retailerPrescriptions/StockAdvice.tsx
//
// Stock and cost while digitizing (backend retailers/utils/rx_stock.py):
//   useStockAdvice(prescriptionId)   every medicine's advice, refetched when the medicines change
//   useLiveAdvice(product, prep, qty) one medicine being typed in (debounced)
//   <StockAdviceCard>                status + price of the prescribed quantity; when short, close
//                                    alternatives in your stock (tap one to use it while adding)
//                                    and wholesalers with stock — "Add to order" puts it straight
//                                    on your open order (indent) to that wholesaler.
// Compact by default (one line); tap to open the options — made for phones first.

import { C } from '@/utils/looks';
import { pharmacyRxClient } from '@/api/retailerPrescriptionsApi';
import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { errorText } from '@/utils/apiFeedback';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { t } from '@/utils/i18n';

export interface StockSummary {
    in_stock: number;
    covers: boolean;
    unit_price: string | null;
    cost: string | null;
    batch: string | null;
    product: string | null;
    product_title: string | null;
    expiry_date: string | null;
}
export interface Alternative extends StockSummary {
    why: string;
    preparation: string | null;
    preparation_title: string | null;
}
export interface WholesaleOffer {
    wholesaler: string;
    wholesaler_title: string;
    available: number;
    unit_price: string;
    wholesaler_receipt: string;
    product: string;
    product_title: string;
    expiry_date: string | null;
    suggested_quantity: number;
    cost: string;
}
export interface Advice {
    status: 'IN_STOCK' | 'PARTLY' | 'ALTERNATIVE' | 'OUT' | 'UNMATCHED';
    exact: StockSummary | null;
    alternatives: Alternative[];
    wholesalers: WholesaleOffer[];
    prescription_item?: string;
    title?: string;
    required?: number;
}
export interface PrescriptionAdvice {
    items: Advice[];
    total: string;
    in_stock: number;
    count: number;
}

const kes = (v: string | number | null | undefined) => `KES ${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;



const STATUS: Record<Advice['status'], { label: string; color: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
    IN_STOCK: { label: 'In stock', get color() { return C.strong; }, icon: 'checkmark-circle' },
    PARTLY: { label: 'Not enough', get color() { return C.quiet; }, icon: 'alert-circle' },
    ALTERNATIVE: { label: 'Not in stock · alternatives', get color() { return C.quiet; }, icon: 'swap-horizontal' },
    OUT: { label: 'Not in stock', get color() { return C.danger; }, icon: 'close-circle' },
    UNMATCHED: { label: 'Choose the medicine first', get color() { return C.quiet; }, icon: 'help-circle' },
};

async function fetchAdvice(payload: Record<string, any>) {
    const res: any = await pharmacyRxClient.post({ action: 'GetPrescriptionStockAdvice', ...payload });
    if (res.ok && res.data?.response_code === 0) return res.data.result;
    throw new Error(errorText(res, t("Couldn't check stock.")));
}

export function useStockAdvice(prescriptionId: string | null, refreshKey: string, enabled = true) {
    const [data, setData] = useState<PrescriptionAdvice | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const load = useCallback(async () => {
        if (!prescriptionId || !enabled) return;
        setLoading(true);
        try {
            setData(await fetchAdvice({ prescription_id: prescriptionId }));
            setError(null);
        } catch (e: any) {
            setError(e?.message ?? null);
        } finally {
            setLoading(false);
        }
    }, [prescriptionId, enabled]);
    useEffect(() => {
        void load();
    }, [load, refreshKey]);
    const byItem = (id: string) => data?.items.find((a) => a.prescription_item === String(id)) ?? null;
    return { data, error, loading, reload: load, byItem };
}

export function useLiveAdvice(product: string | null, preparation: string | null, quantity: number, enabled = true) {
    const [advice, setAdvice] = useState<Advice | null>(null);
    const [loading, setLoading] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        if (timer.current) clearTimeout(timer.current);
        if (!enabled || (!product && !preparation)) {
            setAdvice(null);
            return;
        }
        timer.current = setTimeout(async () => {
            setLoading(true);
            try {
                setAdvice(await fetchAdvice({ product: product || undefined, preparation: preparation || undefined, quantity }));
            } catch {
                setAdvice(null);
            } finally {
                setLoading(false);
            }
        }, 350);
        return () => {
            if (timer.current) clearTimeout(timer.current);
        };
    }, [product, preparation, quantity, enabled]);
    return { advice, loading };
}

export function StockAdviceCard({
    advice,
    loading,
    prescriptionItem,
    onPickAlternative,
    onOrdered,
    defaultOpen = false,
}: {
    advice: Advice | null;
    loading?: boolean;
    /** Set when the medicine is saved: wholesale orders are linked to it. */
    prescriptionItem?: string | null;
    /** While adding a medicine: use this in-stock alternative instead. */
    onPickAlternative?: (a: Alternative) => void;
    onOrdered?: (message: string) => void;
    defaultOpen?: boolean;
}) {
    const { theme, border } = useListTokens();
    const [open, setOpen] = useState(defaultOpen);
    if (!advice) {
        return loading ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <ActivityIndicator size="small" color={theme.primary} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Checking your stock…')}</Text>
            </View>
        ) : null;
    }
    const st = STATUS[advice.status];
    const ex = advice.exact;
    const hasMore = advice.alternatives.length > 0 || advice.wholesalers.length > 0;
    const headline =
        advice.status === 'IN_STOCK' && ex
            ? t("{label} · {in_stock} units · {value} each{value2}", { label: st.label, in_stock: ex.in_stock, value: kes(ex.unit_price), value2: advice.required ? ` · ${kes(ex.cost)} for ${advice.required}` : '' })
            : advice.status === 'PARTLY' && ex
              ? t("Only {in_stock} in stock{value} · {value2} each", { in_stock: ex.in_stock, value: advice.required ? ` of ${advice.required}` : '', value2: kes(ex.unit_price) })
              : st.label;
    return (
        <View style={{ gap: 8 }}>
            <Pressable onPress={() => hasMore && setOpen((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name={st.icon} size={15} color={st.color} />
                <Text style={{ flex: 1, color: st.color, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{headline}</Text>
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                {hasMore ? (
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>
                        {open ? t('Hide') : `${advice.alternatives.length ? 'Options' : 'Wholesalers'} (${advice.alternatives.length + advice.wholesalers.length})`}
                    </Text>
                ) : null}
            </Pressable>
            {open && advice.alternatives.length ? (
                <View style={{ gap: 6 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5, textTransform: 'uppercase' }}>{t('In your stock — your judgement')}</Text>
                    {advice.alternatives.map((a) => (
                        <View key={a.product ?? a.batch ?? a.why} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: border }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }} numberOfLines={2}>
                                    {a.product_title}
                                </Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('{why} · {in_stock} units · {unit_price} each', { why: a.why, in_stock: a.in_stock, unit_price: kes(a.unit_price) })}
                                </Text>
                            </View>
                            {onPickAlternative ? (
                                <Pressable onPress={() => onPickAlternative(a)} hitSlop={6}>
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{t('Use')}</Text>
                                </Pressable>
                            ) : null}
                        </View>
                    ))}
                </View>
            ) : null}
            {open && advice.wholesalers.length ? (
                <View style={{ gap: 6 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5, textTransform: 'uppercase' }}>{t('Wholesalers with stock')}</Text>
                    {advice.wholesalers.map((w) => (
                        <OfferRow key={w.wholesaler_receipt} offer={w} prescriptionItem={prescriptionItem ?? null} onOrdered={onOrdered} />
                    ))}
                </View>
            ) : null}
            {open && !advice.alternatives.length && !advice.wholesalers.length && advice.status !== 'IN_STOCK' ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('No wholesaler on WaziPOS has it in stock right now.')}</Text>
            ) : null}
        </View>
    );
}

function OfferRow({ offer, prescriptionItem, onOrdered }: { offer: WholesaleOffer; prescriptionItem: string | null; onOrdered?: (m: string) => void }) {
    const { theme, border, inputBg } = useListTokens();
    const [qty, setQty] = useState(String(offer.suggested_quantity || 1));
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const order = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await pharmacyRxClient.post({
                action: 'OrderPrescriptionItemFromWholesaler',
                prescription_item: prescriptionItem || undefined,
                wholesaler_receipt: offer.wholesaler_receipt,
                quantity: Number(qty) || 0,
            });
            if (res.ok && res.data?.response_code === 0) {
                const m = t("{quantity} × {product_title} on your order from {wholesaler_title} ({value})", { quantity: res.data.result.quantity, product_title: res.data.result.product_title, wholesaler_title: offer.wholesaler_title, value: kes(res.data.result.cost) });
                setDone(m);
                onOrdered?.(m);
            } else setError(errorText(res, t("Not added to your order.")));
        } catch {
            setError(t('Network error.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <View style={{ gap: 6, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }} numberOfLines={1}>
                        {offer.wholesaler_title}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>{t('{product_title} · {unit_price} each · {available} available', { product_title: offer.product_title, unit_price: kes(offer.unit_price), available: offer.available })}
                        {offer.expiry_date ? t(' · exp {expiry_date}', { expiry_date: offer.expiry_date }) : ''}
                    </Text>
                </View>
            </View>
            {done ? (
                <Text style={{ color: C.strong, fontFamily: theme.font.semibold, fontSize: 13 }}>✓ {done}</Text>
            ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TextInput
                        value={qty}
                        onChangeText={(v) => setQty(v.replace(/[^0-9]/g, ''))}
                        keyboardType="number-pad"
                        style={{ width: 72, height: 36, borderRadius: 10, paddingHorizontal: 10, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}
                    />
                    <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>= {kes(Number(offer.unit_price) * (Number(qty) || 0))}</Text>
                    <Pressable
                        onPress={() => void order()}
                        disabled={busy || !(Number(qty) > 0)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, height: 36, borderRadius: 10, backgroundColor: theme.primary, opacity: busy || !(Number(qty) > 0) ? 0.5 : 1 }}
                    >
                        {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="cart-outline" size={15} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13.5 }}>{t('Add to order')}</Text>
                    </Pressable>
                </View>
            )}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
