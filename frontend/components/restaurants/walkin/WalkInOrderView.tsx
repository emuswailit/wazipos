// components/restaurants/walkin/WalkInOrderView.tsx
//
// A walk-in order after it's placed: the food (kitchen status) and the drinks,
// what's due, and — for guests — paying each bill with mobile money.

import { C } from '@/utils/looks';
import { BillTaxNote } from '@/components/taxes/SaleTax';
import { STATUS_META } from '@/api/diningApi';
import qrMenuApi, { type GuestPayment, type WalkInOrder } from '@/api/qrMenuApi';
import { errorText, isOk } from '@/api/diningApi';
import { AdminBadgePill, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { kes } from '../shared';
import { t } from '@/utils/i18n';

type Bill = 'FOOD' | 'DRINKS';

export default function WalkInOrderView({
    order,
    mode,
    onChanged,
    defaultPhone,
}: {
    order: WalkInOrder;
    mode: 'guest' | 'staff';
    /** Called when a payment settles, so the caller reloads the order. */
    onChanged?: () => void;
    defaultPhone?: string;
}) {
    const { theme, border } = useListTokens();
    const [phone, setPhone] = useState(defaultPhone || order.food_order?.customer_phone || '');
    const [paying, setPaying] = useState<Bill | null>(null);
    const [payment, setPayment] = useState<GuestPayment | null>(null);
    const [error, setError] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    // Follow a pending mobile money prompt until it settles.
    useEffect(() => {
        if (payment?.status !== 'PENDING') return;
        timer.current = setInterval(async () => {
            const res: any = await qrMenuApi.refreshPayment(order.token, payment.reference).catch(() => null);
            if (isOk(res)) {
                const p: GuestPayment = res.data.payment;
                if (p.status !== 'PENDING') {
                    setPayment(p);
                    onChanged?.();
                }
            }
        }, 4000);
        return () => {
            if (timer.current) clearInterval(timer.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [payment?.reference, payment?.status, order.token]);

    const pay = async (bill: Bill) => {
        setError(null);
        if (phone.replace(/\D/g, '').length < 9) return setError(t('Enter the mobile money number to charge.'));
        setPaying(bill);
        try {
            const res: any = await qrMenuApi.pay(order.token, bill, phone.trim());
            if (isOk(res)) setPayment(res.data.payment);
            else setError(errorText(res, t("The payment could not be started.")));
        } catch {
            setError(t('Could not reach the server. Check your connection.'));
        } finally {
            setPaying(null);
        }
    };

    const food = order.food_order;
    const tab = order.tab;
    const foodDue = food && food.status !== 'CANCELLED' ? Number(food.amount_due) : 0;
    const tabDue = tab && tab.status !== 'CANCELLED' ? Number(tab.due) : 0;
    const card = { backgroundColor: theme.panel, borderWidth: 1, borderColor: border } as const;
    const line = (key: string, title: string, qty: number, amount: string) => (
        <View key={key} className="flex-row" style={{ gap: 8 }}>
            <Text style={{ width: 30, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14 }}>{qty}×</Text>
            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{title}</Text>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(amount)}</Text>
        </View>
    );
    const paidPill = (paid: boolean) => <AdminBadgePill badge={paid ? { label: t('Paid'), tone: 'success', icon: 'checkmark-circle' } : { label: t('Not paid'), tone: 'warning' }} />;
    const waiting = payment?.status === 'PENDING';
    const canPay = mode === 'guest' && order.takes_mobile_money !== false;

    return (
        <View style={{ gap: 12 }}>
            {food ? (
                <View className="rounded-2xl p-4" style={{ ...card, gap: 10 }}>
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                        <Ionicons name="restaurant-outline" size={18} color={theme.primary} />
                        <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Food · {reference}', { reference: food.reference })}</Text>
                        <AdminBadgePill badge={{ label: STATUS_META[food.status]?.label ?? food.status, tone: STATUS_META[food.status]?.tone ?? 'neutral' }} />
                    </View>
                    <View style={{ gap: 6 }}>{food.items.map((i, n) => line(`f${n}`, i.title, i.quantity, i.line_total))}</View>
                    <View className="flex-row items-center justify-between gap-3" style={{ borderTopWidth: 1, borderColor: border, paddingTop: 10 }}>
                        <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(food.total)}</Text>
                        {food.status === 'CANCELLED' ? null : paidPill(foodDue <= 0)}
                    </View>
                    <BillTaxNote tax={(food as any).tax} />
                    {canPay && foodDue > 0 ? (
                        <SheetButton label={t('Pay food with mobile money · {foodDue}', { foodDue: kes(foodDue) })} icon="phone-portrait-outline" loading={paying === 'FOOD'} loadingLabel={t('Sending prompt…')} disabled={waiting || !!paying} onPress={() => void pay('FOOD')} />
                    ) : null}
                </View>
            ) : null}

            {tab ? (
                <View className="rounded-2xl p-4" style={{ ...card, gap: 10 }}>
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                        <Ionicons name="wine-outline" size={18} color={C.strong} />
                        <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Drinks · {reference}', { reference: tab.reference })}</Text>
                        {tab.status === 'CANCELLED' ? <AdminBadgePill badge={{ label: t('Cancelled'), tone: 'danger' }} /> : null}
                    </View>
                    <View style={{ gap: 6 }}>{tab.items.map((i) => line(i.id, i.title, i.quantity, i.line_total))}</View>
                    <View className="flex-row items-center justify-between gap-3" style={{ borderTopWidth: 1, borderColor: border, paddingTop: 10 }}>
                        <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(tab.total)}</Text>
                        {tab.status === 'CANCELLED' ? null : paidPill(tabDue <= 0)}
                    </View>
                    <BillTaxNote tax={(tab as any).tax} />
                    {canPay && tabDue > 0 ? (
                        <SheetButton label={t('Pay drinks with mobile money · {tabDue}', { tabDue: kes(tabDue) })} icon="phone-portrait-outline" loading={paying === 'DRINKS'} loadingLabel={t('Sending prompt…')} disabled={waiting || !!paying} onPress={() => void pay('DRINKS')} />
                    ) : null}
                </View>
            ) : null}

            {mode === 'guest' && foodDue + tabDue > 0 ? (
                <View className="rounded-2xl p-4" style={{ ...card, gap: 10 }}>
                    {canPay ? <CustomTextField label={t('Mobile money number to charge')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="07…" /> : null}
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {!canPay ? t('Pay your waiter.') : `${food && tab ? t('Food and drinks are paid separately. ') : ''}${t('You can also pay your waiter.')}`}
                    </Text>
                </View>
            ) : null}

            {payment ? (
                <View className="flex-row items-center rounded-2xl p-3" style={{ gap: 10, backgroundColor: payment.status === 'SUCCESS' ? C.a(C.strong, 0.12) : payment.status === 'FAILED' ? C.a(C.danger, 0.1) : C.a(C.strong, 0.1) }}>
                    <Ionicons
                        name={payment.status === 'SUCCESS' ? 'checkmark-circle' : payment.status === 'FAILED' ? 'close-circle' : 'time-outline'}
                        size={20}
                        color={payment.status === 'SUCCESS' ? C.strong : payment.status === 'FAILED' ? C.danger : C.strong}
                    />
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {payment.status === 'PENDING' ? t('Check your phone and enter your mobile money PIN.') : payment.status === 'SUCCESS' ? t('Payment received. Thank you!') : payment.description || t('The payment did not go through. Try again.')}
                    </Text>
                </View>
            ) : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14 }}>{error}</Text> : null}
        </View>
    );
}
