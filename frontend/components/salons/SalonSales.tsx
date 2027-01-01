// components/salons/SalonSales.tsx
//
// Bills: open bills to settle (visits and counter sales), paid bills, and a new
// counter sale — products sold on their own, without an appointment. A visit's
// bill carries its services and any products together, so the client pays once.

import { C } from '@/utils/looks';
import salonsApi, { errorText, isOk, kes, type SalonInvoice, type SalonProduct, type SalonServiceItem } from '@/api/salonsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SegmentedControl, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { when } from '@/components/restaurants/shared';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { Notice } from './shared';
import StaffBill from './StaffBill';
import { t } from '@/utils/i18n';

type Scope = 'open' | 'paid';

export default function SalonSales() {
    const { theme, border } = useListTokens();
    const [scope, setScope] = useState<Scope>('open');
    const [rows, setRows] = useState<SalonInvoice[]>([]);
    const [q, setQ] = useState('');
    const shown = useTextFilter(rows, q, (i) => [i.reference, i.customer_name, i.customer_phone]);
    const [products, setProducts] = useState<SalonProduct[]>([]);
    const [services, setServices] = useState<SalonServiceItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [selling, setSelling] = useState(false);

    const load = useCallback(async () => {
        try {
            const [inv, pr, st]: any[] = await Promise.all([salonsApi.invoices(scope), salonsApi.products(), salonsApi.setup()]);
            if (isOk(inv)) {
                setRows(inv.data.invoices ?? []);
                setError(null);
            } else setError(errorText(inv, t("Could not load bills.")));
            if (isOk(pr)) setProducts(pr.data.products ?? []);
            if (isOk(st)) setServices(st.data.setup.services ?? []);
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [scope]);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    const replace = (inv: SalonInvoice) => {
        setRows((p) => (p.some((x) => x.id === inv.id) ? p.map((x) => (x.id === inv.id ? inv : x)) : [inv, ...p]));
        void salonsApi.products().then((r: any) => isOk(r) && setProducts(r.data.products ?? []));
    };
    const open = rows.find((x) => x.id === openId) ?? null;

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row items-center justify-between gap-3">
                    <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{t('Sales & bills')}</Text>
                    <SheetButton label={t('Sell products')} icon="cart-outline" onPress={() => setSelling(true)} />
                </View>
                <SegmentedControl<Scope> variant="mobile" value={scope} onChange={setScope} options={[{ key: 'open', label: t('To pay') }, { key: 'paid', label: t('Paid') }]} />
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Notice text={error} /> : null}
                {!loading && !rows.length && !error ? <Notice text={scope === 'open' ? t('No bills waiting for payment.') : t('No paid bills yet.')} tone="info" /> : null}
                {rows.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Client, phone or bill')} /> : null}
                {q.trim() && !shown.length ? <Notice text={t('No bills match “{q}”.', { q: q.trim() })} tone="info" /> : null}
                {shown.map((inv) => (
                    <Pressable key={inv.id} onPress={() => setOpenId(inv.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                        <Ionicons name={inv.appointment ? 'cut-outline' : 'cart-outline'} size={20} color={theme.primary} />
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{inv.customer_name || t('Walk-in')}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {inv.reference} · {inv.appointment ? t('Visit') : t('Counter sale')} · {when(inv.paid_at || inv.created)}
                            </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(inv.total)}</Text>
                            {inv.is_paid ? <AdminBadgePill badge={{ label: t('Paid'), tone: 'success' }} /> : <Text style={{ color: C.quiet, fontFamily: theme.font.semibold, fontSize: 13 }}>{t('Due {amount_due}', { amount_due: kes(inv.amount_due) })}</Text>}
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {open ? (
                <AdminSheet visible onClose={() => setOpenId(null)} title={open.customer_name || 'Walk-in'} subtitle={open.reference} icon="receipt-outline" width={560}>
                    <StaffBill invoice={open} products={products} services={open.appointment ? services : undefined} onChanged={replace} />
                </AdminSheet>
            ) : null}
            {selling ? (
                <NewSaleSheet
                    products={products}
                    onClose={() => setSelling(false)}
                    onCreated={(inv) => {
                        setSelling(false);
                        setScope('open');
                        replace(inv);
                        setOpenId(inv.id);
                    }}
                />
            ) : null}
        </>
    );
}

function NewSaleSheet({ products, onClose, onCreated }: { products: SalonProduct[]; onClose: () => void; onCreated: (inv: SalonInvoice) => void }) {
    const { theme, border } = useListTokens();
    const [cart, setCart] = useState<Record<string, number>>({});
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const sellable = products.filter((p) => p.is_available && p.sells_retail && Number(p.stock) > 0);
    const items = Object.entries(cart).filter(([, n]) => n > 0);
    const total = items.reduce((s, [id, n]) => s + n * Number(products.find((p) => p.id === id)?.price ?? 0), 0);
    const bump = (p: SalonProduct, d: number) => setCart((c) => ({ ...c, [p.id]: Math.max(0, Math.min(Number(p.stock), (c[p.id] ?? 0) + d)) }));
    const create = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.newSale(items.map(([product, quantity]) => ({ product, quantity })), name.trim() || undefined, phone.trim() || undefined);
            if (isOk(res)) onCreated(res.data.invoice);
            else setError(errorText(res, t("Sale not made.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={t('Sell products')} subtitle={t('Sold on their own — no appointment')} icon="cart-outline" width={560}>
            <View style={{ gap: 12 }}>
                {sellable.length === 0 ? <Notice text={t('Nothing in stock is marked \'Sold to clients\'. Add items under Consumables.')} tone="info" /> : null}
                {sellable.map((p) => (
                    <View key={p.id} className="flex-row items-center" style={{ gap: 10, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: border }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{p.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('{price} · {stock} left', { price: kes(p.price), stock: Number(p.stock) })}</Text>
                        </View>
                        <Pressable onPress={() => bump(p, -1)} hitSlop={6}>
                            <Ionicons name="remove-circle-outline" size={24} color={theme.textDark} />
                        </Pressable>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, minWidth: 22, textAlign: 'center' }}>{cart[p.id] ?? 0}</Text>
                        <Pressable onPress={() => bump(p, 1)} hitSlop={6}>
                            <Ionicons name="add-circle" size={24} color={theme.primary} />
                        </Pressable>
                    </View>
                ))}
                <CustomTextField label={t('Client\'s name (optional)')} value={name} onChangeText={setName} />
                <CustomTextField label={t('Phone (optional — for a mobile money prompt)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                {error ? <Notice text={error} /> : null}
                <SheetButton label={items.length ? t('Create bill · {total}', { total: kes(total) }) : t('Add products')} icon="receipt-outline" disabled={!items.length} loading={busy} onPress={() => void create()} />
            </View>
        </AdminSheet>
    );
}
