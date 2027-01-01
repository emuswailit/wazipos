// components/restaurants/walkin/StaffWalkIn.tsx
//
// The restaurant POS: staff take a walk-in customer's food and drinks on one
// pad, then take payment on the spot — cash (or card / bank), or one mobile money
// prompt to the customer's phone for the whole bill — like New Customer Order
// in a shop. Food lands on the orders board (kitchen), drinks on a bar tab.
// "Pay later" leaves the order unpaid, to be settled from the board / the bar.

import { C } from '@/utils/looks';
import { errorText, isOk } from '@/api/diningApi';
import qrMenuApi, { newOrderToken, type WalkInMenu, type WalkInOrder, type WalkInPayment } from '@/api/qrMenuApi';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { InlineNotice, liftShadow, PaymentMethodCards, PrimaryCTA } from '@/components/ui/pos';
// SHELVED 2026-12-30: original code, kept to restore
// import CreditOffer from '@/components/credit/CreditOffer';
import { Check, Smartphone } from 'lucide-react-native';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useStaffPaymentMethods } from '@/hooks/useStaffPaymentMethods';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { kes } from '../shared';
import OrderPad, { type OrderPadInput } from './OrderPad';
import WalkInOrderView from './WalkInOrderView';
import { useDiningKind } from '../diningKind';
import { t as tx } from '@/utils/i18n';


