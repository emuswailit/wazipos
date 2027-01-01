// components/salons/StaffBill.tsx
//
// Staff side of the one bill: what's on it (services + products), add a product
// from stock or an extra service, remove a line, and take payment — cash / card
// at the counter, or a mobile money prompt to the client's phone (into the
// WaziPOS collection account; paid out to the business's payout account).

import salonsApi, { errorText, isOk, kes, type SalonInvoice, type SalonProduct, type SalonServiceItem } from '@/api/salonsApi';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useStaffPaymentMethods } from '@/hooks/useStaffPaymentMethods';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { Chip, InvoicePayment, InvoiceView, Notice } from './shared';
import { t as tx } from '@/utils/i18n';

export default function StaffBill({
    invoice,
    products,
    services,
    onChanged,
    canAdd = true,
}: {
    invoice: SalonInvoice;
    products: SalonProduct[];
    services?: SalonServiceItem[];
    onChanged: (inv: SalonInvoice) => void;
    canAdd?: boolean;
}) {
    const { theme, border } = useListTokens();
    const { paymentMethodsList } = useStaffPaymentMethods();
    const [adding, setAdding] = useState<'PRODUCT' | 'SERVICE' | null>(null);
    const [qty, setQty] = useState<Record<string, number>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [methodId, setMethodId] = useState('');

    // Staff of the seller may take any method except credit; mobile money is a prompt to the client's phone.
    const methods = useMemo(() => {
        const list = (paymentMethodsList ?? []).filter((m: any) => m?.active !== false && String(m?.title ?? '').toUpperCase() !== 'CREDIT');
        const rank = (t: string) => (t === 'CASH' ? 0 : t === 'MOBILE MONEY' ? 1 : 2);
        return [...list].sort((a: any, b: any) => rank(String(a.title).toUpperCase()) - rank(String(b.title).toUpperCase()));
    }, [paymentMethodsList]);
    useEffect(() => {
        if (methods.length && !methods.some((m: any) => String(m.id) === methodId)) setMethodId(String(methods[0].id));
    }, [methods, methodId]);
    const method: any = methods.find((m: any) => String(m.id) === methodId);
    const isMomo = String(method?.title ?? '').toUpperCase() === 'MOBILE MONEY';
    const due = Number(invoice.amount_due);
    const sellable = products.filter((p) => p.is_available && p.sells_retail && Number(p.stock) > 0);

    const run = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        setError(null);
        try {
            const res: any = await fn();
            if (isOk(res)) onChanged(res.data.invoice);
            else setError(errorText(res, tx("That did not work.")));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const open = invoice.status !== 'CANCELLED';

    return (
        <View style={{ gap: 12 }}>
            <InvoiceView invoice={invoice} onVoid={open ? (id) => void run(id, () => salonsApi.voidLine(id)) : undefined} busyLine={busy} />

            {open && canAdd ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <Chip label={tx('Add product')} icon="cube-outline" active={adding === 'PRODUCT'} onPress={() => setAdding(adding === 'PRODUCT' ? null : 'PRODUCT')} />
                    {services?.length ? <Chip label={tx('Add service')} icon="cut-outline" active={adding === 'SERVICE'} onPress={() => setAdding(adding === 'SERVICE' ? null : 'SERVICE')} /> : null}
                </View>
            ) : null}

            {adding === 'PRODUCT' ? (
                <View className="rounded-2xl p-3" style={{ gap: 8, borderWidth: 1, borderColor: border }}>
                    {sellable.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('No products in stock that are sold to clients.')}</Text> : null}
                    {sellable.map((p) => {
                        const n = qty[p.id] ?? 1;
                        return (
                            <View key={p.id} className="flex-row items-center" style={{ gap: 8 }}>
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }} numberOfLines={1}>{p.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{price} / {unit} · {stock} left', { price: kes(p.price), unit: p.unit, stock: Number(p.stock) })}</Text>
                                </View>
                                <Pressable onPress={() => setQty((q) => ({ ...q, [p.id]: Math.max(1, n - 1) }))} hitSlop={6}>
                                    <Ionicons name="remove-circle-outline" size={22} color={theme.textDark} />
                                </Pressable>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, minWidth: 20, textAlign: 'center' }}>{n}</Text>
                                <Pressable onPress={() => setQty((q) => ({ ...q, [p.id]: Math.min(Number(p.stock), n + 1) }))} hitSlop={6}>
                                    <Ionicons name="add-circle-outline" size={22} color={theme.textDark} />
                                </Pressable>
                                <SheetButton label={tx('Add')} loading={busy === `p${p.id}`} loadingLabel="…" onPress={() => void run(`p${p.id}`, () => salonsApi.addProductLine(invoice.id, p.id, n))} />
                            </View>
                        );
                    })}
                </View>
            ) : null}
            {adding === 'SERVICE' && services ? (
                <View className="rounded-2xl p-3" style={{ gap: 8, borderWidth: 1, borderColor: border }}>
                    {services.filter((s) => s.is_available).map((s) => (
                        <View key={s.id} className="flex-row items-center" style={{ gap: 8 }}>
                            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{s.title} · {kes(s.price)}</Text>
                            <SheetButton label={tx('Add')} loading={busy === `s${s.id}`} loadingLabel="…" onPress={() => void run(`s${s.id}`, () => salonsApi.addServiceLine(invoice.id, s.id))} />
                        </View>
                    ))}
                </View>
            ) : null}

            {error ? <Notice text={error} /> : null}

            {open && due > 0 ? (
                <View className="rounded-2xl p-3" style={{ gap: 12, borderWidth: 1, borderColor: border }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Take payment · {due}', { due: kes(due) })}</Text>
                    {methods.length ? (
                        <ChoiceChips<string> label={tx('Paid by')} options={methods.map((m: any) => ({ value: String(m.id), label: String(m.title).charAt(0) + String(m.title).slice(1).toLowerCase() }))} value={methodId} onChange={setMethodId} />
                    ) : null}
                    {isMomo ? (
                        <InvoicePayment invoice={invoice} defaultPhone={invoice.customer_phone} onPaid={onChanged} label={tx('Send mobile money prompt · {due}', { due: kes(due) })} />
                    ) : (
                        <SheetButton label={tx('Record payment · {due}', { due: kes(due) })} icon="checkmark" loading={busy === 'pay'} onPress={() => void run('pay', () => salonsApi.recordPayment(invoice.id, methodId || null))} />
                    )}
                </View>
            ) : null}
        </View>
    );
}