/** Take payment for a placed walk-in order (everything due, food and drinks together). */
function TakePayment({ order, onOrder }: { order: WalkInOrder; onOrder: (o: WalkInOrder) => void }) {
    const { theme, border } = useListTokens();
    const { paymentMethodsList } = useStaffPaymentMethods();
    // Staff take any method except credit (an unpaid order is simply left unpaid).
    const methods = useMemo(() => {
        const list = (paymentMethodsList ?? []).filter((m: any) => m?.active !== false && String(m?.title ?? '').toUpperCase() !== 'CREDIT');
        const rank = (t: string) => (t === 'CASH' ? 0 : t === 'MOBILE MONEY' ? 1 : 2);
        return [...list].sort((a: any, b: any) => rank(String(a.title).toUpperCase()) - rank(String(b.title).toUpperCase()));
    }, [paymentMethodsList]);
    const [methodId, setMethodId] = useState<string | null>(null);
    const [phone, setPhone] = useState(order.food_order?.customer_phone || order.tab?.customer_phone || '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [payment, setPayment] = useState<WalkInPayment | null>(null);

    useEffect(() => {
        if (methods.length && !methods.some((m: any) => String(m.id) === methodId)) setMethodId(String(methods[0].id));
    }, [methods, methodId]);
    const method: any = methods.find((m: any) => String(m.id) === methodId);
    const isMomo = String(method?.title ?? '').toUpperCase() === 'MOBILE MONEY';
    const due = Number(order.due);

    // Follow the mobile money prompt until the customer enters their PIN (or it fails).
    useEffect(() => {
        if (payment?.status !== 'PENDING' || !payment.reference) return;
        const t = setInterval(async () => {
            const res: any = await qrMenuApi.staffRefreshPayment(order.token, payment.reference as string).catch(() => null);
            if (isOk(res)) {
                const next: WalkInOrder = res.data.order;
                if (next.payment && next.payment.status !== 'PENDING') {
                    setPayment(next.payment);
                    onOrder(next);
                }
            }
        }, 4000);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [payment?.reference, payment?.status, order.token]);

    const take = async () => {
        setError(null);
        if (isMomo && phone.replace(/\D/g, '').length < 9) return setError(tx('Enter the customer\'s mobile money number.'));
        setBusy(true);
        try {
            const res: any = await qrMenuApi.staffPay(order.token, isMomo ? { mobile_money_phone: phone.trim() } : { payment_method: methodId });
            if (!isOk(res)) return setError(errorText(res, tx("The payment was not taken.")));
            const next: WalkInOrder = res.data.order;
            setPayment(next.payment ?? null);
            onOrder(next);
        } catch {
            setError(tx('Could not reach the server. Try again.'));
        } finally {
            setBusy(false);
        }
    };

    if (due <= 0) {
        return (
            <View className="flex-row items-center rounded-2xl p-4" style={{ gap: 10, backgroundColor: C.a(C.strong, 0.12) }}>
                <Ionicons name="checkmark-circle" size={22} color={C.strong} />
                <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Paid in full · {total}', { total: kes(order.total) })}</Text>
            </View>
        );
    }
    const waiting = payment?.status === 'PENDING';
    return (
        <View style={{ gap: 14, padding: 18, borderRadius: 20, backgroundColor: theme.panel, borderWidth: 1, borderColor: border, ...liftShadow }}>
            <View className="flex-row items-end justify-between gap-3">
                <View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.8 }}>{tx('AMOUNT DUE')}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 28, letterSpacing: -0.5, marginTop: 2 }}>{kes(due)}</Text>
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Take payment')}</Text>
            </View>
            {
            // SHELVED 2026-12-30: original code, kept to restore
            // {/* WaziPOS Credit for the food bill: the diner repays the lender later (consent by SMS code). */}
            // {order.food_order?.id && !waiting ? <CreditOffer kind="food" orderId={String(order.food_order.id)} onPaid={() => void qrMenuApi.staffOrder(order.token).then((res: any) => isOk(res) && onOrder(res.data.order))} /> : null}
            }
            {methods.length ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.8 }}>{tx('PAID BY')}</Text>
                    <PaymentMethodCards
                        methods={methods.map((m: any) => ({ id: String(m.id), title: String(m.title) }))}
                        value={methodId}
                        onChange={(v) => { setMethodId(v); setError(null); }}
                        disabled={waiting}
                    />
                </View>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Payment methods aren’t loaded on this device yet — it will be recorded as cash.')}</Text>
            )}
            {isMomo ? <CustomTextField label={tx('Customer’s mobile money number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="07…" editable={!waiting} /> : null}
            {waiting ? (
                <View className="flex-row items-center rounded-2xl p-3.5" style={{ gap: 10, backgroundColor: theme.primarySoft }}>
                    <ActivityIndicator color={theme.primary} />
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Prompt sent. Waiting for the customer to enter their mobile money PIN…')}</Text>
                </View>
            ) : (
                <PrimaryCTA label={isMomo ? tx('Send prompt · {due}', { due: kes(due) }) : tx('Record payment · {due}', { due: kes(due) })} icon={isMomo ? Smartphone : Check} loading={busy} onPress={() => void take()} />
            )}
            {payment?.status === 'FAILED' ? (
                <InlineNotice tone="danger" message={tx('{value} Try again or pick another method.', { value: payment.description || tx('The payment did not go through.') })} />
            ) : null}
            {error ? <InlineNotice tone="danger" message={error} /> : null}
        </View>
    );
}

export default function StaffWalkIn({ onClose, onPlaced }: { onClose?: () => void; onPlaced?: () => void }) {
    const { Noun } = useDiningKind();
    const { theme, border } = useListTokens();
    const [menu, setMenu] = useState<WalkInMenu | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [order, setOrder] = useState<WalkInOrder | null>(null);
    const attempt = useRef(newOrderToken());

    const loadMenu = () =>
        qrMenuApi
            .staffMenu()
            .then((res: any) => (isOk(res) ? (setMenu(res.data.menu), setError(null)) : setError(errorText(res, tx("Could not load the menu.")))))
            .catch(() => setError(tx('Could not reach the server.')));
    useEffect(() => {
        void loadMenu();
    }, []);

    const place = async (input: OrderPadInput): Promise<string | null> => {
        try {
            const res: any = await qrMenuApi.staffPlace({ ...input, token: attempt.current });
            if (!isOk(res)) return errorText(res, tx("The order could not be placed."));
            attempt.current = newOrderToken();
            setOrder(res.data.order);
            onPlaced?.();
            return null;
        } catch {
            return 'Could not reach the server. Try again.';
        }
    };
    const next = () => {
        setOrder(null);
        void loadMenu(); // drinks that just sold out drop off the list
    };
    const paid = order ? Number(order.due) <= 0 : false;

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View className="flex-row items-center px-3 py-2.5" style={{ gap: 10, borderBottomWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                {onClose ? (
                    <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel={tx('Back to orders')} className="items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, borderWidth: 1, borderColor: border }}>
                        <Ionicons name="arrow-back" size={20} color={theme.text} />
                    </Pressable>
                ) : (
                    <View className="items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: `${theme.primary}18` }}>
                        <Ionicons name="restaurant" size={19} color={theme.primary} />
                    </View>
                )}
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{order ? (paid ? tx('Order paid') : tx('Take payment')) : tx('New order')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                        {order ? [order.food_order?.reference, order.tab?.reference, order.table].filter(Boolean).join(' · ') : tx('{value} · food and drinks', { value: menu?.restaurant.title ?? Noun })}
                    </Text>
                </View>
            </View>
            {order ? (
                <ScrollView contentContainerStyle={{ padding: 16, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
                    <TakePayment order={order} onOrder={(o) => { setOrder(o); onPlaced?.(); }} />
                    <WalkInOrderView order={order} mode="staff" />
                    <SheetButton label={tx('New order')} icon="add" variant={paid ? 'primary' : 'secondary'} onPress={next} />
                    {!paid ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>
                            {tx('Paying later? Start a new order — this one stays unpaid on the orders board')}{order.tab ? tx(' and in Bar') : ''}.
                        </Text>
                    ) : null}
                </ScrollView>
            ) : menu ? (
                <OrderPad menu={menu} mode="staff" onPlace={place} />
            ) : (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
                    {error ? (
                        <>
                            <InlineNotice tone="danger" message={error} />
                            <SheetButton label={tx('Try again')} icon="refresh" onPress={() => void loadMenu()} />
                        </>
                    ) : (
                        <ActivityIndicator color={theme.primary} />
                    )}
                </View>
            )}
        </View>
    );
}
